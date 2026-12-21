"""Maps and routing router for interactive journey distance calculation.

Uses OpenStreetMap (OSM) and the Open Source Routing Machine (OSRM) for 100% free,
keyless driving route calculation, geocoding, and reverse geocoding with robust
Haversine fallback.
"""
import json
import logging
import math
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, HTTPException, Query

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/maps", tags=["maps"])

USER_AGENT = "AudixaExpenseAuditor/2.0 (OpenStreetMap Road Mileage Engine)"


def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in meters between two lat/lon coordinates."""
    R = 6371000.0  # Earth's mean radius in meters
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = math.sin(delta_phi / 2.0) ** 2 + \
        math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return R * c


@router.get("/route")
def get_driving_route(
    from_lat: float = Query(...),
    from_lon: float = Query(...),
    to_lat: float = Query(...),
    to_lon: float = Query(...),
    unit: str = Query("km"),
):
    """Compute driving distance and route geometry between two coordinates.
    
    Tries OSRM driving engine first for exact road geometry and meters;
    falls back to Haversine great-circle distance with standard 1.25x road
    circuity factor if the public routing server is slow or unreachable.
    """
    unit_norm = unit.strip().lower()
    osrm_url = (
        f"https://router.project-osrm.org/route/v1/driving/"
        f"{from_lon:.6f},{from_lat:.6f};{to_lon:.6f},{to_lat:.6f}"
        f"?overview=full&geometries=geojson"
    )

    try:
        req = urllib.request.Request(osrm_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            data = json.loads(resp.read().decode())
            if data.get("code") == "Ok" and data.get("routes"):
                best_route = data["routes"][0]
                dist_m = float(best_route.get("distance", 0.0))
                duration_s = float(best_route.get("duration", 0.0))
                coords = best_route.get("geometry", {}).get("coordinates", [])

                dist_km = round(dist_m / 1000.0, 2)
                dist_mi = round(dist_m / 1609.344, 2)
                distance_in_unit = dist_mi if unit_norm == "mi" else dist_km

                return {
                    "success": True,
                    "source": "osrm_driving",
                    "distance_meters": dist_m,
                    "distance_km": dist_km,
                    "distance_mi": dist_mi,
                    "distance": distance_in_unit,
                    "unit": unit_norm,
                    "duration_seconds": duration_s,
                    "duration_minutes": round(duration_s / 60.0, 1),
                    "coordinates": coords,  # [[lon, lat], ...]
                }
    except Exception as e:
        logger.warning("OSRM driving route lookup failed (%s); using Haversine road fallback", e)

    # Fallback to Haversine road circuity calculation
    raw_m = haversine_distance_meters(from_lat, from_lon, to_lat, to_lon)
    road_m = raw_m * 1.25  # 1.25x detour factor for road transport
    dist_km = round(road_m / 1000.0, 2)
    dist_mi = round(road_m / 1609.344, 2)
    distance_in_unit = dist_mi if unit_norm == "mi" else dist_km

    return {
        "success": True,
        "source": "haversine_road_estimate",
        "distance_meters": round(road_m, 1),
        "distance_km": dist_km,
        "distance_mi": dist_mi,
        "distance": distance_in_unit,
        "unit": unit_norm,
        "duration_seconds": round((dist_km / 50.0) * 3600.0, 0),  # approx 50 km/h
        "duration_minutes": round((dist_km / 50.0) * 60.0, 1),
        "coordinates": [[from_lon, from_lat], [to_lon, to_lat]],
    }


@router.get("/search")
def search_places(q: str = Query(..., min_length=2)):
    """Search addresses and locations via OpenStreetMap Nominatim."""
    encoded_q = urllib.parse.quote(q.strip())
    url = f"https://nominatim.openstreetmap.org/search?format=json&q={encoded_q}&limit=5"

    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            data = json.loads(resp.read().decode())
            results = []
            for item in data:
                try:
                    results.append({
                        "name": item.get("name") or item.get("display_name", "").split(",")[0],
                        "display_name": item.get("display_name", ""),
                        "lat": float(item["lat"]),
                        "lon": float(item["lon"]),
                    })
                except (KeyError, ValueError):
                    continue
            return {"success": True, "results": results}
    except Exception as e:
        logger.warning("Nominatim search failed for %s: %s", q, e)
        return {"success": True, "results": []}


@router.get("/reverse")
def reverse_geocode(lat: float = Query(...), lon: float = Query(...)):
    """Reverse geocode a lat/lon coordinate into a human-readable address."""
    url = f"https://nominatim.openstreetmap.org/reverse?format=json&lat={lat:.6f}&lon={lon:.6f}"

    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            data = json.loads(resp.read().decode())
            display_name = data.get("display_name", "")
            address = data.get("address", {})
            short_name = (
                address.get("road") or
                address.get("suburb") or
                address.get("city") or
                address.get("town") or
                display_name.split(",")[0]
            )
            return {
                "success": True,
                "display_name": display_name,
                "short_name": short_name,
                "address": address,
            }
    except Exception as e:
        logger.warning("Nominatim reverse geocode failed for %s, %s: %s", lat, lon, e)
        return {
            "success": True,
            "display_name": f"{lat:.4f}, {lon:.4f}",
            "short_name": f"{lat:.4f}, {lon:.4f}",
        }
