import { useClerk } from "@clerk/react"
import { useState, useEffect, useRef } from "react"
import { 
  ShieldCheck, ScanLine, Compass, BadgeCheck, ArrowRight, ArrowLeft,
  CheckCircle2, TrendingUp, Lock, Check, Sparkles,
  AlertCircle, Clock, Receipt, Zap, Building2, FileText, KeyRound, UserCheck, X,
  Car, Users, Wallet, Layers, BellRing, Briefcase
} from "lucide-react"
import { THEME, S, R, T, SHADOW, BRAND_LOGO } from "../theme/tokens"
import { useIsMobile } from "../lib/useIsMobile"
import { parsePublicPortal, getPublicPortalPath, setAuthIntent } from "../lib/router"

const HEADLINE_STATES = [
  { type: "template", first: "auditing", second: "simplified", line2: "into an autonomous workflow." },
  { type: "template", first: "compliance", second: "automated", line2: "into an autonomous workflow." },
  { type: "full", line1: "Receipt capture, policy checks,", line2: "and payouts on autopilot." },
  { type: "template", first: "approvals", second: "streamlined", line2: "into an autonomous workflow." },
  { type: "template", first: "tracking", second: "accelerated", line2: "into an autonomous workflow." },
  { type: "full", line1: "Every claim verified against", line2: "corporate policy in real time." },
]

function AnimatedHeadlineWord({ word, delayMs = 0 }) {
  const [displayWord, setDisplayWord] = useState(word)
  const [exitingWord, setExitingWord] = useState(null)
  const [animGen, setAnimGen] = useState(0)
  const [widthPx, setWidthPx] = useState(null)
  const slotRef = useRef(null)
  const incomingRef = useRef(null)
  const prevWordRef = useRef(word)

  useEffect(() => {
    if (word === prevWordRef.current) return
    const prevWidth = slotRef.current?.getBoundingClientRect().width
    if (prevWidth) setWidthPx(prevWidth)
    setExitingWord(prevWordRef.current)
    setDisplayWord(word)
    setAnimGen(g => g + 1)
    prevWordRef.current = word
  }, [word])

  useEffect(() => {
    if (!exitingWord) return
    let rafId = 0
    const nextWidth = incomingRef.current?.getBoundingClientRect().width
    if (nextWidth) {
      rafId = requestAnimationFrame(() => setWidthPx(nextWidth))
    }
    const doneTimer = setTimeout(() => {
      setExitingWord(null)
      setWidthPx(null)
    }, 660 + delayMs)

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      clearTimeout(doneTimer)
    }
  }, [exitingWord, animGen, delayMs])

  return (
    <span
      ref={slotRef}
      style={{
        display: "inline-block",
        position: "relative",
        verticalAlign: "baseline",
        width: widthPx != null ? `${widthPx}px` : "auto",
        transition: widthPx != null ? `width 520ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms` : "none",
        fontFamily: "inherit",
        fontWeight: "inherit",
        letterSpacing: "inherit",
        lineHeight: "inherit",
        whiteSpace: "nowrap",
      }}
    >
      {exitingWord && (
        <span
          key={`out-${animGen}`}
          aria-hidden="true"
          className="hero-word-exit"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            whiteSpace: "nowrap",
            pointerEvents: "none",
            animationDelay: `${delayMs}ms`,
            fontFamily: "inherit",
            fontWeight: "inherit",
            letterSpacing: "inherit",
            lineHeight: "inherit",
          }}
        >
          {exitingWord}
        </span>
      )}
      <span
        ref={incomingRef}
        key={`in-${animGen}`}
        className={exitingWord ? "hero-word-enter" : undefined}
        style={{
          display: "inline-block",
          whiteSpace: "nowrap",
          animationDelay: exitingWord ? `${delayMs + 40}ms` : undefined,
          fontFamily: "inherit",
          fontWeight: "inherit",
          letterSpacing: "inherit",
          lineHeight: "inherit",
        }}
      >
        {displayWord}
      </span>
    </span>
  )
}

const INHERIT_LINE_STYLE = {
  display: "block",
  fontFamily: "inherit",
  fontWeight: "inherit",
  letterSpacing: "inherit",
  lineHeight: "inherit",
  textWrap: "balance",
}

function renderHeadlineLine1(state) {
  if (state.type === "full") return state.line1
  return (
    <>
      Expense <AnimatedHeadlineWord word={state.first} delayMs={0} />,{" "}
      <AnimatedHeadlineWord word={state.second} delayMs={90} />
    </>
  )
}

