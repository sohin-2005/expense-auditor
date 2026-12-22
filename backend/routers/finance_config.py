"""Company Policy, Mileage Rates & Governance Configuration Endpoints.

Enables Finance & Admin teams to configure:
1. Mileage reimbursement rates (per km, per mi, currency, effective date, standard presets)
2. Policy thresholds (auto-approval limit, receipt mandatory limit, submission window, meal cap)
3. Audit controls (flagged categories requiring mandatory audit)
4. Fiscal & Company details (legal name, GSTIN/tax identifier, domain, currency)
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime
from typing import Any, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from psycopg import sql

import config
from db import get_pool
from domain.allowances import DEFAULT_MONTHLY_ALLOWANCES
from domain.money import get_company_currency, invalidate_company_currency
from deps import (
    Principal,
    get_principal,
    require_finance,
    require_policy_editor,
)

logger = logging.getLogger(__name__)

router = APIRouter()

VALID_UNITS = ("km", "mi")

STANDARD_PRESETS = {
    "india": {
        "label": "India Standard",
        "currency": "INR",
        "rates": [
            {"unit": "km", "rate": 12.0},
            {"unit": "mi", "rate": 19.3},
        ],
        "defaults": {
            "auto_approval_limit": 2000.0,
            "receipt_mandatory_limit": 500.0,
            "submission_window_days": 30,
            "daily_meal_cap": 1500.0,
        },
    },
    "us": {
        "label": "US IRS Standard (2024/2025)",
        "currency": "USD",
        "rates": [
            {"unit": "mi", "rate": 0.67},
            {"unit": "km", "rate": 0.42},
        ],
        "defaults": {
            "auto_approval_limit": 50.0,
            "receipt_mandatory_limit": 25.0,
            "submission_window_days": 30,
            "daily_meal_cap": 75.0,
        },
    },
    "uk": {
        "label": "UK HMRC Standard",
        "currency": "GBP",
        "rates": [
            {"unit": "mi", "rate": 0.45},
            {"unit": "km", "rate": 0.28},
        ],
        "defaults": {
            "auto_approval_limit": 40.0,
            "receipt_mandatory_limit": 20.0,
            "submission_window_days": 30,
            "daily_meal_cap": 60.0,
        },
    },
    "eu": {
        "label": "EU Standard",
        "currency": "EUR",
        "rates": [
            {"unit": "km", "rate": 0.35},
            {"unit": "mi", "rate": 0.56},
        ],
        "defaults": {
            "auto_approval_limit": 45.0,
            "receipt_mandatory_limit": 25.0,
            "submission_window_days": 30,
            "daily_meal_cap": 65.0,
        },
    },
}

DEFAULT_CATEGORIES = [
    "Travel",
    "Lodging",
    "Meals",
    "Software",
    "Equipment",
    "Office Supplies",
    "Client Entertainment",
    "Mileage",
]

DEFAULT_FLAGGED_CATEGORIES = [
    "Alcohol",
    "Personal Entertainment",
    "Gambling",
    "Traffic Fines",
    "Cash Advance",
]


@router.get("/finance/company-settings")
def get_company_settings(principal: Principal = Depends(require_policy_editor)):
    """Retrieve the company's fiscal details, policy thresholds, and active mileage rates."""
    company_id = principal.company_id
    pool = get_pool()

    with pool.connection() as conn:
        with conn.cursor() as cur:
            # 1. Fetch company row
            cur.execute(
                """
                SELECT id, name, domain, gstin, currency, settings, created_at, updated_at
                FROM public.companies
                WHERE id = %s
                """,
                (company_id,),
            )
            company_row = cur.fetchone()

            # 2. Fetch all mileage rates for this company
            cur.execute(
                """
                SELECT unit, rate, currency, effective_from
                FROM public.mileage_rates
                WHERE company_id = %s
                ORDER BY unit ASC, effective_from DESC
                """,
                (company_id,),
            )
            rates_rows = cur.fetchall()

    rates_list = []
    for r in rates_rows:
        rates_list.append({
            "unit": r["unit"],
            "rate": float(r["rate"]),
            "currency": r["currency"],
            "effective_from": str(r["effective_from"]),
        })

    # Default settings dictionary
    settings = {
        "auto_approval_limit": 2000.0,
        "receipt_mandatory_limit": 500.0,
        "submission_window_days": 30,
        "daily_meal_cap": 1500.0,
        "category_allowances": dict(DEFAULT_MONTHLY_ALLOWANCES),
        "flagged_categories": list(DEFAULT_FLAGGED_CATEGORIES),
        "categories": list(DEFAULT_CATEGORIES),
        "require_project_code": False,
        "finance_contact_email": "",
    }

    if company_row:
        c_settings = company_row.get("settings")
        if isinstance(c_settings, str):
            try:
                c_settings = json.loads(c_settings)
            except Exception:
                c_settings = {}
        if isinstance(c_settings, dict):
            settings.update(c_settings)

        name = company_row.get("name") or company_id.capitalize()
        domain = company_row.get("domain") or ""
        gstin = company_row.get("gstin") or ""
        currency = company_row.get("currency") or config.BASE_CURRENCY
    else:
        name = company_id.capitalize()
        domain = ""
        gstin = ""
        currency = config.BASE_CURRENCY

    return {
        "company_id": company_id,
        "name": name,
        "domain": domain,
        "gstin": gstin,
        "currency": currency,
        "base_currency": currency,
        "settings": settings,
        "mileage_rates": rates_list,
        "can_edit": principal.can_edit_policy,
        "presets_available": list(STANDARD_PRESETS.keys()),
    }


