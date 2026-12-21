import { useState, useEffect, useRef } from "react"
import axios from "axios"
import {
  Users, ShieldAlert, RefreshCw, ChevronRight, FileSpreadsheet,
  Download, Upload, CheckCircle2, X, UserPlus, Trash2, Search,
} from "lucide-react"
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
  admin: "Manages people, roles and company setup. Cannot approve spend.",
}

export default function PeoplePage({ profile }) {
  const [data, setData] = useState(null)
  const [rosterData, setRosterData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState("")
  const [flash, setFlash] = useState("")
  const [tab, setTab] = useState("active") // "active" | "invited"
  const [search, setSearch] = useState("")

  // Which person the slide-over is showing. Null = closed.
  const [openId, setOpenId] = useState(null)

  // Bulk Upload Modal
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadSuccess, setUploadSuccess] = useState("")
  const [uploadError, setUploadError] = useState("")
  const fileInputRef = useRef(null)

  // Manual Add Employee Modal
  const [showAddModal, setShowAddModal] = useState(false)
  const [inviteName, setInviteName] = useState("")
  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteRole, setInviteRole] = useState("employee")
  const [inviteDept, setInviteDept] = useState("")
  const [inviteCode, setInviteCode] = useState("")
  const [inviting, setInviting] = useState(false)
  const [inviteError, setInviteError] = useState("")

  const load = async () => {
    setLoading(true); setError("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      const [usersRes, rosterRes] = await Promise.allSettled([
        axios.get(`${API}/admin/users`, { headers, timeout: API_TIMEOUT_MS }),
        axios.get(`${API}/admin/roster`, { headers, timeout: API_TIMEOUT_MS }),
      ])
      if (usersRes.status === "fulfilled") setData(usersRes.value.data)
      else setError(usersRes.reason?.response?.data?.detail || "Could not load your organisation.")
      if (rosterRes.status === "fulfilled") setRosterData(rosterRes.value.data)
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
    } catch {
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
      }, 1500)
    } catch (err) {
      setUploadError(err.response?.data?.detail || "Failed to upload and parse employee spreadsheet.")
    } finally {
      setUploading(false)
    }
  }

  const handleAddEmployee = async (e) => {
    e.preventDefault()
    if (!inviteName.trim()) { setInviteError("Full name is required."); return }
    if (!inviteEmail.trim() || !inviteEmail.includes("@")) { setInviteError("A valid work email is required."); return }
    setInviting(true); setInviteError(""); setFlash("")
    try {
      const token = await getToken()
      const res = await axios.post(
        `${API}/admin/roster/invite`,
        {
          full_name: inviteName.trim(),
          email: inviteEmail.trim().toLowerCase(),
          role: inviteRole,
          department: inviteDept.trim() || "General",
          employee_id_code: inviteCode.trim() || null,
        },
        { headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS }
      )
      setFlash(res.data?.message || "Employee added.")
      setShowAddModal(false)
      setInviteName(""); setInviteEmail(""); setInviteRole("employee"); setInviteDept(""); setInviteCode("")
      if (!res.data?.provisioned_now) setTab("invited")
      await load()
    } catch (err) {
      setInviteError(err.response?.data?.detail || "Could not add employee.")
    } finally {
      setInviting(false)
    }
  }

  const removeRosterEntry = async (rosterId, email) => {
    setBusy(rosterId); setError(""); setFlash("")
    try {
      const token = await getToken()
      await axios.delete(`${API}/admin/roster/${rosterId}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      setFlash(`Removed ${email} from invited roster.`)
      await load()
    } catch (err) {
      setError(err.response?.data?.detail || "Could not remove roster entry.")
    }
    setBusy("")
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
  const pendingRoster = (rosterData?.roster || []).filter(r => !r.user_id && !r.is_registered)

  const q = search.trim().toLowerCase()
  const filteredUsers = (data?.users || []).filter(u =>
    !q ||
    (u.full_name || "").toLowerCase().includes(q) ||
    (u.email || "").toLowerCase().includes(q) ||
    (u.department || "").toLowerCase().includes(q) ||
    (u.employee_id_code || "").toLowerCase().includes(q)
  )
  const filteredRoster = pendingRoster.filter(r =>
    !q ||
    (r.full_name || "").toLowerCase().includes(q) ||
    (r.email || "").toLowerCase().includes(q) ||
    (r.department || "").toLowerCase().includes(q) ||
    (r.employee_id_code || "").toLowerCase().includes(q)
  )

  return (
    <div style={{ padding: `${S.xl}px ${S.xl}px`, maxWidth: 1120, margin: "0 auto" }}>
      <PageHeader
        title="People & Roster"
        subtitle="Add employees manually by email, upload an Excel/CSV roster, assign roles, or click any person to view their full claims and expense details."
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Button
              variant="primary"
              onClick={() => { setShowAddModal(true); setInviteError("") }}
            >
              <UserPlus size={14} strokeWidth={2} /> Add Employee
            </Button>
            <Button onClick={() => setShowUploadModal(true)}>
              <FileSpreadsheet size={14} strokeWidth={2} /> Upload List (.xlsx)
            </Button>
            <Button onClick={downloadTemplate}>
              <Download size={14} strokeWidth={2} /> Template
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
        <Stat label="Active team" value={data?.total ?? "—"} hint="Signed in & verified" />
        <Stat
          label="Pending invites"
          value={pendingRoster.length}
          hint="Pre-approved via roster"
          onClick={() => setTab("invited")}
        />
        <Stat
          label="Approvers"
          value={approvers || 0}
          hint="Manager or finance"
          tone={approvers ? THEME.textPrimary : THEME.amber}
        />
        <Stat label="Employees" value={byRole.employee || 0} hint="Submit expenses & claims" />
      </StatRow>

      {/* Tabs + Search bar */}
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        flexWrap: "wrap", gap: 12, marginBottom: S.md,
      }}>
        <div style={{ display: "flex", gap: 6, background: THEME.surfaceAlt, padding: 4, borderRadius: R.md, border: `1px solid ${THEME.border}` }}>
          {[
            { id: "active", label: `Active Directory (${data?.total || 0})` },
            { id: "invited", label: `Pre-Approved Roster (${pendingRoster.length})` },
          ].map(item => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                style={{
                  background: active ? THEME.surface : "transparent",
                  color: active ? THEME.textPrimary : THEME.textSecond,
                  border: "none",
                  padding: "7px 14px",
                  borderRadius: R.sm,
                  fontSize: 13,
                  fontWeight: active ? 700 : 550,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  boxShadow: active ? "0 1px 3px rgba(0,0,0,0.06)" : "none",
                }}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        <div style={{ position: "relative", minWidth: 240 }}>
          <Search size={14} color={THEME.textMuted} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, department…"
            style={{
              width: "100%",
              padding: "7px 10px 7px 30px",
              fontSize: 13,
              borderRadius: R.md,
              border: `1px solid ${THEME.border}`,
              background: THEME.surface,
              color: THEME.textPrimary,
              boxSizing: "border-box",
              fontFamily: "inherit",
            }}
          />
        </div>
      </div>

      {tab === "active" ? (
        <Card title="Active Directory — click any person for full details" pad={false}>
          {loading ? (
            <EmptyState title="Loading your organisation…" />
          ) : !filteredUsers.length ? (
            <EmptyState
              icon={<Users size={26} strokeWidth={1.4} color={THEME.textMuted} />}
              title={q ? "No matching team members" : "No one else here yet"}
              hint={q ? "Try clearing your search filter." : "Add employees manually by email or upload a spreadsheet so they join automatically."}
            />
          ) : (
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
                <thead>
                  <tr>
                    <Th>Employee</Th>
                    <Th>Department / ID</Th>
                    <Th>Role</Th>
                    <Th align="right">Claims</Th>
                    <Th align="right">Expenses</Th>
                    <Th align="right">Flagged</Th>
                    <Th align="right">Spend ({data?.base_currency})</Th>
                    <Th>Change role</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map(u => (
                    <tr key={u.id}>
                      <Td style={{ color: THEME.textPrimary, fontWeight: 600 }}>
                        <button
                          onClick={() => setOpenId(u.id)}
                          style={{
                            background: "none", border: "none", padding: 0, cursor: "pointer",
                            font: "inherit", color: THEME.textPrimary, fontWeight: 650,
                            display: "inline-flex", alignItems: "center", gap: 4, textAlign: "left",
                          }}>
                          {u.full_name || "—"}
                          <ChevronRight size={13} strokeWidth={2} color={THEME.textMuted} />
                        </button>
                        {u.is_self && (
                          <span style={{ ...T.micro, color: THEME.textMuted, marginLeft: 6 }}>you</span>
                        )}
                        {u.email && (
                          <div style={{ ...T.small, fontSize: 11.5, color: THEME.textMuted, fontWeight: 400 }}>
                            {u.email}
                          </div>
                        )}
                      </Td>
                      <Td>
                        <div style={{ fontSize: 12.5, color: THEME.textPrimary }}>{u.department || "General"}</div>
                        {u.employee_id_code && (
                          <div style={{ fontSize: 11, color: THEME.textMuted }}>{u.employee_id_code}</div>
                        )}
                      </Td>
                      <Td><RoleBadge role={u.role} /></Td>
                      <Td align="right" mono>{u.claims ?? 0}</Td>
                      <Td align="right" mono>{u.expenses}</Td>
                      <Td align="right" mono style={{ color: u.flagged ? THEME.amber : THEME.textMuted }}>
                        {u.flagged}
                      </Td>
                      <Td align="right" mono>{money(u.spend, data?.base_currency)}</Td>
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
                            {(data?.assignable_roles || []).map(r => (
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
      ) : (
        <Card title="Pre-Approved Roster (awaiting employee sign-in)" pad={false}>
          {loading ? (
            <EmptyState title="Loading roster…" />
          ) : !filteredRoster.length ? (
            <EmptyState
              icon={<UserPlus size={26} strokeWidth={1.4} color={THEME.textMuted} />}
              title={q ? "No matching roster entries" : "No pending invites"}
              hint="Use Add Employee or Upload List (.xlsx) to pre-approve staff by work email."
            />
          ) : (
            <TableWrap>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
                <thead>
                  <tr>
                    <Th>Name & Email</Th>
                    <Th>Employee ID</Th>
                    <Th>Department</Th>
                    <Th>Assigned Role</Th>
                    <Th>Status</Th>
                    <Th align="right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRoster.map(r => (
                    <tr key={r.id}>
                      <Td>
                        <div style={{ fontWeight: 650, color: THEME.textPrimary }}>{r.full_name}</div>
                        <div style={{ fontSize: 12, color: THEME.textMuted }}>{r.email}</div>
                      </Td>
                      <Td mono>{r.employee_id_code || "—"}</Td>
                      <Td>{r.department || "General"}</Td>
                      <Td><RoleBadge role={r.role} /></Td>
                      <Td>
                        <span style={{
                          fontSize: 11.5, fontWeight: 650, color: THEME.green,
                          background: "rgba(34, 197, 94, 0.1)", padding: "3px 8px", borderRadius: 999,
                        }}>
                          Pre-approved
                        </span>
                      </Td>
                      <Td align="right">
                        <button
                          onClick={() => removeRosterEntry(r.id, r.email)}
                          disabled={busy === r.id}
                          style={{
                            background: "transparent", border: `1px solid ${THEME.border}`,
                            borderRadius: R.sm, padding: "4px 8px", cursor: "pointer",
                            color: THEME.red, fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4,
                          }}
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}

      {openId && (
        <PersonDetail
          userId={openId}
          people={data?.users || []}
          onClose={() => setOpenId(null)}
          onChanged={(message) => { setFlash(message); load() }}
        />
      )}

      {/* Manual Add Employee Modal */}
      {showAddModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setShowAddModal(false) }}
          style={{
            position: "fixed", inset: 0, zIndex: 1200,
            background: "rgba(31, 14, 6, 0.5)", backdropFilter: "blur(6px)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
          }}
        >
          <div style={{
            background: "#FFFFFF", borderRadius: 14, maxWidth: 460, width: "100%",
            border: `1px solid ${THEME.border}`, padding: 26, boxShadow: "0 20px 40px rgba(0,0,0,0.15)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: THEME.accentDim, display: "grid", placeItems: "center", color: THEME.accent }}>
                  <UserPlus size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: THEME.creole }}>
                    Add Employee
                  </h3>
                  <p style={{ margin: 0, fontSize: 12, color: THEME.textSecond }}>
                    Pre-approve by work email so they join automatically on sign-up.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                style={{ background: "none", border: "none", cursor: "pointer", color: THEME.textMuted }}
              >
                <X size={18} />
              </button>
            </div>

            {inviteError && (
              <div style={{ background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: 8, padding: "9px 12px", color: "#B91C1C", fontSize: 13, marginBottom: 14 }}>
                {inviteError}
              </div>
            )}

            <form onSubmit={handleAddEmployee}>
              <label style={{ display: "block", fontSize: 12.5, fontWeight: 650, marginBottom: 5 }}>Full Name *</label>
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                autoFocus
                style={{ width: "100%", padding: "9px 11px", borderRadius: 8, border: `1px solid ${THEME.border}`, fontSize: 13.5, marginBottom: 12, boxSizing: "border-box", fontFamily: "inherit" }}
              />

              <label style={{ display: "block", fontSize: 12.5, fontWeight: 650, marginBottom: 5 }}>Work Email *</label>
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="priya@company.com"
                style={{ width: "100%", padding: "9px 11px", borderRadius: 8, border: `1px solid ${THEME.border}`, fontSize: 13.5, marginBottom: 12, boxSizing: "border-box", fontFamily: "inherit" }}
              />

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12.5, fontWeight: 650, marginBottom: 5 }}>Role</label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value)}
                    style={{ width: "100%", padding: "9px 10px", borderRadius: 8, border: `1px solid ${THEME.border}`, fontSize: 13.5, background: "#fff", fontFamily: "inherit" }}
                  >
                    <option value="employee">Employee</option>
                    <option value="manager">Manager</option>
                    <option value="finance">Finance</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12.5, fontWeight: 650, marginBottom: 5 }}>Department</label>
                  <input
                    type="text"
                    value={inviteDept}
                    onChange={(e) => setInviteDept(e.target.value)}
                    placeholder="e.g. Sales"
                    style={{ width: "100%", padding: "9px 11px", borderRadius: 8, border: `1px solid ${THEME.border}`, fontSize: 13.5, boxSizing: "border-box", fontFamily: "inherit" }}
                  />
                </div>
              </div>

              <label style={{ display: "block", fontSize: 12.5, fontWeight: 650, marginBottom: 5 }}>Employee ID (optional)</label>
              <input
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="e.g. EMP-104"
                style={{ width: "100%", padding: "9px 11px", borderRadius: 8, border: `1px solid ${THEME.border}`, fontSize: 13.5, marginBottom: 18, boxSizing: "border-box", fontFamily: "inherit" }}
              />

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <Button type="button" onClick={() => setShowAddModal(false)}>Cancel</Button>
                <Button type="submit" variant="primary" disabled={inviting}>
                  {inviting ? "Adding…" : "Add to Company"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showUploadModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) { setShowUploadModal(false); setUploadError(""); setUploadSuccess("") } }}
          style={{
            position: "fixed", inset: 0, zIndex: 1200,
            background: "rgba(31, 14, 6, 0.5)", backdropFilter: "blur(6px)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
          }}
        >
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
                    Upload Employee List (.xlsx / .csv)
                  </h3>
                  <p style={{ margin: 0, fontSize: 12, color: THEME.textSecond }}>
                    Employees listed in this file will be automatically approved upon sign-up.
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

            <div
              style={{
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
                {uploading ? "Parsing & Importing..." : "Click to select .xlsx or .csv spreadsheet"}
              </div>
              <div style={{ fontSize: 12, color: THEME.textMuted }}>
                Columns: Employee ID, Full Name, Email, Role, Department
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
