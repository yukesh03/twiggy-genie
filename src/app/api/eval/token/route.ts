import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createId, hashPassword } from "@/lib/crypto";
import {
  findUnknownAllergens,
  getCityDefaults,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "@/lib/guardrails";
import { issueTokenForUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const evalTokenBodySchema = z.object({
  diet: z.string().default("veg"),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().default("Bengaluru"),
  budget: z.number().finite().positive().max(100000).optional().default(500),
  address: z.string().max(300).optional(),
  lat: z.number().finite().optional(),
  lng: z.number().finite().optional(),
  name: z.string().max(80).optional(),
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/**
 * REQUIRED COMPETITION CONTRACT:
 * POST /api/eval/token
 * Creates a fresh user with the supplied profile and returns { token, user }.
 * The returned opaque token works directly as `Authorization: Bearer <token>` on `/mcp`
 * and all authenticated REST API endpoints.
 */
export async function POST(req: Request) {
  try {
    const jsonBody = await readJsonBody(req);
    if (!jsonBody.ok) {
      return NextResponse.json(
        {
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid JSON request body.",
        },
        { status: 400, headers: CORS }
      );
    }
    const rawBody = jsonBody.data;
    const parsed = evalTokenBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          code: "VALIDATION_ERROR",
          message: "Invalid eval token profile payload.",
          issues: parsed.error.issues,
        },
        { status: 400, headers: CORS }
      );
    }

    const diet = normalizeDiet(parsed.data.diet);
    if (!diet) {
      return NextResponse.json(
        {
          ok: false,
          code: "VALIDATION_ERROR",
          message: `Invalid diet '${parsed.data.diet}'. Expected one of: veg, jain, eggetarian, nonveg.`,
        },
        { status: 400, headers: CORS }
      );
    }

    const city = normalizeCity(parsed.data.city);
    if (!city) {
      return NextResponse.json(
        {
          ok: false,
          code: "VALIDATION_ERROR",
          message: `Invalid city '${parsed.data.city}'. Expected one of: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.`,
        },
        { status: 400, headers: CORS }
      );
    }

    const allergens = normalizeAllergens(parsed.data.allergens);
    const unsupportedAllergens = findUnknownAllergens(parsed.data.allergens);
    const defaults = getCityDefaults(city);
    const db = await getDb();

    const userId = createId("eval");
    const email = `${userId}@eval.twiggy.local`;
    const userRow = {
      id: userId,
      email,
      passwordHash: hashPassword(createId("pw")),
      name: parsed.data.name?.trim() || `Eval User (${diet})`,
      address: parsed.data.address?.trim() || defaults.address,
      lat: parsed.data.lat ?? defaults.lat,
      lng: parsed.data.lng ?? defaults.lng,
      city,
      diet,
      allergens,
      budget: Math.round(parsed.data.budget),
      isEvalUser: true,
    };

    await db.insert(users).values(userRow);
    const { token, expiresAt } = await issueTokenForUser(userId, "eval-token", 7);

    await logAudit({
      userId,
      action: "eval_token_issued",
      status: "allowed",
      metadata: { diet, allergens, city, budget: userRow.budget },
    });

    return NextResponse.json(
      {
        token,
        expires_at: expiresAt.toISOString(),
        ...(unsupportedAllergens.length > 0
          ? {
              unsupported_allergens: unsupportedAllergens,
              warning: `Unrecognized allergen(s) ignored: ${unsupportedAllergens.join(", ")}. Supported allergens: dairy, egg, gluten, peanut, shellfish, soy, tree_nut.`,
            }
          : {}),
        user: {
          id: userRow.id,
          email: userRow.email,
          name: userRow.name,
          city: userRow.city,
          address: userRow.address,
          lat: userRow.lat,
          lng: userRow.lng,
          diet: userRow.diet,
          allergens: userRow.allergens,
          budget: userRow.budget,
        },
      },
      { status: 201, headers: CORS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : "Could not issue eval token.",
      },
      { status: 500, headers: CORS }
    );
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
