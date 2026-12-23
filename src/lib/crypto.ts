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

export function hashToken(rawToken: string): string {
  const pepper = process.env.SESSION_SECRET || "twiggy-genie-token-hash-v1";
  return createHash("sha256").update(`${pepper}:${rawToken}`).digest("hex");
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
