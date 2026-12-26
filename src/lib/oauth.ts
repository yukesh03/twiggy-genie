import { createHash, createHmac, timingSafeEqual } from "node:crypto";

let warnedMissingOAuthSecret = false;

function getOAuthSecret(): string {
  const raw = process.env.SESSION_SECRET?.trim();
  if (raw && !/^replace-with/i.test(raw)) return raw;
  if (process.env.REQUIRE_SESSION_SECRET === "true") {
    throw new Error("SESSION_SECRET must be set to a strong random value when REQUIRE_SESSION_SECRET=true.");
  }
  if (process.env.NODE_ENV === "production" && !warnedMissingOAuthSecret) {
    warnedMissingOAuthSecret = true;
    console.error("[security] SESSION_SECRET is unset or placeholder; OAuth auth codes are using a fallback key.");
  }
  return "twiggy-genie-oauth-signing-key-v1";
}

function base64urlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64urlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

function sign(payloadB64: string): string {
  return createHmac("sha256", getOAuthSecret()).update(payloadB64).digest("base64url");
}

export interface SignedAuthCodePayload {
  userId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  exp: number;
}

/**
 * Stateless HMAC-signed authorization code (5-minute TTL) so OAuth works
 * reliably across Vercel serverless cold starts with zero extra DB tables.
 * The exchanged access_token IS persisted as a SHA-256 hash in `auth_tokens`.
 */
export function signAuthCode(payload: Omit<SignedAuthCodePayload, "exp">): string {
  const full: SignedAuthCodePayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  const body = base64urlEncode(JSON.stringify(full));
  return `tgc_${body}.${sign(body)}`;
}

export function verifyAuthCode(code: string): SignedAuthCodePayload | null {
  if (!code.startsWith("tgc_")) return null;
  const raw = code.slice(4);
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = sign(body);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64urlDecode(body)) as SignedAuthCodePayload;
    if (!parsed.userId || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function verifyPkceS256(verifier: string, challenge: string): boolean {
  const computed = createHash("sha256").update(verifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isValidRedirectUri(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:") return true;
    if (
      u.protocol === "http:" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return true;
    }
    // Allow native desktop app schemes (Cursor, Claude Desktop, VS Code)
    if (
      ["cursor:", "claude:", "vscode:", "windsurf:"].includes(u.protocol)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
