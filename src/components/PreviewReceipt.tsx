"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Lock,
  MapPin,
  ShieldCheck,
  X,
} from "lucide-react";
import type { PreviewOrderResult } from "@/lib/types";
import { FssaiMark } from "./FoodMark";

export function PreviewReceipt({
  preview,
  onConfirm,
  onCancel,
  confirming,
  placed,
}: {
  preview: PreviewOrderResult;
  onConfirm?: (preview: PreviewOrderResult) => void;
  onCancel?: () => void;
  confirming?: boolean;
  placed?: boolean;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    Math.max(
      0,
      Math.floor((new Date(preview.expires_at).getTime() - Date.now()) / 1000)
    )
  );

  useEffect(() => {
    const timer = setInterval(() => {
      const rem = Math.max(
        0,
        Math.floor((new Date(preview.expires_at).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
    }, 1000);
    return () => clearInterval(timer);
  }, [preview.expires_at]);

  const expired = secondsLeft <= 0 && !placed;
  const totalPct = Math.min(
    100,
    Math.round((secondsLeft / Math.max(1, preview.expires_in_seconds)) * 100)
  );
  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;

  return (
    <div className="receipt-edge my-3 max-w-md rounded-t-2xl border border-b-0 border-border bg-white shadow-[0_6px_24px_rgba(23,32,38,0.06)]">
      {/* Receipt Header */}
      <div className="flex items-start justify-between gap-3 border-b border-dashed border-border-strong px-4 py-3.5">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cardamom">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Order preview ticket
          </div>
          <h4 className="mt-0.5 font-display text-[17px] font-bold text-ink">
            {preview.restaurant.name}
          </h4>
          <p className="text-xs text-ink-muted">
            {preview.restaurant.cuisine} in {preview.restaurant.city}
          </p>
        </div>
        <div className="text-right">
          <div className="rounded-md bg-surface-subtle px-2 py-1 font-mono text-[10.5px] font-medium text-ink">
            {preview.confirmation_id.slice(0, 14)}
          </div>
          <div className="mt-1 flex items-center justify-end gap-1 font-mono text-[10.5px] text-ink-muted tabular-nums">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {placed
              ? "Confirmed"
              : expired
                ? "Expired"
                : `${mins}:${String(secs).padStart(2, "0")}`}
          </div>
        </div>
      </div>

      {/* Expiry Bar */}
      {!placed && (
        <div className="h-1 w-full bg-surface-subtle overflow-hidden">
          <div
            className={`h-full transition-[width,background-color] duration-1000 ease-linear ${
              expired ? "bg-spice" : secondsLeft < 60 ? "bg-saffron" : "bg-cardamom"
            }`}
            style={{ width: `${totalPct}%` }}
          />
        </div>
      )}

      {/* Items */}
      <div className="space-y-2 px-4 py-3 border-b border-dashed border-border">
        {preview.items.map((item) => (
          <div
            key={item.dish_id}
            className="flex items-center justify-between gap-2 text-[13px]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <FssaiMark vegType={item.veg_type} />
              <span className="truncate font-medium text-ink">
                {item.quantity}× {item.name}
              </span>
            </div>
            <span className="shrink-0 font-mono text-ink tabular-nums">
              ₹{item.line_total}
            </span>
          </div>
        ))}
      </div>

      {/* Pricing */}
      <div className="space-y-1 px-4 py-3 text-xs border-b border-dashed border-border">
        <div className="flex justify-between text-ink-muted">
          <span>Item subtotal</span>
          <span className="font-mono tabular-nums">₹{preview.pricing.subtotal}</span>
        </div>
        <div className="flex justify-between text-ink-muted">
          <span>Delivery ({preview.eta.distance_km} km)</span>
          <span className="font-mono tabular-nums">
            {preview.pricing.delivery_fee === 0
              ? "FREE"
              : `₹${preview.pricing.delivery_fee}`}
          </span>
        </div>
        <div className="flex justify-between text-ink-muted">
          <span>GST (5%)</span>
          <span className="font-mono tabular-nums">₹{preview.pricing.taxes}</span>
        </div>
        <div className="flex justify-between pt-2 border-t border-border text-[14.5px] font-bold text-ink">
          <span>Total to pay</span>
          <span className="font-mono tabular-nums">₹{preview.pricing.total}</span>
        </div>
      </div>

      {/* Address & Safety Stamps */}
      <div className="space-y-2.5 px-4 py-3">
        <div className="flex items-start gap-2 text-xs text-ink-muted">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-spice" aria-hidden="true" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-medium text-ink">
              <span className="break-words">{preview.delivery_address}</span>
              <Lock className="h-3 w-3 shrink-0 text-cardamom" aria-label="Address locked to profile" />
            </div>
            <div className="tabular-nums">
              ETA {preview.eta.total_eta_minutes} min (prep {preview.eta.prep_minutes}m + travel {preview.eta.travel_minutes}m)
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-cardamom-soft px-2 py-0.5 text-[11px] font-semibold text-cardamom">
            <Check className="h-3 w-3" /> Diet: {preview.guardrails.user_diet}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-cardamom-soft px-2 py-0.5 text-[11px] font-semibold text-cardamom">
            <Check className="h-3 w-3" />{" "}
            {preview.guardrails.user_allergens.length > 0
              ? `No ${preview.guardrails.user_allergens.join(", ")}`
              : "Allergen check OK"}
          </span>
        </div>

        {preview.warnings
          .filter(
            (w) =>
              !(
                preview.guardrails.requires_high_value_reconfirm &&
                /high-value order/i.test(w)
              )
          )
          .map((w, i) => (
            <div
              key={i}
              className="flex items-start gap-2 rounded-xl border border-saffron/35 bg-saffron-soft/80 px-3 py-2 text-xs text-ink"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-saffron" aria-hidden="true" />
              <span>{w}</span>
            </div>
          ))}

        {preview.guardrails.requires_high_value_reconfirm && (
          <div className="flex items-start gap-2 rounded-xl border border-saffron/40 bg-saffron-soft px-3 py-2 text-xs text-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-saffron" aria-hidden="true" />
            <div>
              <strong>High-value check:</strong> Total ₹{preview.pricing.total} exceeds ₹
              {preview.guardrails.high_value_threshold}. Explicit second confirmation is required.
            </div>
          </div>
        )}

        {!placed && onConfirm && (
          <div className="flex items-center gap-2 pt-1 pb-2">
            <button
              type="button"
              disabled={expired || confirming}
              onClick={() => onConfirm(preview)}
              className="flex-1 rounded-full bg-spice px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-spice-dark disabled:cursor-not-allowed disabled:bg-border-strong"
            >
              {confirming
                ? "Placing..."
                : expired
                  ? "Preview expired"
                  : preview.guardrails.requires_high_value_reconfirm
                    ? `Confirm ₹${preview.pricing.total} Order`
                    : "Yes, Place Order"}
            </button>
            {onCancel && (
              <button
                type="button"
                aria-label="Cancel preview"
                onClick={onCancel}
                className="inline-flex items-center justify-center rounded-full border border-border px-3 py-2 text-xs font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
