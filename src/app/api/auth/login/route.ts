import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { verifyPassword } from "@/lib/crypto";
import { buildSessionCookieOptions, issueTokenForUser, toUserProfile } from "@/lib/auth";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    const jsonBody = await readJsonBody(req);
    if (!jsonBody.ok) return jsonBody.response;
    const parsed = loginSchema.safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: "Enter a valid email and password." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const email = parsed.data.email.trim().toLowerCase();
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!row || !verifyPassword(parsed.data.password, row.passwordHash)) {
      return NextResponse.json(
        { ok: false, code: "UNAUTHENTICATED", message: "Invalid email or password." },
        { status: 401 }
      );
    }

    const { token, expiresAt } = await issueTokenForUser(row.id, "web-session");
    const res = NextResponse.json({
      ok: true,
      user: toUserProfile(row),
      token,
    });
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt, req), value: token });
    return res;
  } catch (err) {
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Login failed." },
      { status: 500 }
    );
  }
}
