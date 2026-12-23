import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";
import { createId } from "./crypto";

export async function logAudit(entry: {
  userId?: string | null;
  action: string;
  status: "allowed" | "blocked" | "sanitized" | "error";
  reason?: string | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    const db = await getDb();
    await db.insert(auditLogs).values({
      id: createId("aud"),
      userId: entry.userId ?? null,
      action: entry.action,
      status: entry.status,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
    });
  } catch {
    // Audit logging must never crash core commerce operations.
  }
}

export async function getRecentAuditLogs(limit = 50) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    action: r.action,
    status: r.status,
    reason: r.reason,
    metadata: r.metadata,
    createdAt: r.createdAt.toISOString(),
  }));
}
