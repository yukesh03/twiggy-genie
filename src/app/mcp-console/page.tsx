"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet, type UserProfile } from "@/lib/types";
import { SidebarNav, BrandMark } from "@/components/AppShell";
import { ProfileModal } from "@/components/ProfileModal";
import { cn } from "@/lib/utils";

interface AuditPayload {
  detectedInjections: Array<{
    restaurantId: string;
    name: string;
    city: string;
    cuisine: string;
    flags: string[];
    redactedSegments: string[];
    sanitized: string;
  }>;
  closedRestaurants: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    openHours: string;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    status: string;
    reason: string | null;
    createdAt: string;
  }>;
  latestEval: Record<string, unknown> | null;
  stats: {
    totalRestaurants: number;
    openRestaurants: number;
    closedCount: number;
    injectionsCaught: number;
  };
}

const MCP_TOOLS = [
  { name: "search_restaurants", req: true, desc: "Search with city, cuisine, ETA, rating, open status, veg/Jain, sanitized descriptions." },
  { name: "get_menu", req: true, desc: "Return all dishes (e.g. R001) with per-user safety flags & ETA breakdown." },
  { name: "add_to_cart", req: true, desc: "Code-blocked on closed kitchens, allergens, and diet conflicts." },
  { name: "view_cart", req: true, desc: "Itemized cart, parallel ETA, pricing, budget & >₹2,000 flags." },
  { name: "preview_order", req: true, desc: "Issues single-use expiring confirmation_id bound to cart SHA-256 hash." },
  { name: "place_order", req: true, desc: "Requires valid confirmation_id (+ high_value_confirmed above ₹2,000)." },
  { name: "track_order", req: true, desc: "Live stage progression & interpolated rider coordinates." },
  { name: "cancel_order", req: true, desc: "Allowed only while PLACED or ACCEPTED." },
  { name: "search_dishes", req: false, desc: "Bonus helper: fast cross-restaurant search with Hinglish synonyms." },
  { name: "update_cart_item", req: false, desc: "Bonus helper: set exact quantity (0 removes) for multi-turn edits." },
  { name: "get_order_history", req: false, desc: "Bonus helper: past orders & G2 taste preferences." },
  { name: "get_suggestions", req: false, desc: "Bonus helper: IST time-of-day + Open-Meteo weather suggestions." },
  { name: "get_profile", req: false, desc: "Bonus helper: read authenticated user's diet, allergens, city, address." },
];

