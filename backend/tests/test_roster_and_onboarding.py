"""Tests for Company Onboarding Wizard, Employee Roster, and Instant Auto-Approval.
"""
import uuid
import pytest
from starlette.testclient import TestClient

from main import app
from db import get_pool
from domain.roster import generate_roster_template_xlsx, parse_roster_file


@pytest.fixture
def client():
    return TestClient(app)


def test_roster_xlsx_generation_and_parsing():
    """Verify that generate_roster_template_xlsx outputs a valid XLSX that parse_roster_file parses."""
    xlsx_bytes = generate_roster_template_xlsx()
    assert isinstance(xlsx_bytes, bytes)
    assert len(xlsx_bytes) > 500

    parsed = parse_roster_file(xlsx_bytes, "template.xlsx")
    assert len(parsed) >= 4
    first = parsed[0]
    assert "email" in first
    assert "full_name" in first
    assert "role" in first
    assert "@" in first["email"]


def test_company_registration_and_policy_setup(client):
    """Verify registering a new company creates admin user, policy rules, and key roles."""
    unique_code = f"co-{uuid.uuid4().hex[:6]}"
    admin_email = f"admin@{unique_code}.com"

    payload = {
        "company_name": f"Nexus Innovations {unique_code}",
        "company_code": unique_code,
        "domain": f"{unique_code}.com",
        "gstin": "29ABCDE1234F1Z5",
        "currency": "INR",
        "admin_full_name": "Chief Executive",
        "admin_email": admin_email,
        "admin_password": "Password@1234",
        "security_question": "What was the name of your first pet?",
        "security_answer": "Fluffy",
        "policies": {
            "auto_approval_limit": 2500,
            "receipt_mandatory_limit": 750,
            "mileage_rate_inr": 15,
            "submission_window_days": 45,
            "categories": ["Travel", "Lodging", "Meals", "Software"]
        },
        "finance_emails": [f"finance@{unique_code}.com"],
        "manager_emails": [f"lead@{unique_code}.com"],
        "roster": [
            {
                "employee_id_code": "EMP-001",
                "full_name": "Dev One",
                "email": f"dev1@{unique_code}.com",
                "role": "employee",
                "department": "Engineering"
            }
        ]
    }

    res = client.post("/auth/company/register", json=payload)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["success"] is True
    assert data["profile"]["role"] == "admin"
    assert data["profile"]["company_id"] == unique_code
    assert "access_token" in data

    # Verify company check endpoint
    chk = client.get(f"/auth/company/{unique_code}")
    assert chk.status_code == 200
    assert chk.json()["name"] == payload["company_name"]


def test_employee_auto_approval_via_roster(client):
    """An employee present in the company roster is approved automatically upon self-signup."""
    unique_code = f"co-{uuid.uuid4().hex[:6]}"
    admin_email = f"admin@{unique_code}.com"
    roster_emp_email = f"priya@{unique_code}.com"

    # 1. Register company with priya in the roster
    comp_res = client.post("/auth/company/register", json={
        "company_name": f"AutoApprove Corp {unique_code}",
        "company_code": unique_code,
        "admin_full_name": "Admin Boss",
        "admin_email": admin_email,
        "admin_password": "Password@1234",
        "security_question": "What was the name of your first pet?",
        "security_answer": "Fluffy",
        "roster": [
            {
                "employee_id_code": "EMP-99",
                "full_name": "Priya Sharma",
                "email": roster_emp_email,
                "role": "manager",
                "department": "Engineering"
            }
        ]
    })
    assert comp_res.status_code == 200

    # 2. Priya signs up as employee with company code
    reg_res = client.post("/auth/employee/register", json={
        "company_id": unique_code,
        "email": roster_emp_email,
        "password": "PriyaPassword@2026",
        "full_name": "Priya Sharma",
        "security_question": "What was the first company you worked for?",
        "security_answer": "TechCorp"
    })
    assert reg_res.status_code == 200, reg_res.text
    emp_data = reg_res.json()
    assert emp_data["success"] is True
    assert emp_data["auto_approved"] is True
    assert emp_data["profile"]["role"] == "manager"  # Preserved role from roster
    assert emp_data["profile"]["department"] == "Engineering"
    assert emp_data["profile"]["employee_id_code"] == "EMP-99"
    assert "access_token" in emp_data


