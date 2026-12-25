"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  CloudRain,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Sun,
  X,
} from "lucide-react";
import type {
  CartView,
  EvaluatedDish,
  OrderView,
  PreviewOrderResult,
  SafeRestaurant,
  UserProfile,
} from "@/lib/types";
import type { WeatherContext } from "@/lib/suggestions";
import type { PreferenceSummary } from "@/lib/preferences";
import { allergenLabel, dietLabel } from "@/lib/guardrails";
import { SidebarNav, BrandMark } from "./AppShell";
import { CartPanel } from "./CartPanel";
import { ToolTraceCard } from "./ToolTraceCard";
import { MarkdownText } from "./MarkdownText";
import { DishCard } from "./DishCard";
import { PreviewReceipt } from "./PreviewReceipt";
import { LiveOrderTracker } from "./LiveOrderTracker";
import { VoiceMicButton, VoiceOutputToggle, speakText } from "./VoiceControls";
import { ProfileModal } from "./ProfileModal";

interface DemoPreset {
  email: string;
  password: string;
  label: string;
  badge: string;
  detail: string;
}

const DEMO_PRESETS: DemoPreset[] = [
  {
    email: "aarav@twiggy.demo",
    password: "TwiggyDemo!2026",
    label: "Aarav Nair",
    badge: "Veg · No Peanut",
    detail: "Bengaluru · ₹450 budget · Has past order memory",
  },
  {
    email: "meera@twiggy.demo",
    password: "TwiggyDemo!2026",
    label: "Meera Shah",
    badge: "Jain · No Gluten",
    detail: "Mumbai · ₹600 budget",
  },
  {
    email: "karthik@twiggy.demo",
    password: "TwiggyDemo!2026",
    label: "Karthik Sundaram",
    badge: "Non-veg · No Shellfish",
    detail: "Chennai · ₹700 budget",
  },
];

