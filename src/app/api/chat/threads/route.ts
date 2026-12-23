import { NextResponse } from "next/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { chatMessages, chatThreads } from "@/db/schema";
import { authenticateRequest } from "@/lib/auth";
import { createId } from "@/lib/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const db = await getDb();
  const threadId = new URL(req.url).searchParams.get("threadId");

  if (threadId) {
    const [thread] = await db
      .select()
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, user.id)))
      .limit(1);
    if (!thread) {
      return NextResponse.json({ ok: false, message: "Thread not found." }, { status: 404 });
    }
    const msgs = await db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.threadId, threadId), eq(chatMessages.userId, user.id)))
      .orderBy(asc(chatMessages.createdAt));

    return NextResponse.json({
      ok: true,
      thread,
      messages: msgs.map((m) => ({
        id: m.id,
        role: m.role,
        parts: m.parts,
      })),
    });
  }

  const threads = await db
    .select()
    .from(chatThreads)
    .where(eq(chatThreads.userId, user.id))
    .orderBy(desc(chatThreads.updatedAt))
    .limit(20);

  return NextResponse.json({ ok: true, threads });
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const db = await getDb();
  const body = (await req.json().catch(() => ({}))) as { title?: string };
  const thread = {
    id: createId("thr"),
    userId: user.id,
    title: body.title?.trim().slice(0, 80) || "New order chat",
  };
  await db.insert(chatThreads).values(thread);
  return NextResponse.json({ ok: true, thread }, { status: 201 });
}

export async function DELETE(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in required." }, { status: 401 });
  }
  const threadId = new URL(req.url).searchParams.get("threadId");
  if (!threadId) {
    return NextResponse.json({ ok: false, message: "Missing threadId." }, { status: 400 });
  }
  const db = await getDb();
  await db
    .delete(chatThreads)
    .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, user.id)));
  return NextResponse.json({ ok: true });
}
