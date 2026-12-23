import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { clearCart, viewCart } from "@/lib/commerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  const cart = await viewCart(user);
  return NextResponse.json({ ok: true, cart });
}

export async function DELETE(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  const cart = await clearCart(user);
  return NextResponse.json({ ok: true, cart });
}
