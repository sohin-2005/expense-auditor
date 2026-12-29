import logging
import uuid
from datetime import datetime
from typing import Optional, List, Dict, Any

from fastapi import APIRouter, Body, Depends, Form, HTTPException, Query
from db import db, insert_row
from deps import (
    Principal, get_current_user, get_principal, load_claim_in_company,
    load_own_claim, require_finance, require_submitter
)
from domain.money import CLAIM_SYNC_COLUMNS, claim_total_base, get_company_currency
from domain.rules import evaluate_expense_rules
from domain.risk import calculate_risk_score
from domain.routing import route_claim_by_matrix
from domain.state_machine import (
    transition_claim, DRAFT, PROCESSING, AUTO_APPROVED, PENDING_MANAGER,
    PENDING_FINANCE, PENDING_CFO, APPROVED, PARTIALLY_APPROVED, NEEDS_INFO,
    RETURNED, REJECTED, SCHEDULED, PAID
)
from domain.status import canonical_status
from domain.util import sanitize_paging
from services.claims import enrich_claims_with_ai_summary

logger = logging.getLogger(__name__)

router = APIRouter()


def _company_has_cfo(company_id: str) -> bool:
    """True if at least one user in the company holds the CFO / Executive role."""
    try:
        rows = (
            db().table("profiles")
            .select("id")
            .eq("company_id", str(company_id))
            .eq("role", "cfo")
            .limit(1)
            .execute()
            .data or []
        )
        return bool(rows)
    except Exception:
        return False


# ───────────────── CLAIMS LIFECYCLE ─────────────────


@router.post("/claims")
def create_claim(
    report_name: str = Form(...),
    entity: str = Form(...),
    employee_name: str = Form(""),
    department: Optional[str] = Form(None),
    cost_center: Optional[str] = Form(None),
    project_code: Optional[str] = Form(None),
    company_id: str = Form("default"),
    principal: Principal = Depends(require_submitter)
):
    """Create a new expense claim in Draft state."""
    company_id = principal.company_id
    user = principal.user
    company_currency = get_company_currency(company_id)
    claim = {
        "id": str(uuid.uuid4()),
        "report_name": report_name,
        "title": report_name,
        "entity": entity,
        "employee_id": str(user.id),
        "employee_name": employee_name or principal.profile.get("full_name") or "",
        "company_id": company_id,
        "department": department or principal.profile.get("department"),
        "cost_center": cost_center or principal.profile.get("default_cost_center"),
        "project_code": project_code,
        "currency": company_currency,
        "total_amount": 0,
        "status": DRAFT,
        "current_lane": "draft",
        "risk_score": 0,
        "risk_band": "Low",
        "created_at": datetime.utcnow().isoformat(),
        "updated_at": datetime.utcnow().isoformat(),
    }

    res = insert_row("claims", claim, "Claim")
    return {"claim": res.data[0]}


@router.get("/claims/my")
def my_claims(limit: int = 0, offset: int = 0, user=Depends(get_current_user)):
    limit, offset = sanitize_paging(limit, offset)

    def build_base_query():
        q = db().table("claims").select("*").eq("employee_id", str(user.id))
        if limit > 0:
            q = q.range(offset, offset + limit - 1)
        return q

    try:
        res = build_base_query().order("created_at", desc=True).execute()
    except Exception:
        try:
            res = build_base_query().order("id", desc=True).execute()
        except Exception:
            res = build_base_query().execute()

    items = enrich_claims_with_ai_summary(res.data or [])
    return {
        "claims": items,
        "paging": {
            "limit": limit,
            "offset": offset,
            "count": len(items),
            "total_count": None,
            "has_more": (limit > 0 and len(items) >= limit),
        }
    }


@router.get("/claims")
def all_claims(
    limit: int = 0,
    offset: int = 0,
    status: Optional[str] = Query(None),
    principal: Principal = Depends(require_finance)
):
    limit, offset = sanitize_paging(limit, offset)
    if limit <= 0:
        limit = 200

    q = db().table("claims").select("*").eq("company_id", principal.company_id)
    if status:
        q = q.eq("status", status)

    try:
        res = q.order("created_at", desc=True).range(offset, offset + limit - 1).execute()
    except Exception:
        res = q.order("id", desc=True).range(offset, offset + limit - 1).execute()

    items = enrich_claims_with_ai_summary(res.data or [])
    return {
        "claims": items,
        "paging": {
            "limit": limit,
            "offset": offset,
            "count": len(items),
            "has_more": len(items) >= limit,
        },
    }


