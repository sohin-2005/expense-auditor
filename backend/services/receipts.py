import hashlib
import io
import logging
from pathlib import Path
from typing import Optional, Tuple
import uuid

from PIL import Image
import PyPDF2

from config import LEGACY_UPLOAD_PREFIX, UPLOAD_DIR
from db import db

logger = logging.getLogger(__name__)


# ───────────────── RECEIPT FINGERPRINTING & HASHING ─────────────────


def compute_file_sha256(content: bytes) -> str:
    """Compute SHA-256 checksum of raw file bytes for instant exact duplicate detection."""
    return hashlib.sha256(content).hexdigest()


def compute_image_dhash(content: bytes) -> Optional[str]:
    """Compute 64-bit difference hash (dHash) for perceptual image match across crops/rotations.
    
    Resizes image to 9x8 grayscale, compares adjacent horizontal pixel intensities,
    and returns 16-character hexadecimal string representing the 64-bit visual hash.
    """
    try:
        img = Image.open(io.BytesIO(content)).convert("L").resize((9, 8), Image.Resampling.LANCZOS)
        diff = []
        for row in range(8):
            for col in range(8):
                p1 = float(img.getpixel((col, row)))  # type: ignore
                p2 = float(img.getpixel((col + 1, row)))  # type: ignore
                diff.append(p1 > p2)
        
        # Convert 64 boolean bits to hexadecimal
        val = 0
        for bit in diff:
            val = (val << 1) | int(bit)
        return f"{val:016x}"
    except Exception:
        # PDFs or unparseable image formats return None
        return None


def hamming_distance(hash1: str, hash2: str) -> int:
    """Calculate the Hamming distance between two 64-bit hexadecimal hashes."""
    try:
        n1 = int(hash1, 16)
        n2 = int(hash2, 16)
        xor = n1 ^ n2
        return bin(xor).count("1")
    except Exception:
        return 64


def check_receipt_duplicates(
    sha256: str,
    phash: Optional[str] = None,
    company_id: str = "default",
) -> Tuple[bool, Optional[str], Optional[str]]:
    """Check if receipt has already been submitted within the company.
    
    Returns:
        (is_duplicate, duplicate_type, existing_expense_id)
        duplicate_type is either 'exact_file_sha' or 'perceptual_hash_match'
    """
    try:
        # 1. Exact byte-level match via SHA-256 (0 cost before OCR)
        res_sha = (
            db().table("receipt_files")
            .select("expense_id")
            .eq("company_id", company_id)
            .eq("sha256", sha256)
            .limit(1)
            .execute()
        )
        if res_sha.data:
            existing_id = res_sha.data[0].get("expense_id")
            return True, "exact_file_sha", existing_id

        # 2. Perceptual image match via dHash (catches re-photographed/cropped receipts)
        if phash:
            res_phash = (
                db().table("receipt_files")
                .select("expense_id, phash")
                .eq("company_id", company_id)
                .not_.is_("phash", "null")
                .limit(100)
                .execute()
            )
            for row in (res_phash.data or []):
                saved_phash = row.get("phash")
                if saved_phash and hamming_distance(phash, saved_phash) <= 6:
                    return True, "perceptual_hash_match", row.get("expense_id")

    except Exception as e:
        logger.warning(f"Duplicate check failed: {e}", exc_info=True)

    return False, None, None


def register_receipt_file(
    expense_id: str,
    storage_path: str,
    sha256: str,
    phash: Optional[str],
    mime: str,
    size_bytes: int,
    company_id: str = "default",
) -> None:
    """Record receipt fingerprint evidence in `receipt_files`."""
    try:
        db().table("receipt_files").insert({
            "expense_id": expense_id,
            "company_id": company_id,
            "storage_path": storage_path,
            "sha256": sha256,
            "phash": phash,
            "mime": mime,
            "size_bytes": size_bytes,
        }).execute()
    except Exception as e:
        logger.error(f"Failed to register receipt file: {e}", exc_info=True)


# ───────────────── UTIL ─────────────────


def extract_text_from_pdf(pdf_bytes: bytes, max_pages: int = 40, max_chars: int = 120000):
    try:
        reader = PyPDF2.PdfReader(io.BytesIO(pdf_bytes))
        chunks = []
        for page in reader.pages[:max_pages]:
            try:
                chunks.append(page.extract_text() or "")
            except Exception:
                logger.debug("PDF page extraction failed", exc_info=True)
                chunks.append("")
        return "\n".join(chunks)[:max_chars]
    except Exception:
        logger.warning("PDF could not be parsed", exc_info=True)
        return ""


# ───────────────── RECEIPT STORAGE ─────────────────


def store_receipt(content: bytes, filename: str, mime: str) -> str:
    """Persist an uploaded receipt to local storage volume."""
    ext = Path(filename or "receipt").suffix or (".pdf" if "pdf" in (mime or "") else ".jpg")
    name = f"{uuid.uuid4()}{ext}"

    path = UPLOAD_DIR / name
    path.write_bytes(content)
    return f"{LEGACY_UPLOAD_PREFIX}{name}"


def resolve_receipt_url(stored: str) -> str | None:
    """Turn a stored reference into a URL the browser can open."""
    ref = str(stored or "").strip()
    if not ref:
        return None
    if ref.startswith("http://") or ref.startswith("https://"):
        return ref
    if ref.startswith(LEGACY_UPLOAD_PREFIX):
        return ref
    return f"{LEGACY_UPLOAD_PREFIX}{ref}"
