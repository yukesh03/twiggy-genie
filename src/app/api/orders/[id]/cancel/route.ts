import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, cancelOrder } from "@/lib/commerce";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const parsed = z.object({ reason: z.string().max(200).optional() }).safeParse(body);
    const order = await cancelOrder(user, id, parsed.success ? parsed.data.reason : undefined);
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Cancel failed." }, { status: 500 });
  }
}