@router.get("/claims/{claim_id}")
def get_claim(claim_id: str, principal: Principal = Depends(get_principal)):
    """Fetch complete claim dossier including line expenses, events, and approval steps."""
    claim = load_claim_in_company(claim_id, principal.company_id)
    
    # Expenses in claim
    exp_res = db().table("expenses").select("*").eq("claim_id", claim_id).execute()
    expenses = exp_res.data or []

    # Events audit trail
    evt_res = db().table("claim_events").select("*").eq("claim_id", claim_id).order("created_at", desc=False).execute()
    events = evt_res.data or []

    # Approval steps
    step_res = db().table("approval_steps").select("*").eq("claim_id", claim_id).order("step_order", desc=False).execute()
    steps = step_res.data or []

    return {
        "claim": claim,
        "expenses": expenses,
        "events": events,
        "approval_steps": steps,
    }


# ── PRE-SUBMIT CHECK & SHIFT-LEFT AUDIT (§4 Step 2) ─────────────────


@router.post("/claims/{claim_id}/precheck")
def precheck_claim(claim_id: str, principal: Principal = Depends(get_principal)):
    """Evaluate draft claim before submission, returning inline warnings and fix-it actions."""
    load_own_claim(claim_id, principal)

    res = db().table("expenses").select("*").eq("claim_id", claim_id).execute()
    items = res.data or []
    if not items:
        return {"warnings": [], "fix_its": [], "predicted_lane": "auto", "can_submit": False}

    total_inr = sum(float(e.get("amount_inr") or e.get("amount") or 0.0) for e in items)
    warnings = []
    fix_its = []
    has_hard_stops = False
    max_risk = 0

    emp_ctx = {
        "grade": principal.profile.get("grade", "L3"),
        "city_tier": principal.profile.get("home_city_tier", "Tier-1"),
    }

    for e in items:
        rule_res = evaluate_expense_rules(e, employee_context=emp_ctx)
        score, band, signals = calculate_risk_score(rule_res, e)
        max_risk = max(max_risk, score)

        if rule_res.hard_stops:
            has_hard_stops = True
            for h in rule_res.hard_stops:
                warnings.append({
                    "expense_id": e.get("id"),
                    "category": e.get("category"),
                    "severity": "high",
                    "title": "Prohibited Spend",
                    "message": h.message,
                })
                fix_its.append({
                    "expense_id": e.get("id"),
                    "action": "remove_expense",
                    "label": f"Remove {e.get('category')} expense before submission",
                })

        for v in rule_res.violations:
            warnings.append({
                "expense_id": e.get("id"),
                "category": e.get("category"),
                "severity": v.severity,
                "title": f"{v.rule_type.replace('_', ' ').title()}",
                "message": v.message,
                "delta": v.delta,
            })
            if v.rule_type == "amount_cap":
                fix_its.append({
                    "expense_id": e.get("id"),
                    "action": "add_attendees",
                    "label": f"Add attendees to divide meal cap (₹{v.actual:,.0f} vs cap ₹{v.limit:,.0f})",
                })
            elif v.rule_type == "receipt_required":
                fix_its.append({
                    "expense_id": e.get("id"),
                    "action": "attach_receipt",
                    "label": "Attach receipt invoice",
                })
            elif v.rule_type == "document_type":
                fix_its.append({
                    "expense_id": e.get("id"),
                    "action": "replace_invoice",
                    "label": "Replace payment screenshot with official GST invoice",
                })

    effective_band = "Low" if max_risk < 25 and not has_hard_stops else ("Medium" if max_risk < 60 and not has_hard_stops else "High")
    has_cfo = _company_has_cfo(principal.company_id)
    routing = route_claim_by_matrix(
        total_inr,
        effective_band,
        has_hard_stops=has_hard_stops,
        submitter_role=principal.role,
        has_cfo_in_company=has_cfo,
    )

    if principal.role == "finance" and not has_cfo:
        warnings.append({
            "expense_id": None,
            "category": "Governance",
            "severity": "medium",
            "title": "Executive Approval",
            "message": "Finance team claims route to CFO / Executive approval. Ask your Admin to appoint a CFO in People if none is assigned yet.",
        })

    return {
        "claim_total_inr": round(total_inr, 2),
        "risk_score": max_risk,
        "risk_band": effective_band,
        "predicted_lane": routing["lane"],
        "is_auto_approvable": routing["is_auto_approved"],
        "has_cfo": has_cfo,
        "warnings": warnings,
        "fix_its": fix_its,
        "can_submit": len(items) > 0 and not has_hard_stops,
    }


# ── CLAIM SUBMISSION & MATRIX ROUTING ───────────────────────────────


