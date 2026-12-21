import { useState, useEffect } from "react"
import axios from "axios"
import { RefreshCw, ArrowRight, UserCog, ScrollText } from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money } from "../theme/tokens"
import {
  Card, PageHeader, Stat, StatRow, Button, EmptyState, RoleBadge, Notice,
} from "../components/ui"

// Executive first-page analytics for Company Administrators: employee counts,
// total expense claims, spend volume, and reimbursement totals — keeping
// operational employee drill-down and roster management in People.
export default function AdminDashboard({ profile, setPage, isMobile = false }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const load = async () => {
    setLoading(true); setError("")
    try {
      const headers = { Authorization: `Bearer ${await getToken()}` }
      const o = await axios.get(`${API}/admin/overview`, { headers, timeout: API_TIMEOUT_MS })
      setData(o.data)
    } catch (err) {
      setError(err?.response?.data?.detail || "Could not load company analytics.")
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const p = data?.people
  const c = data?.claims
  const e = data?.expenses
  const base = data?.base_currency || ""
  const companyLabel = data?.company_name || profile?.company_name || "Company"

  const claimRows = [
    { label: "Approved", count: c?.approved ?? 0, tone: THEME.green },
    { label: "Pending approval", count: c?.awaiting_decision ?? 0, tone: THEME.amber },
    {
      label: "Flagged or rejected",
      count: (c?.by_status?.Flagged || 0) + (c?.by_status?.Rejected || 0),
      tone: THEME.red,
    },
    { label: "Drafts", count: c?.by_status?.Draft || 0, tone: THEME.textMuted },
  ]

  return (
    <div style={{
      padding: isMobile ? `${S.lg}px ${S.md}px` : `${S.xl}px ${S.xl}px`,
      maxWidth: 1120,
      margin: "0 auto",
    }}>
      <PageHeader
        title={`${companyLabel} Overview`}
        subtitle="Company-wide employee analytics, expense claims, and reimbursement totals."
        actions={
          <>
            <Button variant="primary" onClick={() => setPage?.("people")}>
              <UserCog size={14} strokeWidth={2} /> Manage employees
            </Button>
            <Button onClick={() => setPage?.("policy")}>
              <ScrollText size={14} strokeWidth={1.9} /> Company policy
            </Button>
            <Button onClick={load} disabled={loading}>
              <RefreshCw size={14} strokeWidth={1.9} /> Refresh
            </Button>
          </>
        }
      />

      {error && <Notice tone="bad">{error}</Notice>}

      {!loading && p?.approvers === 0 && (
        <Notice tone="bad">
          <strong>Nobody is assigned to approve claims yet.</strong> Assign a Manager or
          Finance officer in{" "}
          <Link onClick={() => setPage?.("people")}>People</Link> so submitted claims can be reviewed.
        </Notice>
      )}

      {/* ── Core Company Analytics KPIs ── */}
      <StatRow>
        <Stat
          label="Employees"
          value={p?.total ?? "—"}
          hint={p?.roster_pending ? `${p.roster_pending} invited pending sign-in` : `${p?.active_30d ?? 0} active in 30d`}
          onClick={() => setPage?.("people")}
        />
        <Stat
          label="Expense claims"
          value={c?.total ?? "—"}
          hint={c ? `${c.approved ?? 0} approved · ${c.awaiting_decision ?? 0} pending` : "All time"}
        />
        <Stat
          label="Total expense spend"
          value={e ? money(e.volume, base) : "—"}
          hint={`${e?.total ?? 0} submitted expenses`}
        />
        <Stat
          label="Reimbursement total"
          value={c ? money(c.approved_value ?? 0, base) : "—"}
          hint={c ? `${money(c.paid_value ?? 0, base)} paid · ${money(c.approved_unpaid_value ?? 0, base)} unpaid` : ""}
          tone={c?.approved_unpaid_value ? THEME.amber : THEME.green}
        />
      </StatRow>

      <div style={{
        display: "grid",
        gap: S.lg,
        gridTemplateColumns: isMobile ? "1fr" : "minmax(0,1fr) minmax(0,1fr)",
      }}>
        {/* ── Claims & Reimbursement Breakdown ── */}
        <Card title="Claims & reimbursement breakdown" pad={false}>
          {loading ? <EmptyState title="Loading…" /> : (
            <div style={{ padding: `${S.sm}px 0` }}>
              {claimRows.map((row) => {
                const pct = c?.total ? (row.count / c.total) * 100 : 0
                return (
                  <div key={row.label} style={{ padding: `${S.sm}px ${S.lg}px` }}>
                    <div style={{
                      display: "flex", alignItems: "center",
                      justifyContent: "space-between", gap: S.sm, marginBottom: 5,
                    }}>
                      <span style={{ ...T.body, fontWeight: 600, color: THEME.textPrimary }}>
                        {row.label}
                      </span>
                      <span style={{
                        ...T.body, fontWeight: 700, color: THEME.textPrimary,
                        fontVariantNumeric: "tabular-nums",
                      }}>
                        {row.count}
                      </span>
                    </div>
                    <div style={{ height: 5, background: THEME.surfaceAlt, borderRadius: R.pill, overflow: "hidden" }}>
                      <div style={{
                        width: `${Math.max(pct ? 2 : 0, pct)}%`,
                        height: "100%",
                        background: row.tone,
                        borderRadius: R.pill,
                        transition: "width .4s ease",
                      }} />
                    </div>
                  </div>
                )
              })}

              <div style={{
                marginTop: S.sm,
                padding: `${S.md}px ${S.lg}px`,
                borderTop: `1px solid ${THEME.border}`,
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: S.md,
              }}>
                <div>
                  <div style={{ ...T.micro, color: THEME.textMuted }}>Reimbursed (Paid)</div>
                  <div style={{ ...T.figure, fontSize: 18, color: THEME.green, marginTop: 2 }}>
                    {money(c?.paid_value ?? 0, base)}
                  </div>
                </div>
                <div>
                  <div style={{ ...T.micro, color: THEME.textMuted }}>Awaiting Payout</div>
                  <div style={{ ...T.figure, fontSize: 18, color: c?.approved_unpaid_value ? THEME.amber : THEME.textPrimary, marginTop: 2 }}>
                    {money(c?.approved_unpaid_value ?? 0, base)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Card>

        {/* ── Team & Role Distribution ── */}
        <Card
          title="Team breakdown"
          pad={false}
          action={
            <Button variant="ghost" onClick={() => setPage?.("people")}>
              All employees <ArrowRight size={12} strokeWidth={2.2} />
            </Button>
          }
        >
          {loading ? <EmptyState title="Loading…" /> : (
            <div style={{ padding: `${S.sm}px 0` }}>
              {["employee", "manager", "finance", "admin"].map(role => {
                const n = p?.by_role?.[role] || 0
                const share = p?.total ? (n / p.total) * 100 : 0
                return (
                  <div key={role} style={{ padding: `${S.sm}px ${S.lg}px` }}>
                    <div style={{
                      display: "flex", alignItems: "center",
                      justifyContent: "space-between", gap: S.sm, marginBottom: 5,
                    }}>
                      <RoleBadge role={role} />
                      <span style={{
                        ...T.body, fontWeight: 700, color: THEME.textPrimary,
                        fontVariantNumeric: "tabular-nums",
                      }}>
                        {n}
                      </span>
                    </div>
                    <div style={{ height: 5, background: THEME.surfaceAlt, borderRadius: R.pill, overflow: "hidden" }}>
                      <div style={{
                        width: `${Math.max(share ? 2 : 0, share)}%`,
                        height: "100%",
                        background: THEME.accent,
                        borderRadius: R.pill,
                        transition: "width .4s ease",
                      }} />
                    </div>
                  </div>
                )
              })}

              <div style={{
                marginTop: S.sm,
                padding: `${S.md}px ${S.lg}px`,
                borderTop: `1px solid ${THEME.border}`,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: S.sm,
              }}>
                <span style={{ ...T.small, color: THEME.textSecond }}>
                  {p?.roster_pending
                    ? `${p.roster_pending} pre-approved invite${p.roster_pending === 1 ? "" : "s"} waiting to sign in`
                    : "Add employees manually or upload an Excel roster"}
                </span>
                <Link onClick={() => setPage?.("people")}>Open People →</Link>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

const Link = ({ onClick, children }) => (
  <button onClick={onClick} style={{
    background: "none", border: "none", padding: 0, cursor: "pointer",
    color: THEME.accent, fontWeight: 700, fontSize: "inherit", fontFamily: "inherit",
    textDecoration: "underline", textUnderlineOffset: 2,
  }}>{children}</button>
)
