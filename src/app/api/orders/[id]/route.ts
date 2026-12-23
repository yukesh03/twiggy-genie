import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, trackOrder } from "@/lib/commerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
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
    const order = await trackOrder(user, id);
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Order lookup failed." }, { status: 500 });
  }
}
