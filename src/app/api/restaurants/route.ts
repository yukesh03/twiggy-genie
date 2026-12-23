import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { searchRestaurants } from "@/lib/commerce";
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
  const url = new URL(req.url);
  const sp = url.searchParams;
  const user = (await authenticateRequest(req)) ?? guestProfile(sp.get("city"));

  const num = (k: string) => {
    const v = sp.get(k);
    if (v === null || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const bool = (k: string) => {
    const v = sp.get(k);
    if (v === "true") return true;
    if (v === "false") return false;
    return undefined;
  };

  const result = await searchRestaurants(user, {
    city: sp.get("city") || undefined,
    cuisine: sp.get("cuisine") || undefined,
    query: sp.get("query") || sp.get("q") || undefined,
    minRating: num("min_rating"),
    isOpen: bool("is_open"),
    priceBand: num("price_band"),
    maxEta: num("max_eta"),
    maxPrice: num("max_price"),
    vegOnly: bool("veg_only"),
    jainOnly: bool("jain_only"),
    minSpice: num("min_spice"),
    sort: (sp.get("sort") as "rating" | "eta" | "price" | "distance") || "rating",
    limit: num("limit") ?? 40,
  });

  return NextResponse.json({ ok: true, ...result });
}
