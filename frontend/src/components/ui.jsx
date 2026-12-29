import { forwardRef, useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react"
import { STATUS_STYLES, normalizeStatus } from "../lib/format"
import { subscribeToasts, dismissToast } from "../lib/toast"
import { THEME, S, R, T, SHADOW, roleStyle, primaryBtnStyle } from "../theme/tokens"

// Shared presentational primitives. StatusBadge is the only place a
// verdict's colour is decided.

export const StatusBadge = ({ status, label }) => {
  const normalized = normalizeStatus(status)
  const s = STATUS_STYLES[label] || STATUS_STYLES[normalized] || STATUS_STYLES.Draft
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5,
      background: s.bg, color: s.text,
      padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600
    }}>
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: s.dot, display: "inline-block" }} />
      {label || normalized}
    </span>
  )
}

// forwardRef so a caller can focus the field -- the sign-in panel focuses the
// email input when it opens. A plain function component silently swallows a
// ref and leaves it null, which fails as "nothing happened" rather than as an
// error.
export const Input = forwardRef(({ label, required, error, ...props }, ref) => (
  <div style={{ marginBottom: 14 }}>
    {label && (
      <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: THEME.textSecond, marginBottom: 5 }}>
        {label}{required && <span style={{ color: "#dc2626", marginLeft: 2 }}>*</span>}
      </label>
    )}
    <input ref={ref} {...props} style={{
      width: "100%", padding: "8px 11px", fontSize: 13,
      border: `1px solid ${error ? "#dc2626" : THEME.border}`,
      borderRadius: 6, boxSizing: "border-box", outline: "none",
      color: THEME.textPrimary,
      background: error ? "#fef2f2" : THEME.surface,
      ...props.style
    }} />
    {error && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{error}</div>}
  </div>
))
Input.displayName = "Input"

export const Select = ({ label, required, error, children, ...props }) => (
  <div style={{ marginBottom: 14 }}>
    {label && (
      <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: THEME.textSecond, marginBottom: 5 }}>
        {label}{required && <span style={{ color: "#dc2626", marginLeft: 2 }}>*</span>}
      </label>
    )}
    <select {...props} style={{
      width: "100%", padding: "8px 11px", fontSize: 13,
      border: `1px solid ${error ? "#dc2626" : THEME.border}`,
      borderRadius: 6, boxSizing: "border-box", background: THEME.surface, color: THEME.textPrimary, outline: "none",
      ...props.style
    }}>
      {children}
    </select>
    {error && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{error}</div>}
  </div>
)

// ── layout primitives ───────────────────────────────────────────────────
// Added so a page describes what it is rather than how it is painted. Every
// screen previously repeated the same card border, the same header margins
// and the same empty-state wording, slightly differently each time.

export const Card = ({ title, action, pad = true, children, style = {} }) => (
  <section style={{
    background: THEME.surface, border: `1px solid ${THEME.border}`,
    borderRadius: R.lg, boxShadow: SHADOW.card, overflow: "hidden", ...style,
  }}>
    {(title || action) && (
      <header style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: S.md, padding: `${S.md}px ${S.lg}px`,
        borderBottom: `1px solid ${THEME.border}`,
      }}>
        <h2 style={{ ...T.section, color: THEME.textPrimary, margin: 0 }}>{title}</h2>
        {action}
      </header>
    )}
    <div style={pad ? { padding: S.lg } : undefined}>{children}</div>
  </section>
)