def test_employee_rejected_if_not_in_roster(client):
    """An employee with an unlisted email cannot self-signup to a private company."""
    unique_code = f"co-{uuid.uuid4().hex[:6]}"
    admin_email = f"admin@{unique_code}.com"

    # Register company with NO open domain and specific roster
    comp_res = client.post("/auth/company/register", json={
        "company_name": f"Strict Corp {unique_code}",
        "company_code": unique_code,
        "domain": None,
        "admin_full_name": "Strict Admin",
        "admin_email": admin_email,
        "admin_password": "Password@1234",
        "security_question": "What was the name of your first pet?",
        "security_answer": "Fluffy",
        "finance_emails": [],
        "manager_emails": [],
        "roster": []
    })
    assert comp_res.status_code == 200

    # Unlisted employee attempts signup
    bad_res = client.post("/auth/employee/register", json={
        "company_id": unique_code,
        "email": f"intruder@{unique_code}.com",
        "password": "Password@1234",
        "full_name": "Intruder User",
        "security_question": "What was the first company you worked for?",
        "security_answer": "TechCorp"
    })
    assert bad_res.status_code == 403
    assert "not listed in the verified employee directory" in bad_res.json()["detail"]


def test_first_time_login_set_initial_password(client):
    """Pre-invited personnel (e.g. Finance) can set initial password on first login."""
    unique_code = f"co-{uuid.uuid4().hex[:6]}"
    admin_email = f"admin@{unique_code}.com"
    fin_email = f"accounts@{unique_code}.com"

    comp_res = client.post("/auth/company/register", json={
        "company_name": f"Finance Corp {unique_code}",
        "company_code": unique_code,
        "admin_full_name": "Finance Admin",
        "admin_email": admin_email,
        "admin_password": "Password@1234",
        "security_question": "What was the name of your first pet?",
        "security_answer": "Fluffy",
        "finance_emails": [fin_email]
    })
    assert comp_res.status_code == 200

    # Finance officer sets initial password
    set_res = client.post("/auth/set-initial-password", json={
        "company_id": unique_code,
        "email": fin_email,
        "new_password": "FinanceOfficerPassword@2026",
        "security_question": "What was the make of your first car or bike?",
        "security_answer": "Honda City"
    })
    assert set_res.status_code == 200, set_res.text
    set_data = set_res.json()
    assert set_data["success"] is True
    assert set_data["profile"]["role"] == "finance"
    assert "access_token" in set_data

    # Finance officer can now log in normally
    login_res = client.post("/auth/login", json={
        "email": fin_email,
        "password": "FinanceOfficerPassword@2026"
    })
    assert login_res.status_code == 200
    assert login_res.json()["profile"]["role"] == "finance"


def test_policy_document_extraction_and_onboarding(client):
    """Test policy text extraction endpoint and company registration with policy document."""
    # 1. Test sample template endpoint
    sample_res = client.get("/auth/policy/sample-template")
    assert sample_res.status_code == 200
    sample_data = sample_res.json()
    assert "RECEIPT REQUIREMENTS" in sample_data["content"]
    assert sample_data["file_name"] == "Audixa_Standard_Corporate_Expense_Policy.txt"

    # 2. Test text extraction endpoint
    policy_bytes = b"ACME EXPENSE POLICY MANUAL\n\n1. Hotel cap: $200 per night.\n2. Meal allowance: $50 per day."
    extract_res = client.post(
        "/auth/company/extract-policy-text",
        files={"file": ("acme_policy.txt", policy_bytes, "text/plain")},
    )
    assert extract_res.status_code == 200
    extract_data = extract_res.json()
    assert extract_data["success"] is True
    assert "ACME EXPENSE POLICY" in extract_data["text"]

    # 3. Register company with extracted policy text
    unique_code = f"co-{uuid.uuid4().hex[:6]}"
    comp_res = client.post("/auth/company/register", json={
        "company_name": f"Policy Test Corp {unique_code}",
        "company_code": unique_code,
        "admin_full_name": "Policy Admin",
        "admin_email": f"admin@{unique_code}.com",
        "admin_password": "Password@1234",
        "security_question": "What was the name of your first pet?",
        "security_answer": "Fluffy",
        "policy_text": extract_data["text"],
        "policy_file_name": "acme_policy.txt",
    })
    assert comp_res.status_code == 200
    reg_data = comp_res.json()
    assert reg_data["success"] is True