@router.post("/claims/{claim_id}/submit")
def submit_claim(claim_id: str, principal: Principal = Depends(get_principal)):
    """Submit a claim for AI audit and matrix-based routing."""
    claim = load_own_claim(claim_id, principal)

    res = db().table("expenses").select("*").eq("claim_id", claim_id).execute()
    items = res.data or []
    if not items:
        raise HTTPException(status_code=400, detail="Add at least one expense before submitting this claim.")

    # 1. Transition Draft -> Processing
    processing_claim = transition_claim(
        claim_id=claim_id,
        to_state=PROCESSING,
        actor_id=principal.id,
        actor_role=principal.role,
        actor_type="user",
        comment="Claim submitted by employee",
        claim=claim,
    )

    # 2. Run deterministic audit and calculate INR totals
    total_inr = 0.0
    max_risk = 0
    has_hard_stops = False
    emp_ctx = {
        "grade": principal.profile.get("grade", "L3"),
        "city_tier": principal.profile.get("home_city_tier", "Tier-1"),
    }

    for e in items:
        amt = float(e.get("amount_inr") or e.get("amount") or 0.0)
        total_inr += amt

        rule_res = evaluate_expense_rules(e, employee_context=emp_ctx)
        score, band, signals = calculate_risk_score(rule_res, e)
        max_risk = max(max_risk, score)
        if rule_res.hard_stops:
            has_hard_stops = True

        # Store risk and audit data on expense
        db().table("expenses").update({
            "risk_score": score,
            "status": "Approved" if rule_res.is_compliant else "Flagged",
        }).eq("id", e.get("id")).execute()

    # 3. Route Claim via Approval Matrix
    effective_band = "Low" if max_risk < 25 and not has_hard_stops else ("Medium" if max_risk < 60 and not has_hard_stops else "High")
    has_cfo = _company_has_cfo(principal.company_id)
    routing = route_claim_by_matrix(
        total_inr,
        effective_band,
        has_hard_stops=has_hard_stops,
        submitter_role=principal.role,
        has_cfo_in_company=has_cfo,
    )

    target_state = routing["target_state"]

    # 4. Transition Processing -> Target State (AutoApproved, PendingManager, PendingFinance)
    updated_claim = transition_claim(
        claim_id=claim_id,
        to_state=target_state,
        actor_id="audit_engine",
        actor_role="system",
        actor_type="system",
        comment=routing["reason"],
        claim=processing_claim or {**claim, "status": PROCESSING},
        payload={
            "risk_score": max_risk,
            "risk_band": effective_band,
            "total_inr": total_inr,
            "lane": routing["lane"],
            "is_sampled": routing["is_sampled"],
        }
    )

    # 5. Populate Approval Steps for Human Reviewers
    try:
        for idx, role_name in enumerate(routing["required_steps"], start=1):
            db().table("approval_steps").insert({
                "claim_id": claim_id,
                "step_order": idx,
                "approver_role": role_name,
                "decision": "pending",
            }).execute()
    except Exception as e:
        logger.warning("Could not insert approval_steps for claim %s: %s", claim_id, e)

    # 6. Update claim metadata
    db().table("claims").update({
        "total_amount": round(total_inr, 2),
        "risk_score": max_risk,
        "risk_band": effective_band,
        "current_lane": routing["lane"],
        "is_sampled": routing["is_sampled"],
        "submitted_at": datetime.utcnow().isoformat(),
    }).eq("id", claim_id).execute()

    logger.info(
        "Claim %s submitted: total=₹%s risk=%s lane=%s state=%s",
        claim_id, total_inr, max_risk, routing["lane"], target_state
    )

    return {
        "success": True,
        "claim": updated_claim,
        "lane": routing["lane"],
        "risk_score": max_risk,
        "risk_band": effective_band,
        "is_auto_approved": routing["is_auto_approved"],
        "is_sampled": routing["is_sampled"],
        "message": routing["reason"],
        "derived_status": "Approved" if all(e.get("status") == "Approved" for e in items) else "Flagged",
    }


# ── STATE TRANSITIONS & APPROVAL QUEUE ──────────────────────────────


@router.post("/claims/{claim_id}/transition")
def authorized_transition(
    claim_id: str,
    to_state: str = Body(..., embed=True),
    comment: str = Body("", embed=True),
    principal: Principal = Depends(get_principal),
):
    """Authorized claim transition gateway following §5 claim state machine."""
    claim = load_claim_in_company(claim_id, principal.company_id)

    updated = transition_claim(
        claim_id=claim_id,
        to_state=to_state,
        actor_id=principal.id,
        actor_role=principal.role,
        actor_type="user",
        comment=comment,
    )
    return {"success": True, "claim": updated}


