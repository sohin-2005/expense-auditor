import pytest

from domain.rules import evaluate_expense_rules, RuleEvaluationResult
from domain.risk import calculate_risk_score, build_explainability_record
from domain.routing import route_claim_by_matrix


def test_compliant_expense_passes():
    expense = {
        "amount": 1200.0,
        "amount_inr": 1200.0,
        "currency": "INR",
        "category": "Meals",
        "receipt_missing": False,
        "receipt_url": "/uploads/receipt.jpg",
        "document_type": "tax_invoice",
        "transaction_date": "2026-09-15",
    }
    res = evaluate_expense_rules(expense, employee_context={"grade": "L3", "city_tier": "Tier-1"})
    assert res.is_compliant
    assert len(res.violations) == 0
    assert len(res.hard_stops) == 0

    score, band, signals = calculate_risk_score(res, expense)
    assert score < 25
    assert band == "Low"


def test_meal_cap_violation_and_grade_scaling():
    # L3 meal cap is 2500 INR. Expense is 3100 INR.
    expense = {
        "amount": 3100.0,
        "amount_inr": 3100.0,
        "currency": "INR",
        "category": "Meals",
        "receipt_missing": False,
        "receipt_url": "/uploads/receipt.jpg",
        "document_type": "tax_invoice",
        "transaction_date": "2026-09-15",
    }
    res_l3 = evaluate_expense_rules(expense, employee_context={"grade": "L3", "city_tier": "Tier-1"})
    assert not res_l3.is_compliant
    assert len(res_l3.violations) == 1
    assert res_l3.violations[0].rule_type == "amount_cap"
    assert res_l3.violations[0].delta == 600.0

    # L7+ meal cap is 6000 INR. The same 3100 INR expense should pass!
    res_l7 = evaluate_expense_rules(expense, employee_context={"grade": "L7+", "city_tier": "Tier-1"})
    assert res_l7.is_compliant
    assert len(res_l7.violations) == 0


def test_prohibited_category_hard_stop():
    expense = {
        "amount": 800.0,
        "amount_inr": 800.0,
        "currency": "INR",
        "category": "Alcohol",
        "receipt_missing": False,
        "receipt_url": "/uploads/receipt.jpg",
    }
    res = evaluate_expense_rules(expense)
    assert not res.is_compliant
    assert len(res.hard_stops) == 1
    assert res.hard_stops[0].rule_type == "category_block"

    score, band, signals = calculate_risk_score(res, expense)
    assert band == "High"
    assert score >= 65


def test_matrix_routing_auto_vs_manager():
    # Low risk, ₹1,500 total -> Auto-approved lane
    routing_auto = route_claim_by_matrix(
        claim_total_inr=1500.0,
        risk_band="Low",
        has_hard_stops=False,
    )
    assert routing_auto["lane"] == "auto"
    assert routing_auto["is_auto_approved"]

    # Low risk, ₹15,000 total -> Manager + Finance lane
    routing_high_amt = route_claim_by_matrix(
        claim_total_inr=15000.0,
        risk_band="Low",
        has_hard_stops=False,
    )
    assert routing_high_amt["lane"] == "manager"
    assert not routing_high_amt["is_auto_approved"]
    assert "finance" in routing_high_amt["required_steps"]

    # Hard stop -> Finance lane regardless of amount
    routing_hard_stop = route_claim_by_matrix(
        claim_total_inr=500.0,
        risk_band="High",
        has_hard_stops=True,
    )
    assert routing_hard_stop["lane"] == "finance"
    assert not routing_hard_stop["is_auto_approved"]


def test_explainability_record_structure():
    expense = {
        "amount": 2800.0,
        "currency": "INR",
        "category": "Meals",
        "receipt_missing": False,
        "receipt_url": "/uploads/receipt.jpg",
    }
    res = evaluate_expense_rules(expense, employee_context={"grade": "L3"})
    score, band, signals = calculate_risk_score(res, expense)
    record = build_explainability_record(
        expense_id="exp-999",
        policy_version=3,
        rule_result=res,
        risk_score=score,
        risk_band=band,
        signals=signals,
        recommended_lane="manager",
    )
    assert record["expense_id"] == "exp-999"
    assert record["policy_version"] == 3
    assert "rules_evaluated" in record
    assert "rule_results" in record
    assert "risk_score" in record
