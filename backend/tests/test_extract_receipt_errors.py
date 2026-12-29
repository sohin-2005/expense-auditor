import asyncio
import io

import pytest
from fastapi import HTTPException, UploadFile
from starlette.datastructures import Headers

import deps
import routers.expenses as expense_routes
import services.receipts as receipts
from ai_provider import AIUnavailableError, TEXT, VISION


class _FakeUser:
    id = "00000000-0000-0000-0000-000000000000"


def _principal(role="employee", company_id="default"):
    """extract_receipt takes a Principal now, not a raw Supabase user.

    Built directly rather than through get_principal() so these tests keep
    exercising the error contract without needing a profiles table.
    """
    return deps.Principal(
        _FakeUser(),
        {"id": _FakeUser.id, "role": role, "company_id": company_id},
    )


def _upload(filename, content_type, content=b"fake-bytes-not-a-real-file"):
    return UploadFile(
        filename=filename,
        file=io.BytesIO(content),
        headers=Headers({"content-type": content_type}),
    )


def _run_extract(up):
    return asyncio.run(expense_routes.extract_receipt(
        file=up,
        business_purpose="client meeting lunch",
        employee_name="Test User",
        company_id="default",
        claim_id="",
        principal=_principal(),
    ))


@pytest.fixture(autouse=True)
def _isolated_upload_dir(tmp_path, monkeypatch):
    """Redirect saved uploads to a throwaway directory.

    extract_receipt always writes the raw upload to disk before doing
    anything else; these tests must not litter the real backend/uploads/
    folder.
    """
    monkeypatch.setattr(receipts, "UPLOAD_DIR", tmp_path)


def test_vision_ai_unavailable_raises_503_with_vision_message(monkeypatch):
    """AIUnavailableError(task=VISION) -> 503 with the image-specific detail.

    This is the exact failure this project was built to fix: previously an
    image upload hitting a dead vision model surfaced as a bare 500. The
    handler must translate it into an honest, task-specific 503 instead.
    """
    def _boom(*args, **kwargs):
        raise AIUnavailableError(task=VISION, failures=["gemini/gemini-3.5-flash: boom"])

    monkeypatch.setattr(expense_routes, "call_ai_json", _boom)

    up = _upload("receipt.jpg", "image/jpeg")

    with pytest.raises(HTTPException) as exc_info:
        _run_extract(up)

    assert exc_info.value.status_code == 503
    assert "Image scanning is temporarily unavailable" in exc_info.value.detail
    assert "upload a PDF receipt" in exc_info.value.detail


def test_text_ai_unavailable_raises_503_with_text_message(monkeypatch):
    """AIUnavailableError(task=TEXT) -> 503 with the generic text-path detail.

    This path (both Gemini and Groq failing for a text/PDF task) has never
    been exercised live, so it needs a direct lock on the contract: the
    handler distinguishes it from the vision message.
    """
    def _boom(*args, **kwargs):
        raise AIUnavailableError(
            task=TEXT,
            failures=["gemini/gemini-3.5-flash: boom", "groq/qwen: boom"],
        )

    monkeypatch.setattr(expense_routes, "call_ai_json", _boom)
    # Avoid depending on real PDF parsing to reach the text-task call site.
    monkeypatch.setattr(expense_routes, "extract_text_from_pdf", lambda *a, **k: "some receipt text")

    up = _upload("receipt.pdf", "application/pdf")

    with pytest.raises(HTTPException) as exc_info:
        _run_extract(up)

    assert exc_info.value.status_code == 503
    assert "Receipt processing is temporarily unavailable" in exc_info.value.detail
    assert "Image scanning" not in exc_info.value.detail


def test_unexpected_error_raises_500_without_leaking_internal_detail(monkeypatch):
    """A non-HTTPException, non-AIUnavailableError failure -> 500, generic detail.

    The client-facing message must not echo the original exception text --
    that would leak internals (e.g. DB error strings) to the caller.
    """
    secret_detail = "psycopg2.OperationalError: password authentication failed for user 'prod_admin'"

    def _boom(*args, **kwargs):
        raise RuntimeError(secret_detail)

    monkeypatch.setattr(expense_routes, "call_ai_json", _boom)

    up = _upload("receipt.jpg", "image/jpeg")

    with pytest.raises(HTTPException) as exc_info:
        _run_extract(up)

    assert exc_info.value.status_code == 500
    assert secret_detail not in exc_info.value.detail
    assert "password" not in exc_info.value.detail
    assert "prod_admin" not in exc_info.value.detail
    assert "Receipt processing failed unexpectedly" in exc_info.value.detail


def test_uploaded_receipt_above_500_passes_receipt_mandatory_threshold(monkeypatch):
    """extract_receipt attaches receipt_url/image_url before running rules so >500 receipts are not falsely flagged."""
    async def _fake_ai(*args, **kwargs):
        return {
            "merchant_name": "IndiGo Airlines",
            "date": "2026-12-20",
            "total_amount": 6688.50,
            "currency": "INR",
            "category": "Airfare",
            "expense_type": "Airfare",
            "has_alcohol": False,
            "line_items": [{"description": "Base Airfare", "amount": 5400.0, "is_alcohol": False}],
            "supplier_gstin": "27AAACB1234F1Z5",
            "cgst": 159.25,
            "sgst": 159.25,
            "readable": True,
        }

    monkeypatch.setattr(expense_routes, "call_ai_json", _fake_ai)
    monkeypatch.setattr(expense_routes, "check_receipt_duplicates", lambda *a, **k: (False, None, None))
    monkeypatch.setattr(expense_routes, "apply_fx", lambda exp: exp)
    monkeypatch.setattr(expense_routes, "insert_row", lambda table, payload, what: None)
    monkeypatch.setattr(expense_routes, "register_receipt_file", lambda **kwargs: None)

    up = _upload("ticket.png", "image/png")
    resp = _run_extract(up)

    assert resp["success"] is True
    assert resp["data"]["status"] == "Draft"
    assert resp["data"]["audit"]["is_compliant"] is True
    rule_results = {r["rule_id"]: r for r in resp["data"]["audit"]["rule_results"]}
    assert rule_results["receipt-mandatory-threshold"]["passed"] is True


def test_mileage_expense_starts_as_draft_not_approved(monkeypatch):
    """Unfiled mileage is computed and ready to file, never pre-approved for payout."""
    import asyncio
    import deps

    saved = {}

    monkeypatch.setattr(
        expense_routes.mileage,
        "get_mileage_rate",
        lambda company_id, unit: {"rate": 12.0, "currency": "INR", "effective_from": "2026-01-01"},
    )
    monkeypatch.setattr(expense_routes, "apply_fx", lambda exp: exp)

    def _capture_insert(table, payload, what):
        saved["payload"] = payload
        return type("R", (), {"data": [payload]})()

    monkeypatch.setattr(expense_routes, "insert_row", _capture_insert)

    class _U:
        id = "11111111-1111-1111-1111-111111111111"

    principal = deps.Principal(_U(), {"id": _U.id, "role": "employee", "company_id": "taxor"})
    out = asyncio.run(
        expense_routes.add_mileage_expense(
            distance=8.94,
            unit="km",
            transaction_date="2026-12-22",
            business_purpose="Client visit",
            from_location="Thevalakkara",
            to_location="Karunagappally",
            employee_name="Sohin",
            claim_id="",
            cost_center="",
            project_code="",
            principal=principal,
        )
    )
    assert out["expense"]["status"] == "Draft"
    assert saved["payload"]["status"] == "Draft"
    assert "Ready to file" in saved["payload"]["reason"]
