import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, advanceOrderStage } from "@/lib/commerce";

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
    const order = await advanceOrderStage(user, id);
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Advance failed." }, { status: 500 });
  }
}
