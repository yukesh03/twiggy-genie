"use client";

import { Clock, Plus, ShieldBan, Star } from "lucide-react";
import type { EvaluatedDish } from "@/lib/types";
import { FssaiMark, JainBadge, SpiceMeter } from "./FoodMark";
import { cn } from "@/lib/utils";

export function DishCard({
  dish,
  onAdd,
  adding,
  compact,
}: {
  dish: EvaluatedDish;
  onAdd?: (dish: EvaluatedDish) => void;
  adding?: boolean;
  compact?: boolean;
}) {
  const isClosed = dish.restaurantIsOpen === false;
  const blocked = !dish.isSafeForUser || isClosed;

  return (
    <div
      className={cn(
        "flex flex-col justify-between rounded-2xl border bg-white p-3.5 transition-colors",
        blocked
          ? "border-border/80 bg-surface-subtle/50 opacity-85"
          : "border-border hover:border-border-strong"
      )}
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <FssaiMark vegType={dish.vegType} />
            <h4 className="truncate font-medium text-ink text-[14px]">
              {dish.name}
            </h4>
          </div>
          <span className="shrink-0 font-mono text-[13.5px] font-semibold text-ink tabular-nums">
            ₹{dish.price}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-ink-muted">
          {!compact && <span className="truncate">{dish.restaurantName}</span>}
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Star className="h-3 w-3 fill-saffron text-saffron" aria-hidden="true" />
            {dish.rating.toFixed(1)}
          </span>
          <span
            className="inline-flex items-center gap-1 tabular-nums"
            title={`Prep ${dish.prepMinutes}m + Travel ${dish.travelMinutes}m (${dish.distanceKm} km)`}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            {dish.etaMinutes} min
          </span>
          <SpiceMeter level={dish.spiceLevel} />
          {dish.jainFriendly && <JainBadge />}
        </div>

        {dish.allergens.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {dish.allergens.map((a) => (
              <span
                key={a}
                className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-[10.5px] font-medium text-ink-muted"
              >
                {a.replace("_", " ")}
              </span>
            ))}
          </div>
        )}

        {blocked && (
          <div className="flex items-center gap-1.5 rounded-lg bg-spice-soft px-2 py-1 text-[11px] font-medium text-spice">
            <ShieldBan className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {isClosed
                ? "Restaurant closed"
                : dish.blockedReasons.join(", ")}
            </span>
          </div>
        )}
      </div>

      {onAdd && (
        <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-border/60">
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            est. ₹{dish.estimatedTotalWithDelivery} total
          </span>
          <button
            type="button"
            disabled={blocked || adding}
            onClick={() => onAdd(dish)}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
              blocked
                ? "cursor-not-allowed bg-surface-subtle text-ink-muted"
                : "bg-spice text-white hover:bg-spice-dark"
            )}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {adding ? "Adding..." : blocked ? "Blocked" : "Add"}
          </button>
        </div>
      )}
    </div>
  );
}
