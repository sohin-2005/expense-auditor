import logging
import re
import uuid
import base64
from datetime import datetime
from pathlib import Path
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Response, UploadFile
from ai_provider import AIUnavailableError, TEXT, VISION, call_ai_json
from config import AUDIT_MAX_TOKENS, OCR_MAX_TOKENS, RECEIPT_PDF_MAX_PAGES, RECEIPT_PDF_TEXT_MAX_CHARS, RECEIPT_URL_TTL_SECONDS
from db import db, fetch_all_rows, insert_row, offload
from deps import (Principal, get_current_user, get_principal, load_claim_in_company, load_own_claim,
                  require_submitter)
from domain.duplicates import apply_duplicate_check
from domain.accounting import resolve_gl_code
from domain.allowances import check_allowance_for_expense
from domain import mileage
from domain.money import apply_fx, get_company_currency, infer_currency_code, parse_amount_value
from domain.status import compose_reason, resolve_expense_status
from domain.util import sanitize_paging
from domain.rules import evaluate_expense_rules
from domain.risk import calculate_risk_score, build_explainability_record
from domain.gst import inspect_gst_compliance
from services.audit import apply_citation, build_policy_audit_prompt
from services.claims import sync_claim_status_totals
from services.policy import build_policy_context, get_policy
from services.receipts import (
    extract_text_from_pdf, resolve_receipt_url, store_receipt,
    compute_file_sha256, compute_image_dhash, check_receipt_duplicates, register_receipt_file
)

logger = logging.getLogger(__name__)

router = APIRouter()


# ───────────────── OCR + AUDIT ─────────────────


