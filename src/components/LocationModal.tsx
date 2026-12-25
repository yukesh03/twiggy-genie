"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  X,
} from "lucide-react";
import {
  CITIES,
  DEFAULT_CITY_COORDS,
  type City,
  type SafeRestaurant,
  type UserProfile,
} from "@/lib/types";
import { haversineDistanceKm } from "@/lib/geo";

interface DetectedGps {
  lat: number;
  lng: number;
  accuracyMeters: number;
}

/**
 * Pure geolocation dialog opened when clicking the city/location pin
 * in Genie Chat's top bar. Intentionally excludes diet/allergen/budget
 * safety profile settings.
 */
export function LocationModal({
  user,
  onClose,
  onLocationUpdated,
}: {
  user: UserProfile;
  onClose: () => void;
  onLocationUpdated: (updated: UserProfile) => void;
}) {
  const [city, setCity] = useState<City>(user.city);
  const [address, setAddress] = useState(user.address);
  const [lat, setLat] = useState(user.lat);
  const [lng, setLng] = useState(user.lng);
  const [restaurants, setRestaurants] = useState<SafeRestaurant[]>([]);
  const [gps, setGps] = useState<DetectedGps | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/restaurants?city=${encodeURIComponent(city)}&limit=20`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { restaurants?: SafeRestaurant[] } | null) => {
        setRestaurants(j?.restaurants ?? []);
      })
      .catch(() => {});
  }, [city]);

  const handleCityChange = (nextCity: City) => {
    setCity(nextCity);
    const hub = DEFAULT_CITY_COORDS[nextCity];
    setLat(hub.lat);
    setLng(hub.lng);
    setAddress(hub.address);
  };

  const detectGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError("Geolocation is not supported in this browser.");
      return;
    }
    setGpsLoading(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
          accuracyMeters: Math.round(pos.coords.accuracy),
        });
        setGpsLoading(false);
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission denied. Allow location access in your browser settings to detect live GPS."
            : "Could not acquire GPS fix right now. You can still use your saved coordinates."
        );
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const applyGps = () => {
    if (!gps) return;
    setLat(gps.lat);
    setLng(gps.lng);
    // Pick nearest supported Twiggy city hub automatically
    let nearest: City = city;
    let bestKm = Infinity;
    for (const c of CITIES) {
      const hub = DEFAULT_CITY_COORDS[c];
      const d = haversineDistanceKm(gps.lat, gps.lng, hub.lat, hub.lng);
      if (d < bestKm) {
        bestKm = d;
        nearest = c;
      }
    }
    setCity(nearest);
    setAddress(`GPS Pin (${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}), ${nearest}`);
  };

  const mapPoints = useMemo(() => {
    const lats = [lat, ...restaurants.map((r) => r.lat)];
    const lngs = [lng, ...restaurants.map((r) => r.lng)];
    const minLat = Math.min(...lats) - 0.015;
    const maxLat = Math.max(...lats) + 0.015;
    const minLng = Math.min(...lngs) - 0.015;
    const maxLng = Math.max(...lngs) + 0.015;
    const toXY = (pLat: number, pLng: number) => ({
      x: 18 + ((pLng - minLng) / Math.max(0.001, maxLng - minLng)) * 324,
      y: 162 - ((pLat - minLat) / Math.max(0.001, maxLat - minLat)) * 144,
    });
    return {
      userPt: toXY(lat, lng),
      kitchens: restaurants.map((r) => ({
        id: r.id,
        name: r.name,
        isOpen: r.isOpen,
        ...toXY(r.lat, r.lng),
      })),
    };
  }, [lat, lng, restaurants]);

  const coordsText = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const openCount = restaurants.filter((r) => r.isOpen).length;
  const gmapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=13/${lat}/${lng}`;

  const copyCoords = () => {
    void navigator.clipboard.writeText(coordsText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, address, lat, lng }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        user?: UserProfile;
        message?: string;
      };
      if (json.ok && json.user) {
        onLocationUpdated(json.user);
        onClose();
      } else {
        setSaveError(json.message ?? "Could not update delivery location.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Delivery geolocation details"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border bg-white p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-spice-soft text-spice">
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-display text-lg font-bold leading-tight text-ink">
                Delivery Location
              </h3>
              <p className="text-[11px] text-ink-muted">
                Geolocation & nearby kitchen coverage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location details"
            className="rounded-lg p-1 text-ink-muted hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mini Interactive Coordinate Map */}
        <div className="overflow-hidden rounded-xl border border-border bg-canvas">
          <svg
            viewBox="0 0 360 180"
            className="block h-40 w-full"
            role="img"
            aria-label={`Coordinate map of ${city} with ${openCount} open kitchens`}
          >
            <defs>
              <pattern
                id="twiggy-grid"
                width="36"
                height="36"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 36 0 L 0 0 0 36"
                  fill="none"
                  stroke="#dce5f5"
                  strokeWidth="0.9"
                />
              </pattern>
            </defs>
            <rect width="360" height="180" fill="url(#twiggy-grid)" />
            <circle
              cx={mapPoints.userPt.x}
              cy={mapPoints.userPt.y}
              r="34"
              fill="#0959ec"
              fillOpacity="0.08"
              stroke="#0959ec"
              strokeOpacity="0.25"
              strokeDasharray="4 4"
            />
            {mapPoints.kitchens.map((k) => (
              <circle
                key={k.id}
                cx={k.x}
                cy={k.y}
                r="4"
                fill={k.isOpen ? "#127241" : "#94a3b8"}
                stroke="#ffffff"
                strokeWidth="1.2"
              >
                <title>
                  {k.name} ({k.isOpen ? "Open" : "Closed"})
                </title>
              </circle>
            ))}
            <circle
              cx={mapPoints.userPt.x}
              cy={mapPoints.userPt.y}
              r="7.5"
              fill="#0959ec"
              stroke="#ffffff"
              strokeWidth="2.5"
            />
          </svg>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-white px-3 py-2 text-[11px]">
            <span className="font-mono text-ink tabular-nums">
              {coordsText}
            </span>
            <div className="flex items-center gap-2 text-ink-muted">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-cardamom" />
                {openCount} open kitchens
              </span>
              <button
                type="button"
                onClick={copyCoords}
                className="inline-flex items-center gap-1 font-semibold text-spice hover:underline"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        </div>

        {/* External Map Links + Live GPS */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={gpsLoading}
            onClick={detectGps}
            className="inline-flex items-center gap-1.5 rounded-full border border-spice/30 bg-spice-soft px-3 py-1.5 font-semibold text-spice hover:bg-spice hover:text-white disabled:opacity-50"
          >
            {gpsLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Crosshair className="h-3.5 w-3.5" />
            )}
            Detect live GPS
          </button>
          <a
            href={gmapsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-border bg-canvas px-3 py-1.5 font-medium text-ink hover:border-border-strong"
          >
            Google Maps <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={osmUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-border bg-canvas px-3 py-1.5 font-medium text-ink hover:border-border-strong"
          >
            OSM <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {gpsError && (
          <p className="rounded-xl bg-saffron-soft px-3 py-2 text-xs text-saffron">
            {gpsError}
          </p>
        )}

        {gps && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-cardamom/30 bg-cardamom-soft px-3 py-2 text-xs">
            <div className="flex items-center gap-2 text-cardamom">
              <Navigation className="h-3.5 w-3.5 shrink-0" />
              <span className="font-mono tabular-nums">
                {gps.lat.toFixed(4)}, {gps.lng.toFixed(4)} (±{gps.accuracyMeters}m)
              </span>
            </div>
            <button
              type="button"
              onClick={applyGps}
              className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-cardamom"
            >
              Use pin
            </button>
          </div>
        )}

        {/* Editable Geolocation Fields ONLY */}
        <form onSubmit={handleSaveLocation} className="space-y-3">
          <label className="block text-xs font-medium text-ink">
            City hub
            <select
              value={city}
              onChange={(e) => handleCityChange(e.target.value as City)}
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-ink">
            <span className="inline-flex items-center gap-1">
              Delivery address
              <Lock className="h-3 w-3 text-cardamom" aria-hidden="true" />
            </span>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-[11px] font-medium text-ink-muted">
              Latitude
              <input
                type="number"
                step="0.00001"
                value={lat}
                onChange={(e) => setLat(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-1.5 font-mono text-xs text-ink tabular-nums"
              />
            </label>
            <label className="block text-[11px] font-medium text-ink-muted">
              Longitude
              <input
                type="number"
                step="0.00001"
                value={lng}
                onChange={(e) => setLng(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-1.5 font-mono text-xs text-ink tabular-nums"
              />
            </label>
          </div>

          {saveError && (
            <p className="text-xs font-medium text-danger">{saveError}</p>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-full border border-border px-4 py-2 text-xs font-semibold text-ink-muted hover:bg-surface-subtle"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-full bg-spice px-4 py-2 text-xs font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
            >
              {saving ? "Updating..." : "Update location"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
