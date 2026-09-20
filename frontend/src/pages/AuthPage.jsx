import { useState, useEffect, useRef } from "react"
import { 
  ShieldCheck, ScanLine, Compass, BadgeCheck, ArrowRight, ArrowLeft,
  CheckCircle2, TrendingUp, Lock, Check, Sparkles,
  AlertCircle, Clock, Receipt, Zap, Building2, FileText, KeyRound, UserCheck, X
} from "lucide-react"
import axios from "axios"
import CompanyOnboardingPage from "./CompanyOnboardingPage"
import { login, register as registerUser, registerEmployee, setInitialPassword } from "../lib/auth"
import { API, API_TIMEOUT_MS } from "../lib/api"
import { THEME, S, R, T, SHADOW, BRAND_LOGO } from "../theme/tokens"
import { Input } from "../components/ui"
import { useIsMobile } from "../lib/useIsMobile"

export default function AuthPage({ onAuth }) {
  const isMobile = useIsMobile(900)
  
  // Navigation views: "landing" (Default: full showcase) | "company_onboarding" (5-step company setup wizard)
  const [view, setView] = useState("landing")
  
  // Auth Modal State
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [authTab, setAuthTab] = useState("signin") // "signin" | "first_time" | "signup" | "forgot"
  
  // Animations & Stepper
  const [mounted, setMounted] = useState(false)
  const [demoStep, setDemoStep] = useState(1)
  const [userInteractedDemo, setUserInteractedDemo] = useState(false)

  // Auth form fields
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [name, setName] = useState("")
  const [companyId, setCompanyId] = useState("")
  const [verifiedCompany, setVerifiedCompany] = useState(null)
  const [checkingCompany, setCheckingCompany] = useState(false)
  const [tempPassword, setTempPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const emailRef = useRef(null)

  // Security question
  const [questions, setQuestions] = useState([])
  const [question, setQuestion] = useState("")
  const [answer, setAnswer] = useState("")

  // Recovery step
  const [resetStep, setResetStep] = useState(0)
  const [resetQuestion, setResetQuestion] = useState("")

  useEffect(() => {
    axios.get(`${API}/auth/security-questions`, { timeout: API_TIMEOUT_MS })
      .then(r => {
        const qList = r.data?.questions || []
        setQuestions(qList)
        if (qList.length && !question) setQuestion(qList[0])
      })
      .catch(() => setQuestions([]))
  }, [])

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(id)
  }, [])

  // Auto-cycle demo tabs every 4.2s unless user clicked
  useEffect(() => {
    if (userInteractedDemo) return
    const timer = setInterval(() => {
      setDemoStep(s => (s % 3) + 1)
    }, 4200)
    return () => clearInterval(timer)
  }, [userInteractedDemo])

  // Focus email on modal open
  useEffect(() => {
    if (showAuthModal) {
      const id = setTimeout(() => emailRef.current?.focus(), 250)
      return () => clearTimeout(id)
    }
  }, [showAuthModal, authTab])

  // ESC key dismisses modal
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && showAuthModal) {
        setShowAuthModal(false)
        setError("")
        setNotice("")
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [showAuthModal])

  // Real-time company code verification
  const handleCompanyIdChange = (val) => {
    const code = val.toLowerCase().replace(/[^a-z0-9-]/g, "")
    setCompanyId(code)
    if (!code || code.length < 2) {
      setVerifiedCompany(null)
      return
    }
    setCheckingCompany(true)
    axios.get(`${API}/auth/company/${code}`, { timeout: 3000 })
      .then(r => {
        if (r.data?.exists) setVerifiedCompany(r.data)
        else setVerifiedCompany(null)
      })
      .catch(() => setVerifiedCompany(null))
      .finally(() => setCheckingCompany(false))
  }

  // 1. Sign In
  const handleSignIn = async () => {
    setLoading(true); setError(""); setNotice("")
    try {
      if (!email.trim()) throw new Error("Please enter your work email.")
      if (!password) throw new Error("Please enter your password.")

      const res = await login(email.trim(), password)
      if (res?.must_set_password) {
        setAuthTab("first_time")
        if (res.company_id) handleCompanyIdChange(res.company_id)
        setNotice("First-time login detected for your account. Please create your permanent password below to enter your dashboard.")
        setLoading(false)
        return
      }
      onAuth(res.user, { access_token: res.token, user: res.user }, res.profile)
    } catch (e) {
      setError(e.response?.data?.detail || e.message || "Invalid email or password.")
    } finally {
      setLoading(false)
    }
  }

  // 2. First-Time Setup (For users with assigned roles)
  const handleFirstTimeSetup = async () => {
    setLoading(true); setError(""); setNotice("")
    try {
      if (!companyId.trim()) throw new Error("Please enter your company code.")
      if (!email.trim() || !email.includes("@")) throw new Error("A valid work email is required.")
      if (newPassword.length < 8) throw new Error("Permanent password must be at least 8 characters.")
      if (newPassword !== confirmPassword) throw new Error("Passwords do not match.")
      if (!question) throw new Error("Choose an account recovery security question.")
      if (answer.trim().length < 3) throw new Error("Your security answer is too short.")

      const res = await setInitialPassword({
        company_id: companyId.trim(),
        email: email.trim(),
        temp_password: tempPassword || null,
        new_password: newPassword,
        security_question: question,
        security_answer: answer.trim(),
      })
      onAuth(res.user, { access_token: res.token, user: res.user }, res.profile)
    } catch (e) {
      setError(e.response?.data?.detail || e.message || "Failed to set password. Verify company code and email.")
    } finally {
      setLoading(false)
    }
  }

  // 3. Employee Self Sign-Up (Instant Roster Approval)
  const handleEmployeeSignUp = async () => {
    setLoading(true); setError(""); setNotice("")
    try {
      if (!companyId.trim()) throw new Error("Please enter your company code.")
      if (!email.trim() || !email.includes("@")) throw new Error("A valid work email is required.")
      if (!name.trim()) throw new Error("Please enter your full name.")
      if (password.length < 8) throw new Error("Password must be at least 8 characters.")
      if (!question) throw new Error("Choose an account recovery security question.")
      if (answer.trim().length < 3) throw new Error("Your security answer is too short.")

      const res = await registerEmployee({
        company_id: companyId.trim(),
        email: email.trim(),
        password,
        full_name: name.trim(),
        security_question: question,
        security_answer: answer.trim(),
      })
      onAuth(res.user, { access_token: res.token, user: res.user }, res.profile)
    } catch (e) {
      const msg = e.response?.data?.detail || e.message || "Registration failed."
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  // 4. Password Recovery
  const lookupQuestion = async () => {
    setLoading(true); setError(""); setNotice("")
    try {
      if (!email.trim()) throw new Error("Please enter your work email.")
      const r = await axios.post(`${API}/auth/lookup-question`, { email: email.trim() }, { timeout: API_TIMEOUT_MS })
      setResetQuestion(r.data.question)
      setResetStep(2)
    } catch (e) {
      setError(e.response?.data?.detail || e.message || "No account found with this email.")
    } finally {
      setLoading(false)
    }
  }

  const submitReset = async () => {
    setLoading(true); setError(""); setNotice("")
    try {
      if (!answer.trim()) throw new Error("Please provide your security answer.")
      if (newPassword.length < 8) throw new Error("Password must be at least 8 characters.")

      const r = await axios.post(`${API}/auth/reset-password`, {
        email: email.trim(),
        answer: answer.trim(),
        new_password: newPassword,
      }, { timeout: API_TIMEOUT_MS })

      setNotice("Password reset successfully. Signing you in…")
      onAuth(r.data.user, { access_token: r.data.token, user: r.data.user }, r.data.profile)
    } catch (e) {
      setError(e.response?.data?.detail || e.message || "Failed to reset password.")
    } finally {
      setLoading(false)
    }
  }

  const openAuth = (tab = "signin") => {
    setAuthTab(tab)
    setShowAuthModal(true)
    setError("")
    setNotice("")
  }

  const scrollToSection = (id) => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: "smooth" })
  }

  const field = {
    borderRadius: 8, padding: "10px 12px", fontSize: 13.5,
    background: "#ffffff", color: "#1F0E06",
    border: "1px solid #ded8d2", outline: "none",
    width: "100%", boxSizing: "border-box", fontFamily: "inherit",
    marginBottom: 10,
  }

  // ───────────────── MODE 2: DEDICATED COMPANY ONBOARDING WIZARD ─────────────────
  if (view === "company_onboarding") {
    return (
      <CompanyOnboardingPage
        onCancel={() => { setView("landing"); setError(""); setNotice("") }}
        onComplete={onAuth}
      />
    )
  }

  // ───────────────── MODE 1: FULL SHOWCASE LANDING PAGE WITH RICH ANIMATIONS ─────────────────
  return (
    <div style={{
      minHeight: "100vh",
      background: "#ffffff",
      color: "#1F0E06",
      fontFamily: "'Google Sans', 'Google Sans Text', system-ui, -apple-system, sans-serif",
      position: "relative",
      overflowX: "hidden",
      WebkitFontSmoothing: "antialiased",
      MozOsxFontSmoothing: "grayscale",
    }}>
      {/* ── CSS Micro-Animations & Dynamic Scanning Styles ── */}
      <style>{`
        /* ── Hero Highlighted Scanning Line (Single main line with lockstep green light & glitch-free calm break) ── */
        @keyframes heroLaserSweep {
          0% {
            top: -24px;
            opacity: 0;
          }
          2% {
            opacity: 1;
          }
          26% {
            opacity: 1;
          }
          28% {
            top: calc(100% + 20px);
            opacity: 0;
          }
          28.1%, 100% {
            top: -24px;
            opacity: 0;
          }
        }

        @keyframes heroTextSheen {
          0% {
            background-position: 0 -420px;
          }
          2% {
            background-position: 0 -380px;
          }
          28% {
            background-position: 0 -60px;
          }
          28.1%, 100% {
            background-position: 0 -420px;
          }
        }

        .hero-laser-assembly {
          position: absolute;
          left: -12px;
          right: -12px;
          pointer-events: none;
          z-index: 4;
          animation: heroLaserSweep 8s cubic-bezier(0.42, 0, 0.58, 1) infinite;
        }

        .hero-laser-line {
          position: absolute;
          left: 0;
          right: 0;
          height: 2px;
          background: linear-gradient(
            90deg,
            transparent 0%,
            rgba(124, 200, 17, 0.35) 12%,
            #C6E385 45%,
            #ffffff 50%,
            #C6E385 55%,
            rgba(124, 200, 17, 0.35) 88%,
            transparent 100%
          );
          box-shadow: 0 0 10px rgba(198, 227, 133, 0.9), 0 0 22px rgba(73, 107, 18, 0.45);
        }

        .hero-creative-heading {
          margin: 0;
          color: #1F0E06;
          text-wrap: balance;
        }

        @supports (-webkit-background-clip: text) or (background-clip: text) {
          .hero-creative-heading {
            background: linear-gradient(
              180deg,
              #1F0E06 0px,
              #1F0E06 250px,
              #253f07 270px,
              #4c6d16 290px,
              #7cc811 305px,
              #bada74 320px,
              #7cc811 335px,
              #4c6d16 350px,
              #253f07 370px,
              #1F0E06 390px,
              #1F0E06 640px
            );
            background-size: 100% 640px;
            background-repeat: no-repeat;
            -webkit-background-clip: text;
            background-clip: text;
            -webkit-text-fill-color: transparent;
            animation: heroTextSheen 8s cubic-bezier(0.42, 0, 0.58, 1) infinite;
          }
        }

        /* Staggered entrance cascades */
        @keyframes fadeSlideUp {
          from {
            opacity: 0;
            transform: translateY(18px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        .anim-entry {
          opacity: 0;
          animation: fadeSlideUp 0.65s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .anim-delay-1 { animation-delay: 0.06s; }
        .anim-delay-2 { animation-delay: 0.16s; }
        .anim-delay-3 { animation-delay: 0.26s; }
        .anim-delay-4 { animation-delay: 0.36s; }

        /* Subtle Pulse for Status Indicators */
        @keyframes subtlePulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(73, 107, 18, 0.45); }
          50% { box-shadow: 0 0 0 7px rgba(73, 107, 18, 0); }
        }
        .pulse-indicator {
          animation: subtlePulse 2.4s infinite ease-in-out;
        }

        @keyframes auraDrift {
          0%, 100% { transform: translate(0px, 0px) scale(1); }
          50% { transform: translate(30px, -20px) scale(1.08); }
        }
        .ambient-aura {
          animation: auraDrift 20s infinite ease-in-out;
        }

        /* Scan laser for Stage 1 OCR */
        @keyframes scanLaser {
          0% { top: 0%; opacity: 0; }
          15% { opacity: 0.85; }
          85% { opacity: 0.85; }
          100% { top: 100%; opacity: 0; }
        }
        .scan-laser-line {
          position: absolute;
          left: 0;
          right: 0;
          height: 2px;
          background: linear-gradient(90deg, transparent, #496b12 25%, #C6E385 50%, #496b12 75%, transparent);
          box-shadow: 0 0 8px rgba(198, 227, 133, 0.9), 0 0 16px rgba(73, 107, 18, 0.4);
          animation: scanLaser 2.2s ease-in-out infinite;
          pointer-events: none;
          z-index: 2;
        }

        /* Radar ping for Stage 2 Policy RAG */
        @keyframes radarGlow {
          0%, 100% {
            border-color: #C6E385;
            box-shadow: 0 0 0 0 rgba(198, 227, 133, 0.4);
          }
          50% {
            border-color: #496b12;
            box-shadow: 0 0 0 5px rgba(198, 227, 133, 0);
          }
        }
        .radar-active {
          animation: radarGlow 2.1s ease-in-out infinite;
        }

        /* Demo step auto-progress bar */
        @keyframes demoProgress {
          from { width: 0%; }
          to { width: 100%; }
        }
        .demo-progress-fill {
          animation: demoProgress 4.2s linear infinite;
        }

        /* Pop in for verdict badge */
        @keyframes popCheck {
          0% { transform: scale(0.65); opacity: 0; }
          70% { transform: scale(1.18); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        .pop-badge {
          animation: popCheck 0.35s cubic-bezier(0.16, 1, 0.3, 1) both;
        }

        /* Premium button hover shimmer */
        .btn-cta {
          position: relative;
          overflow: hidden;
          transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.22s ease;
        }
        .btn-cta::after {
          content: '';
          position: absolute;
          top: -50%;
          left: -120%;
          width: 60%;
          height: 200%;
          background: linear-gradient(
            90deg,
            rgba(255, 255, 255, 0) 0%,
            rgba(255, 255, 255, 0.4) 50%,
            rgba(255, 255, 255, 0) 100%
          );
          transform: rotate(25deg);
          pointer-events: none;
          transition: left 0.75s ease;
        }
        .btn-cta:hover::after {
          left: 150%;
        }
        .btn-cta:hover {
          transform: translateY(-1.5px);
          box-shadow: 0 8px 22px rgba(198, 227, 133, 0.45);
        }
        .btn-cta:active {
          transform: translateY(0);
        }
        .btn-cta:hover .arrow-icon {
          transform: translateX(4px);
        }
        .arrow-icon {
          transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        }

        /* Interactive card elevation */
        .hover-card {
          transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.28s ease, border-color 0.28s ease;
        }
        .hover-card:hover {
          transform: translateY(-4px);
          box-shadow: 0 16px 36px rgba(31, 14, 6, 0.08);
          border-color: #C6E385;
        }

        /* Hover steps in workflow */
        .hover-step {
          padding: 8px 10px;
          border-radius: 8px;
          transition: transform 0.22s ease, background-color 0.22s ease;
        }
        .hover-step:hover {
          transform: translateX(4px);
          background-color: rgba(198, 227, 133, 0.12);
        }

        .hover-step-traditional {
          padding: 8px 10px;
          border-radius: 8px;
          transition: transform 0.22s ease, background-color 0.22s ease;
        }
        .hover-step-traditional:hover {
          transform: translateX(4px);
          background-color: #fef2f2;
        }

        .demo-tab {
          transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .demo-tab:hover {
          transform: translateY(-1px);
        }

        .arch-icon {
          transition: transform 0.26s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.26s ease;
        }
        .hover-card:hover .arch-icon {
          transform: scale(1.08) translateY(-2px);
        }
      `}</style>

      {/* ── Minimal Ambient Light Aura ── */}
      <div className="ambient-aura" style={{
        position: "absolute", top: -140, right: "12%", width: 520, height: 420,
        borderRadius: "50%",
        background: "radial-gradient(circle, rgba(198, 227, 133, 0.25) 0%, rgba(255, 255, 255, 0) 70%)",
        pointerEvents: "none", zIndex: 0,
      }} />

      {/* ── Top Header Navigation ── */}
      <header style={{
        position: "sticky", top: 0, zIndex: 50,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: isMobile ? "14px 18px" : "18px 48px",
        background: "rgba(255, 255, 255, 0.94)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
        borderBottom: "1px solid #eeeae5",
      }}>
        {/* Brand Logo with Maggle Typography */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src="/audixa-mark.svg?v=20260919-v4" alt="" width={30} height={30} style={{ borderRadius: 7 }} />
          <span style={{
            fontFamily: "var(--font-logo, 'Maggle', serif)",
            fontSize: 27,
            letterSpacing: "-0.01em",
            color: "#1F0E06",
            lineHeight: 1,
            userSelect: "none",
          }}>
            audixa
          </span>
        </div>

        {/* Navigation Action Buttons */}
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 14 }}>
          {!isMobile && (
            <button
              onClick={() => scrollToSection("flow-comparison")}
              style={{
                background: "transparent",
                border: "none",
                fontSize: 13.5,
                fontWeight: 600,
                color: "#574136",
                cursor: "pointer",
                padding: "8px 12px",
                fontFamily: "inherit",
              }}
            >
              How It Works
            </button>
          )}

          <button
            onClick={() => openAuth("signin")}
            style={{
              background: "#FFFFFF",
              border: "1px solid #ded8d2",
              padding: isMobile ? "7px 12px" : "8px 18px",
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 650,
              cursor: "pointer",
              color: "#1F0E06",
              fontFamily: "inherit",
              transition: "all 0.16s ease",
            }}
          >
            Employee Sign In
          </button>

          <button
            onClick={() => { setView("company_onboarding"); setError(""); setNotice("") }}
            className="btn-cta"
            style={{
              background: "#1F0E06",
              color: "#C6E385",
              border: "none",
              padding: isMobile ? "7px 14px" : "9px 20px",
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 750,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 7,
              boxShadow: "0 2px 10px rgba(31, 14, 6, 0.18)",
              fontFamily: "inherit",
            }}
          >
            <Building2 size={15} />
            Start for your Company
          </button>
        </div>
      </header>

      {/* ── HERO SECTION WITH CONTINUOUS HIGHLIGHTED SCANNER ── */}
      <section style={{
        maxWidth: 1120, margin: "0 auto",
        padding: isMobile ? "48px 20px 60px" : "80px 32px 90px",
        textAlign: "center", position: "relative", zIndex: 1,
      }}>
        {/* Creative Autonomous Audit Scanner Viewport (Clean, single scanning line with lockstep green sheen) */}
        <div
          className="anim-entry anim-delay-1"
          style={{
            position: "relative",
            display: "inline-block",
            maxWidth: 960,
            width: "100%",
            margin: "0 auto 28px",
            textAlign: "center",
          }}
        >
          <h1
            className="hero-creative-heading"
            style={{
              fontSize: isMobile ? 36 : 56,
              fontWeight: 800,
              lineHeight: 1.15,
              letterSpacing: "-0.025em",
              margin: 0,
              color: "#1F0E06",
              textWrap: "balance",
              position: "relative",
              zIndex: 2,
            }}
          >
            Expense auditing, simplified into an autonomous workflow.
          </h1>

          {/* Main Highlighted Scanning Line (Single line with green light, no two lines) */}
          <div className="hero-laser-assembly" aria-hidden="true">
            <div className="hero-laser-line" />
          </div>
        </div>

        <p className="anim-entry anim-delay-2" style={{
          fontSize: isMobile ? 16 : 18.5, lineHeight: 1.6, margin: "0 auto 36px",
          color: "#574136", maxWidth: "56ch", fontWeight: 400,
        }}>
          Transform chaotic reimbursement cycles with instant AI receipt extraction, deterministic corporate policy compliance, and automated settlement.
        </p>

        {/* Primary Call to Action Buttons */}
        <div className="anim-entry anim-delay-3" style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap", marginBottom: 44 }}>
          <button
            onClick={() => { setView("company_onboarding"); setError(""); setNotice("") }}
            className="btn-cta"
            style={{
              background: "#1F0E06",
              color: "#C6E385",
              border: "none",
              padding: "13px 26px",
              borderRadius: 9,
              fontSize: 14.5,
              fontWeight: 750,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 8,
              boxShadow: "0 4px 16px rgba(31, 14, 6, 0.2)",
              fontFamily: "inherit",
            }}
          >
            Start for Your Company <ArrowRight className="arrow-icon" size={16} strokeWidth={2.4} />
          </button>

          <button
            onClick={() => openAuth("signin")}
            style={{
              background: "#FFFFFF",
              color: "#1F0E06",
              border: "1px solid #ded8d2",
              padding: "13px 24px",
              borderRadius: 9,
              fontSize: 14.5,
              fontWeight: 650,
              cursor: "pointer",
              boxShadow: "0 2px 8px rgba(31, 14, 6, 0.04)",
              fontFamily: "inherit",
            }}
          >
            Employee Sign In
          </button>

          <button
            onClick={() => scrollToSection("flow-comparison")}
            style={{
              background: "transparent",
              color: "#574136",
              border: "none",
              padding: "13px 18px",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
              textDecoration: "underline",
              textUnderlineOffset: 3,
              fontFamily: "inherit",
            }}
          >
            See How It Works
          </button>
        </div>

        {/* Quiet Trust Bar with animated indicator */}
        <div className="anim-entry anim-delay-4" style={{
          display: "flex", justifyContent: "center", alignItems: "center",
          gap: isMobile ? 16 : 32, flexWrap: "wrap",
          fontSize: 12.5, color: "#78655b", borderTop: "1px solid #f0ece7",
          paddingTop: 28, maxWidth: 840, margin: "0 auto",
        }}>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="pulse-indicator" style={{ width: 6, height: 6, borderRadius: "50%", background: "#496b12" }} />
            Instant Company Onboarding
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Check size={14} color="#496b12" strokeWidth={2.4} /> Multi-Tenant Data Isolation
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Check size={14} color="#496b12" strokeWidth={2.4} /> Bank-Grade Encryption
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Check size={14} color="#496b12" strokeWidth={2.4} /> Automated Policy Compliance
          </span>
        </div>
      </section>

      {/* ── THE HIGHLIGHT CENTERPIECE: BEFORE VS AFTER FLOW ── */}
      <section id="flow-comparison" style={{
        background: "#faf8f5",
        borderTop: "1px solid #eeeae5",
        borderBottom: "1px solid #eeeae5",
        padding: isMobile ? "60px 20px" : "90px 32px",
      }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          {/* Main Highlight Sentence */}
          <div style={{ textAlign: "center", maxWidth: 740, margin: "0 auto 52px" }}>
            <span style={{
              fontSize: 11.5, fontWeight: 750, color: "#496b12",
              letterSpacing: "0.08em", textTransform: "uppercase",
              background: "rgba(198, 227, 133, 0.25)", padding: "4px 10px", borderRadius: 6,
            }}>
              Workflow Transformation
            </span>
            <h2 style={{
              fontSize: isMobile ? 28 : 42, fontWeight: 850,
              letterSpacing: "-0.025em", color: "#1F0E06",
              margin: "16px 0 14px", lineHeight: 1.15
            }}>
              From 3 weeks of manual friction to 3 seconds of verified clarity.
            </h2>
            <p style={{ fontSize: 15.5, color: "#574136", lineHeight: 1.6, margin: 0 }}>
              Here is what a traditional expense pipeline looks like compared to how Audixa simplifies the entire lifecycle.
            </p>
          </div>

          {/* Side-by-Side Creative Comparison Cards */}
          <div style={{
            display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
            gap: 28, alignItems: "stretch"
          }}>
            {/* 1. Traditional Flow (The Problem) */}
            <div className="hover-card" style={{
              background: "#ffffff",
              border: "1px solid #e9dcd8",
              borderRadius: 16, padding: isMobile ? 24 : 32,
              boxShadow: "0 4px 16px rgba(31, 14, 6, 0.03)",
              display: "flex", flexDirection: "column",
            }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24, paddingBottom: 16, borderBottom: "1px solid #f2e9e6" }}>
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: "#b91c1c", letterSpacing: "0.04em", textTransform: "uppercase" }}>Traditional Flow</div>
                  <div style={{ fontSize: 17, fontWeight: 800, color: "#1F0E06", marginTop: 2 }}>Manual & Fragmented</div>
                </div>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: "#fef2f2", display: "grid", placeItems: "center" }}>
                  <AlertCircle size={18} color="#dc2626" />
                </div>
              </div>

              {/* Steps with hover animation */}
              <div style={{ display: "grid", gap: 14, flex: 1 }}>
                <div className="hover-step-traditional" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#fef2f2", color: "#dc2626", fontSize: 12, fontWeight: 800, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>1</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Receipts Pile Up on Desk</div>
                    <div style={{ fontSize: 13, color: "#78655b", lineHeight: 1.5, marginTop: 3 }}>Employees manually type dates, merchant names, line items, and VAT into spreadsheets.</div>
                  </div>
                </div>

                <div className="hover-step-traditional" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#fef2f2", color: "#dc2626", fontSize: 12, fontWeight: 800, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>2</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Weeks in Approval Queues</div>
                    <div style={{ fontSize: 13, color: "#78655b", lineHeight: 1.5, marginTop: 3 }}>Claims sit unreviewed in manager inboxes. No visibility into status or reimbursement timelines.</div>
                  </div>
                </div>

                <div className="hover-step-traditional" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#fef2f2", color: "#dc2626", fontSize: 12, fontWeight: 800, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>3</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Arbitrary Rejections</div>
                    <div style={{ fontSize: 13, color: "#78655b", lineHeight: 1.5, marginTop: 3 }}>Month-end audits flag violations with no cited clause, prompting back-and-forth arguments.</div>
                  </div>
                </div>

                <div className="hover-step-traditional" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#fef2f2", color: "#dc2626", fontSize: 12, fontWeight: 800, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>4</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Manual FX Calculations</div>
                    <div style={{ fontSize: 13, color: "#78655b", lineHeight: 1.5, marginTop: 3 }}>Foreign travel receipts require manual exchange lookup, causing reconciliation leaks.</div>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 26, paddingTop: 16, borderTop: "1px solid #f2e9e6", fontSize: 12, color: "#a88d83", fontStyle: "italic" }}>
                Average cycle: 14–21 business days • High employee friction
              </div>
            </div>

            {/* 2. Audixa Flow (The Solution) */}
            <div className="hover-card" style={{
              background: "#ffffff",
              border: "2px solid #C6E385",
              borderRadius: 16, padding: isMobile ? 24 : 32,
              boxShadow: "0 10px 30px rgba(31, 14, 6, 0.06), 0 0 20px rgba(198, 227, 133, 0.18)",
              display: "flex", flexDirection: "column",
              position: "relative", overflow: "hidden",
            }}>
              {/* Highlight ribbon */}
              <div style={{
                position: "absolute", top: -1, right: 24,
                background: "#1F0E06", color: "#C6E385",
                fontSize: 10.5, fontWeight: 800, letterSpacing: "0.06em",
                padding: "4px 12px", borderRadius: "0 0 8px 8px", textTransform: "uppercase"
              }}>
                The Audixa Way
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24, paddingBottom: 16, borderBottom: "1px solid #eef2e1" }}>
                <div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: "#496b12", letterSpacing: "0.04em", textTransform: "uppercase" }}>Autonomous Flow</div>
                  <div style={{ fontSize: 17, fontWeight: 800, color: "#1F0E06", marginTop: 2 }}>Instant & Transparent</div>
                </div>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: "rgba(198, 227, 133, 0.28)", display: "grid", placeItems: "center" }}>
                  <Zap size={18} color="#496b12" />
                </div>
              </div>

              {/* Steps with hover animation */}
              <div style={{ display: "grid", gap: 14, flex: 1 }}>
                <div className="hover-step" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#C6E385", color: "#1F0E06", fontSize: 12, fontWeight: 850, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>1</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>1-Second Vision Extraction</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.5, marginTop: 3 }}>Snap on mobile or drop a PDF. Line items, total amount, taxes, and merchant are parsed in 1 second.</div>
                  </div>
                </div>

                <div className="hover-step" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#C6E385", color: "#1F0E06", fontSize: 12, fontWeight: 850, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>2</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Real-Time Policy RAG Check</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.5, marginTop: 3 }}>Vector similarity matches the expense against your corporate rulebook with deterministic citations.</div>
                  </div>
                </div>

                <div className="hover-step" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#C6E385", color: "#1F0E06", fontSize: 12, fontWeight: 850, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>3</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>1-Click Smart Approval Matrix</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.5, marginTop: 3 }}>Pre-vetted green claims auto-queue for manager and finance sign-off with 0 ambiguity.</div>
                  </div>
                </div>

                <div className="hover-step" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#C6E385", color: "#1F0E06", fontSize: 12, fontWeight: 850, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>4</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Automated FX Settlement</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.5, marginTop: 3 }}>Multi-currency conversions harmonize into your base currency with complete audit history.</div>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 26, paddingTop: 16, borderTop: "1px solid #eef2e1", fontSize: 12, color: "#496b12", fontWeight: 650 }}>
                ✓ Sub-minute turnaround • Zero policy ambiguity
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── LIVE INTERACTIVE AUDIT DEMONSTRATION WITH ANIMATED STEPPER ── */}
      <section id="interactive-preview" style={{
        maxWidth: 1040, margin: "0 auto",
        padding: isMobile ? "60px 20px" : "90px 32px",
      }}>
        <div style={{ textAlign: "center", maxWidth: 640, margin: "0 auto 36px" }}>
          <span style={{ fontSize: 11.5, fontWeight: 750, color: "#496b12", letterSpacing: "0.08em", textTransform: "uppercase" }}>Deterministic Verification</span>
          <h2 style={{ fontSize: isMobile ? 26 : 36, fontWeight: 800, margin: "12px 0 14px", color: "#1F0E06" }}>
            Every audit outcome is verified with citations.
          </h2>
          <p style={{ fontSize: 15, color: "#574136", lineHeight: 1.6, margin: 0 }}>
            Click the steps below to watch how an autonomous audit event executes in sub-seconds.
          </p>
        </div>

        {/* Interactive Step Selector Tabs with Auto-Progress indicator */}
        <div style={{
          display: "flex", justifyContent: "center", gap: 8, marginBottom: 20, flexWrap: "wrap",
        }}>
          {[
            { id: 1, label: "1. Capture & Vision OCR", icon: ScanLine },
            { id: 2, label: "2. Vector Policy Check", icon: Compass },
            { id: 3, label: "3. Instant Verified Verdict", icon: BadgeCheck }
          ].map(tab => {
            const active = demoStep === tab.id
            const TabIcon = tab.icon
            return (
              <button
                key={tab.id}
                className="demo-tab"
                onClick={() => { setDemoStep(tab.id); setUserInteractedDemo(true) }}
                style={{
                  position: "relative", overflow: "hidden",
                  display: "flex", alignItems: "center", gap: 7,
                  padding: "9px 18px", borderRadius: 8, fontSize: 13, fontWeight: active ? 750 : 550,
                  cursor: "pointer", fontFamily: "inherit",
                  background: active ? "#1F0E06" : "rgba(31, 14, 6, 0.04)",
                  color: active ? "#C6E385" : "#574136",
                  border: active ? "1px solid #1F0E06" : "1px solid #e8e2dc",
                  boxShadow: active ? "0 4px 12px rgba(31, 14, 6, 0.15)" : "none",
                }}
              >
                <TabIcon size={15} color={active ? "#C6E385" : "#78655b"} />
                <span>{tab.label}</span>
                {active && !userInteractedDemo && (
                  <div style={{
                    position: "absolute", bottom: 0, left: 0, right: 0, height: 2.5,
                    background: "rgba(255, 255, 255, 0.2)", overflow: "hidden"
                  }}>
                    <div className="demo-progress-fill" style={{ height: "100%", background: "#C6E385" }} />
                  </div>
                )}
              </button>
            )
          })}
        </div>

        {/* Live Product Demo Card with Transitions */}
        <div className="hover-card" style={{
          background: "#faf8f5",
          border: "1px solid #e5dfd7",
          borderRadius: 16, padding: isMobile ? 20 : 28,
          boxShadow: "0 6px 24px rgba(31, 14, 6, 0.04)",
          maxWidth: 680, margin: "0 auto", position: "relative",
        }}>
          {/* Card Top */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, paddingBottom: 14, borderBottom: "1px solid #eae3db" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="pulse-indicator" style={{ width: 8, height: 8, borderRadius: "50%", background: "#496b12" }} />
              <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1F0E06" }}>
                {demoStep === 1 && "STAGE 1 • RECEIPT EXTRACTION"}
                {demoStep === 2 && "STAGE 2 • POLICY RAG RETRIEVAL"}
                {demoStep === 3 && "STAGE 3 • VERIFIED AUDIT DECISION"}
              </span>
            </div>
            <span style={{
              fontSize: 11, background: "rgba(198, 227, 133, 0.35)", color: "#496b12",
              padding: "3px 8px", borderRadius: 4, fontWeight: 700, transition: "all 0.2s ease"
            }}>
              {demoStep === 1 && "Confidence: 99.4%"}
              {demoStep === 2 && "Vector Similarity: 0.92"}
              {demoStep === 3 && "Auto-Queued for Payout"}
            </span>
          </div>

          {/* Scanned Receipt Summary with OCR Laser Scanning Line */}
          <div style={{
            position: "relative", overflow: "hidden",
            background: "#ffffff", padding: 14, borderRadius: 8, border: "1px solid #e8e2dc",
            marginBottom: 14,
            borderColor: demoStep === 1 ? "#C6E385" : "#e8e2dc",
            boxShadow: demoStep === 1 ? "0 0 0 2px rgba(198,227,133,0.3)" : "none",
            transition: "all 0.25s ease",
          }}>
            {demoStep === 1 && <div className="scan-laser-line" />}

            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Bistrot Saint-Germain (Paris)</span>
              <span style={{ fontSize: 14, fontWeight: 800, color: "#1F0E06" }}>€68.50 EUR</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#78655b" }}>
              <span>Category: Client Dinner • Ground Transit</span>
              <span>Base Amount: <strong>₹5,940.00 INR</strong></span>
            </div>
          </div>

          {/* Cited Policy Clause with Radar Glow */}
          <div
            className={demoStep === 2 ? "radar-active" : ""}
            style={{
              background: "#ffffff", borderLeft: "3px solid #C6E385", padding: "12px 14px",
              borderRadius: "0 8px 8px 0", border: "1px solid #e8e2dc", borderLeftWidth: 3,
              marginBottom: 16,
              borderColor: demoStep === 2 ? "#496b12" : "#e8e2dc",
              transition: "all 0.25s ease",
            }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "#496b12", marginBottom: 3, display: "flex", alignItems: "center", gap: 6 }}>
              <BadgeCheck size={14} /> Corporate Policy § 4.2 — Meals & Entertainment
            </div>
            <div style={{ fontSize: 12.5, color: "#574136", lineHeight: 1.5 }}>
              "Single-meal client entertainment is permitted up to ₹6,500.00 INR per person. Alcohol must be itemized. Total claim is within compliant bounds."
            </div>
          </div>

          {/* Card Result Footer */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                key={`verdict-${demoStep}`}
                className={demoStep === 3 ? "pop-badge" : ""}
                style={{
                  width: 22, height: 22, borderRadius: "50%",
                  background: demoStep === 3 ? "#C6E385" : "rgba(198,227,133,0.35)",
                  color: "#1F0E06", display: "grid", placeItems: "center",
                  transition: "all 0.25s ease"
                }}>
                <Check size={13} strokeWidth={3} />
              </span>
              <span style={{ fontSize: 13, fontWeight: 750, color: "#1F0E06" }}>
                {demoStep === 3 ? "Verdict: APPROVED & COMPLIANT" : "Evaluating Governance Rules..."}
              </span>
            </div>
            <button
              onClick={() => openAuth("signin")}
              className="btn-cta"
              style={{
                padding: "7px 15px", fontSize: 12, fontWeight: 700,
                background: "#C6E385", color: "#1F0E06", border: "none",
                borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
              }}
            >
              Sign In to Try
            </button>
          </div>
        </div>
      </section>

      {/* ── ARCHITECTURE HIGHLIGHTS (Clean 3-Column Grid) ── */}
      <section id="architecture" style={{
        background: "#faf8f5",
        borderTop: "1px solid #eeeae5",
        borderBottom: "1px solid #eeeae5",
        padding: isMobile ? "60px 20px" : "80px 32px",
      }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          <div style={{ textAlign: "center", maxWidth: 640, margin: "0 auto 48px" }}>
            <span style={{ fontSize: 11.5, fontWeight: 750, color: "#496b12", letterSpacing: "0.08em", textTransform: "uppercase" }}>Enterprise Foundation</span>
            <h2 style={{ fontSize: isMobile ? 26 : 36, fontWeight: 800, margin: "12px 0 14px", color: "#1F0E06" }}>
              Built for security, multi-tenancy, and scale.
            </h2>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: 24 }}>
            <div className="hover-card" style={{
              background: "#ffffff", border: "1px solid #e5dfd7", borderRadius: 14,
              padding: isMobile ? 22 : 28, boxShadow: "0 2px 8px rgba(31, 14, 6, 0.03)"
            }}>
              <div className="arch-icon" style={{
                width: 40, height: 40, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
                display: "grid", placeItems: "center", marginBottom: 16
              }}>
                <Building2 size={20} color="#1F0E06" />
              </div>
              <h3 style={{ fontSize: 17, fontWeight: 800, color: "#1F0E06", margin: "0 0 8px" }}>Multi-Company SaaS</h3>
              <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.6, margin: 0 }}>
                Independent tenant boundaries partition users, claims, and policies by organization ID with zero cross-tenant contamination.
              </p>
            </div>

            <div className="hover-card" style={{
              background: "#ffffff", border: "1px solid #e5dfd7", borderRadius: 14,
              padding: isMobile ? 22 : 28, boxShadow: "0 2px 8px rgba(31, 14, 6, 0.03)"
            }}>
              <div className="arch-icon" style={{
                width: 40, height: 40, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
                display: "grid", placeItems: "center", marginBottom: 16
              }}>
                <Lock size={20} color="#1F0E06" />
              </div>
              <h3 style={{ fontSize: 17, fontWeight: 800, color: "#1F0E06", margin: "0 0 8px" }}>Bank-Grade Data Privacy</h3>
              <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.6, margin: 0 }}>
                End-to-end encryption and isolated organizational boundaries safeguard your corporate receipts, financial ledgers, and audit trails.
              </p>
            </div>

            <div className="hover-card" style={{
              background: "#ffffff", border: "1px solid #e5dfd7", borderRadius: 14,
              padding: isMobile ? 22 : 28, boxShadow: "0 2px 8px rgba(31, 14, 6, 0.03)"
            }}>
              <div className="arch-icon" style={{
                width: 40, height: 40, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
                display: "grid", placeItems: "center", marginBottom: 16
              }}>
                <ShieldCheck size={20} color="#1F0E06" />
              </div>
              <h3 style={{ fontSize: 17, fontWeight: 800, color: "#1F0E06", margin: "0 0 8px" }}>Strict Separation of Roles</h3>
              <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.6, margin: 0 }}>
                Granular gates separate employees, department managers, finance oversight, and IT admins to safeguard the treasury.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── BOTTOM CALL TO ACTION ── */}
      <section style={{
        maxWidth: 960, margin: "0 auto",
        padding: isMobile ? "60px 20px 80px" : "90px 32px 110px",
        textAlign: "center",
      }}>
        <div className="hover-card" style={{
          background: "#1F0E06",
          borderRadius: 20, padding: isMobile ? "40px 20px" : "56px 48px",
          color: "#ffffff", boxShadow: "0 16px 40px rgba(31, 14, 6, 0.12)",
        }}>
          <h2 style={{ fontSize: isMobile ? 28 : 40, fontWeight: 850, margin: "0 0 14px", letterSpacing: "-0.02em" }}>
            Ready to streamline your company expenses?
          </h2>
          <p style={{ fontSize: 15.5, color: "#ded6ce", maxWidth: "50ch", margin: "0 auto 32px", lineHeight: 1.6 }}>
            Deploy your organization in minutes. Enjoy instant receipt OCR, verifiable policy compliance, and automated reimbursement.
          </p>
          <div style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap" }}>
            <button
              onClick={() => { setView("company_onboarding"); setError(""); setNotice("") }}
              className="btn-cta"
              style={{
                background: "#C6E385", color: "#1F0E06", border: "none",
                padding: "13px 26px", borderRadius: 9, fontSize: 14, fontWeight: 750,
                cursor: "pointer", display: "flex", alignItems: "center", gap: 8,
                boxShadow: "0 4px 14px rgba(198, 227, 133, 0.35)", fontFamily: "inherit",
              }}
            >
              Start for Your Company <ArrowRight className="arrow-icon" size={15} strokeWidth={2.4} />
            </button>
            <button
              onClick={() => openAuth("signin")}
              style={{
                background: "transparent", color: "#ffffff", border: "1px solid rgba(255,255,255,0.25)",
                padding: "13px 24px", borderRadius: 9, fontSize: 14, fontWeight: 650,
                cursor: "pointer", fontFamily: "inherit",
              }}
            >
              Employee Sign In
            </button>
          </div>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer style={{
        borderTop: "1px solid #eeeae5",
        background: "#ffffff",
        padding: isMobile ? "32px 20px" : "40px 48px",
        fontSize: 13, color: "#78655b",
      }}>
        <div style={{
          maxWidth: 1100, margin: "0 auto",
          display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: 16,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <img src="/audixa-mark.svg?v=20260919-v4" alt="" width={22} height={22} style={{ borderRadius: 5 }} />
            <span style={{ fontFamily: "var(--font-logo, 'Maggle', serif)", fontSize: 20, color: "#1F0E06" }}>
              audixa
            </span>
          </div>
          <div>
            AI-Audited, Human-Supervised Expense Reimbursement Infrastructure
          </div>
          <div style={{ display: "flex", gap: 16 }}>
            <button
              onClick={() => openAuth("signin")}
              style={{ background: "none", border: "none", color: "#496b12", cursor: "pointer", fontSize: 13, fontWeight: 600, padding: 0 }}
            >
              Sign In
            </button>
            <button
              onClick={() => { setView("company_onboarding"); setError(""); setNotice("") }}
              style={{ background: "none", border: "none", color: "#1F0E06", cursor: "pointer", fontSize: 13, fontWeight: 700, padding: 0 }}
            >
              Register Company
            </button>
          </div>
        </div>
      </footer>

      {/* ── AUTHENTICATION MODAL (Revealed on Click) ── */}
      <div
        onClick={(e) => { if (e.target === e.currentTarget) { setShowAuthModal(false); setError(""); setNotice("") } }}
        style={{
          position: "fixed", inset: 0, zIndex: 100,
          display: "grid", placeItems: "center",
          padding: isMobile ? S.md : S.xl,
          background: showAuthModal ? "rgba(31, 14, 6, 0.55)" : "transparent",
          backdropFilter: showAuthModal ? "blur(8px)" : "none",
          WebkitBackdropFilter: showAuthModal ? "blur(8px)" : "none",
          opacity: showAuthModal ? 1 : 0,
          pointerEvents: showAuthModal ? "auto" : "none",
          transition: "opacity .28s ease, backdrop-filter .28s ease",
        }}
      >
        <div
          role="dialog"
          aria-modal={showAuthModal}
          style={{
            width: "100%", maxWidth: 440,
            background: "#ffffff",
            border: "1px solid #ded8d2",
            borderRadius: 14, padding: isMobile ? "24px 20px" : "32px 32px",
            boxShadow: "0 25px 50px -12px rgba(31, 14, 6, 0.25)",
            transform: showAuthModal ? "translateY(0) scale(1)" : "translateY(18px) scale(0.96)",
            opacity: showAuthModal ? 1 : 0,
            transition: "transform .32s cubic-bezier(.16, 1, 0.3, 1), opacity .25s ease",
          }}
        >
          {/* Header in Modal */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <img src="/audixa-mark.svg?v=20260919-v4" alt="" width={22} height={22} style={{ borderRadius: 6 }} />
              <span style={{ fontFamily: "var(--font-logo, 'Maggle', serif)", fontSize: 20, color: "#1F0E06" }}>audixa</span>
            </div>
            <button
              onClick={() => { setShowAuthModal(false); setError(""); setNotice("") }}
              style={{ background: "none", border: "none", color: "#78655b", cursor: "pointer", padding: 4 }}
              aria-label="Close modal"
            >
              <X size={18} />
            </button>
          </div>

          <h2 style={{ fontSize: 20, fontWeight: 800, color: "#1F0E06", margin: "0 0 4px" }}>
            {authTab === "signin" && "Workspace Sign In"}
            {authTab === "first_time" && "First-Time Role Setup"}
            {authTab === "signup" && "Join Your Company"}
            {authTab === "forgot" && "Account Recovery"}
          </h2>
          <p style={{ fontSize: 13, color: "#78655B", margin: "0 0 16px", lineHeight: 1.4 }}>
            {authTab === "signin" && "Sign in to file expenses, review approvals, or manage your company desk."}
            {authTab === "first_time" && "Set your permanent password to access your role-specific dashboard."}
            {authTab === "signup" && "Join your corporate workspace with instant automated roster approval."}
            {authTab === "forgot" && "Reset your password by verifying your private security answer."}
          </p>

          {/* Mode Switcher Tabs inside Modal */}
          {authTab !== "forgot" && (
            <div style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              background: "#F5F5F4",
              borderRadius: 8,
              padding: 3,
              marginBottom: 16,
            }}>
              <button
                type="button"
                onClick={() => { setAuthTab("signin"); setError(""); setNotice("") }}
                style={{
                  background: authTab === "signin" ? "#FFFFFF" : "transparent",
                  color: authTab === "signin" ? "#1F0E06" : "#78655B",
                  border: "none", borderRadius: 6, padding: "6px 2px",
                  fontSize: 12, fontWeight: authTab === "signin" ? 700 : 500,
                  cursor: "pointer",
                  boxShadow: authTab === "signin" ? "0 1px 3px rgba(0,0,0,0.05)" : "none",
                }}
              >
                Sign In
              </button>

              <button
                type="button"
                onClick={() => { setAuthTab("first_time"); setError(""); setNotice("") }}
                style={{
                  background: authTab === "first_time" ? "#FFFFFF" : "transparent",
                  color: authTab === "first_time" ? "#1F0E06" : "#78655B",
                  border: "none", borderRadius: 6, padding: "6px 2px",
                  fontSize: 12, fontWeight: authTab === "first_time" ? 700 : 500,
                  cursor: "pointer",
                  boxShadow: authTab === "first_time" ? "0 1px 3px rgba(0,0,0,0.05)" : "none",
                }}
              >
                First-Time
              </button>

              <button
                type="button"
                onClick={() => { setAuthTab("signup"); setError(""); setNotice("") }}
                style={{
                  background: authTab === "signup" ? "#FFFFFF" : "transparent",
                  color: authTab === "signup" ? "#1F0E06" : "#78655B",
                  border: "none", borderRadius: 6, padding: "6px 2px",
                  fontSize: 12, fontWeight: authTab === "signup" ? 700 : 500,
                  cursor: "pointer",
                  boxShadow: authTab === "signup" ? "0 1px 3px rgba(0,0,0,0.05)" : "none",
                }}
              >
                Join Company
              </button>
            </div>
          )}

          {/* Flash Notices / Errors */}
          {notice && <Flash tone="good">{notice}</Flash>}
          {error && <Flash tone="bad">{error}</Flash>}

          {/* TAB 1: RETURNING EMPLOYEE SIGN IN */}
          {authTab === "signin" && (
            <div onKeyDown={(e) => { if (e.key === "Enter" && !loading) handleSignIn() }}>
              <Input
                ref={emailRef}
                label="Work email"
                type="email"
                value={email}
                autoComplete="email"
                style={field}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@company.com"
              />

              <Input
                label="Password"
                type="password"
                value={password}
                autoComplete="current-password"
                style={field}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
              />

              <button
                onClick={handleSignIn}
                disabled={loading || !email || !password}
                className="btn-cta"
                style={{
                  width: "100%", padding: "12px 16px", fontSize: 14, fontWeight: 700,
                  borderRadius: 8, border: "none", marginTop: 6,
                  cursor: (loading || !email || !password) ? "not-allowed" : "pointer",
                  color: "#1F0E06",
                  background: (loading || !email || !password) ? "#E5E5E4" : "#C6E385",
                  boxShadow: (loading || !email || !password) ? "none" : "0 2px 8px rgba(31, 14, 6, 0.12)",
                }}
              >
                {loading ? "Signing in…" : "Sign In to Workspace"}
              </button>

              <p style={{ textAlign: "center", margin: "14px 0 0" }}>
                <button
                  onClick={() => { setAuthTab("forgot"); setError(""); setNotice("") }}
                  style={{
                    background: "none", border: "none", padding: 0,
                    cursor: "pointer", color: "#78655B", fontSize: 12,
                    textDecoration: "underline", textUnderlineOffset: 2,
                  }}
                >
                  Forgot password?
                </button>
              </p>
            </div>
          )}

          {/* TAB 2: FIRST-TIME SETUP (Permanent Password Setup) */}
          {authTab === "first_time" && (
            <div onKeyDown={(e) => { if (e.key === "Enter" && !loading) handleFirstTimeSetup() }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#574136", marginBottom: 4 }}>
                  Company Code *
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    value={companyId}
                    onChange={e => handleCompanyIdChange(e.target.value)}
                    placeholder="e.g. acme or taxor"
                    style={{ ...field, textTransform: "lowercase", paddingRight: 32 }}
                  />
                  {checkingCompany && (
                    <span style={{ position: "absolute", right: 10, top: 11, fontSize: 11, color: "#78655b" }}>…</span>
                  )}
                  {verifiedCompany && (
                    <span style={{ position: "absolute", right: 10, top: 10, fontSize: 13, color: "#15803D" }}>✓</span>
                  )}
                </div>
                {verifiedCompany && (
                  <div style={{ fontSize: 11.5, color: "#15803D", marginTop: -6, marginBottom: 8 }}>
                    ✓ {verifiedCompany.company_name} verified
                  </div>
                )}
              </div>

              <Input
                label="Work Email *"
                type="email"
                value={email}
                autoComplete="email"
                style={field}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@yourcompany.com"
              />

              <Input
                label="Temporary Password / Activation Key (if provided)"
                type="password"
                value={tempPassword}
                style={field}
                onChange={e => setTempPassword(e.target.value)}
                placeholder="Enter temp password if provided, or leave empty"
              />

              <Input
                label="Create Permanent Password *"
                type="password"
                value={newPassword}
                autoComplete="new-password"
                style={field}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
              />

              <Input
                label="Confirm Permanent Password *"
                type="password"
                value={confirmPassword}
                autoComplete="new-password"
                style={field}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Re-type password"
              />

              <div style={{ marginBottom: 10 }}>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#574136", marginBottom: 4 }}>
                  Account Recovery Question *
                </label>
                <select
                  value={question}
                  onChange={e => setQuestion(e.target.value)}
                  style={{ ...field, background: "#FFFFFF", marginBottom: 0 }}
                >
                  {questions.map(q => (
                    <option key={q} value={q}>{q}</option>
                  ))}
                </select>
              </div>

              <Input
                label="Security Answer *"
                value={answer}
                style={field}
                onChange={e => setAnswer(e.target.value)}
                placeholder="Private answer for password recovery"
              />

              <button
                onClick={handleFirstTimeSetup}
                disabled={loading || !companyId || !email || !newPassword || !confirmPassword || !answer}
                className="btn-cta"
                style={{
                  width: "100%", padding: "12px 16px", fontSize: 14, fontWeight: 700,
                  borderRadius: 8, border: "none", marginTop: 8,
                  cursor: (loading || !companyId || !email || !newPassword || !confirmPassword || !answer) ? "not-allowed" : "pointer",
                  color: "#1F0E06",
                  background: (loading || !companyId || !email || !newPassword || !confirmPassword || !answer) ? "#E5E5E4" : "#C6E385",
                  boxShadow: (loading || !companyId || !email || !newPassword || !confirmPassword || !answer) ? "none" : "0 2px 8px rgba(31, 14, 6, 0.12)",
                }}
              >
                {loading ? "Activating Account…" : "Set Password & Enter Dashboard"}
              </button>
            </div>
          )}

          {/* TAB 3: EMPLOYEE SELF SIGN-UP (Instant Roster Auto-Approval) */}
          {authTab === "signup" && (
            <div onKeyDown={(e) => { if (e.key === "Enter" && !loading) handleEmployeeSignUp() }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#574136", marginBottom: 4 }}>
                  Company Code *
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    value={companyId}
                    onChange={e => handleCompanyIdChange(e.target.value)}
                    placeholder="e.g. acme or taxor"
                    style={{ ...field, textTransform: "lowercase", paddingRight: 32 }}
                  />
                  {checkingCompany && (
                    <span style={{ position: "absolute", right: 10, top: 11, fontSize: 11, color: "#78655b" }}>…</span>
                  )}
                  {verifiedCompany && (
                    <span style={{ position: "absolute", right: 10, top: 10, fontSize: 13, color: "#15803D" }}>✓</span>
                  )}
                </div>
                {verifiedCompany && (
                  <div style={{ fontSize: 11.5, color: "#15803D", marginTop: -6, marginBottom: 8 }}>
                    ✓ {verifiedCompany.company_name} verified
                  </div>
                )}
              </div>

              <Input
                label="Full Name *"
                value={name}
                autoComplete="name"
                style={field}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Priya Sharma"
              />

              <Input
                label="Work Email *"
                type="email"
                value={email}
                autoComplete="email"
                style={field}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@yourcompany.com"
              />

              <Input
                label="Password *"
                type="password"
                value={password}
                autoComplete="new-password"
                style={field}
                onChange={e => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />

              <div style={{ marginBottom: 10 }}>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#574136", marginBottom: 4 }}>
                  Recovery Security Question *
                </label>
                <select
                  value={question}
                  onChange={e => setQuestion(e.target.value)}
                  style={{ ...field, background: "#FFFFFF", marginBottom: 0 }}
                >
                  {questions.map(q => (
                    <option key={q} value={q}>{q}</option>
                  ))}
                </select>
              </div>

              <Input
                label="Security Answer *"
                value={answer}
                style={field}
                onChange={e => setAnswer(e.target.value)}
                placeholder="Your private answer"
              />

              <button
                onClick={handleEmployeeSignUp}
                disabled={loading || !companyId || !email || !password || !name || !answer}
                className="btn-cta"
                style={{
                  width: "100%", padding: "12px 16px", fontSize: 14, fontWeight: 700,
                  borderRadius: 8, border: "none", marginTop: 8,
                  cursor: (loading || !companyId || !email || !password || !name || !answer) ? "not-allowed" : "pointer",
                  color: "#1F0E06",
                  background: (loading || !companyId || !email || !password || !name || !answer) ? "#E5E5E4" : "#C6E385",
                  boxShadow: (loading || !companyId || !email || !password || !name || !answer) ? "none" : "0 2px 8px rgba(31, 14, 6, 0.12)",
                }}
              >
                {loading ? "Approving & Registering…" : "Create Account (Instant Auto-Approval)"}
              </button>
            </div>
          )}

          {/* TAB 4: PASSWORD RECOVERY */}
          {authTab === "forgot" && (
            <div onKeyDown={(e) => {
              if (e.key === "Enter" && !loading) {
                resetStep === 2 ? submitReset() : lookupQuestion()
              }
            }}>
              <Input
                label="Work email"
                type="email"
                value={email}
                style={field}
                autoComplete="email"
                disabled={resetStep === 2}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@company.com"
              />

              {resetStep === 2 && (
                <>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: "#496b12", margin: "10px 0 6px" }}>
                    {resetQuestion}
                  </div>
                  <Input
                    label="Your answer"
                    value={answer}
                    style={field}
                    onChange={e => setAnswer(e.target.value)}
                  />
                  <Input
                    label="New password"
                    type="password"
                    value={newPassword}
                    style={field}
                    autoComplete="new-password"
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                  />
                </>
              )}

              <button
                onClick={resetStep === 2 ? submitReset : lookupQuestion}
                disabled={loading || !email || (resetStep === 2 && (!answer || !newPassword))}
                className="btn-cta"
                style={{
                  width: "100%", padding: "12px 16px", fontSize: 14, fontWeight: 700,
                  borderRadius: 8, border: "none", marginTop: 8,
                  cursor: (loading || !email) ? "not-allowed" : "pointer",
                  color: "#1F0E06",
                  background: (loading || !email) ? "#E5E5E4" : "#C6E385",
                }}
              >
                {loading ? "Working…" : resetStep === 2 ? "Reset Password & Sign In" : "Find Security Question"}
              </button>

              <p style={{ textAlign: "center", margin: "14px 0 0" }}>
                <button
                  onClick={() => { setAuthTab("signin"); setResetStep(0); setError(""); setNotice("") }}
                  style={{
                    background: "none", border: "none", padding: 0,
                    cursor: "pointer", color: "#496b12", fontWeight: 700, fontSize: 12,
                    textDecoration: "underline", textUnderlineOffset: 2,
                  }}
                >
                  Back to sign in
                </button>
              </p>
            </div>
          )}

          {/* Bottom Card Footer: Switch to Company Onboarding */}
          <div style={{
            marginTop: 20,
            paddingTop: 14,
            borderTop: "1px solid #F5F5F4",
            textAlign: "center",
            fontSize: 12.5,
            color: "#78655B",
          }}>
            Starting Audixa for your company?{" "}
            <button
              onClick={() => {
                setShowAuthModal(false)
                setView("company_onboarding")
                setError("")
                setNotice("")
              }}
              style={{
                background: "none", border: "none", padding: 0,
                cursor: "pointer", color: "#2C8449", fontWeight: 700,
                textDecoration: "underline", textUnderlineOffset: 2,
              }}
            >
              Register Company Account →
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Flash({ tone, children }) {
  const good = tone === "good"
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 8,
      padding: "9px 12px", borderRadius: 8, fontSize: 12.5, lineHeight: 1.4,
      marginBottom: 12,
      background: good ? "#F0FDF4" : "#FEF2F2",
      border: `1px solid ${good ? "#BBF7D0" : "#FCA5A5"}`,
      color: good ? "#15803D" : "#B91C1C",
    }}>
      {good ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
      <span>{children}</span>
    </div>
  )
}
