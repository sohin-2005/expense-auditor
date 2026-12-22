import pytest
from fastapi import HTTPException

from domain.state_machine import (
    canonical_claim_state,
    check_transition_permission,
    DRAFT,
    PROCESSING,
    AUTO_APPROVED,
    PENDING_MANAGER,
    PENDING_FINANCE,
    APPROVED,
    PARTIALLY_APPROVED,
    NEEDS_INFO,
    RETURNED,
    REJECTED,
    SCHEDULED,
    PAID,
    VALID_TRANSITIONS,
)


def test_canonical_state_normalization():
    assert canonical_claim_state("draft") == DRAFT
    assert canonical_claim_state("AutoApproved") == AUTO_APPROVED
    assert canonical_claim_state("pending_manager") == PENDING_MANAGER
    assert canonical_claim_state("pending_finance") == PENDING_FINANCE
    assert canonical_claim_state("pending approval") == PENDING_MANAGER
    assert canonical_claim_state("needs_info") == NEEDS_INFO


def test_valid_state_transitions_graph():
    # Draft can only go to Processing
    assert VALID_TRANSITIONS[DRAFT] == {PROCESSING}
    # Processing can route to AutoApproved, PendingManager, PendingFinance, or Approved
    assert AUTO_APPROVED in VALID_TRANSITIONS[PROCESSING]
    assert PENDING_MANAGER in VALID_TRANSITIONS[PROCESSING]
    assert PENDING_FINANCE in VALID_TRANSITIONS[PROCESSING]
    # Direct transition from Draft to Paid is illegal
    assert PAID not in VALID_TRANSITIONS[DRAFT]


def test_self_approval_prevention():
    claim = {
        "id": "claim-123",
        "employee_id": "user-alice",
        "company_id": "default",
        "status": PENDING_MANAGER,
    }
    
    # Alice is a manager, but this is HER OWN claim
    allowed, err = check_transition_permission(
        claim=claim,
        from_state=PENDING_MANAGER,
        to_state=APPROVED,
        actor_id="user-alice",
        actor_role="manager",
        actor_type="user",
    )
    assert not allowed
    assert err is not None and "Self-approval violation" in err


def test_authorized_manager_approval():
    claim = {
        "id": "claim-123",
        "employee_id": "user-alice",
        "company_id": "default",
        "status": PENDING_MANAGER,
    }
    
    # Bob is the manager reviewing Alice's claim
    allowed, err = check_transition_permission(
        claim=claim,
        from_state=PENDING_MANAGER,
        to_state=APPROVED,
        actor_id="user-bob",
        actor_role="manager",
        actor_type="user",
    )
    assert allowed
    assert err is None


def test_system_auto_approval_authority():
    claim = {
        "id": "claim-123",
        "employee_id": "user-alice",
        "company_id": "default",
        "status": PROCESSING,
    }
    
    # Automated audit engine routes to AutoApproved
    allowed, err = check_transition_permission(
        claim=claim,
        from_state=PROCESSING,
        to_state=AUTO_APPROVED,
        actor_id="audit_engine",
        actor_role="system",
        actor_type="system",
    )
    assert allowed
    assert err is None


def test_finance_payout_scheduling():
    claim = {
        "id": "claim-123",
        "employee_id": "user-alice",
        "company_id": "default",
        "status": APPROVED,
    }
    
    # Employee cannot schedule payouts
    allowed_emp, _ = check_transition_permission(
        claim=claim,
        from_state=APPROVED,
        to_state=SCHEDULED,
        actor_id="user-alice",
        actor_role="employee",
        actor_type="user",
    )
    assert not allowed_emp

    # Finance can schedule payouts
    allowed_fin, _ = check_transition_permission(
        claim=claim,
        from_state=APPROVED,
        to_state=SCHEDULED,
        actor_id="user-charlie",
        actor_role="finance",
        actor_type="user",
    )
    assert allowed_fin


def test_cfo_only_can_approve_pending_cfo():
    from domain.state_machine import PENDING_CFO

    claim = {
        "id": "claim-mgr",
        "employee_id": "mgr-1",
        "company_id": "acme",
        "status": PENDING_CFO,
    }
    for blocked_role in ("employee", "manager", "finance", "admin"):
        ok, err = check_transition_permission(
            claim=claim,
            from_state=PENDING_CFO,
            to_state=APPROVED,
            actor_id=f"user-{blocked_role}",
            actor_role=blocked_role,
            actor_type="user",
        )
        assert not ok
        assert "CFO" in (err or "")

    ok_cfo, err_cfo = check_transition_permission(
        claim=claim,
        from_state=PENDING_CFO,
        to_state=APPROVED,
        actor_id="user-cfo",
        actor_role="cfo",
        actor_type="user",
    )
    assert ok_cfo and err_cfo is None


def test_routing_matrix_escalates_manager_and_finance_to_cfo():
    from domain.routing import route_claim_by_matrix
    from domain.state_machine import PENDING_CFO, PENDING_FINANCE

    fin_route = route_claim_by_matrix(500.0, "Low", submitter_role="finance", has_cfo_in_company=True)
    assert fin_route["target_state"] == PENDING_CFO
    assert fin_route["is_auto_approved"] is False

    mgr_cfo_route = route_claim_by_matrix(500.0, "Low", submitter_role="manager", has_cfo_in_company=True)
    assert mgr_cfo_route["target_state"] == PENDING_CFO
    assert mgr_cfo_route["is_auto_approved"] is False

    mgr_fin_route = route_claim_by_matrix(500.0, "Low", submitter_role="manager", has_cfo_in_company=False)
    assert mgr_fin_route["target_state"] == PENDING_FINANCE
    assert mgr_fin_route["is_auto_approved"] is False
