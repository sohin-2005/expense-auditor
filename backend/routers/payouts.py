"""Audixa Payout Batches & Maker-Checker Settlement Router.

Implements the Settlement & Reconciliation Engine from §4 Steps 6 & 7 of the Audixa Automation Blueprint:
- Maker-Checker segregation of duties: One finance user prepares the batch; a different finance user authorizes release.
- Bank bulk-transfer file generation (NEFT/RTGS/IMPS standard format).
- UTR reconciliation matching payouts to bank confirmations and marking claims `Paid`.
- Monthly Input Tax Credit (ITC) tax recovery register.
"""
import csv
from datetime import datetime
import io
import logging
from typing import List, Dict, Any, Optional
import uuid

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from db import db
from deps import Principal, require_payout_manager
from domain.accounting import resolve_gl_code
from domain.state_machine import transition_claim, SCHEDULED, PAID, PAYOUT_FAILED

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/payout-batches")
def list_payout_batches(principal: Principal = Depends(require_payout_manager)):
    """List all settlement payout batches for the company."""
    res = (
        db().table("payout_batches")
        .select("*")
        .eq("company_id", principal.company_id)
        .order("created_at", desc=True)
        .execute()
    )
    return {"batches": res.data or []}


@router.get("/payout-batches/{batch_id}")
def get_payout_batch(batch_id: str, principal: Principal = Depends(require_payout_manager)):
    """Fetch batch details and associated payout claim items."""
    b_res = db().table("payout_batches").select("*").eq("id", batch_id).limit(1).execute()
    rows = b_res.data or []
    if not rows:
        raise HTTPException(404, "Payout batch not found")
    batch = rows[0]
    if batch.get("company_id") != principal.company_id:
        raise HTTPException(404, "Payout batch not found")

    p_res = db().table("payouts").select("*").eq("batch_id", batch_id).execute()
    return {"batch": batch, "payouts": p_res.data or []}


@router.post("/payout-batches")
def prepare_payout_batch(
    claim_ids: List[str] = Body(..., embed=True),
    principal: Principal = Depends(require_payout_manager),
):
    """Maker Step: Prepare a settlement batch from approved claims."""
    if not claim_ids:
        raise HTTPException(400, "Select at least one approved claim to build a payout batch.")

    claims_res = (
        db().table("claims")
        .select("id,employee_id,employee_name,total_amount,status,reimbursement_status,company_id")
        .in_("id", claim_ids)
        .eq("company_id", principal.company_id)
        .execute()
    )
    claims = claims_res.data or []
    if len(claims) != len(claim_ids):
        raise HTTPException(400, "One or more selected claims were not found in your company.")

    # Verify all claims are approved
    for c in claims:
        st = c.get("status")
        if st not in {"Approved", "AutoApproved", "PartiallyApproved"}:
            raise HTTPException(
                400,
                f"Claim {c.get('id')} is in state '{st}'. Only Approved claims can be batched for payment."
            )

    batch_id = str(uuid.uuid4())
    batch_num = f"BATCH-{datetime.utcnow().strftime('%Y%m%d')}-{batch_id[:6].upper()}"
    total_inr = sum(float(c.get("total_amount") or 0.0) for c in claims)

    # 1. Create Payout Batch Row
    batch_data = {
        "id": batch_id,
        "company_id": principal.company_id,
        "batch_number": batch_num,
        "status": "prepared",
        "total_amount_inr": round(total_inr, 2),
        "claim_count": len(claims),
        "prepared_by": principal.id,
        "prepared_at": datetime.utcnow().isoformat(),
        "created_at": datetime.utcnow().isoformat(),
    }
    db().table("payout_batches").insert(batch_data).execute()

    # 2. Insert Payout Items and Transition Claims to Scheduled
    for c in claims:
        cid = c.get("id")
        amt = float(c.get("total_amount") or 0.0)
        db().table("payouts").insert({
            "batch_id": batch_id,
            "claim_id": cid,
            "amount_inr": amt,
            "status": "scheduled",
        }).execute()

        # State transition
        transition_claim(
            claim_id=cid,
            to_state=SCHEDULED,
            actor_id=principal.id,
            actor_role=principal.role,
            actor_type="user",
            comment=f"Claim queued in payout batch {batch_num}",
            payload={"batch_id": batch_id, "batch_number": batch_num},
        )
        db().table("claims").update({
            "reimbursement_status": "Scheduled",
            "reimbursement_reference": batch_num,
        }).eq("id", cid).execute()

    logger.info(
        "Payout batch %s prepared by maker %s (claims=%s total=₹%s)",
        batch_num, principal.id, len(claims), total_inr
    )
    return {"success": True, "batch": batch_data, "claim_count": len(claims)}


