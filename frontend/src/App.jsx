import { useAuth, useUser } from "@clerk/react"
import { useState, useEffect, useRef, useCallback, lazy, Suspense } from "react"
import axios from "axios"
import { API, API_TIMEOUT_MS, API_CONFIG_ERROR, getToken } from "./lib/api"
import { parsePathname, getRoutePath, getRouteTitle, setAuthIntent, isPublicPortalPath } from "./lib/router"
import { THEME, BRAND_NAME, BRAND_LOGO } from "./theme/tokens"
import { useIsMobile } from "./lib/useIsMobile"
import { ToastHost } from "./components/ui"
import { WifiOff } from "lucide-react"

// Eager: the shell itself. AuthPage is the first thing a signed-out visitor
// sees, and Sidebar is on screen for every signed-in one, so code-splitting
// either would only add a blank frame.
import AuthPage from "./pages/AuthPage"
import OnboardingGate from "./pages/OnboardingGate"
import Sidebar from "./pages/Sidebar"

// Lazy: one chunk per route.
const Dashboard = lazy(() => import("./pages/Dashboard"))
const ManagerDashboard = lazy(() => import("./pages/ManagerDashboard"))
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
  const initialRoute = parsePathname(typeof window !== "undefined" ? window.location.pathname : "")
  const { isLoaded, isSignedIn, userId, signOut } = useAuth()
  const { user: clerkUser } = useUser()
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [needsOnboarding, setNeedsOnboarding] = useState(false)
  const [onboardingUser, setOnboardingUser] = useState(null)
  const [authError, setAuthError] = useState("")
  const [page, setPage] = useState(() => initialRoute.page)
  const [currentClaim, setCurrentClaim] = useState(() => {
    try { return window.history?.state?.claim || null } catch { return null }
  })
  const currentClaimRef = useRef(currentClaim)
  const mainContentRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [apiError, setApiError] = useState("")
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  // What the SERVER says this caller may do. This is the server's answer from
  // /auth/me or /me, and the only one the nav renders from — every endpoint still enforces independently.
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
    setSession(null)
    setProfile(null)
    setNeedsOnboarding(false)
    setOnboardingUser(null)
    setAuthError("")
    setLoading(true)
    if (!isLoaded) return
    if (!isSignedIn) { setLoading(false); return }
    async function loadProfile() {
      try {
        const token = await getToken()
        const { data } = await axios.get(`${API}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` }, timeout: API_TIMEOUT_MS,
        })
        if (!cancelled) {
          if (data.needs_onboarding || !data.profile) {
            setNeedsOnboarding(true)
            setOnboardingUser(data.user || null)
            setProfile(null)
            setCapabilities({})
            setSession({ user: data.user, clerkId: userId })
          } else {
            setNeedsOnboarding(false)
            setOnboardingUser(null)
            setProfile(data.profile)
            if (data.capabilities) setCapabilities(data.capabilities)
            setSession({ user: data.user, clerkId: userId })
          }
        }
      } catch {
        if (!cancelled) setAuthError("Your Audixa profile could not be loaded.")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadProfile()
    return () => { cancelled = true }
  }, [isLoaded, isSignedIn, userId])

  useEffect(() => {
    if (!session || needsOnboarding || !profile) {
      if (!session || needsOnboarding) setCapabilities({})
      return
    }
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
  }, [session?.user?.id, needsOnboarding, profile?.id])

  const handleSetCurrentClaim = useCallback((claim) => {
    currentClaimRef.current = claim
    setCurrentClaim(claim)
  }, [])

  // Push new page to browser history so trackpad back swipe and back/forward buttons work
  const navigate = useCallback((nextPage, extra = {}) => {
    let targetClaim = currentClaimRef.current
    if (extra && typeof extra === "object") {
      if (extra.id) {
        targetClaim = extra
      } else if (extra.claim) {
        targetClaim = extra.claim
      }
    }

    const claimId = nextPage === "claimDetail" ? (targetClaim?.id || extra?.claimId) : null
    const targetPath = getRoutePath(nextPage, claimId)
    const currentPath = window.location.pathname

    if (nextPage === "claimDetail" && targetClaim) {
      currentClaimRef.current = targetClaim
      setCurrentClaim(targetClaim)
    }

    const shouldReplace = Boolean(extra?.replace || (currentPath === targetPath && page === nextPage))
    const stateData = {
      page: nextPage,
      claimId: claimId || null,
      claim: targetClaim || null,
    }

    if (shouldReplace) {
      window.history.replaceState(stateData, "", targetPath)
    } else {
      window.history.pushState(stateData, "", targetPath)
    }

    setPage(nextPage)
    document.title = getRouteTitle(nextPage, targetClaim)

    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0
    }
  }, [page])

  // Native browser back/forward and trackpad left/right swipe handler (signed-in shell)
  useEffect(() => {
    if (!isSignedIn || needsOnboarding || !profile) return
    const handlePopState = async (event) => {
      const route = parsePathname(window.location.pathname)
      const state = event.state || {}
      const targetPage = state.page || route.page || "dashboard"
      const claimId = state.claimId || route.claimId

      setPage(targetPage)

      if (targetPage === "claimDetail") {
        if (state.claim) {
          currentClaimRef.current = state.claim
          setCurrentClaim(state.claim)
          document.title = getRouteTitle(targetPage, state.claim)
        } else if (claimId) {
          try {
            const token = await getToken()
            if (token) {
              const r = await axios.get(`${API}/claims/${claimId}`, {
                headers: { Authorization: `Bearer ${token}` },
                timeout: API_TIMEOUT_MS,
              })
              const loadedClaim = r.data?.claim || r.data
              if (loadedClaim) {
                currentClaimRef.current = loadedClaim
                setCurrentClaim(loadedClaim)
                document.title = getRouteTitle(targetPage, loadedClaim)
              }
            }
          } catch (e) {
            console.error("Could not load claim from URL:", e)
          }
        }
      } else {
        document.title = getRouteTitle(targetPage)
      }

      if (mainContentRef.current) {
        mainContentRef.current.scrollTop = 0
      }
    }

    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [isSignedIn, needsOnboarding, profile])

  // Initialize browser history entry once signed in and onboarded
  useEffect(() => {
    if (!isLoaded || !isSignedIn || needsOnboarding || !profile) return
    const isPublicPortal = isPublicPortalPath(window.location.pathname)
    const route = parsePathname(isPublicPortal ? "/dashboard" : window.location.pathname)
    const canonicalPath = getRoutePath(route.page, route.claimId)
    const targetPath = isPublicPortal ? canonicalPath : window.location.pathname

    window.history.replaceState({
      page: route.page,
      claimId: route.claimId || null,
      claim: currentClaimRef.current || null,
    }, "", targetPath)

    setPage(route.page)
    document.title = getRouteTitle(route.page, currentClaimRef.current)

    if (route.page === "claimDetail" && route.claimId && !currentClaimRef.current) {
      (async () => {
        try {
          const token = await getToken()
          if (token) {
            const r = await axios.get(`${API}/claims/${route.claimId}`, {
              headers: { Authorization: `Bearer ${token}` },
              timeout: API_TIMEOUT_MS,
            })
            const loadedClaim = r.data?.claim || r.data
            if (loadedClaim) {
              currentClaimRef.current = loadedClaim
              setCurrentClaim(loadedClaim)
              document.title = getRouteTitle("claimDetail", loadedClaim)
            }
          }
        } catch (err) {
          console.error("Failed to load initial claim from URL:", err)
        }
      })()
    }
  }, [isLoaded, isSignedIn, needsOnboarding, profile?.id])

  const handleOnboardingComplete = (data) => {
    const nextProfile = data?.profile || null
    const nextUser = data?.user || onboardingUser || session?.user
    setNeedsOnboarding(false)
    setOnboardingUser(null)
    setProfile(nextProfile)
    if (data?.capabilities) setCapabilities(data.capabilities)
    setSession({ user: nextUser, clerkId: userId })
    setAuthIntent(null)
    navigate("dashboard", { replace: true })
  }

  const handleLogout = () => {
    setAuthIntent(null)
    signOut({ redirectUrl: "/" })
    setSession(null)
    setProfile(null)
    setNeedsOnboarding(false)
    setOnboardingUser(null)
    currentClaimRef.current = null
    setCurrentClaim(null)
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

  if (authError && isSignedIn) return <div role="alert">{authError} <button onClick={() => location.reload()}>Retry</button> <button onClick={handleLogout}>Sign out</button></div>
  if (!isSignedIn || session?.clerkId !== userId) return (
    <div>
      {apiBanner}
      <AuthPage />
    </div>
  )

  if (needsOnboarding || !profile) return (
    <div>
      {apiBanner}
      <OnboardingGate
        authUser={onboardingUser || session?.user}
        clerkUser={clerkUser}
        onSignOut={handleLogout}
        onComplete={handleOnboardingComplete}
      />
    </div>
  )

  return (
    <div style={{ display: "flex", minHeight: "100vh", fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif", background: THEME.bg, color: THEME.textPrimary }}>
      {!isMobile && (
        <Sidebar
          page={page}
          setPage={navigate}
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
          setPage={navigate}
          profile={profile}
          capabilities={capabilities}
          onLogout={handleLogout}
          onProfileUpdate={setProfile}
          isMobile
          onNavigate={() => setMobileNavOpen(false)}
        />
      )}

      <div ref={mainContentRef} style={{ flex: 1, overflowY: "auto", width: "100%" }}>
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
              ? <AdminDashboard profile={profile} setPage={navigate} isMobile={isMobile} />
              : capabilities.view_finance_desk
                ? <FinanceDashboard profile={profile} capabilities={capabilities} setPage={navigate} />
                : (capabilities.view_manager_desk || capabilities.view_cfo_desk)
                  ? <ManagerDashboard profile={profile} capabilities={capabilities} setPage={navigate} isMobile={isMobile} />
                  : <Dashboard profile={profile} setPage={navigate} setCurrent={handleSetCurrentClaim} isMobile={isMobile} />
          )}
          {page === "notifications" && <NotificationsPage setPage={navigate} setCurrent={handleSetCurrentClaim} isMobile={isMobile} />}
          {page === "tripPlanner"  && <TripPlannerPage profile={profile} isMobile={isMobile} />}
          {page === "claims"       && <ClaimsPage profile={profile} setPage={navigate} setCurrent={handleSetCurrentClaim} isMobile={isMobile} />}
          {page === "submitExpense" && <SubmitExpensePage profile={profile} setPage={navigate} setCurrent={handleSetCurrentClaim} />}
          {page === "claimDetail"  && (
            currentClaim
              ? <ClaimDetail claim={currentClaim} setPage={navigate} profile={profile} isMobile={isMobile} />
              : <div style={{ padding: 60, textAlign: "center", color: THEME.textMuted, fontSize: 13 }}>Loading claim…</div>
          )}
          {page === "expenses"     && <AvailableExpensesPage profile={profile} setPage={navigate} setCurrent={handleSetCurrentClaim} isMobile={isMobile} />}
          {page === "analytics"    && <AnalyticsPage profile={profile} capabilities={capabilities} isMobile={isMobile} />}
          {page === "approvals"    && <ApprovalsPage profile={profile} isMobile={isMobile} />}
          {page === "finance"      && <FinanceDashboard profile={profile} capabilities={capabilities} setPage={navigate} />}
          {page === "settlement"   && <SettlementPage profile={profile} capabilities={capabilities} />}
          {page === "policy"       && <PolicyPage session={session} profile={profile} capabilities={capabilities} />}
          {page === "people"       && <PeoplePage profile={profile} />}
          {page === "system"       && <SystemPage />}
          {page === "mileage"      && <MileagePage profile={profile} capabilities={capabilities} setPage={navigate} />}
          {page === "profile"      && <ProfilePage onProfileUpdate={setProfile} isMobile={isMobile} />}

        </Suspense>
      </div>
      <ToastHost />
    </div>
  )
}
