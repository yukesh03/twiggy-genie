"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet } from "@/lib/types";
import { allergenLabel, dietLabel } from "@/lib/guardrails";
import { HeroBowl } from "@/components/Welcome";
import { BrandMark } from "@/components/AppShell";
import { cn } from "@/lib/utils";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "signup") setMode("signup");
  }, []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState<City>("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [budget, setBudget] = useState("500");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: Allergen) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email, password }
          : {
              name,
              email,
              password,
              city,
              address: address.trim() || undefined,
              diet,
              allergens,
              budget: Number(budget) || 500,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok: boolean; message?: string };
      if (json.ok) {
        router.push("/");
        router.refresh();
      } else {
        setError(json.message ?? "Authentication failed.");
      }
    } finally {
      setBusy(false);
    }
  };

  const loginDemo = async (demoEmail: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: demoEmail, password: "TwiggyDemo!2026" }),
      });
      const json = (await res.json()) as { ok: boolean; message?: string };
      if (json.ok) {
        router.push("/");
        router.refresh();
      } else {
        setError(json.message ?? "Demo login failed.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <header className="landing-wrap flex items-center justify-between py-5">
        <BrandMark />
        <Link href="/browse" className="text-sm font-bold text-spice">Restaurants →</Link>
      </header>
      <main className="landing-wrap">
        <section className="auth-intro">
          <h1>Food that<br/>fits <em>you.</em></h1>
          <p>Set your budget, diet and allergies once. Genie remembers them when you order.</p>
          <HeroBowl />
        </section>
        <section className="auth-form">
          <h2>{mode === "login" ? "Welcome back" : "Make Genie yours"}</h2>
          <p>{mode === "login" ? "Sign in to see your cart and orders." : "Set up your food preferences and delivery details."}</p>
          <div className="mb-5 flex rounded-full bg-surface-subtle p-1">
            <button
              type="button"
              onClick={() => setMode("login")}
              className={cn(
                "flex-1 rounded-full py-2 text-xs font-semibold transition-colors",
                mode === "login" ? "bg-white text-ink shadow-xs" : "text-ink-muted"
              )}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => setMode("signup")}
              className={cn(
                "flex-1 rounded-full py-2 text-xs font-semibold transition-colors",
                mode === "signup" ? "bg-white text-ink shadow-xs" : "text-ink-muted"
              )}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit} className="space-y-3.5">
            {mode === "signup" && (
              <label className="block text-xs font-medium text-ink">
                Full name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="Priya Kulkarni"
                  className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
                />
              </label>
            )}

            <label className="block text-xs font-medium text-ink">
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="you@example.com"
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              />
            </label>

            <label className="block text-xs font-medium text-ink">
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                placeholder="••••••••"
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
              />
            </label>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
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
                  <label className="block text-xs font-medium text-ink">
                    Default budget (₹)
                    <input
                      type="number"
                      min={100}
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink tabular-nums"
                    />
                  </label>
                </div>

                <label className="block text-xs font-medium text-ink">
                  Delivery address (optional)
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={`Default ${city} address`}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
                  />
                </label>

                <div>
                  <span className="block text-xs font-medium text-ink mb-1.5">Diet</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {DIETS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDiet(d)}
                        className={cn(
                          "rounded-xl border px-1.5 py-1.5 text-[11px] font-semibold",
                          diet === d
                            ? "border-cardamom bg-cardamom-soft text-cardamom"
                            : "border-border bg-canvas text-ink-muted"
                        )}
                      >
                        {dietLabel(d)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-ink mb-1.5">Allergens</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAllergen(a)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[11px] font-medium",
                          allergens.includes(a)
                            ? "border-spice bg-spice-soft text-spice font-semibold"
                            : "border-border bg-canvas text-ink-muted"
                        )}
                      >
                        {allergenLabel(a)}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && (
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-full bg-spice py-2.5 text-sm font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
            >
              {busy
                ? "Please wait..."
                : mode === "login"
                  ? "Sign in"
                  : "Create account"}
            </button>
          </form>

          <div className="mt-5 border-t border-border pt-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-cardamom" />
              Try a demo profile
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { label: "Aarav (Veg)", email: "aarav@twiggy.demo" },
                { label: "Meera (Jain)", email: "meera@twiggy.demo" },
                { label: "Karthik (NV)", email: "karthik@twiggy.demo" },
              ].map((d) => (
                <button
                  key={d.email}
                  type="button"
                  disabled={busy}
                  onClick={() => loginDemo(d.email)}
                  className="rounded-xl border border-border bg-canvas px-2 py-2 text-[11px] font-semibold text-ink hover:border-spice hover:text-spice"
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
      <footer className="text-center text-xs font-semibold text-ink-muted py-6">
        <Link href="/mcp-console" className="hover:text-spice">MCP &amp; Eval Console</Link>
      </footer>
    </div>
  );
}
