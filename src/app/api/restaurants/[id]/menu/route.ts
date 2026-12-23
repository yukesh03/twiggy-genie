import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, getMenu } from "@/lib/commerce";
import { DEFAULT_CITY_COORDS, type UserProfile } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function guestProfile(): UserProfile {
  const coords = DEFAULT_CITY_COORDS.Bengaluru;
  return {
    id: "guest",
    email: "guest@twiggy.demo",
    name: "Guest",
    city: "Bengaluru",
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

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const sp = new URL(req.url).searchParams;
    const user = (await authenticateRequest(req)) ?? guestProfile();

    const num = (k: string) => {
      const v = sp.get(k);
      if (v === null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const result = await getMenu(user, id, {
      query: sp.get("query") || sp.get("q") || undefined,
      safeOnly: sp.get("safe_only") === "true",
      maxPrice: num("max_price"),
      minSpice: num("min_spice"),
      maxSpice: num("max_spice"),
      jainOnly: sp.get("jain_only") === "true",
      vegType: (sp.get("veg_type") as "veg" | "egg" | "nonveg") || undefined,
      maxEta: num("max_eta"),
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Menu error" },
      { status: 500 }
    );
  }
}
