"""Audixa Deterministic Policy Rules Engine.

Implements the compiled policy rules evaluator from §6.2 of the Audixa Automation Blueprint:
- Enforces corporate expense limits, receipt requirements, document types, and category blocks deterministically.
- Eliminates redundant LLM calls and rate-limiting bottlenecks for deterministic compliance.
- Supports employee grade scaling (e.g. L1-L3 vs L7+), city tiers (Tier-1 vs Tier-2/3), and pre-approved trip envelopes.
"""
from dataclasses import dataclass, field
from datetime import datetime, date
import logging
from typing import List, Dict, Any, Optional

logger = logging.getLogger(__name__)


@dataclass
class RuleViolation:
    rule_id: str
    rule_type: str
    severity: str  # low | medium | high
    message: str
    limit: Optional[float] = None
    actual: Optional[float] = None
    delta: Optional[float] = None
    currency: str = "INR"
    allow_partial: bool = False
    source_clause: str = ""


@dataclass
class RuleEvaluationResult:
    is_compliant: bool
    hard_stops: List[RuleViolation] = field(default_factory=list)
    violations: List[RuleViolation] = field(default_factory=list)
    passed_rules: List[str] = field(default_factory=list)
    inconclusive_clauses: List[str] = field(default_factory=list)
    allowed_amount: Optional[float] = None
    rules_evaluated: List[str] = field(default_factory=list)


# ── Built-In Default Corporate Rules (Used when no custom policy compiled) ───
DEFAULT_CORPORATE_RULES = [
    {
        "id": "receipt-mandatory-threshold",
        "applies_to": {"all": True},
        "check": {"type": "receipt_required", "min_amount": 500, "currency": "INR"},
        "on_violation": {"action": "flag", "severity": "medium", "message": "Receipt is mandatory for expenses above ₹500."},
        "source_clause": "§2.1 Receipts: All expenses exceeding ₹500 require an attached readable receipt.",
    },
    {
        "id": "meal-cap-domestic",
        "applies_to": {"category": ["Meals", "Food & Beverage", "Dining"]},
        "check": {"type": "amount_cap", "limit": 2500, "currency": "INR"},
        "by_grade": {"L1": 2000, "L2": 2000, "L3": 2500, "L4": 3500, "L5": 3500, "L6": 4500, "L7+": 6000},
        "on_violation": {"action": "flag", "allow_partial": True, "severity": "medium", "message": "Meal expense exceeds corporate per-meal cap."},
        "source_clause": "§4.2 Meals: Up to ₹2,500 per person per meal for domestic travel.",
    },
    {
        "id": "lodging-cap-city-tier",
        "applies_to": {"category": ["Lodging", "Hotel", "Accommodation"]},
        "check": {"type": "amount_cap", "limit": 5000, "currency": "INR"},
        "by_city_tier": {"Tier-1": 6500, "Tier-2": 4000, "Tier-3": 3000},
        "on_violation": {"action": "flag", "allow_partial": True, "severity": "medium", "message": "Hotel stay exceeds city tier lodging allowance."},
        "source_clause": "§4.1 Lodging: Hotel accommodation capped at ₹6,500/night in Tier-1 cities, ₹4,000/night in Tier-2.",
    },
    {
        "id": "blocked-categories-personal",
        "applies_to": {"category": ["Alcohol", "Tobacco", "Personal Entertainment", "Gambling", "Traffic Fines"]},
        "check": {"type": "category_block"},
        "on_violation": {"action": "hard_stop", "severity": "high", "message": "Personal spend or prohibited category is strictly non-reimbursable."},
        "source_clause": "§1.4 Prohibited Spend: Alcohol, personal entertainment, and statutory fines are strictly disallowed.",
    },
    {
        "id": "tax-invoice-requirement",
        "applies_to": {"category": ["Lodging", "Hotel", "Airfare", "Electronics"]},
        "check": {"type": "document_type", "disallowed": ["upi_screenshot", "payment_receipt"]},
        "on_violation": {"action": "flag", "severity": "medium", "message": "GST Tax invoice required for corporate ITC recovery; payment screenshots are not accepted."},
        "source_clause": "§5.2 Tax Invoices: Official GST tax invoices with company GSTIN are mandatory for lodging and flights.",
    },
    {
        "id": "expense-submission-window",
        "applies_to": {"all": True},
        "check": {"type": "time_window", "max_days": 60},
        "on_violation": {"action": "flag", "severity": "low", "message": "Expense submitted beyond standard 60-day reporting window."},
        "source_clause": "§3.1 Filing Timelines: Claims must be submitted within 60 days of the transaction date.",
    },
]


