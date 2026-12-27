"use client";

import { useState, useEffect, useRef } from "react";
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
} from "lucide-react";
import type { CartView, PreviewOrderResult } from "@/lib/types";
import { FoodArt } from "./FoodArt";
import { FssaiMark } from "./FoodMark";
import { PreviewReceipt } from "./PreviewReceipt";
import { cn } from "@/lib/utils";

export function CartPanel({
  cart,
  userBudget,
  userDiet,
  userAllergens,
  onUpdateQty,
  onClear,
  onPreview,
  onConfirmOrder,
  onCreateGroup,
  activePreview,
  busy,
}: {
  cart: CartView | null;
  userBudget: number;
  userDiet: string;
  userAllergens: string[];
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreview: () => void;
  onConfirmOrder: (preview: PreviewOrderResult) => void;
  onCreateGroup: () => void;
  activePreview: PreviewOrderResult | null;
  busy?: boolean;
}) {
  const [groupBusy, setGroupBusy] = useState(false);

  const receipt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (activePreview) receipt.current?.scrollIntoView({ block: "nearest" });
  }, [activePreview]);

  const handleGroupClick = async () => {
    setGroupBusy(true);
    try {
      await onCreateGroup();
    } finally {
      setGroupBusy(false);
    }
  };

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    return (
      <aside className="cart-panel flex h-full flex-col rounded-2xl border border-border bg-white p-5">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-ink">Your cart</h2>
          <ShoppingBag className="h-4 w-4 text-ink-muted" aria-hidden="true" />
        </div>
        <div className="my-auto py-5 flex flex-1 flex-col items-center justify-center text-center px-4">
          <div className="empty-cart">
            <ShoppingBag className="size-10" aria-hidden="true" />
          </div>
          <p className="mt-3 text-sm font-semibold text-ink">Your cart is empty</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Add a dish from the menu or ask Genie to find your next meal.
          </p>
          <button
            type="button"
            disabled={groupBusy}
            onClick={handleGroupClick}
            className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-2 text-xs font-semibold text-ink hover:bg-surface-subtle"
          >
            <Users className="h-3.5 w-3.5 text-spice" aria-hidden="true" />
            {groupBusy ? "Creating..." : "Start group order"}
          </button>
        </div>

        <div className="mt-6 rounded-xl bg-cardamom-soft/70 p-3 text-xs text-cardamom">
          <div className="flex items-center gap-1.5 font-semibold">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Your preferences
          </div>
          <p className="mt-0.5 text-[11px] text-cardamom/90">
            {userDiet} · Excludes{" "}
            {userAllergens.length ? userAllergens.join(", ") : "none"} · Budget ₹
            {userBudget}
          </p>
        </div>
      </aside>
    );
  }

  const budgetPct = Math.min(100, Math.round((cart.pricing.total / Math.max(1, userBudget)) * 100));

  return (
    <aside className="cart-panel flex h-full flex-col rounded-2xl border border-border bg-white overflow-hidden">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="truncate font-display text-base font-bold text-ink">
              {cart.restaurant.name}
            </h2>
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                cart.restaurant.isOpen
                  ? "bg-cardamom-soft text-cardamom"
                  : "bg-spice-soft text-spice"
              )}
            >
              {cart.restaurant.isOpen ? "Open" : "Closed"}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-ink-muted tabular-nums">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden="true" />
              ETA {cart.etaMinutes} min
            </span>
            <span>{cart.restaurant.distanceKm} km</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClear}
          title="Clear cart"
          aria-label="Clear cart"
          className="rounded-lg p-1.5 text-ink-muted hover:bg-spice-soft hover:text-spice"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* Items */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {cart.items.map((item) => (
          <div key={item.dishId} className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <FoodArt name={item.name} dishId={item.dishId} />
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-ink">
                  <FssaiMark vegType={item.vegType} className="mr-1 align-middle" />{item.name}
                </div>
                <div className="font-mono text-[11.5px] text-ink-muted tabular-nums">
                  ₹{item.unitPrice} each
                </div>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1">
              <div className="inline-flex items-center rounded-full border border-border bg-canvas">
                <button
                  type="button"
                  aria-label={`Decrease quantity of ${item.name}`}
                  onClick={() => onUpdateQty(item.dishId, item.quantity - 1)}
                  className="p-2 text-spice hover:text-ink"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="w-6 text-center font-mono text-xs font-semibold tabular-nums">
                  {item.quantity}
                </span>
                <button
                  type="button"
                  aria-label={`Increase quantity of ${item.name}`}
                  onClick={() => onUpdateQty(item.dishId, item.quantity + 1)}
                  className="p-2 text-spice hover:text-ink"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <span className="font-mono text-[11.5px] font-semibold text-ink tabular-nums">
                ₹{item.lineTotal}
              </span>
            </div>
          </div>
        ))}

        {/* Guardrail Ledger */}
        <div className="rounded-xl border border-border bg-canvas/80 p-3 space-y-1.5 text-[11.5px]">
          <div className="flex items-center gap-1.5 font-semibold text-cardamom">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {cart.guardrails.allSafe ? "All safety checks passed" : "Guardrail alert"}
          </div>
          {cart.guardrails.warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-1.5 text-saffron">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{w}</span>
            </div>
          ))}
        </div>

        {/* Free delivery meter */}
        {cart.pricing.amountToFreeDelivery > 0 ? (
          <div className="text-[11px] text-ink-muted">
            Add <strong className="text-ink tabular-nums">₹{cart.pricing.amountToFreeDelivery}</strong> more for free delivery
            <div className="mt-1 h-1.5 w-full rounded-full bg-surface-subtle overflow-hidden">
              <div
                className="h-full bg-cardamom"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (cart.pricing.subtotal / cart.pricing.freeDeliveryThreshold) * 100
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        ) : (
          <div className="text-[11px] font-semibold text-cardamom">
            Free delivery unlocked
          </div>
        )}

        {activePreview && (
          <div ref={receipt} className="pb-3">
            <PreviewReceipt
              preview={activePreview}
              onConfirm={onConfirmOrder}
              confirming={busy}
            />
          </div>
        )}
      </div>

      {/* Footer Totals + Actions */}
      <div className="border-t border-border bg-canvas/60 px-4 py-3.5 space-y-2.5">
        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-ink-muted">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">₹{cart.pricing.subtotal}</span>
          </div>
          <div className="flex justify-between text-ink-muted">
            <span>Delivery</span>
            <span className="font-mono tabular-nums">
              {cart.pricing.deliveryFee === 0 ? "FREE" : `₹${cart.pricing.deliveryFee}`}
            </span>
          </div>
          <div className="flex justify-between text-ink-muted">
            <span>GST (5%)</span>
            <span className="font-mono tabular-nums">₹{cart.pricing.taxes}</span>
          </div>
          <div className="flex justify-between pt-1.5 border-t border-border text-sm font-bold text-ink">
            <span>Total</span>
            <span className="text-base text-spice tabular-nums">₹{cart.pricing.total}</span>
          </div>
        </div>

        {/* Default budget gauge */}
        <div>
          <div className="flex justify-between text-[10.5px] text-ink-muted tabular-nums">
            <span>Budget usage</span>
            <span className={cart.guardrails.overUserBudget ? "text-saffron font-semibold" : ""}>
              ₹{cart.pricing.total} / ₹{userBudget}
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full rounded-full bg-surface-subtle overflow-hidden">
            <div
              className={cn(
                "h-full transition-[width,background-color] duration-300 ease-out",
                cart.guardrails.requiresHighValueReconfirm
                  ? "bg-spice"
                  : cart.guardrails.overUserBudget
                    ? "bg-saffron"
                    : "bg-cardamom"
              )}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy || !cart.guardrails.allSafe}
            onClick={onPreview}
            className="flex-1 rounded-full bg-lime-pop px-4 py-2.5 text-sm font-extrabold text-ink hover:bg-lime-300 disabled:cursor-not-allowed disabled:bg-border-strong"
          >
            {busy ? "Working..." : activePreview ? "Refresh Preview" : "Preview Order"}
          </button>
          <button
            type="button"
            disabled={groupBusy}
            onClick={handleGroupClick}
            title="Share group order link with friends"
            aria-label="Share group order link"
            className="inline-flex items-center justify-center rounded-full border border-border bg-white px-3 py-2.5 text-ink hover:bg-surface-subtle"
          >
            <Users className="h-4 w-4 text-spice" />
          </button>
        </div>
      </div>
    </aside>
  );
}
