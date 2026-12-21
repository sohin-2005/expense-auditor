import { useState, useEffect } from "react"
import axios from "axios"
import { Building2, UserCheck, ArrowRight, CheckCircle2, AlertCircle, LogOut } from "lucide-react"
import CompanyOnboardingPage from "./CompanyOnboardingPage"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { getAuthIntent, setAuthIntent, parsePublicPortal } from "../lib/router"
import { THEME, BRAND_LOGO } from "../theme/tokens"

export default function OnboardingGate({ authUser, clerkUser, onComplete, onSignOut }) {
  const initialPortal = typeof window !== "undefined" ? parsePublicPortal(window.location.pathname) : "overview"
  const initialIntent = getAuthIntent() || (initialPortal === "companies" ? "company" : initialPortal === "employees" ? "employee" : "choose")

  const [mode, setMode] = useState(initialIntent) // "choose" | "employee" | "company"
  const [companyCode, setCompanyCode] = useState("")
  const [fullName, setFullName] = useState(() => clerkUser?.fullName || authUser?.full_name || "")
  const [verifiedCompany, setVerifiedCompany] = useState(null)
  const [checkingCompany, setCheckingCompany] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  const resolvedUser = {
    id: authUser?.id,
    email: authUser?.email || clerkUser?.primaryEmailAddress?.emailAddress || "",
    full_name: fullName || clerkUser?.fullName || authUser?.full_name || "",
  }

  useEffect(() => {
    const clean = companyCode.trim().toLowerCase().replace(/[^a-z0-9-]/g, "")
    if (clean.length < 2) {
      setVerifiedCompany(null)
      return
    }
    const timer = setTimeout(async () => {
      setCheckingCompany(true)
      try {
        const res = await axios.get(`${API}/auth/company/${clean}`, { timeout: 6000 })
        setVerifiedCompany(res.data?.exists ? res.data : null)
      } catch {
        setVerifiedCompany(null)
      } finally {
        setCheckingCompany(false)
      }
    }, 280)
    return () => clearTimeout(timer)
  }, [companyCode])

  const handleJoinCompany = async (e) => {
    e.preventDefault()
    const cleanCode = companyCode.trim().toLowerCase().replace(/[^a-z0-9-]/g, "")
    if (cleanCode.length < 2) {
      setError("Enter your company code (e.g. acme).")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const token = await getToken()
      const res = await axios.post(
        `${API}/auth/employee/join`,
        {
          company_id: cleanCode,
          full_name: fullName.trim() || undefined,
        },
        {
          headers: { Authorization: `Bearer ${token}` },
          timeout: API_TIMEOUT_MS,
        }
      )
      setAuthIntent(null)
      onComplete?.(res.data)
    } catch (err) {
      setError(err.response?.data?.detail || err.message || "Could not join that company.")
      setSubmitting(false)
    }
  }

  if (mode === "company") {
    return (
      <CompanyOnboardingPage
        authUser={resolvedUser}
        cancelLabel="Join Existing Company Instead"
        onCancel={() => {
          setAuthIntent("employee")
          setMode("employee")
        }}
        onSignOut={onSignOut}
        onComplete={(data) => {
          setAuthIntent(null)
          onComplete?.(data)
        }}
      />
    )
  }

  return (
    <div style={{
      minHeight: "100vh",
      background: "#faf8f5",
      color: "#1F0E06",
      fontFamily: "'Google Sans', 'Google Sans Text', system-ui, -apple-system, sans-serif",
      display: "flex",
      flexDirection: "column",
    }}>
      <header style={{
        background: "#ffffff",
        borderBottom: "1px solid #eeeae5",
        padding: "16px 32px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={BRAND_LOGO} alt="Audixa" width={28} height={28} style={{ borderRadius: 6 }} />
          <span style={{ fontFamily: "var(--font-logo, 'Maggle', serif)", fontSize: 24, color: "#1F0E06", lineHeight: 1 }}>
            audixa
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 13, color: "#574136" }}>{resolvedUser.email}</span>
          <button
            onClick={onSignOut}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6,
              background: "#ffffff", border: "1px solid #ded8d2", borderRadius: 8,
              padding: "7px 12px", fontSize: 12.5, fontWeight: 600, color: "#1F0E06", cursor: "pointer",
            }}
          >
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </header>

      <main style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "36px 20px" }}>
        {mode === "choose" ? (
          <div style={{ maxWidth: 820, width: "100%" }}>
            <div style={{ textAlign: "center", marginBottom: 32 }}>
              <h1 style={{ fontSize: 32, fontWeight: 850, margin: "0 0 10px", letterSpacing: "-0.02em" }}>
                How would you like to use Audixa?
              </h1>
              <p style={{ fontSize: 15, color: "#574136", margin: 0 }}>
                Signed in as <strong>{resolvedUser.email}</strong>. Choose whether you are joining an existing company or setting up a new one.
              </p>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 20 }}>
              <div
                onClick={() => { setAuthIntent("employee"); setMode("employee"); setError("") }}
                style={{
                  background: "#ffffff", border: "1px solid #e5dfd7", borderRadius: 16,
                  padding: 28, cursor: "pointer", boxShadow: "0 4px 16px rgba(31, 14, 6, 0.04)",
                }}
              >
                <div style={{
                  width: 44, height: 44, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
                  display: "grid", placeItems: "center", marginBottom: 16,
                }}>
                  <UserCheck size={22} color="#1F0E06" />
                </div>
                <h2 style={{ fontSize: 19, fontWeight: 800, margin: "0 0 8px" }}>Join Your Company</h2>
                <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.55, margin: "0 0 18px" }}>
                  For employees submitting receipts, mileage, and expense claims under an existing company workspace.
                </p>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5, fontWeight: 700, color: "#496b12" }}>
                  Enter Company Code <ArrowRight size={15} />
                </span>
              </div>

              <div
                onClick={() => { setAuthIntent("company"); setMode("company"); setError("") }}
                style={{
                  background: "#1F0E06", color: "#ffffff", border: "1px solid #1F0E06", borderRadius: 16,
                  padding: 28, cursor: "pointer", boxShadow: "0 10px 28px rgba(31, 14, 6, 0.14)",
                }}
              >
                <div style={{
                  width: 44, height: 44, borderRadius: 10, background: "#C6E385",
                  display: "grid", placeItems: "center", marginBottom: 16,
                }}>
                  <Building2 size={22} color="#1F0E06" />
                </div>
                <h2 style={{ fontSize: 19, fontWeight: 800, margin: "0 0 8px", color: "#ffffff" }}>Register a New Company</h2>
                <p style={{ fontSize: 13.5, color: "#ded6ce", lineHeight: 1.55, margin: "0 0 18px" }}>
                  For admins and finance teams setting up company policies, approval workflows, and employee rosters.
                </p>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5, fontWeight: 750, color: "#C6E385" }}>
                  Launch Company Setup <ArrowRight size={15} />
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div style={{
            maxWidth: 480, width: "100%", background: "#ffffff",
            border: "1px solid #e5dfd7", borderRadius: 16, padding: 32,
            boxShadow: "0 10px 30px rgba(31, 14, 6, 0.06)",
          }}>
            <div style={{
              width: 44, height: 44, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
              display: "grid", placeItems: "center", marginBottom: 16,
            }}>
              <UserCheck size={22} color="#1F0E06" />
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 850, margin: "0 0 6px", letterSpacing: "-0.02em" }}>
              Join your company workspace
            </h1>
            <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.55, margin: "0 0 22px" }}>
              Enter the Company Code shared by your finance or HR administrator to connect <strong>{resolvedUser.email}</strong>.
            </p>

            {error && (
              <div style={{
                background: "#FEF2F2", border: "1px solid #FECACA", color: "#991B1B",
                borderRadius: 10, padding: "11px 14px", fontSize: 13, marginBottom: 16,
                display: "flex", alignItems: "flex-start", gap: 8,
              }}>
                <AlertCircle size={16} style={{ marginTop: 1, flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleJoinCompany}>
              <label style={{ display: "block", fontSize: 13, fontWeight: 650, marginBottom: 6 }}>
                Your Full Name
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                style={{
                  width: "100%", padding: "10px 12px", borderRadius: 8,
                  border: "1px solid #ded8d2", fontSize: 14, marginBottom: 14,
                  boxSizing: "border-box", fontFamily: "inherit",
                }}
              />

              <label style={{ display: "block", fontSize: 13, fontWeight: 650, marginBottom: 6 }}>
                Company Code *
              </label>
              <input
                type="text"
                value={companyCode}
                onChange={(e) => setCompanyCode(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                placeholder="e.g. acme"
                autoFocus
                style={{
                  width: "100%", padding: "10px 12px", borderRadius: 8,
                  border: "1px solid #ded8d2", fontSize: 14, marginBottom: 10,
                  boxSizing: "border-box", fontFamily: "inherit",
                }}
              />

              {checkingCompany && (
                <div style={{ fontSize: 12, color: "#78655b", marginBottom: 14 }}>Checking company code…</div>
              )}
              {!checkingCompany && verifiedCompany && (
                <div style={{
                  display: "flex", alignItems: "center", gap: 8,
                  background: "#F0FDF4", border: "1px solid #BBF7D0", color: "#166534",
                  padding: "9px 12px", borderRadius: 8, fontSize: 12.5, fontWeight: 600, marginBottom: 16,
                }}>
                  <CheckCircle2 size={15} />
                  <span>Found: {verifiedCompany.name} ({verifiedCompany.currency || "INR"})</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  width: "100%", background: "#1F0E06", color: "#C6E385",
                  border: "none", borderRadius: 9, padding: "12px 18px",
                  fontSize: 14, fontWeight: 750, cursor: submitting ? "not-allowed" : "pointer",
                  opacity: submitting ? 0.7 : 1, fontFamily: "inherit",
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
                }}
              >
                {submitting ? "Connecting to workspace…" : <>Join Workspace <ArrowRight size={15} /></>}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  )
}