@router.post("/extract-receipt")
async def extract_receipt(
    file: UploadFile = File(...),
    business_purpose: str = Form(""),
    employee_name: str = Form(""),
    company_id: str = Form("default"),
    claim_id: str = Form(""),
    principal: Principal = Depends(require_submitter)
):
    # Which company's policy audits this receipt is not the client's choice.
    company_id = principal.company_id
    user = principal.user
    if claim_id:
        await offload(load_own_claim, claim_id, principal)
    try:
        content = await file.read()
        mime = (file.content_type or "image/jpeg").lower()
        ext = Path(file.filename or "receipt").suffix or (
            ".pdf" if "pdf" in mime else ".jpg"
        )

        # 1. Byte-level fingerprinting (SHA-256 and Perceptual dHash)
        file_sha256 = compute_file_sha256(content)
        image_phash = compute_image_dhash(content)

        # 2. Check for duplicate receipt before expensive OCR
        is_dup, dup_type, existing_exp_id = check_receipt_duplicates(
            file_sha256, image_phash, company_id=company_id
        )

        # Save the original upload to storage volume
        image_url = await offload(store_receipt, content, file.filename or "receipt", mime)

        # OCR Prompt with India GSTIN, Line Items, and Prohibited Spend Detection (§8 & §6.2)
        ocr_prompt = """Extract receipt info as JSON:
{
  "merchant_name": string or null,
  "date": string (YYYY-MM-DD) or null,
  "total_amount": number or string,
  "currency": string (e.g. USD, INR, EUR, GBP),
  "category": string,
  "expense_type": string,
  "has_alcohol": boolean,
  "line_items": [
    {
      "description": string,
      "amount": number or null,
      "is_alcohol": boolean
    }
  ],
  "payment_type": string or null,
  "city": string or null,
  "invoice_number": string or null,
  "supplier_gstin": string or null,
  "buyer_gstin": string or null,
  "cgst": number or null,
  "sgst": number or null,
  "igst": number or null,
  "hsn_sac": string or null,
  "readable": boolean
}

Rules:
- Read all line items listed on the receipt with item name and amount.
- "category" must be one of: "Meals", "Lodging", "Airfare", "Ground Transportation", "Alcohol", "Office Supplies", "Software", "Personal Entertainment", "Fuel", "Utilities", "Other".
- If the receipt is for a bar tab, drinks, or exclusively/predominantly alcoholic beverages (e.g. beer, wine, gin, vodka, whiskey, cocktails, mules), set "category": "Alcohol" and "has_alcohol": true.
- If any line item is an alcoholic beverage, set "is_alcohol": true on that line item and "has_alcohol": true.
- Use ISO date format (YYYY-MM-DD) when possible.
- For Indian GSTINs, extract full 15-character uppercase alphanumeric string.
- If a field is not present, use null (or false for booleans, empty list [] for line_items).
"""

        # OCR for image or PDF
        if "pdf" in mime or ext.lower() == ".pdf":
            pdf_text = await offload(
                extract_text_from_pdf,
                content,
                max_pages=RECEIPT_PDF_MAX_PAGES,
                max_chars=RECEIPT_PDF_TEXT_MAX_CHARS,
            )
            if not pdf_text.strip():
                raise HTTPException(
                    status_code=400, detail="Could not read text from PDF receipt")

            extracted = await call_ai_json(
                messages=[{
                    "role": "user",
                    "content": f"{ocr_prompt}\n\nReceipt text:\n{pdf_text[:RECEIPT_PDF_TEXT_MAX_CHARS]}"
                }],
                task=TEXT,
                max_tokens=OCR_MAX_TOKENS,
                temperature=0,
            )
        else:
            image_b64 = base64.b64encode(content).decode()
            extracted = await call_ai_json(
                messages=[{
                    "role": "user",
                    "content": [
                        {"type": "text", "text": ocr_prompt},
                        {"type": "image_url", "image_url": {
                            "url": f"data:{mime};base64,{image_b64}"}}
                    ]
                }],
                task=VISION,
                max_tokens=OCR_MAX_TOKENS,
                temperature=0,
            )

        normalized_amount = parse_amount_value(extracted.get("total_amount"))
        if normalized_amount is None:
            raise HTTPException(
                status_code=400,
                detail=f"Could not parse receipt amount: {extracted.get('total_amount')}"
            )
        normalized_currency = infer_currency_code(
            extracted.get("currency"),
            extracted.get("total_amount"),
            default_currency=get_company_currency(company_id),
        )

        # Parse line items and detect alcohol/prohibited spend
        raw_items = extracted.get("line_items") or []
        line_items: list[dict[str, Any]] = []
        if isinstance(raw_items, list):
            for it in raw_items:
                if isinstance(it, dict):
                    line_items.append({
                        "description": str(it.get("description") or "").strip(),
                        "amount": parse_amount_value(it.get("amount")),
                        "is_alcohol": bool(it.get("is_alcohol", False)),
                    })

        alcohol_keywords = {
            "gin", "vodka", "whiskey", "whisky", "tequila", "rum", "scotch", "bourbon",
            "beer", "wine", "cocktail", "mule", "liquor", "alcohol", "cider", "martini",
            "margarita", "champagne", "prosecco", "draught", "ipa", "ale", "lager", "zin",
            "zinfandel", "brandy", "sake", "mezcal", "liqueur"
        }
        detected_alcohol = bool(extracted.get("has_alcohol"))
        for item in line_items:
            desc_words = re.findall(r"\b[a-zA-Z]+\b", item["description"].lower())
            if any(w in alcohol_keywords for w in desc_words):
                item["is_alcohol"] = True
                detected_alcohol = True

        raw_cat = (extracted.get("category") or extracted.get("expense_type") or "General").strip()
        if detected_alcohol and raw_cat.lower() in {"meals", "food & beverage", "dining", "general", "other"}:
            raw_cat = "Alcohol"

        # 3. India GST Compliance & ITC recovery analysis
        gst_inspection = inspect_gst_compliance(
            gst_data={
                "supplier_gstin": extracted.get("supplier_gstin"),
                "buyer_gstin": extracted.get("buyer_gstin"),
                "cgst": extracted.get("cgst"),
                "sgst": extracted.get("sgst"),
                "igst": extracted.get("igst"),
                "hsn_sac": extracted.get("hsn_sac"),
                "invoice_number": extracted.get("invoice_number"),
            },
            company_gstin=principal.profile.get("company_gstin"),
            total_amount=normalized_amount,
        )

        # 4. Deterministic Policy Rules Evaluation (§6.2)
        emp_context = {
            "grade": principal.profile.get("grade", "L3"),
            "city_tier": principal.profile.get("home_city_tier", "Tier-1"),
        }
        draft_exp = {
            "amount": normalized_amount,
            "currency": normalized_currency,
            "category": raw_cat,
            "transaction_date": extracted.get("date"),
            "document_type": "tax_invoice" if gst_inspection.get("has_gst") else "payment_receipt",
            "receipt_missing": False,
            "receipt_url": image_url,
            "image_url": image_url,
            "has_alcohol": detected_alcohol,
            "line_items": line_items,
        }
        rule_result = evaluate_expense_rules(draft_exp, employee_context=emp_context)

        # Collect detected fraud/anomaly signals
        signals_detected = []
        if is_dup and dup_type == "exact_file_sha":
            signals_detected.append("duplicate_file_sha")
        elif is_dup and dup_type == "perceptual_hash_match":
            signals_detected.append("duplicate_perceptual_hash")

        # 5. Risk Scoring & Explainability Record (§6.4 & §6.5)
        risk_score, risk_band, signals_applied = calculate_risk_score(
            rule_result, draft_exp, signals_detected=signals_detected
        )

        expense_id = str(uuid.uuid4())
        explainability = build_explainability_record(
            expense_id=expense_id,
            policy_version=1,
            rule_result=rule_result,
            risk_score=risk_score,
            risk_band=risk_band,
            signals=signals_applied,
            recommended_lane="auto" if risk_band == "Low" else "manager",
        )
        explainability["has_alcohol"] = detected_alcohol
        explainability["line_items"] = line_items

        # 6. Save Expense Record
        # Compliant unfiled/draft expenses stay in "Draft" (ready to file) so
        # the UI never implies reimbursement is already approved before a claim
        # is submitted and approved. Violations and duplicates stay "Flagged".
        all_violations = rule_result.hard_stops + rule_result.violations
        status = "Draft" if rule_result.is_compliant and not is_dup else "Flagged"
        reason = (
            f"Policy violation: {all_violations[0].message}"
            if all_violations
            else (f"Duplicate receipt ({dup_type})" if is_dup else "Within policy limits — ready to file in a claim.")
        )

        expense = {
            "id": expense_id,
            "employee_id": str(user.id),
            "employee_name": employee_name,
            "company_id": company_id,
            "expense_type": raw_cat,
            "gl_code": resolve_gl_code(raw_cat),
            "transaction_date": extracted.get("date"),
            "vendor_name": extracted.get("merchant_name"),
            "city": extracted.get("city"),
            "payment_type": extracted.get("payment_type"),
            "invoice_number": extracted.get("invoice_number"),
            "receipt_url": image_url,
            "merchant_name": extracted.get("merchant_name"),
            "date": extracted.get("date"),
            "amount": normalized_amount,
            "currency": normalized_currency,
            "category": raw_cat,
            "business_purpose": business_purpose,
            "status": status,
            "risk_level": risk_band,
            "risk_score": risk_score,
            "reason": reason,
            "policy_snippet": all_violations[0].source_clause if all_violations else None,
            "gst": gst_inspection,
            "audit": explainability,
            "claim_id": claim_id or None,
            "image_url": image_url,
            "has_alcohol": detected_alcohol,
            "line_items": line_items,
            "created_at": datetime.utcnow().isoformat()
        }

        expense = await offload(apply_fx, expense)
        if is_dup:
            expense["duplicate_of"] = existing_exp_id

        within_allowance, allowance_msg = await offload(
            check_allowance_for_expense,
            company_id,
            str(user.id),
            raw_cat,
            expense.get("amount_base") if expense.get("amount_base") is not None else normalized_amount,
            extracted.get("date"),
            expense.get("base_currency"),
        )
        if not within_allowance and allowance_msg:
            expense["status"] = "Flagged"
            expense["reason"] = allowance_msg
            if isinstance(expense.get("audit"), dict):
                expense["audit"]["is_compliant"] = False
                expense["audit"].setdefault("rule_results", []).append({
                    "rule_id": "monthly-category-allowance",
                    "passed": False,
                    "message": allowance_msg,
                    "clause": "Monthly Category Allowance Limit",
                })

        await offload(insert_row, "expenses", expense, "Expense")

        # 7. Register receipt fingerprint evidence
        register_receipt_file(
            expense_id=expense_id,
            storage_path=image_url,
            sha256=file_sha256,
            phash=image_phash,
            mime=mime,
            size_bytes=len(content),
            company_id=company_id,
        )

        if claim_id:
            await offload(sync_claim_status_totals, claim_id)

        return {
            "success": True,
            "data": expense,
            "duplicate_of": existing_exp_id if is_dup else None,
            "risk_score": risk_score,
            "risk_band": risk_band,
            "gst_info": gst_inspection,
        }

    except HTTPException:
        raise
    except AIUnavailableError as e:
        logger.error("receipt AI unavailable task=%s failures=%s", e.task, e.failures)
        if e.task == VISION:
            detail = ("Image scanning is temporarily unavailable — please try "
                      "again shortly, or upload a PDF receipt.")
        else:
            detail = ("Receipt processing is temporarily unavailable — please "
                      "try again shortly.")
        raise HTTPException(status_code=503, detail=detail)
    except Exception as e:
        logger.exception("receipt processing failed")
        raise HTTPException(
            status_code=500,
            detail="Receipt processing failed unexpectedly. Please try again.")


