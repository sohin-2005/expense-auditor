import { useState, useEffect, lazy, Suspense } from "react"
import axios from "axios"
import { getToken as getStoredToken, getUser as getStoredUser, getProfile as getStoredProfile, saveSession, clearSession, fetchMe, logout } from "./lib/auth"
import { API, API_TIMEOUT_MS, API_CONFIG_ERROR, getToken, rememberSession, SPLASH_FLOOR_MS } from "./lib/api"
import { THEME, BRAND_NAME, BRAND_LOGO } from "./theme/tokens"
import { useIsMobile } from "./lib/useIsMobile"
import { WifiOff } from "lucide-react"

// Eager: the shell itself. AuthPage is the first thing a signed-out visitor
// sees, and Sidebar is on screen for every signed-in one, so code-splitting
// either would only add a blank frame.
import AuthPage from "./pages/AuthPage"
import Sidebar from "./pages/Sidebar"

// Lazy: one chunk per route.
const Dashboard = lazy(() => import("./pages/Dashboard"))
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"))
const TripPlannerPage = lazy(() => import("./pages/TripPlannerPage"))
const ClaimsPage = lazy(() => import("./pages/ClaimsPage"))
const SubmitExpensePage = lazy(() => import("./pages/SubmitExpensePage"))
const ClaimDetail = lazy(() => import("./pages/ClaimDetail"))
const AvailableExpensesPage = lazy(() => import("./pages/AvailableExpensesPage"))
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"))
const ApprovalsPage = lazy(() => import("./pages/ApprovalsPage"))
const FinanceDashboard = lazy(() => import("./pages/FinanceDashboard"))
const PolicyPage = lazy(() => import("./pages/PolicyPage"))
const PeoplePage = lazy(() => import("./pages/PeoplePage"))
const SystemPage = lazy(() => import("./pages/SystemPage"))
const MileagePage = lazy(() => import("./pages/MileagePage"))
const ProfilePage = lazy(() => import("./pages/ProfilePage"))
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"))
const SettlementPage = lazy(() => import("./pages/SettlementPage"))

function RouteFallback() {
  return (
    <div style={{ padding: 60, textAlign: "center", color: THEME.textMuted, fontSize: 13 }}>
      Loading…
    </div>
  )
}

