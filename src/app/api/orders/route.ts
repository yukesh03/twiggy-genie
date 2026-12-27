import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, listOrders, placeOrder } from "@/lib/commerce";
import { readJsonBody } from "@/lib/utils";
import { z } from "zod";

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
  const orders = await listOrders(user, 25);
  return NextResponse.json({ ok: true, orders });
}

const placeSchema = z.object({
  confirmation_id: z.string().optional(),
  high_value_confirmed: z.boolean().optional(),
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
    const parsed = placeSchema.safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, code: "VALIDATION_ERROR", message: "Invalid order request." },
        { status: 400 }
      );
    }
    const order = await placeOrder(user, {
      confirmationId: parsed.data.confirmation_id,
      highValueConfirmed: parsed.data.high_value_confirmed,
    });
    return NextResponse.json({ ok: true, order }, { status: 201 });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Place order failed." },
      { status: 500 }
    );
  }
}