@router.post("/claims/{claim_id}/info-request")
def request_info(
    claim_id: str,
    question: str = Body(..., embed=True),
    principal: Principal = Depends(require_finance),
):
    """Reviewer requests clarification or documents from submitter (Needs Info state)."""
    claim = load_claim_in_company(claim_id, principal.company_id)
    if not question.strip():
        raise HTTPException(400, "Please provide the information request message.")

    updated = transition_claim(
        claim_id=claim_id,
        to_state=NEEDS_INFO,
        actor_id=principal.id,
        actor_role=principal.role,
        actor_type="user",
        comment=question.strip(),
        payload={"info_request": question.strip()},
    )
    return {"success": True, "claim": updated}


@router.post("/claims/{claim_id}/info-response")
def respond_info(
    claim_id: str,
    response: str = Body(..., embed=True),
    principal: Principal = Depends(get_principal),
):
    """Submitter responds to a reviewer's information request, returning claim to review."""
    claim = load_own_claim(claim_id, principal)
    if not response.strip():
        raise HTTPException(400, "Please provide your response.")

    lane_key = str(claim.get("current_lane") or "").strip().lower()
    if lane_key == "cfo":
        target = PENDING_CFO
    elif lane_key == "finance":
        target = PENDING_FINANCE
    else:
        target = PENDING_MANAGER
    updated = transition_claim(
        claim_id=claim_id,
        to_state=target,
        actor_id=principal.id,
        actor_role=principal.role,
        actor_type="user",
        comment=response.strip(),
        payload={"info_response": response.strip()},
    )
    return {"success": True, "claim": updated}


@router.get("/approvals")
def approvals(
    lane: Optional[str] = Query(None),
    principal: Principal = Depends(require_finance)
):
    """Approval queue with AI briefs and multi-lane filtering (Manager, Finance, CFO, Sampled)."""
    q = db().table("claims").select("*").eq("company_id", principal.company_id)

    if lane == "manager":
        q = q.in_("status", [PENDING_MANAGER, "Pending Approval"])
    elif lane == "finance":
        q = q.eq("status", PENDING_FINANCE)
    elif lane == "cfo":
        q = q.eq("status", PENDING_CFO)
    elif lane == "sampled":
        q = q.eq("status", AUTO_APPROVED).eq("is_sampled", True)
    else:
        if principal.role == "cfo":
            statuses = [PENDING_CFO]
        elif principal.role == "finance":
            statuses = [PENDING_MANAGER, "Pending Approval", PENDING_FINANCE, AUTO_APPROVED]
        else:
            statuses = [PENDING_MANAGER, "Pending Approval"]
        q = q.in_("status", statuses)

    res = q.order("submitted_at", desc=False).execute()
    items = [c for c in (res.data or []) if str(c.get("employee_id") or "") != principal.id]

    scoped_to_reports = False
    roles_by_id: Dict[str, str] = {}
    try:
        prof_rows = (
            db().table("profiles")
            .select("id,role,manager_id")
            .eq("company_id", principal.company_id)
            .execute()
            .data or []
        )
        roles_by_id = {str(r["id"]): str(r.get("role") or "employee").strip().lower() for r in prof_rows if r.get("id")}
        if principal.role == "manager":
            direct_ids = {str(r["id"]) for r in prof_rows if r.get("id") and str(r.get("manager_id") or "") == principal.id}
            if direct_ids:
                scoped_to_reports = True
                items = [c for c in items if str(c.get("employee_id") or "") in direct_ids]
    except Exception:
        logger.debug("approvals profile metadata lookup skipped", exc_info=True)

    base_currency = get_company_currency(principal.company_id)

    # Generate Approver Briefs (§4 Step 4)
    approvals_list = []
    for c in enrich_claims_with_ai_summary(items):
        total = float(c.get("total_amount") or 0.0)
        risk = int(c.get("risk_score") or 0)

        suggested = "Approve" if risk < 30 else ("Review Exceptions" if risk < 60 else "Reject / Request Info")
        brief = f"{base_currency} {total:,.2f} · Risk: {c.get('risk_band', 'Low')} ({risk}/100). Suggested: {suggested}."

        c["ai_approver_brief"] = brief
        c["suggested_action"] = suggested
        c["submitter_role"] = roles_by_id.get(str(c.get("employee_id") or ""), "employee")
        approvals_list.append(c)

    return {"approvals": approvals_list, "scoped_to_reports": scoped_to_reports, "base_currency": base_currency}


# ── BACKWARD COMPATIBLE OVERRIDE ALIAS ──────────────────────────────


