import pytest
from fastapi import HTTPException

import deps
import routers.admin_people as admin_people
import routers.claims as claim_routes
import routers.payouts as payout_routes
import routers.profile as profile_routes
from domain.accounting import resolve_gl_code


class _FakeUser:
    def __init__(self, uid="11111111-1111-1111-1111-111111111111"):
        self.id = uid


def _principal(role="employee", uid="11111111-1111-1111-1111-111111111111", company_id="acme"):
    return deps.Principal(_FakeUser(uid), {"id": uid, "role": role, "company_id": company_id})


def test_resolve_gl_code_defaults_and_override():
    assert resolve_gl_code("Airfare") == "6110 - Air Travel"
    assert resolve_gl_code("Meals") == "6210 - Meals & Entertainment"
    assert resolve_gl_code("Mileage") == "6130 - Local Conveyance & Mileage"
    assert resolve_gl_code("Airfare", "9999 - Custom") == "9999 - Custom"
    assert resolve_gl_code("Miscellaneous") == "6900 - General Expense"


def test_set_user_manager_rejects_self_or_employee(monkeypatch):
    admin = _principal(role="admin", uid="admin-1")
    monkeypatch.setattr(
        admin_people,
        "_same_company_profile",
        lambda uid, p: {"id": uid, "role": "employee", "company_id": "acme"},
    )
    with pytest.raises(HTTPException) as self_exc:
        admin_people.set_user_manager(user_id="emp-1", manager_id="emp-1", principal=admin)
    assert self_exc.value.status_code == 400

    with pytest.raises(HTTPException) as role_exc:
        admin_people.set_user_manager(user_id="emp-1", manager_id="emp-2", principal=admin)
    assert role_exc.value.status_code == 400


def test_manager_approvals_scoped_to_direct_reports(monkeypatch):
    mgr = _principal(role="manager", uid="mgr-1")

    class _Q:
        def __init__(self, table):
            self.table = table
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def in_(self, *a, **k): return self
        def order(self, *a, **k): return self
        def execute(self):
            if self.table == "claims":
                return type("R", (), {"data": [
                    {"id": "c1", "employee_id": "emp-a", "status": "PendingManager", "total_amount": 500, "risk_score": 10},
                    {"id": "c2", "employee_id": "emp-b", "status": "PendingManager", "total_amount": 800, "risk_score": 10},
                    {"id": "c3", "employee_id": "mgr-1", "status": "PendingManager", "total_amount": 900, "risk_score": 10},
                ]})()
            if self.table == "profiles":
                return type("R", (), {"data": [{"id": "emp-a", "role": "employee", "manager_id": "mgr-1"}]})()
            return type("R", (), {"data": []})()

    monkeypatch.setattr(claim_routes, "db", lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())
    monkeypatch.setattr(claim_routes, "enrich_claims_with_ai_summary", lambda items: items)
    monkeypatch.setattr(claim_routes, "get_company_currency", lambda cid: "INR")

    res = claim_routes.approvals(lane=None, principal=mgr)
    assert res["scoped_to_reports"] is True
    assert [c["id"] for c in res["approvals"]] == ["c1"]


def test_cfo_approvals_sees_pending_cfo_only_not_own(monkeypatch):
    cfo = _principal(role="cfo", uid="cfo-1")

    class _Q:
        def __init__(self, table):
            self.table = table
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def in_(self, field, vals):
            self.allowed_statuses = set(vals)
            return self
        def order(self, *a, **k): return self
        def execute(self):
            if self.table == "claims":
                rows = [
                    {"id": "c-mgr", "employee_id": "mgr-1", "status": "PendingCFO", "total_amount": 1200, "risk_score": 10},
                    {"id": "c-fin", "employee_id": "fin-1", "status": "PendingCFO", "total_amount": 2500, "risk_score": 15},
                    {"id": "c-emp", "employee_id": "emp-1", "status": "PendingManager", "total_amount": 500, "risk_score": 10},
                    {"id": "c-self", "employee_id": "cfo-1", "status": "PendingCFO", "total_amount": 300, "risk_score": 10},
                ]
                return type("R", (), {"data": [r for r in rows if r["status"] in getattr(self, "allowed_statuses", set())]})()
            if self.table == "profiles":
                return type("R", (), {"data": [
                    {"id": "mgr-1", "role": "manager", "manager_id": "cfo-1"},
                    {"id": "fin-1", "role": "finance", "manager_id": "cfo-1"},
                    {"id": "emp-1", "role": "employee", "manager_id": "mgr-1"},
                ]})()
            return type("R", (), {"data": []})()

    monkeypatch.setattr(claim_routes, "db", lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())
    monkeypatch.setattr(claim_routes, "enrich_claims_with_ai_summary", lambda items: items)
    monkeypatch.setattr(claim_routes, "get_company_currency", lambda cid: "INR")

    res = claim_routes.approvals(lane=None, principal=cfo)
    assert [c["id"] for c in res["approvals"]] == ["c-mgr", "c-fin"]
    assert res["approvals"][0]["submitter_role"] == "manager"
    assert res["approvals"][1]["submitter_role"] == "finance"


