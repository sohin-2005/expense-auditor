"""Audixa Enterprise Employee Roster & Auto-Approval Engine.

Handles:
1. Parsing bulk employee spreadsheets (.xlsx, .csv).
2. Generating downloadable, styled sample .xlsx templates.
3. Roster matching and instant auto-approval during employee self-registration.
4. Pre-provisioning accounts with first-time password setup flags.
"""
import io
import csv
import logging
from typing import List, Dict, Any, Tuple, Optional
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

logger = logging.getLogger(__name__)

VALID_ROLES = {"employee", "manager", "finance", "cfo", "admin"}

ROLE_SYNONYMS = {
    "emp": "employee",
    "staff": "employee",
    "member": "employee",
    "mgr": "manager",
    "lead": "manager",
    "approver": "manager",
    "fin": "finance",
    "accountant": "finance",
    "accounts": "finance",
    "executive": "cfo",
    "vp_finance": "cfo",
    "head_of_finance": "cfo",
    "controller": "cfo",
    "director": "cfo",
    "administrator": "admin",
    "superadmin": "admin",
}


def normalize_role(raw: Optional[str]) -> str:
    """Normalize a user role string to one of the 4 canonical Audixa roles."""
    cleaned = str(raw or "").strip().lower()
    if cleaned in VALID_ROLES:
        return cleaned
    return ROLE_SYNONYMS.get(cleaned, "employee")


def parse_roster_file(file_bytes: bytes, filename: str) -> List[Dict[str, Any]]:
    """Parse an employee directory spreadsheet (.xlsx, .xls, .csv).

    Returns a list of normalized employee dictionaries:
    [{
        "employee_id_code": "EMP-1001",
        "full_name": "Aarav Patel",
        "email": "aarav.patel@company.com",
        "role": "employee",
        "department": "Engineering",
        "temp_password": "..."
    }, ...]
    """
    fname_lower = filename.lower()
    rows_data: List[List[Any]] = []

    if fname_lower.endswith(".csv"):
        text_stream = io.StringIO(file_bytes.decode("utf-8", errors="replace"))
        reader = csv.reader(text_stream)
        rows_data = [list(r) for r in reader if any(field.strip() for field in r)]
    else:
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
        sheet: Any = wb.active
        if sheet is None:
            raise ValueError("The uploaded spreadsheet has no active sheet.")
        for row in sheet.iter_rows(values_only=True):
            if any(cell is not None and str(cell).strip() for cell in row):
                rows_data.append(list(row))

    if not rows_data:
        raise ValueError("The uploaded spreadsheet is empty.")

    # Scan rows (up to row 10) to find which row contains the headers
    header_idx = -1
    idx_name = -1
    idx_email = -1
    idx_emp_id = -1
    idx_role = -1
    idx_dept = -1
    idx_pass = -1

    for r_idx in range(min(10, len(rows_data))):
        candidate_row = [str(col or "").strip().lower().replace(" ", "_") for col in rows_data[r_idx]]
        
        def find_in(row, *aliases):
            for alias in aliases:
                for idx, col in enumerate(row):
                    if alias in col:
                        return idx
            return -1

        c_name = find_in(candidate_row, "full_name", "employee_name", "name")
        c_email = find_in(candidate_row, "work_email", "email_address", "email", "mail")
        
        if c_name != -1 and c_email != -1:
            header_idx = r_idx
            idx_name = c_name
            idx_email = c_email
            idx_emp_id = find_in(candidate_row, "employee_id", "emp_id", "id_code", "employee_code", "id")
            idx_role = find_in(candidate_row, "role", "designation", "access")
            idx_dept = find_in(candidate_row, "department", "dept", "team", "division")
            idx_pass = find_in(candidate_row, "temp_password", "password", "initial_password", "pwd")
            break

    if header_idx == -1:
        raise ValueError(
            "Spreadsheet must contain a header row with 'Full Name' and 'Email' columns."
        )

    parsed_records: List[Dict[str, Any]] = []
    seen_emails = set()

    for row_num, row in enumerate(rows_data[header_idx + 1:], start=header_idx + 2):
        # Extract values
        def get_val(idx):
            if 0 <= idx < len(row) and row[idx] is not None:
                return str(row[idx]).strip()
            return ""

        full_name = get_val(idx_name)
        email = get_val(idx_email).lower()

        if not email or "@" not in email:
            continue

        if email in seen_emails:
            continue
        seen_emails.add(email)

        role = normalize_role(get_val(idx_role)) if idx_role != -1 else "employee"
        emp_id = get_val(idx_emp_id) if idx_emp_id != -1 else f"EMP-{1000 + len(parsed_records) + 1}"
        dept = get_val(idx_dept) if idx_dept != -1 else "General"
        temp_pass = get_val(idx_pass) if idx_pass != -1 else None

        parsed_records.append({
            "employee_id_code": emp_id,
            "full_name": full_name or email.split("@")[0].title(),
            "email": email,
            "role": role,
            "department": dept or "General",
            "temp_password": temp_pass or None,
        })

    if not parsed_records:
        raise ValueError("No valid employee rows with valid email addresses found in spreadsheet.")

    return parsed_records


