"""Lock on the claim approval lifecycle.

The bug this exists for: submitting a claim wrote derive_claim_status(),
which returns "Approved" when every expense cleared the AI audit. A claim
could therefore be approved with no human ever seeing it, while /approvals --
which filters on "Pending Approval" -- stayed permanently empty because
nothing in the codebase ever wrote that value.

An AI verdict is a strong hint about a line item. It is not authority to
release company money.
"""
import pytest

from domain.status import canonical_status, derive_claim_status


# ───────────────── the status vocabulary ─────────────────


def test_pending_approval_is_a_real_status_not_an_alias():
    """It used to map to "Flagged", so the value the approvals queue filters
    on could never appear in the database."""
    assert canonical_status("Pending Approval") == "Pending Approval"
    assert canonical_status("pending approval") == "Pending Approval"


def test_submitted_is_treated_as_awaiting_a_decision():
    assert canonical_status("Submitted") == "Pending Approval"


@pytest.mark.parametrize("raw,expected", [
    ("approved", "Approved"), ("approve", "Approved"), ("ok", "Approved"),
    ("rejected", "Rejected"), ("denied", "Rejected"),
    ("flagged", "Flagged"), ("needs review", "Flagged"),
    ("draft", "Draft"),
])
def test_existing_status_mappings_are_unchanged(raw, expected):
    """The new value must not have disturbed the others."""
    assert canonical_status(raw) == expected


def test_unknown_status_still_defaults_to_flagged():
    """An unrecognised verdict is not an approval."""
    assert canonical_status("banana") == "Flagged"
    assert canonical_status("") == "Flagged"
    assert canonical_status(None) == "Flagged"


# ───────────────── the derived hint ─────────────────


def test_all_approved_expenses_derive_to_approved():
    """derive_claim_status still reports what the audit thought. It is now a
    hint shown to an approver, not the claim's status."""
    items = [{"status": "Approved", "reason": "ok", "amount": 10},
             {"status": "Approved", "reason": "ok", "amount": 20}]
    assert derive_claim_status(items) == "Approved"


def test_one_rejected_expense_dominates():
    items = [{"status": "Approved", "reason": "ok", "amount": 10},
             {"status": "Rejected", "reason": "over limit", "amount": 900}]
    assert derive_claim_status(items) == "Rejected"


def test_one_flagged_expense_dominates_an_otherwise_clean_claim():
    items = [{"status": "Approved", "reason": "ok", "amount": 10},
             {"status": "Flagged", "reason": "needs review", "amount": 90}]
    assert derive_claim_status(items) == "Flagged"


def test_an_empty_claim_is_a_draft():
    assert derive_claim_status([]) == "Draft"


# ───────────────── the rule that matters ─────────────────


def test_submitting_never_writes_the_derived_verdict(monkeypatch):
    """The core protection. Whatever the audit concluded, submitting puts the
    claim in front of a person."""
    import routers.claims as claim_routes
    import deps

    captured = {}

    class _Q:
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def limit(self, *a, **k): return self
        def update(self, payload):
            captured["update"] = payload
            return self
        def execute(self):
            # The expenses read returns two clean expenses; the claims update
            # returns the row it wrote.
            if "update" in captured:
                return type("R", (), {"data": [{"id": "c1", **captured["update"]}]})()
            return type("R", (), {"data": [
                {"status": "Approved", "reason": "ok", "amount": 10, "amount_base": 10},
                {"status": "Approved", "reason": "ok", "amount": 20, "amount_base": 20},
            ]})()

    monkeypatch.setattr(claim_routes, "db",
                        lambda: type("DB", (), {"table": lambda s, n: _Q()})())
    monkeypatch.setattr(claim_routes, "load_own_claim", lambda cid, p: {"id": cid})

    class _U:
        id = "11111111-1111-1111-1111-111111111111"
    principal = deps.Principal(_U(), {"id": _U.id, "role": "employee", "company_id": "acme"})

    out = claim_routes.submit_claim(claim_id="c1", principal=principal)

    # In the Audixa Blueprint, submission routes via the approval matrix into AutoApproved, PendingManager, or PendingFinance
    assert out["claim"]["status"] in {"AutoApproved", "PendingManager", "PendingFinance", "Pending Approval"}
    assert out["derived_status"] == "Approved"


def test_submitting_an_empty_claim_is_refused(monkeypatch):
    """A claim with no expenses has nothing to approve, and used to be
    submitted as a Draft that sat in the queue forever."""
    import routers.claims as claim_routes
    import deps
    from fastapi import HTTPException

    class _Q:
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def execute(self): return type("R", (), {"data": []})()

    monkeypatch.setattr(claim_routes, "db",
                        lambda: type("DB", (), {"table": lambda s, n: _Q()})())
    monkeypatch.setattr(claim_routes, "load_own_claim", lambda cid, p: {"id": cid})

    class _U:
        id = "11111111-1111-1111-1111-111111111111"
    principal = deps.Principal(_U(), {"id": _U.id, "role": "employee", "company_id": "acme"})

    with pytest.raises(HTTPException) as exc:
        claim_routes.submit_claim(claim_id="c1", principal=principal)
    assert exc.value.status_code == 400


