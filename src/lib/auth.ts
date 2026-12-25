import { cookies } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { authTokens, users } from "@/db/schema";
import { createId, generateOpaqueToken, hashToken } from "./crypto";
import { extractBearerToken } from "./utils";
import type { UserProfile } from "./types";

export const SESSION_COOKIE_NAME = "twiggy_session";
const DEFAULT_TOKEN_DAYS = 30;

export function toUserProfile(row: typeof users.$inferSelect): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    city: row.city,
    diet: row.diet,
    allergens: row.allergens ?? [],
    budget: row.budget,
    isEvalUser: row.isEvalUser,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function issueTokenForUser(
  userId: string,
  label = "session",
  days = DEFAULT_TOKEN_DAYS
): Promise<{ token: string; expiresAt: Date }> {
  const db = await getDb();
  const token = generateOpaqueToken("tg");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  await db.insert(authTokens).values({
    id: createId("tok"),
    tokenHash,
    userId,
    label,
    expiresAt,
  });

  return { token, expiresAt };
}

export async function revokeToken(rawToken: string): Promise<void> {
  const db = await getDb();
  const tokenHash = hashToken(rawToken);
  await db.delete(authTokens).where(eq(authTokens.tokenHash, tokenHash));
}

export async function getUserByToken(
  rawToken: string | null | undefined
): Promise<UserProfile | null> {
  if (!rawToken) return null;
  const db = await getDb();
  const tokenHash = hashToken(rawToken);
  const rows = await db
    .select({ user: users })
    .from(authTokens)
    .innerJoin(users, eq(authTokens.userId, users.id))
    .where(and(eq(authTokens.tokenHash, tokenHash), gt(authTokens.expiresAt, new Date())))
    .limit(1);

  if (rows.length === 0) return null;
  return toUserProfile(rows[0].user);
}

/**
 * Authenticates an incoming Request via:
 * 1) `Authorization: Bearer <token>` (MCP & eval API tests)
 * 2) HttpOnly `twiggy_session` cookie (Genie browser UI)
 */
export async function authenticateRequest(req: Request): Promise<UserProfile | null> {
  const bearer = extractBearerToken(req.headers.get("authorization"));
  if (bearer) {
    return getUserByToken(bearer);
  }
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.match(
    new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`)
  );
  if (match) {
    return getUserByToken(decodeURIComponent(match[1]));
  }
  return null;
}

export async function getSessionUser(): Promise<UserProfile | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getUserByToken(token);
}

export function isHttpsRequest(req?: Request): boolean {
  if (!req) return process.env.NODE_ENV === "production";
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim().toLowerCase() === "https";
  }
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function buildSessionCookieOptions(expiresAt: Date, req?: Request) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttpsRequest(req),
    path: "/",
    expires: expiresAt,
  };
}