export default function App() {
  const isMobile = useIsMobile(900)
  const [session, setSession] = useState(() => {
    const token = getStoredToken()
    const user = getStoredUser()
    return token ? { access_token: token, user } : null
  })
  const [profile, setProfile] = useState(() => getStoredProfile())
  const [page, setPage] = useState("dashboard")
  const [currentClaim, setCurrentClaim] = useState(null)
  const [loading, setLoading] = useState(() => !getStoredToken())
  const [apiError, setApiError] = useState("")
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  // What the SERVER says this caller may do. The UI used to derive its
  // navigation from profile.role read straight from Supabase in the browser,
  // which meant client and server each held their own opinion about what a
  // role could reach. This is the server's answer, and the only one the nav
  // renders from — every endpoint still enforces independently.
  const [capabilities, setCapabilities] = useState({})

  useEffect(() => {
    if (!isMobile) setMobileNavOpen(false)
  }, [isMobile])

  // "checking" | "waking" | "ok" | "down" | "degraded"
  const [apiStatus, setApiStatus] = useState("checking")

  const checkBackend = async () => {
    setApiStatus("checking")
    setApiError("")
    try {
      const r = await axios.get(`${API}/health`, { timeout: API_TIMEOUT_MS })
      if (r.data?.status === "degraded") {
        setApiStatus("degraded")
        setApiError(`Backend is running but misconfigured: ${(r.data.boot_errors || []).join(" ")}`)
      } else {
        setApiStatus("ok")
      }
    } catch {
      setApiStatus("down")
      setApiError(`Cannot reach backend at ${API}.`)
    }
  }

  useEffect(() => {
    if (API_CONFIG_ERROR) {
      setApiStatus("down")
      setApiError(API_CONFIG_ERROR)
      return
    }

    let cancelled = false
    // Free-tier backends (Render) sleep after inactivity and can take up to
    // ~60s to wake. Retry with backoff instead of blocking the whole app.
    const verifyApi = async () => {
      const MAX_ATTEMPTS = 6
      for (let attempt = 1; attempt <= MAX_ATTEMPTS && !cancelled; attempt++) {
        try {
          const r = await axios.get(`${API}/health`, { timeout: API_TIMEOUT_MS })
          if (cancelled) return
          if (r.data?.status === "degraded") {
            setApiStatus("degraded")
            setApiError(`Backend is running but misconfigured: ${(r.data.boot_errors || []).join(" ")}`)
          } else {
            setApiStatus("ok")
            setApiError("")
          }
          return
        } catch {
          if (cancelled) return
          if (attempt < MAX_ATTEMPTS) {
            setApiStatus("waking")
            await new Promise(res => setTimeout(res, 8000))
          } else {
            setApiStatus("down")
            setApiError(`Cannot reach backend at ${API}. Check that the backend service is deployed and running.`)
          }
        }
      }
    }

    verifyApi()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    const initAuth = async () => {
      const token = getStoredToken()
      if (!token) {
        setLoading(false)
        return
      }
      rememberSession({ access_token: token })
      try {
        const data = await fetchMe()
        if (cancelled) return
        if (data) {
          setSession({ access_token: token, user: data.user })
          setProfile(data.profile)
        } else {
          setSession(null)
          setProfile(null)
        }
      } catch (e) {
        if (cancelled) return
        if (e.response?.status === 401) {
          setSession(null)
          setProfile(null)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    initAuth()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!session) { setCapabilities({}); return }
    let cancelled = false
    const loadCapabilities = async () => {
      try {
        const token = await getToken()
        const r = await axios.get(`${API}/me`, {
          headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
        })
        if (!cancelled) setCapabilities(r.data?.capabilities || {})
      } catch {
        if (!cancelled) setCapabilities({})
      }
    }
    loadCapabilities()
    return () => { cancelled = true }
  }, [session?.user?.id])

  const handleLogout = () => {
    logout()
    setSession(null)
    setProfile(null)
    setPage("dashboard")
    rememberSession(null)
  }

  if (loading) return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "system-ui", background: THEME.bg }}>
      <div style={{ textAlign: "center" }}>
        <img
          src={BRAND_LOGO}
          alt={`${BRAND_NAME} logo`}
          onError={(e) => { e.currentTarget.style.display = "none" }}
          style={{ width: 64, height: 64, objectFit: "contain", marginBottom: 12 }}
        />
        <div style={{ color: THEME.textSecond, fontSize: 14 }}>Loading {BRAND_NAME}...</div>
      </div>
    </div>
  )

  const apiBanner = (apiStatus === "waking" || apiStatus === "down" || apiStatus === "degraded") && (
    <div style={{
      display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
      padding: "9px 16px", fontSize: 13,
      background: apiStatus === "waking" ? "rgba(245,158,11,0.10)" : THEME.redDim,
      borderBottom: `1px solid ${apiStatus === "waking" ? "rgba(245,158,11,0.35)" : "rgba(239,68,68,0.35)"}`,
      color: apiStatus === "waking" ? THEME.amber : THEME.red,
    }}>
      <WifiOff size={14} strokeWidth={1.8} />
      {apiStatus === "waking" ? (
        <span>Connecting to server — free-tier backends can take up to a minute to wake. Retrying automatically…</span>
      ) : (
        <span>{apiError} <span style={{ color: THEME.textMuted }}>({API})</span></span>
      )}
      {apiStatus !== "waking" && (
        <button onClick={checkBackend} style={{ marginLeft: "auto", padding: "3px 10px", borderRadius: 6, border: `1px solid ${THEME.border}`, background: THEME.surfaceAlt, color: THEME.textPrimary, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
          Retry
        </button>
      )}
    </div>
  )

  if (!session) return (
    <div>
      {apiBanner}
      <AuthPage onAuth={(user, sess, prof) => {
        setSession(sess)
        setProfile(prof)
        const role = String(prof?.role || "").toLowerCase()
        if (role === "admin") setPage("people")
        else if (role === "finance") setPage("settlement")
        else if (role === "manager") setPage("approvals")
        else setPage("dashboard")
      }} />
    </div>
  )

  return (
    <div style={{ display: "flex", minHeight: "100vh", fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif", background: THEME.bg, color: THEME.textPrimary }}>
      {!isMobile && (
        <Sidebar
          page={page}
          setPage={(p) => { setPage(p) }}
          profile={profile}
          capabilities={capabilities}
          onLogout={handleLogout}
          onProfileUpdate={setProfile}
        />
      )}

      {isMobile && mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(17,24,39,0.08)", zIndex: 1190 }}
        />
      )}
      {isMobile && mobileNavOpen && (
        <Sidebar
          page={page}
          setPage={(p) => { setPage(p) }}
          profile={profile}
          capabilities={capabilities}
          onLogout={handleLogout}
          onProfileUpdate={setProfile}
          isMobile
          onNavigate={() => setMobileNavOpen(false)}
        />
      )}

      <div style={{ flex: 1, overflowY: "auto", width: "100%" }}>
        {apiBanner}
        {isMobile && (
          <div style={{ position: "sticky", top: 0, zIndex: 800, background: THEME.bg, borderBottom: `1px solid ${THEME.border}`, padding: "10px 12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <button
              onClick={() => setMobileNavOpen(true)}
              style={{ background: "transparent", border: `1px solid ${THEME.border}`, color: THEME.textPrimary, borderRadius: 8, padding: "6px 10px", cursor: "pointer", fontSize: 13 }}
            >
              ☰ Menu
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <img src="/audixa-mark.svg?v=20260919-v4" alt="" width={18} height={18} />
              <span style={{ fontFamily: "var(--font-logo, 'Maggle', serif)", fontSize: 19, color: THEME.creole }}>
                audixa
              </span>
            </div>
          </div>
        )}

        <Suspense fallback={<RouteFallback />}>
          {page === "dashboard" && (
            capabilities.manage_users
              ? <AdminDashboard profile={profile} setPage={setPage} isMobile={isMobile} />
              : capabilities.approve_claims && !capabilities.submit_expenses
                ? <FinanceDashboard profile={profile} capabilities={capabilities} setPage={setPage} />
                : <Dashboard profile={profile} setPage={setPage} setCurrent={setCurrentClaim} isMobile={isMobile} />
          )}
          {page === "notifications" && <NotificationsPage setPage={setPage} setCurrent={setCurrentClaim} isMobile={isMobile} />}
          {page === "tripPlanner"  && <TripPlannerPage profile={profile} isMobile={isMobile} />}
          {page === "claims"       && <ClaimsPage profile={profile} setPage={setPage} setCurrent={setCurrentClaim} isMobile={isMobile} />}
          {page === "submitExpense" && <SubmitExpensePage profile={profile} setPage={setPage} setCurrent={setCurrentClaim} />}
          {page === "claimDetail"  && currentClaim && <ClaimDetail claim={currentClaim} setPage={setPage} profile={profile} isMobile={isMobile} />}
          {page === "expenses"     && <AvailableExpensesPage setPage={setPage} isMobile={isMobile} />}
          {page === "analytics"    && <AnalyticsPage profile={profile} capabilities={capabilities} isMobile={isMobile} />}
          {page === "approvals"    && <ApprovalsPage />}
          {page === "finance"      && <FinanceDashboard profile={profile} capabilities={capabilities} setPage={setPage} />}
          {page === "settlement"   && <SettlementPage profile={profile} capabilities={capabilities} />}
          {page === "policy"       && <PolicyPage session={session} profile={profile} capabilities={capabilities} />}
          {page === "people"       && <PeoplePage profile={profile} />}
          {page === "system"       && <SystemPage />}
          {page === "mileage"      && <MileagePage profile={profile} setPage={setPage} />}
          {page === "profile"      && <ProfilePage onProfileUpdate={setProfile} isMobile={isMobile} />}

        </Suspense>
      </div>
    </div>
  )
}
