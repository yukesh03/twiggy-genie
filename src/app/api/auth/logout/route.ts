import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, revokeToken } from "@/lib/auth";
import { extractBearerToken } from "@/lib/utils";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const bearer = extractBearerToken(req.headers.get("authorization"));
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE_NAME}=([^;]+)`));
  const cookieTok = match ? decodeURIComponent(match[1]) : null;

  if (bearer) await revokeToken(bearer);
  if (cookieTok) await revokeToken(cookieTok);

  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}