function AnimatedHeadlineLine({ value, renderValue, shouldCrossfade }) {
  const [displayValue, setDisplayValue] = useState(value)
  const [exitingValue, setExitingValue] = useState(null)
  const [slotGen, setSlotGen] = useState(0)
  const prevValueRef = useRef(value)

  useEffect(() => {
    const prev = prevValueRef.current
    if (prev === value) return
    prevValueRef.current = value

    if (shouldCrossfade && !shouldCrossfade(prev, value)) {
      setExitingValue(null)
      setDisplayValue(value)
      return
    }

    setExitingValue(prev)
    setDisplayValue(value)
    setSlotGen(g => g + 1)
  }, [value, shouldCrossfade])

  useEffect(() => {
    if (!exitingValue) return
    const doneTimer = setTimeout(() => setExitingValue(null), 640)
    return () => clearTimeout(doneTimer)
  }, [exitingValue, slotGen])

  return (
    <span style={{ ...INHERIT_LINE_STYLE, position: "relative" }}>
      {exitingValue && (
        <span
          key={`out-${slotGen}`}
          aria-hidden="true"
          className="hero-sentence-exit"
          style={{ ...INHERIT_LINE_STYLE, position: "absolute", inset: 0, pointerEvents: "none" }}
        >
          {renderValue(exitingValue)}
        </span>
      )}
      <span
        key={`in-${slotGen}`}
        className={exitingValue ? "hero-sentence-enter" : undefined}
        style={INHERIT_LINE_STYLE}
      >
        {renderValue(displayValue)}
      </span>
    </span>
  )
}

const shouldCrossfadeLine1 = (prev, next) => !(prev.type === "template" && next.type === "template")
const renderHeadlineLine2 = (text) => text

function AnimatedHeadline({ line1State, line2State }) {
  return (
    <>
      <AnimatedHeadlineLine
        value={line1State}
        renderValue={renderHeadlineLine1}
        shouldCrossfade={shouldCrossfadeLine1}
      />
      <AnimatedHeadlineLine
        value={line2State.line2}
        renderValue={renderHeadlineLine2}
      />
    </>
  )
}

const EMPLOYEE_FEATURES = [
  {
    Icon: ScanLine,
    title: "1-Second Receipt Capture",
    desc: "Snap a photo or upload a PDF. Merchant, date, currency, tax, and line items populate automatically—no manual typing.",
  },
  {
    Icon: Layers,
    title: "Auto-Grouped Expense Claims",
    desc: "Bundle scanned receipts and work trips into clean expense claims and submit with one click.",
  },
  {
    Icon: Car,
    title: "GPS Mileage & Trip Logging",
    desc: "Select start and destination points on the map or log daily work travel with automatic distance reimbursement.",
  },
  {
    Icon: CheckCircle2,
    title: "Instant Pre-Submit Policy Check",
    desc: "Know immediately if an expense meets company rules before submitting—no surprise rejections weeks later.",
  },
  {
    Icon: Wallet,
    title: "Real-Time Payout Tracking",
    desc: "See exactly what your company owes you and track every claim from Pending to Scheduled to Paid.",
  },
  {
    Icon: BellRing,
    title: "Live Status Notifications",
    desc: "Get instant updates when your manager approves a claim, finance schedules a batch, or a receipt needs a note.",
  },
]

const COMPANY_FEATURES = [
  {
    Icon: ShieldCheck,
    title: "Automated Policy Auditing",
    desc: "Upload your corporate travel and expense handbook once. Every line item is checked against your rules with cited clauses.",
  },
  {
    Icon: Compass,
    title: "Multi-Level Approval Matrix",
    desc: "Low-risk compliant claims move quickly while higher-value or out-of-policy expenses route to Managers and Finance.",
  },
  {
    Icon: AlertCircle,
    title: "Duplicate & Anomaly Detection",
    desc: "Catch duplicate invoices, missing tax receipts, or restricted categories automatically before payouts are released.",
  },
  {
    Icon: Receipt,
    title: "GST & Tax Credit Capture",
    desc: "Extract supplier and buyer tax registration details cleanly so finance teams capture eligible tax credits without chasing.",
  },
  {
    Icon: TrendingUp,
    title: "Multi-Currency FX & Batch Payouts",
    desc: "Convert international receipts into your base currency and settle approved claims in organized payout batches.",
  },
  {
    Icon: Users,
    title: "Employee Roster & Role Governance",
    desc: "Import your employee directory via spreadsheet and enforce clean separation across Employees, Managers, Finance, and Admins.",
  },
]

