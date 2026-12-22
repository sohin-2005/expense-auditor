import { useState, useRef, useEffect } from "react"
import axios from "axios"
import { ScanLine, Upload, X, FileText, Sparkles } from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, R, S, SHADOW, primaryBtnStyle } from "../theme/tokens"
import { toast } from "../lib/toast"
import { Button, Input } from "../components/ui"

export default function ScanReceiptModal({
  profile,
  defaultTarget = "claim", // "claim" | "unfiled"
  onClose,
  onComplete,
}) {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [purpose, setPurpose] = useState("")
  const [target, setTarget] = useState(defaultTarget)
  const [claimTitle, setClaimTitle] = useState(
    `Receipt Claim - ${new Date().toISOString().split("T")[0]}`
  )
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState("")
  const fileRef = useRef()

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !scanning) onClose?.()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [scanning, onClose])

  const onFilePick = (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    setFile(f)
    setError("")
    if (f.type?.startsWith("image/")) {
      setPreview(URL.createObjectURL(f))
    } else {
      setPreview(null)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!file) {
      setError("Please select a receipt image or PDF.")
      return
    }
    if (!purpose.trim()) {
      setError("Please enter a short business purpose.")
      return
    }
    setScanning(true)
    setError("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      let createdClaim = null

      if (target === "claim") {
        const claimForm = new FormData()
        claimForm.append(
          "report_name",
          claimTitle.trim() || `Receipt Claim - ${new Date().toISOString().split("T")[0]}`
        )
        claimForm.append("entity", profile?.company_name || profile?.company_id || "Default")
        claimForm.append("employee_name", profile?.full_name || "")
        claimForm.append("company_id", profile?.company_id || "default")
        const claimRes = await axios.post(`${API}/claims`, claimForm, {
          headers,
          timeout: API_TIMEOUT_MS,
        })
        createdClaim = claimRes.data?.claim || null
      }

      const fd = new FormData()
      fd.append("file", file)
      fd.append("business_purpose", purpose.trim())
      fd.append("employee_name", profile?.full_name || "")
      fd.append("company_id", profile?.company_id || "default")
      fd.append("claim_id", createdClaim?.id || "")

      const res = await axios.post(`${API}/extract-receipt`, fd, {
        headers,
        timeout: API_TIMEOUT_MS * 2,
      })

      toast.success(
        createdClaim
          ? "Receipt scanned & claim created"
          : "Receipt scanned & saved to unfiled expenses"
      )
      onComplete?.({
        expense: res.data?.data,
        claim: createdClaim,
      })
    } catch (err) {
      const msg = err.response?.data?.detail || "Could not process that receipt."
      setError(msg)
      toast.error(msg)
    }
    setScanning(false)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-receipt-title"
      onClick={() => { if (!scanning) onClose?.() }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(31, 14, 6, 0.42)",
        backdropFilter: "blur(3px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: S.md,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 520,
          maxHeight: "90vh",
          overflowY: "auto",
          background: THEME.surface,
          border: `1px solid ${THEME.border}`,
          borderRadius: R.lg,
          boxShadow: SHADOW.overlay,
        }}
      >
        <div style={{
          padding: `${S.md}px ${S.lg}px`,
          borderBottom: `1px solid ${THEME.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ScanLine size={18} strokeWidth={2} color={THEME.accent} />
            <h2 id="scan-receipt-title" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: THEME.textPrimary }}>
              Scan Receipt
            </h2>
          </div>
          <button
            type="button"
            disabled={scanning}
            onClick={onClose}
            aria-label="Close"
            style={{
              background: "none",
              border: "none",
              cursor: scanning ? "not-allowed" : "pointer",
              color: THEME.textMuted,
              padding: 4,
              display: "inline-flex",
            }}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: S.lg }}>
          <div
            onClick={() => !scanning && fileRef.current?.click()}
            style={{
              border: `2px dashed ${THEME.border}`,
              borderRadius: R.md,
              padding: "24px 16px",
              textAlign: "center",
              cursor: scanning ? "not-allowed" : "pointer",
              background: THEME.surfaceAlt,
              marginBottom: S.md,
            }}
          >
            {preview ? (
              <img
                src={preview}
                alt="Receipt preview"
                style={{ maxHeight: 180, borderRadius: R.sm, maxWidth: "100%", objectFit: "contain" }}
              />
            ) : file ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, color: THEME.blue, fontSize: 13, fontWeight: 600 }}>
                <FileText size={18} />
                <span>{file.name}</span>
              </div>
            ) : (
              <div>
                <Upload size={24} strokeWidth={1.6} color={THEME.textMuted} style={{ marginBottom: 8 }} />
                <div style={{ fontSize: 13, fontWeight: 600, color: THEME.textPrimary }}>
                  Click to upload receipt
                </div>
                <div style={{ fontSize: 11.5, color: THEME.textMuted, marginTop: 4 }}>
                  Supports JPG, PNG, and PDF receipts
                </div>
              </div>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,.pdf"
            onChange={onFilePick}
            style={{ display: "none" }}
          />

          <Input
            label="Business purpose"
            required
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="e.g. Client flight BLR-BOM, team dinner"
          />

          <div style={{ marginBottom: S.md }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: THEME.textSecond, marginBottom: 6 }}>
              Save scanned receipt to
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {[
                { id: "claim", label: "New Draft Claim" },
                { id: "unfiled", label: "Unfiled Expenses" },
              ].map((opt) => {
                const active = target === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTarget(opt.id)}
                    style={{
                      padding: "8px 12px",
                      borderRadius: R.sm,
                      fontSize: 12.5,
                      fontWeight: active ? 700 : 500,
                      cursor: "pointer",
                      border: `1px solid ${active ? THEME.accent : THEME.border}`,
                      background: active ? THEME.accentDim : THEME.surface,
                      color: active ? THEME.accent : THEME.textSecond,
                    }}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {target === "claim" && (
            <Input
              label="Claim title"
              value={claimTitle}
              onChange={(e) => setClaimTitle(e.target.value)}
              placeholder="Receipt Claim"
            />
          )}

          {error && (
            <div style={{
              marginBottom: S.md,
              padding: "9px 12px",
              borderRadius: R.sm,
              background: THEME.redDim,
              color: THEME.red,
              fontSize: 12.5,
              fontWeight: 500,
            }}>
              {error}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: S.sm, marginTop: S.md }}>
            <Button type="button" variant="secondary" disabled={scanning} onClick={onClose}>
              Cancel
            </Button>
            <button
              type="submit"
              disabled={scanning}
              style={{
                ...primaryBtnStyle(scanning),
                padding: "9px 16px",
                fontSize: 13,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Sparkles size={14} />
              {scanning ? "Scanning & auditing…" : "Scan & Extract"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
