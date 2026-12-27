import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { authenticateRequest, issueTokenForUser, toUserProfile } from "@/lib/auth";
import {
  getCityDefaults,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "@/lib/guardrails";
import { getUserPreferences } from "@/lib/preferences";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  const preferences = await getUserPreferences(user.id);
  return NextResponse.json({ ok: true, user, preferences });
}

const patchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(3).max(300).optional(),
  city: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().finite().min(50).max(50000).optional(),
  lat: z.number().finite().optional(),
  lng: z.number().finite().optional(),
});

export async function PATCH(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }

  const jsonBody = await readJsonBody(req);
  if (!jsonBody.ok) return jsonBody.response;
  const parsed = patchSchema.safeParse(jsonBody.data);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "VALIDATION_ERROR", message: "Invalid profile update.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const updates: Partial<typeof users.$inferInsert> = {};
  if (parsed.data.name) updates.name = parsed.data.name.trim();
  if (parsed.data.address) updates.address = parsed.data.address.trim();
  if (parsed.data.budget !== undefined) updates.budget = Math.round(parsed.data.budget);
  if (parsed.data.allergens !== undefined) {
    updates.allergens = normalizeAllergens(parsed.data.allergens);
  }
  if (parsed.data.diet) {
    const diet = normalizeDiet(parsed.data.diet);
    if (!diet) {
      return NextResponse.json(
        { ok: false, message: "Invalid diet value." },
        { status: 400 }
      );
    }
    updates.diet = diet;
  }
  if (parsed.data.city) {
    const city = normalizeCity(parsed.data.city);
    if (!city) {
      return NextResponse.json(
        { ok: false, message: "Invalid city value." },
        { status: 400 }
      );
    }
    updates.city = city;
    if (parsed.data.lat === undefined || parsed.data.lng === undefined) {
      const defaults = getCityDefaults(city);
      updates.lat = defaults.lat;
      updates.lng = defaults.lng;
      if (!parsed.data.address && city !== user.city) {
        updates.address = defaults.address;
      }
    }
  }
  if (parsed.data.lat !== undefined) updates.lat = parsed.data.lat;
  if (parsed.data.lng !== undefined) updates.lng = parsed.data.lng;

  const db = await getDb();
  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, user.id))
    .returning();

  return NextResponse.json({ ok: true, user: toUserProfile(updated) });
}

/**
 * Generates a fresh personal MCP bearer token for the logged-in user
 * so they can paste it into Claude Desktop, Cursor, or MCP Inspector.
 */
export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  const { token, expiresAt } = await issueTokenForUser(user.id, "mcp-client-token", 14);
  return NextResponse.json({
    ok: true,
    token,
    expires_at: expiresAt.toISOString(),
  });
}
