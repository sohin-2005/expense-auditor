// Lightweight global bottom toast queue. Avoids prop-drilling across routes
// so messages like "Claim created" or "Draft deleted" survive route changes.
let _nextId = 1
let _items = []
const _listeners = new Set()

const emit = () => {
  const snapshot = [..._items]
  _listeners.forEach((fn) => fn(snapshot))
}

export const dismissToast = (id) => {
  _items = _items.filter((t) => t.id !== id)
  emit()
}

export const pushToast = (message, tone = "success", durationMs = 3600) => {
  const text = String(message || "").trim()
  if (!text) return null
  const id = _nextId++
  _items = [..._items.slice(-2), { id, message: text, tone }]
  emit()
  if (durationMs > 0) {
    setTimeout(() => dismissToast(id), durationMs)
  }
  return id
}

export const toast = {
  success: (msg, ms) => pushToast(msg, "success", ms),
  info: (msg, ms) => pushToast(msg, "info", ms),
  error: (msg, ms) => pushToast(msg, "error", ms),
}

export const subscribeToasts = (listener) => {
  _listeners.add(listener)
  listener([..._items])
  return () => _listeners.delete(listener)
}
