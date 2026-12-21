"""Tests for maps routing, distance calculation, and geocoding."""
import pytest
from fastapi.testclient import TestClient
from main import app
from routers.maps import haversine_distance_meters

client = TestClient(app)


def test_haversine_distance_meters_known_distance():
    """Haversine distance between Bangalore City Center (12.9716, 77.5946)
    and Indiranagar (12.9784, 77.6408) is approx 5.0 - 5.1 km.
    """
    meters = haversine_distance_meters(12.9716, 77.5946, 12.9784, 77.6408)
    km = meters / 1000.0
    assert 4.9 <= km <= 5.3


def test_maps_route_endpoint_calculates_distance():
    """GET /maps/route calculates valid road distance and coordinates."""
    res = client.get("/maps/route", params={
        "from_lat": 12.9716,
        "from_lon": 77.5946,
        "to_lat": 12.9784,
        "to_lon": 77.6408,
        "unit": "km",
    })
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert data["distance"] > 0
    assert data["unit"] == "km"
    assert len(data["coordinates"]) >= 2
    assert "duration_minutes" in data


def test_maps_route_endpoint_miles_conversion():
    """GET /maps/route supports miles unit conversion."""
    res = client.get("/maps/route", params={
        "from_lat": 40.7128,
        "from_lon": -74.0060,
        "to_lat": 40.7580,
        "to_lon": -73.9855,
        "unit": "mi",
    })
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert data["unit"] == "mi"
    assert data["distance"] == data["distance_mi"]


def test_maps_search_endpoint_returns_results_or_empty():
    """GET /maps/search handles queries without throwing 500."""
    res = client.get("/maps/search", params={"q": "Central Park"})
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert isinstance(data["results"], list)


def test_maps_reverse_geocode_endpoint():
    """GET /maps/reverse returns display name or formatted coordinates."""
    res = client.get("/maps/reverse", params={"lat": 40.7128, "lon": -74.0060})
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert "display_name" in data
