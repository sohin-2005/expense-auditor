"""Tests for Company Governance, Policy Thresholds, and Mileage Rate Configuration."""
import uuid
import pytest
from starlette.testclient import TestClient

from main import app
from db import get_pool


@pytest.fixture
def client():
    return TestClient(app)


def test_finance_company_settings_and_mileage_rates(client):
    """Test full cycle:
    1. Register new company
    2. Read company settings & initial mileage rates
    3. Update company settings (thresholds, meal cap, flagged categories)
    4. Upsert custom mileage rates (km, mi)
    5. Delete custom mileage rate
    6. Apply quick setup preset (e.g. 'us' or 'india')
    """
    unique_code = f"co-{uuid.uuid4().hex[:6]}"
    admin_email = f"finance_admin@{unique_code}.com"

    # 1. Register company
    reg_payload = {
        "company_name": f"Apex Corp {unique_code}",
        "company_code": unique_code,
        "domain": f"{unique_code}.com",
        "gstin": "29ABCDE1234F1Z5",
        "currency": "INR",
        "admin_full_name": "Finance Lead",
        "admin_email": admin_email,
        "admin_password": "Password@1234",
        "security_question": "What was the name of your first pet?",
        "security_answer": "Fluffy",
        "policies": {
            "auto_approval_limit": 3000,
            "receipt_mandatory_limit": 600,
            "mileage_rate_inr": 14,
            "submission_window_days": 45,
            "categories": ["Travel", "Lodging", "Meals"],
        },
    }

    reg_res = client.post("/auth/company/register", json=reg_payload)
    assert reg_res.status_code == 200, reg_res.text
    token = reg_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Check initial mileage rate is now available right after onboarding
    rate_res = client.get("/expenses/mileage-rate?unit=km", headers=headers)
    assert rate_res.status_code == 200
    rate_data = rate_res.json()
    assert rate_data["available"] is True
    assert float(rate_data["rate"]) == 14.0
    assert rate_data["unit"] == "km"

    # 3. GET /finance/company-settings
    get_res = client.get("/finance/company-settings", headers=headers)
    assert get_res.status_code == 200
    cs_data = get_res.json()
    assert cs_data["company_id"] == unique_code
    assert cs_data["name"] == reg_payload["company_name"]
    assert cs_data["can_edit"] is True
    assert len(cs_data["mileage_rates"]) >= 2  # km and mi seeded on registration

    # 4. POST /finance/company-settings: update thresholds and audit controls
    update_payload = {
        "name": f"Apex Global {unique_code}",
        "gstin": "29XYZ9876Q1Z9",
        "auto_approval_limit": 3500.0,
        "receipt_mandatory_limit": 750.0,
        "submission_window_days": 60,
        "daily_meal_cap": 2000.0,
        "flagged_categories": ["Alcohol", "VIP Entertainment", "Cash Advances"],
        "require_project_code": True,
        "finance_contact_email": f"audit@{unique_code}.com",
    }
    update_res = client.post("/finance/company-settings", json=update_payload, headers=headers)
    assert update_res.status_code == 200, update_res.text
    updated = update_res.json()
    assert updated["success"] is True
    assert updated["settings"]["auto_approval_limit"] == 3500.0
    assert updated["settings"]["receipt_mandatory_limit"] == 750.0
    assert updated["settings"]["submission_window_days"] == 60
    assert updated["settings"]["require_project_code"] is True

    # 5. POST /finance/mileage-rate: update km rate to ₹16.50
    rate_up_res = client.post(
        "/finance/mileage-rate",
        json={"unit": "km", "rate": 16.5, "currency": "INR"},
        headers=headers,
    )
    assert rate_up_res.status_code == 200, rate_up_res.text
    assert rate_up_res.json()["rate"]["rate"] == 16.5

    # Verify /expenses/mileage-rate now reflects 16.5
    rate_verify = client.get("/expenses/mileage-rate?unit=km", headers=headers)
    assert rate_verify.status_code == 200
    assert float(rate_verify.json()["rate"]) == 16.5

    # 6. GET /finance/mileage-rates
    list_rates = client.get("/finance/mileage-rates", headers=headers)
    assert list_rates.status_code == 200
    rates_list = list_rates.json()["rates"]
    assert any(r["unit"] == "km" and r["rate"] == 16.5 for r in rates_list)

    # 7. POST /finance/quick-setup-mileage with 'us' preset
    preset_res = client.post(
        "/finance/quick-setup-mileage",
        json={"preset": "us"},
        headers=headers,
    )
    assert preset_res.status_code == 200, preset_res.text
    preset_data = preset_res.json()
    assert preset_data["preset"] == "us"
    assert any(r["unit"] == "mi" and r["rate"] == 0.67 for r in preset_data["rates"])

    # Verify /expenses/mileage-rate?unit=mi now reflects 0.67
    mi_verify = client.get("/expenses/mileage-rate?unit=mi", headers=headers)
    assert mi_verify.status_code == 200
    assert float(mi_verify.json()["rate"]) == 0.67

    # 8. DELETE /finance/mileage-rate
    del_res = client.delete("/finance/mileage-rate?unit=mi", headers=headers)
    assert del_res.status_code == 200
    assert del_res.json()["success"] is True
