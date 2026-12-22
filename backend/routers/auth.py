import json
import logging
import re
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
import uuid

import bcrypt
import jwt
from fastapi import APIRouter, Body, Depends, File, HTTPException, UploadFile

from config import JWT_ALGORITHM, JWT_EXPIRY_HOURS, JWT_SECRET, _policy_cache
from db import db, get_pool
from deps import AuthUser, Principal, get_current_user, get_principal, invalidate_profile
from domain.credentials import (
    SECURITY_QUESTIONS,
    hash_answer,
    validate_password,
    verify_answer,
)
from services.policy import ingest_policy_chunks
from services.receipts import extract_text_from_pdf

logger = logging.getLogger(__name__)

router = APIRouter()

MAX_ATTEMPTS_PER_HOUR = 5
GENERIC_FAILURE = (
    "That email and answer combination was not recognised. "
    "Check both, or ask your administrator to reset it for you."
)


def _normalize_company(raw: str) -> str:
    return str(raw or "").strip().lower() or "default"


def _slugify(text: str) -> str:
    s = re.sub(r"[^\w\s-]", "", str(text or "").lower().strip())
    slug = re.sub(r"[-\s]+", "-", s)[:40].strip("-")
    return slug or "company"


def _create_token(user_id: str, email: str) -> str:
    payload = {
        "sub": str(user_id),
        "id": str(user_id),
        "email": str(email).lower(),
        "exp": datetime.utcnow() + timedelta(hours=JWT_EXPIRY_HOURS),
        "iat": datetime.utcnow(),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


@router.get("/auth/company/{company_code}")
def get_company_info(company_code: str):
    """Public check endpoint for employee registration to verify company identity."""
    code = _slugify(company_code)
    pool = get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, name, domain, currency FROM public.companies WHERE id = %s",
                (code,),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail=f"Company with code '{code}' not found.")
            return {
                "exists": True,
                "id": row["id"],
                "name": row["name"],
                "domain": row.get("domain"),
                "currency": row.get("currency") or "INR",
            }


STANDARD_B2B_POLICY_TEXT = """AUDIXA CORPORATE EXPENSE & TRAVEL POLICY MANUAL

§ 1. GENERAL PRINCIPLES & GOVERNANCE
All employees traveling on company business or incurring business-related expenses must adhere to the provisions set forth in this policy. Expenses must be reasonable, necessary, directly related to company business, and supported by official documentation.

§ 2. RECEIPT REQUIREMENTS & DOCUMENTATION
2.1. Mandatory Receipt Threshold: An itemized tax invoice or official receipt is mandatory for all individual transactions exceeding ₹500 (or foreign equivalent).
2.2. Valid Documentation: Official GST tax invoices containing the company GSTIN must be obtained for all domestic expenses exceeding ₹2,500. Credit card charge slips or UPI transaction screenshots are accepted only for minor incidentals below ₹500.
2.3. Submission Window: All business expense claims must be submitted within 30 days of the transaction date. Claims submitted beyond 60 days require executive approval.

§ 3. MEALS, PER DIEM & CLIENT ENTERTAINMENT
3.1. Daily Meal Limits:
- Domestic Metro (Tier 1: Mumbai, Delhi NCR, Bengaluru, Hyderabad): Up to ₹2,500 per day.
- Domestic Non-Metro (Tier 2/3): Up to ₹1,800 per day.
- International Travel: Up to $85 USD (or local equivalent) per day.
3.2. Client Entertainment: Client meals must state business purpose, attendees, and organization. Maximum allowance is ₹3,500 per attendee.
3.3. Alcohol: Alcoholic beverages are non-reimbursable unless explicitly pre-approved in writing for official client entertainment dinners.

§ 4. LODGING & ACCOMMODATION
4.1. Hotel Nightly Caps:
- Tier 1 Cities: Up to ₹6,500 per night (room + taxes).
- Tier 2/3 Cities: Up to ₹4,000 per night.
- International Cities: Up to $220 USD per night.
4.2. Inclusions: Only room rent, taxes, and standard high-speed internet are reimbursable. Personal minibar, movies, and spa charges are strictly non-reimbursable.

§ 5. GROUND TRANSIT & MILEAGE REIMBURSEMENT
5.1. Personal Vehicle Mileage:
- Personal Car: Reimbursed at ₹12 per kilometer.
- Two-Wheeler / Motorcycle: Reimbursed at ₹6 per kilometer.
Odometer readings or route screenshots (Google Maps) must be attached.
5.2. Taxis & Rideshares: Uber, Ola, or official airport taxis are reimbursable for official travel. Premium luxury fleets (e.g., Uber Black) are not permitted without director sign-off.

§ 6. AIR TRAVEL & TRAIN EXPENSES
6.1. Domestic Flights: Economy class is standard for all domestic travel. Flights should be booked at least 7 days in advance when possible.
6.2. Train Travel: 2nd AC or 3rd AC is permitted for overnight domestic intercity travel.

§ 7. AUTONOMOUS AUDITING & TOUCHLESS APPROVALS
7.1. Low-Risk Threshold: Individual compliant claims under ₹2,000 with 0 policy flags and high OCR confidence are touchless auto-approved by Audixa.
7.2. Segregation of Duties: No employee may approve their own expense claim. Department managers approve team claims, and Finance oversees payout release runs.
"""


