// Design tokens and the one derived button style, lifted out of App.jsx so
// every page imports the same palette instead of re-declaring colours.

const BRAND_NAME = "audixa"
const BRAND_LOGO = "/audixa-logo.svg?v=20260919-v3"
const BRAND_MARK = "/audixa-mark.svg?v=20260919-v3"

// Light theme. Foreground colors are picked to clear WCAG AA (4.5:1) against the
// white background — the brand lime reads at only ~2.5:1 on white, so THEME.accent is
// a deepened version of it for text and borders, while the bright lime is kept for
// filled buttons and tints where it sits behind black text or acts as a wash.
// Theme tokens featuring Creole Brown (#1F0E06) and Yellow Green Shade (#C6E385)
export const THEME = {
  bg: "#ffffff",
  surface: "#ffffff",
  surfaceAlt: "#faf8f5",
  border: "#e7e0da",
  borderHover: "#d3c8bf",
  creole: "#1F0E06",
  creoleDim: "rgba(31, 14, 6, 0.08)",
  accent: "#496b12", // Accessible deep tone of Yellow Green Shade for light surfaces
  accentBright: "#C6E385", // True Yellow Green Shade
  accentHover: "#39550c",
  accentDim: "rgba(198, 227, 133, 0.22)",
  blue: "#1d4ed8",
  blueDim: "rgba(29,78,216,0.08)",
  amber: "#b45309",
  amberDim: "rgba(245,158,11,0.14)",
  textPrimary: "#1F0E06", // Creole Brown
  textSecond: "#574136", // Warm Creole tone
  textMuted: "#78655b",
  green: "#496b12",
  greenDim: "rgba(198, 227, 133, 0.20)",
  red: "#dc2626",
  redDim: "rgba(220,38,38,0.08)",
}

export const primaryBtnStyle = (disabled = false) => ({
  background: disabled
    ? "linear-gradient(135deg, #e5e7eb 0%, #d1d5db 100%)"
    : "linear-gradient(135deg, #C6E385 0%, #aed366 100%)",
  color: disabled ? "#9ca3af" : "#1F0E06",
  fontWeight: 700,
  border: "none",
  borderRadius: 8,
  cursor: disabled ? "not-allowed" : "pointer",
  boxShadow: disabled ? "none" : "0 2px 8px rgba(31, 14, 6, 0.12)",
  transition: "all 0.22s ease",
})

export { BRAND_NAME, BRAND_LOGO, BRAND_MARK }

// ── design scale ────────────────────────────────────────────────────────
// The palette above is unchanged; what was missing was everything around it.
// Spacing, radii and shadows were previously typed inline at each of ~630
// call sites, so no two cards agreed on their own padding. One scale, used
// everywhere, is most of what separates "styled" from "designed".
export const S = { xs: 6, sm: 10, md: 14, lg: 20, xl: 28, xxl: 40 }
export const R = { sm: 6, md: 10, lg: 14, pill: 999 }

export const SHADOW = {
  none: "none",
  card: "0 1px 2px rgba(17,24,39,0.05)",
  raised: "0 4px 16px rgba(17,24,39,0.08)",
  overlay: "0 18px 48px rgba(17,24,39,0.18)",
}

// Type scale. Sizes are deliberately few: a page that uses five sizes reads
// as considered, one that uses fifteen reads as accreted.
export const T = {
  display: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.015em" },
  title:   { fontSize: 18, fontWeight: 700, letterSpacing: "-0.01em" },
  section: { fontSize: 14, fontWeight: 700 },
  body:    { fontSize: 13.5, fontWeight: 400 },
  small:   { fontSize: 12, fontWeight: 400 },
  micro:   { fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" },
  figure:  { fontSize: 27, fontWeight: 800, letterSpacing: "-0.02em",
             fontVariantNumeric: "tabular-nums" },
}

// Each role gets one colour, used for its badge and for the accent on its own
// dashboard, so "which hat am I wearing" is answerable at a glance rather
// than by reading the sidebar.
export const ROLE_STYLE = {
  employee: { label: "Employee",  color: THEME.textSecond, bg: THEME.surfaceAlt },
  manager:  { label: "Manager",   color: THEME.blue,       bg: THEME.blueDim },
  finance:  { label: "Finance",   color: THEME.accent,     bg: THEME.accentDim },
  cfo:      { label: "CFO / Executive", color: "#6d28d9", bg: "rgba(124, 58, 237, 0.12)" },
  admin:    { label: "Admin",     color: THEME.creole,     bg: THEME.creoleDim },
}

export const roleStyle = (role) =>
  ROLE_STYLE[String(role || "employee").toLowerCase()] || ROLE_STYLE.employee

export const money = (amount, currency) =>
  `${currency ? currency + " " : ""}${Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
