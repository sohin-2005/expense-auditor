import { useState, useEffect, useRef } from "react"
import axios from "axios"
import { Users, ShieldAlert, RefreshCw, ChevronRight, FileSpreadsheet, Download, Upload, CheckCircle2, X } from "lucide-react"
import PersonDetail from "./PersonDetail"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money, roleStyle } from "../theme/tokens"
import {
  Card, PageHeader, Stat, StatRow, Button, TableWrap, Th, Td,
  EmptyState, RoleBadge, Notice,
} from "../components/ui"

// What each role can do, in the words of the person granting it. Shown next
// to the picker because "manager vs finance vs admin" is not self-evident,
// and getting it wrong is how someone ends up able to approve their own
// company's spend.
const ROLE_HELP = {
  employee: "Submits their own expenses, claims and trips. Sees only their own data.",
  manager: "Everything an employee does, plus approving other people's claims.",
  finance: "Approves claims, owns the policy and the exchange rates, sees company-wide spend.",
  admin: "Manages people, roles and system configuration. Cannot approve spend.",
}

export default function PeoplePage({ profile }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState("")
  const [flash, setFlash] = useState("")
  // Which person the slide-over is showing. Null = closed.
  const [openId, setOpenId] = useState(null)
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadSuccess, setUploadSuccess] = useState("")
  const [uploadError, setUploadError] = useState("")
  const fileInputRef = useRef(null)

  const load = async () => {
    setLoading(true); setError("")
    try {
      const token = await getToken()
      const r = await axios.get(`${API}/admin/users`, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      setData(r.data)
    } catch (e) {
      setError(e.response?.data?.detail || "Could not load your organisation.")
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const downloadTemplate = async () => {
    try {
      const token = await getToken()
      const response = await axios.get(`${API}/admin/roster/template`, {
        headers: { Authorization: `Bearer ${token}` },
        responseType: "blob",
        timeout: API_TIMEOUT_MS,
      })
      const url = window.URL.createObjectURL(new Blob([response.data]))
      const link = document.createElement("a")
      link.href = url
      link.setAttribute("download", "audixa_employee_roster_template.xlsx")
      document.body.appendChild(link)
      link.click()
      link.remove()
    } catch (e) {
      setError("Could not download sample template.")
    }
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true); setUploadError(""); setUploadSuccess("")
    try {
      const token = await getToken()
      const formData = new FormData()
      formData.append("file", file)
      const res = await axios.post(`${API}/admin/roster/upload`, formData, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "multipart/form-data",
        },
        timeout: API_TIMEOUT_MS * 2,
      })
      setUploadSuccess(res.data?.message || "Employees imported successfully!")
      setFlash(res.data?.message || "Roster updated.")
      await load()
      setTimeout(() => {
        setShowUploadModal(false)
        setUploadSuccess("")
        if (fileInputRef.current) fileInputRef.current.value = ""
      }, 1800)
    } catch (err) {
      setUploadError(err.response?.data?.detail || "Failed to upload and parse employee spreadsheet.")
    } finally {
      setUploading(false)
    }
  }

  const changeRole = async (userId, role) => {
    setBusy(userId); setFlash(""); setError("")
    try {
      const token = await getToken()
      await axios.post(`${API}/admin/users/${userId}/role`, { role }, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      setFlash(`Role updated to ${roleStyle(role).label}.`)
      await load()
    } catch (e) {
      setError(e.response?.data?.detail || "Could not change that role.")
    }
    setBusy("")
  }

  const byRole = data?.by_role || {}
  const approvers = (byRole.manager || 0) + (byRole.finance || 0)

  return (
    <div style={{ padding: `${S.xl}px ${S.xl}px`, maxWidth: 1120, margin: "0 auto" }}>
      <PageHeader
        title="People"
        subtitle="Everyone in your company, and what each of them is allowed to do. Select a name to see their activity or remove them. Upload an Excel roster to auto-approve employees upon registration."
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Button onClick={downloadTemplate} style={{ background: "#FFFFFF", color: THEME.textPrimary, border: `1px solid ${THEME.border}` }}>
              <Download size={14} strokeWidth={2} /> Sample Template (.xlsx)
            </Button>
            <Button onClick={() => setShowUploadModal(true)} style={{ background: THEME.accent, color: "#FFFFFF" }}>
              <FileSpreadsheet size={14} strokeWidth={2} /> Upload Roster (.xlsx)
            </Button>
            <Button onClick={load} disabled={loading}>
              <RefreshCw size={14} strokeWidth={1.9} /> Refresh
            </Button>
          </div>
        }
      />

      {error && <Notice tone="bad">{error}</Notice>}
      {flash && <Notice tone="good">{flash}</Notice>}

      {approvers === 0 && !loading && (
        <Notice tone="warn">
          <strong>Nobody can approve claims.</strong> Submitted claims will sit in
          the queue until at least one person holds the manager or finance role.
        </Notice>
      )}

      <StatRow>
        <Stat label="People" value={data?.total ?? "—"} hint="In your company" />
        <Stat label="Approvers" value={approvers || 0}
              hint="Manager or finance"
              tone={approvers ? THEME.textPrimary : THEME.amber} />
        <Stat label="Administrators" value={byRole.admin || 0}
              hint="Manage people and config" />
        <Stat label="Employees" value={byRole.employee || 0} hint="Submit only" />
      </StatRow>

      <Card title="Directory" pad={false}>
        {loading ? (
          <EmptyState title="Loading your organisation…" />
        ) : !data?.users?.length ? (
          <EmptyState
            icon={<Users size={26} strokeWidth={1.4} color={THEME.textMuted} />}
            title="No one else here yet"
            hint="People appear once they sign up with your company ID."
          />
        ) : (
          <TableWrap>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Current role</Th>
                  <Th align="right">Expenses</Th>
                  <Th align="right">Flagged</Th>
                  <Th align="right">Spend ({data.base_currency})</Th>
                  <Th>Change role to</Th>
                </tr>
              </thead>
              <tbody>
                {data.users.map(u => (
                  <tr key={u.id}>
                    <Td style={{ color: THEME.textPrimary, fontWeight: 600 }}>
                      <button
                        onClick={() => setOpenId(u.id)}
                        style={{
                          background: "none", border: "none", padding: 0, cursor: "pointer",
                          font: "inherit", color: THEME.textPrimary, fontWeight: 600,
                          display: "inline-flex", alignItems: "center", gap: 4,
                        }}>
                        {u.full_name || "—"}
                        <ChevronRight size={13} strokeWidth={2} color={THEME.textMuted} />
                      </button>
                      {u.is_self && (
                        <span style={{ ...T.micro, color: THEME.textMuted, marginLeft: 6 }}>you</span>
                      )}
                    </Td>
                    <Td><RoleBadge role={u.role} /></Td>
                    <Td align="right" mono>{u.expenses}</Td>
                    <Td align="right" mono style={{ color: u.flagged ? THEME.amber : THEME.textMuted }}>
                      {u.flagged}
                    </Td>
                    <Td align="right" mono>{money(u.spend)}</Td>
                    <Td>
                      {u.is_self ? (
                        <span style={{ ...T.small, color: THEME.textMuted }}>
                          Ask another admin
                        </span>
                      ) : (
                        <select
                          value={u.role}
                          disabled={busy === u.id}
                          onChange={e => changeRole(u.id, e.target.value)}
                          style={{
                            padding: "6px 9px", fontSize: 12.5, fontFamily: "inherit",
                            border: `1px solid ${THEME.border}`, borderRadius: R.sm,
                            background: THEME.surface, color: THEME.textPrimary,
                            cursor: busy === u.id ? "wait" : "pointer",
                          }}>
                          {(data.assignable_roles || []).map(r => (
                            <option key={r} value={r}>{roleStyle(r).label}</option>
                          ))}
                        </select>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {openId && (
        <PersonDetail
          userId={openId}
          people={data?.users || []}
          onClose={() => setOpenId(null)}
          onChanged={(message) => { setFlash(message); load() }}
        />
      )}

      {showUploadModal && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 1200,
          background: "rgba(31, 14, 6, 0.5)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
        }}>
          <div style={{
            background: "#FFFFFF", borderRadius: 14, maxWidth: 520, width: "100%",
            border: `1px solid ${THEME.border}`, padding: 28, boxShadow: "0 20px 40px rgba(0,0,0,0.15)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: THEME.accentDim, display: "grid", placeItems: "center", color: THEME.accent }}>
                  <FileSpreadsheet size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: THEME.creole }}>
                    Upload Employee Directory (.xlsx)
                  </h3>
                  <p style={{ margin: 0, fontSize: 12, color: THEME.textSecond }}>
                    Employees listed in this file will be automatically approved upon registration.
                  </p>
                </div>
              </div>
              <button
                onClick={() => { setShowUploadModal(false); setUploadError(""); setUploadSuccess("") }}
                style={{ background: "none", border: "none", cursor: "pointer", color: THEME.textMuted }}
              >
                <X size={18} />
              </button>
            </div>

            {uploadError && (
              <div style={{ background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: 8, padding: "10px 12px", color: "#B91C1C", fontSize: 13, marginBottom: 16 }}>
                {uploadError}
              </div>
            )}

            {uploadSuccess && (
              <div style={{ background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: 8, padding: "10px 12px", color: "#166534", fontSize: 13, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
                <CheckCircle2 size={16} />
                <span>{uploadSuccess}</span>
              </div>
            )}

            <div style={{
              background: "#F8FAF9", border: `1px solid ${THEME.border}`, borderRadius: 10,
              padding: "24px 16px", textAlign: "center", marginBottom: 20, cursor: "pointer",
            }}
            onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                style={{ display: "none" }}
                onChange={handleFileUpload}
              />
              <Upload size={28} color={THEME.accent} style={{ margin: "0 auto 8px" }} />
              <div style={{ fontSize: 14, fontWeight: 600, color: THEME.creole, marginBottom: 4 }}>
                {uploading ? "Parsing & Importing..." : "Click to select or drop .xlsx spreadsheet"}
              </div>
              <div style={{ fontSize: 12, color: THEME.textMuted }}>
                Columns: Employee ID, Full Name, Email, Role, Department, Temp Password
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <button
                type="button"
                onClick={downloadTemplate}
                style={{
                  background: "transparent", border: "none", color: THEME.accent,
                  fontSize: 12.5, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 6,
                }}
              >
                <Download size={14} /> Download Sample Template
              </button>
              <Button onClick={() => setShowUploadModal(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      <div style={{ marginTop: S.lg }}>
        <Card title="What each role means">
          <div style={{ display: "grid", gap: S.md }}>
            {Object.entries(ROLE_HELP).map(([role, text]) => (
              <div key={role} style={{ display: "flex", gap: S.md, alignItems: "flex-start" }}>
                <div style={{ minWidth: 84 }}><RoleBadge role={role} /></div>
                <div style={{ ...T.body, color: THEME.textSecond }}>{text}</div>
              </div>
            ))}
          </div>
          <div style={{
            marginTop: S.lg, paddingTop: S.md, borderTop: `1px dashed ${THEME.border}`,
            display: "flex", gap: S.sm, alignItems: "flex-start",
          }}>
            <ShieldAlert size={15} strokeWidth={1.8} color={THEME.textMuted}
                         style={{ marginTop: 2, flexShrink: 0 }} />
            <div style={{ ...T.small, color: THEME.textMuted, lineHeight: 1.6 }}>
              Admin is deliberately not a superset of finance. Whoever can grant
              approval rights should not also be able to use them — otherwise one
              account can quietly give itself the power to approve its own spend.
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
