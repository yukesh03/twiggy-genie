import { NextResponse } from "next/server";
import { z } from "zod";
import { addItemToGroup, removeGroupItem } from "@/lib/groups";
import { CommerceError } from "@/lib/commerce";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const jsonBody = await readJsonBody(req);
    if (!jsonBody.ok) return jsonBody.response;
    const parsed = z
      .object({
        member_id: z.string().min(1),
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(20).optional().default(1),
        notes: z.string().max(150).optional(),
      })
      .safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, message: "Invalid group item." }, { status: 400 });
    }
    const group = await addItemToGroup(code, {
      memberId: parsed.data.member_id,
      dishId: parsed.data.dish_id,
      quantity: parsed.data.quantity,
      notes: parsed.data.notes,
    });
    return NextResponse.json({ ok: true, group }, { status: 201 });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Could not add item." }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const itemId = new URL(req.url).searchParams.get("item_id");
    if (!itemId) {
      return NextResponse.json({ ok: false, message: "Missing item_id." }, { status: 400 });
    }
    const group = await removeGroupItem(code, itemId);
    return NextResponse.json({ ok: true, group });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Could not remove item." }, { status: 500 });
  }
}
