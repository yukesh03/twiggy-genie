import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";

const SCRYPT_KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEY_LEN).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, "hex");
  const actual = scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export function generateOpaqueToken(prefix = "tg"): string {
  return `${prefix}_${randomBytes(24).toString("base64url")}`;
}

let warnedMissingSecret = false;

function getTokenPepper(): string {
  const raw = process.env.SESSION_SECRET?.trim();
  if (raw && !/^replace-with/i.test(raw)) return raw;
  if (process.env.REQUIRE_SESSION_SECRET === "true") {
    throw new Error("SESSION_SECRET must be set to a strong random value when REQUIRE_SESSION_SECRET=true.");
  }
  if (process.env.NODE_ENV === "production" && !warnedMissingSecret) {
    warnedMissingSecret = true;
    console.error("[security] SESSION_SECRET is unset or placeholder; set a 32-byte random hex string in production environment variables.");
  }
  return "twiggy-genie-token-hash-v1";
}

export function hashToken(rawToken: string): string {
  return createHash("sha256").update(`${getTokenPepper()}:${rawToken}`).digest("hex");
}

export function createId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export function computeCartHash(payload: {
  userId: string;
  restaurantId: string;
  items: Array<{ dishId: string; quantity: number }>;
  deliveryAddress: string;
}): string {
  const normalized = {
    userId: payload.userId,
    restaurantId: payload.restaurantId,
    deliveryAddress: payload.deliveryAddress.trim().toLowerCase(),
    items: [...payload.items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => ({ dishId: i.dishId, quantity: i.quantity })),
  };
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}
