"""Audixa Risk Scoring & Explainability Engine.

Implements the transparent risk score model from §6.4 and the Explainability Record from §6.5
of the Audixa Automation Blueprint:
- Calculates risk score (0–100) from rule violations, anomaly signals, and fraud indicators.
- Assigns risk bands: Low (0–24), Medium (25–59), High (60+).
- Generates the immutable Explainability Record stored in `expenses.audit` and accessible via `GET /expenses/{id}/audit`.
"""
from datetime import datetime
import logging
from typing import Dict, Any, List, Tuple, Optional

from domain.rules import RuleEvaluationResult

logger = logging.getLogger(__name__)

# ── Signal Weights ──────────────────────────────────────────────────
SIGNAL_WEIGHTS = {
    "violation_high": 40,
    "violation_medium": 20,
    "violation_low": 8,
    "duplicate_file_sha": 60,
    "duplicate_perceptual_hash": 50,
    "duplicate_fuzzy_match": 35,
    "threshold_hugging": 12,       # amount within 3% of approval limits
    "round_number_amount": 6,      # e.g. 5000.00 with no cents/paisa
    "weekend_without_trip": 10,
    "merchant_mismatch": 15,
    "outside_trip_window": 20,
    "stale_submission_60d": 8,
    "trip_envelope_credit": -15,   # within pre-approved budget envelope
}


def calculate_risk_score(
    rule_result: RuleEvaluationResult,
    expense: Dict[str, Any],
    signals_detected: Optional[List[str]] = None,
    is_preapproved_trip: bool = False,
) -> Tuple[int, str, List[Dict[str, Any]]]:
    """Calculate transparent risk score (0-100), risk band, and signal audit list."""
    points = 0
    signals_applied = []
    active_signals = set(signals_detected or [])

    # 1. Score Rule Violations
    for h in rule_result.hard_stops:
        pts = SIGNAL_WEIGHTS["violation_high"]
        points += pts
        signals_applied.append({"name": f"hard_stop_{h.rule_id}", "points": pts, "detail": h.message})

    for v in rule_result.violations:
        weight_key = f"violation_{v.severity}"
        pts = SIGNAL_WEIGHTS.get(weight_key, 15)
        points += pts
        signals_applied.append({"name": f"rule_violation_{v.rule_id}", "points": pts, "detail": v.message})

    # 2. Score Additional Anomaly Signals
    for sig in active_signals:
        if sig in SIGNAL_WEIGHTS:
            pts = SIGNAL_WEIGHTS[sig]
            points += pts
            signals_applied.append({"name": sig, "points": pts})

    # 3. Apply Pre-Approval Trip Credit
    if is_preapproved_trip:
        credit = SIGNAL_WEIGHTS["trip_envelope_credit"]
        points += credit
        signals_applied.append({"name": "preapproved_trip_envelope", "points": credit, "detail": "Expense falls within pre-approved trip envelope"})

    # Hard stops automatically set risk band to High
    if rule_result.hard_stops:
        points = max(points, 65)

    final_score = max(0, min(100, points))

    if final_score < 25 and not rule_result.hard_stops:
        band = "Low"
    elif final_score < 60 and not rule_result.hard_stops:
        band = "Medium"
    else:
        band = "High"

    return final_score, band, signals_applied


def build_explainability_record(
    expense_id: str,
    policy_version: int,
    rule_result: RuleEvaluationResult,
    risk_score: int,
    risk_band: str,
    signals: List[Dict[str, Any]],
    recommended_lane: str,
    llm_calls: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Construct the immutable explainability record (§6.5)."""
    return {
        "expense_id": expense_id,
        "policy_version": policy_version,
        "evaluated_at": datetime.utcnow().isoformat(),
        "is_compliant": rule_result.is_compliant,
        "rules_evaluated": rule_result.rules_evaluated,
        "rule_results": [
            {
                "rule_id": v.rule_id,
                "passed": False,
                "limit": v.limit,
                "actual": v.actual,
                "delta": v.delta,
                "allow_partial": v.allow_partial,
                "clause": v.source_clause,
                "message": v.message,
            }
            for v in (rule_result.hard_stops + rule_result.violations)
        ] + [
            {"rule_id": p, "passed": True} for p in rule_result.passed_rules
        ],
        "signals": signals,
        "risk_score": risk_score,
        "risk_band": risk_band,
        "recommended_lane": recommended_lane,
        "llm_calls": llm_calls or [],
    }
