"""End-to-end verification script for Audixa Automation Blueprint."""
import os
import sys

# Add backend directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from domain.state_machine import (
    DRAFT, PROCESSING, AUTO_APPROVED, PENDING_MANAGER, PENDING_FINANCE,
    APPROVED, SCHEDULED, PAID, transition_claim
)
from domain.rules import evaluate_expense_rules
from domain.risk import calculate_risk_score, build_explainability_record
from domain.gst import validate_gstin_checksum, inspect_gst_compliance
from domain.routing import route_claim_by_matrix

def main():
    print("=== 1. TESTING INDIA GST VALIDATION & ITC RECOVERY ===")
    valid_gstin = "27AAPFU0939F1ZV"
    is_valid = validate_gstin_checksum(valid_gstin)
    print(f"Valid GSTIN ({valid_gstin}) checksum check: {is_valid}")
    assert is_valid, "GSTIN checksum should validate"

    bad_checksum = "27AAPFU0939F1ZA"
    is_valid_bad = validate_gstin_checksum(bad_checksum)
    print(f"Bad GSTIN ({bad_checksum}) checksum check: {is_valid_bad}")
    assert not is_valid_bad, "Bad GSTIN checksum should fail"

    itc_res = inspect_gst_compliance(
        gst_data={
            "supplier_gstin": valid_gstin,
            "buyer_gstin": "27AAPFU0939F1ZV",
            "cgst": 450.0,
            "sgst": 450.0,
            "igst": 0.0,
            "hsn_sac": "996331",
            "invoice_number": "INV-2026-098",
        },
        company_gstin="27AAPFU0939F1ZV",
        total_amount=5000.0,
    )
    print(f"ITC Eligibility result: eligible={itc_res['itc_eligible']}, recoverable=₹{itc_res['total_tax_amount']}")
    assert itc_res["itc_eligible"] and itc_res["total_tax_amount"] == 900.0

    print("\n=== 2. TESTING DETERMINISTIC COMPILED RULES ENGINE ===")
    compliant_expense = {
        "id": "e-test-1",
        "category": "Meals",
        "amount": 1800,
        "amount_inr": 1800,
        "receipt_url": "https://storage.example.com/receipt.jpg",
        "date": "2026-09-18",
        "business_purpose": "Client meeting dinner with Priya",
    }
    comp_res = evaluate_expense_rules(compliant_expense, employee_context={"grade": "L3", "city_tier": "Tier-1"})
    print(f"Compliant expense check: is_compliant={comp_res.is_compliant}, violations={comp_res.violations}")
    assert comp_res.is_compliant, "₹1800 meal should be compliant under ₹2500 cap"

    score, band, sigs = calculate_risk_score(comp_res, compliant_expense)
    print(f"Risk Score: {score}/100, Band: {band}, Signals: {len(sigs)}")
    assert score < 25 and band == "Low"

    print("\n=== 3. TESTING APPROVAL MATRIX ROUTING ===")
    route_auto = route_claim_by_matrix(claim_total_inr=1800.0, risk_band="Low", has_hard_stops=False)
    print(f"Routing for ₹1,800 Low Risk: target={route_auto['target_state']}, lane={route_auto['lane']}")
    assert route_auto["target_state"] == AUTO_APPROVED
    assert route_auto["is_auto_approved"] is True

    route_manager = route_claim_by_matrix(claim_total_inr=5400.0, risk_band="Low", has_hard_stops=False)
    print(f"Routing for ₹5,400 Low Risk: target={route_manager['target_state']}, lane={route_manager['lane']}")
    assert route_manager["target_state"] == PENDING_MANAGER

    route_finance = route_claim_by_matrix(claim_total_inr=15000.0, risk_band="High", has_hard_stops=True)
    print(f"Routing for ₹15,000 Hard Stop: target={route_finance['target_state']}, lane={route_finance['lane']}")
    assert route_finance["target_state"] == PENDING_FINANCE
    assert route_finance["lane"] == "finance"

    print("\n=== 4. TESTING EXPLAINABILITY AUDIT RECORD ===")
    record = build_explainability_record(
        expense_id="e-test-1",
        policy_version=1,
        rule_result=comp_res,
        risk_score=score,
        risk_band=band,
        signals=sigs,
        recommended_lane="auto",
    )
    print(f"Explainability record created: keys={list(record.keys())}")
    assert record["risk_score"] == score
    assert "rules_evaluated" in record
    assert "evaluated_at" in record

    print("\nALL AUDIXA AUTOMATION BLUEPRINT CHECKS PASSED SUCCESSFULLY! 🎉")

if __name__ == "__main__":
    main()