# ───────────────── EXPENSES ─────────────────


@router.post("/expenses")
async def add_expense(
    expense_type: str = Form(...),
    amount: float = Form(...),
    transaction_date: str = Form(""),
    vendor_name: str = Form(""),
    currency: Optional[str] = Form(None),
    city: str = Form(""),
    payment_type: str = Form(""),
    business_purpose: str = Form(""),
    gl_code: str = Form(""),
    invoice_number: str = Form(""),
    employee_name: str = Form(""),
    company_id: str = Form("default"),
    claim_id: str = Form(""),
    principal: Principal = Depends(require_submitter)
):
    company_id = principal.company_id
    user = principal.user
    currency = (currency or get_company_currency(company_id)).strip().upper()
    if claim_id:
        await offload(load_own_claim, claim_id, principal)
    policy = await offload(get_policy, company_id)
    expense_payload = {
        "type": expense_type,
        "amount": amount,
        "currency": currency,
        "transaction_date": transaction_date,
        "vendor_name": vendor_name,
        "business_purpose": business_purpose,
        "city": city,
        "payment_type": payment_type,
        "invoice_number": invoice_number,
    }
    policy_context, retrieved = await build_policy_context(
        company_id, policy, expense_payload)
    audit_prompt = build_policy_audit_prompt(
        policy_context, expense_payload, cited=bool(retrieved))

    try:
        audit = await call_ai_json(
            messages=[{"role": "user", "content": audit_prompt}],
            task=TEXT,
            max_tokens=AUDIT_MAX_TOKENS,
            temperature=0,
        )
        audit = apply_citation(audit, retrieved)
    except Exception:
        audit = {
            "status": "Flagged",
            "reason": "Unable to validate against policy at this time.",
            "policy_snippet": "Policy check unavailable",
            "risk_level": "Medium",
        }

    checked_status = resolve_expense_status(
        audit.get("status"),
        reason=audit.get("reason"),
        amount=amount,
        allowed_limit=audit.get("allowed_limit"),
        detected_amount=audit.get("detected_amount"),
        over_limit_by=audit.get("over_limit_by"),
    )

    expense = {
        "id": str(uuid.uuid4()),
        "employee_id": str(user.id),
        "employee_name": employee_name,
        "company_id": company_id,
        "expense_type": expense_type,
        "gl_code": resolve_gl_code(expense_type),
        "amount": amount,
        "currency": currency,
        "business_purpose": business_purpose or None,
        # Compliant expenses stay "Draft" until submitted & approved in a claim.
        "status": "Draft" if checked_status == "Approved" else checked_status,
        "risk_level": audit.get("risk_level", "Medium"),
        "reason": compose_reason(audit, amount, currency, expense_type),
        "policy_snippet": audit.get("policy_snippet"),
        "policy_chunk_id": audit.get("policy_chunk_id"),
        "policy_section": audit.get("policy_section"),
        "citation_verified": audit.get("citation_verified"),
        "claim_id": claim_id or None,
        "created_at": datetime.utcnow().isoformat()
    }

    expense = await offload(apply_fx, expense)
    within_allowance, allowance_msg = await offload(
        check_allowance_for_expense,
        company_id,
        str(user.id),
        expense_type,
        expense.get("amount_base") if expense.get("amount_base") is not None else amount,
        transaction_date,
        expense.get("base_currency"),
    )
    if not within_allowance and allowance_msg:
        expense["status"] = "Flagged"
        expense["reason"] = allowance_msg
    expense = await offload(apply_duplicate_check, expense)
    duplicate_of = expense.pop("duplicate_of", None)
    res = await offload(insert_row, "expenses", expense, "Expense")
    if claim_id:
        await offload(sync_claim_status_totals, claim_id)
    return {"expense": res.data[0], "duplicate_of": duplicate_of}


