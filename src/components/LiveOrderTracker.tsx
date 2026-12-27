"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bike,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  FastForward,
  Home,
  Navigation,
  Receipt,
  Sparkles,
  Store,
  XCircle,
} from "lucide-react";
import type { OrderStatus, OrderView } from "@/lib/types";
import { FoodArt } from "./FoodArt";
import { playDeliveredChime } from "@/lib/sound-effects";
import { cn, formatRelativeTime } from "@/lib/utils";

const STAGES: Array<{
  key: OrderStatus;
  label: string;
  headline: string;
  subtitle: string;
  wish: string;
  nextLabel: string | null;
  chipLabel: string;
  icon: typeof Receipt;
}> = [
  {
    key: "PLACED",
    label: "Placed",
    headline: "Order placed!",
    subtitle: "Your order ticket has reached the restaurant",
    wish: "Waiting for kitchen confirmation — usually takes seconds",
    nextLabel: "Order accepted",
    chipLabel: "Ticket sent",
    icon: Receipt,
  },
  {
    key: "ACCEPTED",
    label: "Accepted",
    headline: "Order accepted!",
    subtitle: "Kitchen confirmed your items and queued preparation",
    wish: "Great choice! A delivery partner is being assigned nearby",
    nextLabel: "Preparing",
    chipLabel: "Confirmed",
    icon: CheckCircle2,
  },
  {
    key: "PREPARING",
    label: "Preparing",
    headline: "Chef is cooking fresh",
    subtitle: "Carefully prepared and packed hot just for you",
    wish: "Good food takes a moment — thank you for your patience!",
    nextLabel: "On the way",
    chipLabel: "Cooking now",
    icon: ChefHat,
  },
  {
    key: "OUT_FOR_DELIVERY",
    label: "On the way",
    headline: "On the way to your door",
    subtitle: "Picked up from the restaurant and zooming along the route",
    wish: "Get ready — your hot meal is arriving soon!",
    nextLabel: "Delivered",
    chipLabel: "Live route",
    icon: Bike,
  },
  {
    key: "DELIVERED",
    label: "Delivered",
    headline: "Delivered! Enjoy your meal",
    subtitle: "Handed over right at your doorstep",
    wish: "Hope every bite is delicious — bon appétit!",
    nextLabel: null,
    chipLabel: "Arrived",
    icon: Home,
  },
];

// Cubic Bezier route path spanning the wide map: Restaurant (46, 68) -> Door (554, 40)
const P0 = { x: 46, y: 68 };
const P1 = { x: 196, y: 12 };
const P2 = { x: 392, y: 98 };
const P3 = { x: 554, y: 40 };
const ROUTE_PATH = `M ${P0.x} ${P0.y} C ${P1.x} ${P1.y}, ${P2.x} ${P2.y}, ${P3.x} ${P3.y}`;

function cubicPoint(t: number): { x: number; y: number } {
  const c = Math.max(0, Math.min(1, t));
  const u = 1 - c;
  const x =
    u * u * u * P0.x +
    3 * u * u * c * P1.x +
    3 * u * c * c * P2.x +
    c * c * c * P3.x;
  const y =
    u * u * u * P0.y +
    3 * u * u * c * P1.y +
    3 * u * c * c * P2.y +
    c * c * c * P3.y;
  return { x, y };
}

function cubicAngleDeg(t: number): number {
  const c = Math.max(0.001, Math.min(0.999, t));
  const u = 1 - c;
  const dx =
    3 * u * u * (P1.x - P0.x) +
    6 * u * c * (P2.x - P1.x) +
    3 * c * c * (P3.x - P2.x);
  const dy =
    3 * u * u * (P1.y - P0.y) +
    6 * u * c * (P2.y - P1.y) +
    3 * c * c * (P3.y - P2.y);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return Math.max(-14, Math.min(14, deg));
}

