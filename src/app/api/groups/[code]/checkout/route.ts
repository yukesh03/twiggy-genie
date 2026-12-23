import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { lockAndLoadGroupIntoHostCart } from "@/lib/groups";
import { CommerceError } from "@/lib/commerce";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  try {
    const { code } = await context.params;
    const result = await lockAndLoadGroupIntoHostCart(user, code);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Checkout transfer failed." }, { status: 500 });
  }
}