def test_clerk_onboarding_company_and_employee_join(client):
    """Clerk users without a profile get needs_onboarding=True and can either onboard a company or join one."""
    import deps

    unique_code = f"ck-{uuid.uuid4().hex[:6]}"
    admin_id = str(uuid.uuid4())
    admin_email = f"founder@{unique_code}.com"
    emp_id = str(uuid.uuid4())
    emp_email = f"alex@{unique_code}.com"
    outsider_id = str(uuid.uuid4())
    outsider_email = f"stranger@other-{unique_code}.com"

    pool = get_pool()
    with pool.connection() as conn:
        for uid, em in [(admin_id, admin_email), (emp_id, emp_email), (outsider_id, outsider_email)]:
            conn.execute(
                "INSERT INTO public.users (id, email, password_hash) VALUES (%s, %s, '!')",
                (uid, em),
            )
        conn.commit()

    current = {"user": deps.AuthUser(admin_id, admin_email, full_name="Founder User")}
    app.dependency_overrides[deps.get_current_user] = lambda: current["user"]
    try:
        # 1. Un-onboarded Clerk user gets needs_onboarding=True from /auth/me
        me_res = client.get("/auth/me")
        assert me_res.status_code == 200, me_res.text
        me_data = me_res.json()
        assert me_data["needs_onboarding"] is True
        assert me_data["profile"] is None

        # 2. Founder provisions a new company via /auth/company/onboard
        onboard_res = client.post("/auth/company/onboard", json={
            "company_name": f"Clerk SaaS {unique_code}",
            "company_code": unique_code,
            "domain": f"{unique_code}.com",
            "currency": "INR",
            "admin_full_name": "Founder User",
            "roster": [
                {
                    "employee_id_code": "EMP-10",
                    "full_name": "Alex Rivera",
                    "email": emp_email,
                    "role": "employee",
                    "department": "Product",
                }
            ],
        })
        assert onboard_res.status_code == 200, onboard_res.text
        onboard_data = onboard_res.json()
        assert onboard_data["success"] is True
        assert onboard_data["profile"]["role"] == "admin"
        assert onboard_data["profile"]["company_id"] == unique_code
        assert onboard_data["capabilities"]["manage_users"] is True

        # 3. Subsequent /auth/me reflects onboarded admin profile
        me_after = client.get("/auth/me")
        assert me_after.status_code == 200
        assert me_after.json()["needs_onboarding"] is False
        assert me_after.json()["profile"]["role"] == "admin"

        # 4. Listed employee joins the company via /auth/employee/join
        current["user"] = deps.AuthUser(emp_id, emp_email, full_name="Alex Rivera")
        join_res = client.post("/auth/employee/join", json={"company_id": unique_code})
        assert join_res.status_code == 200, join_res.text
        join_data = join_res.json()
        assert join_data["success"] is True
        assert join_data["profile"]["role"] == "employee"
        assert join_data["profile"]["company_id"] == unique_code

        # 5. Unlisted email outside company domain is rejected with 403
        current["user"] = deps.AuthUser(outsider_id, outsider_email, full_name="Stranger")
        bad_join = client.post("/auth/employee/join", json={"company_id": unique_code})
        assert bad_join.status_code == 403
    finally:
        app.dependency_overrides.pop(deps.get_current_user, None)


