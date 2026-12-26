import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";
import { createId } from "./crypto";

export interface AuditEntry {
  userId?: string | null;
  action: string;
  status: "allowed" | "blocked" | "sanitized" | "error";
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

export async function logAudit(entry: AuditEntry) {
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

export async function logAuditBatch(entries: AuditEntry[]) {
  if (entries.length === 0) return;
  try {
    const db = await getDb();
    await db.insert(auditLogs).values(
      entries.map((entry) => ({
        id: createId("aud"),
        userId: entry.userId ?? null,
        action: entry.action,
        status: entry.status,
        reason: entry.reason ?? null,
        metadata: entry.metadata ?? {},
      }))
    );
  } catch {
    // Audit logging must never crash core commerce operations.
  }
}

export async function getRecentAuditLogs(limit = 50, userId?: string) {
  const db = await getDb();
  const baseQuery = db.select().from(auditLogs);
  const rows = await (userId
    ? baseQuery.where(eq(auditLogs.userId, userId))
    : baseQuery
  )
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
