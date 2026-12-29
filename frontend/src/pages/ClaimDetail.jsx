import { useState, useEffect } from "react"
import axios from "axios"
import {
  FileText, ScanLine, ChartNoAxesColumn, CalendarDays, Receipt,
  Sparkles, AlertTriangle, CheckCircle2, ShieldAlert, ArrowRight,
  Info, X, ChevronRight, Check, Trash2
} from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, primaryBtnStyle, R, S, money } from "../theme/tokens"
import { toast } from "../lib/toast"
import { canDeleteClaim, getClaimDisplayName, isClaimDraft, normalizeStatus } from "../lib/format"
import { StatusBadge, ConfirmDialog } from "../components/ui"
import AddExpenseModal from "../pages/AddExpenseModal"

function ClaimDetail({ claim, setPage, profile, isMobile = false }) {
  const [expenses, setExpenses] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAddExpense, setShowAddExpense] = useState(false)
  const [addExpenseMode, setAddExpenseMode] = useState("manual")
  const [showDropdown, setShowDropdown] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [currentClaim, setCurrentClaim] = useState(claim)

  // Smart Submit Pre-check (§4 Step 2)
  const [precheck, setPrecheck] = useState(null)
  const [checkingPrecheck, setCheckingPrecheck] = useState(false)
  const [deletingClaim, setDeletingClaim] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [actionError, setActionError] = useState("")

  // Explainability Record Drawer (§6.5)
  const [auditModalOpen, setAuditModalOpen] = useState(false)
  const [selectedAuditExp, setSelectedAuditExp] = useState(null)
  const [auditRecord, setAuditRecord] = useState(null)
  const [loadingAudit, setLoadingAudit] = useState(false)

  const loadExpenses = async () => {
    try {
      const token = await getToken()
      const r = await axios.get(`${API}/expenses?claim_id=${claim.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const items = r.data.expenses || []
      setExpenses(items)

      // Run precheck if in Draft mode and has expenses
      if (isClaimDraft(currentClaim) && items.length > 0) {
        runPrecheck()
      }
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  const runPrecheck = async () => {
    setCheckingPrecheck(true)
    try {
      const token = await getToken()
      const res = await axios.post(`${API}/claims/${claim.id}/precheck`, {}, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      setPrecheck(res.data)
    } catch (e) {
      console.warn("Precheck failed:", e)
    }
    setCheckingPrecheck(false)
  }

  useEffect(() => { loadExpenses() }, [claim.id])

  const openReceipt = async (expenseId) => {
    const tab = window.open("", "_blank", "noopener,noreferrer")
    try {
      const token = await getToken()
      const res = await axios.get(`${API}/receipts/${expenseId}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      if (tab) tab.location = res.data.url
      else window.location.href = res.data.url
    } catch (e) {
      const detail = e.response?.data?.detail || "Could not open that receipt."
      if (tab) {
        tab.document.title = "Receipt unavailable"
        tab.document.body.textContent = detail
      } else {
        toast.error(detail)
      }
    }
  }

  const openAuditExplain = async (exp) => {
    setSelectedAuditExp(exp)
    setAuditModalOpen(true)
    setLoadingAudit(true)
    setAuditRecord(null)
    try {
      const token = await getToken()
      const res = await axios.get(`${API}/expenses/${exp.id}/audit`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      const auditPayload = res.data?.audit || res.data || {}
      setAuditRecord({
        ...auditPayload,
        ...res.data,
        ...auditPayload,
        risk_score: auditPayload.risk_score ?? exp.risk_score ?? 0,
        risk_band: auditPayload.risk_band ?? exp.risk_level ?? "Low",
        rules_evaluated: auditPayload.rule_results || auditPayload.rules_evaluated || [],
        rule_results: auditPayload.rule_results || auditPayload.rules_evaluated || [],
        signals: auditPayload.signals || [],
        gst: auditPayload.gst || exp.gst,
        line_items: auditPayload.line_items || exp.line_items || [],
        has_alcohol: Boolean(auditPayload.has_alcohol ?? exp.has_alcohol),
      })
    } catch (e) {
      console.error("Could not fetch audit record:", e)
      setAuditRecord({
        risk_score: exp.risk_score ?? 0,
        risk_band: exp.risk_level ?? "Low",
        policy_version: 1,
        rules_evaluated: [],
        rule_results: [],
        signals: [],
        gst: exp.gst,
        line_items: exp.line_items || [],
        has_alcohol: Boolean(exp.has_alcohol),
      })
    }
    setLoadingAudit(false)
  }

  const claimCurrency = profile?.company_currency || currentClaim.currency || ""
  const total = expenses.reduce((s, e) => s + parseFloat((e.base_currency === claimCurrency ? e.amount_base : null) ?? e.amount ?? 0), 0)
  const pick = (...vals) => vals.find(v => v !== undefined && v !== null && String(v).trim() !== "")

  const normalizedExpenses = expenses.map(exp => {
    const normalizedStatus = normalizeStatus(exp.status)
    const hasReceipt = Boolean(pick(exp.receipt_url, exp.image_url))

    return {
      ...exp,
      normalizedStatus,
      displayType: pick(exp.expense_type, exp.category, "Other"),
      displayDate: pick(exp.transaction_date, exp.date, exp.created_at?.split("T")?.[0], "—"),
      displayVendor: pick(exp.vendor_name, exp.merchant_name, "—"),
      displayCity: pick(exp.city, "—"),
      displayPayment: pick(exp.payment_type, "—"),
      displayPurpose: pick(exp.business_purpose, currentClaim.purpose, "—"),
      displayAmount: parseFloat(exp.amount || 0).toFixed(2),
      auditReason: pick(
        exp.reason,
        normalizedStatus === "Approved"
          ? "Passed deterministic rules check."
          : normalizedStatus === "Draft"
            ? "Ready to submit for approval."
            : "Potential policy exception flagged."
      ),
      policyNote: pick(exp.policy_snippet, "Evaluated against compiled policy."),
      hasReceipt,
    }
  })

  const handleAddExpense = (exp) => {
    setExpenses(p => [...p, exp])
    setShowAddExpense(false)
    toast.success("Expense added to claim")
    runPrecheck()
  }

  const handleSubmitClaim = async () => {
    setSubmitting(true)
    setActionError("")
    try {
      const token = await getToken()
      const res = await axios.post(`${API}/claims/${claim.id}/submit`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      })
      setCurrentClaim(res.data.claim)
      setPrecheck(null)
      toast.success("Claim submitted")
      loadExpenses()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Submission failed.")
    }
    setSubmitting(false)
  }

  const isDraft = isClaimDraft(currentClaim)
  const deletable = canDeleteClaim(currentClaim)

  const handleDeleteClaim = async () => {
    setDeletingClaim(true)
    setActionError("")
    try {
      const token = await getToken()
      await axios.delete(`${API}/claims/${claim.id}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      setConfirmDeleteOpen(false)
      toast.success(isDraft ? "Draft deleted" : "Claim deleted")
      setPage("claims")
    } catch (e) {
      setConfirmDeleteOpen(false)
      toast.error(e.response?.data?.detail || "Could not delete this claim.")
    }
    setDeletingClaim(false)
  }

  return (
    <div style={{ padding: isMobile ? "16px 14px" : "28px 32px", maxWidth: 1100, margin: "0 auto" }}>
      <ConfirmDialog
        open={confirmDeleteOpen}
        title={isDraft ? "Delete this draft claim?" : "Delete this applied claim?"}
        message={
          isDraft
            ? "All attached expenses will return to your unfiled expenses so nothing is lost."
            : "This claim will be permanently removed and any attached expenses will return to your unfiled expenses."
        }
        confirmLabel={isDraft ? "Delete Draft" : "Delete Claim"}
        loading={deletingClaim}
        onConfirm={handleDeleteClaim}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
      {showAddExpense && (
        <AddExpenseModal
          claimId={claim.id}
          profile={profile}
          onClose={() => setShowAddExpense(false)}
          onAdd={handleAddExpense}
        />
      )}

      {/* Breadcrumb */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 20, fontSize: 13, color: THEME.textSecond }}>
        <button onClick={() => setPage("claims")} style={{ background: "none", border: "none", cursor: "pointer", color: THEME.blue, fontSize: 13, padding: 0 }}>
          Expense Claims
        </button>
        <span>›</span>
        <span style={{ color: THEME.textPrimary, fontWeight: 500 }}>{getClaimDisplayName(currentClaim)}</span>
      </div>

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: THEME.textPrimary }}>{getClaimDisplayName(currentClaim)}</h1>
            <StatusBadge status={currentClaim.status} />
            {currentClaim.current_lane && (
              <span style={{
                fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: R.pill,
                background: currentClaim.current_lane === "auto" ? "#ecfdf5" : (currentClaim.current_lane === "finance" ? "#fef2f2" : "#fffbeb"),
                color: currentClaim.current_lane === "auto" ? "#065f46" : (currentClaim.current_lane === "finance" ? "#991b1b" : "#92400e"),
                border: `1px solid ${currentClaim.current_lane === "auto" ? "#a7f3d0" : (currentClaim.current_lane === "finance" ? "#fecaca" : "#fde68a")}`
              }}>
                {currentClaim.current_lane.toUpperCase()} LANE
              </span>
            )}
          </div>
          <div style={{ fontSize: 13, color: THEME.textSecond }}>
            {currentClaim.entity} {currentClaim.department ? `· ${currentClaim.department}` : ""}
            {currentClaim.cost_center ? ` · ${currentClaim.cost_center}` : ""}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {isDraft && (
            <div style={{ position: "relative" }}>
              <button
                onClick={() => setShowDropdown(p => !p)}
                style={{
                  padding: "9px 16px", background: THEME.surface, border: `1px solid ${THEME.border}`,
                  borderRadius: 8, fontSize: 13, cursor: "pointer", color: THEME.textPrimary,
                  fontWeight: 500, display: "flex", alignItems: "center", gap: 6
                }}
              >
                + Add Expense ▾
              </button>
              {showDropdown && (
                <div style={{
                  position: "absolute", top: "calc(100% + 4px)", right: 0, background: THEME.surface,
                  border: `1px solid ${THEME.border}`, borderRadius: 8, boxShadow: "0 8px 24px rgba(17,24,39,0.08)",
                  width: 200, zIndex: 100, overflow: "hidden"
                }}>
                  {[
                    [ScanLine, "Scan Receipt", "scan"],
                    [FileText, "Manual Entry", "manual"],
                    [Receipt, "Available Expenses", "available"]
                  ].map(([MenuIcon, label, mode]) => (
                    <button key={mode} onClick={() => { setAddExpenseMode(mode); setShowAddExpense(true); setShowDropdown(false) }}
                      style={{ width: "100%", padding: "10px 14px", background: "none", border: "none", textAlign: "left", cursor: "pointer", fontSize: 13, display: "flex", alignItems: "center", gap: 8, borderBottom: `1px solid ${THEME.border}`, color: THEME.textPrimary }}
                      onMouseEnter={e => e.currentTarget.style.background = THEME.surfaceAlt}
                      onMouseLeave={e => e.currentTarget.style.background = "none"}
                    >
                      <MenuIcon size={14} strokeWidth={1.8} color={THEME.textSecond} />{label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {deletable && (
            <button
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deletingClaim || submitting}
              style={{
                padding: "9px 14px",
                background: "transparent",
                color: THEME.red,
                border: `1px solid ${THEME.border}`,
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
              title="Delete claim and detach all expenses back to unfiled"
            >
              <Trash2 size={14} />
              {deletingClaim ? "Deleting…" : (isDraft ? "Delete Draft" : "Delete Claim")}
            </button>
          )}

          {isDraft && (
            <button
              onClick={handleSubmitClaim}
              disabled={submitting || deletingClaim || expenses.length === 0 || (precheck && !precheck.can_submit)}
              style={{
                padding: "9px 18px",
                ...primaryBtnStyle(submitting || deletingClaim || expenses.length === 0 || (precheck && !precheck.can_submit)),
                color: (expenses.length === 0 || (precheck && !precheck.can_submit)) ? THEME.textMuted : "#000",
                border: "none", borderRadius: 8, fontSize: 13, fontWeight: 600,
                cursor: (expenses.length === 0 || (precheck && !precheck.can_submit)) ? "not-allowed" : "pointer"
              }}
            >
              {submitting ? "Submitting…" : "Submit Claim"}
            </button>
          )}
        </div>
      </div>



      {/* Smart Pre-Submit Audit Banner (§4 Step 2) */}
      {isDraft && precheck && (
        <div style={{
          background: precheck.is_auto_approvable ? "#ecfdf5" : (precheck.can_submit ? "#fffbeb" : "#fef2f2"),
          border: `1px solid ${precheck.is_auto_approvable ? "#a7f3d0" : (precheck.can_submit ? "#fde68a" : "#fecaca")}`,
          borderRadius: 10, padding: "14px 18px", marginBottom: 20
        }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {precheck.is_auto_approvable ? (
                <CheckCircle2 size={18} color="#065f46" />
              ) : (
                <AlertTriangle size={18} color={precheck.can_submit ? "#92400e" : "#991b1b"} />
              )}
              <span style={{ fontSize: 13, fontWeight: 700, color: precheck.is_auto_approvable ? "#065f46" : (precheck.can_submit ? "#92400e" : "#991b1b") }}>
                Pre-Submit Check: {precheck.can_submit === false
                  ? "Submission Blocked — Policy Violation"
                  : precheck.is_auto_approvable
                    ? "Fast Lane · Touchless Auto-Approval Predicted"
                    : `Predicted Route: ${String(precheck.predicted_lane || "manager").toUpperCase()} Review`}
              </span>
            </div>
            <span style={{ fontSize: 12, fontWeight: 600, color: THEME.textSecond }}>
              Total: {claimCurrency ? `${claimCurrency} ` : ""}{Number(precheck.claim_total_inr ?? precheck.total_inr ?? total).toLocaleString()} · Risk: {precheck.risk_band} ({precheck.risk_score ?? precheck.max_risk_score ?? 0}/100)
            </span>
          </div>

          {precheck.warnings?.length > 0 && (
            <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
              {precheck.warnings.map((w, idx) => {
                const text = typeof w === "string"
                  ? w
                  : `${w?.title ? `${w.title}: ` : ""}${w?.message || w?.category || ""}`
                return (
                  <div key={idx} style={{ fontSize: 12, color: "#78350f", display: "flex", alignItems: "center", gap: 6 }}>
                    <span>⚠️</span>
                    <span>{text}</span>
                  </div>
                )
              })}
            </div>
          )}

          {precheck.fix_its?.length > 0 && (
            <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: THEME.textPrimary, textTransform: "uppercase" }}>
                Suggested Fixes:
              </span>
              {precheck.fix_its.map((fix, idx) => {
                const label = typeof fix === "string" ? fix : (fix?.label || fix?.action || "")
                return (
                  <span key={idx} style={{
                    fontSize: 11, fontWeight: 600, padding: "3px 8px", borderRadius: R.pill,
                    background: THEME.surface, border: `1px solid ${THEME.border}`, color: THEME.textPrimary
                  }}>
                    💡 {label}
                  </span>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Summary boxes */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 24 }}>
        {[
          { label: "Total Amount", value: `${claimCurrency ? claimCurrency + " " : ""}${total.toFixed(2)}`, Icon: ChartNoAxesColumn },
          { label: "Expenses", value: `${expenses.length} item${expenses.length !== 1 ? "s" : ""}`, Icon: Receipt },
          { label: "Status", value: currentClaim.status || "Draft", Icon: CalendarDays },
        ].map(s => (
          <div key={s.label} style={{ background: "linear-gradient(135deg, #ffffff 0%, #f6f7f9 100%)", borderRadius: 10, padding: "16px 18px", boxShadow: "0 1px 3px rgba(17,24,39,0.06)", border: `1px solid ${THEME.border}`, display: "flex", alignItems: "center", gap: 12 }}>
            <s.Icon size={20} strokeWidth={1.6} color={THEME.accent} />
            <div>
              <div style={{ fontSize: 11, color: THEME.textMuted }}>{s.label}</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: THEME.textPrimary }}>{s.value}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Expenses table */}
      <div style={{ background: "linear-gradient(135deg, #ffffff 0%, #f6f7f9 100%)", borderRadius: 12, boxShadow: "0 1px 3px rgba(17,24,39,0.06)", border: `1px solid ${THEME.border}`, overflow: "hidden" }}>
        <div style={{ padding: "14px 20px", borderBottom: `1px solid ${THEME.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: THEME.textPrimary }}>Expense Items</div>
          <div style={{ fontSize: 13, fontWeight: 600, color: THEME.blue }}>{claimCurrency ? `${claimCurrency} ` : ""}{total.toFixed(2)} total</div>
        </div>

        {loading ? (
          <div style={{ padding: 32, textAlign: "center", color: "#6b7280" }}>Loading expenses...</div>
        ) : normalizedExpenses.length === 0 ? (
          <div style={{ padding: 64, textAlign: "center" }}>
            <div style={{ marginBottom: 10, display: "flex", justifyContent: "center" }}><Receipt size={34} strokeWidth={1.3} color={THEME.textMuted} /></div>
            <div style={{ fontSize: 14, fontWeight: 600, color: THEME.textPrimary, marginBottom: 4 }}>No expenses added yet</div>
            <div style={{ fontSize: 13, color: THEME.textMuted, marginBottom: 20 }}>Add expenses to this claim using the button above</div>
            <button onClick={() => setShowAddExpense(true)} style={{
              padding: "9px 18px", fontSize: 13, fontWeight: 700,
              ...primaryBtnStyle(false)
            }}>+ Add Expense</button>
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ background: THEME.surfaceAlt }}>
                {["Type", "Date", "Vendor", "City", "Amount", "Status", "Audit & Evidence"].map(h => (
                  <th key={h} style={{ padding: "9px 14px", textAlign: "left", fontSize: 11, fontWeight: 600, color: THEME.textSecond, borderBottom: `1px solid ${THEME.border}` }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {normalizedExpenses.map(exp => (
                <tr key={exp.id} style={{ borderBottom: `1px solid ${THEME.border}` }}>
                  <td style={{ padding: "12px 14px", fontSize: 13, fontWeight: 500, color: THEME.textPrimary }}>
                    {exp.displayType}
                    <div style={{ fontSize: 11, color: THEME.textMuted }}>{exp.displayPurpose}</div>
                  </td>
                  <td style={{ padding: "12px 14px", fontSize: 13, color: THEME.textSecond }}>{exp.displayDate}</td>
                  <td style={{ padding: "12px 14px", fontSize: 13, color: THEME.textPrimary }}>{exp.displayVendor}</td>
                  <td style={{ padding: "12px 14px", fontSize: 13, color: THEME.textSecond }}>{exp.displayCity}</td>
                  <td style={{ padding: "12px 14px", fontSize: 13, fontWeight: 600 }}>
                    {exp.currency || claimCurrency} {exp.displayAmount}
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <StatusBadge
                      status={exp.normalizedStatus}
                      label={
                        isDraft && ["Draft", "Approved"].includes(exp.normalizedStatus)
                          ? "Ready to file"
                          : undefined
                      }
                    />
                  </td>
                  <td style={{ padding: "12px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <button
                        onClick={() => openAuditExplain(exp)}
                        style={{
                          display: "inline-flex", alignItems: "center", gap: 4,
                          background: THEME.surface, border: `1px solid ${THEME.border}`,
                          borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 600,
                          cursor: "pointer", color: THEME.accent
                        }}
                      >
                        <Sparkles size={12} /> Explain Audit
                      </button>

                      {exp.hasReceipt ? (
                        <button
                          onClick={() => openReceipt(exp.id)}
                          style={{
                            fontSize: 11, color: THEME.blue, background: "none", border: "none",
                            padding: 0, cursor: "pointer", textDecoration: "underline"
                          }}
                        >
                          Receipt
                        </button>
                      ) : (
                        <span style={{ fontSize: 11, color: THEME.textMuted }}>No receipt</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Explainability Audit Modal (§6.5) */}
      {auditModalOpen && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(31, 14, 6, 0.45)",
          backdropFilter: "blur(4px)", zIndex: 1200, display: "flex",
          alignItems: "center", justifyContent: "center", padding: 20
        }}>
          <div style={{
            background: THEME.surface, borderRadius: R.md, width: "100%", maxWidth: 640,
            border: `1px solid ${THEME.border}`, padding: 24, boxShadow: "0 16px 40px rgba(0,0,0,0.18)",
            maxHeight: "85vh", overflowY: "auto"
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Sparkles size={18} color={THEME.accent} />
                <h3 style={{ margin: 0, fontSize: 18, color: THEME.textPrimary, fontWeight: 700 }}>
                  Audit Explainability Record
                </h3>
              </div>
              <button onClick={() => setAuditModalOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", color: THEME.textMuted }}>
                <X size={18} />
              </button>
            </div>

            {loadingAudit ? (
              <div style={{ padding: 32, textAlign: "center", color: THEME.textSecond }}>
                Loading explainability details…
              </div>
            ) : !auditRecord ? (
              <div style={{ padding: 24, textAlign: "center", color: THEME.textMuted }}>
                No explainability record available for this expense yet.
              </div>
            ) : (() => {
                const record = auditRecord?.audit ? { ...auditRecord.audit, ...auditRecord } : (auditRecord || {})
                const riskScore = record.risk_score ?? selectedAuditExp?.risk_score ?? 0
                const riskBand = record.risk_band ?? selectedAuditExp?.risk_level ?? "Low"
                const policyVersion = record.policy_version || 1
                const rawRules = (record.rule_results?.length ? record.rule_results : record.rules_evaluated) || []
                const rules = rawRules.map((r, i) => {
                  if (typeof r === "string") return { rule_id: r, passed: true, message: "Passed policy validation." }
                  return {
                    rule_id: r.rule_id || r.rule_key || `Rule #${i + 1}`,
                    passed: r.passed !== false,
                    message: r.message || r.detail || r.reason || (r.passed !== false ? "Passed policy validation." : "Policy constraint exceeded."),
                    clause: r.clause || r.source_clause,
                  }
                })
                const lineItems = record.line_items || selectedAuditExp?.line_items || []

                return (
                  <div>
                    {/* Risk Banner */}
                    <div style={{
                      display: "flex", justifyContent: "space-between", alignItems: "center",
                      background: riskBand === "Low" ? "#ecfdf5" : (riskBand === "Medium" ? "#fffbeb" : "#fef2f2"),
                      border: `1px solid ${riskBand === "Low" ? "#a7f3d0" : (riskBand === "Medium" ? "#fde68a" : "#fecaca")}`,
                      borderRadius: R.sm, padding: "12px 16px", marginBottom: 16
                    }}>
                      <div>
                        <div style={{ fontSize: 11, textTransform: "uppercase", fontWeight: 700, color: THEME.textSecond }}>
                          Risk Score Breakdown
                        </div>
                        <div style={{ fontSize: 18, fontWeight: 700, color: THEME.textPrimary }}>
                          {riskScore} / 100 ({riskBand} Risk)
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 11, color: THEME.textMuted }}>Policy Version</div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>v{policyVersion} (Compiled)</div>
                      </div>
                    </div>

                    {/* Extracted Line Items & Alcohol Analysis */}
                    {lineItems.length > 0 && (
                      <div style={{ marginBottom: 16 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span>Scanned Line Items ({lineItems.length})</span>
                          {record.has_alcohol && (
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#b91c1c", background: "#fef2f2", padding: "2px 8px", borderRadius: R.pill, border: "1px solid #fecaca" }}>
                              🍷 Alcohol Spend Detected
                            </span>
                          )}
                        </div>
                        <div style={{ background: "#f8fafc", borderRadius: R.sm, border: `1px solid ${THEME.border}`, overflow: "hidden" }}>
                          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                            <tbody>
                              {lineItems.map((item, idx) => (
                                <tr key={idx} style={{ borderBottom: idx < lineItems.length - 1 ? `1px solid ${THEME.border}` : "none" }}>
                                  <td style={{ padding: "8px 12px", color: THEME.textPrimary, display: "flex", alignItems: "center", gap: 6 }}>
                                    {item.is_alcohol && <span title="Alcoholic beverage">🍷</span>}
                                    <span style={{ fontWeight: item.is_alcohol ? 600 : 400, color: item.is_alcohol ? "#b91c1c" : THEME.textPrimary }}>
                                      {item.description || "Item"}
                                    </span>
                                  </td>
                                  <td style={{ padding: "8px 12px", textAlign: "right", fontWeight: 600, color: THEME.textPrimary }}>
                                    {item.amount != null ? `${selectedAuditExp?.currency || claimCurrency} ${item.amount}` : "—"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Compiled Rules Evaluated */}
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, marginBottom: 8 }}>
                        Compiled Rules Evaluated ({rules.length})
                      </div>
                      <div style={{ display: "grid", gap: 6 }}>
                        {rules.map((rule, idx) => (
                          <div key={idx} style={{
                            background: rule.passed ? "#f8fafc" : "#fffbeb",
                            border: `1px solid ${rule.passed ? THEME.border : "#fde68a"}`,
                            borderRadius: R.sm, padding: "10px 12px", display: "flex", justifyContent: "space-between", alignItems: "center"
                          }}>
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 600, color: THEME.textPrimary }}>
                                {rule.rule_id}
                              </div>
                              <div style={{ fontSize: 11, color: THEME.textSecond, marginTop: 2 }}>
                                {rule.message}
                              </div>
                              {rule.clause && rule.clause !== rule.message && (
                                <div style={{ fontSize: 10, color: THEME.textMuted, marginTop: 2, fontStyle: "italic" }}>
                                  {rule.clause}
                                </div>
                              )}
                            </div>
                            <span style={{
                              fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: R.pill,
                              background: rule.passed ? "#ecfdf5" : "#fef2f2",
                              color: rule.passed ? "#065f46" : "#991b1b",
                              marginLeft: 10, flexShrink: 0
                            }}>
                              {rule.passed ? "PASS" : "FLAG"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                {/* Fraud & Anomaly Signals */}
                {record.signals?.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, marginBottom: 8 }}>
                      Fraud & Anomaly Signals
                    </div>
                    <div style={{ display: "grid", gap: 6 }}>
                      {record.signals.map((sig, idx) => (
                        <div key={idx} style={{
                          fontSize: 12, padding: "8px 12px", background: "#f8fafc",
                          borderRadius: R.sm, border: `1px solid ${THEME.border}`,
                          display: "flex", justifyContent: "space-between"
                        }}>
                          <span>{sig.name || sig.description}</span>
                          <span style={{ fontWeight: 600, color: sig.points > 0 ? THEME.amber : THEME.green }}>
                            +{sig.points} pts
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* India GST & Tax Invoice Compliance */}
                {record.gst && (
                  <div style={{
                    background: "#f0fdf4", border: "1px solid #bbf7d0",
                    borderRadius: R.sm, padding: "12px 14px"
                  }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#166534", marginBottom: 4 }}>
                      🇮🇳 India GST & Input Tax Credit (ITC)
                    </div>
                    <div style={{ fontSize: 12, color: "#15803d" }}>
                      Supplier GSTIN: <strong>{record.gst?.supplier_gstin || "—"}</strong> ·
                      ITC Status: <strong>{record.gst?.itc_eligible ? "Eligible for Tax Credit" : "Not eligible / Incomplete"}</strong>
                    </div>
                  </div>
                )}
              </div>
            )
          })()}
          </div>
        </div>
      )}
    </div>
  )
}

export default ClaimDetail
