import { useState, useEffect, useRef } from "react"
import L from "leaflet"
import axios from "axios"
import { MapPin, Navigation, RotateCw, Search, X, Compass, Check, AlertCircle } from "lucide-react"
import { API, API_TIMEOUT_MS, getToken } from "../lib/api"
import { THEME, R, S } from "../theme/tokens"

// SVG custom icons for Origin (A) and Destination (B) to avoid Vite bundler asset 404s
const createPinIcon = (label, color, bg) => {
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [34, 42],
    iconAnchor: [17, 42],
    popupAnchor: [0, -38],
    html: `
      <div style="position:relative; width:34px; height:42px; display:flex; flex-direction:column; align-items:center; filter:drop-shadow(0 4px 6px rgba(0,0,0,0.3)); cursor:grab;">
        <div style="width:34px; height:34px; border-radius:50%; background:${bg}; border:2.5px solid #ffffff; display:flex; align-items:center; justify-content:center; color:#ffffff; font-weight:800; font-size:14px; font-family:sans-serif;">
          ${label}
        </div>
        <div style="width:0; height:0; border-left:6px solid transparent; border-right:6px solid transparent; border-top:8px solid ${color}; margin-top:-1px;"></div>
      </div>
    `,
  })
}

const iconA = createPinIcon("A", "#16a34a", "linear-gradient(135deg, #22c55e, #15803d)")
const iconB = createPinIcon("B", "#dc2626", "linear-gradient(135deg, #ef4444, #b91c1c)")