export function LiveOrderTracker({
  orderId,
  initialOrder,
  compact,
  onOrderUpdate,
}: {
  orderId: string;
  initialOrder?: OrderView;
  compact?: boolean;
  onOrderUpdate?: (order: OrderView) => void;
}) {
  const [order, setOrder] = useState<OrderView | null>(initialOrder ?? null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const routePathRef = useRef<SVGPathElement | null>(null);
  const prevStatusRef = useRef<OrderStatus | undefined>(initialOrder?.status);
  // Smooth continuous arc-length fraction s along the route (0 = restaurant, 0.945 = docked at home door!)
  const [riderS, setRiderS] = useState<number>(() => {
    const st = initialOrder?.status;
    if (st === "DELIVERED") return 0.945;
    if (st === "OUT_FOR_DELIVERY") return 0.72;
    return 0.04;
  });
  const [riderGeom, setRiderGeom] = useState<{ x: number; y: number; angle: number }>(() => {
    const st = initialOrder?.status;
    const initT = st === "DELIVERED" ? 0.945 : st === "OUT_FOR_DELIVERY" ? 0.72 : 0.04;
    const pt = cubicPoint(initT);
    return { x: pt.x, y: pt.y, angle: st === "DELIVERED" ? 0 : cubicAngleDeg(initT) };
  });

  useEffect(() => {
    let active = true;
    const isTerminal =
      initialOrder?.status === "DELIVERED" ||
      initialOrder?.status === "CANCELLED";

    if (isTerminal) return;

    const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream`);
    es.onopen = () => {
      if (active) setStreamConnected(true);
    };
    es.addEventListener("order", (e) => {
      if (!active) return;
      try {
        const next = JSON.parse((e as MessageEvent).data) as OrderView;
        setOrder(next);
        onOrderUpdate?.(next);
      } catch {
        // ignore malformed chunk
      }
    });
    es.addEventListener("done", () => {
      if (active) setStreamConnected(false);
      es.close();
    });
    es.onerror = () => {
      if (active) setStreamConnected(false);
    };

    return () => {
      active = false;
      es.close();
    };
  }, [orderId, initialOrder?.status, onOrderUpdate]);

  // Animate rider & solid route stroke using the EXACT SAME arc-length fraction `s`
  // via SVG `getPointAtLength()` so the line tip and delivery partner NEVER drift apart!
  const statusKey = order?.status;
  useEffect(() => {
    if (!statusKey || statusKey === "CANCELLED") return;
    // Play joyful arrival chime ONLY when transitioning live into DELIVERED
    if (prevStatusRef.current && prevStatusRef.current !== "DELIVERED" && statusKey === "DELIVERED") {
      playDeliveredChime(orderId);
    }
    prevStatusRef.current = statusKey;
    const targetS =
      statusKey === "DELIVERED"
        ? 0.945
        : statusKey === "OUT_FOR_DELIVERY"
          ? 0.84
          : 0.04;

    if (statusKey === "OUT_FOR_DELIVERY") {
      let rafId = 0;
      const startS = 0.05;
      const durationMs = 3600;
      const startTime = performance.now();
      const step = (now: number) => {
        const elapsed = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - elapsed, 3);
        setRiderS(startS + (targetS - startS) * eased);
        if (elapsed < 1) rafId = window.requestAnimationFrame(step);
      };
      rafId = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(rafId);
    }

    if (statusKey === "DELIVERED") {
      let rafId = 0;
      const startTime = performance.now();
      const durationMs = 950;
      let startVal = riderS >= 0.92 ? 0.945 : riderS;
      if (startVal < 0.7) startVal = 0.78;
      const step = (now: number) => {
        const elapsed = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - elapsed, 3);
        setRiderS(startVal + (0.945 - startVal) * eased);
        if (elapsed < 1) rafId = window.requestAnimationFrame(step);
      };
      rafId = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(rafId);
    }

    setRiderS(targetS);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey]);

  // Project exact arc-length fraction `riderS` onto the real SVG path element geometry
  useEffect(() => {
    const deliveredNow = statusKey === "DELIVERED";
    const s = deliveredNow ? 0.945 : Math.max(0, Math.min(1, riderS));
    const el = routePathRef.current;
    if (el && typeof el.getTotalLength === "function") {
      const len = el.getTotalLength();
      if (len > 0) {
        const d = len * s;
        const pt = el.getPointAtLength(d);
        const behind = el.getPointAtLength(Math.max(0, d - 3));
        const ahead = el.getPointAtLength(Math.min(len, d + 3));
        const deg = deliveredNow
          ? 0
          : Math.max(-14, Math.min(14, (Math.atan2(ahead.y - behind.y, ahead.x - behind.x) * 180) / Math.PI));
        setRiderGeom({ x: pt.x, y: pt.y, angle: deg });
        return;
      }
    }
    const pt = cubicPoint(s);
    setRiderGeom({ x: pt.x, y: pt.y, angle: deliveredNow ? 0 : cubicAngleDeg(s) });
  }, [riderS, statusKey]);

  const handleAdvance = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
        method: "POST",
      });
      const json = (await res.json()) as { ok: boolean; order?: OrderView; message?: string };
      if (json.ok && json.order) {
        setOrder(json.order);
        onOrderUpdate?.(json.order);
      } else {
        setFeedback(json.message ?? "Could not advance stage.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Cancelled by customer" }),
      });
      const json = (await res.json()) as { ok: boolean; order?: OrderView; message?: string };
      if (json.ok && json.order) {
        setOrder(json.order);
        onOrderUpdate?.(json.order);
      } else {
        setFeedback(json.message ?? "Order cannot be cancelled now.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (!order) {
    return (
      <div className="my-2 flex items-center gap-2 rounded-2xl border border-border bg-white p-4 text-xs text-ink-muted">
        <span className="h-2 w-2 rounded-full bg-spice animate-ping" />
        Connecting to live tracker for <code className="font-mono text-ink">{orderId}</code>…
      </div>
    );
  }

  const cancelled = order.status === "CANCELLED";
  const delivered = order.status === "DELIVERED";
  const isRouteOpen = order.status === "OUT_FOR_DELIVERY" || delivered;
  const stageIdx = Math.max(0, STAGES.findIndex((s) => s.key === order.status));
  const activeStage = STAGES[stageIdx] ?? STAGES[0];

  const routeStrokePct = delivered ? 100 : Math.max(0, Math.min(100, riderS * 100));
  const rider = riderGeom;
  const riderAngle = riderGeom.angle;
  const totalQty = order.items.reduce((s, i) => s + i.quantity, 0);

  const heroClass = cancelled
    ? "bg-danger-soft text-ink border-b border-danger/20"
    : delivered
      ? "bg-[linear-gradient(120deg,#0c5a32_0%,#127241_58%,#199153_100%)] text-white"
      : order.status === "PREPARING"
        ? "bg-[linear-gradient(120deg,#082b7e_0%,#0959ec_58%,#1872f5_100%)] text-white"
        : "bg-[linear-gradient(120deg,#062a86_0%,#0959ec_58%,#2279ff_100%)] text-white";

  const stepBarPct = cancelled ? 0 : (stageIdx / (STAGES.length - 1)) * 100;

  return (
    <div className="order-tracker my-3 overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      {/* Swiggy/Zomato-style Hero Status Banner */}
      <div className={cn("relative overflow-hidden px-4 py-3.5 sm:px-5", heroClass)}>
        {!cancelled && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-white/10 blur-xl"
          />
        )}
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide",
                  cancelled
                    ? "bg-white text-danger border border-danger/25"
                    : delivered
                      ? "bg-lime-pop text-ink"
                      : "bg-white/15 text-white backdrop-blur-sm"
                )}
              >
                {!cancelled && !delivered && (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      streamConnected ? "bg-lime-pop animate-pulse" : "bg-white/70"
                    )}
                  />
                )}
                {activeStage.chipLabel}
              </span>
              {!cancelled && activeStage.nextLabel && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-semibold text-white/95">
                  Next: {activeStage.nextLabel}
                  <ArrowRight className="h-2.5 w-2.5" aria-hidden="true" />
                </span>
              )}
              <span
                className={cn(
                  "font-mono text-[11px] font-semibold",
                  cancelled ? "text-ink-muted" : "text-white/75"
                )}
              >
                {order.id}
              </span>
            </div>

            <h3
              className={cn(
                "mt-1.5 flex items-center gap-2 font-display text-lg font-extrabold tracking-tight sm:text-xl",
                cancelled ? "text-danger" : "text-white"
              )}
            >
              {cancelled ? (
                <>
                  <XCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
                  Order cancelled
                </>
              ) : (
                <>
                  {delivered && (
                    <Sparkles className="h-5 w-5 shrink-0 text-lime-pop tracker-badge-pop" aria-hidden="true" />
                  )}
                  {activeStage.headline}
                </>
              )}
            </h3>
            <p
              className={cn(
                "mt-0.5 text-xs",
                cancelled ? "text-ink-muted" : "text-white/88"
              )}
            >
              {cancelled
                ? `${order.restaurantName} · ₹${order.total} · Cancelled`
                : `${activeStage.subtitle}`}
            </p>
          </div>

          {/* Floating Swiggy/Zomato ETA Pill */}
          <div
            className={cn(
              "shrink-0 rounded-2xl px-3.5 py-2 text-center shadow-sm",
              cancelled
                ? "bg-white border border-danger/20 text-danger"
                : delivered
                  ? "bg-white text-cardamom tracker-badge-pop"
                  : "bg-white text-ink"
            )}
          >
            {delivered ? (
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                On time
              </div>
            ) : cancelled ? (
              <div className="text-xs font-bold">Refunded</div>
            ) : (
              <>
                <div className="flex items-center justify-center gap-1 font-display text-lg font-extrabold leading-none tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-spice" aria-hidden="true" />
                  {order.remainingEtaMinutes}
                  <span className="text-xs font-bold text-ink-muted">min</span>
                </div>
                <div className="mt-1 text-[9.5px] font-bold uppercase tracking-wider text-cardamom">
                  {streamConnected ? "Live ETA" : "Estimated"}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Pipeline Stage Centerpiece */}
      {!cancelled && !compact && (
        <div className="border-b border-border bg-[#f1f6ff] px-3 pt-3 pb-2.5 sm:px-4">
          {!isRouteOpen ? (
            /* Pre-dispatch stages: PLACED -> ACCEPTED -> PREPARING (unique animated kitchen visuals!) */
            <div className="flex flex-col items-center justify-between gap-3 rounded-xl border border-[#d6e4fb] bg-white px-4 py-4 sm:flex-row">
              <div className="flex items-center gap-3.5 min-w-0">
                {order.status === "PREPARING" ? (
                  /* Unique steaming cooking pot SVG */
                  <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-saffron-soft border border-saffron/25">
                    <svg viewBox="0 0 48 48" className="h-11 w-11" aria-hidden="true">
                      <path
                        d="M17 14 Q15 9 18 6"
                        fill="none"
                        stroke="#945405"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        className="tracker-steam-1"
                      />
                      <path
                        d="M24 13 Q22 8 25 5"
                        fill="none"
                        stroke="#945405"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        className="tracker-steam-2"
                      />
                      <path
                        d="M31 14 Q29 9 32 6"
                        fill="none"
                        stroke="#945405"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        className="tracker-steam-1"
                      />
                      <g className="tracker-pot-simmer">
                        <rect x="10" y="21" width="28" height="14" rx="5" fill="#0959ec" />
                        <rect x="8" y="18" width="32" height="4" rx="2" fill="#08193d" />
                        <rect x="20" y="15" width="8" height="3" rx="1.5" fill="#08193d" />
                        <circle cx="8" cy="24" r="2" fill="#08193d" />
                        <circle cx="40" cy="24" r="2" fill="#08193d" />
                      </g>
                      <rect
                        x="13"
                        y="38"
                        width="22"
                        height="3"
                        rx="1.5"
                        fill="#f59e0b"
                        className="tracker-heat-glow"
                      />
                    </svg>
                  </div>
                ) : order.status === "ACCEPTED" ? (
                  <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-cardamom-soft border border-cardamom/25 tracker-badge-pop">
                    <CheckCircle2 className="h-7 w-7 text-cardamom" aria-hidden="true" />
                    <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-lime-pop text-ink shadow-xs">
                      <Bike className="h-3 w-3" aria-hidden="true" />
                    </span>
                  </div>
                ) : (
                  <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-spice-soft border border-spice/20 tracker-ticket-pulse">
                    <Receipt className="h-7 w-7 text-spice" aria-hidden="true" />
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-extrabold text-ink">
                      {order.status === "PREPARING"
                        ? `${order.restaurantName} is cooking your meal`
                        : order.status === "ACCEPTED"
                          ? `${order.restaurantName} accepted your order`
                          : `Order ticket sent to ${order.restaurantName}`}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">{activeStage.wish}</p>
                </div>
              </div>

              {activeStage.nextLabel && (
                <div className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-canvas px-3 py-1.5 text-[11px] font-bold text-ink border border-border">
                  <Store className="h-3.5 w-3.5 text-spice" aria-hidden="true" />
                  <span>
                    Up next: <span className="text-spice">{activeStage.nextLabel}</span>
                  </span>
                </div>
              )}
            </div>
          ) : (
            /* Dispatch & Delivery: Smoothly opens the full-width city map and rides bike all the way HOME! */
            <div className="tracker-map-open">
              <div className="relative overflow-hidden rounded-xl border border-[#d6e4fb] bg-[#f3f7ff]">
                <div className="absolute left-2.5 top-2.5 z-10 inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-white/95 px-2.5 py-1 text-[10.5px] font-bold text-ink shadow-xs backdrop-blur-sm">
                  {delivered ? (
                    <>
                      <Check className="h-3 w-3 text-cardamom" aria-hidden="true" />
                      Delivered to your door
                    </>
                  ) : (
                    <>
                      <Navigation className="h-3 w-3 text-spice" aria-hidden="true" />
                      Rider heading home · {order.distanceKm} km
                    </>
                  )}
                </div>

                <svg
                  viewBox="0 0 600 108"
                  preserveAspectRatio="xMidYMid slice"
                  className="block h-32 w-full sm:h-36"
                  role="img"
                  aria-label={`Live route progress ${routeStrokePct}%`}
                >
                  {/* Seamless full-width stylized city blocks & park patches */}
                  <rect width="600" height="108" fill="#f3f7ff" />
                  <path
                    d="M-10 34 L610 22 M-10 78 L610 86 M110 0 L92 108 M235 0 L254 108 M370 0 L356 108 M492 0 L512 108"
                    stroke="#e0eaf9"
                    strokeWidth="7"
                  />
                  <rect x="130" y="38" width="66" height="28" rx="6" fill="#e4f4e4" />
                  <rect x="278" y="14" width="60" height="22" rx="6" fill="#e8f6e8" />
                  <rect x="176" y="74" width="64" height="22" rx="6" fill="#e8f0fc" />
                  <rect x="404" y="64" width="66" height="28" rx="6" fill="#e4f4e4" />
                  <rect x="524" y="66" width="52" height="26" rx="6" fill="#e8f0fc" />

                  {/* Remaining dashed road (also geometry reference for exact arc-length sync) */}
                  <path
                    ref={routePathRef}
                    d={ROUTE_PATH}
                    fill="none"
                    stroke="#b7cbe8"
                    strokeWidth="4.5"
                    strokeDasharray="6 5"
                    strokeLinecap="round"
                    className={!delivered ? "tracker-dash-flow" : undefined}
                  />

                  {/* Active travelled route — mathematically locked to the rider's exact arc-length */}
                  <path
                    d={ROUTE_PATH}
                    fill="none"
                    stroke={delivered ? "#127241" : "#0959ec"}
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    pathLength="100"
                    strokeDasharray="100"
                    strokeDashoffset={100 - routeStrokePct}
                  />

                  {/* Restaurant pin (start) */}
                  <g transform={`translate(${P0.x}, ${P0.y})`}>
                    <circle r="11" fill="#08193d" stroke="#ffffff" strokeWidth="2.5" />
                    <rect x="-4.5" y="-3.5" width="9" height="7" rx="1.5" fill="#baff32" />
                    <line x1="-5" y1="-3.5" x2="5" y2="-3.5" stroke="#ffffff" strokeWidth="1.5" />
                  </g>

                  {/* Pulsing destination home pin (end) */}
                  <g transform={`translate(${P3.x}, ${P3.y})`}>
                    <circle
                      r="11"
                      fill={delivered ? "#127241" : "#0959ec"}
                      opacity={delivered ? "0.22" : "0.3"}
                      className={!delivered ? "tracker-pin-ring" : undefined}
                    />
                    <circle
                      r="12"
                      fill={delivered ? "#127241" : "#0959ec"}
                      stroke="#ffffff"
                      strokeWidth="2.5"
                    />
                    <path
                      d="M -5 1 L 0 -4 L 5 1 M -3.2 0.8 V 4.8 H 3.2 V 0.8"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>

                  {/* Swiggy/Zomato-style Delivery Partner Riding Scooter (synced pixel-tight to route line!) */}
                  <g
                    transform={`translate(${rider.x.toFixed(2)}, ${rider.y.toFixed(2)}) rotate(${riderAngle.toFixed(1)})`}
                  >
                    <g className={!delivered ? "tracker-scooter-bob" : undefined}>
                      {!delivered && (
                        <>
                          <line
                            x1="-19"
                            y1="-4"
                            x2="-30"
                            y2="-4"
                            stroke="#0959ec"
                            strokeWidth="2"
                            strokeLinecap="round"
                            className="tracker-speed-1"
                          />
                          <line
                            x1="-18"
                            y1="2"
                            x2="-27"
                            y2="2"
                            stroke="#baff32"
                            strokeWidth="2"
                            strokeLinecap="round"
                            className="tracker-speed-2"
                          />
                          {/* Soft warm headlight beam ahead of the scooter */}
                          <polygon points="13,-3 30,-11 30,9" fill="#baff32" opacity="0.32" />
                        </>
                      )}

                      {/* Crisp white map pin pill badge framing the delivery partner */}
                      <circle
                        r="15.5"
                        fill="#ffffff"
                        stroke={delivered ? "#127241" : "#0959ec"}
                        strokeWidth="2.4"
                      />
                      {/* Ground shadow */}
                      <ellipse cx="0" cy="8.5" rx="9" ry="1.8" fill="#08193d" opacity="0.16" />

                      {/* Insulated food delivery bag mounted on rear */}
                      <rect x="-10.5" y="-5.5" width="7.2" height="7" rx="1.6" fill="#0959ec" />
                      <rect x="-10.5" y="-5.5" width="7.2" height="2" rx="0.8" fill="#baff32" />
                      <circle cx="-6.9" cy="-1.2" r="1" fill="#ffffff" />

                      {/* Rider torso (leaning forward, royal-blue jacket) */}
                      <path
                        d="M -2.5 2 L -1.2 -4.8 L 3.8 -3.6 L 2.2 2 Z"
                        fill="#08193d"
                      />
                      {/* Arms reaching to handlebars */}
                      <path
                        d="M 1.8 -3.8 L 6.4 -2.2"
                        fill="none"
                        stroke="#0959ec"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />

                      {/* Helmet + glossy visor */}
                      <circle cx="0.6" cy="-7.6" r="3.4" fill="#baff32" stroke="#08193d" strokeWidth="1" />
                      <path
                        d="M 1.4 -8.2 H 3.9 C 4.2 -7.2 3.8 -6.3 2.8 -6.2 H 1.2 Z"
                        fill="#08193d"
                      />

                      {/* Scooter body chassis + front shield + handlebar */}
                      <path
                        d="M -9.2 4.6 H 4.5 L 6.2 -3.6 L 4.4 -4.4"
                        fill="none"
                        stroke={delivered ? "#127241" : "#0959ec"}
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M -8 2.2 H 3.6 L 5 5 H -8.5 Z"
                        fill={delivered ? "#127241" : "#0959ec"}
                      />
                      {/* Tiny glowing headlamp */}
                      <circle cx="7.4" cy="-1.6" r="1.2" fill="#facc15" />

                      {/* Wheels with rims */}
                      <circle cx="-6.5" cy="5.8" r="2.8" fill="#08193d" />
                      <circle cx="-6.5" cy="5.8" r="1" fill="#e2e8f0" />
                      <circle cx="6.2" cy="5.8" r="2.8" fill="#08193d" />
                      <circle cx="6.2" cy="5.8" r="1" fill="#e2e8f0" />
                    </g>
                  </g>
                </svg>
              </div>

              <div className="mt-2 flex items-center justify-between px-1 text-[11px] font-semibold text-ink-muted tabular-nums">
                <span className="truncate max-w-[42%] text-ink">{order.restaurantName}</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-spice border border-border">
                  {delivered ? "Arrived · 0 m away" : `${order.distanceKm} km route`}
                </span>
                <span className={delivered ? "font-bold text-cardamom" : "text-ink"}>Your door</span>
              </div>
              {delivered && (
                <p className="mt-1.5 text-center text-[11.5px] font-semibold text-cardamom">
                  {activeStage.wish}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Connected Animated Stage Stepper */}
      {!cancelled && (
        <div className="px-4 py-4">
          <div className="relative">
            {/* Connecting track */}
            <div className="absolute left-[10%] right-[10%] top-4 h-1 rounded-full bg-surface-subtle" />
            <div
              className={cn(
                "absolute left-[10%] top-4 h-1 rounded-full transition-[width,background-color] duration-700 ease-out",
                delivered ? "bg-cardamom" : "bg-spice"
              )}
              style={{ width: `${Math.round(stepBarPct * 0.8)}%` }}
            />

            <div className="relative grid grid-cols-5 gap-1">
              {STAGES.map((stage, idx) => {
                const Icon = stage.icon;
                const done = idx < stageIdx || delivered;
                const current = idx === stageIdx && !delivered;
                return (
                  <div key={stage.key} className="flex flex-col items-center gap-1.5 text-center">
                    <div className="relative">
                      {current && (
                        <span
                          aria-hidden="true"
                          className="tracker-pin-ring absolute inset-0 rounded-full bg-spice/35"
                        />
                      )}
                      <div
                        className={cn(
                          "relative flex h-8 w-8 items-center justify-center rounded-full border-2 transition-[background-color,border-color,color,transform,box-shadow] duration-300 ease-out",
                          current
                            ? "border-spice bg-spice text-white shadow-sm scale-110"
                            : done
                              ? "border-cardamom bg-cardamom text-white"
                              : "border-border bg-white text-ink-muted"
                        )}
                      >
                        {done && idx < stageIdx ? (
                          <Check className="h-4 w-4 stroke-[2.6]" aria-hidden="true" />
                        ) : (
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        )}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "text-[10.5px] leading-tight",
                        current
                          ? "font-bold text-spice"
                          : done
                            ? "font-semibold text-ink"
                            : "text-ink-muted"
                      )}
                    >
                      {stage.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Order items list */}
      <div className="order-lines border-t border-border bg-canvas/35">
        <p className="mb-1 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-ink-muted">
          <span>
            {order.restaurantName} · {totalQty} {totalQty === 1 ? "item" : "items"}
          </span>
          <span className="font-mono text-xs text-ink tabular-nums">₹{order.total}</span>
        </p>
        {order.items.map((item) => (
          <div key={item.dishId}>
            <FoodArt name={item.name} dishId={item.dishId} />
            <span>
              {item.quantity} × {item.name}
            </span>
            <strong>₹{item.lineTotal}</strong>
          </div>
        ))}
      </div>

      {/* Recent Event Timeline */}
      {!compact && order.events.length > 0 && (
        <div className="space-y-2 border-t border-border px-4 py-3">
          {order.events
            .slice(-4)
            .reverse()
            .map((ev, i) => (
              <div key={ev.id} className="flex items-start justify-between gap-3 text-xs">
                <div className="flex items-start gap-2 min-w-0">
                  <span
                    className={cn(
                      "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                      i === 0 ? (delivered ? "bg-cardamom" : "bg-spice") : "bg-border-strong"
                    )}
                  />
                  <span className={i === 0 ? "font-semibold text-ink" : "text-ink-muted"}>
                    {ev.message}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[10.5px] text-ink-muted tabular-nums">
                  {new Date(ev.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
              </div>
            ))}
        </div>
      )}

      {feedback && (
        <div className="border-t border-border bg-spice-soft px-4 py-2 text-xs font-medium text-spice">
          {feedback}
        </div>
      )}

      {/* Simulator Controls */}
      {!delivered && !cancelled && (
        <div className="flex items-center justify-between gap-2 border-t border-border bg-canvas/55 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAdvance}
              className="inline-flex items-center gap-1.5 rounded-full bg-spice px-3.5 py-1.5 text-xs font-bold text-white hover:bg-spice-dark disabled:opacity-50"
            >
              <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
              Advance stage
            </button>
            <span className="hidden sm:inline text-[10.5px] text-ink-muted">
              {streamConnected ? "Live SSE" : formatRelativeTime(order.updatedAt)}
            </span>
          </div>
          <button
            type="button"
            disabled={busy || !order.cancellable}
            onClick={handleCancel}
            title={
              order.cancellable
                ? "Cancel before kitchen preparation starts"
                : "Cannot cancel after kitchen starts preparing"
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-45"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {order.cancellable ? "Cancel order" : "Locked"}
          </button>
        </div>
      )}
    </div>
  );
}
