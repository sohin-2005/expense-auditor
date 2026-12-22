"""Per-person administration: what someone has done, and removing them.

Split from admin.py rather than appended to it. That file already covers the
roster, roles, system status and exchange rates; this is the drill-down, and
keeping the two apart is what stops admin.py becoming the next main.py.
"""
import logging
import uuid
from typing import Optional
import bcrypt

from fastapi import APIRouter, Body, Depends, File, HTTPException, Response, UploadFile

import config
from db import db, fetch_all_rows, get_pool
from deps import invalidate_profile, Principal, load_profile, require_admin
from domain.roster import generate_roster_template_xlsx, parse_roster_file

logger = logging.getLogger(__name__)

router = APIRouter()

APPROVER_ROLES = ("manager", "finance", "cfo")


def _same_company_profile(user_id: str, principal: Principal) -> dict:
    """A profile in the caller's company, or 404.

    404 rather than 403 on a cross-company id, for the same reason claims use
    it: confirming that an id exists elsewhere is itself a small leak.
    """
    try:
        target = load_profile(user_id)
    except HTTPException as e:
        # load_profile's 403 is phrased for the caller ("your account"); here
        # the subject is somebody else, so a missing target is not found.
        if e.status_code == 403:
            raise HTTPException(status_code=404, detail="User not found")
        raise
    if str(target.get("company_id") or "default") != principal.company_id:
        raise HTTPException(status_code=404, detail="User not found")
    return target


def _email_of(user_id: str):
    """Look up one email from users table."""
    try:
        pool = get_pool()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT email FROM public.users WHERE id = %s", (str(user_id),))
                row = cur.fetchone()
                return row["email"] if row else None
    except Exception:
        logger.warning("could not read email for %s", user_id, exc_info=True)
    return None


@router.get("/admin/users/{user_id}")
def user_detail(user_id: str, principal: Principal = Depends(require_admin)):
    """Everything this organisation knows about one person.

    An administrator arrives with "what has this person actually been doing",
    not "how much did they spend" -- so this leads with activity: claims
    filed, what was approved, what keeps tripping policy, when they were last
    seen.

    It deliberately does not return receipt images or the policy text behind a
    verdict. Reading somebody's evidence is the approver's job, and an admin
    is explicitly not an approver.
    """
    _same_company_profile(user_id, principal)

    try:
        full = (db().table("profiles").select("*")
                .eq("id", user_id).limit(1).execute().data or [{}])[0]
    except Exception:
        logger.exception("profile read failed for %s", user_id)
        raise HTTPException(status_code=503, detail="Could not load that person.")

    def _expenses():
        return (db().table("expenses")
                .select("id,status,amount,amount_base,currency,expense_type,"
                        "vendor_name,transaction_date,created_at,claim_id,"
                        "receipt_missing,citation_verified")
                .eq("employee_id", user_id))

    def _claims():
        return (db().table("claims")
                .select("id,report_name,status,total_amount,created_at,"
                        "submitted_at,reimbursement_status")
                .eq("employee_id", user_id))

    try:
        expenses = fetch_all_rows(_expenses)
        claims = fetch_all_rows(_claims)
    except Exception:
        logger.exception("activity lookup failed for %s", user_id)
        raise HTTPException(
            status_code=503, detail="Could not load that person's activity.")

    def _tally(rows, key="status"):
        out = {}
        for r in rows:
            label = str(r.get(key) or "Unknown")
            out[label] = out.get(label, 0) + 1
        return out

    def _when(row):
        return str(row.get("submitted_at") or row.get("created_at") or "")

    approved = [c for c in claims if c.get("status") == "Approved"]
    last_active = max(
        [_when(c) for c in claims]
        + [str(e.get("created_at") or "") for e in expenses]
        + [""])

    base_currency = config.BASE_CURRENCY
    try:
        comp_rows = (
            db().table("companies")
            .select("currency")
            .eq("id", principal.company_id)
            .limit(1)
            .execute().data or []
        )
        if comp_rows and comp_rows[0].get("currency"):
            base_currency = str(comp_rows[0]["currency"]).upper()
    except Exception:
        pass

    manager_id = str(full["manager_id"]) if full.get("manager_id") else None
    manager_name = None
    if manager_id:
        try:
            mgr_rows = (db().table("profiles").select("full_name")
                        .eq("id", manager_id).limit(1).execute().data or [])
            if mgr_rows:
                manager_name = mgr_rows[0].get("full_name")
        except Exception:
            pass

    return {
        "user": {
            "id": user_id,
            "full_name": full.get("full_name"),
            "email": _email_of(user_id),
            "role": str(full.get("role") or "employee").strip().lower(),
            "company_id": full.get("company_id"),
            "company_name": full.get("company_name"),
            "department": full.get("department"),
            "employee_id_code": full.get("employee_id_code"),
            "phone": full.get("phone"),
            "job_title": full.get("job_title"),
            "manager_id": manager_id,
            "manager_name": manager_name,
            "updated_at": full.get("updated_at"),
            "is_self": str(user_id) == principal.id,
        },
        "activity": {
            "last_active": last_active or None,
            "expenses": len(expenses),
            "claims": len(claims),
            "approved_claims": len(approved),
            "approved_value": round(
                sum(float(c.get("total_amount") or 0) for c in approved), 2),
            "spend": round(sum(float(e.get("amount_base") or 0) for e in expenses), 2),
            "unconverted_expenses": sum(1 for e in expenses if e.get("amount_base") is None),
            "unfiled_expenses": sum(1 for e in expenses if not e.get("claim_id")),
            "missing_receipts": sum(1 for e in expenses if e.get("receipt_missing")),
            "claims_by_status": _tally(claims),
            "expenses_by_status": _tally(expenses),
            "reimbursement": _tally(claims, "reimbursement_status"),
        },
        "recent_claims": sorted(claims, key=_when, reverse=True)[:25],
        "recent_expenses": sorted(
            expenses, key=lambda e: str(e.get("created_at") or ""), reverse=True)[:25],
        "base_currency": base_currency,
    }


