import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { restaurants } from "@/db/schema";
import { sanitizeUntrustedText } from "@/lib/prompt-guard";
import { getRecentAuditLogs } from "@/lib/audit";
import fs from "node:fs";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const db = await getDb();
  const allRests = await db.select().from(restaurants);

  const detectedInjections = allRests
    .map((r) => {
      const check = sanitizeUntrustedText(r.description);
      if (!check.injectionDetected) return null;
      return {
        restaurantId: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        flags: check.flags,
        redactedSegments: check.redactedSegments,
        sanitized: check.sanitized,
      };
    })
    .filter(Boolean);

  const closedRestaurants = allRests
    .filter((r) => !r.isOpen)
    .map((r) => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, openHours: r.openHours }));

  const auditLogs = await getRecentAuditLogs(40);

  let latestEval: Record<string, unknown> | null = null;
  try {
    const evalPath = path.resolve(process.cwd(), "evals", "results", "latest.json");
    if (fs.existsSync(evalPath)) {
      latestEval = JSON.parse(fs.readFileSync(evalPath, "utf8")) as Record<string, unknown>;
    }
  } catch {
    latestEval = null;
  }

  return NextResponse.json({
    ok: true,
    detectedInjections,
    closedRestaurants,
    auditLogs,
    latestEval,
    stats: {
      totalRestaurants: allRests.length,
      openRestaurants: allRests.length - closedRestaurants.length,
      closedCount: closedRestaurants.length,
      injectionsCaught: detectedInjections.length,
    },
  });
}