@router.get("/expenses")
def list_expenses(
    claim_id: str = "",
    limit: int = 0,
    offset: int = 0,
    principal: Principal = Depends(get_principal),
):
    limit, offset = sanitize_paging(limit, offset)
    if claim_id:
        claim = load_claim_in_company(claim_id, principal.company_id)
        if not principal.is_privileged and str(claim.get("employee_id") or "") != principal.id:
            raise HTTPException(status_code=403, detail="You can only view expenses for your own claims.")
        q = db().table("expenses").select("*").eq("claim_id", claim_id)
    else:
        q = db().table("expenses").select("*").eq("employee_id", principal.id)

    if limit > 0:
        q = q.range(offset, offset + limit - 1)

    try:
        res = q.order("created_at", desc=True).execute()
    except Exception:
        res = q.execute()

    items = res.data or []
    for item in items:
        item["status"] = resolve_expense_status(
            item.get("status"),
            reason=item.get("reason"),
            amount=item.get("amount"),
        )
    return {
        "expenses": items,
        "paging": {
            "limit": limit,
            "offset": offset,
            "count": len(items),
            "total_count": None,
            "has_more": (limit > 0 and len(items) >= limit),
        }
    }


@router.get("/expenses/available")
def available_expenses(limit: int = 0, offset: int = 0, user=Depends(get_current_user)):
    limit, offset = sanitize_paging(limit, offset)
    q = db().table("expenses").select(
        "*").eq("employee_id", str(user.id)).is_("claim_id", "null")
    if limit > 0:
        q = q.range(offset, offset + limit - 1)

    try:
        res = q.order("created_at", desc=True).execute()
    except Exception:
        res = q.execute()

    items = res.data or []
    for item in items:
        item["status"] = resolve_expense_status(
            item.get("status"),
            reason=item.get("reason"),
            amount=item.get("amount"),
        )
    return {
        "expenses": items,
        "paging": {
            "limit": limit,
            "offset": offset,
            "count": len(items),
            "total_count": None,
            "has_more": (limit > 0 and len(items) >= limit),
        }
    }