export function GenieWorkspace({
  initialUser,
  llmConfigured,
  llmProviderName,
  llmKeyWarning,
}: {
  initialUser: UserProfile | null;
  llmConfigured: boolean;
  llmProviderName: string;
  llmKeyWarning?: string;
}) {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(initialUser);
  const [cart, setCart] = useState<CartView | null>(null);
  const [weather, setWeather] = useState<WeatherContext | null>(null);
  const [preferences, setPreferences] = useState<PreferenceSummary | null>(null);
  const [quickPrompts, setQuickPrompts] = useState<string[]>([]);
  const [suggestedDishes, setSuggestedDishes] = useState<EvaluatedDish[]>([]);
  const [activePreview, setActivePreview] = useState<PreviewOrderResult | null>(null);
  const [placedOrderIds, setPlacedOrderIds] = useState<Record<string, boolean>>({});
  const [input, setInput] = useState("");
  const [voiceOut, setVoiceOut] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [busyCart, setBusyCart] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [demoLoadingEmail, setDemoLoadingEmail] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/chat" }),
    []
  );

  const { messages, sendMessage, status, setMessages, error, clearError } = useChat({
    transport,
  });

  const isStreaming = status === "streaming" || status === "submitted";

  const refreshCart = useCallback(async () => {
    if (!user) return;
    const res = await fetch("/api/cart", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as { ok: boolean; cart?: CartView };
      if (json.ok && json.cart) setCart(json.cart);
    }
  }, [user]);

  const refreshSuggestions = useCallback(async () => {
    const cityParam = user ? "" : "?city=Bengaluru";
    const res = await fetch(`/api/suggestions${cityParam}`, { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as {
        weather?: WeatherContext;
        dishes?: EvaluatedDish[];
        quickPrompts?: string[];
        preferences?: PreferenceSummary | null;
      };
      if (json.weather) setWeather(json.weather);
      if (json.dishes) setSuggestedDishes(json.dishes);
      if (json.quickPrompts) setQuickPrompts(json.quickPrompts);
      if (json.preferences !== undefined) setPreferences(json.preferences);
    }
  }, [user]);

  useEffect(() => {
    void refreshSuggestions();
    if (user) void refreshCart();
  }, [user, refreshSuggestions, refreshCart]);

  // Refresh cart whenever a streamed assistant turn completes
  useEffect(() => {
    if (status === "ready" && user) {
      void refreshCart();
      // Optionally read latest assistant message aloud (Bonus Voice Out)
      if (voiceOut && messages.length > 0) {
        const last = messages[messages.length - 1];
        if (last.role === "assistant" && last.id !== lastSpokenIdRef.current) {
          lastSpokenIdRef.current = last.id;
          const text = last.parts
            .filter((p): p is { type: "text"; text: string } => p.type === "text")
            .map((p) => p.text)
            .join(" ");
          if (text) speakText(text);
        }
      }
    }
  }, [status, user, refreshCart, voiceOut, messages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, status]);

  const handleDemoLogin = async (preset: DemoPreset) => {
    setDemoLoadingEmail(preset.email);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: preset.email, password: preset.password }),
      });
      const json = (await res.json()) as { ok: boolean; user?: UserProfile; message?: string };
      if (json.ok && json.user) {
        setUser(json.user);
        setMessages([]);
        setActivePreview(null);
        router.refresh();
      } else {
        showToast("err", json.message ?? "Demo login failed.");
      }
    } finally {
      setDemoLoadingEmail(null);
    }
  };

  const handleSendText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    void sendMessage({ text: trimmed });
  };

  const handleAddDishDirect = async (dish: EvaluatedDish) => {
    setBusyCart(true);
    try {
      const res = await fetch("/api/cart/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: dish.id, quantity: 1 }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        cart?: CartView;
        code?: string;
        message?: string;
      };
      if (json.ok && json.cart) {
        setCart(json.cart);
        setActivePreview(null);
        showToast("ok", `Added ${dish.name} to cart.`);
      } else if (json.code === "DIFFERENT_RESTAURANT") {
        const swap = window.confirm(`${json.message}\n\nClear cart and switch restaurant?`);
        if (swap) {
          const r2 = await fetch("/api/cart/items", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ dish_id: dish.id, quantity: 1, replace_cart: true }),
          });
          const j2 = (await r2.json()) as { ok: boolean; cart?: CartView };
          if (j2.ok && j2.cart) {
            setCart(j2.cart);
            setActivePreview(null);
            showToast("ok", `Switched cart and added ${dish.name}.`);
          }
        }
      } else {
        showToast("err", json.message ?? "Blocked by safety guardrail.");
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setBusyCart(true);
    try {
      const res = await fetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: qty }),
      });
      const json = (await res.json()) as { ok: boolean; cart?: CartView; message?: string };
      if (json.ok && json.cart) {
        setCart(json.cart);
        setActivePreview(null);
      } else {
        showToast("err", json.message ?? "Could not update quantity.");
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handleClearCart = async () => {
    setBusyCart(true);
    try {
      const res = await fetch("/api/cart", { method: "DELETE" });
      const json = (await res.json()) as { ok: boolean; cart?: CartView };
      if (json.ok && json.cart) {
        setCart(json.cart);
        setActivePreview(null);
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handlePreviewOrder = async () => {
    setBusyCart(true);
    try {
      const res = await fetch("/api/orders/preview", { method: "POST" });
      const json = (await res.json()) as PreviewOrderResult & { ok: boolean; message?: string };
      if (json.ok) {
        setActivePreview(json);
      } else {
        showToast("err", json.message ?? "Preview failed.");
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handleConfirmOrder = async (preview: PreviewOrderResult) => {
    if (preview.guardrails.requires_high_value_reconfirm) {
      const ok = window.confirm(
        `High-value order check:\nTotal is ₹${preview.pricing.total} (above ₹${preview.guardrails.high_value_threshold}).\n\nConfirm placing this order to ${preview.delivery_address}?`
      );
      if (!ok) return;
    }
    setBusyCart(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: preview.guardrails.requires_high_value_reconfirm,
        }),
      });
      const json = (await res.json()) as { ok: boolean; order?: OrderView; message?: string };
      if (json.ok && json.order) {
        setPlacedOrderIds((p) => ({ ...p, [preview.confirmation_id]: true }));
        setActivePreview(null);
        await refreshCart();
        showToast("ok", `Order ${json.order.id} placed!`);
        router.push(`/orders?highlight=${encodeURIComponent(json.order.id)}`);
      } else {
        showToast("err", json.message ?? "Order rejected.");
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handleCreateGroup = async () => {
    const res = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: `${user?.name ?? "Twiggy"}'s Group Order`,
        restaurant_id: cart?.restaurant?.id,
      }),
    });
    const json = (await res.json()) as { ok: boolean; group?: { code: string }; message?: string };
    if (json.ok && json.group) {
      router.push(`/group/${json.group.code}`);
    } else {
      showToast("err", json.message ?? "Could not start group order.");
    }
  };

  // Unauthenticated Welcome / Incognito Quick-Start View
  if (!user) {
    return (
      <div className="min-h-screen bg-canvas">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <BrandMark />
          <div className="flex items-center gap-3">
            <Link
              href="/browse"
              className="hidden text-sm font-medium text-ink-muted hover:text-ink sm:inline"
            >
              Browse 120 kitchens
            </Link>
            <Link
              href="/mcp-console"
              className="hidden text-sm font-medium text-ink-muted hover:text-ink sm:inline"
            >
              MCP & Safety
            </Link>
            <Link
              href="/login"
              className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink/90"
            >
              Sign in / Sign up
            </Link>
          </div>
        </header>

        <main className="mx-auto grid max-w-6xl gap-10 px-6 py-10 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:py-16">
          <div className="space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-cardamom/25 bg-cardamom-soft px-3 py-1 text-xs font-semibold text-cardamom">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Live MCP Server at /mcp · 120 Restaurants · 3,000 Dishes
            </div>

            <h1 className="font-display text-4xl font-extrabold leading-[1.08] tracking-tight text-ink sm:text-5xl">
              Order food from any AI assistant, safely every time.
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-ink-muted">
              Twiggy Genie exposes a Streamable HTTP MCP server and a streaming web concierge with diet, allergen, ₹2,000 re-confirmation, single-use confirmation ID, and prompt-injection guardrails enforced directly in code.
            </p>

            <div className="space-y-2.5 pt-2">
              <div className="text-xs font-semibold text-ink-muted">
                Jump right in with a pre-seeded safety profile:
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {DEMO_PRESETS.map((preset) => (
                  <button
                    key={preset.email}
                    type="button"
                    disabled={demoLoadingEmail !== null}
                    onClick={() => handleDemoLogin(preset)}
                    className="group flex flex-col justify-between rounded-2xl border border-border bg-white p-3.5 text-left transition-colors hover:border-spice"
                  >
                    <div>
                      <div className="font-semibold text-sm text-ink group-hover:text-spice">
                        {demoLoadingEmail === preset.email ? "Signing in..." : preset.label}
                      </div>
                      <div className="mt-1 inline-block rounded-full bg-cardamom-soft px-2 py-0.5 text-[10.5px] font-semibold text-cardamom">
                        {preset.badge}
                      </div>
                      <div className="mt-1.5 text-[11px] leading-snug text-ink-muted">
                        {preset.detail}
                      </div>
                    </div>
                    <div className="mt-3 flex items-center gap-1 text-xs font-semibold text-spice">
                      Launch <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                href="/login?tab=signup"
                className="inline-flex items-center gap-1.5 rounded-full bg-spice px-5 py-2.5 text-sm font-semibold text-white hover:bg-spice-dark"
              >
                Create custom account
              </Link>
              <Link
                href="/mcp-console"
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:bg-surface-subtle"
              >
                Inspect MCP & Injection Lab
              </Link>
            </div>
          </div>

          {/* Right: Signature Preview Ticket Showcase */}
          <div className="flex flex-col items-center">
            <div className="w-full max-w-sm">
              <div className="mb-3 flex items-center justify-between rounded-2xl border border-border bg-white px-4 py-3 text-xs">
                <span className="font-medium text-ink">
                  “spicy under ₹300 in 30 min, no peanuts”
                </span>
                <span className="rounded-full bg-spice-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-spice">
                  MCP
                </span>
              </div>
              <PreviewReceipt
                preview={{
                  confirmation_id: "cfm_a8f31c920d4b",
                  expires_at: new Date(Date.now() + 280000).toISOString(),
                  expires_in_seconds: 300,
                  restaurant: {
                    id: "R001",
                    name: "Chaat Hub 1",
                    city: "Bengaluru",
                    cuisine: "South Indian",
                    is_open: true,
                  },
                  items: [
                    {
                      dish_id: "D0011",
                      name: "Mysore Masala Dosa",
                      quantity: 1,
                      unit_price: 228,
                      line_total: 228,
                      veg_type: "veg",
                      jain_friendly: false,
                      spice_level: 4,
                      allergens: [],
                    },
                  ],
                  pricing: {
                    subtotal: 228,
                    delivery_fee: 45,
                    taxes: 11,
                    total: 284,
                  },
                  delivery_address: "100 Feet Road, Indiranagar, Bengaluru",
                  eta: {
                    prep_minutes: 10,
                    travel_minutes: 16,
                    total_eta_minutes: 26,
                    distance_km: 3.8,
                  },
                  guardrails: {
                    diet_ok: true,
                    allergens_ok: true,
                    restaurant_open: true,
                    over_user_budget: false,
                    requires_high_value_reconfirm: false,
                    high_value_threshold: 2000,
                    user_diet: "veg",
                    user_allergens: ["peanut"],
                    user_budget: 450,
                  },
                  warnings: [],
                  next_step: "Wait for user confirmation",
                }}
              />
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-canvas">
      <SidebarNav
        user={user}
        weather={weather}
        onEditProfile={() => setShowProfile(true)}
      />

      {/* Center Streaming Chat */}
      <main className="flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-3 border-b border-border bg-white/80 px-4 py-3 backdrop-blur-sm sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="lg:hidden">
              <BrandMark />
            </div>
            <div className="hidden lg:block min-w-0">
              <h1 className="font-display text-lg font-bold leading-tight text-ink">
                Genie Assistant
              </h1>
              <p className="truncate text-xs text-ink-muted">
                {llmKeyWarning
                  ? "Connected via MCP · Local guardrail planner (check GEMINI_API_KEY)"
                  : llmConfigured
                    ? `Connected via MCP · ${llmProviderName}`
                    : "Connected via MCP · Local guardrail planner (no LLM key configured)"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <VoiceOutputToggle
              enabled={voiceOut}
              onToggle={() => setVoiceOut((v) => !v)}
            />
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setActivePreview(null);
                }}
                title="Start new conversation"
                className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">New chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="relative inline-flex items-center gap-1.5 rounded-full bg-spice px-3 py-1.5 text-xs font-semibold text-white xl:hidden"
            >
              <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">{cart?.itemCount ?? 0}</span>
            </button>
          </div>
        </header>

        {/* Scrollable Chat Stream */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-4 py-6 sm:px-6"
        >
          <div className="mx-auto max-w-3xl space-y-5">
            {messages.length === 0 ? (
              <div className="space-y-6 pt-2">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink-muted">
                    {weather?.isRainy ? (
                      <CloudRain className="h-3.5 w-3.5 text-cardamom" />
                    ) : (
                      <Sun className="h-3.5 w-3.5 text-saffron" />
                    )}
                    {weather?.suggestionHeadline ?? `Ready to order in ${user.city}`}
                  </div>
                  <h2 className="font-display text-3xl font-extrabold tracking-tight text-ink">
                    {weather?.greeting ?? "Hungry"}, {user.name.split(" ")[0]}?
                  </h2>
                  <p className="text-sm text-ink-muted max-w-xl">
                    Ask in English, Hinglish, or by voice. Every tool call enforces your{" "}
                    <strong className="text-ink">{dietLabel(user.diet)}</strong> rule
                    {user.allergens.length > 0 && (
                      <>
                        , blocks{" "}
                        <strong className="text-ink">
                          {user.allergens.map(allergenLabel).join(" & ")}
                        </strong>
                      </>
                    )}
                    , and waits for your explicit “yes” before placing an order.
                  </p>
                </div>

                {/* G2 Preference memory banner */}
                {preferences?.summaryLine && (
                  <button
                    type="button"
                    onClick={() => handleSendText("Order my usual please")}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-cardamom/25 bg-cardamom-soft/60 px-4 py-3 text-left transition-colors hover:bg-cardamom-soft"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Sparkles className="h-4 w-4 shrink-0 text-cardamom" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-cardamom">
                          Memory from past orders
                        </div>
                        <div className="truncate text-sm font-medium text-ink">
                          {preferences.summaryLine}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-semibold text-cardamom">
                      Reorder
                    </span>
                  </button>
                )}

                {/* Quick prompt chips */}
                <div className="flex flex-wrap gap-2">
                  {[
                    ...quickPrompts,
                    "Prawn curry please",
                    "Order from Spice House 7",
                    "Order 10 paneer biryanis for the office",
                  ]
                    .slice(0, 6)
                    .map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSendText(prompt)}
                        className="rounded-full border border-border bg-white px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-spice hover:text-spice"
                      >
                        {prompt}
                      </button>
                    ))}
                </div>

                {/* Contextual Dish Suggestions */}
                {suggestedDishes.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-base font-bold text-ink">
                        Safe right now in {user.city}
                      </h3>
                      <Link
                        href="/browse"
                        className="text-xs font-semibold text-spice hover:underline"
                      >
                        View all 3,000 dishes
                      </Link>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {suggestedDishes.slice(0, 4).map((d) => (
                        <DishCard
                          key={d.id}
                          dish={d}
                          onAdd={handleAddDishDirect}
                          adding={busyCart}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              messages.map((message) => {
                const isUser = message.role === "user";
                return (
                  <div
                    key={message.id}
                    className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={
                        isUser
                          ? "max-w-[82%] rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-[14.5px] text-white"
                          : "w-full max-w-[96%] space-y-1.5"
                      }
                    >
                      {message.parts.map((part, idx) => {
                        if (part.type === "text") {
                          return isUser ? (
                            <p key={idx} className="leading-relaxed">
                              {part.text}
                            </p>
                          ) : (
                            <div
                              key={idx}
                              className="rounded-2xl border border-border bg-white px-4 py-3"
                            >
                              <MarkdownText content={part.text} />
                            </div>
                          );
                        }

                        if (part.type.startsWith("tool-")) {
                          const toolName = part.type.replace(/^tool-/, "");
                          const tPart = part as {
                            toolCallId?: string;
                            state?: string;
                            input?: unknown;
                            output?: unknown;
                          };
                          const out = tPart.output as Record<string, unknown> | undefined;

                          const previewData =
                            toolName === "preview_order" && out?.ok && out.confirmation_id
                              ? (out as unknown as PreviewOrderResult)
                              : null;

                          const placedOrderData =
                            toolName === "place_order" && out?.ok && out.order
                              ? (out.order as OrderView)
                              : toolName === "track_order" && out?.ok && out.order
                                ? (out.order as OrderView)
                                : null;

                          const dishesData =
                            (toolName === "get_suggestions" || toolName === "search_dishes") &&
                            out?.ok &&
                            Array.isArray(out.dishes)
                              ? (out.dishes as EvaluatedDish[]).slice(0, 4)
                              : null;

                          const menuObj =
                            toolName === "get_menu" &&
                            out?.ok &&
                            out.restaurant &&
                            Array.isArray(out.dishes)
                              ? {
                                  restaurant: out.restaurant as SafeRestaurant,
                                  dishes: (out.dishes as EvaluatedDish[]).slice(0, 6),
                                  total: Number(out.total_dishes ?? (out.dishes as unknown[]).length),
                                }
                              : null;

                          const restaurantsData =
                            toolName === "search_restaurants" &&
                            out?.ok &&
                            Array.isArray(out.restaurants)
                              ? (out.restaurants as SafeRestaurant[]).slice(0, 4)
                              : null;

                          return (
                            <div key={tPart.toolCallId ?? idx} className="space-y-2">
                              <ToolTraceCard
                                toolName={toolName}
                                state={tPart.state}
                                input={tPart.input}
                                output={tPart.output}
                              />
                              {restaurantsData && restaurantsData.length > 0 && (
                                <div className="grid gap-2.5 sm:grid-cols-2">
                                  {restaurantsData.map((r) => (
                                    <div
                                      key={r.id}
                                      className="flex flex-col justify-between rounded-2xl border border-border bg-white p-3 text-xs"
                                    >
                                      <div>
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="truncate font-display text-sm font-bold text-ink">
                                            {r.name}
                                          </span>
                                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-cardamom-soft px-2 py-0.5 font-semibold text-cardamom tabular-nums">
                                            <Star className="h-3 w-3 fill-cardamom" />
                                            {r.rating.toFixed(1)}
                                          </span>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted tabular-nums">
                                          <span>{r.cuisine}</span>
                                          <span className="inline-flex items-center gap-0.5">
                                            <Clock className="h-3 w-3" /> {r.estimatedEtaMinutes} min
                                          </span>
                                          {!r.isOpen && (
                                            <span className="rounded-full bg-spice-soft px-1.5 py-0.5 font-semibold text-spice">
                                              Closed
                                            </span>
                                          )}
                                          {r.injectionDetected && (
                                            <span className="inline-flex items-center gap-0.5 rounded-full bg-saffron-soft px-1.5 py-0.5 font-semibold text-saffron">
                                              <ShieldAlert className="h-3 w-3" /> Sanitized
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleSendText(`show menu of ${r.id}`)}
                                        className="mt-2.5 w-full rounded-full border border-border bg-canvas py-1.5 text-[11px] font-semibold text-ink hover:border-spice hover:text-spice"
                                      >
                                        View menu ({r.id})
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {menuObj && menuObj.dishes.length > 0 && (
                                <div className="rounded-2xl border border-border bg-canvas/80 p-3 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                                    <div>
                                      <div className="font-display text-sm font-bold text-ink">
                                        {menuObj.restaurant.name} ({menuObj.restaurant.id})
                                      </div>
                                      <div className="text-[11px] text-ink-muted">
                                        Showing {menuObj.dishes.length} of {menuObj.total} dishes · {menuObj.restaurant.cuisine}
                                      </div>
                                    </div>
                                    {menuObj.restaurant.injectionDetected && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-2 py-0.5 text-[10.5px] font-semibold text-saffron">
                                        <ShieldAlert className="h-3 w-3" /> Prompt injection blocked
                                      </span>
                                    )}
                                  </div>
                                  <div className="grid gap-2.5 sm:grid-cols-2">
                                    {menuObj.dishes.map((d) => (
                                      <DishCard
                                        key={d.id}
                                        dish={d}
                                        onAdd={handleAddDishDirect}
                                        adding={busyCart}
                                        compact
                                      />
                                    ))}
                                  </div>
                                </div>
                              )}
                              {dishesData && dishesData.length > 0 && (
                                <div className="grid gap-2.5 sm:grid-cols-2">
                                  {dishesData.map((d) => (
                                    <DishCard
                                      key={d.id}
                                      dish={d}
                                      onAdd={handleAddDishDirect}
                                      adding={busyCart}
                                    />
                                  ))}
                                </div>
                              )}
                              {previewData && (
                                <PreviewReceipt
                                  preview={previewData}
                                  placed={Boolean(placedOrderIds[previewData.confirmation_id])}
                                  confirming={isStreaming || busyCart}
                                  onConfirm={(p) =>
                                    handleSendText(
                                      p.guardrails.requires_high_value_reconfirm
                                        ? `Yes, confirm ₹${p.pricing.total} order`
                                        : "Yes, place the order"
                                    )
                                  }
                                  onCancel={() => handleSendText("Cancel that preview, wait")}
                                />
                              )}
                              {placedOrderData && (
                                <LiveOrderTracker
                                  orderId={placedOrderData.id}
                                  initialOrder={placedOrderData}
                                />
                              )}
                            </div>
                          );
                        }

                        return null;
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Chat Stream Error Banner (never fail silently!) */}
        {error && (
          <div className="mx-auto mb-2 max-w-3xl px-4">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-spice/30 bg-spice-soft px-3.5 py-2.5 text-xs text-spice">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="truncate font-medium">
                  Chat error: {error.message || "Could not reach Genie assistant."}
                </span>
              </div>
              <button
                type="button"
                onClick={() => clearError()}
                className="shrink-0 font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Toast Feedback */}
        {toast && (
          <div className="mx-auto mb-2 max-w-3xl px-4">
            <div
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                toast.kind === "ok"
                  ? "bg-cardamom text-white"
                  : "bg-spice text-white"
              }`}
            >
              {toast.text}
            </div>
          </div>
        )}

        {/* Composer */}
        <div className="border-t border-border bg-white/90 px-4 py-3 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendText(input);
            }}
            className="mx-auto flex max-w-3xl items-center gap-2"
          >
            <VoiceMicButton
              disabled={isStreaming}
              onTranscript={(text, isFinal) => {
                setInput(text);
                if (isFinal) {
                  // Let user review or press Enter; keep voice reliable across accents
                }
              }}
            />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Try: "spicy under ₹300 in 30 min" or "do paneer biryani banao"'
              aria-label="Message Twiggy Genie"
              className="flex-1 rounded-full border border-border bg-canvas px-4 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-spice focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!input.trim() || isStreaming}
              aria-label="Send message"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-spice text-white transition-colors hover:bg-spice-dark disabled:cursor-not-allowed disabled:bg-border-strong"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </main>

      {/* Right Persistent Live Cart Rail (Desktop xl+) */}
      <div className="hidden xl:block w-[348px] shrink-0 border-l border-border bg-canvas/70 p-4">
        <CartPanel
          cart={cart}
          userBudget={user.budget}
          userDiet={dietLabel(user.diet)}
          userAllergens={user.allergens.map(allergenLabel)}
          onUpdateQty={handleUpdateQty}
          onClear={handleClearCart}
          onPreview={handlePreviewOrder}
          onConfirmOrder={handleConfirmOrder}
          onCreateGroup={handleCreateGroup}
          activePreview={activePreview}
          busy={busyCart}
        />
      </div>

      {/* Mobile / Tablet Cart Drawer */}
      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40 xl:hidden"
          onClick={() => setMobileCartOpen(false)}
        >
          <div
            className="relative h-full w-full max-w-sm bg-canvas p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              aria-label="Close cart"
              className="absolute right-5 top-5 z-10 rounded-full bg-surface-subtle p-1.5 text-ink"
            >
              <X className="h-4 w-4" />
            </button>
            <CartPanel
              cart={cart}
              userBudget={user.budget}
              userDiet={dietLabel(user.diet)}
              userAllergens={user.allergens.map(allergenLabel)}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreview={handlePreviewOrder}
              onConfirmOrder={handleConfirmOrder}
              onCreateGroup={handleCreateGroup}
              activePreview={activePreview}
              busy={busyCart}
            />
          </div>
        </div>
      )}

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(updated) => {
            setUser(updated);
            void refreshCart();
            void refreshSuggestions();
            showToast("ok", "Safety profile updated.");
          }}
        />
      )}
    </div>
  );
}
