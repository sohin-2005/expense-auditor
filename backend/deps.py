import base64
import os
import uuid
from functools import lru_cache

import httpx
import logging
from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, Header

from config import _auth_cache
from db import db, get_pool

logger = logging.getLogger(__name__)


# ───────────────── AUTH ─────────────────


@dataclass
class AuthUser:
    id: str
    email: str
    full_name: str = ""


@lru_cache(maxsize=1)
def clerk_keys():
    key = os.environ["VITE_CLERK_PUBLISHABLE_KEY"].split("_", 2)[2]
    host = base64.b64decode(key + "==").decode().removesuffix("$")
    issuer = f"https://{host}"
    return issuer, jwt.PyJWKClient(f"{issuer}/.well-known/jwks.json")


def _auto_provision_from_roster(conn, user_id: str, email: str, fallback_name: str = "") -> None:
    """If the verified email is pre-listed in an active/invited company roster,
    attach their profile directly to that company with their assigned role."""
    has_profile = conn.execute(
        "SELECT 1 FROM public.profiles WHERE id = %s",
        (user_id,),
    ).fetchone()
    if has_profile:
        return

    roster_match = conn.execute(
        """
        SELECT r.id, r.company_id, r.employee_id_code, r.full_name, r.role, r.department,
               c.name AS company_name
        FROM public.company_roster r
        JOIN public.companies c ON c.id = r.company_id
        WHERE lower(r.email) = %s AND r.status IN ('active', 'invited')
        ORDER BY r.created_at DESC
        LIMIT 1
        """,
        (email.lower(),),
    ).fetchone()
    if not roster_match:
        return

    full_name = str(roster_match.get("full_name") or fallback_name or email).strip()
    role = str(roster_match.get("role") or "employee").strip().lower()
    conn.execute(
        """
        INSERT INTO public.profiles (
            id, full_name, role, company_id, company_name, department, employee_id_code
        ) VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (id) DO NOTHING
        """,
        (
            user_id,
            full_name,
            role,
            roster_match["company_id"],
            roster_match.get("company_name"),
            roster_match.get("department") or "General",
            roster_match.get("employee_id_code"),
        ),
    )
    conn.execute(
        "UPDATE public.company_roster SET user_id = %s, status = 'active' WHERE id = %s",
        (user_id, roster_match["id"]),
    )


def get_current_user(authorization: str = Header(None)) -> AuthUser:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing token")
    token = authorization.removeprefix("Bearer ")
    issuer, keys = clerk_keys()
    try:
        claims = jwt.decode(token, keys.get_signing_key_from_jwt(token).key,
                            algorithms=["RS256"], issuer=issuer,
                            options={"require": ["exp", "iat", "sub", "sid", "azp"]})
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid Clerk session")
    origins = {f"http://{host}:{port}" for host in ("localhost", "127.0.0.1")
               for port in (5173, 5174, 5175)}
    origins.update(origin.strip() for origin in os.getenv("FRONTEND_ORIGINS", "").split(",") if origin.strip())
    if claims["azp"] not in origins or claims.get("sts") == "pending":
        raise HTTPException(401, "Invalid Clerk session")
    subject = claims["sub"]
    user_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{issuer}/{subject}"))
    with get_pool().connection() as conn:
        row = conn.execute("SELECT id, email FROM public.users WHERE id = %s", (user_id,)).fetchone()
        if row:
            _auto_provision_from_roster(conn, str(row["id"]), row["email"])
            conn.commit()
            return AuthUser(str(row["id"]), row["email"])

        response = httpx.get(f"https://api.clerk.com/v1/users/{subject}",
                             headers={"Authorization": "Bearer " + os.environ["CLERK_SECRET_KEY"]}, timeout=10)
        if response.status_code != 200:
            raise HTTPException(503, "Could not load Clerk user")
        account = response.json()
        email = next((item["email_address"] for item in account["email_addresses"]
                      if item["id"] == account["primary_email_address_id"]
                      and item.get("verification", {}).get("status") == "verified"), None)
        if not email:
            raise HTTPException(403, "Verify your primary email in Clerk first")
        email_clean = email.strip().lower()
        name = " ".join(filter(None, [account.get("first_name"), account.get("last_name")])) or email_clean

        by_email = conn.execute("SELECT id, email FROM public.users WHERE lower(email) = %s", (email_clean,)).fetchone()
        if by_email:
            effective_id = str(by_email["id"])
            effective_email = by_email["email"]
        else:
            effective_id = user_id
            effective_email = email_clean
            conn.execute(
                "INSERT INTO public.users (id, email, password_hash) VALUES (%s, %s, '!') ON CONFLICT (id) DO NOTHING",
                (effective_id, effective_email),
            )

        _auto_provision_from_roster(conn, effective_id, effective_email, fallback_name=name)
        conn.commit()
        return AuthUser(effective_id, effective_email, full_name=name)