@router.post("/payout-batches/{batch_id}/release")
def release_payout_batch(
    batch_id: str,
    principal: Principal = Depends(require_payout_manager),
):
    """Checker Step: Authorize and release payout batch; generates bank bulk transfer file.
    
    Enforces Maker-Checker Segregation of Duties:
    The user releasing the batch MUST NOT be the user who prepared it.
    """
    b_res = db().table("payout_batches").select("*").eq("id", batch_id).limit(1).execute()
    rows = b_res.data or []
    if not rows:
        raise HTTPException(404, "Payout batch not found")
    batch = rows[0]

    if batch.get("company_id") != principal.company_id:
        raise HTTPException(404, "Payout batch not found")
    if batch.get("status") != "prepared":
        raise HTTPException(400, f"Batch status is '{batch.get('status')}'; only prepared batches can be released.")

    # Enforce Maker-Checker Rule
    if str(batch.get("prepared_by") or "") == principal.id:
        raise HTTPException(
            403,
            "Segregation of Duties Violation: You cannot release a batch you prepared. "
            "A different finance checker must authorize release."
        )

    released_at = datetime.utcnow().isoformat()
    db().table("payout_batches").update({
        "status": "released",
        "released_by": principal.id,
        "released_at": released_at,
    }).eq("id", batch_id).execute()

    batch["status"] = "released"
    batch["released_by"] = principal.id
    batch["released_at"] = released_at

    logger.info("Payout batch %s released by checker %s", batch.get("batch_number"), principal.id)
    return {"success": True, "batch": batch, "message": "Batch released. Ready for bank file export."}


@router.get("/payout-batches/{batch_id}/export")
def export_bank_bulk_file(
    batch_id: str,
    principal: Principal = Depends(require_payout_manager),
):
    """Download Indian banking NEFT/RTGS standard bulk payment CSV file."""
    b_res = db().table("payout_batches").select("*").eq("id", batch_id).limit(1).execute()
    rows = b_res.data or []
    if not rows:
        raise HTTPException(404, "Payout batch not found")
    batch = rows[0]

    p_res = db().table("payouts").select("*, claims(employee_name, employee_id, id)").eq("batch_id", batch_id).execute()
    payout_items = p_res.data or []

    # Load employee payout details from profiles so bank exports use real account/UPI info
    emp_ids = list({
        str((p.get("claims") or {}).get("employee_id"))
        for p in payout_items
        if (p.get("claims") or {}).get("employee_id")
    })
    profiles_by_id: Dict[str, Dict[str, Any]] = {}
    if emp_ids:
        try:
            prof_res = (
                db().table("profiles")
                .select("id,full_name,bank_account_holder,bank_account_number,bank_ifsc,upi_id")
                .in_("id", emp_ids)
                .execute()
            )
            profiles_by_id = {str(r["id"]): r for r in (prof_res.data or []) if r.get("id")}
        except Exception:
            logger.warning("Could not load employee payout profiles for batch %s", batch_id, exc_info=True)

    # Generate CSV in-memory
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Payment Mode",
        "Beneficiary Name",
        "Amount INR",
        "Account Number",
        "IFSC Code",
        "UPI ID",
        "Client Reference (Claim ID)",
        "Remarks",
    ])

    for p in payout_items:
        claim_info = p.get("claims") or {}
        emp_id = str(claim_info.get("employee_id") or "")
        prof = profiles_by_id.get(emp_id, {})
        emp_name = prof.get("bank_account_holder") or claim_info.get("employee_name") or prof.get("full_name") or "Employee"
        acc_num = prof.get("bank_account_number") or ""
        ifsc = prof.get("bank_ifsc") or ""
        upi = prof.get("upi_id") or ""
        mode = "NEFT" if acc_num and ifsc else ("UPI" if upi else "NEFT")
        cid = p.get("claim_id")
        amt = float(p.get("amount_inr") or 0)
        writer.writerow([
            mode,
            emp_name,
            f"{amt:.2f}",
            acc_num or "Not on file",
            ifsc or "Not on file",
            upi or "—",
            cid,
            f"Audixa Reimbursement {batch.get('batch_number')}",
        ])

    csv_data = output.getvalue()
    filename = f"{batch.get('batch_number')}.csv"
    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


