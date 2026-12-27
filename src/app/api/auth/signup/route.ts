import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createId, hashPassword } from "@/lib/crypto";
import {
  getCityDefaults,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "@/lib/guardrails";
import { buildSessionCookieOptions, issueTokenForUser, toUserProfile } from "@/lib/auth";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";

const signupSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email().max(120),
  password: z.string().min(6).max(128),
  city: z.string().default("Bengaluru"),
  address: z.string().max(300).optional(),
  diet: z.string().default("veg"),
  allergens: z.array(z.string()).optional().default([]),
  budget: z.number().finite().min(100).max(50000).optional().default(500),
});

export async function POST(req: Request) {
  try {
    const jsonBody = await readJsonBody(req);
    if (!jsonBody.ok) return jsonBody.response;
    const parsed = signupSchema.safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, code: "VALIDATION_ERROR", message: "Please check your signup details.", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const city = normalizeCity(parsed.data.city);
    const diet = normalizeDiet(parsed.data.diet);
    if (!city || !diet) {
      return NextResponse.json(
        { ok: false, code: "VALIDATION_ERROR", message: "Invalid city or diet preference." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { ok: false, code: "VALIDATION_ERROR", message: "An account with this email already exists. Log in instead." },
        { status: 409 }
      );
    }

    const defaults = getCityDefaults(city);
    const [created] = await db
      .insert(users)
      .values({
        id: createId("usr"),
        email,
        passwordHash: hashPassword(parsed.data.password),
        name: parsed.data.name.trim(),
        city,
        address: parsed.data.address?.trim() || defaults.address,
        lat: defaults.lat,
        lng: defaults.lng,
        diet,
        allergens: normalizeAllergens(parsed.data.allergens),
        budget: Math.round(parsed.data.budget),
        isEvalUser: false,
      })
      .returning();

    const { token, expiresAt } = await issueTokenForUser(created.id, "web-session");
    const res = NextResponse.json(
      { ok: true, user: toUserProfile(created), token },
      { status: 201 }
    );
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt, req), value: token });
    return res;
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Signup failed." },
      { status: 500 }
    );
  }
}