export default function MileageMapPicker({
  unit = "km",
  initialFrom = "",
  initialTo = "",
  onRouteCalculated,
}) {
  const mapContainerRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const markerARef = useRef(null)
  const markerBRef = useRef(null)
  const routePolylineRef = useRef(null)

  const [origin, setOrigin] = useState(null) // { lat, lon, name }
  const [destination, setDestination] = useState(null) // { lat, lon, name }
  const [pickingMode, setPickingMode] = useState("A") // "A" | "B"
  const [calculating, setCalculating] = useState(false)
  const [routeInfo, setRouteInfo] = useState(null) // { distance, duration, source }
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [statusMessage, setStatusMessage] = useState("Click on the map to set Origin (Point A)")

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return

    // Default center (e.g. New York or India center, will auto-locate if permitted)
    const map = L.map(mapContainerRef.current, {
      center: [20.5937, 78.9629],
      zoom: 5,
      zoomControl: true,
    })

    // OpenStreetMap standard tile layer (100% free, no key needed)
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map)

    mapInstanceRef.current = map

    // Handle map click for placing points
    map.on("click", (e) => {
      const { lat, lng } = e.latlng
      handleMapClick(lat, lng)
    })

    // Try geolocation to center on user
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (mapInstanceRef.current && !origin && !destination) {
            mapInstanceRef.current.setView([pos.coords.latitude, pos.coords.longitude], 13)
          }
        },
        () => {},
        { timeout: 5000 }
      )
    }

    return () => {
      map.remove()
      mapInstanceRef.current = null
    }
  }, [])

  // Place Point A or B on map click
  const handleMapClick = async (lat, lon) => {
    if (pickingMode === "A" || (!origin && pickingMode !== "B")) {
      await setPointA(lat, lon)
      setPickingMode("B")
      setStatusMessage("Now click on the map to set Destination (Point B)")
    } else {
      await setPointB(lat, lon)
      setPickingMode("A")
      setStatusMessage("Calculating driving route…")
    }
  }

  // Reverse geocode via backend API
  const reverseGeocode = async (lat, lon) => {
    try {
      const token = await getToken()
      const res = await axios.get(`${API}/maps/reverse?lat=${lat}&lon=${lon}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      return res.data?.short_name || res.data?.display_name || `${lat.toFixed(4)}, ${lon.toFixed(4)}`
    } catch {
      return `${lat.toFixed(4)}, ${lon.toFixed(4)}`
    }
  }

  const setPointA = async (lat, lon, knownName) => {
    const map = mapInstanceRef.current
    if (!map) return

    if (markerARef.current) {
      map.removeLayer(markerARef.current)
    }

    const name = knownName || (await reverseGeocode(lat, lon))
    const marker = L.marker([lat, lon], { icon: iconA, draggable: true }).addTo(map)
    marker.bindPopup(`<strong>Origin (A)</strong><br/>${name}`).openPopup()

    marker.on("dragend", async (e) => {
      const pos = e.target.getLatLng()
      await setPointA(pos.lat, pos.lng)
    })

    markerARef.current = marker
    setOrigin({ lat, lon, name })
  }

  const setPointB = async (lat, lon, knownName) => {
    const map = mapInstanceRef.current
    if (!map) return

    if (markerBRef.current) {
      map.removeLayer(markerBRef.current)
    }

    const name = knownName || (await reverseGeocode(lat, lon))
    const marker = L.marker([lat, lon], { icon: iconB, draggable: true }).addTo(map)
    marker.bindPopup(`<strong>Destination (B)</strong><br/>${name}`).openPopup()

    marker.on("dragend", async (e) => {
      const pos = e.target.getLatLng()
      await setPointB(pos.lat, pos.lng)
    })

    markerBRef.current = marker
    setDestination({ lat, lon, name })
  }

  // Calculate route whenever both points are present or unit changes
  useEffect(() => {
    if (!origin || !destination) {
      if (routePolylineRef.current && mapInstanceRef.current) {
        mapInstanceRef.current.removeLayer(routePolylineRef.current)
        routePolylineRef.current = null
      }
      setRouteInfo(null)
      return
    }

    calculateRoute(origin, destination, unit)
  }, [origin?.lat, origin?.lon, destination?.lat, destination?.lon, unit])

  const calculateRoute = async (ptA, ptB, u) => {
    setCalculating(true)
    try {
      const token = await getToken()
      const res = await axios.get(
        `${API}/maps/route?from_lat=${ptA.lat}&from_lon=${ptA.lon}&to_lat=${ptB.lat}&to_lon=${ptB.lon}&unit=${u}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          timeout: API_TIMEOUT_MS,
        }
      )

      const d = res.data
      setRouteInfo({
        distance: d.distance,
        unit: d.unit,
        durationMinutes: d.duration_minutes,
        source: d.source,
      })

      setStatusMessage(`Route: ${d.distance} ${d.unit} (~${d.duration_minutes} min drive)`)

      // Render polyline on map
      const map = mapInstanceRef.current
      if (map && d.coordinates && d.coordinates.length > 0) {
        if (routePolylineRef.current) {
          map.removeLayer(routePolylineRef.current)
        }

        // Leaflet expects [lat, lng], whereas GeoJSON LineString coordinates are [lng, lat]
        const latLngs = d.coordinates.map((c) => [c[1], c[0]])
        const polyline = L.polyline(latLngs, {
          color: "#2563eb",
          weight: 5,
          opacity: 0.85,
          lineJoin: "round",
        }).addTo(map)

        routePolylineRef.current = polyline
        map.fitBounds(polyline.getBounds(), { padding: [50, 50] })
      }

      // Notify parent form
      if (onRouteCalculated) {
        onRouteCalculated({
          distance: d.distance,
          unit: d.unit,
          fromLocation: ptA.name,
          toLocation: ptB.name,
          durationMinutes: d.duration_minutes,
        })
      }
    } catch (e) {
      console.error("Route calculation error:", e)
      setStatusMessage("Could not calculate road route; please check points.")
    }
    setCalculating(false)
  }

  // Location search using Nominatim via backend
  const handleSearch = async (e) => {
    e.preventDefault()
    if (!searchQuery.trim() || searchQuery.length < 2) return
    setSearching(true)
    try {
      const token = await getToken()
      const res = await axios.get(`${API}/maps/search?q=${encodeURIComponent(searchQuery)}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: API_TIMEOUT_MS,
      })
      setSearchResults(res.data.results || [])
    } catch {
      setSearchResults([])
    }
    setSearching(false)
  }

  const selectSearchResult = async (item) => {
    setSearchResults([])
    setSearchQuery("")
    const map = mapInstanceRef.current
    if (map) {
      map.setView([item.lat, item.lon], 14)
    }

    if (pickingMode === "A" || !origin) {
      await setPointA(item.lat, item.lon, item.name || item.display_name.split(",")[0])
      setPickingMode("B")
      setStatusMessage("Origin set! Now click to place Destination (Point B)")
    } else {
      await setPointB(item.lat, item.lon, item.name || item.display_name.split(",")[0])
      setPickingMode("A")
    }
  }

  // Swap Origin and Destination
  const handleSwap = () => {
    if (!origin || !destination) return
    const tempO = origin
    const tempD = destination
    setPointA(tempD.lat, tempD.lon, tempD.name)
    setPointB(tempO.lat, tempO.lon, tempO.name)
  }

  // Reset/Clear Route
  const handleClear = () => {
    const map = mapInstanceRef.current
    if (map) {
      if (markerARef.current) map.removeLayer(markerARef.current)
      if (markerBRef.current) map.removeLayer(markerBRef.current)
      if (routePolylineRef.current) map.removeLayer(routePolylineRef.current)
    }
    markerARef.current = null
    markerBRef.current = null
    routePolylineRef.current = null
    setOrigin(null)
    setDestination(null)
    setRouteInfo(null)
    setPickingMode("A")
    setStatusMessage("Click anywhere on the map to set Origin (Point A)")
  }

  // Locate User GPS
  const handleLocateMe = () => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition((pos) => {
      const map = mapInstanceRef.current
      if (map) {
        map.setView([pos.coords.latitude, pos.coords.longitude], 14)
        if (pickingMode === "A" || !origin) {
          setPointA(pos.coords.latitude, pos.coords.longitude, "My Current Location")
          setPickingMode("B")
        } else {
          setPointB(pos.coords.latitude, pos.coords.longitude, "My Current Location")
        }
      }
    })
  }

  return (
    <div style={{
      background: THEME.surface,
      borderRadius: R.md,
      border: `1px solid ${THEME.border}`,
      overflow: "hidden",
      marginBottom: 20,
      boxShadow: "0 2px 8px rgba(0,0,0,0.04)"
    }}>
      {/* Map Header Toolbar */}
      <div style={{
        padding: "12px 16px",
        background: "#f8fafc",
        borderBottom: `1px solid ${THEME.border}`,
        display: "flex",
        flexWrap: "wrap",
        gap: 10,
        justifyContent: "space-between",
        alignItems: "center"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Compass size={18} color={THEME.blue} />
          <span style={{ fontSize: 13, fontWeight: 700, color: THEME.textPrimary }}>
            Interactive Route & Distance Calculator
          </span>
          <span style={{
            fontSize: 10,
            fontWeight: 700,
            background: "#ecfdf5",
            color: "#065f46",
            padding: "2px 7px",
            borderRadius: R.pill,
            border: "1px solid #a7f3d0"
          }}>
            OpenStreetMap • Free
          </span>
        </div>

        {/* Pin mode selector */}
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button
            type="button"
            onClick={() => setPickingMode("A")}
            style={{
              padding: "5px 10px",
              borderRadius: R.sm,
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
              border: `1px solid ${pickingMode === "A" ? "#16a34a" : THEME.border}`,
              background: pickingMode === "A" ? "#ecfdf5" : THEME.surface,
              color: pickingMode === "A" ? "#15803d" : THEME.textSecond,
              display: "flex",
              alignItems: "center",
              gap: 4
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e" }}></span>
            Set Origin (A)
          </button>

          <button
            type="button"
            onClick={() => setPickingMode("B")}
            style={{
              padding: "5px 10px",
              borderRadius: R.sm,
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
              border: `1px solid ${pickingMode === "B" ? "#dc2626" : THEME.border}`,
              background: pickingMode === "B" ? "#fef2f2" : THEME.surface,
              color: pickingMode === "B" ? "#b91c1c" : THEME.textSecond,
              display: "flex",
              alignItems: "center",
              gap: 4
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ef4444" }}></span>
            Set Destination (B)
          </button>

          <button
            type="button"
            onClick={handleLocateMe}
            title="Use current GPS location"
            style={{
              padding: "5px 9px",
              borderRadius: R.sm,
              fontSize: 12,
              cursor: "pointer",
              border: `1px solid ${THEME.border}`,
              background: THEME.surface,
              color: THEME.textSecond,
              display: "flex",
              alignItems: "center",
              gap: 4
            }}
          >
            <Navigation size={13} />
            Locate Me
          </button>

          {origin && destination && (
            <button
              type="button"
              onClick={handleSwap}
              title="Swap A and B"
              style={{
                padding: "5px 9px",
                borderRadius: R.sm,
                fontSize: 12,
                cursor: "pointer",
                border: `1px solid ${THEME.border}`,
                background: THEME.surface,
                color: THEME.textSecond,
                display: "flex",
                alignItems: "center",
                gap: 4
              }}
            >
              <RotateCw size={13} />
              Swap
            </button>
          )}

          {(origin || destination) && (
            <button
              type="button"
              onClick={handleClear}
              style={{
                padding: "5px 9px",
                borderRadius: R.sm,
                fontSize: 12,
                cursor: "pointer",
                border: "1px solid #fecaca",
                background: "#fef2f2",
                color: "#b91c1c",
                display: "flex",
                alignItems: "center",
                gap: 4
              }}
            >
              <X size={13} />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Place search bar */}
      <div style={{ padding: "8px 14px", borderBottom: `1px solid ${THEME.border}`, position: "relative", background: THEME.surface }}>
        <form onSubmit={handleSearch} style={{ display: "flex", gap: 8 }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Search size={14} color={THEME.textMuted} style={{ position: "absolute", left: 10, top: 10 }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search address or landmark to drop pin (e.g. Heathrow Airport, Leeds City Center)…"
              style={{
                width: "100%",
                padding: "7px 10px 7px 32px",
                borderRadius: R.sm,
                border: `1px solid ${THEME.border}`,
                fontSize: 12,
                outline: "none"
              }}
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            style={{
              padding: "7px 14px",
              background: THEME.blue,
              color: "white",
              border: "none",
              borderRadius: R.sm,
              fontSize: 12,
              fontWeight: 600,
              cursor: searching ? "not-allowed" : "pointer"
            }}
          >
            {searching ? "Searching…" : "Search"}
          </button>
        </form>

        {/* Autocomplete dropdown */}
        {searchResults.length > 0 && (
          <div style={{
            position: "absolute",
            top: "100%",
            left: 14,
            right: 14,
            background: THEME.surface,
            borderRadius: R.sm,
            border: `1px solid ${THEME.border}`,
            boxShadow: "0 10px 25px rgba(0,0,0,0.1)",
            zIndex: 1000,
            maxHeight: 200,
            overflowY: "auto"
          }}>
            {searchResults.map((r, i) => (
              <div
                key={i}
                onClick={() => selectSearchResult(r)}
                style={{
                  padding: "8px 12px",
                  fontSize: 12,
                  cursor: "pointer",
                  borderBottom: i < searchResults.length - 1 ? `1px solid ${THEME.border}` : "none",
                  display: "flex",
                  alignItems: "center",
                  gap: 8
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "#f8fafc")}
                onMouseLeave={(e) => (e.currentTarget.style.background = THEME.surface)}
              >
                <MapPin size={13} color={THEME.blue} />
                <div>
                  <div style={{ fontWeight: 600, color: THEME.textPrimary }}>{r.name}</div>
                  <div style={{ fontSize: 11, color: THEME.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {r.display_name}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Map Container */}
      <div style={{ position: "relative", width: "100%", height: 320 }}>
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

        {/* Floating Instruction / Route Card */}
        <div style={{
          position: "absolute",
          bottom: 12,
          left: 12,
          right: 12,
          background: "rgba(255,255,255,0.95)",
          backdropFilter: "blur(6px)",
          border: `1px solid ${THEME.border}`,
          borderRadius: R.sm,
          padding: "10px 14px",
          zIndex: 500,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          boxShadow: "0 4px 12px rgba(0,0,0,0.08)"
        }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: THEME.textSecond, textTransform: "uppercase" }}>
              {routeInfo ? "Calculated Driving Distance" : "Journey Status"}
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, color: THEME.textPrimary, marginTop: 2 }}>
              {statusMessage}
            </div>
          </div>

          {routeInfo && (
            <div style={{ textAlign: "right", display: "flex", gap: 14, alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 11, color: THEME.textMuted }}>Road Distance</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: THEME.blue }}>
                  {routeInfo.distance} {routeInfo.unit}
                </div>
              </div>
              <div style={{ borderLeft: `1px solid ${THEME.border}`, paddingLeft: 14 }}>
                <div style={{ fontSize: 11, color: THEME.textMuted }}>Est. Time</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: THEME.textPrimary }}>
                  {routeInfo.durationMinutes} min
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Selected Points Footnote */}
      <div style={{
        padding: "10px 14px",
        background: "#fafafa",
        borderTop: `1px solid ${THEME.border}`,
        fontSize: 12,
        color: THEME.textSecond,
        display: "flex",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 8
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e", display: "inline-block" }}></span>
          <span>From: <strong>{origin?.name || "Not selected (click map)"}</strong></span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ef4444", display: "inline-block" }}></span>
          <span>To: <strong>{destination?.name || "Not selected (click map)"}</strong></span>
        </div>
      </div>
    </div>
  )
}
