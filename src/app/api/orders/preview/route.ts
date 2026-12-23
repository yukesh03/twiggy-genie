import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { CommerceError, previewOrder } from "@/lib/commerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }
  try {
    const preview = await previewOrder(user);
    return NextResponse.json({ ok: true, ...preview });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json(
      { ok: false, message: err instanceof Error ? err.message : "Preview failed." },
      { status: 500 }
    );
  }
}