@router.post("/auth/company/extract-policy-text")
async def extract_policy_document_text(file: UploadFile = File(...)):
    """Extract readable policy clauses from an uploaded policy document during onboarding."""
    content = await file.read()
    filename = file.filename or "policy.txt"
    text = ""
    if filename.lower().endswith(".pdf"):
        text = extract_text_from_pdf(content)
    else:
        try:
            text = content.decode("utf-8")
        except Exception:
            text = content.decode("latin-1", errors="replace")

    clean_text = text.strip()
    if not clean_text:
        raise HTTPException(
            status_code=400,
            detail="Could not extract readable text from the policy document. Please upload a text-based PDF or TXT file."
        )
    return {
        "success": True,
        "file_name": filename,
        "characters": len(clean_text),
        "preview": clean_text[:450],
        "text": clean_text,
    }


@router.get("/auth/policy/sample-template")
def get_sample_policy_template():
    """Returns the standard B2B enterprise travel and expense policy document."""
    return {
        "file_name": "Audixa_Standard_Corporate_Expense_Policy.txt",
        "content": STANDARD_B2B_POLICY_TEXT,
    }


async def _provision_company_records(
    *,
    comp_name: str,
    code: str,
    domain: Optional[str],
    gstin: Optional[str],
    currency: str,
    adm_name: str,
    adm_email: str,
    admin_user_id: str,
    pw_hash: Optional[str],
    security_question: Optional[str],
    ans_hash: Optional[str],
    policy_text: Optional[str],
    policy_file_name: Optional[str],
    policies: Optional[Dict[str, Any]],
    finance_emails: Optional[List[str]],
    manager_emails: Optional[List[str]],
    roster: Optional[List[Dict[str, Any]]],
    create_user_row: bool,
) -> Dict[str, Any]:
    """Shared transactional company provisioning for both Clerk onboarding and standalone registration."""
    pool = get_pool()
    now_dt = datetime.utcnow()

    pol = policies or {}
    clean_currency = str(currency or "INR").strip().upper() or "INR"
    default_km_rates = {"INR": 12.0, "USD": 0.42, "EUR": 0.45, "GBP": 0.45, "CAD": 0.55, "AUD": 0.60}
    auto_approval_limit = float(pol.get("auto_approval_limit") or 2000)
    receipt_mandatory_limit = float(pol.get("receipt_mandatory_limit") or 500)
    mileage_rate_inr = float(pol.get("mileage_rate_inr") or default_km_rates.get(clean_currency, 12.0))
    submission_window_days = int(pol.get("submission_window_days") or 30)
    categories = pol.get("categories") or [
        "Travel", "Lodging", "Meals", "Software", "Equipment", "Office Supplies"
    ]

    clean_settings = {
        "auto_approval_limit": auto_approval_limit,
        "receipt_mandatory_limit": receipt_mandatory_limit,
        "mileage_rate_inr": mileage_rate_inr,
        "submission_window_days": submission_window_days,
        "categories": categories,
    }
    clean_domain = str(domain or "").strip().lower() or None
    clean_gstin = str(gstin or "").strip().upper() or None
    effective_policy_text = str(policy_text or "").strip() or STANDARD_B2B_POLICY_TEXT
    effective_file_name = str(policy_file_name or "").strip() or "Corporate_Expense_Policy.txt"

    try:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                # 1. Ensure company doesn't already exist
                cur.execute("SELECT id FROM public.companies WHERE id = %s", (code,))
                if cur.fetchone():
                    raise HTTPException(
                        status_code=409,
                        detail=f"A company with code '{code}' already exists. Please choose a different company code.",
                    )

                if create_user_row:
                    # 2. Ensure admin email doesn't already exist
                    cur.execute("SELECT id FROM public.users WHERE lower(email) = %s", (adm_email,))
                    if cur.fetchone():
                        raise HTTPException(
                            status_code=409,
                            detail="An account with that email already exists. Please sign in.",
                        )
                    # 3. Insert Admin user first
                    cur.execute(
                        "INSERT INTO public.users (id, email, password_hash, must_set_password, created_at) VALUES (%s, %s, %s, false, %s)",
                        (admin_user_id, adm_email, pw_hash or "!", now_dt),
                    )
                else:
                    # Guard against double-provisioning an already-onboarded Clerk user
                    cur.execute("SELECT company_id FROM public.profiles WHERE id = %s", (admin_user_id,))
                    if cur.fetchone():
                        raise HTTPException(
                            status_code=409,
                            detail="Your account is already linked to a company workspace.",
                        )

                # 4. Insert into companies
                cur.execute(
                    """
                    INSERT INTO public.companies (id, name, domain, gstin, currency, created_by, settings, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (code, comp_name, clean_domain, clean_gstin, currency or "INR", admin_user_id, json.dumps(clean_settings), now_dt, now_dt),
                )

                # 5. Insert Admin profile (Role = admin)
                cur.execute(
                    """
                    INSERT INTO public.profiles (
                        id, full_name, role, company_id, company_name,
                        security_question, security_answer_hash, security_set_at,
                        department, employee_id_code, created_at, updated_at
                    ) VALUES (%s, %s, 'admin', %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING *
                    """,
                    (
                        admin_user_id,
                        adm_name,
                        code,
                        comp_name,
                        security_question,
                        ans_hash,
                        now_dt if ans_hash else None,
                        "Executive",
                        "ADM-001",
                        now_dt,
                        now_dt,
                    ),
                )

                # Add Admin to company_roster as well
                cur.execute(
                    """
                    INSERT INTO public.company_roster (company_id, employee_id_code, email, full_name, role, department, status, user_id)
                    VALUES (%s, %s, %s, %s, 'admin', 'Executive', 'active', %s)
                    ON CONFLICT (company_id, email) DO NOTHING
                    """,
                    (code, "ADM-001", adm_email, adm_name, admin_user_id),
                )

                # 6. Policy Version & Rules
                version_id = str(uuid.uuid4())
                cur.execute(
                    """
                    INSERT INTO public.policy_versions (id, company_id, version, status, activated_at, created_at)
                    VALUES (%s, %s, 1, 'active', %s, %s)
                    """,
                    (version_id, code, now_dt, now_dt),
                )

                cur.execute(
                    """
                    INSERT INTO public.policy_rules (policy_version_id, rule_key, rule, source_clause, review_status)
                    VALUES 
                    (%s, 'max_single_expense_auto_approve', %s, 'Company Onboarding Configuration', 'approved'),
                    (%s, 'receipt_mandatory_threshold', %s, 'Company Onboarding Configuration', 'approved'),
                    (%s, 'mileage_rate', %s, 'Company Onboarding Configuration', 'approved')
                    """,
                    (
                        version_id, json.dumps({"max_amount": auto_approval_limit}),
                        version_id, json.dumps({"min_amount": receipt_mandatory_limit}),
                        version_id, json.dumps({"rate_per_km": mileage_rate_inr}),
                    ),
                )

                # 6b. Initial mileage rates in public.mileage_rates (effective 2020-01-01 so backdated journeys resolve)
                cur.execute(
                    """
                    INSERT INTO public.mileage_rates (company_id, unit, rate, currency, effective_from)
                    VALUES (%s, 'km', %s, %s, DATE '2020-01-01'),
                           (%s, 'mi', %s, %s, DATE '2020-01-01')
                    ON CONFLICT (company_id, unit, effective_from) DO UPDATE SET rate = EXCLUDED.rate
                    """,
                    (code, mileage_rate_inr, clean_currency, code, round(mileage_rate_inr * 1.60934, 2), clean_currency),
                )

                # 7. Approval Matrix Rules for this company
                cur.execute(
                    """
                    INSERT INTO public.approval_rules (company_id, min_amount, max_amount, risk_band, steps)
                    VALUES
                      (%s, 0, %s, 'Low', '["auto"]'::jsonb),
                      (%s, 0, %s, 'Medium', '["manager"]'::jsonb),
                      (%s, 0, %s, 'High', '["manager", "finance"]'::jsonb),
                      (%s, %s, 10000, 'Low', '["manager"]'::jsonb),
                      (%s, %s, 10000, 'Medium', '["manager"]'::jsonb),
                      (%s, %s, 10000, 'High', '["manager", "finance"]'::jsonb),
                      (%s, 10000, 50000, 'Low', '["manager", "finance"]'::jsonb),
                      (%s, 10000, 50000, 'Medium', '["manager", "finance"]'::jsonb),
                      (%s, 10000, 50000, 'High', '["manager", "finance"]'::jsonb),
                      (%s, 50000, null, 'Low', '["manager", "finance", "senior_mgmt"]'::jsonb),
                      (%s, 50000, null, 'Medium', '["manager", "finance", "senior_mgmt"]'::jsonb),
                      (%s, 50000, null, 'High', '["manager", "finance", "senior_mgmt"]'::jsonb)
                    """,
                    (
                        code, auto_approval_limit,
                        code, auto_approval_limit,
                        code, auto_approval_limit,
                        code, auto_approval_limit,
                        code, auto_approval_limit,
                        code, auto_approval_limit,
                        code,
                        code,
                        code,
                        code,
                        code,
                        code,
                    ),
                )

                # 8. Seed Key Personnel (Finance emails)
                for idx, f_email in enumerate((finance_emails or []), start=1):
                    cl_f = str(f_email or "").strip().lower()
                    if cl_f and "@" in cl_f and cl_f != adm_email:
                        cur.execute(
                            """
                            INSERT INTO public.company_roster (company_id, employee_id_code, email, full_name, role, department, status)
                            VALUES (%s, %s, %s, %s, 'finance', 'Finance & Accounts', 'invited')
                            ON CONFLICT (company_id, email) DO NOTHING
                            """,
                            (code, f"FIN-{code[:3].upper()}-{idx:02d}", cl_f, cl_f.split("@")[0].title()),
                        )

                # 9. Seed Key Personnel (Manager emails)
                for idx, m_email in enumerate((manager_emails or []), start=1):
                    cl_m = str(m_email or "").strip().lower()
                    if cl_m and "@" in cl_m and cl_m != adm_email:
                        cur.execute(
                            """
                            INSERT INTO public.company_roster (company_id, employee_id_code, email, full_name, role, department, status)
                            VALUES (%s, %s, %s, %s, 'manager', 'Operations', 'invited')
                            ON CONFLICT (company_id, email) DO NOTHING
                            """,
                            (code, f"MGR-{code[:3].upper()}-{idx:02d}", cl_m, cl_m.split("@")[0].title()),
                        )

                # 10. Seed Bulk Roster (if uploaded in wizard)
                for r_item in (roster or []):
                    r_email = str(r_item.get("email") or "").strip().lower()
                    if r_email and "@" in r_email and r_email != adm_email:
                        cur.execute(
                            """
                            INSERT INTO public.company_roster (
                                company_id, employee_id_code, email, full_name, role, department, status, temp_password
                            ) VALUES (%s, %s, %s, %s, %s, %s, 'active', %s)
                            ON CONFLICT (company_id, email) DO UPDATE
                            SET employee_id_code = EXCLUDED.employee_id_code,
                                full_name = EXCLUDED.full_name,
                                role = EXCLUDED.role,
                                department = EXCLUDED.department,
                                temp_password = EXCLUDED.temp_password
                            """,
                            (
                                code,
                                r_item.get("employee_id_code") or f"EMP-{code[:3].upper()}",
                                r_email,
                                r_item.get("full_name") or r_email.split("@")[0].title(),
                                r_item.get("role") or "employee",
                                r_item.get("department") or "General",
                                r_item.get("temp_password"),
                            ),
                        )

                # 11. Ingest Company Policy Document (Uploaded by user or Standard B2B Policy)
                cur.execute(
                    """
                    INSERT INTO public.policies (company_id, policy_text, file_name, uploaded_at, version)
                    VALUES (%s, %s, %s, %s, 1)
                    ON CONFLICT (company_id) DO UPDATE 
                    SET policy_text = EXCLUDED.policy_text, file_name = EXCLUDED.file_name, uploaded_at = EXCLUDED.uploaded_at, version = 1
                    """,
                    (code, effective_policy_text, effective_file_name, now_dt),
                )

                conn.commit()

        # Cache in memory and embed vector chunks
        _policy_cache.set(str(code), effective_policy_text)
        try:
            await ingest_policy_chunks(code, effective_policy_text, 1)
        except Exception:
            logger.exception("Initial policy chunk ingestion failed for %s", code)
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Company registration failed for %s: %s", code, e)
        raise HTTPException(status_code=500, detail="Could not create company account. Please try again.")

    return {
        "profile": {
            "id": admin_user_id,
            "full_name": adm_name,
            "role": "admin",
            "company_id": code,
            "company_name": comp_name,
            "department": "Executive",
            "employee_id_code": "ADM-001",
        },
        "company": {
            "id": code,
            "name": comp_name,
            "domain": clean_domain,
            "currency": currency or "INR",
        },
    }


@router.post("/auth/company/onboard")
async def onboard_company(
    company_name: str = Body(..., embed=True),
    company_code: Optional[str] = Body(None, embed=True),
    domain: Optional[str] = Body(None, embed=True),
    gstin: Optional[str] = Body(None, embed=True),
    currency: str = Body("INR", embed=True),
    admin_full_name: Optional[str] = Body(None, embed=True),
    policy_text: Optional[str] = Body(None, embed=True),
    policy_file_name: Optional[str] = Body(None, embed=True),
    policies: Optional[Dict[str, Any]] = Body(None, embed=True),
    finance_emails: Optional[List[str]] = Body(None, embed=True),
    manager_emails: Optional[List[str]] = Body(None, embed=True),
    roster: Optional[List[Dict[str, Any]]] = Body(None, embed=True),
    user: AuthUser = Depends(get_current_user),
):
    """Provision a new company workspace for an already-authenticated Clerk user."""
    comp_name = str(company_name or "").strip()
    if not comp_name:
        raise HTTPException(status_code=400, detail="Company name is required.")

    code = _slugify(company_code or comp_name)
    if len(code) < 2:
        raise HTTPException(status_code=400, detail="Company code must be at least 2 characters.")

    adm_name = str(admin_full_name or user.full_name or user.email.split("@")[0]).strip()
    provisioned = await _provision_company_records(
        comp_name=comp_name,
        code=code,
        domain=domain,
        gstin=gstin,
        currency=currency,
        adm_name=adm_name,
        adm_email=user.email.strip().lower(),
        admin_user_id=user.id,
        pw_hash=None,
        security_question=None,
        ans_hash=None,
        policy_text=policy_text,
        policy_file_name=policy_file_name,
        policies=policies,
        finance_emails=finance_emails,
        manager_emails=manager_emails,
        roster=roster,
        create_user_row=False,
    )
    invalidate_profile(user.id)
    principal = Principal(user, provisioned["profile"])
    return {
        "success": True,
        "user": {"id": user.id, "email": user.email},
        "profile": provisioned["profile"],
        "company": provisioned["company"],
        "capabilities": principal.capabilities(),
    }


@router.post("/auth/company/register")
async def register_company(
    company_name: str = Body(..., embed=True),
    company_code: Optional[str] = Body(None, embed=True),
    domain: Optional[str] = Body(None, embed=True),
    gstin: Optional[str] = Body(None, embed=True),
    currency: str = Body("INR", embed=True),
    admin_full_name: str = Body(..., embed=True),
    admin_email: str = Body(..., embed=True),
    admin_password: str = Body(..., embed=True),
    security_question: str = Body(..., embed=True),
    security_answer: str = Body(..., embed=True),
    policy_text: Optional[str] = Body(None, embed=True),
    policy_file_name: Optional[str] = Body(None, embed=True),
    policies: Optional[Dict[str, Any]] = Body(None, embed=True),
    finance_emails: Optional[List[str]] = Body(None, embed=True),
    manager_emails: Optional[List[str]] = Body(None, embed=True),
    roster: Optional[List[Dict[str, Any]]] = Body(None, embed=True),
):
    """Create a new enterprise company account, set policies, assign initial roles, and provision admin."""
    comp_name = str(company_name or "").strip()
    if not comp_name:
        raise HTTPException(status_code=400, detail="Company name is required.")

    code = _slugify(company_code or comp_name)
    if len(code) < 2:
        raise HTTPException(status_code=400, detail="Company code must be at least 2 characters.")

    adm_email = str(admin_email or "").strip().lower()
    adm_name = str(admin_full_name or "").strip()
    if not adm_email or "@" not in adm_email:
        raise HTTPException(status_code=400, detail="A valid admin work email is required.")
    if not adm_name:
        raise HTTPException(status_code=400, detail="Administrator full name is required.")
    if security_question not in SECURITY_QUESTIONS:
        raise HTTPException(status_code=400, detail="Choose one of the offered security questions.")

    try:
        validate_password(admin_password)
        ans_hash = hash_answer(security_answer)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    admin_user_id = str(uuid.uuid4())
    pw_hash = bcrypt.hashpw(admin_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    provisioned = await _provision_company_records(
        comp_name=comp_name,
        code=code,
        domain=domain,
        gstin=gstin,
        currency=currency,
        adm_name=adm_name,
        adm_email=adm_email,
        admin_user_id=admin_user_id,
        pw_hash=pw_hash,
        security_question=security_question,
        ans_hash=ans_hash,
        policy_text=policy_text,
        policy_file_name=policy_file_name,
        policies=policies,
        finance_emails=finance_emails,
        manager_emails=manager_emails,
        roster=roster,
        create_user_row=True,
    )

    token = _create_token(admin_user_id, adm_email)
    return {
        "success": True,
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": admin_user_id, "email": adm_email},
        "profile": provisioned["profile"],
        "company": provisioned["company"],
    }


@router.post("/auth/employee/join")
def join_company_as_employee(
    company_id: str = Body(..., embed=True),
    full_name: Optional[str] = Body(None, embed=True),
    user: AuthUser = Depends(get_current_user),
):
    """Attach an authenticated Clerk user to an existing company via verified roster or domain match."""
    comp_code = _slugify(company_id)
    if not comp_code:
        raise HTTPException(status_code=400, detail="Company code is required.")

    email = user.email.strip().lower()
    pool = get_pool()
    now_dt = datetime.utcnow()

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT company_id FROM public.profiles WHERE id = %s", (user.id,))
            if cur.fetchone():
                raise HTTPException(
                    status_code=409,
                    detail="Your account is already linked to a company workspace.",
                )

            cur.execute("SELECT id, name, domain FROM public.companies WHERE id = %s", (comp_code,))
            comp_row = cur.fetchone()
            if not comp_row:
                raise HTTPException(
                    status_code=404,
                    detail=f"Company with code '{comp_code}' was not found. Check your company code or ask your administrator.",
                )

            comp_name = comp_row["name"]
            comp_domain = str(comp_row.get("domain") or "").strip().lower()

            cur.execute(
                """
                SELECT id, employee_id_code, full_name, role, department, status
                FROM public.company_roster
                WHERE company_id = %s AND lower(email) = %s
                """,
                (comp_code, email),
            )
            roster_match = cur.fetchone()
            if roster_match and roster_match.get("status") == "deactivated":
                raise HTTPException(
                    status_code=403,
                    detail=f"Your access to {comp_name} has been deactivated. Contact your company administrator.",
                )

            email_domain = email.split("@")[-1].strip().lower()
            domain_match = bool(not roster_match and comp_domain and email_domain == comp_domain)

            if not roster_match and not domain_match:
                raise HTTPException(
                    status_code=403,
                    detail=f"Your email '{email}' is not listed in the verified employee directory for {comp_name}. Ask your company administrator to add you to the roster.",
                )

            assigned_role = "employee"
            department = "General"
            emp_code = None
            resolved_name = str(full_name or user.full_name or "").strip()

            if roster_match:
                assigned_role = str(roster_match.get("role") or "employee").strip().lower()
                department = roster_match.get("department") or "General"
                emp_code = roster_match.get("employee_id_code")
                if not resolved_name:
                    resolved_name = roster_match.get("full_name") or email.split("@")[0].title()
            elif not resolved_name:
                resolved_name = email.split("@")[0].title()

            cur.execute(
                """
                INSERT INTO public.profiles (
                    id, full_name, role, company_id, company_name,
                    department, employee_id_code, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    user.id,
                    resolved_name,
                    assigned_role,
                    comp_code,
                    comp_name,
                    department,
                    emp_code,
                    now_dt,
                    now_dt,
                ),
            )
            profile = cur.fetchone()

            if roster_match:
                cur.execute(
                    "UPDATE public.company_roster SET user_id = %s, status = 'active' WHERE id = %s",
                    (user.id, roster_match["id"]),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO public.company_roster (company_id, employee_id_code, email, full_name, role, department, status, user_id)
                    VALUES (%s, %s, %s, %s, %s, %s, 'active', %s)
                    ON CONFLICT (company_id, email) DO UPDATE SET user_id = EXCLUDED.user_id, status = 'active'
                    """,
                    (comp_code, emp_code, email, resolved_name, assigned_role, department, user.id),
                )

            conn.commit()

    invalidate_profile(user.id)
    principal = Principal(user, profile)
    return {
        "success": True,
        "auto_approved": True,
        "user": {"id": user.id, "email": email},
        "profile": profile,
        "capabilities": principal.capabilities(),
    }


@router.post("/auth/employee/register")
def register_employee(
    company_id: str = Body(..., embed=True),
    email: str = Body(..., embed=True),
    password: str = Body(..., embed=True),
    full_name: str = Body(..., embed=True),
    security_question: str = Body(..., embed=True),
    security_answer: str = Body(..., embed=True),
):
    """Register an employee for a specific company with instant automated roster approval."""
    comp_code = _slugify(company_id)
    email = str(email or "").strip().lower()
    full_name = str(full_name or "").strip()

    if not comp_code:
        raise HTTPException(status_code=400, detail="Company code is required.")
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="A valid work email is required.")
    if not full_name:
        raise HTTPException(status_code=400, detail="Full name is required.")
    if security_question not in SECURITY_QUESTIONS:
        raise HTTPException(status_code=400, detail="Choose one of the offered security questions.")

    try:
        validate_password(password)
        ans_hash = hash_answer(security_answer)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    pool = get_pool()
    user_id = str(uuid.uuid4())
    pw_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    now_dt = datetime.utcnow()

    with pool.connection() as conn:
        with conn.cursor() as cur:
            # 1. Verify Company Exists
            cur.execute("SELECT id, name, domain FROM public.companies WHERE id = %s", (comp_code,))
            comp_row = cur.fetchone()
            if not comp_row:
                raise HTTPException(
                    status_code=404,
                    detail=f"Company with code '{comp_code}' was not found. Please check your company code or ask your administrator.",
                )

            comp_name = comp_row["name"]
            comp_domain = str(comp_row.get("domain") or "").strip().lower()

            # 2. Check if user already exists
            cur.execute("SELECT id FROM public.users WHERE email = %s", (email,))
            if cur.fetchone():
                raise HTTPException(
                    status_code=409,
                    detail="An account with that email already exists. Try signing in.",
                )

            # 3. Check Company Roster for this email
            cur.execute(
                """
                SELECT id, employee_id_code, full_name, role, department, status
                FROM public.company_roster
                WHERE company_id = %s AND lower(email) = %s
                """,
                (comp_code, email),
            )
            roster_match = cur.fetchone()

            # 4. Check domain match if not directly in roster
            domain_match = False
            if not roster_match and comp_domain:
                email_domain = email.split("@")[-1].strip().lower()
                if email_domain == comp_domain:
                    domain_match = True

            if not roster_match and not domain_match:
                raise HTTPException(
                    status_code=403,
                    detail=f"Your email '{email}' is not listed in the verified employee directory for {comp_name}. Please contact your company administrator to be added to the roster.",
                )

            # Assign role & metadata
            assigned_role = "employee"
            department = "General"
            emp_code = None

            if roster_match:
                assigned_role = roster_match.get("role") or "employee"
                department = roster_match.get("department") or "General"
                emp_code = roster_match.get("employee_id_code")
                if not full_name and roster_match.get("full_name"):
                    full_name = roster_match["full_name"]
            elif domain_match:
                assigned_role = "employee"
                department = "General"

            # 5. Insert into users
            cur.execute(
                "INSERT INTO public.users (id, email, password_hash, must_set_password, created_at) VALUES (%s, %s, %s, false, %s)",
                (user_id, email, pw_hash, now_dt),
            )

            # 6. Insert into profiles
            cur.execute(
                """
                INSERT INTO public.profiles (
                    id, full_name, role, company_id, company_name,
                    department, employee_id_code,
                    security_question, security_answer_hash, security_set_at,
                    created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING *
                """,
                (
                    user_id,
                    full_name,
                    assigned_role,
                    comp_code,
                    comp_name,
                    department,
                    emp_code,
                    security_question,
                    ans_hash,
                    now_dt,
                    now_dt,
                    now_dt,
                ),
            )

            # 7. Update roster record or create one if domain-approved
            if roster_match:
                cur.execute(
                    "UPDATE public.company_roster SET user_id = %s, status = 'active' WHERE id = %s",
                    (user_id, roster_match["id"]),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO public.company_roster (company_id, employee_id_code, email, full_name, role, department, status, user_id)
                    VALUES (%s, %s, %s, %s, %s, %s, 'active', %s)
                    ON CONFLICT (company_id, email) DO UPDATE SET user_id = EXCLUDED.user_id, status = 'active'
                    """,
                    (comp_code, emp_code, email, full_name, assigned_role, department, user_id),
                )

            conn.commit()

    token = _create_token(user_id, email)
    return {
        "success": True,
        "auto_approved": True,
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user_id, "email": email},
        "profile": {
            "id": user_id,
            "full_name": full_name,
            "role": assigned_role,
            "company_id": comp_code,
            "company_name": comp_name,
            "department": department,
            "employee_id_code": emp_code,
        },
    }


@router.post("/auth/set-initial-password")
def set_initial_password(
    company_id: str = Body(..., embed=True),
    email: str = Body(..., embed=True),
    temp_password: Optional[str] = Body(None, embed=True),
    new_password: str = Body(..., embed=True),
    security_question: str = Body(..., embed=True),
    security_answer: str = Body(..., embed=True),
):
    """Allow an invited or pre-provisioned team member (e.g. Finance, Manager) to set their permanent password on first login."""
    comp_code = _slugify(company_id)
    email = str(email or "").strip().lower()

    if not comp_code:
        raise HTTPException(status_code=400, detail="Company code is required.")
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="A valid work email is required.")
    if security_question not in SECURITY_QUESTIONS:
        raise HTTPException(status_code=400, detail="Choose one of the offered security questions.")

    try:
        validate_password(new_password)
        ans_hash = hash_answer(security_answer)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    pool = get_pool()
    now_dt = datetime.utcnow()
    new_pw_hash = bcrypt.hashpw(new_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")

    with pool.connection() as conn:
        with conn.cursor() as cur:
            # Verify company
            cur.execute("SELECT id, name FROM public.companies WHERE id = %s", (comp_code,))
            comp = cur.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Company not found.")

            # Check if user already exists in users table
            cur.execute(
                """
                SELECT u.id, u.email, u.password_hash, u.must_set_password,
                       p.full_name, p.role, p.company_id, p.department, p.employee_id_code
                FROM public.users u
                LEFT JOIN public.profiles p ON p.id = u.id
                WHERE u.email = %s
                """,
                (email,),
            )
            existing_user = cur.fetchone()

            # Check company roster
            cur.execute(
                """
                SELECT id, employee_id_code, full_name, role, department, temp_password
                FROM public.company_roster
                WHERE company_id = %s AND lower(email) = %s
                """,
                (comp_code, email),
            )
            roster_item = cur.fetchone()

            if not existing_user and not roster_item:
                raise HTTPException(
                    status_code=404,
                    detail="No invitation or roster entry found for this email at this company.",
                )

            if existing_user:
                user_id = str(existing_user["id"])
                # If a temp password was provided and user had an existing password_hash, verify it
                if temp_password and existing_user.get("password_hash"):
                    stored = existing_user["password_hash"].encode("utf-8")
                    if not bcrypt.checkpw(temp_password.encode("utf-8"), stored):
                        raise HTTPException(status_code=401, detail="Temporary password incorrect.")

                # Update password and clear must_set_password
                cur.execute(
                    "UPDATE public.users SET password_hash = %s, must_set_password = false WHERE id = %s",
                    (new_pw_hash, user_id),
                )
                cur.execute(
                    """
                    UPDATE public.profiles
                    SET security_question = %s, security_answer_hash = %s, security_set_at = %s, updated_at = %s
                    WHERE id = %s
                    """,
                    (security_question, ans_hash, now_dt, now_dt, user_id),
                )
                assigned_role = existing_user.get("role") or (roster_item.get("role") if roster_item else "employee")
                full_name = existing_user.get("full_name") or (roster_item.get("full_name") if roster_item else email.split("@")[0].title())
                department = existing_user.get("department") or (roster_item.get("department") if roster_item else "General")
                emp_code = existing_user.get("employee_id_code") or (roster_item.get("employee_id_code") if roster_item else None)
            else:
                # User exists in roster but not yet in users
                assert roster_item is not None
                user_id = str(uuid.uuid4())
                assigned_role = roster_item.get("role") or "employee"
                full_name = roster_item.get("full_name") or email.split("@")[0].title()
                department = roster_item.get("department") or "General"
                emp_code = roster_item.get("employee_id_code")

                cur.execute(
                    "INSERT INTO public.users (id, email, password_hash, must_set_password, created_at) VALUES (%s, %s, %s, false, %s)",
                    (user_id, email, new_pw_hash, now_dt),
                )
                cur.execute(
                    """
                    INSERT INTO public.profiles (
                        id, full_name, role, company_id, company_name,
                        department, employee_id_code,
                        security_question, security_answer_hash, security_set_at,
                        created_at, updated_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        user_id,
                        full_name,
                        assigned_role,
                        comp_code,
                        comp["name"],
                        department,
                        emp_code,
                        security_question,
                        ans_hash,
                        now_dt,
                        now_dt,
                        now_dt,
                    ),
                )
                cur.execute(
                    "UPDATE public.company_roster SET user_id = %s, status = 'active' WHERE id = %s",
                    (user_id, roster_item["id"]),
                )

            conn.commit()

    token = _create_token(user_id, email)
    return {
        "success": True,
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user_id, "email": email},
        "profile": {
            "id": user_id,
            "full_name": full_name,
            "role": assigned_role,
            "company_id": comp_code,
            "company_name": comp["name"],
            "department": department,
            "employee_id_code": emp_code,
        },
    }


@router.get("/auth/security-questions")
def list_security_questions():
    """The questions offered at registration."""
    return {"questions": SECURITY_QUESTIONS}


@router.post("/auth/register")
def register(
    email: str = Body(..., embed=True),
    password: str = Body(..., embed=True),
    full_name: str = Body(..., embed=True),
    company_id: str = Body(..., embed=True),
    security_question: str = Body(..., embed=True),
    security_answer: str = Body(..., embed=True),
):
    """Create a user account and profile in PostgreSQL."""
    email = str(email or "").strip().lower()
    full_name = str(full_name or "").strip()
    company_id = _normalize_company(company_id)

    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="A valid email is required.")
    if not full_name:
        raise HTTPException(status_code=400, detail="Your full name is required.")
    if security_question not in SECURITY_QUESTIONS:
        raise HTTPException(status_code=400, detail="Choose one of the offered questions.")

    try:
        validate_password(password)
        answer_hash = hash_answer(security_answer)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    pool = get_pool()
    user_id = str(uuid.uuid4())
    pw_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")

    try:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                # Check for duplicate email
                cur.execute("SELECT id FROM public.users WHERE email = %s", (email,))
                if cur.fetchone():
                    raise HTTPException(
                        status_code=409,
                        detail="An account with that email already exists. Try signing in.",
                    )

                # Insert user
                cur.execute(
                    "INSERT INTO public.users (id, email, password_hash) VALUES (%s, %s, %s)",
                    (user_id, email, pw_hash),
                )

                # Insert profile
                cur.execute(
                    """
                    INSERT INTO public.profiles (
                        id, full_name, role, company_id, security_question,
                        security_answer_hash, security_set_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s)
                    RETURNING *
                    """,
                    (
                        user_id,
                        full_name,
                        "employee",
                        company_id,
                        security_question,
                        answer_hash,
                        datetime.utcnow(),
                    ),
                )
                profile = cur.fetchone()
                conn.commit()
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("registration failed for %s: %s", email, e)
        raise HTTPException(
            status_code=500, detail="Could not create account. Please try again."
        )

    token = _create_token(user_id, email)
    return {
        "success": True,
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user_id, "email": email},
        "profile": profile,
    }


@router.post("/auth/login")
def login(
    email: str = Body(..., embed=True),
    password: str = Body(..., embed=True),
):
    """Authenticate with email and password, returning JWT and profile."""
    email = str(email or "").strip().lower()
    if not email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    pool = get_pool()
    try:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT u.id, u.email, u.password_hash, u.must_set_password,
                           p.full_name, p.role, p.company_id, p.phone, p.job_title,
                           p.company_name, p.avatar_path, p.department, p.employee_id_code
                    FROM public.users u
                    LEFT JOIN public.profiles p ON p.id = u.id
                    WHERE u.email = %s
                    """,
                    (email,),
                )
                row = cur.fetchone()
    except Exception as e:
        logger.exception("login query failed for %s: %s", email, e)
        raise HTTPException(status_code=503, detail="Database error during login.")

    if not row or not row.get("password_hash"):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    stored_hash = row["password_hash"].encode("utf-8")
    if not bcrypt.checkpw(password.encode("utf-8"), stored_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user_id = str(row["id"])

    # Check if first-time password setup is required
    if row.get("must_set_password"):
        return {
            "must_set_password": True,
            "user_id": user_id,
            "email": email,
            "company_id": row.get("company_id") or "default",
            "role": row.get("role") or "employee",
            "message": "First-time login: please set your permanent password to continue.",
        }

    token = _create_token(user_id, email)

    profile = {
        "id": user_id,
        "full_name": row.get("full_name"),
        "role": row.get("role") or "employee",
        "company_id": row.get("company_id") or "default",
        "phone": row.get("phone"),
        "job_title": row.get("job_title"),
        "company_name": row.get("company_name"),
        "avatar_path": row.get("avatar_path"),
        "department": row.get("department"),
        "employee_id_code": row.get("employee_id_code"),
    }

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user_id, "email": email},
        "profile": profile,
    }