def _match_applies_to(expense: Dict[str, Any], applies_to: Dict[str, Any]) -> bool:
    """Check if rule applies to this specific expense."""
    if applies_to.get("all"):
        return True

    cat_filter = applies_to.get("category")
    if cat_filter:
        exp_cat = str(expense.get("category") or "").strip().lower()
        matches_cat = any(c.lower() in exp_cat or exp_cat in c.lower() for c in cat_filter)
        if matches_cat:
            return True

        # Also check if expense has alcohol or prohibited flags/line items
        if any("alcohol" in str(c).lower() for c in cat_filter):
            if expense.get("has_alcohol"):
                return True
            line_items = expense.get("line_items") or []
            if isinstance(line_items, list) and any(
                isinstance(item, dict) and item.get("is_alcohol") for item in line_items
            ):
                return True

        return False

    return True


def evaluate_expense_rules(
    expense: Dict[str, Any],
    rules: Optional[List[Dict[str, Any]]] = None,
    employee_context: Optional[Dict[str, Any]] = None,
) -> RuleEvaluationResult:
    """Deterministically audit an expense against compiled corporate policy rules.
    
    Args:
        expense: Dict with amount, currency, category, transaction_date, receipt_missing, document_type, etc.
        rules: List of compiled rule definitions. Defaults to DEFAULT_CORPORATE_RULES.
        employee_context: Dict with grade (e.g. 'L3'), city_tier ('Tier-1'), trip_envelope.
    """
    rules_to_run = rules if (rules is not None and len(rules) > 0) else DEFAULT_CORPORATE_RULES
    ctx = employee_context or {}
    emp_grade = str(ctx.get("grade") or "L3").strip().upper()
    city_tier = str(ctx.get("city_tier") or ctx.get("home_city_tier") or "Tier-1").strip()
    trip_envelope = ctx.get("trip_envelope") or {}

    amount = float(expense.get("amount_inr") or expense.get("amount") or 0.0)
    category = str(expense.get("category") or "General").strip()
    receipt_missing = bool(expense.get("receipt_missing", False))
    doc_type = str(expense.get("document_type") or "").strip().lower()
    tx_date_str = str(expense.get("transaction_date") or expense.get("date") or "")

    result = RuleEvaluationResult(is_compliant=True)

    for rule_entry in rules_to_run:
        rule_raw = rule_entry.get("rule", rule_entry)
        rule = rule_raw if isinstance(rule_raw, dict) else {}
        rule_id = str(rule_entry.get("rule_key") or rule_entry.get("id") or rule.get("id", "rule"))
        applies_to_raw = rule.get("applies_to", {"all": True})
        applies_to: dict[str, Any] = applies_to_raw if isinstance(applies_to_raw, dict) else {"all": True}
        raw_check = rule.get("check")
        check: dict[str, Any] = raw_check if isinstance(raw_check, dict) else {}
        raw_on_violation = rule.get("on_violation")
        on_violation: dict[str, Any] = raw_on_violation if isinstance(raw_on_violation, dict) else {}
        raw_by_grade = rule.get("by_grade")
        by_grade: dict[str, Any] = raw_by_grade if isinstance(raw_by_grade, dict) else {}
        raw_by_city = rule.get("by_city_tier")
        by_city: dict[str, Any] = raw_by_city if isinstance(raw_by_city, dict) else {}
        source_clause = str(rule_entry.get("source_clause") or rule.get("source_clause", ""))

        if not _match_applies_to(expense, applies_to):
            continue

        result.rules_evaluated.append(rule_id)
        check_type = check.get("type")

        # 1. CATEGORY BLOCK (Prohibited spend)
        if check_type == "category_block":
            reason_msg = str(on_violation.get("message", f"Category '{category}' is non-reimbursable."))
            if (expense.get("has_alcohol") or any(isinstance(it, dict) and it.get("is_alcohol") for it in (expense.get("line_items") or []))) and any("alcohol" in str(c).lower() for c in applies_to.get("category", [])):
                reason_msg = "Receipt contains prohibited alcohol or bar spend."
            violation = RuleViolation(
                rule_id=rule_id,
                rule_type="category_block",
                severity="high",
                message=reason_msg,
                source_clause=source_clause,
            )
            result.hard_stops.append(violation)
            result.is_compliant = False
            continue

        # 2. RECEIPT REQUIRED
        if check_type == "receipt_required":
            min_amount = float(str(check.get("min_amount") or 500))
            if receipt_missing or not (expense.get("receipt_url") or expense.get("image_url")):
                if amount > min_amount:
                    violation = RuleViolation(
                        rule_id=rule_id,
                        rule_type="receipt_required",
                        severity=str(on_violation.get("severity", "medium")),
                        message=str(on_violation.get("message", f"Receipt missing for amount exceeding ₹{min_amount}.")),
                        limit=min_amount,
                        actual=amount,
                        source_clause=source_clause,
                    )
                    result.violations.append(violation)
                    result.is_compliant = False
                    continue

        # 3. AMOUNT CAP
        if check_type == "amount_cap":
            limit = float(str(check.get("limit") or 0))

            # Check Grade Scaling
            if emp_grade in by_grade:
                limit = float(str(by_grade[emp_grade]))
            elif "L7+" in by_grade and emp_grade in {"L7", "L8", "L9", "DIR", "VP", "CXO"}:
                limit = float(str(by_grade["L7+"]))

            # Check City Tier Scaling
            if city_tier in by_city:
                limit = float(str(by_city[city_tier]))

            # Check Pre-Approved Trip Envelope
            if category in trip_envelope:
                limit = float(trip_envelope[category])

            if limit > 0 and amount > limit:
                delta = amount - limit
                allow_partial = bool(on_violation.get("allow_partial", True))
                violation = RuleViolation(
                    rule_id=rule_id,
                    rule_type="amount_cap",
                    severity=str(on_violation.get("severity", "medium")),
                    message=str(on_violation.get("message", f"Amount of ₹{amount:,.2f} exceeds cap of ₹{limit:,.2f} by ₹{delta:,.2f}.")),
                    limit=limit,
                    actual=amount,
                    delta=delta,
                    allow_partial=allow_partial,
                    source_clause=source_clause,
                )
                result.violations.append(violation)
                result.is_compliant = False
                result.allowed_amount = limit
                continue

        # 4. DOCUMENT TYPE (e.g. tax invoice required, UPI screenshot blocked)
        if check_type == "document_type":
            raw_disallowed = check.get("disallowed")
            disallowed: list[str] = [str(d).lower() for d in raw_disallowed] if isinstance(raw_disallowed, list) else []
            if doc_type in disallowed or "upi" in doc_type:
                violation = RuleViolation(
                    rule_id=rule_id,
                    rule_type="document_type",
                    severity=str(on_violation.get("severity", "medium")),
                    message=str(on_violation.get("message", f"Document type '{doc_type}' not accepted for {category}. GST tax invoice required.")),
                    source_clause=source_clause,
                )
                result.violations.append(violation)
                result.is_compliant = False
                continue

        # 5. TIME WINDOW (Filing within N days)
        if check_type == "time_window" and tx_date_str:
            max_days = int(float(str(check.get("max_days") or 60)))
            try:
                tx_d = datetime.strptime(tx_date_str[:10], "%Y-%m-%d").date()
                days_diff = (date.today() - tx_d).days
                if days_diff > max_days:
                    violation = RuleViolation(
                        rule_id=rule_id,
                        rule_type="time_window",
                        severity=str(on_violation.get("severity", "low")),
                        message=f"Expense from {days_diff} days ago exceeds the {max_days}-day submission window.",
                        limit=float(max_days),
                        actual=float(days_diff),
                        source_clause=source_clause,
                    )
                    result.violations.append(violation)
                    result.is_compliant = False
                    continue
            except Exception:
                pass

        result.passed_rules.append(rule_id)

    return result
