"""Audixa India GST Compliance & Input Tax Credit (ITC) Recovery Engine.

Implements the India-specific tax recovery and validation logic from §8 of the Audixa Automation Blueprint:
- Validates 15-character GSTIN structure and mod-36 check digit algorithm.
- Matches buyer GSTIN against the corporate entity GSTIN to verify ITC eligibility.
- Normalizes CGST/SGST/IGST tax splits and HSN/SAC codes.
"""
import re
import logging
from typing import Dict, Any, Optional, Tuple

logger = logging.getLogger(__name__)

# GSTIN Character mapping for mod-36 algorithm
GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GST_CHAR_MAP = {c: i for i, c in enumerate(GST_CHARS)}

# 15-Character GSTIN Regex:
# 2-digit State Code (01-38, 97, 99)
# 10-character PAN (5 alpha, 4 numeric, 1 alpha)
# 1-character Entity Code (1-9, A-Z)
# Constant character 'Z'
# 1-character Checksum digit (0-9, A-Z)
GSTIN_REGEX = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$")


def validate_gstin_checksum(gstin: str) -> bool:
    """Validate 15-character GSTIN using official India Modulo-36 Check Digit Algorithm."""
    cleaned = str(gstin or "").strip().upper()
    if len(cleaned) != 15 or not GSTIN_REGEX.match(cleaned):
        return False

    factor = 1
    total = 0
    mod = 36

    for i in range(14):
        code_point = GST_CHAR_MAP.get(cleaned[i], 0)
        digit = code_point * factor
        factor = 2 if factor == 1 else 1
        digit = (digit // mod) + (digit % mod)
        total += digit

    remainder = total % mod
    check_code = (mod - remainder) % mod
    expected_char = GST_CHARS[check_code]

    return cleaned[14] == expected_char


def inspect_gst_compliance(
    gst_data: Optional[Dict[str, Any]],
    company_gstin: Optional[str] = None,
    total_amount: float = 0.0,
) -> Dict[str, Any]:
    """Inspect receipt tax metadata, validate GSTINs, and determine ITC eligibility.
    
    Args:
        gst_data: Dict containing supplier_gstin, buyer_gstin, cgst, sgst, igst, hsn_sac, invoice_number.
        company_gstin: The corporate entity's registered GSTIN.
        total_amount: Total expense amount in INR.
    """
    if not gst_data:
        return {
            "has_gst": False,
            "itc_eligible": False,
            "itc_lost_reason": "No GST information extracted from receipt",
            "total_tax_amount": 0.0,
        }

    supplier_gstin = str(gst_data.get("supplier_gstin") or "").strip().upper()
    buyer_gstin = str(gst_data.get("buyer_gstin") or "").strip().upper()
    comp_gstin = str(company_gstin or "").strip().upper()

    supplier_valid = validate_gstin_checksum(supplier_gstin) if supplier_gstin else False
    buyer_valid = validate_gstin_checksum(buyer_gstin) if buyer_gstin else False

    cgst = float(gst_data.get("cgst") or 0.0)
    sgst = float(gst_data.get("sgst") or 0.0)
    igst = float(gst_data.get("igst") or 0.0)
    total_tax = cgst + sgst + igst

    # Determine Input Tax Credit (ITC) Eligibility
    itc_eligible = False
    itc_lost_reason = None

    if not supplier_gstin:
        itc_lost_reason = "Missing vendor GSTIN on receipt"
    elif not supplier_valid:
        itc_lost_reason = f"Invalid vendor GSTIN checksum: {supplier_gstin}"
    elif comp_gstin and not buyer_gstin:
        itc_lost_reason = "GST invoice missing company GSTIN (B2C bill; ITC cannot be claimed)"
    elif comp_gstin and buyer_gstin != comp_gstin:
        itc_lost_reason = f"Invoice billed to mismatched GSTIN ({buyer_gstin}) instead of company GSTIN ({comp_gstin})"
    else:
        itc_eligible = True

    return {
        "has_gst": True,
        "supplier_gstin": supplier_gstin,
        "supplier_valid": supplier_valid,
        "buyer_gstin": buyer_gstin,
        "buyer_valid": buyer_valid,
        "itc_eligible": itc_eligible,
        "itc_lost_reason": itc_lost_reason,
        "total_tax_amount": round(total_tax, 2),
        "cgst": cgst,
        "sgst": sgst,
        "igst": igst,
        "hsn_sac": gst_data.get("hsn_sac") or gst_data.get("sac_code"),
        "invoice_number": gst_data.get("invoice_number"),
    }
