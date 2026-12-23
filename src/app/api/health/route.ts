import { NextResponse } from "next/server";
import { count } from "drizzle-orm";
import { getDb, getDbDriver } from "@/db";
import { dishes, restaurants } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const [{ value: restaurantCount }] = await db
      .select({ value: count() })
      .from(restaurants);
    const [{ value: dishCount }] = await db
      .select({ value: count() })
      .from(dishes);

    const llmConfigured = Boolean(
      process.env.AI_GATEWAY_API_KEY ||
        process.env.GEMINI_API_KEY ||
        process.env.GROQ_API_KEY ||
        process.env.OPENROUTER_API_KEY ||
        process.env.OPENAI_API_KEY
    );

    return NextResponse.json({
      ok: true,
      service: "twiggy-genie",
      dbDriver: getDbDriver(),
      restaurants: restaurantCount,
      dishes: dishCount,
      llmConfigured,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Health check failed" },
      { status: 500 }
    );
  }
}
