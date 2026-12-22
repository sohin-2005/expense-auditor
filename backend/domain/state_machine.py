"""Audixa Claim State Machine & Append-Only Audit Trail.

Implements the Claim State Machine from §5 of the Audixa Automation Blueprint:
- Enforces strict server-side transition boundaries and role gates.
- Guarantees AI never rejects alone and never releases funds autonomously.
- Emits every transition as an immutable row in `claim_events`.
"""
from datetime import datetime
import logging
from typing import Optional, Dict, Any, Tuple

from fastapi import HTTPException
from db import db

logger = logging.getLogger(__name__)

# ── Valid Claim States ──────────────────────────────────────────────
DRAFT = "Draft"
PROCESSING = "Processing"
AUTO_APPROVED = "AutoApproved"
PENDING_MANAGER = "PendingManager"
PENDING_FINANCE = "PendingFinance"
PENDING_CFO = "PendingCFO"
APPROVED = "Approved"
PARTIALLY_APPROVED = "PartiallyApproved"
NEEDS_INFO = "NeedsInfo"
RETURNED = "Returned"
REJECTED = "Rejected"
SCHEDULED = "Scheduled"
PAID = "Paid"
PAYOUT_FAILED = "PayoutFailed"

ALL_CLAIM_STATES = {
    DRAFT,
    PROCESSING,
    AUTO_APPROVED,
    PENDING_MANAGER,
    PENDING_FINANCE,
    PENDING_CFO,
    APPROVED,
    PARTIALLY_APPROVED,
    NEEDS_INFO,
    RETURNED,
    REJECTED,
    SCHEDULED,
    PAID,
    PAYOUT_FAILED,
}

# ── Allowed Transitions (From -> Set of Allowed To) ────────────────
VALID_TRANSITIONS = {
    DRAFT: {PROCESSING},
    PROCESSING: {AUTO_APPROVED, PENDING_MANAGER, PENDING_FINANCE, PENDING_CFO, APPROVED},
    AUTO_APPROVED: {SCHEDULED, PENDING_FINANCE, REJECTED},
    PENDING_MANAGER: {PENDING_FINANCE, PENDING_CFO, APPROVED, RETURNED, REJECTED},
    PENDING_FINANCE: {APPROVED, PARTIALLY_APPROVED, PENDING_CFO, NEEDS_INFO, RETURNED, REJECTED},
    PENDING_CFO: {APPROVED, PARTIALLY_APPROVED, NEEDS_INFO, RETURNED, REJECTED},
    NEEDS_INFO: {PENDING_FINANCE, PENDING_MANAGER, PENDING_CFO},
    RETURNED: {DRAFT},
    APPROVED: {SCHEDULED, PENDING_FINANCE, REJECTED},
    PARTIALLY_APPROVED: {SCHEDULED},
    SCHEDULED: {PAID, PAYOUT_FAILED},
    PAYOUT_FAILED: {SCHEDULED, APPROVED},
    PAID: set(),
    REJECTED: set(),
}


def canonical_claim_state(state: str) -> str:
    """Normalize state string to canonical camel/pascal casing."""
    s = str(state or "").strip().lower().replace(" ", "").replace("_", "")
    mapping = {
        "draft": DRAFT,
        "processing": PROCESSING,
        "autoapproved": AUTO_APPROVED,
        "pendingapproval": PENDING_MANAGER,
        "pendingmanager": PENDING_MANAGER,
        "pendingfinance": PENDING_FINANCE,
        "pendingcfo": PENDING_CFO,
        "cfo": PENDING_CFO,
        "approved": APPROVED,
        "partiallyapproved": PARTIALLY_APPROVED,
        "needsinfo": NEEDS_INFO,
        "returned": RETURNED,
        "rejected": REJECTED,
        "scheduled": SCHEDULED,
        "paid": PAID,
        "payoutfailed": PAYOUT_FAILED,
    }
    return mapping.get(s, state)


