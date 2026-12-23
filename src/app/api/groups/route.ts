import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { createGroupOrder, listUserGroupOrders } from "@/lib/groups";
import { CommerceError } from "@/lib/commerce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const groups = await listUserGroupOrders(user.id);
  return NextResponse.json({ ok: true, groups });
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  try {
    const parsed = z
      .object({
        title: z.string().max(100).optional(),
        restaurant_id: z.string().optional(),
      })
      .safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ ok: false, message: "Invalid group payload." }, { status: 400 });
    }
    const group = await createGroupOrder(user, {
      title: parsed.data.title,
      restaurantId: parsed.data.restaurant_id,
    });
    return NextResponse.json({ ok: true, group }, { status: 201 });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Could not create group order." }, { status: 500 });
  }
}
