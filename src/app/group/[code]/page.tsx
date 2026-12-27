"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Copy,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { ALLERGENS, DIETS, type Allergen, type Diet, type EvaluatedDish, type SafeRestaurant } from "@/lib/types";
import { allergenLabel, dietLabel } from "@/lib/guardrails";
import { BrandMark } from "@/components/AppShell";
import { FoodArt } from "@/components/FoodArt";
import { FssaiMark } from "@/components/FoodMark";
import { cn } from "@/lib/utils";

interface GroupView {
  code: string;
  title: string;
  city: string;
  status: "OPEN" | "LOCKED" | "CHECKED_OUT";
  hostUserId: string;
  restaurant: { id: string; name: string; city: string; cuisine: string; isOpen: boolean } | null;
  members: Array<{ id: string; name: string; diet: Diet; allergens: Allergen[]; isHost: boolean }>;
  items: Array<{
    id: string;
    memberId: string;
    memberName: string;
    dishId: string;
    dishName: string;
    vegType: string;
    spiceLevel: number;
    allergens: Allergen[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    conflictsWithMembers: string[];
  }>;
  sharedSafetyProfile: { strictestDiet: Diet; combinedAllergens: Allergen[] };
  pricing: { subtotal: number; deliveryFee: number; taxes: number; total: number };
}

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = params?.code ?? "";
  const [group, setGroup] = useState<GroupView | null>(null);
  const [restaurants, setRestaurants] = useState<SafeRestaurant[]>([]);
  const [selectedRestId, setSelectedRestId] = useState<string>("");
  const [menu, setMenu] = useState<EvaluatedDish[]>([]);
  const [memberId, setMemberId] = useState<string>("");
  const [joinName, setJoinName] = useState("");
  const [joinDiet, setJoinDiet] = useState<Diet>("veg");
  const [joinAllergens, setJoinAllergens] = useState<Allergen[]>([]);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadGroup = useCallback(async () => {
    const res = await fetch(`/api/groups/${encodeURIComponent(code)}`, { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { group?: GroupView };
    if (json.group) {
      setGroup(json.group);
      if (json.group.restaurant) setSelectedRestId(json.group.restaurant.id);
    }
  }, [code]);

  useEffect(() => {
    void loadGroup();
    const timer = setInterval(() => void loadGroup(), 5000);
    return () => clearInterval(timer);
  }, [loadGroup]);

  useEffect(() => {
    if (!group) return;
    if (group.restaurant) {
      fetch(`/api/restaurants/${encodeURIComponent(group.restaurant.id)}/menu`)
        .then((r) => r.json())
        .then((j: { dishes?: EvaluatedDish[] }) => setMenu(j.dishes ?? []))
        .catch(() => {});
    } else {
      fetch(`/api/restaurants?city=${encodeURIComponent(group.city)}&is_open=true&limit=12`)
        .then((r) => r.json())
        .then((j: { restaurants?: SafeRestaurant[] }) => setRestaurants(j.restaurants ?? []))
        .catch(() => {});
    }
  }, [group?.restaurant?.id, group?.city]);

  const loadMenuFor = async (restId: string) => {
    setSelectedRestId(restId);
    const res = await fetch(`/api/restaurants/${encodeURIComponent(restId)}/menu`);
    const json = (await res.json()) as { dishes?: EvaluatedDish[] };
    setMenu(json.dishes ?? []);
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`/api/groups/${encodeURIComponent(code)}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: joinName, diet: joinDiet, allergens: joinAllergens }),
    });
    const json = (await res.json()) as { ok: boolean; memberId?: string; group?: GroupView; message?: string };
    if (json.ok && json.memberId && json.group) {
      setMemberId(json.memberId);
      setGroup(json.group);
      setJoinName("");
      setMsg({ ok: true, text: "Joined! Now pick dishes below." });
    } else {
      setMsg({ ok: false, text: json.message ?? "Could not join group." });
    }
  };

  const handleAddItem = async (dish: EvaluatedDish) => {
    const activeMember = memberId || group?.members[0]?.id;
    if (!activeMember) {
      setMsg({ ok: false, text: "Join the group first so we can check your diet & allergens." });
      return;
    }
    const res = await fetch(`/api/groups/${encodeURIComponent(code)}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ member_id: activeMember, dish_id: dish.id, quantity: 1 }),
    });
    const json = (await res.json()) as { ok: boolean; group?: GroupView; message?: string };
    if (json.ok && json.group) {
      setGroup(json.group);
      setMsg({ ok: true, text: `Added ${dish.name} to group cart.` });
    } else {
      setMsg({ ok: false, text: json.message ?? "Blocked by member safety rule." });
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    const res = await fetch(
      `/api/groups/${encodeURIComponent(code)}/items?item_id=${encodeURIComponent(itemId)}`,
      { method: "DELETE" }
    );
    const json = (await res.json()) as { group?: GroupView };
    if (json.group) setGroup(json.group);
  };

  const handleHostCheckout = async () => {
    const res = await fetch(`/api/groups/${encodeURIComponent(code)}/checkout`, {
      method: "POST",
    });
    const json = (await res.json()) as { ok: boolean; message?: string; warnings?: string[] };
    if (json.ok) {
      router.push("/");
    } else {
      setMsg({ ok: false, text: json.message ?? "Sign in as the host to move items to checkout." });
    }
  };

  const copyShareUrl = () => {
    if (typeof window === "undefined") return;
    void navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  if (!group) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-6 text-center">
        <BrandMark />
        <p className="mt-4 text-sm text-ink-muted">Loading group order <code className="font-mono">{code}</code>...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-white px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <BrandMark />
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-surface-subtle px-3 py-1 font-mono text-xs font-semibold text-ink">
              {group.code}
            </span>
            <button
              type="button"
              onClick={copyShareUrl}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-subtle"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-cardamom" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Link copied" : "Copy share link"}
            </button>
            <Link href="/" className="text-xs font-semibold text-spice hover:underline">
              Back to Genie
            </Link>
          </div>
        </div>
      </header>

      <main className="group-page mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[1.35fr_0.85fr]">
        {/* Left: Join + Menu Picker */}
        <div className="space-y-5">
          <div className="rounded-2xl border border-border bg-white p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h1 className="font-display text-2xl font-bold text-ink">{group.title}</h1>
                <p className="text-xs text-ink-muted">
                  {group.restaurant ? `${group.restaurant.name} · ${group.city}` : `Open group cart in ${group.city} — first item sets the restaurant`}
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-cardamom-soft px-2.5 py-1 text-xs font-semibold text-cardamom">
                {group.status === "OPEN" ? <Users className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                {group.status}
              </span>
            </div>

            <div className="rounded-xl bg-canvas p-3 text-xs text-ink-muted flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-cardamom shrink-0" />
              <span>
                Strictest group diet: <strong className="text-ink">{dietLabel(group.sharedSafetyProfile.strictestDiet)}</strong>
              </span>
              {group.sharedSafetyProfile.combinedAllergens.length > 0 && (
                <span>
                  Group allergens: <strong className="text-spice">{group.sharedSafetyProfile.combinedAllergens.map(allergenLabel).join(", ")}</strong>
                </span>
              )}
            </div>
          </div>

          {msg && (
            <div
              className={cn(
                "rounded-xl px-4 py-2.5 text-xs font-semibold text-white",
                msg.ok ? "bg-cardamom" : "bg-spice"
              )}
            >
              {msg.text}
            </div>
          )}

          {/* Join as Friend (zero login!) */}
          {group.status === "OPEN" && (
            <form onSubmit={handleJoin} className="rounded-2xl border border-border bg-white p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-ink">
                Add yourself (no signup required)
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  required
                  placeholder="Your name (e.g. Rohan)"
                  className="rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
                />
                <select
                  value={joinDiet}
                  onChange={(e) => setJoinDiet(e.target.value as Diet)}
                  className="rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
                >
                  {DIETS.map((d) => (
                    <option key={d} value={d}>
                      {dietLabel(d)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((a) => {
                  const active = joinAllergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() =>
                        setJoinAllergens((p) =>
                          p.includes(a) ? p.filter((x) => x !== a) : [...p, a]
                        )
                      }
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11px] font-medium",
                        active
                          ? "border-spice bg-spice-soft text-spice font-semibold"
                          : "border-border bg-canvas text-ink-muted"
                      )}
                    >
                      No {allergenLabel(a)}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink/90"
              >
                Join group order
              </button>
            </form>
          )}

          {/* Restaurant Picker (if not yet locked to a restaurant) */}
          {!group.restaurant && restaurants.length > 0 && (
            <div className="rounded-2xl border border-border bg-white p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-ink">
                Choose an open restaurant
              </h2>
              <div className="flex flex-wrap gap-2">
                {restaurants.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => loadMenuFor(r.id)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-medium",
                      selectedRestId === r.id
                        ? "border-spice bg-spice-soft text-spice font-semibold"
                        : "border-border bg-canvas text-ink"
                    )}
                  >
                    {r.name} ({r.cuisine})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Menu Dishes */}
          {menu.length > 0 && (
            <div className="rounded-2xl border border-border bg-white p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-ink">Menu</h2>
                <select
                  value={memberId || group.members[0]?.id || ""}
                  onChange={(e) => setMemberId(e.target.value)}
                  className="rounded-full border border-border bg-canvas px-3 py-1 text-xs font-medium text-ink"
                >
                  {group.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      Adding as: {m.name} ({dietLabel(m.diet)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {menu.slice(0, 18).map((d) => (
                  <div
                    key={d.id}
                    className="group-dish flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/50 p-3"
                  >
                    <FoodArt name={d.name} dishId={d.id} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <FssaiMark vegType={d.vegType} />
                        <span className="text-xs font-semibold text-ink">
                          {d.name}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                        ₹{d.price} {d.allergens.length > 0 ? `· ${d.allergens.join(", ")}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={group.status !== "OPEN"}
                      onClick={() => handleAddItem(d)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-spice px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-spice-dark disabled:opacity-40"
                    >
                      <Plus className="h-3 w-3" /> Add
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Shared Cart Summary */}
        <aside className="rounded-2xl border border-border bg-white p-5 h-fit space-y-4">
          <h2 className="font-display text-lg font-bold text-ink">Shared group cart</h2>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-ink-muted">
              Members ({group.members.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {group.members.map((m) => (
                <span
                  key={m.id}
                  className="rounded-full border border-border bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink"
                >
                  {m.name} · {dietLabel(m.diet)}
                  {m.isHost ? " (Host)" : ""}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 border-t border-border pt-3">
            {group.items.length === 0 ? (
              <p className="text-xs text-ink-muted">No dishes added yet. Share this link with friends!</p>
            ) : (
              group.items.map((item) => (
                <div key={item.id} className="rounded-xl bg-canvas p-2.5 text-xs space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-ink">
                        {item.quantity}× {item.dishName}
                      </div>
                      <div className="text-[11px] text-ink-muted">Added by {item.memberName}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono font-semibold tabular-nums">₹{item.lineTotal}</span>
                      {group.status === "OPEN" && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          aria-label="Remove item"
                          className="text-ink-muted hover:text-spice"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {item.conflictsWithMembers.length > 0 && (
                    <div className="flex items-center gap-1 text-[10.5px] font-semibold text-saffron">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      Allergen overlap with: {item.conflictsWithMembers.join(", ")}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="space-y-1 border-t border-border pt-3 text-xs">
            <div className="flex justify-between text-ink-muted">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">₹{group.pricing.subtotal}</span>
            </div>
            <div className="flex justify-between text-ink-muted">
              <span>Delivery</span>
              <span className="font-mono tabular-nums">₹{group.pricing.deliveryFee}</span>
            </div>
            <div className="flex justify-between text-ink-muted">
              <span>GST (5%)</span>
              <span className="font-mono tabular-nums">₹{group.pricing.taxes}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-border text-sm font-bold text-ink">
              <span>Group total</span>
              <span className="font-mono tabular-nums">₹{group.pricing.total}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={group.items.length === 0}
            onClick={handleHostCheckout}
            className="w-full rounded-full bg-spice py-2.5 text-xs font-semibold text-white hover:bg-spice-dark disabled:cursor-not-allowed disabled:bg-border-strong"
          >
            Host: Lock & Load into Cart
          </button>
        </aside>
      </main>
    </div>
  );
}
