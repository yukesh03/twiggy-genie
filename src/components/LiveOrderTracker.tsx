"use client";

import { useEffect, useState } from "react";
import {
  Bike,
  CheckCircle2,
  ChefHat,
  Clock,
  FastForward,
  Home,
  Receipt,
  XCircle,
} from "lucide-react";
import type { OrderStatus, OrderView } from "@/lib/types";
import { FoodArt } from "./FoodArt";
import { cn, formatRelativeTime } from "@/lib/utils";

const STAGES: Array<{
  key: OrderStatus;
  label: string;
  icon: typeof Receipt;
}> = [
  { key: "PLACED", label: "Placed", icon: Receipt },
  { key: "ACCEPTED", label: "Accepted", icon: CheckCircle2 },
  { key: "PREPARING", label: "Preparing", icon: ChefHat },
  { key: "OUT_FOR_DELIVERY", label: "On the way", icon: Bike },
  { key: "DELIVERED", label: "Delivered", icon: Home },
];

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
      <div className="my-2 rounded-2xl border border-border bg-white p-4 text-xs text-ink-muted">
        Connecting to live tracker for <code className="font-mono">{orderId}</code>...
      </div>
    );
  }

  const cancelled = order.status === "CANCELLED";
  const delivered = order.status === "DELIVERED";
  const stageIdx = STAGES.findIndex((s) => s.key === order.status);

  // Rider X coordinate along mini SVG route
  const riderPct =
    order.status === "OUT_FOR_DELIVERY"
      ? 68
      : order.status === "DELIVERED"
        ? 92
        : order.status === "PREPARING"
          ? 34
          : 12;

  return (
    <div className="order-tracker my-3 overflow-hidden rounded-2xl border border-border bg-white">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas/60 px-4 py-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold text-ink">
              {order.id}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                cancelled
                  ? "bg-danger-soft text-danger"
                  : delivered
                    ? "bg-cardamom-soft text-cardamom"
                    : "bg-saffron-soft text-saffron"
              )}
            >
              {!cancelled && !delivered && streamConnected && (
                <span className="h-1.5 w-1.5 rounded-full bg-saffron animate-pulse" />
              )}
              {order.status.replaceAll("_", " ")}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-muted">
            {order.restaurantName} · ₹{order.total} · {order.items.reduce((s, i) => s + i.quantity, 0)} {order.items.length === 1 && order.items[0].quantity === 1 ? "item" : "items"}
          </p>
        </div>

        <div className="text-right">
          {delivered ? (
            <span className="text-xs font-semibold text-cardamom">Arrived</span>
          ) : cancelled ? (
            <span className="text-xs font-semibold text-spice">Cancelled</span>
          ) : (
            <div className="inline-flex items-center gap-1 font-mono text-sm font-bold text-ink tabular-nums">
              <Clock className="h-3.5 w-3.5 text-spice" aria-hidden="true" />
              {order.remainingEtaMinutes} min
            </div>
          )}
          <div className="text-[10.5px] text-ink-muted">
            {streamConnected ? "Live SSE stream" : formatRelativeTime(order.updatedAt)}
          </div>
        </div>
      </div>

      <div className="order-lines">
        {order.items.map(item => (
          <div key={item.dishId}>
            <FoodArt name={item.name} />
            <span>{item.quantity} × {item.name}</span>
            <strong>₹{item.lineTotal}</strong>
          </div>
        ))}
      </div>
      {/* Progress Stepper */}
      {!cancelled && (
        <div className="px-4 py-4">
          <div className="grid grid-cols-5 gap-1">
            {STAGES.map((stage, idx) => {
              const Icon = stage.icon;
              const done = idx <= stageIdx;
              const current = idx === stageIdx;
              return (
                <div key={stage.key} className="flex flex-col items-center text-center gap-1.5">
                  <div
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full border transition-colors",
                      current
                        ? "border-spice bg-spice text-white"
                        : done
                          ? "border-cardamom bg-cardamom-soft text-cardamom"
                          : "border-border bg-surface-subtle text-ink-muted"
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <span
                    className={cn(
                      "text-[10.5px] leading-tight",
                      done ? "font-semibold text-ink" : "text-ink-muted"
                    )}
                  >
                    {stage.label}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Mini SVG route visualization */}
          {!compact && (
            <div className="mt-4 rounded-xl bg-surface-subtle/70 px-3 py-2">
              <svg
                viewBox="0 0 360 34"
                className="h-8 w-full"
                role="img"
                aria-label={`Delivery progress ${order.progressPercent}%`}
              >
                <line
                  x1="28"
                  y1="17"
                  x2="332"
                  y2="17"
                  stroke="#cbd8ec"
                  strokeWidth="3"
                  strokeDasharray="6 5"
                  strokeLinecap="round"
                />
                <line
                  x1="28"
                  y1="17"
                  x2={28 + (304 * riderPct) / 100}
                  y2="17"
                  stroke="#125ff6"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <circle cx="28" cy="17" r="6" fill="#08193d" />
                <circle cx="332" cy="17" r="6" fill="#125ff6" />
                <circle
                  cx={28 + (304 * riderPct) / 100}
                  cy="17"
                  r="8"
                  fill="#92e314"
                  stroke="#ffffff"
                  strokeWidth="2.5"
                />
              </svg>
              <div className="flex justify-between text-[10.5px] text-ink-muted tabular-nums">
                <span>{order.restaurantName}</span>
                <span>{order.distanceKm} km</span>
                <span>Your door</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Recent Event Timeline */}
      {!compact && order.events.length > 0 && (
        <div className="border-t border-border px-4 py-3 space-y-1.5">
          {order.events.slice(-4).reverse().map((ev) => (
            <div key={ev.id} className="flex items-start justify-between gap-3 text-xs">
              <span className="text-ink">{ev.message}</span>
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

      {/* Demo Controls */}
      {!delivered && !cancelled && (
        <div className="flex items-center justify-between gap-2 border-t border-border bg-canvas/50 px-4 py-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleAdvance}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:border-border-strong disabled:opacity-50"
          >
            <FastForward className="h-3.5 w-3.5 text-cardamom" aria-hidden="true" />
            Advance stage
          </button>
          <button
            type="button"
            disabled={busy || !order.cancellable}
            onClick={handleCancel}
            title={
              order.cancellable
                ? "Cancel before kitchen preparation starts"
                : "Cannot cancel after kitchen starts preparing"
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-spice hover:bg-spice-soft disabled:cursor-not-allowed disabled:opacity-45"
          >
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {order.cancellable ? "Cancel order" : "Locked"}
          </button>
        </div>
      )}
    </div>
  );
}