@router.post("/finance/company-settings")
def update_company_settings(
    payload: dict = Body(...),
    principal: Principal = Depends(require_policy_editor),
):
    """Update company governance settings, policy thresholds, and fiscal profile.

    Gated by require_policy_editor (Finance and Admin only).
    """
    company_id = principal.company_id
    pool = get_pool()

    name = str(payload.get("name") or "").strip() or None
    domain = str(payload.get("domain") or "").strip().lower() or None
    gstin = str(payload.get("gstin") or "").strip().upper() or None
    currency = str(payload.get("currency") or "").strip().upper() or None

    # Threshold validations
    settings_update: dict[str, Any] = {}
    if "auto_approval_limit" in payload:
        try:
            val = float(payload["auto_approval_limit"])
            if val < 0:
                raise ValueError()
            settings_update["auto_approval_limit"] = val
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Auto-approval limit must be a non-negative number.")

    if "receipt_mandatory_limit" in payload:
        try:
            val = float(payload["receipt_mandatory_limit"])
            if val < 0:
                raise ValueError()
            settings_update["receipt_mandatory_limit"] = val
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Receipt mandatory threshold must be a non-negative number.")

    if "submission_window_days" in payload:
        try:
            val = int(payload["submission_window_days"])
            if val < 1:
                raise ValueError()
            settings_update["submission_window_days"] = val
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Submission window must be at least 1 day.")

    if "daily_meal_cap" in payload:
        try:
            val = float(payload["daily_meal_cap"])
            if val < 0:
                raise ValueError()
            settings_update["daily_meal_cap"] = val
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Daily meal cap must be a non-negative number.")

    if "flagged_categories" in payload:
        cats = payload["flagged_categories"]
        if isinstance(cats, list):
            settings_update["flagged_categories"] = [str(c).strip() for c in cats if str(c).strip()]

    if "categories" in payload:
        cats = payload["categories"]
        if isinstance(cats, list):
            settings_update["categories"] = [str(c).strip() for c in cats if str(c).strip()]

    if "require_project_code" in payload:
        settings_update["require_project_code"] = bool(payload["require_project_code"])

    if "finance_contact_email" in payload:
        settings_update["finance_contact_email"] = str(payload["finance_contact_email"]).strip()

    if "category_allowances" in payload and isinstance(payload["category_allowances"], dict):
        clean_allowances = {}
        for k, v in payload["category_allowances"].items():
            try:
                num = float(v)
                if num >= 0 and str(k).strip():
                    clean_allowances[str(k).strip()] = round(num, 2)
            except (TypeError, ValueError):
                pass
        settings_update["category_allowances"] = clean_allowances

    # Pass-through any explicit mileage rates in settings
    for key in ("mileage_rate_inr", "mileage_rate_km", "mileage_rate_mi"):
        if key in payload:
            try:
                settings_update[key] = float(payload[key])
            except (TypeError, ValueError):
                pass

    with pool.connection() as conn:
        with conn.cursor() as cur:
            # Upsert into public.companies
            cur.execute(
                """
                INSERT INTO public.companies (id, name, domain, gstin, currency, settings, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s::jsonb, NOW(), NOW())
                ON CONFLICT (id) DO UPDATE SET
                    name = COALESCE(EXCLUDED.name, public.companies.name),
                    domain = COALESCE(EXCLUDED.domain, public.companies.domain),
                    gstin = COALESCE(EXCLUDED.gstin, public.companies.gstin),
                    currency = COALESCE(EXCLUDED.currency, public.companies.currency),
                    settings = public.companies.settings || EXCLUDED.settings,
                    updated_at = NOW()
                RETURNING id, name, domain, gstin, currency, settings, updated_at
                """,
                (
                    company_id,
                    name or company_id.capitalize(),
                    domain,
                    gstin,
                    currency or config.BASE_CURRENCY,
                    json.dumps(settings_update),
                ),
            )
            updated_row = cur.fetchone()

    invalidate_company_currency(company_id)
    logger.info("company settings updated company=%s by=%s", company_id, principal.id)
    return {
        "success": True,
        "company_id": company_id,
        "name": updated_row["name"],
        "domain": updated_row["domain"],
        "gstin": updated_row["gstin"],
        "currency": updated_row["currency"],
        "settings": updated_row["settings"],
    }