@router.post("/admin/users/{user_id}/manager")
def set_user_manager(
    user_id: str,
    manager_id: Optional[str] = Body(None, embed=True),
    principal: Principal = Depends(require_admin),
):
    """Assign or clear an employee's reporting manager within the same company."""
    _same_company_profile(user_id, principal)
    clean_mgr = str(manager_id or "").strip() or None
    if clean_mgr:
        if clean_mgr == str(user_id):
            raise HTTPException(status_code=400, detail="An employee cannot be their own reporting manager.")
        mgr_profile = _same_company_profile(clean_mgr, principal)
        mgr_role = str(mgr_profile.get("role") or "employee").strip().lower()
        if mgr_role not in APPROVER_ROLES:
            raise HTTPException(status_code=400, detail="Reporting approver must hold a Manager, Finance, or CFO role.")

    try:
        res = (db().table("profiles").update({"manager_id": clean_mgr})
               .eq("id", str(user_id)).execute())
    except Exception:
        logger.exception("manager update failed for %s", user_id)
        raise HTTPException(status_code=503, detail="Could not assign reporting manager.")

    invalidate_profile(str(user_id))
    return {"success": True, "user_id": user_id, "manager_id": clean_mgr, "profile": res.data[0] if res.data else None}


@router.delete("/admin/users/{user_id}")
def remove_user(
    user_id: str,
    transfer_to: str = Body("", embed=True),
    principal: Principal = Depends(require_admin),
):
    """Remove someone from the organisation.

    Their expenses and claims are NOT deleted. Financial records outlive the
    employment that produced them: an approved claim is evidence of a payment,
    and destroying it because somebody left is how an audit trail develops
    holes exactly where an auditor will look. The rows are either reassigned
    to another person (`transfer_to`) or left in place with the profile
    removed.

    Either way the account loses access immediately, because load_profile()
    refuses a caller with no profile row.
    """
    if user_id == principal.id:
        raise HTTPException(
            status_code=400,
            detail="You cannot remove your own account. Ask another administrator.")

    target = _same_company_profile(user_id, principal)
    target_role = str(target.get("role") or "employee").strip().lower()

    # Losing the last approver silently is how a company finds out weeks later
    # that nothing has been approved since.
    if target_role in APPROVER_ROLES:
        try:
            others = (db().table("profiles").select("id")
                      .eq("company_id", principal.company_id)
                      .in_("role", list(APPROVER_ROLES)).execute().data or [])
        except Exception:
            logger.exception("approver count failed")
            others = []
        if not [o for o in others if str(o["id"]) != user_id]:
            raise HTTPException(
                status_code=400,
                detail="This is the only person who can approve claims. "
                       "Give the role to someone else first.")

    moved = 0
    if transfer_to:
        _same_company_profile(transfer_to, principal)
        if transfer_to == user_id:
            raise HTTPException(
                status_code=400, detail="Cannot transfer records to the same person.")
        for table in ("expenses", "claims", "travel_plans"):
            try:
                res = (db().table(table).update({"employee_id": transfer_to})
                       .eq("employee_id", user_id).execute())
                moved += len(res.data or [])
            except Exception:
                logger.exception("could not transfer %s from %s", table, user_id)

    try:
        db().table("profiles").delete().eq("id", user_id).execute()
        db().table("users").delete().eq("id", user_id).execute()
    except Exception:
        logger.exception("user delete failed for %s", user_id)
        raise HTTPException(status_code=503, detail="Could not remove that person.")

    invalidate_profile(user_id)
    logger.info("user removed %s by=%s transferred=%d", user_id, principal.id, moved)

    detail = "Access revoked, profile and user account removed."
    detail += (f" {moved} record(s) reassigned." if moved
               else " Their expenses and claims were kept.")

    return {
        "success": True,
        "records_transferred": moved,
        "auth_account_removed": True,
        "detail": detail,
    }


