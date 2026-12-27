"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import {
  AlertTriangle,
  ArrowRight,
  Link2,
  MapPin,
  Flame,
  Leaf,
  History,
  Utensils,
  Search,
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
import { Welcome } from "./Welcome";
import { CartPanel } from "./CartPanel";
import { ToolTraceCard } from "./ToolTraceCard";
import { MarkdownText } from "./MarkdownText";
import { DishCard } from "./DishCard";
import { PreviewReceipt } from "./PreviewReceipt";
import { LiveOrderTracker } from "./LiveOrderTracker";
import {
  GENIE_INVALID_SCRIPT,
  GENIE_ORDER_PLACED_SCRIPT,
  INVALID_AUDIO_PATH,
  ORDER_PLACED_AUDIO_PATH,
  VoiceMicButton,
  VoiceOutputToggle,
  enqueueSpeech,
  preloadStaticAudio,
  startTextSweep,
  subscribeRevealComplete,
  subscribeSpeechProgress,
  unlockAudioPlayback,
  type SpeechProgressState,
} from "./VoiceControls";
import { ProfileModal } from "./ProfileModal";
import { LocationModal } from "./LocationModal";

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
  // Associate the displayed recommendations with the profile that requested them.
  // A slower guest response must never replace the signed-in user's suggestions.
  const suggestionsRequest = useRef(0);
  const [suggestionsFor, setSuggestionsFor] = useState<UserProfile | null>(null);
  const [weather, setWeather] = useState<WeatherContext | null>(null);
  const [preferences, setPreferences] = useState<PreferenceSummary | null>(null);
  const [quickPrompts, setQuickPrompts] = useState<string[]>([]);
  const [suggestedDishes, setSuggestedDishes] = useState<EvaluatedDish[]>([]);
  const [activePreview, setActivePreview] = useState<PreviewOrderResult | null>(null);
  const [placedOrderIds, setPlacedOrderIds] = useState<Record<string, boolean>>({});
  const [input, setInput] = useState("");
  const [voiceOut, setVoiceOut] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showLocation, setShowLocation] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [busyCart, setBusyCart] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [demoLoadingEmail, setDemoLoadingEmail] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);
  const syncedToolCallIdsRef = useRef<Set<string>>(new Set());
  const lastSentTextRef = useRef<string>("");
  const [speechState, setSpeechState] = useState<SpeechProgressState>({
    isSpeaking: false,
    messageId: null,
    progress: 0,
  });
  const [revealedDoneIds, setRevealedDoneIds] = useState<Set<string>>(() => new Set());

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
    const request = ++suggestionsRequest.current;
    const cityParam = user ? "" : "?city=Bengaluru";
    const res = await fetch(`/api/suggestions${cityParam}`, { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as {
        weather?: WeatherContext;
        dishes?: EvaluatedDish[];
        quickPrompts?: string[];
        preferences?: PreferenceSummary | null;
      };
      if (request !== suggestionsRequest.current) return;
      setSuggestionsFor(user);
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

  // Preload instant studio WAVs & subscribe to playback progress for L→R text animation
  useEffect(() => {
    preloadStaticAudio();
    const unsubProgress = subscribeSpeechProgress(setSpeechState);
    const unsubDone = subscribeRevealComplete((doneId) => {
      setRevealedDoneIds((prev) => {
        if (prev.has(doneId)) return prev;
        const next = new Set(prev);
        next.add(doneId);
        return next;
      });
    });
    return () => {
      unsubProgress();
      unsubDone();
    };
  }, []);

  // If user mutes Voice while a reply is still waiting for audio, reveal it immediately via L→R sweep
  useEffect(() => {
    if (voiceOut || status !== "ready" || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== "assistant" || revealedDoneIds.has(last.id)) return;
    if (speechState.messageId === last.id && speechState.progress > 0) return;
    const text = last.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim();
    if (text) startTextSweep(last.id, text);
  }, [voiceOut, status, messages, revealedDoneIds, speechState.messageId, speechState.progress]);

  // Instant Live Cart / Preview sync DIRECTLY from streamed tool outputs (no wait for turn end!)
  useEffect(() => {
    if (!user || messages.length === 0) return;
    const processed = syncedToolCallIdsRef.current;

    for (const message of messages) {
      if (message.role !== "assistant") continue;
      for (const part of message.parts) {
        if (!part.type.startsWith("tool-")) continue;
        const tPart = part as {
          type: string;
          toolCallId?: string;
          output?: Record<string, unknown>;
        };
        const out = tPart.output;
        if (!out || typeof out !== "object" || !out.ok) continue;
        const key = tPart.toolCallId;
        if (!key || processed.has(key)) continue;

        const toolName = tPart.type.replace(/^tool-/, "");
        if (
          (toolName === "add_to_cart" ||
            toolName === "update_cart_item" ||
            toolName === "clear_cart" ||
            toolName === "view_cart" ||
            toolName === "get_cart") &&
          out.cart &&
          typeof out.cart === "object"
        ) {
          processed.add(key);
          setCart(out.cart as CartView);
          if (
            toolName === "add_to_cart" ||
            toolName === "update_cart_item" ||
            toolName === "clear_cart"
          ) {
            setActivePreview(null);
          }
        } else if (toolName === "preview_order" && out.confirmation_id) {
          processed.add(key);
          setActivePreview(out as unknown as PreviewOrderResult);
        } else if (toolName === "place_order" && out.order) {
          processed.add(key);
          setActivePreview(null);
          setCart((prev) =>
            prev
              ? {
                  ...prev,
                  restaurant: null,
                  items: [],
                  itemCount: 0,
                  pricing: {
                    ...prev.pricing,
                    subtotal: 0,
                    deliveryFee: 0,
                    taxes: 0,
                    total: 0,
                  },
                  etaMinutes: null,
                  activeConfirmationId: null,
                }
              : prev
          );
        }
      }
    }
  }, [messages, user]);

  // Trigger instant preloaded audio for off-topic scope-guard replies (<40ms start!)
  useEffect(() => {
    if (!voiceOut || !user || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== "assistant" || last.id === lastSpokenIdRef.current) return;
    const text = last.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim();
    if (!text) return;
    const isInvalidReply =
      text.startsWith("Invalid request for Genie") ||
      /outside what i can help with/i.test(text);
    if (isInvalidReply) {
      lastSpokenIdRef.current = last.id;
      enqueueSpeech(GENIE_INVALID_SCRIPT, {
        staticUrl: INVALID_AUDIO_PATH,
        messageId: last.id,
      });
    }
  }, [messages, voiceOut, user]);

  // Instant scope-guard check during streaming; regular replies wait for `status === "ready"`
  // so spoken text length & left-to-right word animation stay 100% locked with zero mid-sentence jumps!
  useEffect(() => {
    if (!voiceOut || !user || status !== "streaming" || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role !== "assistant" || last.id === lastSpokenIdRef.current) return;
    const text = last.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim();
    if (!text) return;
    if (
      text.startsWith("Invalid request for Genie") ||
      /outside what i can help with/i.test(text)
    ) {
      lastSpokenIdRef.current = last.id;
      enqueueSpeech(GENIE_INVALID_SCRIPT, {
        staticUrl: INVALID_AUDIO_PATH,
        messageId: last.id,
      });
    }
  }, [messages, status, voiceOut, user]);

  // Reconcile cart once a turn completes & run synced blue L→R animation (with voice when ON!)
  useEffect(() => {
    if (status === "ready" && user) {
      if (messages.length > 0) {
        const last = messages[messages.length - 1];
        const toolParts = last.parts.filter((p) => p.type.startsWith("tool-")) as Array<{
          type: string;
          input?: Record<string, unknown>;
          output?: Record<string, unknown>;
        }>;
        // Skip redundant /api/cart refetch when streamed tool output already synced cart state
        const cartAlreadySynced = toolParts.some((tp) => {
          const name = tp.type.replace(/^tool-/, "");
          return (
            Boolean(tp.output?.ok) &&
            (name === "add_to_cart" ||
              name === "update_cart_item" ||
              name === "clear_cart" ||
              name === "view_cart" ||
              name === "get_cart" ||
              name === "place_order")
          );
        });
        if (!cartAlreadySynced) {
          void refreshCart();
        }
        if (last.role === "assistant" && last.id !== lastSpokenIdRef.current) {
          lastSpokenIdRef.current = last.id;

          const placedPart = [...toolParts]
            .reverse()
            .find((tp) => tp.type === "tool-place_order" && tp.output?.ok);
          const previewPart = [...toolParts]
            .reverse()
            .find((tp) => tp.type === "tool-preview_order" && tp.output?.ok);
          const cartPart = [...toolParts]
            .reverse()
            .find((tp) => {
              const name = tp.type.replace(/^tool-/, "");
              return (
                tp.output?.ok &&
                (name === "add_to_cart" ||
                  name === "update_cart_item" ||
                  name === "view_cart" ||
                  name === "get_cart") &&
                tp.output.cart &&
                typeof tp.output.cart === "object" &&
                Array.isArray((tp.output.cart as CartView).items) &&
                (tp.output.cart as CartView).items.length > 0
              );
            });
          const dishesPart = [...toolParts]
            .reverse()
            .find((tp) => {
              const name = tp.type.replace(/^tool-/, "");
              return (
                tp.output?.ok &&
                ((name === "get_suggestions" && Array.isArray(tp.output.dishes)) ||
                  (name === "search_dishes" && Array.isArray(tp.output.dishes)) ||
                  (name === "get_menu" && Array.isArray(tp.output.dishes)) ||
                  (name === "get_restaurant" && Array.isArray(tp.output.menu)))
              );
            });

          const text = last.parts
            .filter((p): p is { type: "text"; text: string } => p.type === "text")
            .map((p) => p.text)
            .join(" ")
            .trim();

          if (!voiceOut) {
            // Voice muted: still play the crisp left-to-right blue text wave on every Genie reply!
            if (text) startTextSweep(last.id, text);
            return;
          }

          let spoken = text;
          let staticAudioUrl: string | undefined;
          let fallbackStaticUrl: string | undefined;

          if (placedPart?.output) {
            // Concise confirmation only — preview already spoke restaurant, items, total, ETA, and address!
            spoken = GENIE_ORDER_PLACED_SCRIPT;
            staticAudioUrl = ORDER_PLACED_AUDIO_PATH;
          } else if (previewPart?.output) {
            // Speak: intro + restaurant name, items, total, estimated delivery time, delivery address
            const pr = previewPart.output as {
              restaurant?: { name?: string };
              pricing?: { total?: number };
              eta?: { total_eta_minutes?: number };
              delivery_address?: string;
              items?: Array<{ name?: string; quantity?: number }>;
            };
            const itemsStr = (pr.items ?? [])
              .map((i) => `${i.quantity ?? 1} ${i.name ?? "dish"}`)
              .join(", ");
            const restPart = pr.restaurant?.name ? ` from ${pr.restaurant.name}` : "";
            spoken = `Here is your order preview${restPart}. Items: ${itemsStr}. Total: ${pr.pricing?.total ?? 0} rupees. Estimated delivery time: ${pr.eta?.total_eta_minutes ?? 25} minutes. Delivery address: ${pr.delivery_address ?? user.address}.`;
          } else if (cartPart?.output) {
            // Speak: intro + restaurant name, items, total, estimated delivery time, delivery address
            const c = cartPart.output.cart as CartView;
            const itemsStr = c.items
              .map((i) => `${i.quantity} ${i.name}`)
              .join(", ");
            const restPart = c.restaurant?.name ? ` from ${c.restaurant.name}` : "";
            spoken = `Here is your order preview${restPart}. Items: ${itemsStr}. Total: ${c.pricing.total} rupees. Estimated delivery time: ${c.etaMinutes ?? 25} minutes. Delivery address: ${user.address}.`;
          } else if (dishesPart?.output) {
            const menuRest = dishesPart.output.restaurant as
              | {
                  name?: string;
                  city?: string;
                  distanceKm?: number;
                  isOpen?: boolean;
                }
              | undefined;
            const isCrossCityOrOutOfRange =
              Boolean(
                menuRest?.city &&
                  menuRest.city.trim().toLowerCase() !== user.city.trim().toLowerCase()
              ) ||
              Number(menuRest?.distanceKm ?? 0) > 25 ||
              /different city|outside.{0,25}(?:25\s*km|delivery radius)|cross-city|out-of-range/i.test(
                text
              );
            const isRefusalOrClosed =
              menuRest?.isOpen === false ||
              /can'?t (?:auto-)?add|cannot (?:auto-)?add|cannot offer|currently \*?\*?closed|violates your safety|couldn'?t find/i.test(
                text
              );

            if (isCrossCityOrOutOfRange) {
              const localRestPart = [...toolParts]
                .reverse()
                .find(
                  (tp) =>
                    tp.type === "tool-search_restaurants" &&
                    tp.output?.ok &&
                    Array.isArray(tp.output.restaurants)
                );
              const localRests = (
                (localRestPart?.output?.restaurants as Array<{
                  name?: string;
                  city?: string;
                  estimatedEtaMinutes?: number;
                }>) ?? []
              )
                .filter(
                  (r) =>
                    !r.city ||
                    r.city.trim().toLowerCase() === user.city.trim().toLowerCase()
                )
                .slice(0, 3);

              if (menuRest?.name && menuRest?.city) {
                const distKm = Math.round(Number(menuRest.distanceKm ?? 0));
                const distClause = distKm > 0 ? `, about ${distKm} kilometers away from ${user.city}` : "";
                const intro = `I can't auto-add ${menuRest.name} because it is located in ${menuRest.city}${distClause}, outside the typical 25 kilometer delivery radius.`;
                if (localRests.length > 0) {
                  const ordinals = ["First", "Second", "Third"];
                  const alts = localRests
                    .map((r, i) => {
                      const etaPart = r.estimatedEtaMinutes ? `, ${r.estimatedEtaMinutes} minutes` : "";
                      return `${ordinals[i]}, ${r.name}${etaPart}.`;
                    })
                    .join(" ");
                  spoken = `${intro} Here are open local options in ${user.city}. ${alts} Which one would you like to see?`;
                } else {
                  spoken = `${intro} Would you like to see open restaurants in ${user.city} instead?`;
                }
              } else {
                // Speak Genie's exact cross-city refusal text directly — never read out-of-range dishes
                spoken = text;
              }
            } else if (isRefusalOrClosed) {
              // Speak refusal / closed-kitchen explanation directly — never read blocked dishes
              spoken = text;
            } else {
              // Speak intro ("Here are a few great <dish> options available nearby.") + top 3 safe picks + closing question
              const rawList = (dishesPart.output.dishes ?? dishesPart.output.menu ?? []) as EvaluatedDish[];
              const fallbackRestName = menuRest?.name ?? "";
              const topThree = rawList
                .filter((d) => d.isSafeForUser !== false)
                .slice(0, 3);
              if (topThree.length > 0) {
                const prevUserMsg = [...messages]
                  .reverse()
                  .find((m) => m.role === "user");
                const prevUserText =
                  prevUserMsg?.parts
                    .filter((p): p is { type: "text"; text: string } => p.type === "text")
                    .map((p) => p.text)
                    .join(" ")
                    .toLowerCase() ?? "";
                const rawSubject =
                  (typeof dishesPart.input?.query === "string" && dishesPart.input.query.trim()) ||
                  (typeof dishesPart.input?.cuisine === "string" && dishesPart.input.cuisine.trim()) ||
                  (prevUserText.match(
                    /\b(masala dosa|mysore dosa|dosa|idli|vada|upma|biryani|paneer|prawn|chicken|mutton|egg|fried rice|noodles|chinese|south indian|north indian|street food|chaat|dessert|sweet|paratha|chole bhature|pav bhaji|khichdi|salad|jain)\b/i
                  )?.[1] ?? "");
                const cleanSubject = rawSubject
                  .replace(/\b(under|below|within|spicy|mild|please|order|show|me|for|in|no|veg|nonveg)\b/gi, "")
                  .replace(/\s+/g, " ")
                  .trim();
                const intro = cleanSubject
                  ? `Here are a few great ${cleanSubject} options available nearby.`
                  : "Here are a few great options available nearby.";
                const ordinals = ["First", "Second", "Third"];
                const entries = topThree.map((d, idx) => {
                  const rest = d.restaurantName || fallbackRestName;
                  const fromPart = rest ? ` from ${rest}` : "";
                  return `${ordinals[idx]}, ${d.name}${fromPart}, ${d.price} rupees, ${d.etaMinutes} minutes.`;
                });
                spoken = `${intro} ${entries.join(" ")} Which one would you like to have?`;
              }
            }
          }

          if (spoken) {
            const isInvalidReply =
              text.startsWith("Invalid request for Genie") ||
              /outside what i can help with/i.test(text);
            enqueueSpeech(isInvalidReply ? GENIE_INVALID_SCRIPT : spoken, {
              staticUrl: staticAudioUrl ?? (isInvalidReply ? INVALID_AUDIO_PATH : undefined),
              fallbackStaticUrl,
              messageId: last.id,
            });
          }
        }
      } else {
        void refreshCart();
      }
    }
  }, [status, user, refreshCart, voiceOut, messages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, status, speechState.messageId]);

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
    unlockAudioPlayback();
    // Ensure any earlier assistant messages stay permanently crisp before starting a new turn
    setRevealedDoneIds((prev) => {
      const next = new Set(prev);
      for (const m of messages) {
        if (m.role === "assistant") next.add(m.id);
      }
      return next;
    });
    lastSentTextRef.current = trimmed;
    clearError();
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
        if (voiceOut) {
          const itemsStr = json.items.map((i) => `${i.quantity} ${i.name}`).join(", ");
          const restPart = json.restaurant?.name ? ` from ${json.restaurant.name}` : "";
          enqueueSpeech(
            `Here is your order preview${restPart}. Items: ${itemsStr}. Total: ${json.pricing.total} rupees. Estimated delivery time: ${json.eta.total_eta_minutes} minutes. Delivery address: ${json.delivery_address}.`
          );
        }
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
      <Welcome presets={DEMO_PRESETS} loading={demoLoadingEmail} onLaunch={handleDemoLogin} error={toast?.text}>
        <p className="text-center text-sm text-ink-muted">“Something spicy under ₹300 in 30 minutes, no peanuts.”</p>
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
      </Welcome>
    );
  }

  const currentProfile = suggestionsFor === user;
  const picks = (
    <section className="picks" aria-label="Food recommendations">
      <div className="picks-banner">
        <div>
          <span className="flex items-center gap-1.5 text-xs font-bold text-spice">
            {currentProfile && weather?.isRainy ? <CloudRain size={16}/> : <Sun size={16} />}
            {user.city} {currentProfile && weather && ` · ${weather.temperatureC}°C`}
          </span>
          <h2>On the <em>menu</em></h2>
          <p>{(currentProfile && weather?.suggestionHeadline) || "Find food from nearby kitchens"}</p>
        </div>
        <img src="/genie/biryani.webp" width="190" height="190" alt=""/>
      </div>
      <div className="flex items-center justify-between gap-2 my-4">
        <h3 className="text-lg font-extrabold">Recommended for you</h3>
        <Link href="/browse" className="inline-flex items-center gap-1 text-xs text-spice font-bold shrink-0">
          View all <ArrowRight size={15}/>
        </Link>
      </div>
      {currentProfile && suggestedDishes.length ? (
        <div className="picks-grid">
          {suggestedDishes.slice(0,6).map(d => (
            <DishCard key={d.id} dish={d} onAdd={handleAddDishDirect} adding={busyCart}/>
          ))}
        </div>
      ) : (
        <Link href="/browse" className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-white p-5 text-sm text-spice font-semibold">
          <Search size={16}/> Search restaurants in {user.city}
        </Link>
      )}
    </section>
  );
  const promptIcons = [Flame, Leaf, Star, History, Utensils, Search];
  const providerLabel = llmKeyWarning
    ? "Local planner · Check Gemini key"
    : llmConfigured ? llmProviderName : "Local demo planner";

  return (
    <div className="workspace flex h-dvh overflow-hidden bg-canvas">
      <SidebarNav
        user={user}
        weather={currentProfile ? weather : null}
        onEditProfile={() => setShowProfile(true)}
      />

      {/* Center Streaming Chat */}
      <main className="chat-column flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
        {/* Top Bar */}
        <header className="chat-bar flex items-center justify-between gap-2 border-b border-border bg-white px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="lg:hidden">
              <BrandMark />
            </div>
            <div className="hidden lg:block min-w-0">
              <h1 className="font-display text-lg font-bold leading-tight text-ink">
                Genie Chat
              </h1>
              <p className="truncate text-[11px] text-ink-muted" title={providerLabel}>
                <span className="status-light" /> MCP · {providerLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLocation(true)}
              aria-label={`Delivery location: ${user.city}`}
              title={`View geolocation details for ${user.city}`}
              className="hidden sm:flex items-center gap-1 rounded-full border border-border bg-canvas px-2.5 py-1 text-xs font-bold text-ink hover:border-spice hover:text-spice"
            >
              <MapPin className="size-3.5 text-spice" aria-hidden="true" />
              {user.city}
            </button>
            <VoiceOutputToggle
              enabled={voiceOut}
              onToggle={() => setVoiceOut((v) => !v)}
            />
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  syncedToolCallIdsRef.current.clear();
                  lastSpokenIdRef.current = null;
                  setRevealedDoneIds(new Set());
                  setMessages([]);
                  setActivePreview(null);
                  clearError();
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
              aria-label={`Open cart, ${cart?.itemCount ?? 0} items`}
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
          className="chat-stream flex-1 overflow-y-auto px-4 py-5 sm:px-5"
        >
          <div className="mx-auto max-w-3xl space-y-5">
            {messages.length === 0 ? (
              <div className="chat-welcome">
                <div className="hello">
                  <img src="/genie/genie.svg" width="67" height="64" alt="" />
                  <div>
                    <h2>Hi <em>{user.name.split(" ")[0]}</em>, what are you craving?</h2>
                    <p>Ask in English or Hinglish, or use your mic. I’ll show the total before you confirm.</p>
                    <small className="lg:hidden text-ink-muted">MCP · {providerLabel}</small>
                  </div>
                </div>
                <button className="diet-summary" type="button" onClick={() => setShowProfile(true)}>
                  <ShieldCheck size={17}/>
                  {dietLabel(user.diet)} · ₹{user.budget} budget
                  {user.allergens.length > 0 && " · No " + user.allergens.map(allergenLabel).join(", ")}
                  <span>Edit</span>
                </button>

                {/* G2 Preference memory banner */}
                {currentProfile && preferences?.summaryLine && (
                  <button
                    type="button"
                    onClick={() => handleSendText("Order my usual please")}
                    className="usual flex w-full items-center justify-between gap-3 rounded-2xl border border-border bg-white px-4 py-3 text-left hover:border-spice"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Sparkles className="h-4 w-4 shrink-0 text-cardamom" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-cardamom">
                          From your last orders
                        </div>
                        <div className="text-[13px] font-medium text-ink">
                          {preferences.summaryLine}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-spice-soft px-3 py-1.5 text-xs font-bold text-spice">
                      Reorder
                    </span>
                  </button>
                )}

                <div>
                  <h3 className="mb-3 text-base font-bold">Try asking Genie</h3>
                  <div className="quick-prompts">
                    {[
                      ...(currentProfile ? quickPrompts : ["Show top rated safe picks", "What is my usual order?"]),
                      "Prawn curry please",
                      "Order from Spice House 7",
                      "Order 10 paneer biryanis for the office",
                    ].slice(0, 6).map((prompt, i) => {
                      const Icon = promptIcons[i];
                      return (
                        <button type="button" key={prompt} onClick={() => handleSendText(prompt)}>
                          <Icon size={17} />{prompt}<ArrowRight size={14}/>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="inline-picks">{picks}</div>
              </div>
            ) : (
              messages.map((message) => {
                const isUser = message.role === "user";
                let firstHiddenTextRendered = false;
                const isDoneRevealing = revealedDoneIds.has(message.id);
                const isActivelyRevealing =
                  speechState.messageId === message.id && speechState.progress > 0;
                const hideUntilSweepStarts =
                  !isUser && !isDoneRevealing && !isActivelyRevealing;

                return (
                  <div
                    key={message.id}
                    className={`msg-enter flex ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={
                        isUser
                          ? "max-w-[88%] rounded-2xl rounded-br-sm bg-spice-soft px-4 py-2.5 text-[14.5px] font-medium text-ink"
                          : "w-full min-w-0 space-y-2"
                      }
                    >
                      {message.parts.map((part, idx) => {
                        if (part.type === "text") {
                          if (isUser) {
                            return (
                              <p key={idx} className="leading-relaxed">
                                {part.text}
                              </p>
                            );
                          }
                          if (hideUntilSweepStarts) {
                            if (firstHiddenTextRendered) return null;
                            firstHiddenTextRendered = true;
                            return (
                              <div
                                key={idx}
                                role="status"
                                aria-live="polite"
                                className="relative overflow-hidden rounded-2xl border border-border bg-white px-4 py-3"
                              >
                                <div className="speech-bar-loading absolute left-0 top-0" aria-hidden="true" />
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-2 text-xs font-semibold text-spice">
                                    <span className="flex items-center gap-1" aria-hidden="true">
                                      <span className="h-1.5 w-1.5 rounded-full bg-spice animate-bounce [animation-delay:0ms]" />
                                      <span className="h-1.5 w-1.5 rounded-full bg-spice animate-bounce [animation-delay:120ms]" />
                                      <span className="h-1.5 w-1.5 rounded-full bg-spice animate-bounce [animation-delay:240ms]" />
                                    </span>
                                    <span>
                                      {status === "ready" && voiceOut
                                        ? "Syncing Genie voice…"
                                        : "Preparing reply…"}
                                    </span>
                                  </div>
                                  {status === "ready" && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const fullText = message.parts
                                          .filter((p): p is { type: "text"; text: string } => p.type === "text")
                                          .map((p) => p.text)
                                          .join(" ")
                                          .trim();
                                        startTextSweep(message.id, fullText);
                                      }}
                                      className="text-[11px] font-semibold text-ink-muted underline underline-offset-2 hover:text-spice"
                                    >
                                      Show now
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div
                              key={idx}
                              className="relative overflow-hidden rounded-2xl border border-border bg-white px-4 py-3"
                            >
                              {isActivelyRevealing && speechState.progress < 0.99 && (
                                <div
                                  aria-hidden="true"
                                  className="speech-wave-bar absolute left-0 top-0"
                                  style={{
                                    transform: `scaleX(${Math.min(1, Math.max(0.01, speechState.progress))})`,
                                  }}
                                />
                              )}
                              <MarkdownText
                                content={part.text}
                                speakingProgress={
                                  isActivelyRevealing ? speechState.progress : null
                                }
                              />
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

                          const menuList =
                            toolName === "get_menu" && Array.isArray(out?.dishes)
                              ? (out.dishes as EvaluatedDish[])
                              : toolName === "get_restaurant" && Array.isArray(out?.menu)
                                ? (out.menu as EvaluatedDish[])
                                : null;

                          const menuObj =
                            menuList && out?.ok && out.restaurant
                              ? {
                                  restaurant: out.restaurant as SafeRestaurant,
                                  dishes: menuList.slice(0, 6),
                                  total: Number(out.total_dishes ?? menuList.length),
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
                                <div className="chat-grid grid gap-2.5 sm:grid-cols-2">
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
                                  <div className="chat-grid grid gap-2.5 sm:grid-cols-2">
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
                                <div className="chat-grid grid gap-2.5 sm:grid-cols-2">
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
            {isStreaming && <div role="status" className="flex items-center gap-2 text-xs font-semibold text-spice">
              <Sparkles className="size-4 animate-pulse"/> Genie is working…
            </div>}
          </div>
        </div>

        {/* Chat Stream Error Banner (friendly message + one-click retry) */}
        {error && (
          <div className="mx-auto mb-2 max-w-3xl px-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-spice/30 bg-spice-soft px-3.5 py-2.5 text-xs text-spice">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="truncate font-medium">
                  {!error.message || /^an error occurred\.?$/i.test(error.message.trim())
                    ? "Genie hit a temporary hiccup — please retry your message."
                    : error.message}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                {lastSentTextRef.current && (
                  <button
                    type="button"
                    onClick={() => handleSendText(lastSentTextRef.current)}
                    className="font-bold underline"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => clearError()}
                  className="font-semibold opacity-80 hover:opacity-100"
                >
                  Dismiss
                </button>
              </div>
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
        <div className="composer px-3 pt-2 pb-4 sm:px-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendText(input);
            }}
            className="mx-auto flex max-w-3xl items-center gap-2"
          >
            <VoiceMicButton
              disabled={isStreaming}
              onTranscript={(text) => {
                // Draft-only: drop recognized words into the chat input box so the
                // user can verify, edit, delete, or send manually.
                setInput(text);
                setTimeout(() => {
                  inputRef.current?.focus();
                  inputRef.current?.setSelectionRange(text.length, text.length);
                }, 0);
              }}
            />
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Genie for a dish…"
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

      <div className="wide-picks">{picks}</div>

      {/* Right Persistent Live Cart Rail (Desktop xl+) */}
      <div className="cart-rail hidden xl:flex shrink-0">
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
        <Link href="/mcp-console" className="mcp-link">
          <Link2 size={21} />
          <span><b>Connect an assistant</b><small>Claude, ChatGPT or Cursor</small></span>
          <ArrowRight size={16}/>
        </Link>
      </div>

      {/* Mobile / Tablet Cart Drawer */}
      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40 xl:hidden"
          onClick={() => setMobileCartOpen(false)}
        >
          <div
            className="cart-drawer relative h-full w-full max-w-sm bg-canvas p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              aria-label="Close cart"
              className="absolute right-6 top-6 z-10 rounded-full bg-surface-subtle p-1.5 text-ink"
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

      {showLocation && (
        <LocationModal
          user={user}
          onClose={() => setShowLocation(false)}
          onLocationUpdated={(updated) => {
            setUser(updated);
            void refreshCart();
            void refreshSuggestions();
            showToast("ok", `Delivery location updated to ${updated.city}.`);
          }}
        />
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
