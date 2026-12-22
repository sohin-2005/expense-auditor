"""Accounting GL code mapping & ERP journal export helpers."""

DEFAULT_GL_CODES = {
    "airfare": "6110 - Air Travel",
    "travel": "6110 - Air Travel",
    "lodging": "6120 - Lodging & Stay",
    "hotel": "6120 - Lodging & Stay",
    "accommodation": "6120 - Lodging & Stay",
    "mileage": "6130 - Local Conveyance & Mileage",
    "ground transportation": "6135 - Ground Transit",
    "fuel": "6135 - Ground Transit",
    "meals": "6210 - Meals & Entertainment",
    "food & beverage": "6210 - Meals & Entertainment",
    "dining": "6210 - Meals & Entertainment",
    "office supplies": "6310 - Office Supplies",
    "utilities": "6320 - Telecom & Utilities",
    "software": "6410 - Software & SaaS",
    "equipment": "6420 - Equipment & Hardware",
    "alcohol": "6990 - Non-Reimbursable / Prohibited",
    "personal entertainment": "6990 - Non-Reimbursable / Prohibited",
}


def resolve_gl_code(category: str | None, existing_gl: str | None = None) -> str:
    """Return an explicit GL code if set, otherwise map category to standard chart of accounts."""
    clean = str(existing_gl or "").strip()
    if clean:
        return clean
    key = str(category or "").strip().lower()
    if key in DEFAULT_GL_CODES:
        return DEFAULT_GL_CODES[key]
    for pattern, code in DEFAULT_GL_CODES.items():
        if pattern in key:
            return code
    return "6900 - General Expense"