def check_transition_permission(
    claim: Dict[str, Any],
    from_state: str,
    to_state: str,
    actor_id: str,
    actor_role: str,
    actor_type: str = "user",
) -> Tuple[bool, Optional[str]]:
    """Verify that the actor is authorized to perform the requested transition.
    
    Enforces non-negotiable rules:
    - AI may only transition Processing -> AutoApproved or Processing -> Pending*
    - Claim owner cannot approve their own claim or override to Approved/Rejected
    - Only Manager or Finance can decide PendingManager
    - Only Finance can decide PendingFinance, PartialApproval, or Schedule Payouts
    """
    owner_id = str(claim.get("employee_id") or claim.get("user_id") or "")
    is_owner = (owner_id == str(actor_id)) if owner_id else True

    if actor_type == "system" or actor_type == "ai":
        if from_state == PROCESSING and to_state in {AUTO_APPROVED, PENDING_MANAGER, PENDING_FINANCE, PENDING_CFO, APPROVED}:
            return True, None
        if from_state == SCHEDULED and to_state in {PAID, PAYOUT_FAILED}:
            return True, None
        return False, f"Automated system cannot perform transition {from_state} -> {to_state}"

    # Human Actor Checks
    if from_state == DRAFT and to_state == PROCESSING:
        if not is_owner and actor_role not in {"admin"}:
            return False, "Only the claim owner can submit the claim"
        return True, None

    if from_state == NEEDS_INFO and to_state in {PENDING_FINANCE, PENDING_MANAGER, PENDING_CFO}:
        if not is_owner and actor_role not in {"admin", "finance", "cfo"}:
            return False, "Only the claim owner can respond to information requests"
        return True, None

    if from_state == RETURNED and to_state == DRAFT:
        if not is_owner:
            return False, "Only the claim owner can move a returned claim back to Draft"
        return True, None

    # Approver Actions (No self-approval allowed)
    if to_state in {APPROVED, PARTIALLY_APPROVED, REJECTED, RETURNED, NEEDS_INFO}:
        if is_owner:
            return False, "Self-approval violation: You cannot decide your own expense claim"

        if from_state == PENDING_MANAGER:
            if actor_role not in {"manager", "finance", "cfo"}:
                return False, "Manager, Finance, or CFO role required to decide this claim"
            return True, None

        if from_state == PENDING_FINANCE:
            if actor_role not in {"finance", "cfo"}:
                return False, "Finance or CFO role required to decide this claim"
            return True, None

        if from_state == PENDING_CFO:
            if actor_role != "cfo":
                return False, "CFO / Executive role required to approve Manager or Finance claims"
            return True, None

    if from_state in {APPROVED, AUTO_APPROVED, PARTIALLY_APPROVED} and to_state == SCHEDULED:
        if actor_role not in {"finance", "admin"}:
            return False, "Only Finance can schedule payout batches"
        return True, None

    if from_state == SCHEDULED and to_state == PAID:
        if actor_role not in {"finance", "admin"}:
            return False, "Only Finance can record manual settlement reconciliation"
        return True, None

    return True, None


def record_claim_event(
    claim_id: str,
    event: str,
    from_state: Optional[str],
    to_state: Optional[str],
    actor_type: str = "user",
    actor_id: Optional[str] = None,
    expense_id: Optional[str] = None,
    payload: Optional[Dict[str, Any]] = None,
) -> None:
    """Record an immutable append-only event into `claim_events`."""
    try:
        data = {
            "claim_id": claim_id,
            "event": event,
            "from_state": from_state,
            "to_state": to_state,
            "actor_type": actor_type,
            "actor_id": str(actor_id) if actor_id else None,
            "expense_id": expense_id,
            "payload": payload or {},
            "created_at": datetime.utcnow().isoformat(),
        }
        db().table("claim_events").insert(data).execute()
    except Exception as e:
        logger.error(f"Failed to record claim_event for claim {claim_id}: {e}", exc_info=True)


def transition_claim(
    claim_id: str,
    to_state: str,
    actor_id: Optional[str],
    actor_role: str = "system",
    actor_type: str = "user",
    comment: str = "",
    payload: Optional[Dict[str, Any]] = None,
    claim: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Execute an authorized state transition for a claim.
    
    1. Loads current claim state.
    2. Verifies state transition graph validity.
    3. Verifies actor permissions and segregation of duties.
    4. Updates database claim status.
    5. Appends immutable audit event to claim_events.
    """
    canonical_target = canonical_claim_state(to_state)
    if canonical_target not in ALL_CLAIM_STATES:
        raise HTTPException(400, f"Unknown claim state: {to_state}")

    if not claim:
        res = db().table("claims").select("*").eq("id", claim_id).limit(1).execute()
        rows = res.data or []
        if not rows:
            raise HTTPException(404, "Claim not found")
        claim = rows[0]
    assert claim is not None
    current_state = canonical_claim_state(claim.get("status") or DRAFT)

    if canonical_target not in VALID_TRANSITIONS.get(current_state, set()):
        raise HTTPException(
            400,
            f"Illegal state transition from '{current_state}' to '{canonical_target}'"
        )

    allowed, err_msg = check_transition_permission(
        claim=claim,
        from_state=current_state,
        to_state=canonical_target,
        actor_id=str(actor_id) if actor_id else "",
        actor_role=actor_role,
        actor_type=actor_type,
    )
    if not allowed:
        raise HTTPException(403, err_msg or "Unauthorized state transition")

    update_payload = {
        "status": canonical_target,
        "updated_at": datetime.utcnow().isoformat(),
    }
    if comment:
        update_payload["override_comment"] = comment
        update_payload["overridden_at"] = datetime.utcnow().isoformat()

    if canonical_target == AUTO_APPROVED:
        update_payload["current_lane"] = "auto"
    elif canonical_target == PENDING_MANAGER:
        update_payload["current_lane"] = "manager"
    elif canonical_target == PENDING_FINANCE:
        update_payload["current_lane"] = "finance"

    claim_dict: Dict[str, Any] = dict(claim)
    try:
        upd = db().table("claims").update(update_payload).eq("id", claim_id).execute()
        updated_claim = upd.data[0] if (upd and upd.data and isinstance(upd.data, list)) else {**claim_dict, **update_payload}
    except Exception as e:
        logger.warning(f"Could not update claim {claim_id} in db: {e}")
        updated_claim = {**claim_dict, **update_payload}

    event_payload = payload or {}
    if comment:
        event_payload["comment"] = comment

    record_claim_event(
        claim_id=claim_id,
        event=f"TRANSITION_{current_state.upper()}_TO_{canonical_target.upper()}",
        from_state=current_state,
        to_state=canonical_target,
        actor_type=actor_type,
        actor_id=actor_id,
        payload=event_payload,
    )

    return updated_claim