@router.post("/claims/{claim_id}/override")
def override_claim(
    claim_id: str,
    status: str = Body(..., embed=True),
    comment: str = Body("", embed=True),
    principal: Principal = Depends(require_finance),
):
    """Backward-compatible override endpoint delegating to transition_claim()."""
    target = canonical_status(status, "")
    allowed = {"Approved", "Rejected", "Flagged"}
    if target not in allowed:
        raise HTTPException(status_code=400, detail="Invalid status")

    claim = load_claim_in_company(claim_id, principal.company_id)
    if str(claim.get("employee_id") or "") == principal.id:
        raise HTTPException(
            status_code=403,
            detail="You cannot override your own claim. Ask another approver.",
        )

    target_state = APPROVED if target == "Approved" else (REJECTED if target == "Rejected" else PENDING_FINANCE)
    updated = transition_claim(
        claim_id=claim_id,
        to_state=target_state,
        actor_id=principal.id,
        actor_role=principal.role,
        actor_type="user",
        comment=comment,
        claim=claim,
    )
    return {"claim": updated}


REIMBURSEMENT_STATES = ("Not started", "Scheduled", "Paid")


@router.post("/claims/{claim_id}/reimbursement")
def set_reimbursement(
    claim_id: str,
    status: str = Body(..., embed=True),
    reference: str = Body("", embed=True),
    principal: Principal = Depends(require_finance),
):
    """Record where an approved claim is in the payment run.

    Approved is not the same as paid, and the gap between them is where 'when
    do I get my money' lives — tracking it separately from the approval verdict
    lets the app answer it rather than the employee emailing finance.
    """
    normalized = str(status or "").strip().title()
    if normalized not in REIMBURSEMENT_STATES:
        raise HTTPException(
            status_code=400,
            detail=f"Reimbursement status must be one of: {', '.join(REIMBURSEMENT_STATES)}.")

    claim = load_claim_in_company(claim_id, principal.company_id)

    # Paying out something that was never approved is the mistake this guard exists for.
    if normalized != "Not started" and str(claim.get("status")) != APPROVED:
        raise HTTPException(
            status_code=400,
            detail=f"This claim is {claim.get('status')}, not Approved. "
                   "Approve it before scheduling payment.")

    payload = {
        "reimbursement_status": normalized,
        "reimbursement_reference": (reference or "").strip() or None,
    }
    if normalized == "Paid":
        payload["reimbursed_at"] = datetime.utcnow().isoformat()

    res = db().table("claims").update(payload).eq("id", claim_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Claim not found")

    logger.info("reimbursement %s claim=%s by=%s", normalized, claim_id, principal.id)
    return {"success": True, "claim": res.data[0]}


@router.delete("/claims/{claim_id}")
def delete_claim(claim_id: str, principal: Principal = Depends(require_submitter)):
    """Delete an employee's draft, returned, flagged, pending, or rejected claim.

    Any claim that has not yet been approved or paid can be withdrawn/deleted
    by its owner. Attached expenses are safely detached back to 'Unfiled
    Expenses' rather than permanently lost.

    Approved, AutoApproved, PartiallyApproved, Scheduled, or Paid claims cannot
    be deleted because they belong to the immutable financial audit trail.
    """
    claim = load_own_claim(claim_id, principal)
    raw_status = str(claim.get("status") or "")
    status_key = raw_status.strip().lower().replace(" ", "").replace("_", "")
    is_unsubmitted_draft = (
        str(claim.get("current_lane") or "").strip().lower() == "draft"
        and not claim.get("submitted_at")
    )
    immutable_states = {
        "approved",
        "autoapproved",
        "partiallyapproved",
        "scheduled",
        "paid",
        "payoutfailed",
    }
    if status_key in immutable_states and not is_unsubmitted_draft:
        raise HTTPException(
            status_code=400,
            detail="Approved or paid claims form part of the immutable financial audit trail and cannot be deleted.",
        )

    # Detach any attached expenses so they return to unfiled. Reset previously
    # "Approved" line statuses back to "Draft" so unfiled expenses never look
    # approved for payout; keep "Flagged"/"Rejected" warnings intact.
    db().table("expenses").update({"status": "Draft"}).eq("claim_id", claim_id).eq("status", "Approved").execute()
    db().table("expenses").update({"claim_id": None}).eq("claim_id", claim_id).execute()

    # Delete the claim record (approval_steps & claim_events cascade)
    db().table("claims").delete().eq("id", claim_id).execute()

    logger.info("claim deleted id=%s status=%s by=%s", claim_id, raw_status, principal.id)
    return {
        "success": True,
        "claim_id": claim_id,
        "detail": "Claim deleted. Attached expenses have returned to unfiled expenses.",
    }

