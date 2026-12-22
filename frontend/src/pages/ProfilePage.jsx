import { useClerk } from "@clerk/react"
import { useState, useEffect, useRef } from "react"
import axios from "axios"
import { Camera, KeyRound, ShieldQuestion, Save, Building2 } from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, roleStyle } from "../theme/tokens"
import { toast } from "../lib/toast"
import { Card, PageHeader, Button, Input, Select, RoleBadge } from "../components/ui"

export default function ProfilePage({ onProfileUpdate, isMobile = false }) {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [flash, setFlash] = useState("")

  const [form, setForm] = useState({
    full_name: "", phone: "", job_title: "", company_name: "",
    bank_account_holder: "", bank_account_number: "", bank_ifsc: "", upi_id: "",
  })
  const [saving, setSaving] = useState(false)
  const fileRef = useRef(null)
  const [uploading, setUploading] = useState(false)

  const clerk = useClerk()

  const auth = async () => ({ Authorization: `Bearer ${await getToken()}` })

  const load = async () => {
    setLoading(true); setError("")
    try {
      const headers = await auth()
      const { data } = await axios.get(`${API}/profile`, { headers, timeout: API_TIMEOUT_MS })
      setProfile(data)
      setForm({
        full_name: data.full_name || "",
        phone: data.phone || "",
        job_title: data.job_title || "",
        company_name: data.company_name || "",
        bank_account_holder: data.bank_account_holder || "",
        bank_account_number: data.bank_account_number || "",
        bank_ifsc: data.bank_ifsc || "",
        upi_id: data.upi_id || "",
      })
    } catch (e) {
      setError("Could not load your profile.")
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const saveDetails = async () => {
    setSaving(true); setError(""); setFlash("")
    try {
      const r = await axios.patch(`${API}/profile`, form,
        { headers: await auth(), timeout: API_TIMEOUT_MS })
      setProfile(r.data.profile)
      // Keep the shell's copy in step so the sidebar name updates without a
      // reload. Role is not passed along — that comes from /me.
      onProfileUpdate?.(r.data.profile)
      toast.success("Profile updated")
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not save your details.")
    }
    setSaving(false)
  }

  const uploadAvatar = async (file) => {
    if (!file) return
    setUploading(true); setError(""); setFlash("")
    try {
      const body = new FormData()
      body.append("file", file)
      const r = await axios.post(`${API}/profile/avatar`, body,
        { headers: await auth(), timeout: API_TIMEOUT_MS })
      setProfile(p => ({ ...p, avatar_url: r.data.avatar_url }))
      toast.success("Photo updated")
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not upload that image.")
    }
    setUploading(false)
  }

  const field = { borderRadius: R.sm, padding: "10px 11px", background: THEME.surface }
  const rs = roleStyle(profile?.role)

  return (
    <div style={{ padding: isMobile ? `${S.lg}px ${S.md}px` : `${S.xl}px ${S.xl}px`,
                  maxWidth: 860, margin: "0 auto" }}>
      <PageHeader
        title="My Profile"
        subtitle="Your details, your photo, and the credentials that get you back in if you are locked out."
      />

      {loading ? (
        <Card><div style={{ ...T.body, color: THEME.textMuted }}>Loading your profile…</div></Card>
      ) : (
        <>
          {/* ── identity ── */}
          <Card title="Identity" style={{ marginBottom: S.lg }}>
            <div style={{ display: "flex", gap: S.lg, alignItems: "flex-start",
                          flexWrap: "wrap", marginBottom: S.lg }}>
              <div style={{ textAlign: "center" }}>
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  aria-label="Change profile photo"
                  style={{
                    width: 84, height: 84, borderRadius: R.pill, cursor: "pointer",
                    border: `1px solid ${THEME.border}`, padding: 0, overflow: "hidden",
                    background: THEME.accentDim, display: "grid", placeItems: "center",
                    position: "relative",
                  }}>
                  {profile?.avatar_url
                    ? <img src={profile.avatar_url} alt=""
                           style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    : <span style={{ fontSize: 26, fontWeight: 800, color: THEME.accent }}>
                        {initials(profile?.full_name)}
                      </span>}
                </button>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
                       onChange={e => uploadAvatar(e.target.files?.[0])} />
                <div style={{ ...T.small, fontSize: 11, color: THEME.textMuted, marginTop: 6 }}>
                  <Camera size={11} strokeWidth={1.9} style={{ verticalAlign: -1 }} />{" "}
                  {uploading ? "Uploading…" : "Change photo"}
                </div>
              </div>

              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ display: "flex", alignItems: "center", gap: S.sm, marginBottom: 4 }}>
                  <span style={{ ...T.title, color: THEME.textPrimary }}>
                    {profile?.full_name || "—"}
                  </span>
                  <RoleBadge role={profile?.role} />
                </div>
                <div style={{ ...T.small, color: THEME.textSecond }}>{profile?.email || "—"}</div>
                <div style={{ ...T.small, color: THEME.textMuted, marginTop: 6,
                              display: "flex", alignItems: "center", gap: 5 }}>
                  <Building2 size={12} strokeWidth={1.9} />
                  {profile?.company_name || profile?.company_id}
                  <span style={{ opacity: 0.6 }}>· tenant “{profile?.company_id}”</span>
                </div>
              </div>
            </div>

            <div style={{ display: "grid", gap: S.md,
                          gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr" }}>
              <Input label="Full name" required value={form.full_name} style={field}
                     onChange={e => set("full_name", e.target.value)} />
              <Input label="Job title" value={form.job_title} placeholder="Optional"
                     style={field} onChange={e => set("job_title", e.target.value)} />
              <Input label="Mobile number" value={form.phone} placeholder="+91 98765 43210"
                     style={field} onChange={e => set("phone", e.target.value)} />
              <Input label="Company name" value={form.company_name} placeholder="Acme Corporation"
                     style={field} onChange={e => set("company_name", e.target.value)} />
            </div>

            {/* The distinction matters and is invisible otherwise: renaming a
                company must never move anyone's data between tenants. */}
            <div style={{ ...T.small, fontSize: 11, color: THEME.textMuted, marginBottom: S.md }}>
              Your email and role are managed by your administrator. Company name is a
              label; the tenant key <code>{profile?.company_id}</code> is what scopes your
              data and only an administrator can change it.
            </div>

            <Button variant="primary" onClick={saveDetails} disabled={saving}>
              <Save size={14} strokeWidth={2} /> {saving ? "Saving…" : "Save details"}
            </Button>
          </Card>

          {/* ── payout details ── */}
          <Card title="Reimbursement Payout Details" style={{ marginBottom: S.lg }}>
            <div style={{ ...T.small, color: THEME.textSecond, marginBottom: S.md }}>
              Used by your finance team when releasing NEFT / UPI reimbursement batches.
            </div>
            <div style={{ display: "grid", gap: S.md,
                          gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr" }}>
              <Input label="Account Holder Name" value={form.bank_account_holder}
                     placeholder={profile?.full_name || "As per bank records"}
                     style={field} onChange={e => set("bank_account_holder", e.target.value)} />
              <Input label="UPI ID" value={form.upi_id} placeholder="name@okhdfcbank"
                     style={field} onChange={e => set("upi_id", e.target.value)} />
              <Input label="Bank Account Number" value={form.bank_account_number}
                     placeholder="Digits only" style={field}
                     onChange={e => set("bank_account_number", e.target.value)} />
              <Input label="IFSC / Routing Code" value={form.bank_ifsc} placeholder="HDFC0000060"
                     style={field} onChange={e => set("bank_ifsc", e.target.value.toUpperCase())} />
            </div>
            <Button variant="primary" onClick={saveDetails} disabled={saving} style={{ marginTop: S.xs }}>
              <Save size={14} strokeWidth={2} /> {saving ? "Saving…" : "Save payout details"}
            </Button>
          </Card>

          <Button onClick={() => clerk.openUserProfile()}>Manage sign-in settings</Button>
        </>
      )}
    </div>
  )
}

const initials = (name) =>
  String(name || "?").split(" ").filter(Boolean).slice(0, 2)
    .map(w => w[0]).join("").toUpperCase() || "?"