export default function AuthPage() {
  const clerk = useClerk()
  const isMobile = useIsMobile(900)

  // Public SaaS portals: "overview" ("/") | "employees" ("/employees") | "companies" ("/companies")
  const [portal, setPortal] = useState(() =>
    parsePublicPortal(typeof window !== "undefined" ? window.location.pathname : "/")
  )

  // Animations & Stepper
  const [mounted, setMounted] = useState(false)
  const [demoStep, setDemoStep] = useState(1)
  const [userInteractedDemo, setUserInteractedDemo] = useState(false)
  const [line1Index, setLine1Index] = useState(0)
  const [line2Index, setLine2Index] = useState(0)
  const line1IndexRef = useRef(0)
  const scanLine1TimerRef = useRef(null)
  const scanLine2TimerRef = useRef(null)

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    const onPopState = () => {
      setPortal(parsePublicPortal(window.location.pathname))
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  useEffect(() => {
    const titles = {
      overview: "Audixa — Autonomous Expense Auditing",
      employees: "Audixa — Employee Portal",
      companies: "Audixa — Company Portal",
    }
    document.title = titles[portal] || titles.overview
  }, [portal])

  useEffect(() => {
    return () => {
      if (scanLine1TimerRef.current) clearTimeout(scanLine1TimerRef.current)
      if (scanLine2TimerRef.current) clearTimeout(scanLine2TimerRef.current)
    }
  }, [])

  const navigatePortal = (nextPortal) => {
    const targetPath = getPublicPortalPath(nextPortal)
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ portal: nextPortal }, "", targetPath)
    }
    setPortal(nextPortal)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const startEmployeeAuth = (mode = "signin") => {
    setAuthIntent("employee")
    if (mode === "signup") clerk.openSignUp()
    else clerk.openSignIn()
  }

  const startCompanyAuth = (mode = "signup") => {
    setAuthIntent("company")
    if (mode === "signup") clerk.openSignUp()
    else clerk.openSignIn()
  }

  const scheduleNextHeadlineSwap = (e) => {
    if (e?.animationName && e.animationName !== "heroLaserSweep") return
    if (scanLine1TimerRef.current) clearTimeout(scanLine1TimerRef.current)
    if (scanLine2TimerRef.current) clearTimeout(scanLine2TimerRef.current)

    const targetIndex = (line1IndexRef.current + 1) % HEADLINE_STATES.length

    // Line 1 changes right as the downward scanner crosses the first line (~620ms)
    scanLine1TimerRef.current = setTimeout(() => {
      line1IndexRef.current = targetIndex
      setLine1Index(targetIndex)
    }, 620)

    // Line 2 changes only after the scanner moves downward onto the second line (~1280ms)
    scanLine2TimerRef.current = setTimeout(() => {
      setLine2Index(targetIndex)
    }, 1280)
  }

  // Auto-cycle demo tabs every 4.2s unless user clicked
  useEffect(() => {
    if (userInteractedDemo) return
    const timer = setInterval(() => {
      setDemoStep(s => (s % 3) + 1)
    }, 4200)
    return () => clearInterval(timer)
  }, [userInteractedDemo])

  const openAuth = (tab = "signin") => {
    if (tab === "signup") clerk.openSignUp()
    else clerk.openSignIn()
  }

  const scrollToSection = (id) => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: "smooth" })
  }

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
        @keyframes heroWordEnter {
          0% {
            opacity: 0;
            transform: translateY(-0.18em);
            filter: blur(4px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
            filter: blur(0);
          }
        }

        @keyframes heroWordExit {
          0% {
            opacity: 1;
            transform: translateY(0);
            filter: blur(0);
          }
          100% {
            opacity: 0;
            transform: translateY(0.18em);
            filter: blur(4px);
          }
        }

        .hero-word-enter {
          animation: heroWordEnter 520ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        .hero-word-exit {
          animation: heroWordExit 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }

        @keyframes heroSentenceEnter {
          0% {
            opacity: 0;
            transform: translateY(-10px);
            filter: blur(4px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
            filter: blur(0);
          }
        }

        @keyframes heroSentenceExit {
          0% {
            opacity: 1;
            transform: translateY(0);
            filter: blur(0);
          }
          100% {
            opacity: 0;
            transform: translateY(10px);
            filter: blur(4px);
          }
        }

        .hero-sentence-enter {
          animation: heroSentenceEnter 540ms cubic-bezier(0.22, 1, 0.36, 1) 50ms both;
        }

        .hero-sentence-exit {
          animation: heroSentenceExit 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }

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

        @keyframes heroMaskSheen {
          0% {
            -webkit-mask-position: 0% 73%;
            mask-position: 0% 73%;
            opacity: 0;
          }
          2% {
            opacity: 1;
          }
          26% {
            opacity: 1;
          }
          28% {
            -webkit-mask-position: 0% 28%;
            mask-position: 0% 28%;
            opacity: 0;
          }
          28.1%, 100% {
            -webkit-mask-position: 0% 73%;
            mask-position: 0% 73%;
            opacity: 0;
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
          font-family: var(--font-heading, 'Google Sans', 'Google Sans Text', system-ui, -apple-system, sans-serif);
        }

        .hero-creative-heading-sheen {
          position: absolute;
          inset: 0;
          color: #7cc811;
          pointer-events: none;
          user-select: none;
          z-index: 3;
          text-shadow: 0 0 16px rgba(186, 218, 116, 0.4);
          -webkit-mask-image: linear-gradient(
            180deg,
            transparent 0%,
            transparent 38%,
            rgba(0, 0, 0, 0.3) 44%,
            rgba(0, 0, 0, 0.85) 48%,
            #000 50%,
            rgba(0, 0, 0, 0.85) 52%,
            rgba(0, 0, 0, 0.3) 56%,
            transparent 62%,
            transparent 100%
          );
          mask-image: linear-gradient(
            180deg,
            transparent 0%,
            transparent 38%,
            rgba(0, 0, 0, 0.3) 44%,
            rgba(0, 0, 0, 0.85) 48%,
            #000 50%,
            rgba(0, 0, 0, 0.85) 52%,
            rgba(0, 0, 0, 0.3) 56%,
            transparent 62%,
            transparent 100%
          );
          -webkit-mask-size: 100% 400%;
          mask-size: 100% 400%;
          -webkit-mask-repeat: no-repeat;
          mask-repeat: no-repeat;
          animation: heroMaskSheen 8s cubic-bezier(0.42, 0, 0.58, 1) infinite;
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
        gap: 12,
      }}>
        {/* Brand Logo with Maggle Typography */}
        <button
          onClick={() => navigatePortal("overview")}
          style={{
            display: "flex", alignItems: "center", gap: 10,
            background: "transparent", border: "none", padding: 0, cursor: "pointer",
          }}
        >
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
        </button>

        {/* Center Portal Links */}
        {!isMobile && (
          <nav style={{ display: "flex", alignItems: "center", gap: 6, background: "#f7f4f0", padding: 4, borderRadius: 10, border: "1px solid #ebe5de" }}>
            {[
              { id: "overview", label: "Overview" },
              { id: "employees", label: "For Employees" },
              { id: "companies", label: "For Companies" },
            ].map(item => {
              const active = portal === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => navigatePortal(item.id)}
                  style={{
                    background: active ? "#ffffff" : "transparent",
                    color: active ? "#1F0E06" : "#574136",
                    border: "none",
                    padding: "7px 14px",
                    borderRadius: 7,
                    fontSize: 13,
                    fontWeight: active ? 700 : 550,
                    cursor: "pointer",
                    boxShadow: active ? "0 1px 4px rgba(31, 14, 6, 0.08)" : "none",
                    fontFamily: "inherit",
                    transition: "all 0.16s ease",
                  }}
                >
                  {item.label}
                </button>
              )
            })}
          </nav>
        )}

        {/* Context-Aware Navigation Action Buttons */}
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 10 }}>
          {portal === "employees" ? (
            <>
              <button
                onClick={() => startEmployeeAuth("signin")}
                style={{
                  background: "#FFFFFF",
                  border: "1px solid #ded8d2",
                  padding: isMobile ? "7px 12px" : "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: "pointer",
                  color: "#1F0E06",
                  fontFamily: "inherit",
                }}
              >
                Employee Sign In
              </button>
              <button
                onClick={() => startEmployeeAuth("signup")}
                className="btn-cta"
                style={{
                  background: "#1F0E06",
                  color: "#C6E385",
                  border: "none",
                  padding: isMobile ? "7px 14px" : "9px 18px",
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
                <UserCheck size={15} />
                Employee Sign Up
              </button>
            </>
          ) : portal === "companies" ? (
            <>
              <button
                onClick={() => startCompanyAuth("signin")}
                style={{
                  background: "#FFFFFF",
                  border: "1px solid #ded8d2",
                  padding: isMobile ? "7px 12px" : "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: "pointer",
                  color: "#1F0E06",
                  fontFamily: "inherit",
                }}
              >
                Company Sign In
              </button>
              <button
                onClick={() => startCompanyAuth("signup")}
                className="btn-cta"
                style={{
                  background: "#1F0E06",
                  color: "#C6E385",
                  border: "none",
                  padding: isMobile ? "7px 14px" : "9px 18px",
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
                Register Company
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => navigatePortal("employees")}
                style={{
                  background: "#FFFFFF",
                  border: "1px solid #ded8d2",
                  padding: isMobile ? "7px 12px" : "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 650,
                  cursor: "pointer",
                  color: "#1F0E06",
                  fontFamily: "inherit",
                }}
              >
                Employee Portal
              </button>
              <button
                onClick={() => navigatePortal("companies")}
                className="btn-cta"
                style={{
                  background: "#1F0E06",
                  color: "#C6E385",
                  border: "none",
                  padding: isMobile ? "7px 14px" : "9px 18px",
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
                Company Portal
              </button>
            </>
          )}
        </div>
      </header>

      {isMobile && (
        <div style={{
          display: "flex", justifyContent: "center", gap: 6, padding: "10px 16px",
          background: "#faf8f5", borderBottom: "1px solid #eeeae5",
        }}>
          {[
            { id: "overview", label: "Overview" },
            { id: "employees", label: "For Employees" },
            { id: "companies", label: "For Companies" },
          ].map(item => {
            const active = portal === item.id
            return (
              <button
                key={item.id}
                onClick={() => navigatePortal(item.id)}
                style={{
                  background: active ? "#1F0E06" : "#ffffff",
                  color: active ? "#C6E385" : "#574136",
                  border: "1px solid #ded8d2",
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      )}

      {portal === "employees" && (
        <>
          {/* ── DEDICATED EMPLOYEE PORTAL LANDING PAGE ── */}
          <section style={{
            maxWidth: 1100, margin: "0 auto",
            padding: isMobile ? "36px 20px 56px" : "64px 32px 76px",
            position: "relative", zIndex: 1,
          }}>
            <div style={{ display: "flex", justifyContent: "flex-start", alignItems: "center", marginBottom: 32 }}>
              <button
                onClick={() => navigatePortal("overview")}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6,
                  background: "transparent", border: "none", color: "#574136",
                  fontSize: 13, fontWeight: 650, cursor: "pointer", padding: 0, fontFamily: "inherit",
                }}
              >
                <ArrowLeft size={15} /> Back to Audixa Overview
              </button>
            </div>

            <div style={{ textAlign: "center", maxWidth: 780, margin: "0 auto 52px" }}>
              <span style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                fontSize: 11.5, fontWeight: 750, color: "#496b12",
                letterSpacing: "0.08em", textTransform: "uppercase",
                background: "rgba(198, 227, 133, 0.28)", padding: "5px 12px", borderRadius: 999,
              }}>
                <UserCheck size={13} /> For Employees & Travelers
              </span>
              <h1 style={{
                fontSize: isMobile ? 34 : 52, fontWeight: 850, lineHeight: 1.14,
                letterSpacing: "-0.025em", color: "#1F0E06", margin: "18px 0 16px",
              }}>
                Expense claims that file themselves — get reimbursed faster.
              </h1>
              <p style={{ fontSize: isMobile ? 15.5 : 18, color: "#574136", lineHeight: 1.6, margin: "0 auto 30px", maxWidth: "56ch" }}>
                Snap receipts in a second, auto-build claims, log mileage accurately, and know right away when your reimbursement is approved and paid.
              </p>

              <div style={{ display: "flex", justifyContent: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                <button
                  onClick={() => startEmployeeAuth("signup")}
                  className="btn-cta"
                  style={{
                    background: "#1F0E06", color: "#C6E385", border: "none",
                    padding: "13px 26px", borderRadius: 9, fontSize: 14.5, fontWeight: 750,
                    cursor: "pointer", display: "flex", alignItems: "center", gap: 8,
                    boxShadow: "0 4px 16px rgba(31, 14, 6, 0.2)", fontFamily: "inherit",
                  }}
                >
                  Employee Sign Up <ArrowRight className="arrow-icon" size={16} strokeWidth={2.4} />
                </button>
                <button
                  onClick={() => startEmployeeAuth("signin")}
                  style={{
                    background: "#FFFFFF", color: "#1F0E06", border: "1px solid #ded8d2",
                    padding: "13px 24px", borderRadius: 9, fontSize: 14.5, fontWeight: 650,
                    cursor: "pointer", boxShadow: "0 2px 8px rgba(31, 14, 6, 0.04)", fontFamily: "inherit",
                  }}
                >
                  Employee Sign In
                </button>
              </div>
              <div style={{ fontSize: 12.5, color: "#78655b" }}>
                New to Audixa? Sign up to create your account and enter your Company Code. Already registered? Sign in.
              </div>
            </div>

            {/* Employee Features Grid */}
            <div style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)",
              gap: 20, marginBottom: 56,
            }}>
              {EMPLOYEE_FEATURES.map(({ Icon, title, desc }) => (
                <div key={title} className="hover-card" style={{
                  background: "#ffffff", border: "1px solid #e5dfd7", borderRadius: 14,
                  padding: 24, boxShadow: "0 2px 10px rgba(31, 14, 6, 0.03)",
                }}>
                  <div className="arch-icon" style={{
                    width: 40, height: 40, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
                    display: "grid", placeItems: "center", marginBottom: 14,
                  }}>
                    <Icon size={20} color="#1F0E06" />
                  </div>
                  <h3 style={{ fontSize: 16.5, fontWeight: 800, color: "#1F0E06", margin: "0 0 8px" }}>{title}</h3>
                  <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.6, margin: 0 }}>{desc}</p>
                </div>
              ))}
            </div>

            {/* How Employees Get Started */}
            <div style={{
              background: "#faf8f5", border: "1px solid #e5dfd7", borderRadius: 16,
              padding: isMobile ? 22 : 32,
            }}>
              <div style={{ fontSize: 12, fontWeight: 750, color: "#496b12", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>
                Employee Quickstart
              </div>
              <h2 style={{ fontSize: isMobile ? 22 : 26, fontWeight: 800, color: "#1F0E06", margin: "0 0 22px" }}>
                Start submitting claims in under two minutes
              </h2>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: 18 }}>
                {[
                  ["1", "Create or Sign In to Your Account", "Use your work email so your company directory recognizes you automatically."],
                  ["2", "Link Your Company Workspace", "Enter your Company Code once to connect to your team's policy and approvers."],
                  ["3", "Snap Receipts & Track Payouts", "Upload receipts or log trips anytime and watch reimbursements move to Paid."],
                ].map(([num, stepTitle, stepDesc]) => (
                  <div key={num} style={{ background: "#ffffff", borderRadius: 12, padding: 18, border: "1px solid #eae3db" }}>
                    <div style={{
                      width: 26, height: 26, borderRadius: "50%", background: "#C6E385", color: "#1F0E06",
                      fontSize: 12.5, fontWeight: 850, display: "grid", placeItems: "center", marginBottom: 10,
                    }}>
                      {num}
                    </div>
                    <div style={{ fontSize: 14.5, fontWeight: 750, color: "#1F0E06", marginBottom: 5 }}>{stepTitle}</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.55 }}>{stepDesc}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      {portal === "companies" && (
        <>
          {/* ── DEDICATED COMPANY PORTAL LANDING PAGE ── */}
          <section style={{
            maxWidth: 1100, margin: "0 auto",
            padding: isMobile ? "36px 20px 56px" : "64px 32px 76px",
            position: "relative", zIndex: 1,
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 32 }}>
              <button
                onClick={() => navigatePortal("overview")}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6,
                  background: "transparent", border: "none", color: "#574136",
                  fontSize: 13, fontWeight: 650, cursor: "pointer", padding: 0, fontFamily: "inherit",
                }}
              >
                <ArrowLeft size={15} /> Back to Audixa Overview
              </button>
              <button
                onClick={() => navigatePortal("employees")}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6,
                  background: "#faf8f5", border: "1px solid #e5dfd7", color: "#1F0E06",
                  fontSize: 12.5, fontWeight: 650, cursor: "pointer", padding: "6px 12px",
                  borderRadius: 999, fontFamily: "inherit",
                }}
              >
                Joining an existing company as an employee? Go to Employee Portal <ArrowRight size={13} />
              </button>
            </div>

            <div style={{ textAlign: "center", maxWidth: 800, margin: "0 auto 52px" }}>
              <span style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                fontSize: 11.5, fontWeight: 750, color: "#496b12",
                letterSpacing: "0.08em", textTransform: "uppercase",
                background: "rgba(198, 227, 133, 0.28)", padding: "5px 12px", borderRadius: 999,
              }}>
                <Building2 size={13} /> For Companies, Finance & Admins
              </span>
              <h1 style={{
                fontSize: isMobile ? 34 : 52, fontWeight: 850, lineHeight: 1.14,
                letterSpacing: "-0.025em", color: "#1F0E06", margin: "18px 0 16px",
              }}>
                Audit every company expense automatically before payout.
              </h1>
              <p style={{ fontSize: isMobile ? 15.5 : 18, color: "#574136", lineHeight: 1.6, margin: "0 auto 30px", maxWidth: "58ch" }}>
                Launch a dedicated workspace for your organization—upload your expense policy once, set up Finance and Manager approvers, onboard your directory, and control every payout.
              </p>

              <div style={{ display: "flex", justifyContent: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
                <button
                  onClick={() => startCompanyAuth("signup")}
                  className="btn-cta"
                  style={{
                    background: "#1F0E06", color: "#C6E385", border: "none",
                    padding: "13px 26px", borderRadius: 9, fontSize: 14.5, fontWeight: 750,
                    cursor: "pointer", display: "flex", alignItems: "center", gap: 8,
                    boxShadow: "0 4px 16px rgba(31, 14, 6, 0.2)", fontFamily: "inherit",
                  }}
                >
                  Company Sign Up <ArrowRight className="arrow-icon" size={16} strokeWidth={2.4} />
                </button>
                <button
                  onClick={() => startCompanyAuth("signin")}
                  style={{
                    background: "#FFFFFF", color: "#1F0E06", border: "1px solid #ded8d2",
                    padding: "13px 24px", borderRadius: 9, fontSize: 14.5, fontWeight: 650,
                    cursor: "pointer", boxShadow: "0 2px 8px rgba(31, 14, 6, 0.04)", fontFamily: "inherit",
                  }}
                >
                  Company Sign In
                </button>
              </div>
              <div style={{ fontSize: 12.5, color: "#78655b" }}>
                New organization? Sign up to set up your company workspace. Existing admin, finance, or manager? Sign in.
              </div>
            </div>

            {/* Company Features Grid */}
            <div style={{
              display: "grid",
              gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)",
              gap: 20, marginBottom: 56,
            }}>
              {COMPANY_FEATURES.map(({ Icon, title, desc }) => (
                <div key={title} className="hover-card" style={{
                  background: "#ffffff", border: "1px solid #e5dfd7", borderRadius: 14,
                  padding: 24, boxShadow: "0 2px 10px rgba(31, 14, 6, 0.03)",
                }}>
                  <div className="arch-icon" style={{
                    width: 40, height: 40, borderRadius: 10, background: "rgba(198, 227, 133, 0.35)",
                    display: "grid", placeItems: "center", marginBottom: 14,
                  }}>
                    <Icon size={20} color="#1F0E06" />
                  </div>
                  <h3 style={{ fontSize: 16.5, fontWeight: 800, color: "#1F0E06", margin: "0 0 8px" }}>{title}</h3>
                  <p style={{ fontSize: 13.5, color: "#574136", lineHeight: 1.6, margin: 0 }}>{desc}</p>
                </div>
              ))}
            </div>

            {/* Company Setup Steps */}
            <div style={{
              background: "#1F0E06", color: "#ffffff", borderRadius: 16,
              padding: isMobile ? 22 : 32,
            }}>
              <div style={{ fontSize: 12, fontWeight: 750, color: "#C6E385", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>
                Guided Company Setup
              </div>
              <h2 style={{ fontSize: isMobile ? 22 : 26, fontWeight: 800, color: "#ffffff", margin: "0 0 22px" }}>
                Go live across your organization in four quick steps
              </h2>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(4, 1fr)", gap: 16 }}>
                {[
                  ["1", "Company Profile", "Set your company name, unique Company Code, verified work domain, and base currency."],
                  ["2", "Policy Upload", "Upload your existing policy document or start from Audixa's standard corporate rulebook."],
                  ["3", "Finance & Managers", "Appoint Finance Officers and Department Managers with strict separation of duties."],
                  ["4", "Employee Directory", "Import your staff spreadsheet so employees are verified automatically when they join."],
                ].map(([num, stepTitle, stepDesc]) => (
                  <div key={num} style={{ background: "rgba(255,255,255,0.06)", borderRadius: 12, padding: 18, border: "1px solid rgba(255,255,255,0.12)" }}>
                    <div style={{
                      width: 26, height: 26, borderRadius: "50%", background: "#C6E385", color: "#1F0E06",
                      fontSize: 12.5, fontWeight: 850, display: "grid", placeItems: "center", marginBottom: 10,
                    }}>
                      {num}
                    </div>
                    <div style={{ fontSize: 14.5, fontWeight: 750, color: "#ffffff", marginBottom: 5 }}>{stepTitle}</div>
                    <div style={{ fontSize: 13, color: "#ded6ce", lineHeight: 1.55 }}>{stepDesc}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      {portal === "overview" && (
      <>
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
            <AnimatedHeadline
              line1State={HEADLINE_STATES[line1Index]}
              line2State={HEADLINE_STATES[line2Index]}
            />
          </h1>

          {/* Lockstep green scanner highlight overlay (uses mask-image so animated transitions never disappear) */}
          <div
            aria-hidden="true"
            className="hero-creative-heading hero-creative-heading-sheen"
            style={{
              fontSize: isMobile ? 36 : 56,
              fontWeight: 800,
              lineHeight: 1.15,
              letterSpacing: "-0.025em",
              textWrap: "balance",
            }}
          >
            <AnimatedHeadline
              line1State={HEADLINE_STATES[line1Index]}
              line2State={HEADLINE_STATES[line2Index]}
            />
          </div>

          {/* Main Highlighted Scanning Line (Single line with green light, no two lines) */}
          <div
            className="hero-laser-assembly"
            aria-hidden="true"
            onAnimationStart={scheduleNextHeadlineSwap}
            onAnimationIteration={scheduleNextHeadlineSwap}
          >
            <div className="hero-laser-line" />
          </div>
        </div>

        <p className="anim-entry anim-delay-2" style={{
          fontSize: isMobile ? 16 : 18.5, lineHeight: 1.6, margin: "0 auto 36px",
          color: "#574136", maxWidth: "56ch", fontWeight: 400,
        }}>
          Transform chaotic reimbursement cycles with instant receipt scanning, automated corporate policy compliance, and faster settlement.
        </p>

        {/* Primary Call to Action Buttons (Overview -> dedicated portals) */}
        <div className="anim-entry anim-delay-3" style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap", marginBottom: 44 }}>
          <button
            onClick={() => navigatePortal("companies")}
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
            <Building2 size={16} /> For Companies <ArrowRight className="arrow-icon" size={16} strokeWidth={2.4} />
          </button>

          <button
            onClick={() => navigatePortal("employees")}
            style={{
              background: "#FFFFFF",
              color: "#1F0E06",
              border: "1px solid #ded8d2",
              padding: "13px 24px",
              borderRadius: 9,
              fontSize: 14.5,
              fontWeight: 650,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 8,
              boxShadow: "0 2px 8px rgba(31, 14, 6, 0.04)",
              fontFamily: "inherit",
            }}
          >
            <UserCheck size={16} /> For Employees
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
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>1-Second Receipt Capture</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.5, marginTop: 3 }}>Snap on mobile or drop a PDF. Line items, total amount, taxes, and merchant are parsed in 1 second.</div>
                  </div>
                </div>

                <div className="hover-step" style={{ display: "flex", gap: 14 }}>
                  <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#C6E385", color: "#1F0E06", fontSize: 12, fontWeight: 850, display: "grid", placeItems: "center", flexShrink: 0, marginTop: 2 }}>2</div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#1F0E06" }}>Real-Time Policy Check</div>
                    <div style={{ fontSize: 13, color: "#574136", lineHeight: 1.5, marginTop: 3 }}>Every expense is automatically checked against your company rulebook with exact policy citations.</div>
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
          <span style={{ fontSize: 11.5, fontWeight: 750, color: "#496b12", letterSpacing: "0.08em", textTransform: "uppercase" }}>Policy-Backed Verification</span>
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
            { id: 1, label: "1. Capture Receipt", icon: ScanLine },
            { id: 2, label: "2. Policy Verification", icon: Compass },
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
                {demoStep === 2 && "STAGE 2 • POLICY RULE MATCHING"}
                {demoStep === 3 && "STAGE 3 • VERIFIED AUDIT DECISION"}
              </span>
            </div>
            <span style={{
              fontSize: 11, background: "rgba(198, 227, 133, 0.35)", color: "#496b12",
              padding: "3px 8px", borderRadius: 4, fontWeight: 700, transition: "all 0.2s ease"
            }}>
              {demoStep === 1 && "Confidence: 99.4%"}
              {demoStep === 2 && "Policy Match: 92%"}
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
              onClick={() => clerk.openSignIn()}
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
            Get your team set up in minutes with instant receipt capture, clear policy compliance, and automated reimbursement.
          </p>
          <div style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap" }}>
            <button
              onClick={() => navigatePortal("companies")}
              className="btn-cta"
              style={{
                background: "#C6E385", color: "#1F0E06", border: "none",
                padding: "13px 26px", borderRadius: 9, fontSize: 14, fontWeight: 750,
                cursor: "pointer", display: "flex", alignItems: "center", gap: 8,
                boxShadow: "0 4px 14px rgba(198, 227, 133, 0.35)", fontFamily: "inherit",
              }}
            >
              For Companies <ArrowRight className="arrow-icon" size={15} strokeWidth={2.4} />
            </button>
            <button
              onClick={() => navigatePortal("employees")}
              style={{
                background: "transparent", color: "#ffffff", border: "1px solid rgba(255,255,255,0.25)",
                padding: "13px 24px", borderRadius: 9, fontSize: 14, fontWeight: 650,
                cursor: "pointer", fontFamily: "inherit",
              }}
            >
              For Employees
            </button>
          </div>
        </div>
      </section>
      </>
      )}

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
              onClick={() => navigatePortal("employees")}
              style={{ background: "none", border: "none", color: "#496b12", cursor: "pointer", fontSize: 13, fontWeight: 600, padding: 0 }}
            >
              For Employees
            </button>
            <button
              onClick={() => navigatePortal("companies")}
              style={{ background: "none", border: "none", color: "#1F0E06", cursor: "pointer", fontSize: 13, fontWeight: 700, padding: 0 }}
            >
              For Companies
            </button>
          </div>
        </div>
      </footer>

    </div>
  )
}