@router.post("/payout-batches/{batch_id}/reconcile")
def reconcile_payout_batch(
    batch_id: str,
    settlements: List[Dict[str, Any]] = Body(..., embed=True),
    principal: Principal = Depends(require_payout_manager),
):
    """Reconcile bank settlement response, record UTRs, and transition claims to Paid (§4 Step 7).
    
    Each settlement item: {claim_id: "...", utr: "UTR...", status: "paid" | "failed", reason: ""}
    """
    b_res = db().table("payout_batches").select("*").eq("id", batch_id).limit(1).execute()
    rows = b_res.data or []
    if not rows:
        raise HTTPException(404, "Payout batch not found")

    reconciled_count = 0
    failed_count = 0

    for item in settlements:
        cid = item.get("claim_id")
        if not cid:
            continue
        cid = str(cid)
        utr = str(item.get("utr") or "").strip()
        st = str(item.get("status") or "paid").lower()
        reason = item.get("reason")

        if st == "paid":
            transition_claim(
                claim_id=cid,
                to_state=PAID,
                actor_id=principal.id,
                actor_role=principal.role,
                actor_type="user",
                comment=f"Payment reconciled with UTR {utr}",
                payload={"utr": utr, "batch_id": batch_id},
            )
            db().table("claims").update({
                "reimbursement_status": "Paid",
                "reimbursement_reference": utr,
                "reimbursed_at": datetime.utcnow().isoformat(),
            }).eq("id", cid).execute()

            db().table("payouts").update({
                "status": "paid",
                "utr": utr,
                "paid_at": datetime.utcnow().isoformat(),
            }).eq("batch_id", batch_id).eq("claim_id", cid).execute()
            reconciled_count += 1
        else:
            transition_claim(
                claim_id=cid,
                to_state=PAYOUT_FAILED,
                actor_id=principal.id,
                actor_role=principal.role,
                actor_type="user",
                comment=f"Payout failed: {reason or 'Bank rejected transfer'}",
                payload={"reason": reason, "batch_id": batch_id},
            )
            db().table("payouts").update({
                "status": "failed",
                "failure_reason": reason,
            }).eq("batch_id", batch_id).eq("claim_id", cid).execute()
            failed_count += 1

    # Check if whole batch is reconciled
    db().table("payout_batches").update({
        "status": "reconciled" if failed_count == 0 else "partially_reconciled"
    }).eq("id", batch_id).execute()

    return {
        "success": True,
        "reconciled_claims": reconciled_count,
        "failed_claims": failed_count,
    }


# ── INDIA INPUT TAX CREDIT (ITC) REGISTER (§8) ──────────────────────