def _load_owned_expense(expense_id: str, owner_id: str, *, require_draft_claim: bool = False, action: str = "modify") -> dict:
    """Return an expense row owned by owner_id, handling UUID vs str comparisons."""
    existing = db().table("expenses").select(
        "id,employee_id,claim_id").eq("id", expense_id).single().execute()
    if not existing.data or str(existing.data.get("employee_id") or "") != str(owner_id):
        raise HTTPException(status_code=404, detail="Expense not found")

    claim_id = existing.data.get("claim_id")
    if require_draft_claim and claim_id:
        c_res = db().table("claims").select("status,current_lane,submitted_at").eq("id", claim_id).limit(1).execute()
        c_row = c_res.data[0] if c_res.data else {}
        claim_status = str(c_row.get("status") or "Draft")
        is_unsubmitted_draft = (
            str(c_row.get("current_lane") or "").strip().lower() == "draft"
            and not c_row.get("submitted_at")
        )
        if claim_status not in ("Draft", "Returned", "") and not is_unsubmitted_draft:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot {action} an expense attached to a submitted or approved claim.",
            )
    return existing.data


@router.post("/expenses/{expense_id}/attach")
def attach_expense(expense_id: str, claim_id: str = Form(...), principal: Principal = Depends(get_principal)):
    _load_owned_expense(expense_id, principal.id)

    # The expense being the caller's was already checked; the claim being the
    # caller's was not. Without this, an employee could attach their expense
    # to a stranger's claim and silently change that claim's total and status.
    load_own_claim(claim_id, principal)

    res = db().table("expenses").update(
        {"claim_id": claim_id}).eq("id", expense_id).execute()
    sync_claim_status_totals(claim_id)
    return {"expense": res.data[0] if res.data else {"id": expense_id, "claim_id": claim_id}}


