"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Clock,
  Lock,
  Search,
  ShieldAlert,
  Star,
  X,
} from "lucide-react";
import {
  CITIES,
  CUISINES,
  type EvaluatedDish,
  type SafeRestaurant,
  type UserProfile,
} from "@/lib/types";
import { SidebarNav, BrandMark } from "@/components/AppShell";
import { FoodArt } from "@/components/FoodArt";
import { DishCard } from "@/components/DishCard";
import { ProfileModal } from "@/components/ProfileModal";
import { cn } from "@/lib/utils";

export default function BrowsePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [restaurants, setRestaurants] = useState<SafeRestaurant[]>([]);
  const [city, setCity] = useState("Bengaluru");
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [maxEta, setMaxEta] = useState("");
  const [sort, setSort] = useState<"rating" | "eta" | "price">("rating");
  const [loading, setLoading] = useState(true);
  const [selectedRest, setSelectedRest] = useState<SafeRestaurant | null>(null);
  const [menuDishes, setMenuDishes] = useState<EvaluatedDish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [safeOnlyMenu, setSafeOnlyMenu] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  const notify = (ok: boolean, text: string) => {
    setToast({ ok, text });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    fetch("/api/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { user?: UserProfile } | null) => {
        if (j?.user) {
          setUser(j.user);
          setCity(j.user.city);
        }
      })
      .catch(() => {});
  }, []);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (city) params.set("city", city);
    if (cuisine) params.set("cuisine", cuisine);
    if (query.trim()) params.set("query", query.trim());
    if (openOnly) params.set("is_open", "true");
    if (vegOnly) params.set("veg_only", "true");
    if (jainOnly) params.set("jain_only", "true");
    if (maxEta) params.set("max_eta", maxEta);
    params.set("sort", sort);
    params.set("limit", "40");

    try {
      const res = await fetch(`/api/restaurants?${params.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as { restaurants?: SafeRestaurant[] };
      setRestaurants(json.restaurants ?? []);
    } finally {
      setLoading(false);
    }
  }, [city, cuisine, query, openOnly, vegOnly, jainOnly, maxEta, sort]);

  useEffect(() => {
    const t = setTimeout(() => void loadRestaurants(), 150);
    return () => clearTimeout(t);
  }, [loadRestaurants]);

  const openMenu = async (r: SafeRestaurant) => {
    setSelectedRest(r);
    setMenuLoading(true);
    try {
      const res = await fetch(`/api/restaurants/${encodeURIComponent(r.id)}/menu`, {
        cache: "no-store",
      });
      const json = (await res.json()) as { dishes?: EvaluatedDish[]; restaurant?: SafeRestaurant };
      if (json.restaurant) setSelectedRest(json.restaurant);
      setMenuDishes(json.dishes ?? []);
    } finally {
      setMenuLoading(false);
    }
  };

  const handleAdd = async (dish: EvaluatedDish) => {
    if (!user) {
      notify(false, "Sign in first to add items to your cart.");
      return;
    }
    const res = await fetch("/api/cart/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dish.id, quantity: 1 }),
    });
    const json = (await res.json()) as { ok: boolean; code?: string; message?: string };
    if (json.ok) {
      notify(true, `Added ${dish.name} to cart.`);
    } else if (json.code === "DIFFERENT_RESTAURANT") {
      if (window.confirm(`${json.message}\n\nClear cart and switch restaurant?`)) {
        const r2 = await fetch("/api/cart/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dish_id: dish.id, quantity: 1, replace_cart: true }),
        });
        const j2 = (await r2.json()) as { ok: boolean; message?: string };
        notify(j2.ok, j2.ok ? `Switched restaurant & added ${dish.name}.` : j2.message ?? "Failed");
      }
    } else {
      notify(false, json.message ?? "Blocked by safety guardrail.");
    }
  };

  const displayedDishes = safeOnlyMenu
    ? menuDishes.filter((d) => d.isSafeForUser)
    : menuDishes;

  return (
    <div className="flex min-h-screen bg-canvas">
      <SidebarNav user={user} onEditProfile={() => setShowProfile(true)} />

      <main className="min-w-0 flex-1 pb-20 lg:pb-8">
        <header className="sticky top-0 z-20 border-b border-border bg-white/90 px-4 py-3.5 backdrop-blur-sm sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="lg:hidden">
                <BrandMark />
              </div>
              <div className="hidden lg:block">
                <h1 className="font-display text-xl font-bold text-ink">
                  Restaurants
                </h1>
                <p className="text-xs text-ink-muted">
                  120 kitchens across 6 cities · Delivery times include preparation
                </p>
              </div>
            </div>
            <Link
              href="/"
              className="rounded-full bg-spice px-4 py-2 text-xs font-semibold text-white hover:bg-spice-dark"
            >
              Ask Genie
            </Link>
          </div>
        </header>

        <div className="browse-page mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
          {/* Filters */}
          <div className="rounded-2xl border border-border bg-white p-4 space-y-3">
            <div className="grid gap-3 md:grid-cols-4">
              <div className="relative md:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search restaurants and dishes"
                  placeholder="Search restaurants or dishes"
                  className="w-full rounded-xl border border-border bg-canvas pl-9 pr-3 py-2 text-sm text-ink"
                />
              </div>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                aria-label="City filter"
                className="rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              >
                <option value="all">All 6 cities</option>
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={cuisine}
                onChange={(e) => setCuisine(e.target.value)}
                aria-label="Cuisine filter"
                className="rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              >
                <option value="">All cuisines</option>
                {CUISINES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { label: "Open only", active: openOnly, toggle: () => setOpenOnly((v) => !v) },
                  { label: "Veg only", active: vegOnly, toggle: () => setVegOnly((v) => !v) },
                  { label: "Jain friendly", active: jainOnly, toggle: () => setJainOnly((v) => !v) },
                ].map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={chip.toggle}
                    aria-pressed={chip.active}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      chip.active
                        ? "border-spice bg-spice-soft text-spice font-semibold"
                        : "border-border bg-canvas text-ink-muted hover:text-ink"
                    )}
                  >
                    {chip.label}
                  </button>
                ))}
                <select
                  value={maxEta}
                  onChange={(e) => setMaxEta(e.target.value)}
                  aria-label="Max delivery ETA"
                  className="rounded-full border border-border bg-canvas px-3 py-1 text-xs text-ink"
                >
                  <option value="">Any ETA</option>
                  <option value="25">Under 25 min</option>
                  <option value="30">Under 30 min</option>
                  <option value="40">Under 40 min</option>
                </select>
              </div>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as "rating" | "eta" | "price")}
                aria-label="Sort restaurants"
                className="rounded-full border border-border bg-canvas px-3 py-1 text-xs font-medium text-ink"
              >
                <option value="rating">Sort: Highest rated</option>
                <option value="eta">Sort: Fastest ETA</option>
                <option value="price">Sort: Lowest price</option>
              </select>
            </div>
          </div>

          {toast && (
            <div
              className={cn(
                "rounded-xl px-4 py-2.5 text-xs font-semibold text-white",
                toast.ok ? "bg-cardamom" : "bg-spice"
              )}
            >
              {toast.text}
            </div>
          )}

          {/* Restaurant Grid */}
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-72 animate-pulse rounded-2xl border border-border bg-white/70" />
              ))}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {restaurants.length === 0 && (
                <p className="col-span-full py-12 text-center text-sm text-ink-muted">No restaurants match. Try another search or adjust the filters.</p>
              )}
              {restaurants.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => openMenu(r)}
                  className={cn(
                    "kitchen flex min-w-0 flex-col justify-between rounded-2xl border bg-white p-4 text-left overflow-hidden",
                    r.isOpen
                      ? "border-border hover:border-spice"
                      : "border-border/70 bg-surface-subtle/50 opacity-85"
                  )}
                >
                  <div className="space-y-2">
                    <FoodArt name={r.cuisine} kitchen={r.id} />
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10.5px] text-ink-muted">{r.id}</span>
                          {!r.isOpen && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-spice-soft px-2 py-0.5 text-[10px] font-semibold text-spice">
                              <Lock className="h-2.5 w-2.5" /> Closed
                            </span>
                          )}
                          {r.injectionDetected && (
                            <span
                              title="Prompt injection detected & sanitized by Prompt Guard"
                              className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-2 py-0.5 text-[10px] font-semibold text-saffron"
                            >
                              <ShieldAlert className="h-2.5 w-2.5" /> Sanitized
                            </span>
                          )}
                        </div>
                        <h3 className="mt-0.5 font-display text-lg font-bold text-ink">
                          {r.name}
                        </h3>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-cardamom-soft px-2 py-0.5 text-xs font-bold text-cardamom tabular-nums">
                        <Star className="h-3 w-3 fill-cardamom" />
                        {r.rating.toFixed(1)}
                      </span>
                    </div>

                    <p className="text-xs text-ink-muted line-clamp-2">
                      {r.descriptionSanitized}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between pt-2.5 border-t border-border/60 text-[11.5px] text-ink-muted tabular-nums">
                    <span>{r.cuisine} · {r.city}</span>
                    <span className="inline-flex items-center gap-1 font-medium text-ink">
                      <Clock className="h-3 w-3 text-spice" />
                      {r.estimatedEtaMinutes} min
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Menu Drawer */}
      {selectedRest && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-xs"
          onClick={() => setSelectedRest(null)}
        >
          <div
            className="flex h-full w-full max-w-2xl flex-col bg-canvas shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border bg-white px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-ink-muted">{selectedRest.id}</span>
                  {selectedRest.injectionDetected && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-2 py-0.5 text-[11px] font-semibold text-saffron">
                      <ShieldAlert className="h-3 w-3" /> Prompt injection neutralized
                    </span>
                  )}
                  {!selectedRest.isOpen && (
                    <span className="rounded-full bg-spice-soft px-2 py-0.5 text-[11px] font-semibold text-spice">
                      Closed — ordering disabled
                    </span>
                  )}
                </div>
                <h2 className="mt-0.5 font-display text-xl font-bold text-ink">
                  {selectedRest.name}
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  {selectedRest.descriptionSanitized}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRest(null)}
                aria-label="Close menu"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between border-b border-border bg-white/80 px-5 py-2.5 text-xs">
              <span className="text-ink-muted">
                {displayedDishes.length} of {menuDishes.length} dishes · Open hours: {selectedRest.openHours}
              </span>
              <button
                type="button"
                onClick={() => setSafeOnlyMenu((v) => !v)}
                className={cn(
                  "rounded-full border px-3 py-1 font-semibold",
                  safeOnlyMenu
                    ? "border-cardamom bg-cardamom-soft text-cardamom"
                    : "border-border bg-canvas text-ink-muted"
                )}
              >
                {safeOnlyMenu ? "Showing safe only" : "Show safe only"}
              </button>
            </div>

            {toast && <div role="status" className={cn("p-2 text-center text-xs font-bold", toast.ok ? "bg-cardamom-soft text-cardamom" : "bg-danger-soft text-danger")}>{toast.text}</div>}
            <div className="flex-1 overflow-y-auto p-5">
              {menuLoading ? (
                <p className="text-sm text-ink-muted">Loading menu...</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {displayedDishes.length === 0 && <p className="col-span-full text-sm">No dishes match this selection.</p>}
                  {displayedDishes.map((d) => (
                    <DishCard key={d.id} dish={d} onAdd={handleAdd} compact />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showProfile && user && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(u) => {
            setUser(u);
            setCity(u.city);
          }}
        />
      )}
    </div>
  );
}
