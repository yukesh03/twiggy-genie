import { Flame, Leaf } from "lucide-react";
import type { VegType } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Authentic Indian FSSAI-style veg / egg / non-veg square mark */
export function FssaiMark({
  vegType,
  className,
}: {
  vegType: VegType | string;
  className?: string;
}) {
  const isVeg = vegType === "veg";
  const isEgg = vegType === "egg";
  const borderColor = isVeg
    ? "border-cardamom"
    : isEgg
      ? "border-saffron"
      : "border-danger";
  const dotColor = isVeg
    ? "bg-cardamom"
    : isEgg
      ? "bg-saffron"
      : "bg-danger";
  const title = isVeg ? "Vegetarian" : isEgg ? "Contains Egg" : "Non-vegetarian";

  return (
    <span
      title={title}
      aria-label={title}
      className={cn(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] bg-white",
        borderColor,
        className
      )}
    >
      {isVeg || isEgg ? (
        <span className={cn("h-2 w-2 rounded-full", dotColor)} />
      ) : (
        <span
          className="h-0 w-0 border-x-[4px] border-b-[7px] border-x-transparent border-b-danger"
          aria-hidden="true"
        />
      )}
    </span>
  );
}

export function JainBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-cardamom-soft px-2 py-0.5 text-[11px] font-semibold text-cardamom">
      <Leaf className="h-3 w-3" aria-hidden="true" />
      Jain
    </span>
  );
}

export function SpiceMeter({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  if (clamped === 0) {
    return (
      <span className="text-[11px] font-medium text-ink-muted">No spice</span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-0.5"
      title={`Spice level ${clamped} of 5`}
      aria-label={`Spice level ${clamped} of 5`}
    >
      {Array.from({ length: 5 }).map((_, i) => (
        <Flame
          key={i}
          className={cn(
            "h-3 w-3",
            i < clamped ? "fill-orange-500 text-orange-500" : "text-border-strong"
          )}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}
