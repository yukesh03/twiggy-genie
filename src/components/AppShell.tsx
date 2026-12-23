"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  CloudRain,
  Compass,
  LogOut,
  MessageSquareText,
  Package,
  Settings2,
  ShieldCheck,
  Sun,
  Terminal,
  UtensilsCrossed,
} from "lucide-react";
import type { UserProfile } from "@/lib/types";
import type { WeatherContext } from "@/lib/suggestions";
import { allergenLabel, dietLabel } from "@/lib/guardrails";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "Genie Chat", icon: MessageSquareText },
  { href: "/browse", label: "Browse Menu", icon: Compass },
  { href: "/orders", label: "Orders", icon: Package },
  { href: "/mcp-console", label: "MCP & Safety", icon: Terminal },
];

export function BrandMark() {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-spice text-white shadow-sm">
        <UtensilsCrossed className="h-4.5 w-4.5" aria-hidden="true" />
      </span>
      <div>
        <div className="font-display text-[17px] font-extrabold leading-none tracking-tight text-ink">
          Twiggy Genie
        </div>
        <div className="mt-0.5 font-mono text-[10px] font-medium text-ink-muted">
          MCP Commerce Agent
        </div>
      </div>
    </Link>
  );
}

export function SidebarNav({
  user,
  weather,
  onEditProfile,
}: {
  user: UserProfile | null;
  weather?: WeatherContext | null;
  onEditProfile?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  };

  return (
    <>
      {/* Desktop Left Rail */}
      <nav
        aria-label="Primary navigation"
        className="hidden lg:flex sticky top-0 h-screen w-[244px] shrink-0 flex-col justify-between border-r border-border bg-white/85 px-4 py-5 overflow-y-auto"
      >
        <div className="space-y-6">
          <BrandMark />

          {weather && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-canvas px-3 py-2 text-xs">
              {weather.isRainy ? (
                <CloudRain className="h-4 w-4 shrink-0 text-cardamom" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4 shrink-0 text-saffron" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="truncate font-semibold text-ink">
                  {weather.city} · {weather.temperatureC}°C
                </div>
                <div className="truncate text-[11px] text-ink-muted">
                  {weather.condition}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition-colors",
                    active ? "text-ink font-semibold" : "text-ink-muted hover:text-ink"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-xl bg-surface-subtle"
                    />
                  )}
                  <Icon
                    className={cn(
                      "relative z-10 h-4 w-4",
                      active ? "text-spice" : "text-ink-muted"
                    )}
                    aria-hidden="true"
                  />
                  <span className="relative z-10">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>

        {/* User Safety Profile Footer */}
        <div className="space-y-2.5">
          {user ? (
            <div className="rounded-2xl border border-border bg-canvas p-3 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-ink">{user.name}</div>
                  <div className="truncate text-[11px] text-ink-muted">{user.city}</div>
                </div>
                {onEditProfile && (
                  <button
                    type="button"
                    onClick={onEditProfile}
                    aria-label="Edit safety profile"
                    className="rounded-lg p-1 text-ink-muted hover:bg-white hover:text-ink"
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-cardamom-soft px-2 py-0.5 text-[10.5px] font-semibold text-cardamom">
                  <ShieldCheck className="h-3 w-3" />
                  {dietLabel(user.diet)}
                </span>
                <span className="rounded-full bg-white border border-border px-2 py-0.5 font-mono text-[10.5px] text-ink tabular-nums">
                  ₹{user.budget}
                </span>
                {user.allergens.map((a) => (
                  <span
                    key={a}
                    className="rounded-full bg-spice-soft px-2 py-0.5 text-[10.5px] font-semibold text-spice"
                  >
                    No {allergenLabel(a)}
                  </span>
                ))}
              </div>

              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-white py-1.5 text-[11.5px] font-medium text-ink-muted hover:text-ink"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="flex w-full items-center justify-center rounded-full bg-spice px-4 py-2.5 text-xs font-semibold text-white hover:bg-spice-dark"
            >
              Sign in to order
            </Link>
          )}
        </div>
      </nav>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-border bg-white/95 px-2 py-2 backdrop-blur-md lg:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center gap-0.5 px-3 py-1 text-[10.5px] font-medium",
                active ? "text-spice font-semibold" : "text-ink-muted"
              )}
            >
              <Icon className="h-4.5 w-4.5" aria-hidden="true" />
              <span>{item.label.split(" ")[0]}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
