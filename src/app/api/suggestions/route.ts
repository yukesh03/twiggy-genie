import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getContextualSuggestions } from "@/lib/suggestions";
import { getUserPreferences } from "@/lib/preferences";
import { DEFAULT_CITY_COORDS, type UserProfile } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authed = await authenticateRequest(req);
  const sp = new URL(req.url).searchParams;
  const cityParam = sp.get("city");
  const city = (
    authed
      ? authed.city
      : cityParam && cityParam in DEFAULT_CITY_COORDS
        ? cityParam
        : "Bengaluru"
  ) as keyof typeof DEFAULT_CITY_COORDS;

  const user: UserProfile = authed ?? {
    id: "guest",
    email: "guest@twiggy.demo",
    name: "Guest",
    city,
    address: DEFAULT_CITY_COORDS[city].address,
    lat: DEFAULT_CITY_COORDS[city].lat,
    lng: DEFAULT_CITY_COORDS[city].lng,
    diet: "veg",
    allergens: [],
    budget: 500,
    isEvalUser: false,
    createdAt: new Date().toISOString(),
  };

  const [suggestions, preferences] = await Promise.all([
    getContextualSuggestions(user),
    authed ? getUserPreferences(authed.id) : Promise.resolve(null),
  ]);

  return NextResponse.json({
    ok: true,
    ...suggestions,
    preferences,
  });
}
