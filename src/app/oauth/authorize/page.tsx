"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import type { UserProfile } from "@/lib/types";
import { allergenLabel, dietLabel } from "@/lib/guardrails";
import { BrandMark } from "@/components/AppShell";

function AuthorizeInner() {
  const sp = useSearchParams();
  const clientId = sp.get("client_id") || "external-mcp-client";
  const redirectUri = sp.get("redirect_uri") || "";
  const state = sp.get("state") || "";
  const codeChallenge = sp.get("code_challenge") || "";
  const codeChallengeMethod = sp.get("code_challenge_method") || "";

  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { user?: UserProfile } | null) => {
        if (j?.user) setUser(j.user);
      })
      .finally(() => setLoading(false));
  }, []);

  const signInDemo = async (email: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "TwiggyDemo!2026" }),
      });
      const json = (await res.json()) as { ok: boolean; user?: UserProfile; message?: string };
      if (json.ok && json.user) setUser(json.user);
      else setError(json.message ?? "Sign in failed.");
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (!redirectUri) {
      setError("Missing redirect_uri in OAuth request.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/oauth/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          redirect_uri: redirectUri,
          state: state || undefined,
          code_challenge: codeChallenge || undefined,
          code_challenge_method: codeChallengeMethod || undefined,
        }),
      });
      const json = (await res.json()) as { ok: boolean; redirect_to?: string; message?: string };
      if (json.ok && json.redirect_to) {
        window.location.href = json.redirect_to;
      } else {
        setError(json.message ?? "Could not authorize client.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="approval-page min-h-screen bg-canvas flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md rounded-3xl border border-border bg-white p-6 shadow-sm space-y-5">
        <BrandMark />

        <div>
          <h1 className="font-display text-2xl font-bold text-ink">
            Connect AI Assistant
          </h1>
          <p className="mt-1 text-xs text-ink-muted">
            This assistant can see your profile, browse menus, manage your cart, and place, track or cancel orders. Only connect an assistant you trust.
          </p>
        </div>

        <div className="rounded-2xl border border-cardamom/25 bg-cardamom-soft/60 p-3.5 text-xs space-y-1.5 text-ink">
          <div className="flex items-center gap-1.5 font-semibold text-cardamom">
            <ShieldCheck className="h-4 w-4" /> Order checks
          </div>
          <p className="text-[11.5px] text-ink-muted">
            Twiggy checks diet, allergens and kitchen availability. Each order needs a preview ID. Orders above ₹2,000 need an extra confirmation.
          </p>
        </div>

        {loading ? (
          <p className="text-xs text-ink-muted">Checking session...</p>
        ) : user ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-border bg-canvas p-3.5 text-xs space-y-1">
              <div className="font-semibold text-ink">{user.name}</div>
              <div className="text-ink-muted">
                {user.city} · {dietLabel(user.diet)} · ₹{user.budget} cap
              </div>
              {user.allergens.length > 0 && (
                <div className="text-spice font-medium">
                  Blocked allergens: {user.allergens.map(allergenLabel).join(", ")}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={approve}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-spice py-2.5 text-sm font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {busy ? "Connecting..." : "Allow MCP access"}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="text-xs font-semibold text-ink-muted">
              Select a demo account to review access. For your own account, sign in to Twiggy in another tab and reload this page.
            </div>
            <div className="grid grid-cols-1 gap-2">
              {[
                { label: "Aarav Nair (Veg · No Peanut · Bengaluru)", email: "aarav@twiggy.demo" },
                { label: "Meera Shah (Jain · No Gluten · Mumbai)", email: "meera@twiggy.demo" },
                { label: "Karthik Sundaram (Non-veg · No Shellfish · Chennai)", email: "karthik@twiggy.demo" },
              ].map((d) => (
                <button
                  key={d.email}
                  type="button"
                  disabled={busy}
                  onClick={() => signInDemo(d.email)}
                  className="rounded-xl border border-border bg-canvas px-3 py-2.5 text-left text-xs font-semibold text-ink hover:border-spice"
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p className="rounded-xl bg-spice-soft px-3 py-2 text-xs font-medium text-spice">
            {error}
          </p>
        )}

        {redirectUri && (
          <p className="break-all font-mono text-[10.5px] text-ink-muted">
            Callback: {redirectUri}
          </p>
        )}
      </div>
    </div>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas p-8 text-sm text-ink-muted">Loading...</div>}>
      <AuthorizeInner />
    </Suspense>
  );
}
