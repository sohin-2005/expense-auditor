import { useState, useEffect } from "react"
import axios from "axios"
import {
  RefreshCw, AlertTriangle, FileText, Plus, ShieldCheck, Coins,
  Car, SlidersHorizontal, Building2, Tag, Check, Sparkles, Trash2,
  Settings2, ArrowRight, ShieldAlert, CheckCircle2,
} from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, S, R, T, money } from "../theme/tokens"
import { toast } from "../lib/toast"
import {
  Card, PageHeader, Button, TableWrap, Th, Td,
  EmptyState, Input, Select, ConfirmDialog,
} from "../components/ui"

export default function FinanceDashboard({ profile, capabilities = {}, setPage }) {
  const [activeTab, setActiveTab] = useState("queue") // "queue" | "governance"
  const [data, setData] = useState(null)
  const [rates, setRates] = useState(null)
  const [companySettings, setCompanySettings] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [flash, setFlash] = useState("")

  // FX Rates
  const [newCode, setNewCode] = useState("")
  const [newRate, setNewRate] = useState("")
  const [savingRate, setSavingRate] = useState(false)

  // Mileage rate add/edit
  const [mileageUnit, setMileageUnit] = useState("km")
  const [mileageRate, setMileageRate] = useState("")
  const [mileageCurrency, setMileageCurrency] = useState("INR")
  const [confirmRate, setConfirmRate] = useState(null)
  const [deletingRate, setDeletingRate] = useState(false)
  const [mileageEffective, setMileageEffective] = useState(new Date().toISOString().slice(0, 10))
  const [savingMileage, setSavingMileage] = useState(false)
  const [applyingPreset, setApplyingPreset] = useState(false)

  // Company Governance Form
  const [companyForm, setCompanyForm] = useState({
    name: "",
    gstin: "",
    domain: "",
    currency: "INR",
    auto_approval_limit: "2000",
    receipt_mandatory_limit: "500",
    submission_window_days: "30",
    daily_meal_cap: "1500",
    category_allowances: {
      Utilities: "1000",
      Meals: "5000",
      "Ground Transportation": "3000",
      Software: "2500",
      "Office Supplies": "2000",
      Lodging: "15000",
      Airfare: "25000",
    },
    require_project_code: false,
    finance_contact_email: "",
    flagged_categories: ["Alcohol", "Personal Entertainment", "Gambling", "Traffic Fines"],
  })
  const [newFlaggedCategory, setNewFlaggedCategory] = useState("")
  const [savingCompany, setSavingCompany] = useState(false)

  const canEditRates = Boolean(capabilities.manage_rates || capabilities.edit_policy)
  const isFinanceOrAdmin = canEditRates || ["finance", "admin"].includes(profile?.role?.toLowerCase())

  const load = async () => {
    setLoading(true); setError("")
    try {
      const token = await getToken()
      const headers = { Authorization: `Bearer ${token}` }
      const [overview, fx, comp] = await Promise.allSettled([
        axios.get(`${API}/finance/overview`, { headers, timeout: API_TIMEOUT_MS }),
        canEditRates
          ? axios.get(`${API}/admin/fx-rates`, { headers, timeout: API_TIMEOUT_MS })
          : Promise.resolve({ data: null }),
        axios.get(`${API}/finance/company-settings`, { headers, timeout: API_TIMEOUT_MS }),
      ])

      if (overview.status === "fulfilled") setData(overview.value.data)
      else setError(overview.reason?.response?.data?.detail || "Could not load the finance overview.")

      if (fx.status === "fulfilled" && fx.value.data) setRates(fx.value.data)

      if (comp.status === "fulfilled" && comp.value.data) {
        const c = comp.value.data
        setCompanySettings(c)
        const s = c.settings || {}
        setCompanyForm({
          name: c.name || "",
          gstin: c.gstin || "",
          domain: c.domain || "",
          currency: c.currency || c.base_currency || "INR",
          auto_approval_limit: String(s.auto_approval_limit ?? 2000),
          receipt_mandatory_limit: String(s.receipt_mandatory_limit ?? 500),
          submission_window_days: String(s.submission_window_days ?? 30),
          daily_meal_cap: String(s.daily_meal_cap ?? 1500),
          category_allowances: Object.fromEntries(
            Object.entries({
              Utilities: 1000,
              Meals: 5000,
              "Ground Transportation": 3000,
              Software: 2500,
              "Office Supplies": 2000,
              Lodging: 15000,
              Airfare: 25000,
              ...(s.category_allowances || {}),
            }).map(([k, v]) => [k, String(v ?? 0)])
          ),
          require_project_code: Boolean(s.require_project_code),
          finance_contact_email: s.finance_contact_email || "",
          flagged_categories: s.flagged_categories || ["Alcohol", "Personal Entertainment", "Gambling", "Traffic Fines"],
        })
        setMileageCurrency(c.currency || c.base_currency || "INR")
      }
    } catch (e) {
      setError(e.response?.data?.detail || "Could not load the finance overview.")
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  // Add FX Rate
  const addRate = async () => {
    const code = newCode.trim().toUpperCase()
    const rate = parseFloat(newRate)
    if (!code) { toast.error("Enter a currency code."); return }
    if (!(rate > 0)) { toast.error("Enter a rate greater than zero."); return }
    setSavingRate(true); setError(""); setFlash("")
    try {
      const token = await getToken()
      await axios.post(`${API}/admin/fx-rates`,
        { currency: code, rate_to_base: rate },
        { headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS })
      toast.success(`Rate saved for ${code}`)
      setNewCode(""); setNewRate("")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not save that rate.")
    }
    setSavingRate(false)
  }

  // Add / Update Mileage Rate
  const saveMileageRate = async () => {
    const rateNum = parseFloat(mileageRate)
    if (!(rateNum > 0)) { toast.error("Enter a mileage rate greater than zero."); return }
    setSavingMileage(true); setError(""); setFlash("")
    try {
      const token = await getToken()
      await axios.post(`${API}/finance/mileage-rate`, {
        unit: mileageUnit,
        rate: rateNum,
        currency: (mileageCurrency || "INR").trim().toUpperCase(),
        effective_from: mileageEffective || new Date().toISOString().slice(0, 10),
      }, { headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS })
      toast.success(`Mileage rate saved (${mileageCurrency} ${rateNum} / ${mileageUnit})`)
      setMileageRate("")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not save mileage rate.")
    }
    setSavingMileage(false)
  }

  // Delete Mileage Rate
  const deleteMileageRate = (unit, effective_from) => {
    setConfirmRate({ unit, effective_from })
  }

  const confirmDeleteMileageRate = async () => {
    if (!confirmRate) return
    const { unit, effective_from } = confirmRate
    setDeletingRate(true); setError(""); setFlash("")
    try {
      const token = await getToken()
      const url = effective_from
        ? `${API}/finance/mileage-rate?unit=${unit}&effective_from=${effective_from}`
        : `${API}/finance/mileage-rate?unit=${unit}`
      await axios.delete(url, { headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS })
      setConfirmRate(null)
      toast.success(`Mileage rate for ${unit} removed`)
      await load()
    } catch (e) {
      setConfirmRate(null)
      toast.error(e.response?.data?.detail || "Could not delete mileage rate.")
    }
    setDeletingRate(false)
  }

  // Quick Preset Mileage Setup
  const applyPreset = async (presetKey) => {
    setApplyingPreset(true); setError(""); setFlash("")
    try {
      const token = await getToken()
      const res = await axios.post(`${API}/finance/quick-setup-mileage`, { preset: presetKey }, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      toast.success(`Applied ${res.data?.label || presetKey} preset`)
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not apply quick preset.")
    }
    setApplyingPreset(false)
  }

  // Save Company Governance Settings
  const saveCompanySettings = async (e) => {
    e?.preventDefault?.()
    setSavingCompany(true); setError(""); setFlash("")
    try {
      const token = await getToken()
      const payload = {
        name: companyForm.name.trim(),
        gstin: companyForm.gstin.trim(),
        domain: companyForm.domain.trim(),
        currency: companyForm.currency.trim().toUpperCase(),
        auto_approval_limit: parseFloat(companyForm.auto_approval_limit) || 0,
        receipt_mandatory_limit: parseFloat(companyForm.receipt_mandatory_limit) || 0,
        submission_window_days: parseInt(companyForm.submission_window_days) || 30,
        daily_meal_cap: parseFloat(companyForm.daily_meal_cap) || 0,
        category_allowances: Object.fromEntries(
          Object.entries(companyForm.category_allowances || {}).map(([k, v]) => [k, parseFloat(v) || 0])
        ),
        require_project_code: Boolean(companyForm.require_project_code),
        finance_contact_email: companyForm.finance_contact_email.trim(),
        flagged_categories: companyForm.flagged_categories,
      }
      await axios.post(`${API}/finance/company-settings`, payload, {
        headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
      })
      toast.success("Company settings updated")
      await load()
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not save company configuration.")
    }
    setSavingCompany(false)
  }

  // Category tags helper
  const addCategoryTag = () => {
    const trimmed = newFlaggedCategory.trim()
    if (!trimmed) return
    if (!companyForm.flagged_categories.includes(trimmed)) {
      setCompanyForm(f => ({
        ...f,
        flagged_categories: [...f.flagged_categories, trimmed],
      }))
    }
    setNewFlaggedCategory("")
  }

  const removeCategoryTag = (cat) => {
    setCompanyForm(f => ({
      ...f,
      flagged_categories: f.flagged_categories.filter(c => c !== cat),
    }))
  }

  const base = data?.base_currency || companySettings?.currency || "INR"
  const mileageRatesList = companySettings?.mileage_rates || []

  return (
    <div style={{ padding: `${S.xl}px ${S.xl}px`, maxWidth: 1140, margin: "0 auto" }}>
      <PageHeader
        title="Finance Desk"
        subtitle="Manage approval queues, fiscal policies, mileage rates, exchange rates, and company compliance rules."
        actions={
          <div style={{ display: "flex", gap: S.sm }}>
            <Button onClick={load} disabled={loading}>
              <RefreshCw size={14} strokeWidth={1.9} /> Refresh
            </Button>
          </div>
        }
      />

      {/* Primary Tab Switcher */}
      <div style={{
        display: "flex", gap: 10, marginBottom: S.lg,
        borderBottom: `1px solid ${THEME.border}`, paddingBottom: 10,
      }}>
        <button
          onClick={() => setActiveTab("queue")}
          style={{
            display: "flex", alignItems: "center", gap: 8,
            padding: "8px 18px", borderRadius: R.md, fontSize: 13, fontWeight: 650,
            cursor: "pointer", transition: "all 0.15s ease",
            background: activeTab === "queue" ? THEME.creole : "transparent",
            color: activeTab === "queue" ? "#fff" : THEME.textSecond,
            border: activeTab === "queue" ? `1px solid ${THEME.creole}` : `1px solid ${THEME.border}`,
          }}
        >
          <ShieldCheck size={16} />
          <span>Operational Queue</span>
          {data?.awaiting_decision > 0 && (
            <span style={{
              background: activeTab === "queue" ? "rgba(255,255,255,0.25)" : THEME.blue,
              color: "#fff", padding: "1px 7px", borderRadius: 999, fontSize: 11,
            }}>
              {data.awaiting_decision}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("governance")}
          style={{
            display: "flex", alignItems: "center", gap: 8,
            padding: "8px 18px", borderRadius: R.md, fontSize: 13, fontWeight: 650,
            cursor: "pointer", transition: "all 0.15s ease",
            background: activeTab === "governance" ? THEME.creole : "transparent",
            color: activeTab === "governance" ? "#fff" : THEME.textSecond,
            border: activeTab === "governance" ? `1px solid ${THEME.creole}` : `1px solid ${THEME.border}`,
          }}
        >
          <SlidersHorizontal size={16} />
          <span>Company & Policy Configuration</span>
          {mileageRatesList.length === 0 && (
            <span style={{
              background: THEME.amber, color: "#fff",
              padding: "1px 7px", borderRadius: 999, fontSize: 11, fontWeight: 700,
            }}>
              Action Needed
            </span>
          )}
        </button>
      </div>

      {activeTab === "queue" && (
        <>
          {mileageRatesList.length === 0 && (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              background: "rgba(245, 158, 11, 0.08)", border: `1px solid ${THEME.amber}`,
              borderRadius: R.md, padding: "14px 18px", marginBottom: S.lg,
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Car size={20} color={THEME.amber} />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary }}>
                    No Mileage Reimbursement Rate Configured
                  </div>
                  <div style={{ fontSize: 12, color: THEME.textSecond }}>
                    Employees cannot file mileage claims until a rate is set.
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <Button variant="primary" onClick={() => applyPreset("india")} disabled={applyingPreset}>
                  ⚡ Set India ₹12/km
                </Button>
                <Button onClick={() => setActiveTab("governance")}>
                  ⚙️ Configure Rates
                </Button>
              </div>
            </div>
          )}

          <div style={{ display: "grid", gap: S.lg, gridTemplateColumns: "1fr", marginBottom: S.lg }}>
            <Card title="Approval queue" pad={false}
                  action={<Button variant="ghost" onClick={() => setPage?.("approvals")}>Open approvals</Button>}>
              {loading ? <EmptyState title="Loading…" />
                : !data?.queue?.length ? (
                  <EmptyState
                    icon={<ShieldCheck size={24} strokeWidth={1.4} color={THEME.green} />}
                    title="Nothing waiting"
                    hint="Submitted claims appear here the moment an employee files them."
                  />
                ) : (
                  <TableWrap>
                    <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620 }}>
                      <thead>
                        <tr>
                          <Th>Claim</Th><Th>Employee</Th>
                          <Th align="right">Total ({base})</Th><Th>Submitted</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.queue.map(c => (
                          <tr key={c.id}>
                            <Td style={{ color: THEME.textPrimary, fontWeight: 600 }}>
                              {c.report_name || "Untitled claim"}
                            </Td>
                            <Td>{c.employee_name || "—"}</Td>
                            <Td align="right" mono>{money(c.total_amount, base)}</Td>
                            <Td>{(c.submitted_at || c.created_at || "").slice(0, 10) || "—"}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
            </Card>

            <Card title="Flagged for review" pad={false}>
              {loading ? <EmptyState title="Loading…" />
                : !data?.flagged?.length ? (
                  <EmptyState
                    icon={<ShieldCheck size={24} strokeWidth={1.4} color={THEME.green} />}
                    title="Nothing flagged"
                    hint="Claims whose expenses breached policy would show here."
                  />
                ) : (
                  <TableWrap>
                    <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620 }}>
                      <thead>
                        <tr>
                          <Th>Claim</Th><Th>Employee</Th>
                          <Th align="right">Total ({base})</Th><Th>Raised</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.flagged.map(c => (
                          <tr key={c.id}>
                            <Td style={{ color: THEME.textPrimary, fontWeight: 600 }}>
                              <AlertTriangle size={12} strokeWidth={2} color={THEME.amber}
                                             style={{ verticalAlign: -1, marginRight: 5 }} />
                              {c.report_name || "Untitled claim"}
                            </Td>
                            <Td>{c.employee_name || "—"}</Td>
                            <Td align="right" mono>{money(c.total_amount, base)}</Td>
                            <Td>{(c.created_at || "").slice(0, 10) || "—"}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
            </Card>
          </div>

          <div style={{ display: "grid", gap: S.lg,
                        gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
            <Card title="Active policy">
              {data?.policy ? (
                <>
                  <div style={{ display: "flex", gap: S.sm, alignItems: "center", marginBottom: S.sm }}>
                    <FileText size={18} strokeWidth={1.6} color={THEME.accent} />
                    <div>
                      <div style={{ ...T.body, fontWeight: 650, color: THEME.textPrimary }}>
                        {data.policy.file_name || "Policy.pdf"}
                      </div>
                      <div style={{ ...T.small, color: THEME.textMuted }}>
                        Version {data.policy.version ?? 1} · uploaded{" "}
                        {(data.policy.uploaded_at || "").slice(0, 10) || "—"}
                      </div>
                    </div>
                  </div>
                  <div style={{ ...T.small, color: THEME.textSecond, lineHeight: 1.6 }}>
                    Verdicts cite the version in force when they were made, so replacing
                    this policy will not restate decisions already taken against the old one.
                  </div>
                  <div style={{ marginTop: S.md }}>
                    <Button onClick={() => setPage?.("policy")}>Manage policy</Button>
                  </div>
                </>
              ) : (
                <EmptyState
                  title="No policy uploaded"
                  hint="Until one exists, expenses are audited against generic business rules."
                />
              )}
            </Card>

            {canEditRates && (
              <Card title={`Exchange rates → ${base}`}>
                <div style={{ ...T.small, color: THEME.textSecond, marginBottom: S.md, lineHeight: 1.6 }}>
                  An expense in a currency with no rate is excluded from every total
                  rather than added at 1:1. Nothing here is guessed.
                </div>

                {rates?.missing?.length > 0 && (
                  <div style={{ marginBottom: S.md }}>
                    {rates.missing.map(m => (
                      <div key={m.currency} style={{
                        display: "flex", justifyContent: "space-between", gap: S.sm,
                        ...T.small, padding: "5px 0", color: THEME.amber, fontWeight: 600,
                      }}>
                        <span>{m.currency} — no rate</span>
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>
                          {m.count} {m.count === 1 ? "expense" : "expenses"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {rates?.rates?.length > 0 && (
                  <div style={{ marginBottom: S.md }}>
                    {rates.rates.map(r => (
                      <div key={r.currency} style={{
                        display: "flex", justifyContent: "space-between", gap: S.sm,
                        ...T.small, padding: "5px 0", color: THEME.textSecond,
                        borderBottom: `1px solid ${THEME.border}`,
                      }}>
                        <span style={{ fontWeight: 600, color: THEME.textPrimary }}>
                          1 {r.currency}
                        </span>
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>
                          {r.rate_to_base} {base}
                          <span style={{ color: THEME.textMuted, marginLeft: 6 }}>
                            {String(r.rate_date || "").slice(0, 10)}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: "flex", gap: S.sm, alignItems: "flex-end" }}>
                  <div style={{ width: 96 }}>
                    <Input label="Currency" value={newCode} placeholder="INR"
                           onChange={e => setNewCode(e.target.value.toUpperCase())} />
                  </div>
                  <div style={{ flex: 1, minWidth: 96 }}>
                    <Input label={`Rate → ${base}`} value={newRate} placeholder="0.0120"
                           inputMode="decimal"
                           onChange={e => setNewRate(e.target.value)} />
                  </div>
                  <Button variant="primary" onClick={addRate} disabled={savingRate}
                          style={{ marginBottom: 14 }}>
                    <Plus size={14} strokeWidth={2.2} /> {savingRate ? "Saving…" : "Add"}
                  </Button>
                </div>
                <div style={{ ...T.small, fontSize: 11, color: THEME.textMuted, display: "flex",
                              gap: 6, alignItems: "flex-start" }}>
                  <Coins size={12} strokeWidth={1.8} style={{ marginTop: 2, flexShrink: 0 }} />
                  Rates are dated. Adding one today does not restate expenses that already
                  converted at an older rate.
                </div>
              </Card>
            )}
          </div>
        </>
      )}

      {/* ── COMPANY & POLICY CONFIGURATION TAB ── */}
      {activeTab === "governance" && (
        <div style={{ display: "grid", gap: S.xl }}>
          {/* 1. Mileage Rates Manager Card */}
          <Card title="Mileage Reimbursement Rates"
                action={
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <Sparkles size={14} color={THEME.blue} />
                    <span style={{ fontSize: 12, color: THEME.textSecond, fontWeight: 600 }}>
                      Quick standard presets:
                    </span>
                    <button
                      onClick={() => applyPreset("india")}
                      disabled={applyingPreset}
                      style={{
                        background: THEME.surfaceAlt, border: `1px solid ${THEME.border}`,
                        borderRadius: 6, padding: "4px 8px", fontSize: 11, cursor: "pointer", fontWeight: 600
                      }}
                    >
                      🇮🇳 India (₹12/km)
                    </button>
                    <button
                      onClick={() => applyPreset("us")}
                      disabled={applyingPreset}
                      style={{
                        background: THEME.surfaceAlt, border: `1px solid ${THEME.border}`,
                        borderRadius: 6, padding: "4px 8px", fontSize: 11, cursor: "pointer", fontWeight: 600
                      }}
                    >
                      🇺🇸 US ($0.67/mi)
                    </button>
                    <button
                      onClick={() => applyPreset("uk")}
                      disabled={applyingPreset}
                      style={{
                        background: THEME.surfaceAlt, border: `1px solid ${THEME.border}`,
                        borderRadius: 6, padding: "4px 8px", fontSize: 11, cursor: "pointer", fontWeight: 600
                      }}
                    >
                      🇬🇧 UK (£0.45/mi)
                    </button>
                  </div>
                }>
            <div style={{ ...T.small, color: THEME.textSecond, marginBottom: S.md, lineHeight: 1.6 }}>
              Mileage claims require an active rate for your company. Distance claimed on the interactive route map
              or manually entered is multiplied by this rate. Without a rate on file, mileage cannot be claimed.
            </div>

            {/* Existing Rates Table */}
            {mileageRatesList.length === 0 ? (
              <div style={{
                background: "rgba(245, 158, 11, 0.08)", border: `1px solid ${THEME.amber}`,
                borderRadius: R.md, padding: 16, marginBottom: S.lg,
              }}>
                <div style={{ fontWeight: 700, color: THEME.amber, marginBottom: 4 }}>
                  No mileage rate on file for {companySettings?.name || "your organization"}
                </div>
                <div style={{ fontSize: 13, color: THEME.textSecond }}>
                  Add a rate below or click one of the quick presets above to activate mileage claiming immediately.
                </div>
              </div>
            ) : (
              <div style={{ marginBottom: S.lg }}>
                <TableWrap>
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr>
                        <Th>Distance Unit</Th>
                        <Th>Reimbursement Rate</Th>
                        <Th>Currency</Th>
                        <Th>Effective From</Th>
                        <Th align="right">Action</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {mileageRatesList.map((r, idx) => (
                        <tr key={`${r.unit}-${r.effective_from}-${idx}`}>
                          <Td style={{ fontWeight: 700, color: THEME.textPrimary }}>
                            {r.unit.toUpperCase()} (per {r.unit})
                          </Td>
                          <Td mono style={{ fontWeight: 700, color: THEME.green }}>
                            {r.currency} {r.rate}
                          </Td>
                          <Td>{r.currency}</Td>
                          <Td>{r.effective_from || "Current"}</Td>
                          <Td align="right">
                            <button
                              onClick={() => deleteMileageRate(r.unit, r.effective_from)}
                              title="Delete rate"
                              style={{
                                background: "none", border: "none", cursor: "pointer",
                                color: THEME.red, padding: 4, borderRadius: 4
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </div>
            )}

            {/* Add / Update Rate Form */}
            <div style={{
              background: THEME.surfaceAlt, border: `1px solid ${THEME.border}`,
              borderRadius: R.md, padding: 16,
            }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, marginBottom: 12 }}>
                Add or Update Mileage Rate
              </div>
              <div style={{ display: "grid", gap: S.md, gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", alignItems: "flex-end" }}>
                <div>
                  <Select label="Unit" value={mileageUnit} onChange={e => setMileageUnit(e.target.value)}>
                    <option value="km">Kilometers (km)</option>
                    <option value="mi">Miles (mi)</option>
                  </Select>
                </div>
                <div>
                  <Input
                    label="Rate per unit"
                    value={mileageRate}
                    placeholder="e.g. 12.00 or 0.67"
                    inputMode="decimal"
                    onChange={e => setMileageRate(e.target.value)}
                  />
                </div>
                <div>
                  <Input
                    label="Currency"
                    value={mileageCurrency}
                    placeholder="INR"
                    onChange={e => setMileageCurrency(e.target.value.toUpperCase())}
                  />
                </div>
                <div>
                  <Input
                    label="Effective Date"
                    type="date"
                    value={mileageEffective}
                    onChange={e => setMileageEffective(e.target.value)}
                  />
                </div>
                <div style={{ marginBottom: 14 }}>
                  <Button variant="primary" onClick={saveMileageRate} disabled={savingMileage}>
                    <Plus size={14} strokeWidth={2.2} /> {savingMileage ? "Saving…" : "Save Rate"}
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          {/* 2. Expense Policy Thresholds & Controls Card */}
          <form onSubmit={saveCompanySettings}>
            <Card title="Expense Policy Thresholds & Rules"
                  action={
                    <Button variant="primary" type="submit" disabled={savingCompany}>
                      <Check size={14} strokeWidth={2.2} /> {savingCompany ? "Saving Settings…" : "Save Governance Policy"}
                    </Button>
                  }>
              <div style={{ ...T.small, color: THEME.textSecond, marginBottom: S.lg, lineHeight: 1.6 }}>
                These parameters govern automated approval thresholds, receipt requirements, submission deadlines,
                and high-risk expense category flags across the organization.
              </div>

              <div style={{ display: "grid", gap: S.lg, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
                <div>
                  <Input
                    label={`Auto-Approval Threshold (${companyForm.currency})`}
                    type="number"
                    step="any"
                    value={companyForm.auto_approval_limit}
                    onChange={e => setCompanyForm(f => ({ ...f, auto_approval_limit: e.target.value }))}
                  />
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: -8, marginBottom: 12 }}>
                    Claims below this total with zero policy flags can auto-approve without manager intervention.
                  </div>
                </div>

                <div>
                  <Input
                    label={`Receipt Mandatory Threshold (${companyForm.currency})`}
                    type="number"
                    step="any"
                    value={companyForm.receipt_mandatory_limit}
                    onChange={e => setCompanyForm(f => ({ ...f, receipt_mandatory_limit: e.target.value }))}
                  />
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: -8, marginBottom: 12 }}>
                    Any expense equal to or exceeding this amount strictly requires an attached receipt image.
                  </div>
                </div>

                <div>
                  <Input
                    label="Submission Window (Days)"
                    type="number"
                    value={companyForm.submission_window_days}
                    onChange={e => setCompanyForm(f => ({ ...f, submission_window_days: e.target.value }))}
                  />
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: -8, marginBottom: 12 }}>
                    Transactions older than this number of days are flagged for late submission review.
                  </div>
                </div>

                <div>
                  <Input
                    label={`Daily Per-Diem Meal Cap (${companyForm.currency})`}
                    type="number"
                    step="any"
                    value={companyForm.daily_meal_cap}
                    onChange={e => setCompanyForm(f => ({ ...f, daily_meal_cap: e.target.value }))}
                  />
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: -8, marginBottom: 12 }}>
                    Maximum defensible single-day meal spend allowed without special executive sign-off.
                  </div>
                </div>
              </div>

              {/* Monthly Category Allowances */}
              <div style={{ marginTop: S.md, paddingTop: S.md, borderTop: `1px solid ${THEME.border}` }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, marginBottom: 4 }}>
                  Monthly Employee Allowances ({companyForm.currency})
                </div>
                <div style={{ fontSize: 12, color: THEME.textSecond, marginBottom: S.md }}>
                  Set monthly spending limits per category (e.g. Wi-Fi / Utilities, Meals, Travel). Employees see their remaining balance in My Spend.
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: S.sm }}>
                  {Object.entries(companyForm.category_allowances || {}).map(([cat, val]) => (
                    <Input
                      key={cat}
                      label={cat === "Utilities" ? "Utilities (Wi-Fi / Phone)" : cat}
                      type="number"
                      step="any"
                      value={val}
                      onChange={e => setCompanyForm(f => ({
                        ...f,
                        category_allowances: { ...(f.category_allowances || {}), [cat]: e.target.value },
                      }))}
                    />
                  ))}
                </div>
              </div>

              {/* High-Audit Flagged Categories */}
              <div style={{ marginTop: S.md, paddingTop: S.md, borderTop: `1px solid ${THEME.border}` }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary, marginBottom: 6 }}>
                  High-Risk Audit Categories
                </div>
                <div style={{ fontSize: 12, color: THEME.textSecond, marginBottom: S.sm }}>
                  Any expense matching these categories will be automatically flagged for mandatory human finance verification.
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: S.md }}>
                  {companyForm.flagged_categories.map(cat => (
                    <span
                      key={cat}
                      style={{
                        display: "inline-flex", alignItems: "center", gap: 6,
                        background: "rgba(239, 68, 68, 0.08)", border: `1px solid ${THEME.red}`,
                        color: THEME.red, borderRadius: 999, padding: "3px 10px", fontSize: 12, fontWeight: 600
                      }}
                    >
                      <span>{cat}</span>
                      <button
                        type="button"
                        onClick={() => removeCategoryTag(cat)}
                        style={{ background: "none", border: "none", color: THEME.red, cursor: "pointer", padding: 0 }}
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>

                <div style={{ display: "flex", gap: 8, maxWidth: 360 }}>
                  <Input
                    placeholder="e.g. Traffic Fines, Gambling"
                    value={newFlaggedCategory}
                    onChange={e => setNewFlaggedCategory(e.target.value)}
                    style={{ marginBottom: 0 }}
                  />
                  <Button type="button" onClick={addCategoryTag}>
                    + Add
                  </Button>
                </div>
              </div>

              {/* Checkbox Options */}
              <div style={{ marginTop: S.lg, paddingTop: S.md, borderTop: `1px solid ${THEME.border}` }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: THEME.textPrimary }}>
                  <input
                    type="checkbox"
                    checked={companyForm.require_project_code}
                    onChange={e => setCompanyForm(f => ({ ...f, require_project_code: e.target.checked }))}
                  />
                  <span>Enforce mandatory Project Code or Cost Center on all Travel & Mileage claims</span>
                </label>
              </div>

              {/* Fiscal Identity */}
              <div style={{ marginTop: S.xl, paddingTop: S.lg, borderTop: `1px solid ${THEME.border}` }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: THEME.textPrimary, marginBottom: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <Building2 size={16} color={THEME.blue} />
                  <span>Company Fiscal & Tax Profile</span>
                </div>

                <div style={{ display: "grid", gap: S.md, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
                  <div>
                    <Input
                      label="Company Legal Name"
                      value={companyForm.name}
                      onChange={e => setCompanyForm(f => ({ ...f, name: e.target.value }))}
                    />
                  </div>
                  <div>
                    <Input
                      label="GSTIN / Corporate Tax ID"
                      value={companyForm.gstin}
                      placeholder="e.g. 29ABCDE1234F1Z5"
                      onChange={e => setCompanyForm(f => ({ ...f, gstin: e.target.value.toUpperCase() }))}
                    />
                  </div>
                  <div>
                    <Input
                      label="Operating Base Currency"
                      value={companyForm.currency}
                      placeholder="INR"
                      onChange={e => setCompanyForm(f => ({ ...f, currency: e.target.value.toUpperCase() }))}
                    />
                  </div>
                  <div>
                    <Input
                      label="Corporate Domain"
                      value={companyForm.domain}
                      placeholder="e.g. acme.com"
                      onChange={e => setCompanyForm(f => ({ ...f, domain: e.target.value.toLowerCase() }))}
                    />
                  </div>
                  <div>
                    <Input
                      label="Finance Contact Email"
                      value={companyForm.finance_contact_email}
                      placeholder="finance@yourcompany.com"
                      onChange={e => setCompanyForm(f => ({ ...f, finance_contact_email: e.target.value }))}
                    />
                  </div>
                </div>

                <div style={{ marginTop: S.lg, display: "flex", justifyContent: "flex-end" }}>
                  <Button variant="primary" type="submit" disabled={savingCompany}>
                    <Check size={14} strokeWidth={2.2} /> {savingCompany ? "Saving Settings…" : "Save Company Configuration"}
                  </Button>
                </div>
              </div>
            </Card>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmRate)}
        title={`Delete mileage rate for ${confirmRate ? confirmRate.unit.toUpperCase() : ""}?`}
        message="Existing filed mileage expenses are not affected, but employees will no longer be able to file new claims using this rate."
        confirmLabel="Delete Rate"
        loading={deletingRate}
        onConfirm={confirmDeleteMileageRate}
        onCancel={() => setConfirmRate(null)}
      />
    </div>
  )
}
