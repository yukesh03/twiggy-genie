import { NextResponse } from "next/server";
import { getCatalog } from "@/db/catalog";
import { authenticateRequest } from "@/lib/auth";
import { getRecentAuditLogs } from "@/lib/audit";
import fs from "node:fs";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await authenticateRequest(req);
  const catalog = getCatalog();
  const allRests = catalog.restaurants;

  const detectedInjections = allRests
    .map((r) => {
      const check = catalog.restaurantGuardById.get(r.id);
      if (!check?.injectionDetected) return null;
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

  // Strictly scope audit logs to the authenticated user so one caller can never read another user's events.
  const auditLogs = user ? await getRecentAuditLogs(40, user.id) : [];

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
    auditLogsScoped: Boolean(user),
    latestEval,
    stats: {
      totalRestaurants: allRests.length,
      openRestaurants: allRests.length - closedRestaurants.length,
      closedCount: closedRestaurants.length,
      injectionsCaught: detectedInjections.length,
    },
  });
}
