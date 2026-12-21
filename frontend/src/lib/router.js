/**
 * Audixa SPA Router & History Manager
 * Maps application pages to browser URLs and manages browser history stack,
 * enabling native back/forward navigation and trackpad swipe gestures.
 */

export const ROUTE_DEFS = {
  dashboard: {
    path: "/dashboard",
    title: "Dashboard",
  },
  submitExpense: {
    path: "/scan-receipt",
    title: "Scan Receipt",
  },
  claims: {
    path: "/claims",
    title: "Expense Claims",
  },
  claimDetail: {
    path: "/claims", // dynamic: /claims/:id
    title: "Claim Detail",
  },
  mileage: {
    path: "/mileage",
    title: "Mileage",
  },
  expenses: {
    path: "/expenses",
    title: "Unfiled Expenses",
  },
  tripPlanner: {
    path: "/trip-planner",
    title: "Trip Planner",
  },
  analytics: {
    path: "/analytics",
    title: "My Spend",
  },
  notifications: {
    path: "/notifications",
    title: "Activity & Notifications",
  },
  approvals: {
    path: "/approvals",
    title: "Approvals",
  },
  finance: {
    path: "/finance",
    title: "Finance Desk",
  },
  settlement: {
    path: "/settlement",
    title: "Payout Batches",
  },
  people: {
    path: "/people",
    title: "People & Access",
  },
  system: {
    path: "/system",
    title: "System Health",
  },
  policy: {
    path: "/policy",
    title: "Company Policy",
  },
  profile: {
    path: "/profile",
    title: "My Profile",
  },
}

/**
 * Resolves a signed-out / onboarding public URL pathname to a portal key:
 * "overview" ("/"), "employees" ("/employees"), or "companies" ("/companies").
 */
const PUBLIC_PORTAL_PATHS = new Set([
  "",
  "employees",
  "employee",
  "employees/join",
  "employee/join",
  "companies",
  "company",
  "companies/setup",
  "company/setup",
  "onboarding",
])

export function isPublicPortalPath(pathname) {
  const clean = String(pathname || "").replace(/^\/+|\/+$/g, "").trim().toLowerCase()
  return PUBLIC_PORTAL_PATHS.has(clean)
}

export function parsePublicPortal(pathname) {
  const clean = String(pathname || "").replace(/^\/+|\/+$/g, "").trim().toLowerCase()
  if (clean === "employees" || clean === "employee" || clean === "employees/join" || clean === "employee/join") {
    return "employees"
  }
  if (clean === "companies" || clean === "company" || clean === "companies/setup" || clean === "company/setup" || clean === "onboarding") {
    return "companies"
  }
  return "overview"
}

export function getPublicPortalPath(portal) {
  if (portal === "employees") return "/employees"
  if (portal === "companies") return "/companies"
  return "/"
}

const AUTH_INTENT_KEY = "audixa.auth_intent"

export function getAuthIntent() {
  try {
    const val = sessionStorage.getItem(AUTH_INTENT_KEY)
    return val === "company" || val === "employee" ? val : null
  } catch {
    return null
  }
}

export function setAuthIntent(intent) {
  try {
    if (intent === "company" || intent === "employee") {
      sessionStorage.setItem(AUTH_INTENT_KEY, intent)
    } else {
      sessionStorage.removeItem(AUTH_INTENT_KEY)
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves a URL pathname to an internal page identifier and any parameters.
 */
export function parsePathname(pathname) {
  if (!pathname) return { page: "dashboard", claimId: null }
  const clean = pathname.replace(/^\/+|\/+$/g, "").trim().toLowerCase()

  if (!clean || clean === "dashboard") {
    return { page: "dashboard", claimId: null }
  }

  // Claim detail: /claims/:id
  if (clean.startsWith("claims/")) {
    const rawId = pathname.replace(/^\/+/, "").slice("claims/".length).trim()
    const claimId = rawId.split("/")[0] || null
    if (claimId) {
      return { page: "claimDetail", claimId }
    }
    return { page: "claims", claimId: null }
  }

  if (clean === "claims") return { page: "claims", claimId: null }
  if (clean === "scan-receipt" || clean === "submit-expense" || clean === "submitexpense" || clean === "scan") {
    return { page: "submitExpense", claimId: null }
  }
  if (clean === "mileage") return { page: "mileage", claimId: null }
  if (clean === "expenses" || clean === "unfiled") return { page: "expenses", claimId: null }
  if (clean === "trip-planner" || clean === "tripplanner" || clean === "trips") {
    return { page: "tripPlanner", claimId: null }
  }
  if (clean === "analytics" || clean === "spend" || clean === "my-spend") {
    return { page: "analytics", claimId: null }
  }
  if (clean === "notifications" || clean === "activity" || clean === "feed") {
    return { page: "notifications", claimId: null }
  }
  if (clean === "approvals") return { page: "approvals", claimId: null }
  if (clean === "finance") return { page: "finance", claimId: null }
  if (clean === "settlement" || clean === "payouts" || clean === "batches") {
    return { page: "settlement", claimId: null }
  }
  if (clean === "people" || clean === "users" || clean === "members") {
    return { page: "people", claimId: null }
  }
  if (clean === "system" || clean === "health") return { page: "system", claimId: null }
  if (clean === "policy" || clean === "rules") return { page: "policy", claimId: null }
  if (clean === "profile" || clean === "settings" || clean === "account") {
    return { page: "profile", claimId: null }
  }

  return { page: "dashboard", claimId: null }
}

/**
 * Generates the canonical URL path for a page and optional claim.
 */
export function getRoutePath(page, claimOrId) {
  if (page === "claimDetail") {
    const id = (claimOrId && typeof claimOrId === "object" ? claimOrId.id : claimOrId) || ""
    return id ? `/claims/${id}` : "/claims"
  }
  const def = ROUTE_DEFS[page]
  return def ? def.path : "/dashboard"
}

/**
 * Returns a human-friendly document title for the page.
 */
export function getRouteTitle(page, claim) {
  if (page === "claimDetail") {
    const name = claim?.report_name || claim?.title || claim?.id
    return name ? `${name} — Audixa` : "Claim Detail — Audixa"
  }
  const def = ROUTE_DEFS[page]
  return def ? `${def.title} — Audixa` : "Audixa"
}