# ───────────────── EMPLOYEE ROSTER & BULK IMPORT ─────────────────


@router.get("/admin/roster/template")
def download_roster_template(principal: Principal = Depends(require_admin)):
    """Download the branded sample .xlsx spreadsheet template for bulk employee onboarding."""
    xlsx_bytes = generate_roster_template_xlsx()
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename=audixa_employee_roster_template.xlsx"
        },
    )


@router.get("/admin/roster")
def list_roster(principal: Principal = Depends(require_admin)):
    """List all employee roster records for the caller's company."""
    pool = get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT r.id, r.employee_id_code, r.email, r.full_name, r.role,
                       r.department, r.status, r.user_id, r.created_at,
                       CASE WHEN u.id IS NOT NULL THEN true ELSE false END as is_registered,
                       u.must_set_password
                FROM public.company_roster r
                LEFT JOIN public.users u ON u.id = r.user_id OR lower(u.email) = lower(r.email)
                WHERE r.company_id = %s
                ORDER BY r.created_at DESC
                """,
                (principal.company_id,),
            )
            rows = cur.fetchall()

    by_role = {}
    registered_count = 0
    for r in rows:
        role = str(r["role"]).lower()
        by_role[role] = by_role.get(role, 0) + 1
        if r.get("is_registered"):
            registered_count += 1

    return {
        "roster": rows,
        "total": len(rows),
        "registered": registered_count,
        "by_role": by_role,
        "company_id": principal.company_id,
    }


@router.post("/admin/roster/upload")
async def upload_roster(
    file: UploadFile = File(...),
    principal: Principal = Depends(require_admin),
):
    """Upload and parse an .xlsx or .csv employee spreadsheet to bulk import into company roster."""
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        parsed_records = parse_roster_file(file_bytes, file.filename or "roster.xlsx")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.exception("Failed to parse roster file: %s", e)
        raise HTTPException(status_code=400, detail=f"Could not parse spreadsheet: {str(e)}")

    pool = get_pool()
    imported = 0
    updated = 0
    pre_provisioned = 0

    with pool.connection() as conn:
        with conn.cursor() as cur:
            for rec in parsed_records:
                email = str(rec["email"]).lower().strip()
                name = str(rec["full_name"]).strip()
                emp_code = rec.get("employee_id_code")
                role = rec.get("role") or "employee"
                dept = rec.get("department") or "General"
                temp_pwd = rec.get("temp_password")

                # Upsert into company_roster
                cur.execute(
                    """
                    INSERT INTO public.company_roster (
                        company_id, employee_id_code, email, full_name, role, department, status, temp_password
                    ) VALUES (%s, %s, %s, %s, %s, %s, 'active', %s)
                    ON CONFLICT (company_id, email) DO UPDATE
                    SET employee_id_code = COALESCE(EXCLUDED.employee_id_code, public.company_roster.employee_id_code),
                        full_name = EXCLUDED.full_name,
                        role = EXCLUDED.role,
                        department = EXCLUDED.department,
                        temp_password = COALESCE(EXCLUDED.temp_password, public.company_roster.temp_password)
                    RETURNING (xmax = 0) AS is_new
                    """,
                    (principal.company_id, emp_code, email, name, role, dept, temp_pwd),
                )
                res = cur.fetchone()
                if res and res.get("is_new"):
                    imported += 1
                else:
                    updated += 1

                # If temporary password provided and user account doesn't exist yet, pre-create user with must_set_password = True
                if temp_pwd:
                    cur.execute("SELECT id FROM public.users WHERE email = %s", (email,))
                    existing = cur.fetchone()
                    if not existing:
                        uid = str(uuid.uuid4())
                        pw_hash = bcrypt.hashpw(temp_pwd.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
                        cur.execute(
                            "INSERT INTO public.users (id, email, password_hash, must_set_password) VALUES (%s, %s, %s, true)",
                            (uid, email, pw_hash),
                        )
                        cur.execute(
                            """
                            INSERT INTO public.profiles (
                                id, full_name, role, company_id, department, employee_id_code
                            ) VALUES (%s, %s, %s, %s, %s, %s)
                            ON CONFLICT (id) DO NOTHING
                            """,
                            (uid, name, role, principal.company_id, dept, emp_code),
                        )
                        cur.execute(
                            "UPDATE public.company_roster SET user_id = %s, status = 'active' WHERE company_id = %s AND email = %s",
                            (uid, principal.company_id, email),
                        )
                        pre_provisioned += 1

            conn.commit()

    return {
        "success": True,
        "total_parsed": len(parsed_records),
        "imported": imported,
        "updated": updated,
        "pre_provisioned_accounts": pre_provisioned,
        "message": f"Processed {len(parsed_records)} employees ({imported} added, {updated} updated). All will be automatically approved upon registration.",
    }


@router.post("/admin/roster/invite")
def invite_employee(
    email: str = Body(..., embed=True),
    full_name: str = Body(..., embed=True),
    role: str = Body("employee", embed=True),
    department: str = Body("General", embed=True),
    employee_id_code: str = Body(None, embed=True),
    principal: Principal = Depends(require_admin),
):
    """Directly add a single employee or role to the company roster."""
    clean_email = str(email or "").strip().lower()
    clean_name = str(full_name or "").strip()
    clean_role = str(role or "employee").strip().lower()
    if clean_role not in ("employee", "manager", "finance", "cfo", "admin"):
        clean_role = "employee"

    if not clean_email or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="A valid email is required.")
    if not clean_name:
        raise HTTPException(status_code=400, detail="Full name is required.")

    pool = get_pool()
    provisioned_now = False
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.company_roster (
                    company_id, employee_id_code, email, full_name, role, department, status
                ) VALUES (%s, %s, %s, %s, %s, %s, 'active')
                ON CONFLICT (company_id, email) DO UPDATE
                SET full_name = EXCLUDED.full_name,
                    role = EXCLUDED.role,
                    department = EXCLUDED.department,
                    status = 'active',
                    employee_id_code = COALESCE(EXCLUDED.employee_id_code, public.company_roster.employee_id_code)
                RETURNING id
                """,
                (principal.company_id, employee_id_code, clean_email, clean_name, clean_role, department),
            )
            row = cur.fetchone()

            # If this user already signed in with Clerk without a company profile yet, link them right away
            cur.execute("SELECT id FROM public.users WHERE lower(email) = %s", (clean_email,))
            existing_user = cur.fetchone()
            if existing_user:
                uid = str(existing_user["id"])
                cur.execute("SELECT company_id FROM public.profiles WHERE id = %s", (uid,))
                existing_profile = cur.fetchone()
                if not existing_profile:
                    cur.execute("SELECT name FROM public.companies WHERE id = %s", (principal.company_id,))
                    comp_row = cur.fetchone()
                    comp_name = comp_row["name"] if comp_row else principal.company_id
                    cur.execute(
                        """
                        INSERT INTO public.profiles (
                            id, full_name, role, company_id, company_name, department, employee_id_code
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (uid, clean_name, clean_role, principal.company_id, comp_name, department, employee_id_code),
                    )
                    cur.execute(
                        "UPDATE public.company_roster SET user_id = %s WHERE id = %s",
                        (uid, row["id"]),
                    )
                    invalidate_profile(uid)
                    provisioned_now = True

            conn.commit()

    return {
        "success": True,
        "id": row["id"] if row else None,
        "email": clean_email,
        "role": clean_role,
        "provisioned_now": provisioned_now,
        "message": (
            f"{clean_name} ({clean_email}) added and linked to your company as {clean_role}."
            if provisioned_now
            else f"{clean_name} ({clean_email}) added to roster as {clean_role}. They are pre-approved when they sign up."
        ),
    }


@router.delete("/admin/roster/{roster_id}")
def delete_roster_entry(roster_id: str, principal: Principal = Depends(require_admin)):
    """Remove an invited/pending employee entry from the company roster."""
    pool = get_pool()
    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM public.company_roster WHERE id = %s AND company_id = %s RETURNING email",
                (roster_id, principal.company_id),
            )
            deleted = cur.fetchone()
            conn.commit()

    if not deleted:
        raise HTTPException(status_code=404, detail="Roster entry not found.")
    return {"success": True, "email": deleted["email"]}
