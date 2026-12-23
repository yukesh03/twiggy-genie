import { NextResponse } from "next/server";
import { getGroupOrder } from "@/lib/groups";
import { CommerceError } from "@/lib/commerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const group = await getGroupOrder(code);
    return NextResponse.json({ ok: true, group });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Group lookup failed." }, { status: 500 });
  }
}
