"""Monthly category allowance caps, remaining balance tracking, and audit checks."""
from datetime import datetime
import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

from db import db
from domain.money import get_company_currency

logger = logging.getLogger(__name__)

DEFAULT_MONTHLY_ALLOWANCES: Dict[str, float] = {
    "Utilities": 1000.0,
    "Meals": 5000.0,
    "Ground Transportation": 3000.0,
    "Software": 2500.0,
    "Office Supplies": 2000.0,
    "Lodging": 15000.0,
    "Airfare": 25000.0,
}

_CATEGORY_ALIASES = {
    "wifi": "Utilities",
    "wi-fi": "Utilities",
    "internet": "Utilities",
    "broadband": "Utilities",
    "telecom": "Utilities",
    "phone": "Utilities",
    "mobile": "Utilities",
    "utilities": "Utilities",
    "meal": "Meals",
    "meals": "Meals",
    "food & beverage": "Meals",
    "dining": "Meals",
    "ground transportation": "Ground Transportation",
    "ground transit": "Ground Transportation",
    "mileage": "Ground Transportation",
    "taxi": "Ground Transportation",
    "cab": "Ground Transportation",
    "fuel": "Ground Transportation",
    "travel": "Airfare",
    "airfare": "Airfare",
    "flight": "Airfare",
    "lodging": "Lodging",
    "hotel": "Lodging",
    "accommodation": "Lodging",
    "software": "Software",
    "saas": "Software",
    "office supplies": "Office Supplies",
    "stationery": "Office Supplies",
}


def canonical_allowance_category(raw_category: Optional[str]) -> str:
    text = str(raw_category or "").strip()
    if not text:
        return "Other"
    low = text.lower()
    if low in _CATEGORY_ALIASES:
        return _CATEGORY_ALIASES[low]
    for alias, canon in _CATEGORY_ALIASES.items():
        if alias in low:
            return canon
    return text


def get_company_allowances(company_id: Optional[str]) -> Dict[str, float]:
    """Return monthly allowances configured for a company merged with defaults."""
    allowances = dict(DEFAULT_MONTHLY_ALLOWANCES)
    cid = str(company_id or "").strip()
    if not cid:
        return allowances

    try:
        rows = (
            db().table("companies")
            .select("settings")
            .eq("id", cid)
            .limit(1)
            .execute()
            .data or []
        )
        if rows:
            settings = rows[0].get("settings")
            if isinstance(settings, str):
                settings = json.loads(settings)
            if isinstance(settings, dict):
                configured = settings.get("category_allowances")
                if isinstance(configured, dict):
                    for k, v in configured.items():
                        try:
                            num = float(v)
                            if num >= 0:
                                allowances[canonical_allowance_category(k)] = num
                        except (TypeError, ValueError):
                            pass
    except Exception:
        logger.debug("allowance settings lookup fallback for %s", cid, exc_info=True)
    return allowances


def _expense_month(row: Dict[str, Any]) -> str:
    raw = str(row.get("transaction_date") or row.get("date") or row.get("created_at") or "")
    m = re.match(r"^(\d{4}-\d{2})", raw)
    return m.group(1) if m else ""


def compute_allowance_status(
    company_id: str,
    employee_id: Optional[str] = None,
    month: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Compute monthly spend, limit, and remaining balance per allowance category."""
    target_month = (month or datetime.utcnow().strftime("%Y-%m")).strip()
    allowances = get_company_allowances(company_id)
    if not allowances:
        return []

    spent_by_cat: Dict[str, float] = {cat: 0.0 for cat in allowances}
    try:
        q = (
            db().table("expenses")
            .select("expense_type,category,amount,amount_base,status,transaction_date,date,created_at")
            .eq("company_id", company_id)
        )
        if employee_id:
            q = q.eq("employee_id", str(employee_id))
        rows = q.limit(2000).execute().data or []
        for r in rows:
            if str(r.get("status") or "").strip().lower() == "rejected":
                continue
            if _expense_month(r) != target_month:
                continue
            canon = canonical_allowance_category(r.get("expense_type") or r.get("category"))
            if canon in spent_by_cat:
                val = r.get("amount_base")
                if val is None:
                    val = r.get("amount")
                spent_by_cat[canon] += float(val or 0.0)
    except Exception:
        logger.debug("monthly allowance calculation skipped", exc_info=True)
        return []

    out: List[Dict[str, Any]] = []
    for cat, limit in allowances.items():
        if limit <= 0:
            continue
        spent = round(spent_by_cat.get(cat, 0.0), 2)
        remaining = round(max(0.0, limit - spent), 2)
        over_by = round(max(0.0, spent - limit), 2)
        pct = round(min(100.0, (spent / limit) * 100.0), 1)
        state = "exceeded" if spent > limit else ("near_limit" if pct >= 80.0 else "within_limit")
        out.append({
            "category": cat,
            "month": target_month,
            "monthly_limit": round(limit, 2),
            "spent": spent,
            "remaining": remaining,
            "over_by": over_by,
            "percent_used": pct,
            "status": state,
        })
    return out


def check_allowance_for_expense(
    company_id: str,
    employee_id: str,
    category: Optional[str],
    amount_base: Optional[float],
    tx_date: Optional[str] = None,
    currency: Optional[str] = None,
) -> Tuple[bool, Optional[str]]:
    """Check whether adding `amount_base` exceeds the employee's monthly category allowance."""
    if amount_base is None or float(amount_base) <= 0:
        return True, None

    canon = canonical_allowance_category(category)
    target_month = _expense_month({"transaction_date": tx_date}) or datetime.utcnow().strftime("%Y-%m")

    try:
        allowances = get_company_allowances(company_id)
        limit = allowances.get(canon)
        if not limit or limit <= 0:
            return True, None

        rows = (
            db().table("expenses")
            .select("expense_type,category,amount,amount_base,status,transaction_date,date,created_at")
            .eq("company_id", company_id)
            .eq("employee_id", str(employee_id))
            .limit(2000)
            .execute()
            .data or []
        )
        spent_before = 0.0
        for r in rows:
            if str(r.get("status") or "").strip().lower() == "rejected":
                continue
            if _expense_month(r) != target_month:
                continue
            if canonical_allowance_category(r.get("expense_type") or r.get("category")) == canon:
                val = r.get("amount_base")
                if val is None:
                    val = r.get("amount")
                spent_before += float(val or 0.0)

        curr = (currency or get_company_currency(company_id)).upper()
        if spent_before + float(amount_base) > limit:
            remaining_before = max(0.0, limit - spent_before)
            return False, (
                f"Exceeds monthly {canon} allowance ({curr} {limit:,.2f}); "
                f"remaining balance was {curr} {remaining_before:,.2f}."
            )
    except Exception:
        logger.debug("allowance check skipped", exc_info=True)
        return True, None

    return True, None
