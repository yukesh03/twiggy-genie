"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Package, RefreshCw } from "lucide-react";
import type { OrderView, UserProfile } from "@/lib/types";
import { SidebarNav, BrandMark } from "@/components/AppShell";
import { LiveOrderTracker } from "@/components/LiveOrderTracker";
import { ProfileModal } from "@/components/ProfileModal";

export default function OrdersPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [unauth, setUnauth] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const pRes = await fetch("/api/profile", { cache: "no-store" });
      if (!pRes.ok) {
        setUnauth(true);
        return;
      }
      const pJson = (await pRes.json()) as { user: UserProfile };
      setUser(pJson.user);
      const oRes = await fetch("/api/orders", { cache: "no-store" });
      if (oRes.ok) {
        const oJson = (await oRes.json()) as { orders?: OrderView[] };
        setOrders(oJson.orders ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="flex min-h-screen bg-canvas">
      <SidebarNav user={user} onEditProfile={() => setShowProfile(true)} />

      <main className="min-w-0 flex-1 pb-20 lg:pb-8">
        <header className="border-b border-border bg-white/90 px-4 py-3.5 sm:px-6">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="lg:hidden">
                <BrandMark />
              </div>
              <div className="hidden lg:block">
                <h1 className="font-display text-xl font-bold text-ink">
                  Your orders
                </h1>
                <p className="text-xs text-ink-muted">
                  Track your delivery or look back at past meals.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
        </header>

        <div className="orders-page mx-auto max-w-4xl px-4 py-6 sm:px-6 space-y-4">
          {user && (
            <div className="orders-heading">
              <div>
                <h2>Your orders <span>{orders.length}</span></h2>
                <p>{user.name} · {user.city}</p>
              </div>
              <Link href="/browse">Browse menu →</Link>
            </div>
          )}
          {unauth ? (
            <div className="rounded-2xl border border-border bg-white p-8 text-center">
              <Package className="mx-auto h-8 w-8 text-ink-muted" />
              <h2 className="mt-3 font-display text-lg font-bold text-ink">
                Sign in to view your orders
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Every cart and order is strictly isolated per user account.
              </p>
              <Link
                href="/login"
                className="mt-4 inline-flex rounded-full bg-spice px-5 py-2 text-xs font-semibold text-white hover:bg-spice-dark"
              >
                Sign in
              </Link>
            </div>
          ) : loading ? (
            <div className="h-44 animate-pulse rounded-2xl border border-border bg-white/70" />
          ) : orders.length === 0 ? (
            <div className="rounded-2xl border border-border bg-white p-8 text-center">
              <Package className="mx-auto h-8 w-8 text-ink-muted" />
              <h2 className="mt-3 font-display text-lg font-bold text-ink">
                No orders yet
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Ask Genie to find something delicious and confirm your preview receipt.
              </p>
              <Link
                href="/"
                className="mt-4 inline-flex rounded-full bg-spice px-5 py-2 text-xs font-semibold text-white"
              >
                Start ordering
              </Link>
            </div>
          ) : (
            orders.map((order) => (
              <LiveOrderTracker
                key={order.id}
                orderId={order.id}
                initialOrder={order}
                onOrderUpdate={(updated) =>
                  setOrders((prev) =>
                    prev.map((o) => (o.id === updated.id ? updated : o))
                  )
                }
              />
            ))
          )}
        </div>
      </main>

      {showProfile && user && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={setUser}
        />
      )}
    </div>
  );
}
