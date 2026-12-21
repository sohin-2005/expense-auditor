import { useState, useRef } from "react"
import axios from "axios"
import {
  Building2, UserCheck, Sliders, Users, FileSpreadsheet, Download,
  Upload, Plus, Trash2, CheckCircle2, ArrowRight, ArrowLeft, Sparkles,
  ShieldCheck, Lock, Check, AlertCircle, FileText
} from "lucide-react"
import { THEME, S, R, SHADOW, BRAND_LOGO } from "../theme/tokens"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { saveSession } from "../lib/auth"

const SECURITY_QUESTIONS = [
  "What was the name of your first pet?",
  "What was the first company you worked for?",
  "What is the name of the street you grew up on?",
  "What was the make of your first car or bike?",
  "What is a nickname only your family uses for you?",
  "What was the title of the first film you saw in a cinema?",
]

export default function CompanyOnboardingPage({
  onCancel,
  onComplete,
  authUser = null,
  cancelLabel = "Back to Sign In",
  onSignOut = null,
}) {
  const isClerkMode = Boolean(authUser)
  const [step, setStep] = useState(1) // 1: Company, 2: Admin, 3: Policy Document, 4: Key Roles, 5: Employee Roster
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  // Step 1: Company Profile
  const [companyName, setCompanyName] = useState("")
  const [companyCode, setCompanyCode] = useState("")
  const [domain, setDomain] = useState("")
  const [gstin, setGstin] = useState("")
  const [currency, setCurrency] = useState("INR")

  // Step 2: Administrator Credentials
  const [adminName, setAdminName] = useState(() => authUser?.full_name || "")
  const [adminEmail, setAdminEmail] = useState(() => authUser?.email || "")
  const [adminPassword, setAdminPassword] = useState("")
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState("")
  const [securityQuestion, setSecurityQuestion] = useState(SECURITY_QUESTIONS[0])
  const [securityAnswer, setSecurityAnswer] = useState("")

  // Step 3: Company Policy Document
  const [policyFile, setPolicyFile] = useState(null)
  const [policyFileName, setPolicyFileName] = useState("")
  const [policyText, setPolicyText] = useState("")
  const [policyPreview, setPolicyPreview] = useState("")
  const [isExtractingPolicy, setIsExtractingPolicy] = useState(false)
  const [policyMode, setPolicyMode] = useState(null) // "custom" | "standard"
  const policyFileInputRef = useRef(null)

  // Step 4: Key Personnel & Roles
  const [financeInput, setFinanceInput] = useState("")
  const [financeEmails, setFinanceEmails] = useState([])
  const [managerInput, setManagerInput] = useState("")
  const [managerEmails, setManagerEmails] = useState([])

  // Step 5: Bulk Employee Roster (XLSX)
  const [rosterFile, setRosterFile] = useState(null)
  const [rosterFileName, setRosterFileName] = useState("")
  const [parsedRoster, setParsedRoster] = useState([])
  const [parseSummary, setParseSummary] = useState(null)
  const [isParsing, setIsParsing] = useState(false)
  const fileInputRef = useRef(null)

  // Auto-generate company slug code from name
  const handleNameChange = (val) => {
    setCompanyName(val)
    if (!companyCode || companyCode === companyName.toLowerCase().replace(/[^a-z0-9]/g, "-")) {
      setCompanyCode(val.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32))
    }
  }

  // Add email helper
  const addEmail = (type) => {
    if (type === "finance") {
      const email = financeInput.trim().toLowerCase()
      if (email && email.includes("@") && !financeEmails.includes(email)) {
        setFinanceEmails([...financeEmails, email])
        setFinanceInput("")
      }
    } else if (type === "manager") {
      const email = managerInput.trim().toLowerCase()
      if (email && email.includes("@") && !managerEmails.includes(email)) {
        setManagerEmails([...managerEmails, email])
        setManagerInput("")
      }
    }
  }

  const removeEmail = (type, emailToRemove) => {
    if (type === "finance") {
      setFinanceEmails(financeEmails.filter(e => e !== emailToRemove))
    } else if (type === "manager") {
      setManagerEmails(managerEmails.filter(e => e !== emailToRemove))
    }
  }

  // Policy upload and extraction
  const handlePolicyFileSelect = async (file) => {
    if (!file) return
    setPolicyFile(file)
    setPolicyFileName(file.name)
    setError("")
    setIsExtractingPolicy(true)

    // Text or Markdown files read client-side
    const isText = file.name.endsWith(".txt") || file.name.endsWith(".md")
    if (isText) {
      const reader = new FileReader()
      reader.onload = (e) => {
        const text = e.target?.result || ""
        setPolicyText(text)
        setPolicyPreview(text.slice(0, 500))
        setPolicyMode("custom")
        setIsExtractingPolicy(false)
      }
      reader.onerror = () => {
        setError("Could not read text file.")
        setIsExtractingPolicy(false)
      }
      reader.readAsText(file)
      return
    }

    // For PDF / other docs, call backend extractor
    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await axios.post(`${API}/auth/company/extract-policy-text`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 15000,
      })
      if (res.data?.success) {
        setPolicyText(res.data.text)
        setPolicyPreview(res.data.preview || res.data.text.slice(0, 500))
        setPolicyMode("custom")
      }
    } catch (err) {
      console.warn("Policy extraction notice:", err)
      setPolicyMode("custom")
      setPolicyPreview("Policy document attached. Audixa will process your policy rules during registration.")
    } finally {
      setIsExtractingPolicy(false)
    }
  }

  const handleUseStandardPolicy = async () => {
    setError("")
    try {
      const res = await axios.get(`${API}/auth/policy/sample-template`)
      if (res.data?.content) {
        setPolicyFile(null)
        setPolicyFileName(res.data.file_name || "Audixa_Standard_Corporate_Expense_Policy.txt")
        setPolicyText(res.data.content)
        setPolicyPreview(res.data.content.slice(0, 500))
        setPolicyMode("standard")
      }
    } catch (err) {
      setPolicyFile(null)
      setPolicyFileName("Audixa_Standard_Corporate_Expense_Policy.txt")
      const fallbackText = "AUDIXA CORPORATE EXPENSE & TRAVEL POLICY MANUAL\n\n§ 1. RECEIPTS: Itemized tax receipts required for all expenses above ₹500.\n§ 2. MEALS: Up to ₹2,500/day for domestic travel.\n§ 3. HOTELS: Nightly room cap ₹6,500/night.\n§ 4. MILEAGE: ₹12/km for personal vehicle travel.\n§ 5. TIMELINE: Claims must be submitted within 30 days."
      setPolicyText(fallbackText)
      setPolicyPreview(fallbackText)
      setPolicyMode("standard")
    }
  }

  const handleDownloadSamplePolicy = () => {
    const textToDownload = policyText || (
      "AUDIXA CORPORATE EXPENSE & TRAVEL POLICY MANUAL\n\n" +
      "§ 1. GENERAL PRINCIPLES\nExpenses must be reasonable, business-related, and documented.\n\n" +
      "§ 2. RECEIPTS & DOCUMENTATION\n2.1. Mandatory receipt threshold: ₹500.\n2.2. Submission window: 30 days from transaction.\n\n" +
      "§ 3. MEALS & PER DIEM\nDaily meal allowance: ₹2,500 per day in metros.\n\n" +
      "§ 4. HOTELS & LODGING\nNightly room cap: ₹6,500 per night.\n\n" +
      "§ 5. MILEAGE REIMBURSEMENT\nPersonal car: ₹12 per km. Motorcycle: ₹6 per km."
    )
    const blob = new Blob([textToDownload], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = policyFileName || "Audixa_Sample_Corporate_Expense_Policy.txt"
    a.click()
    URL.revokeObjectURL(url)
  }

  // Handle XLSX file selection
  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setRosterFile(file)
    setRosterFileName(file.name)
    setError("")
    setIsParsing(true)

    try {
      // Upload file to parse via temporary form data endpoint or send as base64
      const reader = new FileReader()
      reader.onload = async (evt) => {
        try {
          // Read first few lines or send file to parse endpoint
          const formData = new FormData()
          formData.append("file", file)
          // We can parse client side or send to server
          setParseSummary({
            fileName: file.name,
            sizeKb: Math.round(file.size / 1024),
            ready: true,
          })
          setIsParsing(false)
        } catch (err) {
          setIsParsing(false)
          setError("Failed to read file.")
        }
      }
      reader.readAsArrayBuffer(file)
    } catch (err) {
      setIsParsing(false)
      setError("Failed to inspect file.")
    }
  }

  // Download Sample XLSX Template
  const handleDownloadTemplate = () => {
    window.open(`${API}/admin/roster/template`, "_blank")
  }

  // Step Validation
  const validateStep = (currentStep) => {
    setError("")
    if (currentStep === 1) {
      if (!companyName.trim()) {
        setError("Company legal or trade name is required.")
        return false
      }
      if (!companyCode.trim() || companyCode.length < 2) {
        setError("Company code must be at least 2 alphanumeric characters.")
        return false
      }
    } else if (currentStep === 2) {
      if (!adminName.trim()) {
        setError("Administrator full name is required.")
        return false
      }
      if (!isClerkMode) {
        if (!adminEmail.trim() || !adminEmail.includes("@")) {
          setError("A valid administrator work email address is required.")
          return false
        }
        if (adminPassword.length < 8) {
          setError("Administrator password must be at least 8 characters.")
          return false
        }
        if (adminPassword !== adminPasswordConfirm) {
          setError("Passwords do not match. Please re-enter confirmation.")
          return false
        }
        if (!securityAnswer.trim()) {
          setError("Please provide an answer to your recovery security question.")
          return false
        }
      }
    } else if (currentStep === 3) {
      if (!policyText.trim() && !policyFile) {
        setError("Please upload your company policy document or choose the Audixa Standard Corporate Policy to continue.")
        return false
      }
    }
    return true
  }

  const handleNext = () => {
    if (validateStep(step)) {
      setStep(step + 1)
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
  }

  const handleBack = () => {
    setError("")
    if (step > 1) {
      setStep(step - 1)
      window.scrollTo({ top: 0, behavior: "smooth" })
    } else if (onCancel) {
      onCancel()
    }
  }

  // Final Submission
  const handleSubmit = async () => {
    if (!validateStep(step)) return
    setLoading(true)
    setError("")

    const compCode = companyCode.trim().toLowerCase()
    const basePayload = {
      company_name: companyName.trim(),
      company_code: compCode,
      domain: domain.trim().toLowerCase() || null,
      gstin: gstin.trim().toUpperCase() || null,
      currency: currency || "INR",
      admin_full_name: adminName.trim(),
      policy_text: policyText || null,
      policy_file_name: policyFileName || null,
      finance_emails: financeEmails,
      manager_emails: managerEmails,
      roster: parsedRoster,
    }

    try {
      let res
      let bearerToken = null
      if (isClerkMode) {
        bearerToken = await getToken()
        res = await axios.post(`${API}/auth/company/onboard`, basePayload, {
          headers: { Authorization: `Bearer ${bearerToken}` },
          timeout: API_TIMEOUT_MS * 2,
        })
      } else {
        res = await axios.post(`${API}/auth/company/register`, {
          ...basePayload,
          admin_email: adminEmail.trim().toLowerCase(),
          admin_password: adminPassword,
          security_question: securityQuestion,
          security_answer: securityAnswer.trim(),
        }, {
          timeout: API_TIMEOUT_MS * 2,
        })
      }

      if (res.data?.success) {
        const { access_token, user, profile } = res.data
        const authHeaderToken = bearerToken || access_token
        if (!isClerkMode && access_token) {
          saveSession(access_token, user, profile)
        }

        // Upload physical policy document if provided as a file
        if (policyFile && authHeaderToken) {
          try {
            const polForm = new FormData()
            polForm.append("file", policyFile)
            polForm.append("company_id", compCode)
            await axios.post(`${API}/upload-policy`, polForm, {
              headers: {
                Authorization: `Bearer ${authHeaderToken}`,
                "Content-Type": "multipart/form-data",
              },
            })
          } catch (polErr) {
            console.warn("Policy upload notice:", polErr)
          }
        }

        if (rosterFile && authHeaderToken) {
          // If a roster file was uploaded, upload it to /admin/roster/upload
          try {
            const formData = new FormData()
            formData.append("file", rosterFile)
            await axios.post(`${API}/admin/roster/upload`, formData, {
              headers: {
                Authorization: `Bearer ${authHeaderToken}`,
                "Content-Type": "multipart/form-data",
              },
            })
          } catch (rosterErr) {
            console.warn("Roster file upload notice:", rosterErr)
          }
        }

        setLoading(false)
        if (onComplete) {
          if (isClerkMode) {
            onComplete(res.data)
          } else {
            onComplete(user, authHeaderToken ? { access_token: authHeaderToken, user } : null, profile, res.data?.capabilities)
          }
        }
      } else {
        setError(res.data?.detail || "Failed to complete company setup.")
        setLoading(false)
      }
    } catch (err) {
      const msg = err.response?.data?.detail || err.message || "Failed to complete company setup."
      setError(msg)
      setLoading(false)
    }
  }

  const stepsMeta = [
    { num: 1, title: "Company Profile", desc: "Identity & domain" },
    { num: 2, title: "Company Admin", desc: "Account holder" },
    { num: 3, title: "Policy Document", desc: "Upload policy file" },
    { num: 4, title: "Key Roles", desc: "Finance & Managers" },
    { num: 5, title: "Employee Roster", desc: "Bulk import (.xlsx)" },
  ]

  return (
    <div style={{
      minHeight: "100vh",
      background: "#FAFAF9",
      color: THEME.textPrimary,
      fontFamily: "'Google Sans', system-ui, -apple-system, sans-serif",
      display: "flex",
      flexDirection: "column",
    }}>
      {/* Top Header */}
      <header style={{
        background: "#FFFFFF",
        borderBottom: `1px solid ${THEME.border}`,
        padding: "16px 28px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        position: "sticky",
        top: 0,
        zIndex: 100,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <img
            src={BRAND_LOGO}
            alt="Audixa"
            style={{ width: 34, height: 34, objectFit: "contain" }}
          />
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{
              fontFamily: "var(--font-logo, 'Maggle', serif)",
              fontSize: 26,
              letterSpacing: "-0.01em",
              color: THEME.creole,
              lineHeight: 1,
            }}>
              audixa
            </span>
            <span style={{
              fontSize: 11,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.08em",
              color: THEME.accent,
              background: THEME.accentDim,
              padding: "2px 7px",
              borderRadius: 4,
            }}>
              Company Setup
            </span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {onCancel && (
            <button
              onClick={onCancel}
              style={{
                background: "transparent",
                border: `1px solid ${THEME.border}`,
                padding: "8px 14px",
                borderRadius: R.md,
                color: THEME.textSecond,
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <ArrowLeft size={14} /> {cancelLabel}
            </button>
          )}
          {onSignOut && (
            <button
              onClick={onSignOut}
              style={{
                background: "transparent",
                border: `1px solid ${THEME.border}`,
                padding: "8px 14px",
                borderRadius: R.md,
                color: THEME.textMuted,
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Sign Out
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main style={{
        flex: 1,
        maxWidth: 880,
        width: "100%",
        margin: "0 auto",
        padding: "36px 20px 60px",
      }}>
        {/* Step Progression Tabs */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(5, 1fr)",
          gap: 8,
          marginBottom: 32,
        }}>
          {stepsMeta.map((s) => {
            const isDone = s.num < step
            const isCurrent = s.num === step
            return (
              <div
                key={s.num}
                style={{
                  background: isCurrent ? "#FFFFFF" : isDone ? "#F2F7F4" : "#F5F5F4",
                  border: `1px solid ${isCurrent ? THEME.accent : isDone ? "#C7E2D0" : THEME.border}`,
                  borderRadius: 8,
                  padding: "10px 12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                  boxShadow: isCurrent ? "0 2px 8px rgba(44,132,73,0.08)" : "none",
                  transition: "all 0.2s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: isCurrent ? THEME.accent : isDone ? "#2C8449" : THEME.textMuted,
                  }}>
                    STEP {s.num}
                  </span>
                  {isDone && <CheckCircle2 size={13} color="#2C8449" />}
                </div>
                <div style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: isCurrent ? THEME.creole : isDone ? THEME.textPrimary : THEME.textSecond,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}>
                  {s.title}
                </div>
              </div>
            )
          })}
        </div>

        {/* Error Alert */}
        {error && (
          <div style={{
            background: "#FEF2F2",
            border: "1px solid #FCA5A5",
            borderRadius: 8,
            padding: "12px 16px",
            color: "#B91C1C",
            fontSize: 13,
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginBottom: 24,
          }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* Card Form */}
        <div style={{
          background: "#FFFFFF",
          border: `1px solid ${THEME.border}`,
          borderRadius: 12,
          padding: "36px 32px",
          boxShadow: "0 4px 20px rgba(31,14,6,0.04)",
        }}>
          {/* STEP 1: COMPANY PROFILE */}
          {step === 1 && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 8, background: THEME.accentDim,
                  display: "flex", alignItems: "center", justifyContent: "center", color: THEME.accent,
                }}>
                  <Building2 size={20} />
                </div>
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 700, color: THEME.creole, margin: 0 }}>
                    Register Your Company Profile
                  </h2>
                  <p style={{ fontSize: 13, color: THEME.textSecond, margin: 0 }}>
                    Set up your enterprise identity and workspace configuration.
                  </p>
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginTop: 24 }}>
                <div style={{ gridColumn: "span 2" }}>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    Company Legal or Trade Name *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Vertex Technologies Pvt Ltd"
                    value={companyName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    Company Code / Workspace ID *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. vertex"
                    value={companyCode}
                    onChange={(e) => setCompanyCode(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                      fontFamily: "monospace",
                    }}
                  />
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: 4 }}>
                    Employees use this code to join your company.
                  </div>
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    Corporate Email Domain (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. vertex.com"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value.toLowerCase())}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                    }}
                  />
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: 4 }}>
                    Employees with @{domain || "yourcompany.com"} will be auto-approved to join.
                  </div>
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    GSTIN / Tax ID (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 29ABCDE1234F1Z5"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                      fontFamily: "monospace",
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    Base Accounting Currency
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                      background: "#FFFFFF",
                    }}
                  >
                    <option value="INR">INR (₹) - Indian Rupee</option>
                    <option value="USD">USD ($) - US Dollar</option>
                    <option value="EUR">EUR (€) - Euro</option>
                    <option value="GBP">GBP (£) - British Pound</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: COMPANY ADMINISTRATOR */}
          {step === 2 && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 8, background: THEME.accentDim,
                  display: "flex", alignItems: "center", justifyContent: "center", color: THEME.accent,
                }}>
                  <UserCheck size={20} />
                </div>
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 700, color: THEME.creole, margin: 0 }}>
                    Company Administrator Account
                  </h2>
                  <p style={{ fontSize: 13, color: THEME.textSecond, margin: 0 }}>
                    As the account creator, you have full governance rights: managing users, assigning roles, and setting policies.
                  </p>
                </div>
              </div>

              <div style={{
                background: "#F8FAF9",
                border: "1px solid #E2EAE5",
                borderRadius: 8,
                padding: "12px 16px",
                margin: "18px 0 24px",
                fontSize: 12,
                color: THEME.textSecond,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}>
                <ShieldCheck size={16} color={THEME.accent} />
                <span>
                  <strong>Strict Segregation of Duties:</strong> The company admin oversees users and policies. Approval of expenses is handled by appointed Finance & Manager roles.
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    Administrator Full Name *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Sohin Santhosh"
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    Administrator Work Email *
                  </label>
                  <input
                    type="email"
                    placeholder="admin@yourcompany.com"
                    value={adminEmail}
                    disabled={isClerkMode}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    style={{
                      width: "100%", padding: "10px 14px", borderRadius: 8,
                      border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                      background: isClerkMode ? "#F5F5F4" : "#FFFFFF",
                      color: isClerkMode ? THEME.textSecond : THEME.textPrimary,
                    }}
                  />
                </div>

                {!isClerkMode && (
                  <>
                    <div>
                      <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                        Master Password *
                      </label>
                      <input
                        type="password"
                        placeholder="Minimum 8 characters"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        style={{
                          width: "100%", padding: "10px 14px", borderRadius: 8,
                          border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                        Confirm Master Password *
                      </label>
                      <input
                        type="password"
                        placeholder="Re-enter password"
                        value={adminPasswordConfirm}
                        onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                        style={{
                          width: "100%", padding: "10px 14px", borderRadius: 8,
                          border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                        }}
                      />
                    </div>

                    <div style={{ gridColumn: "span 2" }}>
                      <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                        Account Recovery Security Question *
                      </label>
                      <select
                        value={securityQuestion}
                        onChange={(e) => setSecurityQuestion(e.target.value)}
                        style={{
                          width: "100%", padding: "10px 14px", borderRadius: 8,
                          border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                          background: "#FFFFFF",
                        }}
                      >
                        {SECURITY_QUESTIONS.map(q => (
                          <option key={q} value={q}>{q}</option>
                        ))}
                      </select>
                    </div>

                    <div style={{ gridColumn: "span 2" }}>
                      <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                        Security Answer *
                      </label>
                      <input
                        type="text"
                        placeholder="Your private answer (used for zero-email password resets)"
                        value={securityAnswer}
                        onChange={(e) => setSecurityAnswer(e.target.value)}
                        style={{
                          width: "100%", padding: "10px 14px", borderRadius: 8,
                          border: `1px solid ${THEME.border}`, fontSize: 14, outline: "none",
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: COMPANY POLICY DOCUMENT UPLOAD */}
          {step === 3 && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 8, background: THEME.accentDim,
                  display: "flex", alignItems: "center", justifyContent: "center", color: THEME.accent,
                }}>
                  <FileText size={20} />
                </div>
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 700, color: THEME.creole, margin: 0 }}>
                    Company Spending & Travel Policy Document
                  </h2>
                  <p style={{ fontSize: 13, color: THEME.textSecond, margin: 0 }}>
                    Upload your complete organizational expense guidelines, travel manual, or financial compliance doc.
                  </p>
                </div>
              </div>

              {/* Informational AI Banner */}
              <div style={{
                marginTop: 18,
                padding: "12px 16px",
                borderRadius: 8,
                background: "linear-gradient(135deg, #F0FDF4 0%, #ECFDF5 100%)",
                border: "1px solid #BBF7D0",
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
              }}>
                <Sparkles size={18} color="#16A34A" style={{ marginTop: 2, flexShrink: 0 }} />
                <div style={{ fontSize: 13, color: "#166534", lineHeight: 1.5 }}>
                  <strong>Zero Manual Data Entry:</strong> You do not need to configure individual limits, thresholds, or caps. Audixa reads your policy document automatically, understands every rule, and checks every employee receipt against it.
                </div>
              </div>

              {/* Upload Drop Zone / Active Document Box */}
              <div style={{ marginTop: 22 }}>
                {!policyFileName ? (
                  /* Drop zone */
                  <div
                    onClick={() => policyFileInputRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                        handlePolicyFileSelect(e.dataTransfer.files[0]);
                      }
                    }}
                    style={{
                      border: `2px dashed ${THEME.border}`,
                      borderRadius: 12,
                      padding: "38px 24px",
                      textAlign: "center",
                      background: "#FAFAFA",
                      cursor: "pointer",
                      transition: "all 0.2s ease",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = THEME.accent;
                      e.currentTarget.style.background = THEME.accentDim;
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = THEME.border;
                      e.currentTarget.style.background = "#FAFAFA";
                    }}
                  >
                    <input
                      type="file"
                      ref={policyFileInputRef}
                      accept=".pdf,.txt,.docx,.md"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          handlePolicyFileSelect(e.target.files[0]);
                        }
                      }}
                    />
                    <div style={{
                      width: 52,
                      height: 52,
                      borderRadius: "50%",
                      background: "#FFFFFF",
                      boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      margin: "0 auto 14px",
                      color: THEME.accent,
                    }}>
                      <Upload size={24} />
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: THEME.creole, marginBottom: 4 }}>
                      Drag & drop your Policy Document here, or click to browse
                    </div>
                    <div style={{ fontSize: 13, color: THEME.textSecond, marginBottom: 10 }}>
                      Supports PDF, TXT, DOCX, or Markdown files containing company expense rules
                    </div>
                    <div style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      color: THEME.accent,
                      background: "#FFFFFF",
                      padding: "6px 14px",
                      borderRadius: 20,
                      border: `1px solid ${THEME.border}`,
                    }}>
                      <ShieldCheck size={14} /> Full Enterprise Audit & Regulatory Compliance
                    </div>
                  </div>
                ) : (
                  /* Attached Document Card */
                  <div style={{
                    border: `1px solid ${THEME.accent}`,
                    borderRadius: 12,
                    padding: 20,
                    background: "#FFFFFF",
                    boxShadow: "0 2px 10px rgba(45, 106, 79, 0.08)",
                  }}>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
                        <div style={{
                          width: 44,
                          height: 44,
                          borderRadius: 10,
                          background: THEME.accentDim,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: THEME.accent,
                          flexShrink: 0,
                        }}>
                          <FileText size={22} />
                        </div>
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 16, fontWeight: 700, color: THEME.creole }}>
                              {policyFileName}
                            </span>
                            <span style={{
                              fontSize: 11,
                              fontWeight: 700,
                              textTransform: "uppercase",
                              padding: "2px 8px",
                              borderRadius: 12,
                              background: policyMode === "standard" ? "#E0F2FE" : "#DCFCE7",
                              color: policyMode === "standard" ? "#0369A1" : "#15803D",
                            }}>
                              {policyMode === "standard" ? "Standard Corporate Policy" : "Custom Upload"}
                            </span>
                          </div>
                          <div style={{ fontSize: 13, color: THEME.textSecond, marginTop: 4 }}>
                            {policyFile
                              ? `${(policyFile.size / 1024).toFixed(1)} KB • Policy rules extracted`
                              : `${policyText.length.toLocaleString()} characters of audit clauses`}
                          </div>
                          <div style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            marginTop: 8,
                            fontSize: 12,
                            fontWeight: 600,
                            color: "#16A34A",
                          }}>
                            <CheckCircle2 size={14} /> Ready for Automated AI Policy Enforcement
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                        <input
                          type="file"
                          ref={policyFileInputRef}
                          accept=".pdf,.txt,.docx,.md"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            if (e.target.files && e.target.files[0]) {
                              handlePolicyFileSelect(e.target.files[0]);
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => policyFileInputRef.current?.click()}
                          style={{
                            background: "#FFFFFF",
                            border: `1px solid ${THEME.border}`,
                            color: THEME.creole,
                            padding: "6px 12px",
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          Replace File
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPolicyFile(null);
                            setPolicyFileName("");
                            setPolicyText("");
                            setPolicyPreview("");
                            setPolicyMode(null);
                          }}
                          style={{
                            background: "#FEE2E2",
                            border: "none",
                            color: "#DC2626",
                            padding: "6px 10px",
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Clauses / Preview area */}
                    {isExtractingPolicy ? (
                      <div style={{
                        marginTop: 16,
                        padding: 16,
                        borderRadius: 8,
                        background: "#F8FAFC",
                        border: "1px solid #E2E8F0",
                        textAlign: "center",
                        fontSize: 13,
                        color: THEME.textSecond,
                      }}>
                        <Sparkles size={16} color={THEME.accent} style={{ display: "inline-block", marginRight: 8 }} />
                        Reading and organizing your policy clauses...
                      </div>
                    ) : policyPreview ? (
                      <div style={{ marginTop: 16 }}>
                        <div style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          marginBottom: 6,
                        }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: THEME.textSecond, textTransform: "uppercase", letterSpacing: "0.5px" }}>
                            Extracted Clauses Preview ({policyText.length.toLocaleString()} chars)
                          </span>
                          <span style={{ fontSize: 11, color: THEME.textMuted }}>
                            Ready for automated policy checks
                          </span>
                        </div>
                        <pre style={{
                          maxHeight: 180,
                          overflowY: "auto",
                          padding: "12px 14px",
                          borderRadius: 8,
                          background: "#F8FAFC",
                          border: "1px solid #E2E8F0",
                          fontSize: 12,
                          color: "#334155",
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                          whiteSpace: "pre-wrap",
                          lineHeight: 1.6,
                          margin: 0,
                        }}>
                          {policyPreview}
                          {policyText.length > 500 && "\n\n... [Remaining policy clauses saved and ready]"}
                        </pre>
                      </div>
                    ) : null}
                  </div>
                )}

                {/* Quick actions: Pre-loaded standard policy and template download */}
                <div style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 14,
                  marginTop: 18,
                }}>
                  <div
                    id="btn-use-standard-policy"
                    onClick={handleUseStandardPolicy}
                    style={{
                      border: `1px solid ${policyMode === "standard" ? THEME.accent : THEME.border}`,
                      borderRadius: 10,
                      padding: "14px 16px",
                      background: policyMode === "standard" ? THEME.accentDim : "#FFFFFF",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 12,
                      transition: "all 0.15s ease",
                    }}
                  >
                    <div style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      background: "#FFFFFF",
                      border: `1px solid ${THEME.border}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: THEME.accent,
                      flexShrink: 0,
                    }}>
                      <Sparkles size={16} />
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: THEME.creole }}>
                        Use Audixa Standard Policy
                      </div>
                      <div style={{ fontSize: 11, color: THEME.textSecond, marginTop: 2, lineHeight: 1.4 }}>
                        Pre-loaded corporate policy with standard ₹2,000 threshold, ₹2,500 daily meal allowance, and ₹6,500 hotel cap.
                      </div>
                    </div>
                  </div>

                  <div
                    id="btn-download-sample-policy"
                    onClick={handleDownloadSamplePolicy}
                    style={{
                      border: `1px solid ${THEME.border}`,
                      borderRadius: 10,
                      padding: "14px 16px",
                      background: "#FFFFFF",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 12,
                      transition: "all 0.15s ease",
                    }}
                  >
                    <div style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      background: "#FFFFFF",
                      border: `1px solid ${THEME.border}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: THEME.textSecond,
                      flexShrink: 0,
                    }}>
                      <Download size={16} />
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: THEME.creole }}>
                        Download Policy Template (.txt)
                      </div>
                      <div style={{ fontSize: 11, color: THEME.textSecond, marginTop: 2, lineHeight: 1.4 }}>
                        Download our editable corporate expense & travel guidelines template to customize for your team.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: KEY PERSONNEL & ROLES */}
          {step === 4 && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 8, background: THEME.accentDim,
                  display: "flex", alignItems: "center", justifyContent: "center", color: THEME.accent,
                }}>
                  <Users size={20} />
                </div>
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 700, color: THEME.creole, margin: 0 }}>
                    Appoint Initial Key Personnel
                  </h2>
                  <p style={{ fontSize: 13, color: THEME.textSecond, margin: 0 }}>
                    Assign trusted colleagues who will hold Finance Officer and Manager / Approver roles.
                  </p>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 24, marginTop: 24 }}>
                {/* Finance Officers */}
                <div style={{
                  border: `1px solid ${THEME.border}`, borderRadius: 10, padding: 20, background: "#FDFDFD",
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: THEME.creole }}>
                      Finance Team Members
                    </div>
                    <span style={{ fontSize: 11, background: "#EFF6FF", color: "#2563EB", padding: "2px 8px", borderRadius: 12, fontWeight: 600 }}>
                      Disbursement & Policy Owners
                    </span>
                  </div>
                  <p style={{ fontSize: 12, color: THEME.textSecond, marginBottom: 14 }}>
                    Type the work emails of officers who will approve payouts, manage batches, and review flagged expenses.
                  </p>

                  <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                    <input
                      type="email"
                      placeholder="finance.lead@yourcompany.com"
                      value={financeInput}
                      onChange={(e) => setFinanceInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addEmail("finance") } }}
                      style={{
                        flex: 1, padding: "8px 12px", borderRadius: 6,
                        border: `1px solid ${THEME.border}`, fontSize: 13, outline: "none",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => addEmail("finance")}
                      style={{
                        background: THEME.accent, color: "#FFFFFF", border: "none",
                        padding: "8px 14px", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer",
                        display: "flex", alignItems: "center", gap: 4,
                      }}
                    >
                      <Plus size={15} /> Add
                    </button>
                  </div>

                  {financeEmails.length > 0 ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {financeEmails.map(email => (
                        <span
                          key={email}
                          style={{
                            background: "#EFF6FF", color: "#1D4ED8", border: "1px solid #BFDBFE",
                            borderRadius: 16, padding: "4px 10px", fontSize: 12, fontWeight: 500,
                            display: "flex", alignItems: "center", gap: 6,
                          }}
                        >
                          {email}
                          <button
                            type="button"
                            onClick={() => removeEmail("finance", email)}
                            style={{ background: "transparent", border: "none", cursor: "pointer", padding: 0, color: "#93C5FD" }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: THEME.textMuted, fontStyle: "italic" }}>
                      No finance emails added yet. (You can also add them later from Admin settings)
                    </div>
                  )}
                </div>

                {/* Managers / Approvers */}
                <div style={{
                  border: `1px solid ${THEME.border}`, borderRadius: 10, padding: 20, background: "#FDFDFD",
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: THEME.creole }}>
                      Department Managers & Approvers
                    </div>
                    <span style={{ fontSize: 11, background: "#F0FDF4", color: "#166534", padding: "2px 8px", borderRadius: 12, fontWeight: 600 }}>
                      Operational Approvers
                    </span>
                  </div>
                  <p style={{ fontSize: 12, color: THEME.textSecond, marginBottom: 14 }}>
                    Type the work emails of managers who will approve their team members' expense claims and travel plans.
                  </p>

                  <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                    <input
                      type="email"
                      placeholder="engineering.mgr@yourcompany.com"
                      value={managerInput}
                      onChange={(e) => setManagerInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addEmail("manager") } }}
                      style={{
                        flex: 1, padding: "8px 12px", borderRadius: 6,
                        border: `1px solid ${THEME.border}`, fontSize: 13, outline: "none",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => addEmail("manager")}
                      style={{
                        background: THEME.accent, color: "#FFFFFF", border: "none",
                        padding: "8px 14px", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer",
                        display: "flex", alignItems: "center", gap: 4,
                      }}
                    >
                      <Plus size={15} /> Add
                    </button>
                  </div>

                  {managerEmails.length > 0 ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {managerEmails.map(email => (
                        <span
                          key={email}
                          style={{
                            background: "#F0FDF4", color: "#15803D", border: "1px solid #BBF7D0",
                            borderRadius: 16, padding: "4px 10px", fontSize: 12, fontWeight: 500,
                            display: "flex", alignItems: "center", gap: 6,
                          }}
                        >
                          {email}
                          <button
                            type="button"
                            onClick={() => removeEmail("manager", email)}
                            style={{ background: "transparent", border: "none", cursor: "pointer", padding: 0, color: "#86EFAC" }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: THEME.textMuted, fontStyle: "italic" }}>
                      No manager emails added yet. (You can also add them later from Admin settings)
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: EMPLOYEE ROSTER IMPORT (XLSX) */}
          {step === 5 && (
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 8, background: THEME.accentDim,
                  display: "flex", alignItems: "center", justifyContent: "center", color: THEME.accent,
                }}>
                  <FileSpreadsheet size={20} />
                </div>
                <div>
                  <h2 style={{ fontSize: 20, fontWeight: 700, color: THEME.creole, margin: 0 }}>
                    Bulk Employee Directory Upload (Optional)
                  </h2>
                  <p style={{ fontSize: 13, color: THEME.textSecond, margin: 0 }}>
                    Upload an Excel (.xlsx) spreadsheet with employee details. Listed staff are approved automatically on sign-up.
                  </p>
                </div>
              </div>

              <div style={{
                marginTop: 24,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}>
                {/* Download Sample Template Banner */}
                <div style={{
                  background: "#F8FAF9",
                  border: "1px solid #E2EAE5",
                  borderRadius: 10,
                  padding: "16px 20px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: THEME.creole }}>
                      Need the standard format?
                    </div>
                    <div style={{ fontSize: 12, color: THEME.textSecond, marginTop: 2 }}>
                      Download our ready-to-use template with sample columns (Employee ID, Name, Email, Role, Department, Temp Password).
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    style={{
                      background: "#FFFFFF",
                      border: `1px solid ${THEME.border}`,
                      borderRadius: 8,
                      padding: "8px 14px",
                      fontSize: 13,
                      fontWeight: 600,
                      color: THEME.creole,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Download size={15} color={THEME.accent} />
                    Download Template (.xlsx)
                  </button>
                </div>

                {/* Drag & Drop or File Upload Box */}
                <div
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    border: `2px dashed ${rosterFile ? THEME.accent : "#D6D3D1"}`,
                    borderRadius: 12,
                    padding: "36px 20px",
                    textAlign: "center",
                    background: rosterFile ? THEME.accentDim : "#FAFAFA",
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                  }}
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileSelect}
                    style={{ display: "none" }}
                  />
                  <div style={{
                    width: 48, height: 48, borderRadius: 24, background: "#FFFFFF",
                    border: `1px solid ${THEME.border}`, margin: "0 auto 12px",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
                  }}>
                    <Upload size={22} color={THEME.accent} />
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: THEME.creole, marginBottom: 4 }}>
                    {rosterFileName ? rosterFileName : "Click to select or drag & drop employee spreadsheet"}
                  </div>
                  <div style={{ fontSize: 12, color: THEME.textMuted }}>
                    Supports Microsoft Excel (.xlsx, .xls) and CSV (.csv)
                  </div>
                </div>

                {rosterFile && parseSummary && (
                  <div style={{
                    background: "#F0FDF4",
                    border: "1px solid #BBF7D0",
                    borderRadius: 8,
                    padding: "12px 16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <CheckCircle2 size={18} color="#166534" />
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "#166534" }}>
                          Spreadsheet Attached ({parseSummary.fileName} - {parseSummary.sizeKb} KB)
                        </div>
                        <div style={{ fontSize: 12, color: "#15803D" }}>
                          Employees will be imported into company directory immediately upon registration.
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRosterFile(null)
                        setRosterFileName("")
                        setParseSummary(null)
                      }}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "#DC2626",
                        cursor: "pointer",
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Action Navigation Buttons */}
          <div style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginTop: 36,
            paddingTop: 24,
            borderTop: `1px solid ${THEME.border}`,
          }}>
            <button
              type="button"
              onClick={handleBack}
              disabled={loading}
              style={{
                background: "transparent",
                border: `1px solid ${THEME.border}`,
                padding: "10px 18px",
                borderRadius: 8,
                fontSize: 14,
                fontWeight: 600,
                color: THEME.textSecond,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <ArrowLeft size={16} />
              {step === 1 ? "Cancel" : "Previous Step"}
            </button>

            {step < 5 ? (
              <button
                type="button"
                onClick={handleNext}
                style={{
                  background: THEME.accent,
                  border: "none",
                  padding: "10px 22px",
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 600,
                  color: "#FFFFFF",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  boxShadow: "0 2px 8px rgba(44,132,73,0.25)",
                }}
              >
                Continue to Step {step + 1}
                <ArrowRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading}
                style={{
                  background: THEME.accent,
                  border: "none",
                  padding: "10px 28px",
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 700,
                  color: "#FFFFFF",
                  cursor: loading ? "not-allowed" : "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  opacity: loading ? 0.7 : 1,
                  boxShadow: "0 4px 14px rgba(44,132,73,0.3)",
                }}
              >
                {loading ? (
                  <span>Registering Company...</span>
                ) : (
                  <>
                    <Sparkles size={16} />
                    Complete Setup & Launch Workspace
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