@router.get("/auth/me")
def get_me(user: AuthUser = Depends(get_current_user)):
    """Return the currently authenticated user, profile, or onboarding status."""
    pool = get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, full_name, role, company_id, company_name, department, employee_id_code
                FROM public.profiles
                WHERE id = %s
                LIMIT 1
                """,
                (user.id,),
            )
            profile = cur.fetchone()

    if not profile:
        return {
            "needs_onboarding": True,
            "user": {"id": user.id, "email": user.email, "full_name": user.full_name},
            "profile": None,
            "capabilities": {},
        }

    principal = Principal(user, profile)
    from domain.money import get_company_currency
    enriched_profile = {
        **principal.profile,
        "company_currency": get_company_currency(principal.company_id),
    }
    return {
        "needs_onboarding": False,
        "user": {"id": principal.id, "email": principal.user.email, "full_name": profile.get("full_name")},
        "profile": enriched_profile,
        "capabilities": principal.capabilities(),
    }


@router.post("/auth/forgot-password")
def forgot_password(email: str = Body(..., embed=True)):
    """Return the security question for an account, if it has one."""
    email = str(email or "").strip().lower()
    profile = _profile_for_email(email)

    if profile and profile.get("security_question"):
        return {"question": profile["security_question"], "email": email}

    decoy = SECURITY_QUESTIONS[sum(map(ord, email)) % len(SECURITY_QUESTIONS)]
    return {"question": decoy, "email": email}


@router.post("/auth/reset-password")
def reset_password(
    email: str = Body(..., embed=True),
    answer: str = Body(..., embed=True),
    new_password: str = Body(..., embed=True),
):
    """Set a new password after a correct security answer."""
    email = str(email or "").strip().lower()
    try:
        validate_password(new_password)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    profile = _profile_for_email(email)
    if not profile or not profile.get("security_answer_hash"):
        raise HTTPException(status_code=400, detail=GENERIC_FAILURE)

    user_id = str(profile["id"])
    if _recent_attempts(user_id) >= MAX_ATTEMPTS_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail="Too many attempts. Wait an hour, or ask your administrator to reset your password.",
        )

    ok = verify_answer(answer, profile["security_answer_hash"])
    _record_attempt(user_id, ok)
    if not ok:
        logger.warning("failed password reset for %s", user_id)
        raise HTTPException(status_code=400, detail=GENERIC_FAILURE)

    new_hash = bcrypt.hashpw(new_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    try:
        pool = get_pool()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE public.users SET password_hash = %s WHERE id = %s",
                    (new_hash, user_id),
                )
                conn.commit()
    except Exception:
        logger.exception("password update failed for %s", user_id)
        raise HTTPException(
            status_code=503, detail="Could not update password. Please try again."
        )

    logger.info("password reset completed for %s", user_id)
    return {"success": True}


# ───────────────── helpers ─────────────────


def _profile_for_email(email: str):
    """Profile row for an email, or None."""
    if not email:
        return None
    try:
        pool = get_pool()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT p.id, p.security_question, p.security_answer_hash
                    FROM public.users u
                    JOIN public.profiles p ON p.id = u.id
                    WHERE u.email = %s
                    """,
                    (email,),
                )
                return cur.fetchone()
    except Exception:
        logger.exception("profile lookup failed during recovery")
        return None


def _recent_attempts(user_id: str) -> int:
    since = (datetime.utcnow() - timedelta(hours=1)).isoformat()
    try:
        rows = (
            db()
            .table("password_reset_attempts")
            .select("id")
            .eq("user_id", user_id)
            .eq("succeeded", False)
            .gte("attempted_at", since)
            .limit(50)
            .execute()
            .data
            or []
        )
        return len(rows)
    except Exception:
        logger.exception("could not read reset attempts for %s", user_id)
        return MAX_ATTEMPTS_PER_HOUR


def _record_attempt(user_id: str, succeeded: bool) -> None:
    try:
        db().table("password_reset_attempts").insert(
            {"user_id": user_id, "succeeded": succeeded}
        ).execute()
    except Exception:
        logger.exception("could not record reset attempt for %s", user_id)