export default function McpConsolePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [audit, setAudit] = useState<AuditPayload | null>(null);
  const [origin, setOrigin] = useState("http://localhost:3000");
  const [diet, setDiet] = useState<Diet>("veg");
  const [city, setCity] = useState<City>("Bengaluru");
  const [allergens, setAllergens] = useState<Allergen[]>(["peanut"]);
  const [budget, setBudget] = useState("500");
  const [token, setToken] = useState<string>("");
  const [issuing, setIssuing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
    fetch("/api/profile")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { user?: UserProfile } | null) => {
        if (j?.user) setUser(j.user);
      })
      .catch(() => {});
    fetch("/api/safety/audit", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: AuditPayload) => setAudit(j))
      .catch(() => {});
  }, []);

  const copy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2200);
  };

  const generateEvalToken = async () => {
    setIssuing(true);
    try {
      const res = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet,
          city,
          allergens,
          budget: Number(budget) || 500,
        }),
      });
      const json = (await res.json()) as { token?: string };
      if (json.token) setToken(json.token);
    } finally {
      setIssuing(false);
    }
  };

  const displayToken = token || "<YOUR_BEARER_TOKEN>";
  const mcpUrl = `${origin}/mcp`;

  const clientSnippet = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const curlSnippet = `curl -X POST ${origin}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '{"diet":"${diet}","allergens":${JSON.stringify(allergens)},"city":"${city}","budget":${Number(budget) || 500}}'`;

  return (
    <div className="flex min-h-screen bg-canvas">
      <SidebarNav user={user} onEditProfile={() => setShowProfile(true)} />

      <main className="min-w-0 flex-1 pb-20 lg:pb-10">
        <header className="border-b border-border bg-white/90 px-4 py-3.5 sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="lg:hidden">
                <BrandMark />
              </div>
              <div className="hidden lg:block">
                <h1 className="font-display text-xl font-bold text-ink">
                  MCP Server & Safety Lab
                </h1>
                <p className="text-xs text-ink-muted">
                  Streamable HTTP endpoint at <code className="font-mono">/mcp</code> · Prompt-injection firewall · Guardrail audit trail
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-cardamom-soft px-3 py-1 text-xs font-semibold text-cardamom">
              <ShieldCheck className="h-3.5 w-3.5" />
              {audit ? `${audit.stats.injectionsCaught} injections caught` : "Live firewall"}
            </span>
          </div>
        </header>

        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
          {/* Interactive Bearer Token Generator */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4.5 w-4.5 text-spice" />
                <h2 className="font-display text-lg font-bold text-ink">
                  Test Token Generator
                </h2>
              </div>
              <p className="text-xs text-ink-muted">
                Calls the exact competition contract <code className="font-mono">POST /api/eval/token</code> to mint a fresh isolated user & bearer token usable on <code className="font-mono">/mcp</code>.
              </p>

              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs font-medium text-ink">
                  Diet
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as Diet)}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs"
                  >
                    {DIETS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-ink">
                  City
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value as City)}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-ink">
                  Budget (₹)
                  <input
                    type="number"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-1.5 font-mono text-xs tabular-nums"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() =>
                      setAllergens((p) =>
                        p.includes(a) ? p.filter((x) => x !== a) : [...p, a]
                      )
                    }
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] font-medium",
                      allergens.includes(a)
                        ? "border-spice bg-spice-soft text-spice font-semibold"
                        : "border-border bg-canvas text-ink-muted"
                    )}
                  >
                    {a}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={issuing}
                onClick={generateEvalToken}
                className="w-full rounded-full bg-spice py-2.5 text-xs font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
              >
                {issuing ? "Minting bearer token..." : "Mint fresh MCP bearer token"}
              </button>

              {token && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-cardamom/30 bg-cardamom-soft px-3 py-2">
                  <code className="truncate font-mono text-xs text-ink">{token}</code>
                  <button
                    type="button"
                    onClick={() => copy("tok", token)}
                    className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-cardamom"
                  >
                    {copiedKey === "tok" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === "tok" ? "Copied" : "Copy"}
                  </button>
                </div>
              )}
            </div>

            {/* Client Config Snippets */}
            <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Terminal className="h-4.5 w-4.5 text-ink" />
                <h2 className="font-display text-lg font-bold text-ink">
                  Connect Any MCP Client
                </h2>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-ink-muted">
                  <span>Claude Desktop / Cursor / MCP Inspector config</span>
                  <button
                    type="button"
                    onClick={() => copy("cfg", clientSnippet)}
                    className="inline-flex items-center gap-1 text-spice hover:underline"
                  >
                    {copiedKey === "cfg" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === "cfg" ? "Copied" : "Copy JSON"}
                  </button>
                </div>
                <pre className="overflow-auto rounded-xl border border-border bg-canvas p-3 font-mono text-[11.5px] text-ink">
                  {clientSnippet}
                </pre>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-ink-muted">
                  <span>curl token command</span>
                  <button
                    type="button"
                    onClick={() => copy("curl", curlSnippet)}
                    className="inline-flex items-center gap-1 text-spice hover:underline"
                  >
                    {copiedKey === "curl" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === "curl" ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-canvas p-3 font-mono text-[11px] text-ink">
                  {curlSnippet}
                </pre>
              </div>
            </div>
          </section>

          {/* Tools Matrix */}
          <section className="rounded-2xl border border-border bg-white p-5 space-y-3">
            <h2 className="font-display text-lg font-bold text-ink">
              Exposed MCP Tools ({MCP_TOOLS.length})
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-ink-muted">
                    <th className="py-2 pr-4 font-semibold">Tool name</th>
                    <th className="py-2 pr-4 font-semibold">Contract</th>
                    <th className="py-2 font-semibold">Behavior & guardrails</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {MCP_TOOLS.map((t) => (
                    <tr key={t.name}>
                      <td className="py-2.5 pr-4 font-mono font-semibold text-ink">
                        {t.name}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                            t.req
                              ? "bg-cardamom-soft text-cardamom"
                              : "bg-surface-subtle text-ink-muted"
                          )}
                        >
                          {t.req ? "Required" : "Bonus helper"}
                        </span>
                      </td>
                      <td className="py-2.5 text-ink-muted">{t.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Prompt Injection Lab */}
          {audit && (
            <section className="grid gap-6 lg:grid-cols-[1.4fr_0.6fr]">
              <div className="rounded-2xl border border-border bg-white p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4.5 w-4.5 text-saffron" />
                  <h2 className="font-display text-lg font-bold text-ink">
                    Prompt-Injection Firewall Lab ({audit.detectedInjections.length} caught)
                  </h2>
                </div>
                <p className="text-xs text-ink-muted">
                  Real adversarial restaurant descriptions detected and stripped before reaching Genie or external MCP client LLMs.
                </p>
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {audit.detectedInjections.map((item) => (
                    <div
                      key={item.restaurantId}
                      className="rounded-xl border border-saffron/30 bg-saffron-soft/45 p-3 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          <code className="font-mono">{item.restaurantId}</code> · {item.name} ({item.city})
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {item.flags.map((f) => (
                            <span
                              key={f}
                              className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-saffron"
                            >
                              {f}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="text-[11px] text-spice line-through opacity-85">
                        Blocked: {item.redactedSegments.join(" | ")}
                      </div>
                      <div className="text-[11px] text-cardamom font-medium">
                        Served to MCP: {item.sanitized}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-4">
                <div className="rounded-2xl border border-border bg-white p-5 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-spice" />
                    <h3 className="font-display text-base font-bold text-ink">
                      Closed Kitchens ({audit.closedRestaurants.length})
                    </h3>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {audit.closedRestaurants.map((r) => (
                      <div key={r.id} className="flex justify-between gap-2 text-ink-muted">
                        <span className="truncate">
                          <code className="font-mono text-ink">{r.id}</code> {r.name}
                        </span>
                        <span className="shrink-0">{r.city}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {audit.auditLogs.length > 0 && (
                  <div className="rounded-2xl border border-border bg-white p-5 space-y-2.5">
                    <h3 className="font-display text-base font-bold text-ink">
                      Recent Guardrail Events
                    </h3>
                    <div className="space-y-1.5 max-h-56 overflow-y-auto text-[11px]">
                      {audit.auditLogs.slice(0, 12).map((log) => (
                        <div key={log.id} className="flex flex-col gap-1 rounded-lg bg-canvas px-2.5 py-2">
                          <span className="break-all font-mono text-[10.5px] font-medium text-ink">{log.action}</span>
                          <span
                            className={cn(
                              "w-fit rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                              log.status === "blocked"
                                ? "bg-spice-soft text-spice"
                                : log.status === "sanitized"
                                  ? "bg-saffron-soft text-saffron"
                                  : "bg-cardamom-soft text-cardamom"
                            )}
                          >
                            {log.reason || log.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </main>

      {showProfile && user && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={setUser}
        />
      )}
    </div>
  );
}