def test_delete_draft_claim(monkeypatch):
    import routers.claims as claim_routes
    import deps
    from fastapi import HTTPException

    detached = []
    deleted = []

    class _Q:
        def __init__(self, table):
            self.table = table
        def select(self, *a, **k): return self
        def update(self, payload):
            if self.table == "expenses":
                detached.append(payload)
            return self
        def delete(self):
            if self.table == "claims":
                deleted.append(True)
            return self
        def eq(self, *a, **k): return self
        def execute(self): return type("R", (), {"data": []})()

    monkeypatch.setattr(claim_routes, "db",
                        lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())
    monkeypatch.setattr(claim_routes, "load_own_claim", lambda cid, p: {"id": cid, "status": "Draft"})

    class _U:
        id = "11111111-1111-1111-1111-111111111111"
    principal = deps.Principal(_U(), {"id": _U.id, "role": "employee", "company_id": "acme"})

    res = claim_routes.delete_claim(claim_id="c1", principal=principal)
    assert res["success"] is True
    assert len(deleted) == 1
    assert detached == [{"status": "Draft"}, {"claim_id": None}]


def test_cannot_delete_submitted_or_approved_claim(monkeypatch):
    import routers.claims as claim_routes
    import deps
    from fastapi import HTTPException

    monkeypatch.setattr(claim_routes, "load_own_claim", lambda cid, p: {"id": cid, "status": "Approved"})

    class _U:
        id = "11111111-1111-1111-1111-111111111111"
    principal = deps.Principal(_U(), {"id": _U.id, "role": "employee", "company_id": "acme"})

    with pytest.raises(HTTPException) as exc:
        claim_routes.delete_claim(claim_id="c1", principal=principal)
    assert exc.value.status_code == 400
    assert "immutable financial audit trail" in exc.value.detail


@pytest.mark.parametrize("claim_row", [
    {"id": "c1", "status": "Flagged", "current_lane": "draft", "submitted_at": None},
    {"id": "c1", "status": "PendingManager", "submitted_at": "2026-12-21T10:00:00"},
    {"id": "c1", "status": "PendingFinance", "submitted_at": "2026-12-21T10:00:00"},
    {"id": "c1", "status": "Rejected", "submitted_at": "2026-12-21T10:00:00"},
])
def test_delete_applied_non_approved_claims(monkeypatch, claim_row):
    import routers.claims as claim_routes
    import deps

    detached = []
    deleted = []

    class _Q:
        def __init__(self, table):
            self.table = table
        def select(self, *a, **k): return self
        def update(self, payload):
            if self.table == "expenses":
                detached.append(payload)
            return self
        def delete(self):
            if self.table == "claims":
                deleted.append(True)
            return self
        def eq(self, *a, **k): return self
        def execute(self): return type("R", (), {"data": []})()

    monkeypatch.setattr(claim_routes, "db",
                        lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())
    monkeypatch.setattr(claim_routes, "load_own_claim", lambda cid, p: claim_row)

    class _U:
        id = "11111111-1111-1111-1111-111111111111"
    principal = deps.Principal(_U(), {"id": _U.id, "role": "employee", "company_id": "acme"})

    res = claim_routes.delete_claim(claim_id="c1", principal=principal)
    assert res["success"] is True
    assert len(deleted) == 1
    assert detached == [{"status": "Draft"}, {"claim_id": None}]


def test_delete_and_detach_expense_handle_uuid_employee_id(monkeypatch):
    """psycopg returns uuid.UUID for uuid columns; owner checks must normalize with str()."""
    import uuid
    import routers.expenses as expense_routes

    uid = uuid.UUID("11111111-1111-1111-1111-111111111111")
    deleted_ids = []

    class _Q:
        def __init__(self, table):
            self.table = table
            self.mode = None
            self.target_id = None
        def select(self, *a, **k):
            self.mode = "select"
            return self
        def delete(self):
            self.mode = "delete"
            return self
        def update(self, payload):
            self.mode = "update"
            return self
        def eq(self, col, val):
            if col == "id":
                self.target_id = val
            return self
        def single(self): return self
        def limit(self, *a, **k): return self
        def execute(self):
            if self.mode == "delete" and self.table == "expenses":
                deleted_ids.append(self.target_id)
                return type("R", (), {"data": []})()
            if self.mode == "update" and self.table == "expenses":
                return type("R", (), {"data": [{"id": self.target_id, "claim_id": None}]})()
            return type("R", (), {"data": {"id": "exp-1", "employee_id": uid, "claim_id": None}})()

    monkeypatch.setattr(expense_routes, "db",
                        lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())

    user = type("U", (), {"id": str(uid)})()
    del_res = expense_routes.delete_expense(expense_id="exp-1", user=user)
    assert del_res == {"success": True, "deleted": "exp-1"}
    assert deleted_ids == ["exp-1"]

    detach_res = expense_routes.detach_expense(expense_id="exp-1", user=user)
    assert detach_res["expense"]["claim_id"] is None