# ───────────────── AUTHORIZATION ─────────────────

# Four roles, two axes of authority.
#
#   employee — their own expenses, claims and trips.
#   manager  — approves other people's money.
#   finance  — approves, plus owns the policy, the exchange rates and
#              company-wide reporting.
#   admin    — owns people and configuration: who exists, what role they
#              hold, and what state the deployment is in. Deliberately NOT a
#              superset of finance: separating "who can approve spend" from
#              "who can grant the power to approve spend" is the whole point
#              of having both, and an admin who could also approve could
#              quietly grant themselves the ability and use it.
EMPLOYEE_ROLE = "employee"
MANAGER_ROLE = "manager"
FINANCE_ROLE = "finance"
CFO_ROLE = "cfo"
ADMIN_ROLE = "admin"

ALL_ROLES = (EMPLOYEE_ROLE, MANAGER_ROLE, FINANCE_ROLE, CFO_ROLE, ADMIN_ROLE)

# Can act on other people's money.
PRIVILEGED_ROLES = frozenset({MANAGER_ROLE, FINANCE_ROLE, CFO_ROLE})

# Can manage users, roles and deployment configuration.
ADMIN_ROLES = frozenset({ADMIN_ROLE})

# Can change the policy and the exchange rates everything is measured against.
POLICY_ROLES = frozenset({FINANCE_ROLE, ADMIN_ROLE})

# Files their own expenses. Managers and Finance file personal expenses too,
# routed up to a higher-level executive (CFO) rather than self-approved.
# Admin and CFO do not submit expenses here (separation of duties).
SUBMITTER_ROLES = frozenset({EMPLOYEE_ROLE, MANAGER_ROLE, FINANCE_ROLE})


class Principal:
    """The authenticated caller together with the role the SERVER says they have.

    Every privileged endpoint routes through this. The role is read from the
    profiles table on each request rather than taken from the token or from
    anything the client sends, because the client is exactly what this guards
    against: before this existed, role was enforced only by `isFinance` in
    App.jsx, so any signed-in employee could approve their own claim or
    overwrite the company policy with a plain HTTP call.
    """

    def __init__(self, user, profile: dict):
        self.user = user
        self.id = str(user.id)
        self.profile = profile
        self.role = str(profile.get("role") or "employee").strip().lower()
        self.company_id = str(profile.get("company_id") or "default")

    @property
    def is_privileged(self) -> bool:
        """Can act on other people's money."""
        return self.role in PRIVILEGED_ROLES

    @property
    def is_admin(self) -> bool:
        """Can manage users, roles and deployment configuration."""
        return self.role in ADMIN_ROLES

    @property
    def is_finance(self) -> bool:
        """Finance controller: owns company-wide desk, FX/policy, and bank payouts."""
        return self.role == FINANCE_ROLE

    @property
    def is_manager(self) -> bool:
        """Direct manager: reviews and validates team claims for legitimacy."""
        return self.role == MANAGER_ROLE

    @property
    def is_cfo(self) -> bool:
        """Executive / CFO approver: reviews manager, finance, and executive claims."""
        return self.role == CFO_ROLE

    @property
    def submits_expenses(self) -> bool:
        """Files their own receipts, claims, mileage and trips.

        Enabled for employee, manager, and finance (with higher-level CFO
        approval for manager and finance claims). Disabled for admin and cfo
        to keep role separation intact.
        """
        return self.role in SUBMITTER_ROLES

    @property
    def can_edit_policy(self) -> bool:
        return self.role in POLICY_ROLES

    def capabilities(self) -> dict:
        """What this caller may do, as the server sees it.

        Sent to the client so the UI can render the right navigation from one
        authoritative answer instead of re-deriving it from a role string.
        It is a rendering hint only -- every endpoint still checks for itself.
        """
        return {
            "role": self.role,
            "submit_expenses": self.submits_expenses,
            "approve_claims": self.is_privileged,
            "view_manager_desk": self.is_manager,
            "view_cfo_desk": self.is_cfo,
            "view_company_analytics": self.is_privileged,
            "view_finance_desk": self.is_finance,
            "manage_payouts": self.is_finance,
            "edit_policy": self.can_edit_policy,
            "manage_rates": self.can_edit_policy,
            "manage_users": self.is_admin,
            "view_system_config": self.is_admin,
        }


def invalidate_profile(user_id: str) -> None:
    """Drop a cached profile so a role change takes effect at once.

    Without this the TTL would be the mechanism rather than the floor, and an
    administrator would watch a role change appear to do nothing for half a
    minute.
    """
    _auth_cache.invalidate(f"profile:{user_id}")


