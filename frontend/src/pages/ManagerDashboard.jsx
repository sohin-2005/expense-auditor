import { useState, useEffect } from "react"
import axios from "axios"
import {
  BadgeCheck, RefreshCw, ClipboardList, CheckCircle2, XCircle,
  CornerDownLeft, HelpCircle, ChevronRight, Receipt, AlertTriangle, Users,
} from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money } from "../theme/tokens"
import { toast } from "../lib/toast"
import { formatClaimDate, getClaimDisplayName } from "../lib/format"
import {
  Card, PageHeader, Button, TableWrap, Th, Td,
  EmptyState, StatusBadge, RoleBadge, Input,
} from "../components/ui"

export default function ManagerDashboard({ profile, capabilities = {}, setPage, isMobile = false }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [claimDetail, setClaimDetail] = useState(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [comment, setComment] = useState("")
  const [askingInfo, setAskingInfo] = useState(false)
  const [infoQuestion, setInfoQuestion] = useState("")
  const [acting, setActing] = useState("")

  const isCFO = capabilities.role === "cfo" || profile?.role === "cfo"

  const load = async () => {
    setLoading(true)
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const r = await axios.get(`${API}/manager/overview`, { headers, timeout: API_TIMEOUT_MS })
      setData(r.data)
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not load team review dashboard.")
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const toggleInspect = async (claim) => {
    if (selected?.id === claim.id) {
      setSelected(null)
      setClaimDetail(null)
      return
    }
    setSelected(claim)
    setComment("")
    setAskingInfo(false)
    setInfoQuestion("")
    setLoadingDetail(true)
    setClaimDetail(null)
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const r = await axios.get(`${API}/claims/${claim.id}`, { headers, timeout: API_TIMEOUT_MS })
      setClaimDetail(r.data)
    } catch {
      setClaimDetail(null)
    }
    setLoadingDetail(false)
  }

  const openReceipt = async (expenseId) => {
    const tab = window.open("", "_blank", "noopener,noreferrer")
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const r = await axios.get(`${API}/receipts/${expenseId}`, { headers, timeout: API_TIMEOUT_MS })
      if (tab) tab.location = r.data.url
      else window.location.href = r.data.url
    } catch (e) {
      const detail = e.response?.data?.detail || "Receipt image unavailable."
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
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      await axios.post(
        `${API}/claims/${claim.id}/transition`,
        { to_state: decision, comment },
        { headers, timeout: API_TIMEOUT_MS }
      )
      toast.success(`${getClaimDisplayName(claim)} moved to ${decision}.`)
      setSelected(null)
      setClaimDetail(null)
      setComment("")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not record that decision.")
    }
    setActing("")
  }

  const handleRequestInfo = async (claim) => {
    if (!infoQuestion.trim()) {
      toast.error("Please enter what clarification or receipt is needed.")
      return
    }
    setActing(claim.id)
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      await axios.post(
        `${API}/claims/${claim.id}/info-request`,
        { question: infoQuestion.trim() },
        { headers, timeout: API_TIMEOUT_MS }
      )
      toast.success("Clarification requested from submitter.")
      setSelected(null)
      setClaimDetail(null)
      setAskingInfo(false)
      setInfoQuestion("")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not send request.")
    }
    setActing("")
  }

  const base = data?.base_currency || profile?.company_currency || ""
  const pendingClaims = data?.pending_claims || []
  const flaggedClaims = data?.flagged_claims || []
  const teamMembers = data?.team_members || []
  const summary = data?.summary || {}

  return (
    <div style={{
      padding: isMobile ? `${S.lg}px ${S.md}px` : `${S.xl}px ${S.xl}px`,
      maxWidth: 1120,
      margin: "0 auto",
    }}>
      <PageHeader
        title={isCFO ? "Executive Approvals" : "Team Approvals"}
        subtitle={
          isCFO
            ? "Review and approve claims submitted by Managers and Finance team members."
            : (data?.scoped_to_reports
              ? "Inspect direct reports' expenses and verify receipts before approving."
              : "Review team expense claims, inspect receipts, and verify expense legitimacy.")
        }
        actions={
          <>
            <Button variant="primary" onClick={() => setPage?.("approvals")}>
              <BadgeCheck size={14} strokeWidth={2} />
              Full Approval Queue {summary.pending_count ? `(${summary.pending_count})` : ""}
            </Button>
            {capabilities.submit_expenses && (
              <Button onClick={() => setPage?.("claims")}>
                <ClipboardList size={14} strokeWidth={1.9} /> My Personal Claims
              </Button>
            )}
            <Button onClick={load} disabled={loading}>
              <RefreshCw size={14} strokeWidth={1.9} /> Refresh
            </Button>
          </>
        }
      />

      {/* ── Primary Worklist: Claims Waiting for Verification ── */}
      <Card
        title={isCFO ? "Pending Executive Review" : "Pending Team Verification"}
        pad={false}
        style={{ marginBottom: S.lg }}
        action={
          summary.pending_count > 0 && (
            <span style={{ ...T.small, fontWeight: 650, color: THEME.textSecond }}>
              {summary.pending_count} waiting · {money(summary.pending_value, base)}
            </span>
          )
        }
      >
        {loading ? (
          <EmptyState title="Loading pending reviews…" />
        ) : !pendingClaims.length ? (
          <EmptyState
            icon={<CheckCircle2 size={26} strokeWidth={1.5} color={THEME.green} />}
            title="All caught up"
            hint={
              isCFO
                ? "No Manager or Finance expense claims are awaiting executive approval right now."
                : "No team claims are waiting for manager review right now."
            }
          />
        ) : (
          <TableWrap>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 740 }}>
              <thead>
                <tr>
                  <Th>Submitter</Th>
                  <Th>Claim</Th>
                  <Th>Risk</Th>
                  <Th align="right">Total ({base})</Th>
                  <Th>Submitted</Th>
                  <Th align="right">Review</Th>
                </tr>
              </thead>
              <tbody>
                {pendingClaims.map((c) => {
                  const open = selected?.id === c.id
                  const risk = Number(c.risk_score || 0)
                  const band = c.risk_band || (risk < 25 ? "Low" : risk < 60 ? "Medium" : "High")
                  const riskColor = band === "Low" ? THEME.green : band === "Medium" ? THEME.amber : THEME.red
                  const items = claimDetail?.expenses || []

                  return [
                    <tr
                      key={c.id}
                      style={{
                        background: open ? THEME.surfaceAlt : "transparent",
                        borderBottom: `1px solid ${THEME.border}`,
                      }}
                    >
                      <Td>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 650, color: THEME.textPrimary }}>
                            {c.employee_name || "Employee"}
                          </span>
                          {c.submitter_role && c.submitter_role !== "employee" && (
                            <RoleBadge role={c.submitter_role} />
                          )}
                        </div>
                        {c.department && (
                          <div style={{ fontSize: 11, color: THEME.textMuted }}>{c.department}</div>
                        )}
                      </Td>
                      <Td style={{ fontWeight: 600, color: THEME.textPrimary }}>
                        {getClaimDisplayName(c)}
                      </Td>
                      <Td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
                          <span style={{ width: 8, height: 8, borderRadius: "50%", background: riskColor }} />
                          {band} ({risk}/100)
                        </span>
                      </Td>
                      <Td align="right" mono style={{ fontWeight: 650 }}>
                        {money(c.total_amount, base || c.currency)}
                      </Td>
                      <Td>{formatClaimDate(c)}</Td>
                      <Td align="right">
                        <Button variant="ghost" onClick={() => toggleInspect(c)}>
                          {open ? "Close" : "Inspect"}
                          <ChevronRight
                            size={13}
                            strokeWidth={2.2}
                            style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .15s ease" }}
                          />
                        </Button>
                      </Td>
                    </tr>,
                    open && (
                      <tr key={`${c.id}-inspect`} style={{ background: THEME.surfaceAlt }}>
                        <td colSpan={6} style={{ padding: `${S.lg}px ${S.xl}px`, borderBottom: `2px solid ${THEME.border}` }}>
                          <div style={{
                            background: THEME.surface,
                            border: `1px solid ${THEME.border}`,
                            borderRadius: R.md,
                            padding: S.md,
                            marginBottom: S.md,
                          }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: THEME.textPrimary, marginBottom: 8 }}>
                              Line Items & Receipts — verify business legitimacy
                            </div>
                            {loadingDetail ? (
                              <div style={{ fontSize: 12.5, color: THEME.textMuted, padding: "10px 0" }}>
                                Loading expense items and receipts…
                              </div>
                            ) : !items.length ? (
                              <div style={{ fontSize: 12.5, color: THEME.textMuted, padding: "6px 0" }}>
                                No expense items attached to this claim.
                              </div>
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
                                  {items.map((exp) => (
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
                                      <Td align="right" mono>{money(exp.amount_base ?? exp.amount, base || exp.currency)}</Td>
                                      <Td><StatusBadge status={exp.status || "Pending"} /></Td>
                                      <Td align="right">
                                        {exp.receipt_url || exp.image_url ? (
                                          <button
                                            type="button"
                                            onClick={() => openReceipt(exp.id)}
                                            style={{
                                              background: "none", border: "none", padding: 0, cursor: "pointer",
                                              color: THEME.blue, fontSize: 12, fontWeight: 600,
                                              display: "inline-flex", alignItems: "center", gap: 4, textDecoration: "underline",
                                            }}
                                          >
                                            <Receipt size={12} /> View Receipt
                                          </button>
                                        ) : (
                                          <span style={{ fontSize: 11.5, color: THEME.textMuted }}>No receipt</span>
                                        )}
                                      </Td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>

                          {askingInfo ? (
                            <div style={{ background: THEME.surface, padding: 14, borderRadius: R.sm, border: `1px solid ${THEME.border}` }}>
                              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: THEME.textPrimary }}>
                                Request clarification or missing receipt from submitter:
                              </div>
                              <Input
                                value={infoQuestion}
                                placeholder="e.g. Please attach the itemized GST bill or confirm client attendees."
                                onChange={(e) => setInfoQuestion(e.target.value)}
                                style={{ marginBottom: 10 }}
                              />
                              <div style={{ display: "flex", gap: 8 }}>
                                <Button variant="primary" onClick={() => handleRequestInfo(c)} disabled={acting === c.id}>
                                  <HelpCircle size={13} /> Send Request
                                </Button>
                                <Button onClick={() => setAskingInfo(false)}>Cancel</Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <Input
                                label="Reviewer Note (optional)"
                                value={comment}
                                placeholder="Confirm business legitimacy or explain why this is returned/rejected"
                                onChange={(e) => setComment(e.target.value)}
                                style={{ background: THEME.surface, marginBottom: S.sm }}
                              />
                              <div style={{ display: "flex", gap: S.sm, flexWrap: "wrap" }}>
                                <Button variant="primary" disabled={acting === c.id} onClick={() => decide(c, "Approved")}>
                                  <CheckCircle2 size={14} strokeWidth={2} />
                                  {acting === c.id ? "Saving…" : "Approve Claim"}
                                </Button>
                                <Button disabled={acting === c.id} onClick={() => setAskingInfo(true)}>
                                  <HelpCircle size={14} strokeWidth={1.9} /> Request Info
                                </Button>
                                <Button disabled={acting === c.id} onClick={() => decide(c, "Returned")}>
                                  <CornerDownLeft size={14} strokeWidth={1.9} /> Return
                                </Button>
                                <Button variant="danger" disabled={acting === c.id} onClick={() => decide(c, "Rejected")}>
                                  <XCircle size={14} strokeWidth={2} /> Reject
                                </Button>
                              </div>
                            </>
                          )}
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

      {/* ── Secondary Row: Team Members + Flagged Watchlist ── */}
      <div style={{
        display: "grid",
        gap: S.lg,
        gridTemplateColumns: isMobile ? "1fr" : (flaggedClaims.length ? "minmax(0, 1.35fr) minmax(0, 1fr)" : "1fr"),
      }}>
        <Card
          title={isCFO ? "Managers & Finance Spend" : (data?.scoped_to_reports ? "Direct Reports" : "Team Members")}
          pad={false}
          action={
            <span style={{ ...T.small, color: THEME.textMuted }}>
              {summary.team_members_count ?? 0} people · {money(summary.team_total_spend ?? 0, base)}
            </span>
          }
        >
          {loading ? (
            <EmptyState title="Loading team…" />
          ) : !teamMembers.length ? (
            <EmptyState
              icon={<Users size={24} strokeWidth={1.4} color={THEME.textMuted} />}
              title="No direct reports assigned yet"
              hint="Your administrator can assign team members to report to you under People."
            />
          ) : (
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 500 }}>
                <thead>
                  <tr>
                    <Th>Person</Th>
                    <Th>Department</Th>
                    <Th align="right">Pending</Th>
                    <Th align="right">Flagged</Th>
                    <Th align="right">Total Spend ({base})</Th>
                  </tr>
                </thead>
                <tbody>
                  {teamMembers.map((m) => (
                    <tr key={m.id}>
                      <Td>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontWeight: 600, color: THEME.textPrimary }}>{m.full_name}</span>
                          {m.role !== "employee" && <RoleBadge role={m.role} />}
                        </div>
                      </Td>
                      <Td>{m.department}</Td>
                      <Td align="right" mono style={{ color: m.pending ? THEME.amber : THEME.textMuted, fontWeight: m.pending ? 700 : 400 }}>
                        {m.pending}
                      </Td>
                      <Td align="right" mono style={{ color: m.flagged ? THEME.red : THEME.textMuted }}>
                        {m.flagged}
                      </Td>
                      <Td align="right" mono>{money(m.spend, base)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>

        {flaggedClaims.length > 0 && (
          <Card title="Flagged & Policy Escalations" pad={false}>
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <Th>Claim</Th>
                    <Th>Status</Th>
                    <Th align="right">Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {flaggedClaims.map((c) => (
                    <tr key={c.id}>
                      <Td>
                        <div style={{ fontWeight: 600, color: THEME.textPrimary }}>{getClaimDisplayName(c)}</div>
                        <div style={{ fontSize: 11, color: THEME.textMuted }}>
                          {c.employee_name || "Employee"} · Risk {c.risk_score ?? 0}/100
                        </div>
                      </Td>
                      <Td><StatusBadge status={c.status} /></Td>
                      <Td align="right" mono>{money(c.total_amount, base || c.currency)}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        )}
      </div>
    </div>
  )
}
