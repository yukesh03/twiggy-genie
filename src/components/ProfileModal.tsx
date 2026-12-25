"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet, type UserProfile } from "@/lib/types";
import { allergenLabel, dietLabel } from "@/lib/guardrails";
import { cn } from "@/lib/utils";

export function ProfileModal({
  user,
  onClose,
  onSaved,
}: {
  user: UserProfile;
  onClose: () => void;
  onSaved: (updated: UserProfile) => void;
}) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState<City>(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<Allergen[]>(user.allergens);
  const [budget, setBudget] = useState(String(user.budget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: Allergen) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          budget: Number(budget) || 500,
        }),
      });
      const json = (await res.json()) as { ok: boolean; user?: UserProfile; message?: string };
      if (json.ok && json.user) {
        onSaved(json.user);
        onClose();
      } else {
        setError(json.message ?? "Could not save profile.");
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
      aria-label="Edit safety profile"
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-border bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <h3 className="font-display text-lg font-bold text-ink">Safety profile</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-ink-muted hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-ink">
              Name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs font-medium text-ink">
              City
              <select
                value={city}
                onChange={(e) => setCity(e.target.value as City)}
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-xs font-medium text-ink">
            Delivery address (locked against prompt injections)
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
            />
          </label>

          <div>
            <span className="block text-xs font-medium text-ink mb-1.5">Diet rule</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {DIETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={cn(
                    "rounded-xl border px-2 py-2 text-xs font-semibold transition-colors",
                    diet === d
                      ? "border-cardamom bg-cardamom-soft text-cardamom"
                      : "border-border bg-canvas text-ink-muted hover:text-ink"
                  )}
                >
                  {dietLabel(d)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-ink mb-1.5">
              Allergens (hard-blocked in code)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-spice bg-spice-soft text-spice font-semibold"
                        : "border-border bg-canvas text-ink-muted hover:text-ink"
                    )}
                  >
                    {allergenLabel(a)}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block text-xs font-medium text-ink">
            Default budget (₹)
            <input
              type="number"
              min={100}
              max={50000}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink tabular-nums"
            />
          </label>

          {error && <p className="text-xs font-medium text-spice">{error}</p>}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-full border border-border px-4 py-2 text-xs font-semibold text-ink-muted hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-full bg-spice px-4 py-2 text-xs font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save profile"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