def load_profile(user_id: str) -> dict:
    """Read the caller's profile row.

    Fails closed. Elsewhere in this file a Supabase read that raises is
    swallowed and a default returned, which is right for display data and
    wrong here: a database blip must not quietly hand someone the
    employee-default path mid-approval, nor the reverse. A caller with no
    profile row is refused rather than defaulted.
    """
    # The other ~950ms of per-request overhead. Same reasoning as the token
    # cache above, and invalidated explicitly whenever a role changes.
    cache_key = f"profile:{user_id}"
    cached = _auth_cache.get(cache_key)
    if cached is not None:
        return cached

    try:
        res = (
            db().table("profiles")
            .select("id,role,company_id,full_name")
            .eq("id", str(user_id))
            .limit(1)
            .execute()
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("profile lookup failed for user %s", user_id)
        raise HTTPException(
            status_code=503,
            detail="Could not verify your account permissions. Please try again shortly.",
        )

    rows = res.data or []
    if not rows:
        raise HTTPException(
            status_code=403,
            detail="No profile is associated with this account. Contact your finance team.",
        )
    _auth_cache.set(cache_key, rows[0])
    return rows[0]


def get_principal(user=Depends(get_current_user)) -> Principal:
    """Authenticated caller plus server-side role. Use instead of
    get_current_user wherever behaviour depends on who is asking.

    Sync for the same reason as get_current_user: load_profile() is a
    blocking database read on the request path.
    """
    return Principal(user, load_profile(user.id))


def require_finance(principal: Principal = Depends(get_principal)) -> Principal:
    """Gate for approvals, overrides and company-wide reads."""
    if not principal.is_privileged:
        raise HTTPException(
            status_code=403,
            detail="This action requires a manager, finance, or CFO role.",
        )
    return principal


def require_cfo(principal: Principal = Depends(get_principal)) -> Principal:
    """Gate for executive / CFO approval actions."""
    if not principal.is_cfo:
        raise HTTPException(
            status_code=403,
            detail="Only the CFO / Executive approver can decide this claim.",
        )
    return principal


def require_payout_manager(principal: Principal = Depends(get_principal)) -> Principal:
    """Gate for Finance-only bank settlement batches, release, and GST ITC registers."""
    if not principal.is_finance:
        raise HTTPException(
            status_code=403,
            detail="Only the finance team can manage payout batches and bank disbursements.",
        )
    return principal


def require_policy_editor(principal: Principal = Depends(get_principal)) -> Principal:
    """Gate for the policy and the exchange rates.

    Narrower than require_finance: a manager approves against the rules, but
    does not get to rewrite them. The policy IS the enforcement engine, so
    editing it is the single most consequential write in the service.
    """
    if not principal.can_edit_policy:
        raise HTTPException(
            status_code=403,
            detail="Only the finance team can change the policy or exchange rates.",
        )
    return principal


def require_admin(principal: Principal = Depends(get_principal)) -> Principal:
    """Gate for user and configuration management.

    Separate from require_finance on purpose. If one role could both grant
    approval rights and approve, it could grant itself the rest.
    """
    if not principal.is_admin:
        raise HTTPException(
            status_code=403,
            detail="This action requires an administrator.",
        )
    return principal


def _fetch_claim(claim_id: str):
    try:
        res = (
            db().table("claims")
            .select("id,employee_id,company_id,status")
            .eq("id", claim_id)
            .limit(1)
            .execute()
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("claim lookup failed for %s", claim_id)
        raise HTTPException(
            status_code=503,
            detail="Could not load that claim. Please try again shortly.",
        )
    rows = res.data or []
    return rows[0] if rows else None


def load_claim_in_company(claim_id: str, company_id: str) -> dict:
    """A claim the caller's company owns, for approver-side actions.

    404 rather than 403 on a mismatch: telling an outsider that a claim id
    exists but belongs to someone else is itself a small leak.
    """
    claim = _fetch_claim(claim_id)
    if not claim or str(claim.get("company_id") or "default") != str(company_id):
        raise HTTPException(status_code=404, detail="Claim not found")
    return claim


def load_own_claim(claim_id: str, principal: Principal) -> dict:
    """A claim the caller personally owns, for employee-side actions."""
    claim = _fetch_claim(claim_id)
    if not claim or str(claim.get("employee_id") or "") != principal.id:
        raise HTTPException(status_code=404, detail="Claim not found")
    return claim

def require_submitter(principal: Principal = Depends(get_principal)) -> Principal:
    """Gate for filing your own expenses, claims, mileage and trips.

    Oversight roles are refused here, not merely un-linked in the navigation.
    Hiding a button is a rendering choice; this is the rule. Without it,
    "finance cannot submit expenses" would hold only for as long as nobody
    typed the URL.
    """
    if not principal.submits_expenses:
        raise HTTPException(
            status_code=403,
            detail=f"The {principal.role} role does not file its own expenses. "
                   "Use an employee account to submit a claim.",
        )
    return principal