@router.get("/finance/mileage-rates")
def list_company_mileage_rates(principal: Principal = Depends(get_principal)):
    """List all mileage rates currently configured for the caller's company."""
    company_id = principal.company_id
    pool = get_pool()

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT company_id, unit, rate, currency, effective_from
                FROM public.mileage_rates
                WHERE company_id = %s
                ORDER BY unit ASC, effective_from DESC
                """,
                (company_id,),
            )
            rows = cur.fetchall()

    return {
        "company_id": company_id,
        "rates": [
            {
                "unit": r["unit"],
                "rate": float(r["rate"]),
                "currency": r["currency"],
                "effective_from": str(r["effective_from"]),
            }
            for r in rows
        ],
    }


@router.post("/finance/mileage-rate")
def upsert_company_mileage_rate(
    unit: str = Body(..., embed=True),
    rate: float = Body(..., embed=True),
    currency: str = Body("", embed=True),
    effective_from: Optional[str] = Body(None, embed=True),
    principal: Principal = Depends(require_policy_editor),
):
    """Add or update a mileage reimbursement rate for the company.

    Requires require_policy_editor (Finance or Admin role).
    """
    clean_unit = str(unit or "").strip().lower()
    if clean_unit not in VALID_UNITS:
        raise HTTPException(
            status_code=400,
            detail=f"Distance unit must be one of: {', '.join(VALID_UNITS)}.",
        )

    try:
        clean_rate = round(float(rate), 4)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Mileage rate must be a valid number.")
    if clean_rate <= 0:
        raise HTTPException(status_code=400, detail="Mileage rate must be greater than zero.")

    company_id = principal.company_id
    pool = get_pool()

    # Determine currency
    clean_curr = str(currency or "").strip().upper()
    if not clean_curr:
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT currency FROM public.companies WHERE id = %s", (company_id,))
                c_row = cur.fetchone()
                clean_curr = (c_row["currency"] if c_row and c_row["currency"] else config.BASE_CURRENCY).upper()

    eff_date = (effective_from or "").strip() or date.today().isoformat()

    with pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.mileage_rates (company_id, unit, rate, currency, effective_from)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (company_id, unit, effective_from)
                DO UPDATE SET rate = EXCLUDED.rate, currency = EXCLUDED.currency
                RETURNING company_id, unit, rate, currency, effective_from
                """,
                (company_id, clean_unit, clean_rate, clean_curr, eff_date),
            )
            saved = cur.fetchone()

            # Keep company settings json in sync as well
            setting_patch = {
                f"mileage_rate_{clean_unit}": clean_rate,
                "mileage_currency": clean_curr,
            }
            if clean_unit == "km" and clean_curr == "INR":
                setting_patch["mileage_rate_inr"] = clean_rate

            cur.execute(
                """
                INSERT INTO public.companies (id, name, currency, settings, created_at, updated_at)
                VALUES (%s, %s, %s, %s::jsonb, NOW(), NOW())
                ON CONFLICT (id) DO UPDATE SET
                    settings = public.companies.settings || EXCLUDED.settings,
                    updated_at = NOW()
                """,
                (company_id, company_id.capitalize(), clean_curr, json.dumps(setting_patch)),
            )

    logger.info(
        "mileage rate upserted company=%s unit=%s rate=%s %s effective=%s by=%s",
        company_id, clean_unit, clean_rate, clean_curr, eff_date, principal.id,
    )

    return {
        "success": True,
        "rate": {
            "unit": saved["unit"],
            "rate": float(saved["rate"]),
            "currency": saved["currency"],
            "effective_from": str(saved["effective_from"]),
        },
    }


