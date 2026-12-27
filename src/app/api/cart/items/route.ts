import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, addToCart } from "@/lib/commerce";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";

const bodySchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(30).optional().default(1),
  mode: z.enum(["add", "set"]).optional().default("add"),
  notes: z.string().max(200).optional(),
  replace_cart: z.boolean().optional().default(false),
});

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  try {
    const jsonBody = await readJsonBody(req);
    if (!jsonBody.ok) return jsonBody.response;
    const parsed = bodySchema.safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, code: "VALIDATION_ERROR", message: "Invalid cart item payload." },
        { status: 400 }
      );
    }
    const cart = await addToCart(user, {
      dishId: parsed.data.dish_id,
      quantity: parsed.data.quantity,
      mode: parsed.data.mode,
      notes: parsed.data.notes,
      replaceCart: parsed.data.replace_cart,
    });
    return NextResponse.json({ ok: true, cart });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Failed to add item." },
      { status: 500 }
    );
  }
}