@router.get("/analytics/itc-register")
def get_itc_tax_register(
    month: Optional[str] = None,
    principal: Principal = Depends(require_payout_manager),
):
    """Retrieve monthly Input Tax Credit (ITC) tax recovery register for finance/tax team."""
    res = (
        db().table("expenses")
        .select("id,merchant_name,vendor_name,amount_inr,amount,currency,gst,transaction_date,invoice_number")
        .eq("company_id", principal.company_id)
        .not_.is_("gst", "null")
        .order("created_at", desc=True)
        .execute()
    )
    items = res.data or []

    eligible_itc_total = 0.0
    lost_itc_total = 0.0
    register_rows = []

    for e in items:
        gst = e.get("gst") or {}
        tax_amt = float(gst.get("total_tax_amount") or 0.0)
        is_eligible = bool(gst.get("itc_eligible", False))

        if is_eligible:
            eligible_itc_total += tax_amt
        else:
            lost_itc_total += tax_amt

        register_rows.append({
            "expense_id": e.get("id"),
            "vendor_name": e.get("vendor_name") or e.get("merchant_name") or "Unknown",
            "invoice_number": gst.get("invoice_number") or e.get("invoice_number"),
            "transaction_date": e.get("transaction_date"),
            "supplier_gstin": gst.get("supplier_gstin"),
            "buyer_gstin": gst.get("buyer_gstin"),
            "cgst": gst.get("cgst", 0),
            "sgst": gst.get("sgst", 0),
            "igst": gst.get("igst", 0),
            "total_tax_amount": tax_amt,
            "itc_eligible": is_eligible,
            "itc_lost_reason": gst.get("itc_lost_reason"),
        })

    return {
        "summary": {
            "eligible_itc_total_inr": round(eligible_itc_total, 2),
            "lost_itc_total_inr": round(lost_itc_total, 2),
            "total_invoices_analyzed": len(register_rows),
        },
        "invoices": register_rows,
    }


@router.get("/analytics/accounting-export.csv")
def export_accounting_journal_csv(principal: Principal = Depends(require_payout_manager)):
    """Export ERP/accounting-ready expense & GST journal CSV for Finance."""
    rows = (
        db().table("expenses")
        .select(
            "id,claim_id,employee_name,vendor_name,merchant_name,expense_type,category,"
            "gl_code,cost_center,transaction_date,date,currency,amount,amount_base,"
            "base_currency,status,invoice_number,gst,created_at"
        )
        .eq("company_id", principal.company_id)
        .order("created_at", desc=True)
        .execute()
        .data or []
    )

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Transaction Date",
        "Expense ID",
        "Claim ID",
        "Employee",
        "Vendor",
        "Category",
        "GL Code",
        "Cost Center",
        "Currency",
        "Original Amount",
        "Base Currency",
        "Base Amount",
        "CGST",
        "SGST",
        "IGST",
        "ITC Eligible",
        "Supplier GSTIN",
        "Invoice Number",
        "Status",
    ])

    for e in rows:
        gst = e.get("gst") or {}
        cat = e.get("expense_type") or e.get("category") or "Other"
        writer.writerow([
            e.get("transaction_date") or e.get("date") or str(e.get("created_at") or "")[:10],
            e.get("id"),
            e.get("claim_id") or "",
            e.get("employee_name") or "",
            e.get("vendor_name") or e.get("merchant_name") or "",
            cat,
            resolve_gl_code(cat, e.get("gl_code")),
            e.get("cost_center") or "",
            e.get("currency") or "",
            e.get("amount") or 0,
            e.get("base_currency") or "",
            e.get("amount_base") if e.get("amount_base") is not None else "",
            gst.get("cgst", 0),
            gst.get("sgst", 0),
            gst.get("igst", 0),
            "Yes" if gst.get("itc_eligible") else "No",
            gst.get("supplier_gstin") or "",
            gst.get("invoice_number") or e.get("invoice_number") or "",
            e.get("status") or "",
        ])

    filename = f"audixa_accounting_{principal.company_id}_{datetime.utcnow().date().isoformat()}.csv"
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
