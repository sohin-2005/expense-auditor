import { useState, useEffect } from "react"
import axios from "axios"
import { Car, MapPin, Calculator, CheckCircle2, Map as MapIcon, Sparkles, AlertTriangle, Settings2 } from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money } from "../theme/tokens"
import { Card, PageHeader, Button, EmptyState, Notice, Input, Select } from "../components/ui"
import MileageMapPicker from "../components/MileageMapPicker"

// Mileage is the one claim with nothing to photograph. The amount is
// distance x the company rate, computed server-side in code rather than by a
// model — so this form can show the employee exactly what they will be paid
// before they submit it, which no receipt upload can do.
export default function MileagePage({ profile, capabilities = {}, setPage }) {
  const [rate, setRate] = useState(null)
  const [loadingRate, setLoadingRate] = useState(true)
  const [unit, setUnit] = useState("km")
  const [showMap, setShowMap] = useState(true)
  const [applyingPreset, setApplyingPreset] = useState(false)
  const [flash, setFlash] = useState("")

  const [form, setForm] = useState({
    distance: "", transaction_date: new Date().toISOString().slice(0, 10),
    from_location: "", to_location: "", business_purpose: "",
    cost_center: "", project_code: "",
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [saved, setSaved] = useState(null)

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const canConfigure = Boolean(
    capabilities.manage_rates ||
    capabilities.edit_policy ||
    rate?.can_configure ||
    ["finance", "admin"].includes(profile?.role?.toLowerCase())
  )

  const handleRouteCalculated = (route) => {
    setForm(f => ({
      ...f,
      distance: String(route.distance),
      from_location: route.fromLocation || f.from_location,
      to_location: route.toLocation || f.to_location,
    }))
  }

  const loadRate = async (u) => {
    setLoadingRate(true)
    try {
      const token = await getToken()
      const r = await axios.get(`${API}/expenses/mileage-rate?unit=${u}`, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      setRate(r.data)
    } catch {
      setRate({ available: false, detail: "Could not read the mileage rate." })
    }
    setLoadingRate(false)
  }

  useEffect(() => { loadRate(unit) }, [unit])

  const applyPreset = async (presetKey) => {
    setApplyingPreset(true); setError(""); setFlash("")
    try {
      const token = await getToken()
      const res = await axios.post(`${API}/finance/quick-setup-mileage`, { preset: presetKey }, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      setFlash(`Applied standard ${res.data?.label || presetKey} rates! You can now claim your journey.`)
      await loadRate(unit)
    } catch (e) {
      setError(e.response?.data?.detail || "Could not apply quick preset rate.")
    }
    setApplyingPreset(false)
  }

  const distance = parseFloat(form.distance)
  const preview = (rate?.available && distance > 0)
    ? distance * Number(rate.rate)
    : null

  const submit = async () => {
    setError(""); setSaved(null)
    if (!(distance > 0)) { setError("Enter the distance travelled or select route on the map."); return }
    if (!form.business_purpose.trim()) { setError("Describe the business purpose."); return }
    setSaving(true)
    try {
      const token = await getToken()
      const body = new FormData()
      body.append("distance", String(distance))
      body.append("unit", unit)
      body.append("employee_name", profile?.full_name || "")
      Object.entries(form).forEach(([k, v]) => { if (k !== "distance") body.append(k, v) })
      const r = await axios.post(`${API}/expenses/mileage`, body, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      setSaved(r.data)
      setForm(f => ({ ...f, distance: "", from_location: "", to_location: "", business_purpose: "" }))
    } catch (e) {
      setError(e.response?.data?.detail || "Could not save that journey.")
    }
    setSaving(false)
  }

  const field = { borderRadius: R.sm, padding: "10px 11px", background: THEME.surface }

  return (
    <div style={{ padding: `${S.xl}px ${S.xl}px`, maxWidth: 840, margin: "0 auto" }}>
      <PageHeader
        title="Mileage"
        subtitle="Claim a journey in your own vehicle. Use the interactive map to calculate actual road distance or enter manually — reimbursed at your company's rate."
      />

      {error && <Notice tone="bad">{error}</Notice>}
      {flash && <Notice tone="good">{flash}</Notice>}

      {saved && (
        <Notice tone="good">
          <strong>Journey saved.</strong>{" "}
          {money(saved.computed.amount, saved.computed.currency)} added to your
          unfiled expenses.{" "}
          <button onClick={() => setPage?.("expenses")} style={linkBtn}>View it</button>
        </Notice>
      )}

      {/* When no rate is configured for the company */}
      {!loadingRate && !rate?.available && (
        <div style={{
          background: "rgba(245, 158, 11, 0.08)",
          border: `1px solid ${THEME.amber}`,
          borderRadius: R.md,
          padding: "16px 18px",
          marginBottom: S.lg,
        }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <AlertTriangle size={20} color={THEME.amber} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: THEME.textPrimary, marginBottom: 4 }}>
                No mileage rate is set for your company
              </div>
              <div style={{ fontSize: 13, color: THEME.textSecond, lineHeight: 1.5, marginBottom: 12 }}>
                {rate?.detail || "No mileage rate has been set for your company."} Until an active rate is configured on file,
                mileage cannot be claimed because there is no defensible amount to pay.
              </div>

              {canConfigure ? (
                <div style={{
                  background: THEME.surface,
                  border: `1px solid ${THEME.border}`,
                  borderRadius: R.sm,
                  padding: "12px 14px",
                  marginTop: 8,
                }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: THEME.textPrimary, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                    <Sparkles size={14} color={THEME.blue} />
                    <span>You have Finance / Admin permissions. Activate standard mileage rates now:</span>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <Button variant="primary" onClick={() => applyPreset("india")} disabled={applyingPreset}>
                      ⚡ Set India Rate (₹12/km & ₹19.30/mi)
                    </Button>
                    <Button onClick={() => applyPreset("us")} disabled={applyingPreset}>
                      ⚡ Set US IRS Rate ($0.67/mi & $0.42/km)
                    </Button>
                    <Button variant="ghost" onClick={() => setPage?.("finance")}>
                      ⚙️ Full Company Governance Panel
                    </Button>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: THEME.textMuted }}>
                  Ask your finance team or administrator to configure your company's rates under <strong>Finance Desk → Company Configuration</strong>.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Active Rate Indicator */}
      {!loadingRate && rate?.available && (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          background: "rgba(34, 197, 94, 0.08)", border: `1px solid rgba(34, 197, 94, 0.3)`,
          borderRadius: R.md, padding: "10px 16px", marginBottom: S.md,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: THEME.textPrimary }}>
            <Car size={16} color={THEME.green} />
            <span>
              Company Reimbursement Rate: <strong>{rate.currency} {rate.rate}</strong> per {unit}
            </span>
          </div>
          {canConfigure && (
            <button
              onClick={() => setPage?.("finance")}
              style={{
                background: "none", border: "none", color: THEME.blue,
                fontSize: 12, fontWeight: 600, cursor: "pointer", textDecoration: "underline",
              }}
            >
              ⚙️ Manage Company Rates
            </button>
          )}
        </div>
      )}

      {/* Interactive Map Picker Section */}
      <div style={{ marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, display: "flex", alignItems: "center", gap: 6 }}>
          <MapIcon size={16} color={THEME.blue} />
          <span>Interactive Route & Distance Map</span>
        </div>
        <button
          type="button"
          onClick={() => setShowMap(!showMap)}
          style={{
            background: "none", border: `1px solid ${THEME.border}`, borderRadius: R.sm,
            padding: "5px 12px", fontSize: 12, cursor: "pointer", color: THEME.blue, fontWeight: 600
          }}
        >
          {showMap ? "Hide Map" : "🗺️ Open Interactive Map"}
        </button>
      </div>

      {showMap && (
        <MileageMapPicker
          unit={unit}
          initialFrom={form.from_location}
          initialTo={form.to_location}
          onRouteCalculated={handleRouteCalculated}
        />
      )}

      <Card title="Journey Details">
        <div style={{ display: "grid", gap: S.md,
                      gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
          <Input label="Distance" required value={form.distance} inputMode="decimal"
                 placeholder="Auto-calculated from map or type distance" style={field}
                 onChange={e => set("distance", e.target.value)} />
          <Select label="Unit" value={unit} style={field}
                  onChange={e => setUnit(e.target.value)}>
            <option value="km">Kilometres (km)</option>
            <option value="mi">Miles (mi)</option>
          </Select>
          <Input label="Date" type="date" required value={form.transaction_date}
                 style={field} onChange={e => set("transaction_date", e.target.value)} />
        </div>

        <div style={{ display: "grid", gap: S.md,
                      gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                      marginTop: S.sm }}>
          <Input label="From" value={form.from_location} placeholder="Office, Home, etc."
                 style={field} onChange={e => set("from_location", e.target.value)} />
          <Input label="To" value={form.to_location} placeholder="Client site, Airport, etc."
                 style={field} onChange={e => set("to_location", e.target.value)} />
        </div>

        <Input label="Business purpose" required value={form.business_purpose}
               placeholder="Client visit, on-site support, team workshop…"
               style={{ ...field, marginTop: S.sm }}
               onChange={e => set("business_purpose", e.target.value)} />

        <div style={{ display: "grid", gap: S.md,
                      gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                      marginTop: S.sm }}>
          <Input label="Cost centre (optional)" value={form.cost_center} placeholder="e.g. Sales"
                 style={field} onChange={e => set("cost_center", e.target.value)} />
          <Input label="Project code (optional)" value={form.project_code} placeholder="e.g. PRJ-402"
                 style={field} onChange={e => set("project_code", e.target.value)} />
        </div>

        {/* Live reimbursement computation */}
        <div style={{
          display: "flex", justifyContent: "space-between", alignItems: "baseline",
          padding: `${S.md}px 0`, marginTop: S.md,
          borderTop: `1px solid ${THEME.border}`,
        }}>
          <div>
            <div style={{ ...T.small, color: THEME.textSecond }}>Reimbursement</div>
            <div style={{ ...T.h2, color: THEME.textPrimary, fontVariantNumeric: "tabular-nums" }}>
              {preview != null && rate?.currency
                ? money(preview, rate.currency)
                : "—"}
            </div>
          </div>
          {rate?.available && (
            <div style={{ ...T.small, color: THEME.textSecond, textAlign: "right" }}>
              {rate.currency} {rate.rate} per {rate.unit}
              <div style={{ ...T.small, fontSize: 11, color: THEME.textMuted }}>
                effective {String(rate.effective_from || "").slice(0, 10)}
              </div>
            </div>
          )}
        </div>

        <Button variant="primary" onClick={submit}
                disabled={saving || !rate?.available}
                style={{ width: "100%", justifyContent: "center", padding: "11px 16px" }}>
          <Car size={15} strokeWidth={1.9} />
          {saving ? "Saving…" : "Add mileage claim"}
        </Button>
      </Card>

      <div style={{ marginTop: S.lg }}>
        <Card title="How this is calculated">
          <div style={{ display: "grid", gap: S.md }}>
            <Row icon={<Calculator size={15} strokeWidth={1.8} color={THEME.accent} />}
                 title="Arithmetic, not judgement"
                 body="Distance times your company's published rate. No AI model is involved, so the figure is exact, instant, and identical every time." />
            <Row icon={<MapPin size={15} strokeWidth={1.8} color={THEME.blue} />}
                 title="The route is recorded"
                 body="From and to are stored with the claim, so an approver can see what the journey was for without asking." />
            <Row icon={<CheckCircle2 size={15} strokeWidth={1.8} color={THEME.green} />}
                 title="Approved on submission"
                 body="The rate is the rule, so there is nothing to audit at line level. Policy limits on total mileage are applied when the claim is reviewed." />
          </div>
        </Card>
      </div>
    </div>
  )
}

const Row = ({ icon, title, body }) => (
  <div style={{ display: "flex", gap: S.md, alignItems: "flex-start" }}>
    <span style={{ marginTop: 2, flexShrink: 0 }}>{icon}</span>
    <div>
      <div style={{ ...T.body, fontWeight: 650, color: THEME.textPrimary }}>{title}</div>
      <div style={{ ...T.small, color: THEME.textSecond, lineHeight: 1.6 }}>{body}</div>
    </div>
  </div>
)

const linkBtn = {
  background: "none", border: "none", padding: 0, cursor: "pointer",
  color: THEME.accent, fontWeight: 700, fontSize: "inherit", fontFamily: "inherit",
  textDecoration: "underline", textUnderlineOffset: 2,
}
