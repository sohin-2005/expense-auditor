import { useState, useEffect } from "react"
import axios from "axios"
import {
  CheckCircle2, XCircle, AlertTriangle, RefreshCw, ShieldCheck,
  ChevronRight, Sparkles, CornerDownLeft, HelpCircle, UserCheck, ShieldAlert, Receipt
} from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money } from "../theme/tokens"
import { toast } from "../lib/toast"
import { formatClaimDate, getClaimDisplayName, normalizeStatus } from "../lib/format"
import {
  Card, PageHeader, Button, TableWrap, Th, Td,
  EmptyState, StatusBadge, RoleBadge, Input,
} from "../components/ui"

export default function ApprovalsPage({ profile, isMobile = false }) {
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [flash, setFlash] = useState("")
  const [selected, setSelected] = useState(null)
  const [detailExpenses, setDetailExpenses] = useState([])
  const [loadingExpenses, setLoadingExpenses] = useState(false)
  const [comment, setComment] = useState("")
  const [acting, setActing] = useState("")
  const [laneFilter, setLaneFilter] = useState("all") // "all" | "manager" | "finance" | "cfo" | "sampled"

  // Info Request dialog
  const [infoQuestion, setInfoQuestion] = useState("")
  const [askingInfo, setAskingInfo] = useState(false)

  const load = async (lane = laneFilter) => {
    setLoading(true)
    setError("")
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const url = lane && lane !== "all"
        ? `${API}/approvals?lane=${lane}`
        : `${API}/approvals`
      const r = await axios.get(url, { headers, timeout: API_TIMEOUT_MS })
      setClaims(r.data.approvals || [])
    } catch (e) {
      setError(e.response?.data?.detail || "Could not load the approval queue.")
    }
    setLoading(false)
  }

  useEffect(() => { load(laneFilter) }, [laneFilter])

  const toggleSelect = async (c) => {
    if (selected?.id === c.id) {
      setSelected(null)
      setDetailExpenses([])
      setComment("")
      setAskingInfo(false)
      return
    }
    setSelected(c)
    setComment("")
    setAskingInfo(false)
    setLoadingExpenses(true)
    setDetailExpenses([])
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const r = await axios.get(`${API}/claims/${c.id}`, { headers, timeout: API_TIMEOUT_MS })
      setDetailExpenses(r.data?.expenses || [])
    } catch {
      setDetailExpenses([])
    }
    setLoadingExpenses(false)
  }

  const openReceipt = async (expenseId) => {
    const tab = window.open("", "_blank", "noopener,noreferrer")
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const r = await axios.get(`${API}/receipts/${expenseId}`, { headers, timeout: API_TIMEOUT_MS })
      if (tab) tab.location = r.data.url
      else window.location.href = r.data.url
    } catch (e) {
      const detail = e.response?.data?.detail || "Receipt unavailable."
      if (tab) {
        tab.document.title = "Receipt unavailable"
        tab.document.body.textContent = detail
      } else {
        toast.error(detail)
      }
    }
  }

  const decide = async (claim, decision) => {
    setActing(claim.id)
    setError("")
    setFlash("")
    try {
      await axios.post(`${API}/claims/${claim.id}/transition`,
        { to_state: decision, comment },
        { headers: { Authorization: `Bearer ${await getToken()}` }, timeout: API_TIMEOUT_MS })
      toast.success(`${getClaimDisplayName(claim)} moved to ${decision}.`)
      setSelected(null)
      setComment("")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not record that decision.")
    }
    setActing("")
  }

  const handleRequestInfo = async (claim) => {
    if (!infoQuestion.trim()) {
      toast.error("Please specify the question or missing document.")
      return
    }
    setActing(claim.id)
    setError("")
    setFlash("")
    try {
      await axios.post(`${API}/claims/${claim.id}/info-request`,
        { question: infoQuestion.trim() },
        { headers: { Authorization: `Bearer ${await getToken()}` }, timeout: API_TIMEOUT_MS })
      toast.success("Clarification requested")
      setSelected(null)
      setAskingInfo(false)
      setInfoQuestion("")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not request information.")
    }
    setActing("")
  }

  const value = claims.reduce((s, c) => s + Number(c.total_amount || 0), 0)
  const managerClaims = claims.filter(c => c.status === "PendingManager" || c.current_lane === "manager").length
  const financeClaims = claims.filter(c => c.status === "PendingFinance" || c.current_lane === "finance").length
  const sampledClaims = claims.filter(c => c.is_sampled).length

  return (
    <div style={{ padding: isMobile ? `${S.lg}px ${S.md}px` : `${S.xl}px ${S.xl}px`,
                  maxWidth: 1120, margin: "0 auto" }}>
      <PageHeader
        title="Approvals & Routing Queue"
        subtitle="Matrix-routed claims requiring human judgment. AI prepares an approver brief; only humans can reject or release exceptions."
        actions={
          <Button onClick={() => load(laneFilter)} disabled={loading}>
            <RefreshCw size={14} strokeWidth={1.9} /> Refresh
          </Button>
        }
      />

      {/* Multi-lane filter tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: S.lg, flexWrap: "wrap" }}>
        {[
          { id: "all", label: `All Actionable (${claims.length})` },
          { id: "manager", label: "Manager Lane" },
          { id: "finance", label: "Finance Exceptions" },
          { id: "cfo", label: "CFO / Executive Lane" },
          { id: "sampled", label: "Post-Hoc Sample (10%)" },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setLaneFilter(tab.id)}
            style={{
              padding: "7px 14px",
              borderRadius: R.sm,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              background: laneFilter === tab.id ? THEME.creole : THEME.surface,
              color: laneFilter === tab.id ? THEME.accent : THEME.textSecond,
              border: `1px solid ${laneFilter === tab.id ? THEME.creole : THEME.border}`,
              transition: "all 0.15s ease"
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Card title="Approvals Queue" pad={false}>
        {loading ? <EmptyState title="Loading the queue…" />
          : !claims.length ? (
            <EmptyState
              icon={<ShieldCheck size={26} strokeWidth={1.4} color={THEME.green} />}
              title="Nothing Waiting In This Lane"
              hint="Compliant claims within auto-approve bounds pass touchless. Exceptions route here automatically."
            />
          ) : (
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
                <thead>
                  <tr>
                    <Th>Claim</Th>
                    <Th>Employee</Th>
                    <Th>Lane & Risk</Th>
                    <Th align="right">Total</Th>
                    <Th>Submitted</Th>
                    <Th align="right">Action</Th>
                  </tr>
                </thead>
                <tbody>
                  {claims.map(c => {
                    const open = selected?.id === c.id
                    const risk = Number(c.risk_score || 0)
                    const band = c.risk_band || (risk < 25 ? "Low" : (risk < 60 ? "Medium" : "High"))
                    const riskColor = band === "Low" ? THEME.green : (band === "Medium" ? THEME.amber : THEME.red)

                    return [
                      <tr key={c.id}
                          style={{ background: open ? THEME.surfaceAlt : "transparent", borderBottom: `1px solid ${THEME.border}` }}>
                        <Td style={{ color: THEME.textPrimary, fontWeight: 600 }}>
                          {getClaimDisplayName(c)}
                          {c.is_sampled && (
                            <span style={{
                              marginLeft: 6, fontSize: 10, fontWeight: 700, padding: "2px 6px",
                              borderRadius: R.pill, background: "#ecfdf5", color: "#065f46", border: "1px solid #a7f3d0"
                            }}>
                              10% Sample
                            </span>
                          )}
                        </Td>
                        <Td>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span>{c.employee_name || "—"}</span>
                            {c.submitter_role && c.submitter_role !== "employee" && (
                              <RoleBadge role={c.submitter_role} />
                            )}
                          </div>
                        </Td>
                        <Td>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{
                              display: "inline-block", width: 8, height: 8, borderRadius: "50%",
                              background: riskColor
                            }} />
                            <span style={{ fontSize: 12, fontWeight: 600, color: THEME.textPrimary }}>
                              {band} ({risk}/100)
                            </span>
                            <span style={{ fontSize: 11, color: THEME.textMuted }}>
                              · {c.current_lane || c.status}
                            </span>
                          </div>
                        </Td>
                        <Td align="right" mono style={{ fontWeight: 600 }}>{money(c.total_amount, profile?.company_currency || c.currency)}</Td>
                        <Td>{formatClaimDate(c)}</Td>
                        <Td align="right">
                          <Button variant="ghost" onClick={() => toggleSelect(c)}>
                            {open ? "Close" : "Review Brief"}
                            <ChevronRight size={12} strokeWidth={2.2}
                                          style={{ transform: open ? "rotate(90deg)" : "none",
                                                   transition: "transform .15s ease" }} />
                          </Button>
                        </Td>
                      </tr>,

                      open && (
                        <tr key={`${c.id}-review`} style={{ background: THEME.surfaceAlt }}>
                          <td colSpan={6} style={{ padding: `${S.lg}px ${S.xl}px`,
                                                   borderBottom: `2px solid ${THEME.border}` }}>
                            
                            {/* AI Approver Brief (§4 Step 4) */}
                            <div style={{
                              background: THEME.surface, borderRadius: R.md, border: `1px solid ${THEME.border}`,
                              padding: "16px 18px", marginBottom: S.md, boxShadow: "0 2px 8px rgba(0,0,0,0.04)"
                            }}>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, color: THEME.accent, fontWeight: 700, fontSize: 12, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                  <Sparkles size={14} /> AI Approver Brief
                                </div>
                                <span style={{
                                  fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: R.pill,
                                  background: c.suggested_action === "Approve" ? "#ecfdf5" : "#fffbeb",
                                  color: c.suggested_action === "Approve" ? "#065f46" : "#92400e",
                                  border: `1px solid ${c.suggested_action === "Approve" ? "#a7f3d0" : "#fde68a"}`
                                }}>
                                  Suggested: {c.suggested_action || "Review"}
                                </span>
                              </div>
                              <div style={{ fontSize: 13, color: THEME.textPrimary, lineHeight: 1.5, fontWeight: 500 }}>
                                {c.ai_approver_brief || `${profile?.company_currency || c.currency || ""} ${Number(c.total_amount || 0).toLocaleString()} · Risk: ${band} (${risk}/100). Evaluated against compiled policy.`}
                              </div>
                              {c.ai_summary && (
                                <div style={{ fontSize: 12, color: THEME.textSecond, marginTop: 6 }}>
                                  <strong>Audit Note:</strong> {c.ai_summary}
                                </div>
                              )}
                            </div>

                            {/* Claim Line Items & Receipts so reviewer can verify legitimacy */}
                            <div style={{
                              background: THEME.surface, borderRadius: R.md, border: `1px solid ${THEME.border}`,
                              padding: "14px 16px", marginBottom: S.md
                            }}>
                              <div style={{ fontSize: 12, fontWeight: 700, color: THEME.textPrimary, marginBottom: 8 }}>
                                Expense Items & Receipts
                              </div>
                              {loadingExpenses ? (
                                <div style={{ fontSize: 12, color: THEME.textMuted }}>Loading items…</div>
                              ) : !detailExpenses.length ? (
                                <div style={{ fontSize: 12, color: THEME.textMuted }}>No itemized expenses loaded.</div>
                              ) : (
                                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                                  <thead>
                                    <tr>
                                      <Th>Category / Purpose</Th>
                                      <Th>Merchant</Th>
                                      <Th>Date</Th>
                                      <Th align="right">Amount</Th>
                                      <Th>Status</Th>
                                      <Th align="right">Receipt</Th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {detailExpenses.map(exp => (
                                      <tr key={exp.id}>
                                        <Td>
                                          <div style={{ fontWeight: 600, color: THEME.textPrimary }}>
                                            {exp.category || exp.expense_type || "Expense"}
                                          </div>
                                          {exp.business_purpose && (
                                            <div style={{ fontSize: 11, color: THEME.textMuted }}>{exp.business_purpose}</div>
                                          )}
                                        </Td>
                                        <Td>{exp.vendor_name || "—"}</Td>
                                        <Td>{exp.transaction_date || "—"}</Td>
                                        <Td align="right" mono>
                                          {money(exp.amount_base ?? exp.amount, profile?.company_currency || exp.currency || c.currency)}
                                        </Td>
                                        <Td><StatusBadge status={exp.status || "Pending"} /></Td>
                                        <Td align="right">
                                          {exp.receipt_url || exp.image_url ? (
                                            <button
                                              type="button"
                                              onClick={() => openReceipt(exp.id)}
                                              style={{
                                                background: "none", border: "none", padding: 0, cursor: "pointer",
                                                color: THEME.blue, fontSize: 12, fontWeight: 600,
                                                display: "inline-flex", alignItems: "center", gap: 4, textDecoration: "underline"
                                              }}
                                            >
                                              <Receipt size={12} /> View Receipt
                                            </button>
                                          ) : (
                                            <span style={{ fontSize: 11, color: THEME.textMuted }}>No receipt</span>
                                          )}
                                        </Td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>

                            {/* Info Request Form or Decision Buttons */}
                            {askingInfo ? (
                              <div style={{ background: THEME.surface, padding: 14, borderRadius: R.sm, border: `1px solid ${THEME.border}`, marginBottom: S.sm }}>
                                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: THEME.textPrimary }}>
                                  Ask Employee for Clarification or Documents:
                                </div>
                                <Input
                                  value={infoQuestion}
                                  placeholder="e.g. Please upload the tax invoice with company GSTIN instead of UPI receipt."
                                  onChange={e => setInfoQuestion(e.target.value)}
                                  style={{ marginBottom: 10 }}
                                />
                                <div style={{ display: "flex", gap: 8 }}>
                                  <Button variant="primary" onClick={() => handleRequestInfo(c)} disabled={acting === c.id}>
                                    <HelpCircle size={13} /> Send Request (Move to Needs Info)
                                  </Button>
                                  <Button onClick={() => setAskingInfo(false)}>Cancel</Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <Input label="Reviewer Comment (optional, recorded in claim_events)"
                                       value={comment} placeholder="Reason or justification for this decision"
                                       onChange={e => setComment(e.target.value)}
                                       style={{ borderRadius: R.sm, padding: "9px 11px",
                                                background: THEME.surface, marginBottom: S.sm }} />

                                <div style={{ display: "flex", gap: S.sm, flexWrap: "wrap" }}>
                                  <Button variant="primary" disabled={acting === c.id}
                                          onClick={() => decide(c, "Approved")}>
                                    <CheckCircle2 size={14} strokeWidth={2} />
                                    {acting === c.id ? "Saving…" : "Approve Claim"}
                                  </Button>
                                  <Button disabled={acting === c.id}
                                          onClick={() => setAskingInfo(true)}>
                                    <HelpCircle size={14} strokeWidth={1.9} /> Request Info
                                  </Button>
                                  <Button disabled={acting === c.id}
                                          onClick={() => decide(c, "Returned")}>
                                    <CornerDownLeft size={14} strokeWidth={1.9} /> Return for Correction
                                  </Button>
                                  <Button variant="danger" disabled={acting === c.id}
                                          onClick={() => decide(c, "Rejected")}>
                                    <XCircle size={14} strokeWidth={2} /> Reject Claim
                                  </Button>
                                </div>
                              </>
                            )}

                            <div style={{ ...T.small, fontSize: 11, color: THEME.textMuted, marginTop: S.sm }}>
                              Non-negotiable control: AI never rejects alone, and self-approval is blocked server-side.
                            </div>
                          </td>
                        </tr>
                      ),
                    ]
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
      </Card>
    </div>
  )
}