export const PageHeader = ({ title, subtitle, actions }) => (
  <header style={{
    display: "flex", alignItems: "flex-start", justifyContent: "space-between",
    gap: S.md, flexWrap: "wrap", marginBottom: S.xl,
  }}>
    <div style={{ minWidth: 0 }}>
      <h1 style={{ ...T.display, color: THEME.textPrimary, margin: 0 }}>{title}</h1>
      {subtitle && (
        <p style={{ ...T.body, color: THEME.textSecond, margin: `${S.xs}px 0 0`, maxWidth: "62ch" }}>
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div style={{ display: "flex", gap: S.sm, flexWrap: "wrap" }}>{actions}</div>}
  </header>
)

// Big-number tile. `tone` colours the figure only — the card itself stays
// neutral, so a row of these reads as one object instead of a paint chart.
export const Stat = ({ label, value, hint, tone, onClick }) => (
  <div
    onClick={onClick}
    role={onClick ? "button" : undefined}
    tabIndex={onClick ? 0 : undefined}
    onKeyDown={onClick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick() } } : undefined}
    style={{
      background: THEME.surface, border: `1px solid ${THEME.border}`,
      borderRadius: R.lg, padding: `${S.md}px ${S.lg}px`,
      boxShadow: SHADOW.card, cursor: onClick ? "pointer" : "default",
      transition: "border-color 0.15s ease",
    }}
    onMouseEnter={e => { if (onClick) e.currentTarget.style.borderColor = THEME.borderHover }}
    onMouseLeave={e => { e.currentTarget.style.borderColor = THEME.border }}
  >
    <div style={{ ...T.small, color: THEME.textSecond, marginBottom: S.xs }}>{label}</div>
    <div style={{ ...T.figure, color: tone || THEME.textPrimary }}>{value}</div>
    {hint && <div style={{ ...T.small, fontSize: 11, color: THEME.textMuted, marginTop: 3 }}>{hint}</div>}
  </div>
)

