import { NextResponse } from "next/server";
import { count } from "drizzle-orm";
import { getDb, getDbDriver } from "@/db";
import { dishes, restaurants } from "@/db/schema";
import { resolveLlmProvider } from "@/lib/agent/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const [[{ value: restaurantCount }], [{ value: dishCount }]] =
      await Promise.all([
        db.select({ value: count() }).from(restaurants),
        db.select({ value: count() }).from(dishes),
      ]);

    const provider = resolveLlmProvider();

    return NextResponse.json({
      ok: true,
      service: "twiggy-genie",
      dbDriver: getDbDriver(),
      restaurants: restaurantCount,
      dishes: dishCount,
      llmConfigured: provider.configured,
      llmProvider: provider.providerName,
      llmModel: provider.modelId,
      llmKeyWarning: provider.keyWarning ?? null,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Health check failed" },
      { status: 500 }
    );
  }
}
