"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: "Search restaurants",
  get_menu: "Inspect menu",
  search_dishes: "Search safe dishes",
  add_to_cart: "Add to cart",
  update_cart_item: "Update cart quantity",
  view_cart: "Check cart",
  preview_order: "Generate order preview",
  place_order: "Place confirmed order",
  track_order: "Track order status",
  cancel_order: "Cancel order",
  get_order_history: "Check past orders",
  get_suggestions: "Check weather & picks",
  get_restaurant: "Get restaurant & menu",
  get_cart: "View current cart",
  clear_cart: "Empty cart",
  get_saved_addresses: "List saved addresses",
  get_profile: "Read safety profile",
};

export function ToolTraceCard({
  toolName,
  state,
  input,
  output,
}: {
  toolName: string;
  state?: string;
  input?: unknown;
  output?: unknown;
}) {
  const [open, setOpen] = useState(false);

  const outObj =
    output && typeof output === "object"
      ? (output as Record<string, unknown>)
      : null;

  const isPending = state === "input-streaming" || state === "input-available" || !output;
  const isError = Boolean(outObj && outObj.ok === false);
  const injectionsCaught = Number(outObj?.injections_neutralized ?? 0);
  const restaurantInjected = Boolean(
    outObj?.restaurant &&
      typeof outObj.restaurant === "object" &&
      (outObj.restaurant as Record<string, unknown>).injectionDetected
  );
  const hasInjectionShield = injectionsCaught > 0 || restaurantInjected;

  const label = TOOL_LABELS[toolName] ?? toolName;

  return (
    <div className="tool-trace my-1.5 rounded-xl border border-border bg-white text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-subtle/60 rounded-xl transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2">
          {isPending ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-spice" />
          ) : isError ? (
            <XCircle className="h-3.5 w-3.5 shrink-0 text-spice" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-cardamom" />
          )}
          <span className="truncate font-medium text-ink">{label}</span>
          <code className="hidden rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted sm:inline">
            {toolName}
          </code>
          {hasInjectionShield && (
            <span className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-2 py-0.5 text-[10.5px] font-semibold text-saffron">
              <ShieldAlert className="h-3 w-3" />
              Injection blocked
            </span>
          )}
          {isError && (
            <span className="inline-flex items-center gap-1 rounded-full bg-spice-soft px-2 py-0.5 text-[10.5px] font-semibold text-spice">
              Guardrail block
            </span>
          )}
          {!isPending && !isError && toolName === "preview_order" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-cardamom-soft px-2 py-0.5 text-[10.5px] font-semibold text-cardamom">
              <ShieldCheck className="h-3 w-3" />
              Receipt issued
            </span>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-1 text-ink-muted">
          <Wrench className="h-3 w-3" />
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {open && (
        <div
          className={cn(
            "space-y-2 border-t border-border bg-canvas/80 px-3 py-2.5 font-mono text-[11px]"
          )}
        >
          {input !== undefined && (
            <div>
              <div className="mb-1 text-[10px] font-semibold text-ink-muted">Input</div>
              <pre className="max-h-36 overflow-auto rounded-lg bg-white p-2 text-ink border border-border">
                {JSON.stringify(input, null, 2)}
              </pre>
            </div>
          )}
          {output !== undefined && (
            <div>
              <div className="mb-1 text-[10px] font-semibold text-ink-muted">MCP Output</div>
              <pre className="max-h-56 overflow-auto rounded-lg bg-white p-2 text-ink border border-border">
                {JSON.stringify(output, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