export const StatRow = ({ children, min = 190 }) => (
  <div style={{
    display: "grid", gap: S.md, marginBottom: S.lg,
    gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`,
  }}>{children}</div>
)

export const Button = ({ variant = "secondary", disabled, children, style = {}, ...props }) => {
  const base = {
    display: "inline-flex", alignItems: "center", gap: S.xs,
    padding: "8px 14px", fontSize: 13, fontWeight: 600, fontFamily: "inherit",
    borderRadius: R.sm, cursor: disabled ? "not-allowed" : "pointer",
    transition: "all 0.15s ease", whiteSpace: "nowrap",
  }
  const variants = {
    primary: { ...primaryBtnStyle(disabled), ...base, ...primaryBtnStyle(disabled) },
    secondary: {
      ...base, background: THEME.surface, color: THEME.textPrimary,
      border: `1px solid ${THEME.border}`, opacity: disabled ? 0.55 : 1,
    },
    ghost: {
      ...base, background: "transparent", color: THEME.textSecond,
      border: "1px solid transparent", opacity: disabled ? 0.55 : 1,
    },
    danger: {
      ...base, background: THEME.redDim, color: THEME.red,
      border: `1px solid ${THEME.border}`, opacity: disabled ? 0.55 : 1,
    },
  }
  return (
    <button disabled={disabled} style={{ ...variants[variant] || variants.secondary, ...style }} {...props}>
      {children}
    </button>
  )
}

// Wide content scrolls inside its own container so the page body never
// scrolls sideways — the failure mode every table on a phone used to have.
export const TableWrap = ({ children }) => (
  <div style={{ overflowX: "auto", margin: `0 -${S.lg}px`, padding: `0 ${S.lg}px` }}>
    {children}
  </div>
)

export const Th = ({ children, align = "left" }) => (
  <th style={{
    ...T.micro, color: THEME.textMuted, textAlign: align,
    padding: `${S.sm}px ${S.md}px`, borderBottom: `1px solid ${THEME.border}`,
    whiteSpace: "nowrap", background: THEME.surfaceAlt,
  }}>{children}</th>
)

export const Td = ({ children, align = "left", mono, style = {} }) => (
  <td style={{
    ...T.body, color: THEME.textSecond, textAlign: align,
    padding: `${S.sm}px ${S.md}px`, borderBottom: `1px solid ${THEME.border}`,
    fontVariantNumeric: mono ? "tabular-nums" : undefined, ...style,
  }}>{children}</td>
)

export const EmptyState = ({ icon, title, hint }) => (
  <div style={{ padding: `${S.xxl}px ${S.lg}px`, textAlign: "center" }}>
    {icon && <div style={{ marginBottom: S.sm, opacity: 0.5 }}>{icon}</div>}
    <div style={{ ...T.body, fontWeight: 600, color: THEME.textPrimary }}>{title}</div>
    {hint && <div style={{ ...T.small, color: THEME.textMuted, marginTop: 4, maxWidth: "44ch", marginInline: "auto" }}>{hint}</div>}
  </div>
)

export const RoleBadge = ({ role }) => {
  const s = roleStyle(role)
  return (
    <span style={{
      ...T.micro, color: s.color, background: s.bg,
      padding: "3px 8px", borderRadius: R.sm, whiteSpace: "nowrap",
    }}>{s.label}</span>
  )
}

// Severity-coloured strip for a thing that needs attention. Used sparingly:
// if everything is highlighted, nothing is.
export const Notice = ({ tone = "info", children }) => {
  const tones = {
    info: { bg: THEME.blueDim, fg: THEME.blue },
    warn: { bg: THEME.amberDim, fg: THEME.amber },
    good: { bg: THEME.greenDim, fg: THEME.green },
    bad: { bg: THEME.redDim, fg: THEME.red },
  }
  const t = tones[tone] || tones.info
  return (
    <div style={{
      background: t.bg, borderLeft: `3px solid ${t.fg}`,
      borderRadius: `0 ${R.sm}px ${R.sm}px 0`, padding: `${S.sm}px ${S.md}px`,
      ...T.body, color: THEME.textPrimary, marginBottom: S.md,
    }}>{children}</div>
  )
}

export const ConfirmDialog = ({
  open,
  title = "Confirm action",
  message,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  loading = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === "Escape" && !loading) onCancel?.()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, loading, onCancel])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={() => { if (!loading) onCancel?.() }}
      style={{
        position: "fixed", inset: 0, zIndex: 1200,
        background: "rgba(31, 14, 6, 0.42)",
        backdropFilter: "blur(3px)",
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: S.md,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%", maxWidth: 420,
          background: THEME.surface,
          border: `1px solid ${THEME.border}`,
          borderRadius: R.lg,
          boxShadow: SHADOW.overlay,
          padding: S.lg,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: S.md }}>
          <div style={{
            width: 38, height: 38, borderRadius: R.md, flexShrink: 0,
            background: THEME.redDim, color: THEME.red,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <AlertTriangle size={18} strokeWidth={2} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3
              id="confirm-dialog-title"
              style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: THEME.textPrimary }}
            >
              {title}
            </h3>
            {message && (
              <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.5, color: THEME.textSecond }}>
                {message}
              </p>
            )}
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: S.sm, marginTop: S.lg }}>
          <Button variant="secondary" disabled={loading} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant="danger"
            disabled={loading}
            onClick={onConfirm}
            style={{
              background: THEME.red, color: "#ffffff",
              borderColor: THEME.red,
            }}
          >
            {loading ? "Deleting…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

export const ToastHost = () => {
  const [items, setItems] = useState([])

  useEffect(() => subscribeToasts(setItems), [])

  if (!items.length) return null

  const iconFor = (tone) => {
    if (tone === "error") return <AlertTriangle size={16} strokeWidth={2.1} color="#fca5a5" style={{ flexShrink: 0 }} />
    if (tone === "info") return <Info size={16} strokeWidth={2.1} color="#93c5fd" style={{ flexShrink: 0 }} />
    return <CheckCircle2 size={16} strokeWidth={2.1} color={THEME.accentBright} style={{ flexShrink: 0 }} />
  }

  return (
    <div
      aria-live="polite"
      style={{
        position: "fixed",
        bottom: 24,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 1300,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        pointerEvents: "none",
        width: "min(440px, calc(100vw - 32px))",
      }}
    >
      {items.map((item) => (
        <div
          key={item.id}
          role="status"
          style={{
            pointerEvents: "auto",
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "11px 14px 11px 16px",
            borderRadius: R.pill,
            background: item.tone === "error" ? "#450a0a" : THEME.creole,
            color: "#ffffff",
            boxShadow: SHADOW.overlay,
            border: `1px solid ${item.tone === "error" ? "rgba(248,113,113,0.35)" : "rgba(198,227,133,0.28)"}`,
            fontSize: 13,
            fontWeight: 600,
            maxWidth: "100%",
            animation: "audixaToastUp 0.22s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {iconFor(item.tone)}
          <span style={{ lineHeight: 1.35 }}>{item.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(item.id)}
            aria-label="Dismiss notification"
            style={{
              background: "transparent",
              border: "none",
              color: "rgba(255,255,255,0.65)",
              cursor: "pointer",
              padding: 2,
              marginLeft: 4,
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            <X size={14} strokeWidth={2.2} />
          </button>
        </div>
      ))}
    </div>
  )
}
