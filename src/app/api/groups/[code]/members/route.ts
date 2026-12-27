import { NextResponse } from "next/server";
import { z } from "zod";
import { addGroupMember } from "@/lib/groups";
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
        name: z.string().min(1).max(40),
        diet: z.string().optional(),
        allergens: z.array(z.string()).optional(),
      })
      .safeParse(jsonBody.data);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, message: "Enter your name." }, { status: 400 });
    }
    const res = await addGroupMember(code, parsed.data);
    return NextResponse.json({ ok: true, ...res }, { status: 201 });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(err.toPayload(), { status: err.status });
    }
    return NextResponse.json({ ok: false, message: "Could not join group." }, { status: 500 });
  }
}
