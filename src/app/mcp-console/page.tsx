"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import {
  ALLERGENS,
  CITIES,
  DIETS,
  type Allergen,
  type City,
  type Diet,
  type UserProfile,
} from "@/lib/types";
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
  stats: {
    totalRestaurants: number;
    openRestaurants: number;
    closedCount: number;
    injectionsCaught: number;
  };
}

interface TestResult {
  ok: boolean;
  latencyMs?: number;
  toolCount?: number;
  tools?: string[];
  profile?: { name: string; city: string; diet: string; allergens: string[] };
  message?: string;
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
  { name: "get_restaurant", req: false, desc: "Get full sanitized restaurant details and its complete evaluated menu." },
  { name: "get_cart", req: false, desc: "View current cart, pricing, ETA, and guardrail status." },
  { name: "clear_cart", req: false, desc: "Empty the cart and clear any unused preview confirmation ID." },
  { name: "get_saved_addresses", req: false, desc: "List locked saved delivery addresses and coordinates." },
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
  const [tab, setTab] = useState<"easy" | "advanced">("easy");
  const [diet, setDiet] = useState<Diet>("veg");
  const [city, setCity] = useState<City>("Bengaluru");
  const [allergens, setAllergens] = useState<Allergen[]>(["peanut"]);
  const [budget, setBudget] = useState("500");
  const [token, setToken] = useState<string>("");
  const [issuing, setIssuing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
    fetch("/api/profile")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { user?: UserProfile } | null) => {
        if (j?.user) {
          setUser(j.user);
          setDiet(j.user.diet);
          setCity(j.user.city);
          setAllergens(j.user.allergens);
          setBudget(String(j.user.budget));
        }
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

  const generateLinkToken = async () => {
    setIssuing(true);
    setTestResult(null);
    try {
      // If signed in and on Easy tab, mint a token tied to the user's real account;
      // otherwise mint an isolated eval token matching the chosen safety profile.
      const res =
        user && tab === "easy"
          ? await fetch("/api/profile", { method: "POST" })
          : await fetch("/api/eval/token", {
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

  const runLiveTest = async () => {
    if (!token) {
      await generateLinkToken();
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const targetUrl = `${origin}/mcp/${token}`;
      const res = await fetch("/api/mcp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetUrl }),
      });
      const json = (await res.json()) as TestResult;
      setTestResult(json);
    } finally {
      setTesting(false);
    }
  };

  const oauthMcpUrl = `${origin}/mcp`;
  const personalUrl = token ? `${origin}/mcp/${token}` : `${origin}/mcp/<YOUR_TOKEN>`;
  const cursorConfigBase64 =
    typeof window !== "undefined" && token
      ? window.btoa(JSON.stringify({ url: personalUrl }))
      : "";
  const cursorDeeplink = cursorConfigBase64
    ? `cursor://anysphere.cursor-deeplink/mcp/install?name=twiggy-genie&config=${encodeURIComponent(cursorConfigBase64)}`
    : "#";

  const claudeCliCmd = `claude mcp add --transport http twiggy-genie "${personalUrl}"`;
  const mcpRemoteSnippet = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          command: "npx",
          args: ["-y", "mcp-remote", personalUrl],
        },
      },
    },
    null,
    2
  );
  const bearerSnippet = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: oauthMcpUrl,
          headers: {
            Authorization: `Bearer ${token || "<YOUR_BEARER_TOKEN>"}`,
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
                  MCP & evaluation console
                </h1>
                <p className="text-xs text-ink-muted">
                  Connect an assistant, test the API or inspect the safety checks.
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-cardamom-soft px-3 py-1 text-xs font-semibold text-cardamom">
              <ShieldCheck className="h-3.5 w-3.5" />
              {audit ? `${audit.stats.injectionsCaught} injections caught` : "Live firewall"}
            </span>
          </div>
        </header>

        <div className="console-page mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
          <section className="console-hero">
            <div>
              <span className="flex items-center gap-2 text-xs font-semibold"><Terminal size={17}/> Streamable HTTP</span>
              <h2>Connect with OAuth</h2>
              <p>Use the plain MCP URL in Claude or ChatGPT. Approve access in Twiggy Genie using your signed-in account.</p>
            </div>
            <button type="button" onClick={() => copy("endpoint", oauthMcpUrl)}>
              <code>{oauthMcpUrl}</code>
              {copiedKey === "endpoint" ? <Check size={18}/> : <Copy size={18}/>}
              <span>{copiedKey === "endpoint" ? "Copied" : "Copy"}</span>
            </button>
          </section>
          {/* Mode Tabs */}
          <div className="flex w-fit max-w-full rounded-full border border-border bg-white p-1">
            <button
              type="button"
              onClick={() => setTab("easy")}
              className={cn(
                "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
                tab === "easy" ? "bg-spice text-white" : "text-ink-muted hover:text-ink"
              )}
            >
              Link setup
            </button>
            <button
              type="button"
              onClick={() => setTab("advanced")}
              className={cn(
                "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
                tab === "advanced" ? "bg-spice text-white" : "text-ink-muted hover:text-ink"
              )}
            >
              Eval API & JSON Config
            </button>
          </div>

          {token && (
            <p role="status" className="text-xs font-semibold text-ink-muted">Both tabs show the last token generated here. Switching tabs keeps its original account. Use Test connection to check the linked profile.</p>
          )}
          {tab === "easy" ? (
            <section className="grid items-start gap-5 lg:grid-cols-2">
              {/* Step 1: One-Link Personal URL */}
              <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Link2 className="h-4.5 w-4.5 text-spice" />
                  <h2 className="font-display text-lg font-bold text-ink">
                    Connect by link
                  </h2>
                </div>

                <p className="text-xs leading-relaxed text-ink-muted">
                  {user ? (
                    <>A new personal link uses <strong>{user.name}</strong>’s {user.city} account, diet and cart. Only paste it into a trusted assistant.</>
                  ) : (
                    <>You’re signed out. This creates a separate test profile. <Link href="/login" className="font-bold text-spice underline">Sign in</Link> to create a link for your own cart.</>
                  )}
                </p>

                {!user && (
                  <div className="grid grid-cols-3 gap-2">
                    <select aria-label="Test profile diet"
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as Diet)}
                      className="rounded-xl border border-border bg-canvas px-2 py-1.5 text-xs"
                    >
                      {DIETS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                    <select aria-label="Test profile city"
                      value={city}
                      onChange={(e) => setCity(e.target.value as City)}
                      className="rounded-xl border border-border bg-canvas px-2 py-1.5 text-xs"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <input aria-label="Test profile budget"
                      type="number"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="rounded-xl border border-border bg-canvas px-2 py-1.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={issuing}
                    onClick={generateLinkToken}
                    className="flex-1 rounded-full bg-spice px-4 py-2.5 text-xs font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
                  >
                    {issuing
                      ? "Creating your link..."
                      : user
                        ? token ? "Generate a new personal link" : "Generate personal MCP link"
                        : "Generate test MCP link"}
                  </button>
                  {token && (
                    <button
                      type="button"
                      disabled={testing}
                      onClick={runLiveTest}
                      className="inline-flex items-center gap-1.5 rounded-full border border-cardamom/30 bg-cardamom-soft px-4 py-2.5 text-xs font-semibold text-cardamom hover:bg-cardamom hover:text-white disabled:opacity-50"
                    >
                      {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      Test connection
                    </button>
                  )}
                </div>

                {token && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-cardamom/30 bg-cardamom-soft px-3 py-2.5">
                      <code className="truncate font-mono text-xs font-medium text-ink">
                        {personalUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => copy("purl", personalUrl)}
                        className="shrink-0 inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-cardamom"
                      >
                        {copiedKey === "purl" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === "purl" ? "Copied" : "Copy link"}
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <a
                        href={cursorDeeplink}
                        className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink/90"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        One-click Add to Cursor
                      </a>
                      <button
                        type="button"
                        onClick={() => copy("cli", claudeCliCmd)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-canvas px-4 py-2 text-xs font-semibold text-ink hover:border-spice"
                      >
                        {copiedKey === "cli" ? <Check className="h-3.5 w-3.5 text-cardamom" /> : <Terminal className="h-3.5 w-3.5" />}
                        {copiedKey === "cli" ? "Copied CLI command" : "Copy Claude CLI command"}
                      </button>
                    </div>

                    <p className="text-[11px] text-ink-muted">
                      Keep this link private. Anyone with the link can use the linked account. Generating a new link does not revoke older links.
                    </p>
                  </div>
                )}

                {testResult && (
                  <div
                    className={cn(
                      "rounded-xl border px-3.5 py-2.5 text-xs space-y-1",
                      testResult.ok
                        ? "border-cardamom/30 bg-cardamom-soft text-cardamom"
                        : "border-spice/30 bg-spice-soft text-spice"
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      {testResult.ok ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <XCircle className="h-4 w-4" />
                      )}
                      {testResult.ok
                        ? `Connected over HTTP MCP! ${testResult.toolCount} tools live (${testResult.latencyMs} ms)`
                        : `Connection failed: ${testResult.message}`}
                    </div>
                    {testResult.profile && (
                      <div className="text-[11px] text-ink">
                        Authenticated as <strong>{testResult.profile.name}</strong> ({testResult.profile.city} · {testResult.profile.diet})
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Step 2: Client Guides */}
              <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
                <h2 className="font-display text-lg font-bold text-ink">
                  Client setup
                </h2>

                <div className="space-y-2.5 text-xs">
                  <div className="rounded-xl border border-border bg-canvas p-3 space-y-1">
                    <div className="font-semibold text-ink">Claude.ai & ChatGPT · OAuth</div>
                    <p className="text-ink-muted">
                      Settings → Connectors / MCP → paste <code className="font-mono text-ink">{oauthMcpUrl}</code>. OAuth 2.1 + PKCE auto-discovers <code className="font-mono">/.well-known/oauth-protected-resource</code> and opens Twiggy&apos;s approval popup. <em>(Requires a public HTTPS URL like Vercel — localhost URLs only work with local desktop clients.)</em>
                    </p>
                    <button
                      type="button"
                      onClick={() => copy("oauth", oauthMcpUrl)}
                      className="inline-flex items-center gap-1 font-semibold text-spice hover:underline pt-0.5"
                    >
                      {copiedKey === "oauth" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedKey === "oauth" ? "Copied /mcp URL" : "Copy plain /mcp URL"}
                    </button>
                  </div>

                  <details open className="rounded-xl border border-border bg-canvas p-3 space-y-2">
                    <summary className="font-semibold text-ink">Claude Desktop (local <code className="font-mono">mcp-remote</code> bridge)</summary>
                    <p className="text-ink-muted">
                      Older Claude Desktop builds require <code className="font-mono">stdio</code>, so use this zero-header <code className="font-mono">mcp-remote</code> bridge with your personal link:
                    </p>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] font-medium text-ink-muted">MCP Remote Bridge JSON</span>
                      <button
                        type="button"
                        onClick={() => copy("mcp-remote", mcpRemoteSnippet)}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-2.5 py-1 text-[11px] font-semibold text-spice hover:border-spice hover:bg-spice-soft"
                      >
                        {copiedKey === "mcp-remote" ? (
                          <Check className="h-3 w-3 text-cardamom" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedKey === "mcp-remote" ? "Copied MCP" : "Copy MCP"}
                      </button>
                    </div>
                    <pre className="overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-white p-2.5 font-mono text-[10.5px] text-ink">
                      {mcpRemoteSnippet}
                    </pre>
                  </details>

                  <div className="rounded-xl border border-border bg-canvas p-3 space-y-1">
                    <div className="font-semibold text-ink">Cursor / Windsurf / MCP Inspector</div>
                    <p className="text-ink-muted">
                      Click <strong>One-click Add to Cursor</strong> after generating your link, or paste your personal URL into MCP Inspector (<code className="font-mono">npx @modelcontextprotocol/inspector</code>) with transport <strong>Streamable HTTP</strong>.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          ) : (
            <section className="grid items-start gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4.5 w-4.5 text-spice" />
                  <h2 className="font-display text-lg font-bold text-ink">
                    Eval Token Generator (<code className="font-mono text-sm">POST /api/eval/token</code>)
                  </h2>
                </div>
                <p className="text-xs text-ink-muted">Each new token belongs to a fresh test profile with its own cart and orders.</p>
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
                    <select aria-label="Test profile city"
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
                    <input aria-label="Test profile budget"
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
                  onClick={generateLinkToken}
                  className="w-full rounded-full bg-spice py-2.5 text-xs font-semibold text-white hover:bg-spice-dark disabled:opacity-50"
                >
                  {issuing ? "Minting bearer token..." : "Mint fresh eval bearer token"}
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

              <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
                <h2 className="font-display text-lg font-bold text-ink">
                  Standard Bearer Header Config & curl
                </h2>
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-ink-muted">
                    <span>Authorization header JSON</span>
                    <button
                      type="button"
                      onClick={() => copy("cfg", bearerSnippet)}
                      className="inline-flex items-center gap-1 text-spice hover:underline"
                    >
                      {copiedKey === "cfg" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      Copy JSON
                    </button>
                  </div>
                  <pre className="overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-canvas p-3 font-mono text-[11px] text-ink">
                    {bearerSnippet}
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
                      Copy
                    </button>
                  </div>
                  <pre className="overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border bg-canvas p-3 font-mono text-[11px] text-ink">
                    {curlSnippet}
                  </pre>
                </div>
              </div>
            </section>
          )}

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
                            "whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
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
