import axios from "axios"
import { API, API_TIMEOUT_MS } from "./api"

const TOKEN_KEY = "audixa_auth_token"
const USER_KEY = "audixa_auth_user"
const PROFILE_KEY = "audixa_auth_profile"

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export const getUser = () => {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export const getProfile = () => {
  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export const saveSession = (token, user, profile) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    if (profile) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile))
  } catch (e) {
    console.error("Could not save session to localStorage", e)
  }
}

export const clearSession = () => {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    localStorage.removeItem(PROFILE_KEY)
  } catch (e) {
    console.error("Could not clear session", e)
  }
}

export const login = async (email, password) => {
  const res = await axios.post(
    `${API}/auth/login`,
    { email, password },
    { timeout: API_TIMEOUT_MS }
  )
  if (res.data?.must_set_password) {
    return res.data
  }
  const { access_token, user, profile } = res.data
  saveSession(access_token, user, profile)
  return { token: access_token, user, profile }
}

export const registerEmployee = async ({
  company_id,
  email,
  password,
  full_name,
  security_question,
  security_answer,
}) => {
  const res = await axios.post(
    `${API}/auth/employee/register`,
    {
      company_id,
      email,
      password,
      full_name,
      security_question,
      security_answer,
    },
    { timeout: API_TIMEOUT_MS }
  )
  const { access_token, user, profile } = res.data
  saveSession(access_token, user, profile)
  return { token: access_token, user, profile, auto_approved: true }
}

export const setInitialPassword = async ({
  company_id,
  email,
  temp_password,
  new_password,
  security_question,
  security_answer,
}) => {
  const res = await axios.post(
    `${API}/auth/set-initial-password`,
    {
      company_id,
      email,
      temp_password,
      new_password,
      security_question,
      security_answer,
    },
    { timeout: API_TIMEOUT_MS }
  )
  const { access_token, user, profile } = res.data
  saveSession(access_token, user, profile)
  return { token: access_token, user, profile }
}

export const register = async ({
  email,
  password,
  full_name,
  company_id,
  security_question,
  security_answer,
}) => {
  const res = await axios.post(
    `${API}/auth/register`,
    {
      email,
      password,
      full_name,
      company_id,
      security_question,
      security_answer,
    },
    { timeout: API_TIMEOUT_MS }
  )
  const { access_token, user, profile } = res.data
  saveSession(access_token, user, profile)
  return { token: access_token, user, profile }
}

export const fetchMe = async () => {
  const token = getToken()
  if (!token) return null
  try {
    const res = await axios.get(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: API_TIMEOUT_MS,
    })
    const { user, profile } = res.data
    saveSession(token, user, profile)
    return { user, profile }
  } catch (err) {
    if (err.response?.status === 401) {
      clearSession()
    }
    throw err
  }
}

export const logout = () => {
  clearSession()
}
