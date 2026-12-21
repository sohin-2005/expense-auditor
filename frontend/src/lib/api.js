

// Backend address and session-token accessor
const isLocalHost = typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)
const configuredApiUrl = (import.meta.env.VITE_API_URL || "").trim()
const PROD_API_FALLBACK = "http://127.0.0.1:8001"
export const API = configuredApiUrl || (isLocalHost ? "http://127.0.0.1:8001" : PROD_API_FALLBACK)
export const API_TIMEOUT_MS = 45000
export const API_CONFIG_ERROR = !API
  ? "Backend API is not configured. Set VITE_API_URL in your environment and restart."
  : ""

export const SPLASH_FLOOR_MS = 500
export async function getToken() {
  const token = await window.Clerk?.session?.getToken()
  if (!token) throw new Error("Please sign in again.")
  return token
}
