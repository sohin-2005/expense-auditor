import { getToken as getStoredToken } from "./auth"

// Backend address and session-token accessor
const isLocalHost = typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)
const configuredApiUrl = (import.meta.env.VITE_API_URL || "").trim()
const PROD_API_FALLBACK = "http://127.0.0.1:8001"
export const API = configuredApiUrl || (isLocalHost ? "http://127.0.0.1:8001" : PROD_API_FALLBACK)
export const API_TIMEOUT_MS = 45000
export const API_CONFIG_ERROR = !API
  ? "Backend API is not configured. Set VITE_API_URL in your environment and restart."
  : ""

let cachedSession = null
export const rememberSession = (session) => { cachedSession = session ?? null }

export const SPLASH_FLOOR_MS = 500
const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please sign in again."

export const getToken = async () => {
  if (cachedSession?.access_token) {
    return cachedSession.access_token
  }
  const token = getStoredToken()
  if (!token) {
    throw new Error(SESSION_EXPIRED_MESSAGE)
  }
  return token
}