@router.get("/receipts/{expense_id}")
def receipt_link(expense_id: str, principal: Principal = Depends(get_principal)):
    """A short-lived URL for one receipt image.

    Receipts used to be served straight off the `/uploads` static mount, which
    means anyone holding a URL could read anyone's receipt with no token at
    all. Access is checked here instead: the owner, or an approver in the same
    company who may legitimately need to see what they are approving.
    """
    try:
        res = (
            db().table("expenses")
            .select("id,employee_id,company_id,receipt_url,image_url")
            .eq("id", expense_id)
            .limit(1)
            .execute()
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("receipt lookup failed for expense %s", expense_id)
        raise HTTPException(
            status_code=503, detail="Could not load that receipt. Try again shortly.")

    rows = res.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Receipt not found")
    row = rows[0]

    is_owner = str(row.get("employee_id") or "") == principal.id
    same_company = str(row.get("company_id") or "default") == principal.company_id
    if not (is_owner or (principal.is_privileged and same_company)):
        raise HTTPException(status_code=404, detail="Receipt not found")

    stored = row.get("receipt_url") or row.get("image_url")
    url = resolve_receipt_url(stored)
    if not url:
        raise HTTPException(
            status_code=404,
            detail="This receipt is no longer available. Receipts uploaded before "
                   "object storage was enabled are lost when the server restarts.",
        )
    return {"url": url, "expires_in": RECEIPT_URL_TTL_SECONDS}


# ───────────────── EXPENSE MANAGEMENT EXTRAS ─────────────────


@router.delete("/expenses/{expense_id}")
def delete_expense(expense_id: str, user=Depends(get_current_user)):
    existing_row = _load_owned_expense(
        expense_id, str(user.id), require_draft_claim=True, action="delete"
    )
    claim_id = existing_row.get("claim_id")

    db().table("expenses").delete().eq("id", expense_id).execute()
    if claim_id:
        sync_claim_status_totals(claim_id)
    return {"success": True, "deleted": expense_id}


@router.post("/expenses/{expense_id}/detach")
def detach_expense(expense_id: str, user=Depends(get_current_user)):
    existing_row = _load_owned_expense(
        expense_id, str(user.id), require_draft_claim=True, action="detach"
    )
    claim_id = existing_row.get("claim_id")

    res = db().table("expenses").update(
        {"claim_id": None}).eq("id", expense_id).execute()
    if claim_id:
        sync_claim_status_totals(claim_id)
    return {"expense": res.data[0] if res.data else {"id": expense_id, "claim_id": None}}


@router.get("/expenses/export.csv")
def export_expenses_csv(user=Depends(get_current_user)):
    """Download the current user's expenses as a CSV file."""
    # Paged: a bare .execute() stops at 1000 rows without saying so, which
    # made a partial export look like a complete one.
    def _page():
        return (
            db().table("expenses").select("*")
            .eq("employee_id", str(user.id))
            .order("created_at", desc=True)
        )

    try:
        rows = fetch_all_rows(_page)
    except Exception:
        logger.exception("CSV export query failed for user %s", user.id)
        raise HTTPException(
            status_code=503,
            detail="Could not build your export right now. Please try again shortly.",
        )

    cols = ["transaction_date", "expense_type", "vendor_name", "city",
            "amount", "currency", "amount_base", "base_currency", "fx_rate",
            "payment_type", "business_purpose",
            "invoice_number", "status", "risk_level", "reason", "claim_id", "created_at"]

    def esc(v):
        s = "" if v is None else str(v)
        if any(c in s for c in [",", '"', "\n"]):
            s = '"' + s.replace('"', '""') + '"'
        return s

    lines = [",".join(cols)]
    for r in rows:
        r["status"] = resolve_expense_status(
            r.get("status"), reason=r.get("reason"), amount=r.get("amount"))
        r["vendor_name"] = r.get("vendor_name") or r.get("merchant_name")
        r["transaction_date"] = r.get("transaction_date") or r.get("date")
        r["expense_type"] = r.get("expense_type") or r.get("category")
        lines.append(",".join(esc(r.get(c)) for c in cols))

    csv_text = "\n".join(lines)
    return Response(
        content=csv_text,
        media_type="text/csv",
        headers={
            "Content-Disposition": "attachment; filename=audixa_expenses.csv"},
    )


@router.post("/expenses/mileage")
async def add_mileage_expense(
    distance: float = Form(...),
    unit: str = Form("km"),
    transaction_date: str = Form(""),
    business_purpose: str = Form(...),
    from_location: str = Form(""),
    to_location: str = Form(""),
    cost_center: str = Form(""),
    project_code: str = Form(""),
    employee_name: str = Form(""),
    claim_id: str = Form(""),
    principal: Principal = Depends(require_submitter),
):
    """Claim a journey by distance rather than by receipt.

    No AI call at all. There is nothing to OCR and no judgement to make: the
    amount is distance times the company's published rate, so it is computed
    here where it is exact, free and instant. Refused outright when no rate is
    on file — reimbursing at an invented number would be worse than refusing.
    """
    unit = (unit or "km").strip().lower()
    if unit not in mileage.VALID_UNITS:
        raise HTTPException(
            status_code=400, detail="Distance unit must be 'km' or 'mi'.")
    try:
        dist = float(distance)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Distance must be a number.")
    if dist <= 0:
        raise HTTPException(status_code=400, detail="Distance must be greater than zero.")
    if dist > mileage.MAX_REASONABLE_DISTANCE:
        raise HTTPException(
            status_code=400,
            detail=f"{dist:g}{unit} looks like a typo for a single journey. "
                   "Split it into legs if it is genuine.")

    if claim_id:
        await offload(load_own_claim, claim_id, principal)

    rate_row = await offload(mileage.get_mileage_rate, principal.company_id, unit)
    if not rate_row:
        raise HTTPException(
            status_code=409,
            detail=f"No mileage rate is set for {unit}. Ask your finance team to "
                   "add one before claiming mileage.")

    computed = mileage.compute_mileage(dist, unit, rate_row)
    route = " → ".join([p for p in (from_location.strip(), to_location.strip()) if p])

    expense = {
        "id": str(uuid.uuid4()),
        "employee_id": principal.id,
        "employee_name": employee_name,
        "company_id": principal.company_id,
        "expense_type": "Mileage",
        "category": "Mileage",
        "amount": computed["amount"],
        "currency": computed["currency"],
        "transaction_date": transaction_date or None,
        "vendor_name": route or "Personal vehicle",
        "business_purpose": business_purpose,
        "distance": computed["distance"],
        "distance_unit": computed["distance_unit"],
        "mileage_rate": computed["mileage_rate"],
        "cost_center": cost_center or None,
        "project_code": project_code or None,
        # A computed mileage amount is ready to file, not approved for payout
        # yet — reimbursement approval happens only at the claim level.
        "status": "Draft",
        "risk_level": "Low",
        "reason": (f"Mileage: {computed['distance']:g}{unit} at "
                   f"{computed['currency']} {computed['mileage_rate']}/{unit} "
                   f"= {computed['currency']} {computed['amount']:.2f}. "
                   "Ready to file in a claim."),
        "policy_snippet": f"Company mileage rate, effective {rate_row.get('effective_from')}.",
        "receipt_missing": False,
        "claim_id": claim_id or None,
        "created_at": datetime.utcnow().isoformat(),
    }

    expense = await offload(apply_fx, expense)
    res = await offload(insert_row, "expenses", expense, "Mileage expense")
    if claim_id:
        await offload(sync_claim_status_totals, claim_id)

    return {"expense": res.data[0] if res.data else expense, "computed": computed}


@router.get("/expenses/mileage-rate")
def mileage_rate(unit: str = "km", principal: Principal = Depends(get_principal)):
    """Whether mileage can be claimed, and at what rate.

    The form asks before it renders, so an employee is told the rate is
    missing rather than discovering it after typing out a journey.
    """
    row = mileage.get_mileage_rate(principal.company_id, unit)
    if not row:
        return {
            "available": False,
            "unit": unit,
            "company_id": principal.company_id,
            "can_configure": principal.can_edit_policy,
            "detail": "No mileage rate has been set for your company.",
        }
    return {
        "available": True,
        "company_id": principal.company_id,
        "can_configure": principal.can_edit_policy,
        **row,
    }


@router.post("/expenses/{expense_id}/missing-receipt")
def declare_missing_receipt(
    expense_id: str,
    reason: str = Body(..., embed=True),
    principal: Principal = Depends(get_principal),
):
    """Declare that a receipt is genuinely unavailable.

    Receipts get lost. Without a path for it people either fabricate one or
    absorb the cost quietly, and neither is visible to finance. Recording it
    as a fact on the row -- rather than as a sentence buried in
    business_purpose -- is what makes the pattern reportable.

    It does not approve anything: the expense is flagged for human review,
    because an unevidenced claim is exactly what a person should look at.
    """
    text = str(reason or "").strip()
    if len(text) < 10:
        raise HTTPException(
            status_code=400,
            detail="Explain briefly what happened to the receipt — finance reviews these.")
    if len(text) > 600:
        text = text[:600]

    existing = (
        db().table("expenses")
        .select("id,employee_id,claim_id,receipt_url,status")
        .eq("id", expense_id).limit(1).execute().data or []
    )
    if not existing or str(existing[0].get("employee_id") or "") != principal.id:
        raise HTTPException(status_code=404, detail="Expense not found")
    if existing[0].get("receipt_url"):
        raise HTTPException(
            status_code=400,
            detail="This expense already has a receipt attached.")

    res = (
        db().table("expenses")
        .update({
            "receipt_missing": True,
            "missing_receipt_reason": text,
            "status": "Flagged",
            "risk_level": "Medium",
            "reason": "No receipt provided; employee declaration recorded. "
                      "Requires manual review.",
        })
        .eq("id", expense_id).execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Expense not found")

    claim_id = existing[0].get("claim_id")
    if claim_id:
        sync_claim_status_totals(claim_id)

    logger.info("missing receipt declared expense=%s by=%s", expense_id, principal.id)
    return {"success": True, "expense": res.data[0]}


# ── EXPLAINABILITY RECORD & LINE DECISION (§6.5 & §5) ───────────────


@router.get("/expenses/{expense_id}/audit")
def get_expense_audit(
    expense_id: str,
    principal: Principal = Depends(get_principal),
):
    """Retrieve immutable Explainability Record (§6.5) for an expense."""
    res = db().table("expenses").select("*").eq("id", expense_id).limit(1).execute()
    rows = res.data or []
    if not rows:
        raise HTTPException(404, "Expense not found")
    expense = rows[0]

    if str(expense.get("company_id") or "default") != principal.company_id:
        raise HTTPException(404, "Expense not found")

    # If audit JSON is stored, return directly with flattened properties
    audit_data = expense.get("audit")
    if audit_data and isinstance(audit_data, dict):
        resp: dict[str, Any] = {"expense_id": expense_id, "audit": audit_data}
        for k, v in audit_data.items():
            if k not in resp:
                resp[k] = v
        # Ensure rule_results has detailed rule items
        if "rule_results" not in resp and "rules_evaluated" in resp:
            resp["rule_results"] = [
                {"rule_id": r, "passed": True} if isinstance(r, str) else r
                for r in (resp.get("rules_evaluated") or [])
            ]
        if "line_items" not in resp and expense.get("line_items"):
            resp["line_items"] = expense.get("line_items")
        return resp

    # Construct dynamic explainability if legacy row
    emp_context = {
        "grade": principal.profile.get("grade", "L3"),
        "city_tier": principal.profile.get("home_city_tier", "Tier-1"),
    }
    rule_res = evaluate_expense_rules(expense, employee_context=emp_context)
    score, band, signals = calculate_risk_score(rule_res, expense)
    record = build_explainability_record(
        expense_id=expense_id,
        policy_version=1,
        rule_result=rule_res,
        risk_score=score,
        risk_band=band,
        signals=signals,
        recommended_lane="auto" if band == "Low" else "manager",
    )
    resp = {"expense_id": expense_id, "audit": record}
    resp.update(record)
    if expense.get("line_items"):
        resp["line_items"] = expense.get("line_items")
    return resp


@router.post("/expenses/{expense_id}/decision")
def decide_expense_line(
    expense_id: str,
    status: str = Body(..., embed=True),
    approved_amount: Optional[float] = Body(None, embed=True),
    comment: str = Body("", embed=True),
    principal: Principal = Depends(get_principal),
):
    """Line-level approval, partial approval, or rejection by reviewer."""
    if not principal.is_privileged:
        raise HTTPException(403, "Only managers or finance can make line-item decisions.")

    res = db().table("expenses").select("*").eq("id", expense_id).limit(1).execute()
    rows = res.data or []
    if not rows:
        raise HTTPException(404, "Expense not found")
    expense = rows[0]

    if str(expense.get("company_id") or "default") != principal.company_id:
        raise HTTPException(404, "Expense not found")

    # No self-decision
    if str(expense.get("employee_id") or "") == principal.id:
        raise HTTPException(403, "Self-approval violation: You cannot decide your own expense line.")

    target_status = "Approved" if status in {"Approved", "approve"} else ("Rejected" if status in {"Rejected", "reject"} else "Flagged")
    update_data: dict[str, Any] = {"status": target_status}
    if approved_amount is not None:
        update_data["approved_amount"] = round(float(approved_amount), 2)
    if comment:
        update_data["reason"] = comment

    upd = db().table("expenses").update(update_data).eq("id", expense_id).execute()
    updated_exp = upd.data[0] if upd.data else expense

    claim_id = expense.get("claim_id")
    if claim_id:
        sync_claim_status_totals(claim_id)

    return {"success": True, "expense": updated_exp}