def generate_roster_template_xlsx() -> bytes:
    """Generate a styled Excel (.xlsx) template for bulk employee upload."""
    wb = openpyxl.Workbook()
    ws: Any = wb.active
    assert ws is not None
    ws.title = "Audixa Employee Roster"

    # Color tokens matching brand palette
    brand_brown = "1F0E06"
    light_sage = "EBF1EE"
    accent_green = "2C8449"
    text_dark = "1C1917"
    border_gray = "D6D3D1"

    # Styles
    title_font = Font(name="Calibri", size=14, bold=True, color=brand_brown)
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    header_fill = PatternFill(start_color=brand_brown, end_color=brand_brown, fill_type="solid")
    example_fill = PatternFill(start_color="F8FAF9", end_color="F8FAF9", fill_type="solid")
    
    thin_border = Border(
        left=Side(style="thin", color=border_gray),
        right=Side(style="thin", color=border_gray),
        top=Side(style="thin", color=border_gray),
        bottom=Side(style="thin", color=border_gray),
    )

    # Title & Instructions
    ws.merge_cells("A1:F1")
    title_cell = ws["A1"]
    title_cell.value = "Audixa Enterprise Employee Directory & Roster Template"
    title_cell.font = title_font
    title_cell.alignment = Alignment(vertical="center")
    ws.row_dimensions[1].height = 28

    ws.merge_cells("A2:F2")
    info_cell = ws["A2"]
    info_cell.value = (
        "Note: Employees listed below are automatically approved upon registration. "
        "Allowed roles: employee, manager, finance, admin."
    )
    info_cell.font = Font(name="Calibri", size=9, italic=True, color="666666")
    info_cell.alignment = Alignment(vertical="center")
    ws.row_dimensions[2].height = 18

    # Headers
    headers = [
        "Employee ID",
        "Full Name",
        "Email Address",
        "Role",
        "Department",
        "Temporary Password (Optional)",
    ]

    ws.row_dimensions[4].height = 24
    for col_num, header in enumerate(headers, 1):
        cell = ws.cell(row=4, column=col_num)
        cell.value = header
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = thin_border

    # Sample rows
    samples = [
        ("EMP-1001", "Aarav Patel", "aarav.patel@acme.com", "employee", "Engineering", "Welcome@2026"),
        ("EMP-1002", "Priya Sharma", "priya.sharma@acme.com", "manager", "Operations", "Welcome@2026"),
        ("EMP-1003", "Rohan Verma", "rohan.verma@acme.com", "finance", "Finance & Accounts", "Welcome@2026"),
        ("EMP-1004", "Neha Iyer", "neha.iyer@acme.com", "employee", "Marketing", "Welcome@2026"),
        ("EMP-1005", "Vikram Malhotra", "vikram.m@acme.com", "manager", "Sales", "Welcome@2026"),
    ]

    for row_idx, sample in enumerate(samples, start=5):
        ws.row_dimensions[row_idx].height = 20
        for col_idx, val in enumerate(sample, start=1):
            cell = ws.cell(row=row_idx, column=col_idx)
            cell.value = val
            cell.font = Font(name="Calibri", size=10, color=text_dark)
            cell.fill = example_fill
            cell.border = thin_border
            if col_idx in (1, 4):
                cell.alignment = Alignment(horizontal="center", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")

    # Column auto-width adjustment
    column_widths = [16, 24, 30, 16, 22, 32]
    for i, w in enumerate(column_widths, 1):
        col_letter = get_column_letter(i)
        ws.column_dimensions[col_letter].width = w

    output = io.BytesIO()
    wb.save(output)
    return output.getvalue()
