import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, removeCartItem, updateCartItemQuantity } from "@/lib/commerce";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  try {
    const { dishId } = await context.params;
    const jsonBody = await readJsonBody(req);
    if (!jsonBody.ok) return jsonBody.response;
    const parsed = z
      .object({ quantity: z.number().int().min(0).max(30) })
      .safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, code: "VALIDATION_ERROR", message: "Quantity must be 0–30." },
        { status: 400 }
      );
    }
    const cart = await updateCartItemQuantity(user, dishId, parsed.data.quantity);
    return NextResponse.json({ ok: true, cart });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Update failed." }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  const { dishId } = await context.params;
  const cart = await removeCartItem(user, dishId);
  return NextResponse.json({ ok: true, cart });
}