def test_profile_update_validates_and_shapes_payout_fields(monkeypatch):
    emp = _principal(role="employee", uid="emp-1")

    with pytest.raises(HTTPException) as bad_acc:
        profile_routes.update_profile(payload={"bank_account_number": "12"}, principal=emp)
    assert bad_acc.value.status_code == 400

    with pytest.raises(HTTPException) as bad_upi:
        profile_routes.update_profile(payload={"upi_id": "not-an-upi"}, principal=emp)
    assert bad_upi.value.status_code == 400

    class _Q:
        def update(self, payload):
            self.payload = payload
            return self
        def eq(self, *a, **k): return self
        def execute(self):
            return type("R", (), {"data": [{"id": "emp-1", "company_id": "acme", "role": "employee", **self.payload}]})()

    monkeypatch.setattr(profile_routes, "db", lambda: type("DB", (), {"table": lambda s, n: _Q()})())
    monkeypatch.setattr(profile_routes, "_email_of", lambda uid: "emp@acme.com")

    res = profile_routes.update_profile(
        payload={"bank_account_holder": "Arjun V", "bank_account_number": "1234567890", "bank_ifsc": "hdfc0000060", "upi_id": "arjun@okhdfcbank"},
        principal=emp,
    )
    assert res["profile"]["bank_ifsc"] == "HDFC0000060"
    assert res["profile"]["upi_id"] == "arjun@okhdfcbank"
    assert res["profile"]["bank_account_number"] == "1234567890"


def test_accounting_export_csv_includes_gl_codes(monkeypatch):
    fin = _principal(role="finance", uid="fin-1")

    class _Q:
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def order(self, *a, **k): return self
        def execute(self):
            return type("R", (), {"data": [{
                "id": "e1",
                "claim_id": "c1",
                "employee_name": "Arjun V",
                "vendor_name": "IndiGo",
                "expense_type": "Airfare",
                "category": "Airfare",
                "gl_code": None,
                "cost_center": "SALES",
                "transaction_date": "2026-12-14",
                "currency": "INR",
                "amount": 5400,
                "base_currency": "USD",
                "amount_base": 64.8,
                "status": "Approved",
                "gst": {"cgst": 135, "sgst": 135, "igst": 0, "itc_eligible": True, "supplier_gstin": "27AAACB1234F1Z5"},
            }]})()

    monkeypatch.setattr(payout_routes, "db", lambda: type("DB", (), {"table": lambda s, n: _Q()})())
    resp = payout_routes.export_accounting_journal_csv(principal=fin)
    body = resp.body.decode("utf-8")
    assert "6110 - Air Travel" in body
    assert "IndiGo" in body
    assert "27AAACB1234F1Z5" in body


def test_apply_fx_uses_company_currency_not_usd(monkeypatch):
    import domain.money as money
    import config

    monkeypatch.setattr(money, "_fx_cache", config.TTLCache(60))

    class _Q:
        def __init__(self, table):
            self.table = table
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def lte(self, *a, **k): return self
        def order(self, *a, **k): return self
        def limit(self, *a, **k): return self
        def execute(self):
            if self.table == "companies":
                return type("R", (), {"data": [{"currency": "INR"}]})()
            return type("R", (), {"data": []})()

    monkeypatch.setattr(money, "db", lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())
    out = money.apply_fx({
        "company_id": "taxor",
        "amount": 883.82,
        "currency": "INR",
        "transaction_date": "2026-12-21",
    })
    assert out["base_currency"] == "INR"
    assert out["fx_rate"] == 1.0
    assert out["amount_base"] == 883.82


def test_monthly_allowance_balance_and_limit_check(monkeypatch):
    import domain.allowances as allowances

    class _Q:
        def __init__(self, table):
            self.table = table
        def select(self, *a, **k): return self
        def eq(self, *a, **k): return self
        def limit(self, *a, **k): return self
        def execute(self):
            if self.table == "companies":
                return type("R", (), {"data": [{"currency": "INR", "settings": {"category_allowances": {"Utilities": 1000}}}]})()
            return type("R", (), {"data": [
                {"expense_type": "Utilities", "category": "Utilities", "amount": 800, "amount_base": 800.0, "status": "Approved", "transaction_date": "2026-12-10"},
            ]})()

    monkeypatch.setattr(allowances, "db", lambda: type("DB", (), {"table": lambda s, n: _Q(n)})())
    rows = allowances.compute_allowance_status("taxor", "emp-1", month="2026-12")
    util = next(r for r in rows if r["category"] == "Utilities")
    assert util["monthly_limit"] == 1000.0
    assert util["spent"] == 800.0
    assert util["remaining"] == 200.0
    assert util["status"] == "near_limit"

    ok, msg = allowances.check_allowance_for_expense("taxor", "emp-1", "Wi-Fi", 300.0, tx_date="2026-12-22", currency="INR")
    assert ok is False
    assert "Utilities allowance" in msg