@router.delete("/finance/mileage-rate")
def delete_company_mileage_rate(
    unit: str = Query(...),
    effective_from: Optional[str] = Query(None),
    principal: Principal = Depends(require_policy_editor),
):
    """Remove a mileage rate for the company."""
    clean_unit = str(unit or "").strip().lower()
    if clean_unit not in VALID_UNITS:
        raise HTTPException(status_code=400, detail="Invalid distance unit.")

    company_id = principal.company_id
    pool = get_pool()

    with pool.connection() as conn:
        with conn.cursor() as cur:
            if effective_from:
                cur.execute(
                    """
                    DELETE FROM public.mileage_rates
                    WHERE company_id = %s AND unit = %s AND effective_from = %s
                    RETURNING company_id, unit
                    """,
                    (company_id, clean_unit, effective_from),
                )
            else:
                cur.execute(
                    """
                    DELETE FROM public.mileage_rates
                    WHERE company_id = %s AND unit = %s
                    RETURNING company_id, unit
                    """,
                    (company_id, clean_unit),
                )
            deleted = cur.fetchall()

    return {"success": True, "deleted_count": len(deleted)}


@router.post("/finance/quick-setup-mileage")
def quick_setup_mileage_rates(
    preset: str = Body("india", embed=True),
    principal: Principal = Depends(require_policy_editor),
):
    """One-click setup for standard mileage rates and governance thresholds.

    Presets:
    - 'india': ₹12.00 / km, ₹19.30 / mi (INR)
    - 'us': $0.67 / mi, $0.42 / km (USD)
    - 'uk': £0.45 / mi, £0.28 / km (GBP)
    - 'eu': €0.35 / km, €0.56 / mi (EUR)
    """
    preset_key = str(preset or "india").strip().lower()
    if preset_key not in STANDARD_PRESETS:
        raise HTTPException(
            status_code=400,
            detail=f"Preset must be one of: {', '.join(STANDARD_PRESETS.keys())}.",
        )

    cfg = STANDARD_PRESETS[preset_key]
    company_id = principal.company_id
    pool = get_pool()
    eff_date = date.today().isoformat()
    inserted_rates = []

    with pool.connection() as conn:
        with conn.cursor() as cur:
            for item in cfg["rates"]:
                cur.execute(
                    """
                    INSERT INTO public.mileage_rates (company_id, unit, rate, currency, effective_from)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (company_id, unit, effective_from)
                    DO UPDATE SET rate = EXCLUDED.rate, currency = EXCLUDED.currency
                    RETURNING unit, rate, currency, effective_from
                    """,
                    (company_id, item["unit"], item["rate"], cfg["currency"], eff_date),
                )
                r = cur.fetchone()
                inserted_rates.append({
                    "unit": r["unit"],
                    "rate": float(r["rate"]),
                    "currency": r["currency"],
                    "effective_from": str(r["effective_from"]),
                })

            # Sync defaults into company settings
            settings_patch = dict(cfg["defaults"])
            settings_patch["mileage_currency"] = cfg["currency"]
            for item in cfg["rates"]:
                settings_patch[f"mileage_rate_{item['unit']}"] = item["rate"]
            if cfg["currency"] == "INR":
                settings_patch["mileage_rate_inr"] = 12.0

            cur.execute(
                """
                INSERT INTO public.companies (id, name, currency, settings, created_at, updated_at)
                VALUES (%s, %s, %s, %s::jsonb, NOW(), NOW())
                ON CONFLICT (id) DO UPDATE SET
                    currency = EXCLUDED.currency,
                    settings = public.companies.settings || EXCLUDED.settings,
                    updated_at = NOW()
                RETURNING id, name, currency, settings
                """,
                (company_id, company_id.capitalize(), cfg["currency"], json.dumps(settings_patch)),
            )
            comp_row = cur.fetchone()

    logger.info("quick setup mileage applied company=%s preset=%s by=%s",
                company_id, preset_key, principal.id)

    return {
        "success": True,
        "preset": preset_key,
        "label": cfg["label"],
        "rates": inserted_rates,
        "company": comp_row,
    }
