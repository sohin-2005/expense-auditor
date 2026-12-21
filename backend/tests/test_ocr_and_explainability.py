"""Tests for Receipt OCR line-item and alcohol detection, and Explainability Record responses."""
import pytest
from domain.rules import evaluate_expense_rules, RuleEvaluationResult, DEFAULT_CORPORATE_RULES
from domain.risk import calculate_risk_score, build_explainability_record
from deps import Principal


class _FakeUser:
    id = "00000000-0000-0000-0000-000000000000"


def test_alcohol_detected_triggers_prohibited_spend_rule():
    """When an expense has alcohol flag or line items, prohibited spend rule triggers."""
    expense = {
        "amount": 60.76,
        "currency": "USD",
        "category": "Meals",
        "has_alcohol": True,
        "line_items": [
            {"description": "Hendrick Gin & Tonic", "amount": 10.50, "is_alcohol": True},
            {"description": "Ginger Mule", "amount": 9.50, "is_alcohol": True},
            {"description": "Glass Camus Zin", "amount": 24.00, "is_alcohol": True},
            {"description": "Titos Vodka Soda", "amount": 12.00, "is_alcohol": True},
        ],
        "receipt_url": "https://example.com/receipt.jpg",
        "transaction_date": "2026-09-20",
    }
    result = evaluate_expense_rules(expense)
    assert not result.is_compliant
    assert len(result.hard_stops) == 1
    assert result.hard_stops[0].rule_id == "blocked-categories-personal"
    assert "alcohol" in result.hard_stops[0].message.lower()


def test_alcohol_line_item_triggers_rule_even_if_flag_not_set():
    """Even if top-level has_alcohol is False, alcoholic line item triggers prohibited category."""
    expense = {
        "amount": 25.00,
        "currency": "USD",
        "category": "Food & Beverage",
        "has_alcohol": False,
        "line_items": [
            {"description": "Burger & Fries", "amount": 15.00, "is_alcohol": False},
            {"description": "Draft Beer IPA", "amount": 10.00, "is_alcohol": True},
        ],
        "receipt_url": "https://example.com/receipt.jpg",
        "transaction_date": "2026-09-20",
    }
    result = evaluate_expense_rules(expense)
    assert not result.is_compliant
    assert any(h.rule_id == "blocked-categories-personal" for h in result.hard_stops)


def test_explainability_record_contains_flattened_and_rule_results():
    """Explainability record contains rule_results with pass/flag and clause citations."""
    expense = {
        "amount": 60.76,
        "currency": "USD",
        "category": "Alcohol",
        "has_alcohol": True,
        "line_items": [
            {"description": "Cocktail", "amount": 60.76, "is_alcohol": True},
        ],
        "receipt_url": "https://example.com/receipt.jpg",
        "transaction_date": "2026-09-20",
    }
    rule_res = evaluate_expense_rules(expense)
    score, band, signals = calculate_risk_score(rule_res, expense)
    rec = build_explainability_record(
        expense_id="exp-123",
        policy_version=1,
        rule_result=rule_res,
        risk_score=score,
        risk_band=band,
        signals=signals,
        recommended_lane="manager",
    )
    assert rec["risk_score"] == score
    assert rec["risk_band"] == band
    assert len(rec["rule_results"]) > 0
    # Blocked category should be marked as passed: False
    blocked = [r for r in rec["rule_results"] if r["rule_id"] == "blocked-categories-personal"]
    assert len(blocked) == 1
    assert blocked[0]["passed"] is False
    assert "§1.4" in blocked[0]["clause"]
