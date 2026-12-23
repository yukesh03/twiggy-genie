import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { searchDishes } from "@/lib/commerce";
import { DEFAULT_CITY_COORDS, type UserProfile } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function guestProfile(cityParam?: string | null): UserProfile {
  const city = (
    cityParam && cityParam in DEFAULT_CITY_COORDS ? cityParam : "Bengaluru"
  ) as keyof typeof DEFAULT_CITY_COORDS;
  const coords = DEFAULT_CITY_COORDS[city];
  return {
    id: "guest",
    email: "guest@twiggy.demo",
    name: "Guest",
    city,
    address: coords.address,
    lat: coords.lat,
    lng: coords.lng,
    diet: "nonveg",
    allergens: [],
    budget: 500,
    isEvalUser: false,
    createdAt: new Date().toISOString(),
  };
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const user = (await authenticateRequest(req)) ?? guestProfile(sp.get("city"));
  const num = (k: string) => {
    const v = sp.get(k);
    if (!v) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const res = await searchDishes(user, {
    city: sp.get("city") || undefined,
    cuisine: sp.get("cuisine") || undefined,
    query: sp.get("query") || sp.get("q") || undefined,
    safeOnly: sp.get("safe_only") !== "false",
    openOnly: sp.get("open_only") !== "false",
    maxPrice: num("max_price"),
    maxTotal: num("max_total"),
    maxEta: num("max_eta"),
    minSpice: num("min_spice"),
    maxSpice: num("max_spice"),
    jainOnly: sp.get("jain_only") === "true",
    sort: (sp.get("sort") as "rating" | "price" | "eta" | "spice") || "rating",
    limit: num("limit") ?? 24,
  });
  return NextResponse.json({ ok: true, ...res });
}
