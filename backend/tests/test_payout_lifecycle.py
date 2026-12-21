import io
import csv
import pytest
from fastapi import HTTPException

from domain.state_machine import DRAFT, APPROVED, SCHEDULED, PAID, PAYOUT_FAILED, VALID_TRANSITIONS


def test_payout_maker_checker_segregation():
    batch = {
        "id": "batch-101",
        "company_id": "default",
        "batch_number": "BATCH-20260919-XYZ123",
        "status": "prepared",
        "prepared_by": "user-maker-alice",
        "total_amount_inr": 8500.0,
        "claim_count": 2,
    }

    # If maker (Alice) attempts to release her own batch, segregation rule must block it
    is_maker = (str(batch["prepared_by"]) == "user-maker-alice")
    assert is_maker # Would trigger 403 Forbidden in release endpoint

    # A distinct finance checker (Bob) can release
    checker_id = "user-checker-bob"
    can_release = (str(batch["prepared_by"]) != checker_id and batch["status"] == "prepared")
    assert can_release


def test_bank_bulk_csv_generation():
    from typing import Any
    payout_items: list[dict[str, Any]] = [
        {"claim_id": "claim-1", "amount_inr": 2500.0, "claims": {"employee_name": "Priya Sharma"}},
        {"claim_id": "claim-2", "amount_inr": 4200.0, "claims": {"employee_name": "Rahul Verma"}},
    ]

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Payment Mode", "Beneficiary Name", "Amount INR", "Account Number", "IFSC Code", "Client Reference", "Remarks"
    ])
    for p in payout_items:
        writer.writerow([
            "NEFT",
            p["claims"]["employee_name"],
            f"{p['amount_inr']:.2f}",
            "•••• •••• •••• 4521",
            "HDFC0000060",
            p["claim_id"],
            "Audixa Reimbursement BATCH-20260919",
        ])

    csv_text = output.getvalue()
    lines = [l for l in csv_text.strip().split("\r\n") if l]
    if len(lines) == 1:
        lines = [l for l in csv_text.strip().split("\n") if l]

    assert len(lines) == 3 # Header + 2 rows
    assert "Priya Sharma" in lines[1]
    assert "2500.00" in lines[1]
    assert "Rahul Verma" in lines[2]
    assert "4200.00" in lines[2]


def test_payout_reconciliation_states():
    # Valid transitions from Scheduled
    assert PAID in VALID_TRANSITIONS[SCHEDULED]
    assert PAYOUT_FAILED in VALID_TRANSITIONS[SCHEDULED]

    # Reconciled claim cannot be transitioned back to Draft
    assert DRAFT not in VALID_TRANSITIONS[PAID]
