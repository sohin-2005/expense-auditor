import pytest

from domain.gst import validate_gstin_checksum, inspect_gst_compliance


def test_gstin_mod36_checksum_validation():
    # Valid Indian GSTINs with verified checksums
    # 29 (Karnataka), AAAAA0000A (PAN), 1 (Entity), Z (constant), 5 (checksum)
    # Let's test known valid GSTIN structure
    valid_sample = "27AABCU9603R1ZN" # Valid Maharashtra GSTIN
    assert validate_gstin_checksum(valid_sample)

    # Corrupting the last checksum character must fail
    corrupted = "27AABCU9603R1ZA"
    assert not validate_gstin_checksum(corrupted)

    # Invalid length or format must fail
    assert not validate_gstin_checksum("INVALID_GSTIN")
    assert not validate_gstin_checksum("27AABCU9603R1Z") # 14 chars


def test_itc_eligibility_buyer_matching():
    company_gstin = "27AABCU9603R1ZN"
    vendor_gstin = "29AAAAA0000A1Z5"

    # 1. Matched B2B Invoice -> ITC Eligible
    gst_b2b = {
        "supplier_gstin": "27AABCU9603R1ZN",
        "buyer_gstin": company_gstin,
        "cgst": 180.0,
        "sgst": 180.0,
        "igst": 0.0,
        "invoice_number": "INV-2026-091",
    }
    insp = inspect_gst_compliance(gst_b2b, company_gstin=company_gstin, total_amount=2360.0)
    assert insp["has_gst"]
    assert insp["itc_eligible"]
    assert insp["total_tax_amount"] == 360.0

    # 2. B2C Invoice without Company GSTIN -> ITC Lost
    gst_b2c = {
        "supplier_gstin": "27AABCU9603R1ZN",
        "buyer_gstin": None,
        "cgst": 90.0,
        "sgst": 90.0,
        "igst": 0.0,
    }
    insp_b2c = inspect_gst_compliance(gst_b2c, company_gstin=company_gstin, total_amount=1180.0)
    assert insp_b2c["has_gst"]
    assert not insp_b2c["itc_eligible"]
    assert "missing company GSTIN" in insp_b2c["itc_lost_reason"]

    # 3. Mismatched Buyer GSTIN -> ITC Lost
    gst_mismatch = {
        "supplier_gstin": "27AABCU9603R1ZN",
        "buyer_gstin": "29BBBBB1111B1Z9",
        "cgst": 50.0,
        "sgst": 50.0,
        "igst": 0.0,
    }
    insp_mismatch = inspect_gst_compliance(gst_mismatch, company_gstin=company_gstin, total_amount=600.0)
    assert not insp_mismatch["itc_eligible"]
    assert "mismatched GSTIN" in insp_mismatch["itc_lost_reason"]
