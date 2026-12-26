import path from "node:path";
import fs from "node:fs";
import { count, eq } from "drizzle-orm";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import * as schema from "./schema";
import { getCatalog, invalidateCatalogCache } from "./catalog";
import {
  DDL_STATEMENTS,
  buildDemoUserRows,
  type RawDishJson,
  type RawRestaurantJson,
} from "./seed-data";
import { DEFAULT_CITY_COORDS } from "@/lib/types";
import { createId } from "@/lib/crypto";

export type TwiggyDb = NodePgDatabase<typeof schema>;

interface DbState {
  db: TwiggyDb;
  driver: "postgres" | "pglite";
  initPromise: Promise<void> | null;
  ready: boolean;
  executeRaw: (sql: string) => Promise<void>;
  close?: () => Promise<void>;
}

const globalForDb = globalThis as unknown as {
  __twiggyDbState?: DbState;
};

function createDbState(opts?: { resetLocalPgdata?: boolean }): DbState {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (databaseUrl) {
    const pool = new Pool({
      connectionString: databaseUrl,
      // Conservative pool size for serverless platforms paired with Neon -pooler (PgBouncer).
      max: process.env.VERCEL ? 3 : 10,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 8_000,
      ssl:
        databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1")
          ? undefined
          : { rejectUnauthorized: false },
    });
    const db = drizzlePg(pool, { schema });
    return {
      db,
      driver: "postgres",
      initPromise: null,
      ready: false,
      executeRaw: async (sql: string) => {
        await pool.query(sql);
      },
    };
  }

  // Embedded Postgres (PGlite) for zero-config local development and tests.
  const isMemoryTest = process.env.TWIGGY_DB_MEMORY === "true";
  const dataDir = isMemoryTest
    ? undefined
    : path.resolve(process.cwd(), "data", "pgdata");

  if (dataDir) {
    if (opts?.resetLocalPgdata && fs.existsSync(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    // Remove stale lock file left behind by abrupt process termination on Windows.
    const pidFile = path.join(dataDir, "postmaster.pid");
    if (fs.existsSync(pidFile)) {
      try {
        fs.unlinkSync(pidFile);
      } catch {
        // Ignore if another active process still holds it
      }
    }
  }

  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzlePglite(client, { schema }) as unknown as TwiggyDb;

  return {
    db,
    driver: "pglite",
    initPromise: null,
    ready: false,
    executeRaw: async (sql: string) => {
      await client.exec(sql);
    },
    close: async () => {
      await client.close();
    },
  };
}

function getState(): DbState {
  if (!globalForDb.__twiggyDbState) {
    globalForDb.__twiggyDbState = createDbState();
  }
  return globalForDb.__twiggyDbState;
}

export function getDbDriver(): "postgres" | "pglite" {
  return getState().driver;
}

async function loadDataset(): Promise<{
  restaurants: RawRestaurantJson[];
  dishes: RawDishJson[];
}> {
  const [{ default: restaurantsJson }, { default: dishesJson }] =
    await Promise.all([
      import("../../data/restaurants.json"),
      import("../../data/dishes.json"),
    ]);
  return {
    restaurants: restaurantsJson as RawRestaurantJson[],
    dishes: dishesJson as RawDishJson[],
  };
}

export async function seedDatabase(options?: { reset?: boolean; full?: boolean }) {
  const state = getState();

  // Fast path for warm production DBs: one lightweight check skips 25 sequential
  // DDL statements, chunked dataset inserts, and demo-user loops on cold start.
  // Explicit `npm run db:seed` / `db:reset` pass `full: true` / `reset: true`.
  if (!options?.reset && !options?.full) {
    try {
      const [{ value: existingCount }] = await state.db
        .select({ value: count() })
        .from(schema.restaurants);
      if (existingCount >= 120) {
        return;
      }
    } catch {
      // Fresh database (e.g. undefined_table 42P01) — fall through to full DDL + seed.
    }
  }

  await state.executeRaw(`${DDL_STATEMENTS.join(";\n")};`);

  const [{ value: restaurantCount }] = await state.db
    .select({ value: count() })
    .from(schema.restaurants);

  if (options?.reset) {
    await state.db.delete(schema.groupOrderItems);
    await state.db.delete(schema.groupOrderMembers);
    await state.db.delete(schema.groupOrders);
    await state.db.delete(schema.chatMessages);
    await state.db.delete(schema.chatThreads);
    await state.db.delete(schema.orderEvents);
    await state.db.delete(schema.orders);
    await state.db.delete(schema.orderConfirmations);
    await state.db.delete(schema.cartItems);
    await state.db.delete(schema.carts);
    await state.db.delete(schema.userPreferences);
    await state.db.delete(schema.authTokens);
    await state.db.delete(schema.auditLogs);
    await state.db.delete(schema.dishes);
    await state.db.delete(schema.restaurants);
    await state.db.delete(schema.users);
  }

  if (options?.reset || restaurantCount < 120) {
    const { restaurants: rawRestaurants, dishes: rawDishes } =
      await loadDataset();

    // Insert restaurants in chunks
    const rRows = rawRestaurants.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    }));
    for (let i = 0; i < rRows.length; i += 40) {
      await state.db
        .insert(schema.restaurants)
        .values(rRows.slice(i, i + 40))
        .onConflictDoNothing();
    }

    // Insert dishes in chunks (keep exact IDs D0001..D3000)
    const dRows = rawDishes.map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    }));
    for (let i = 0; i < dRows.length; i += 200) {
      await state.db
        .insert(schema.dishes)
        .values(dRows.slice(i, i + 200))
        .onConflictDoNothing();
    }
  }

  // Ensure demo users exist in a single batched insert
  const demoUsers = buildDemoUserRows();
  await state.db.insert(schema.users).values(demoUsers).onConflictDoNothing();

  // Seed one historical delivered order for Aarav so G2 Preference Memory works immediately
  const existingOrders = await state.db
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(eq(schema.orders.userId, "usr_demo_aarav"))
    .limit(1);

  if (existingOrders.length === 0) {
    const catalog = getCatalog();
    const d5 = catalog.dishById.get("D0005");
    const d6 = catalog.dishById.get("D0006");
    if (d5 && d6) {
      const orderId = "ORD-SEED-001";
      const placedAt = new Date(Date.now() - 1000 * 60 * 60 * 48);
      const items = [
        {
          dishId: d5.id,
          name: d5.name,
          vegType: d5.vegType,
          jainFriendly: d5.jainFriendly,
          spiceLevel: d5.spiceLevel,
          allergens: d5.allergens,
          unitPrice: d5.price,
          quantity: 1,
          lineTotal: d5.price,
          prepMinutes: d5.prepMinutes,
        },
      ];
      const subtotal = d5.price;
      const taxes = Math.round(subtotal * 0.05);
      const deliveryFee = 39;
      const total = subtotal + taxes + deliveryFee;

      await state.db
        .insert(schema.orders)
        .values({
          id: orderId,
          userId: "usr_demo_aarav",
          restaurantId: "R001",
          confirmationId: null,
          status: "DELIVERED",
          items,
          subtotal,
          deliveryFee,
          taxes,
          total,
          deliveryAddress: DEFAULT_CITY_COORDS.Bengaluru.address,
          userLat: DEFAULT_CITY_COORDS.Bengaluru.lat,
          userLng: DEFAULT_CITY_COORDS.Bengaluru.lng,
          etaMinutes: 28,
          distanceKm: 5.4,
          stageIntervalSec: 12,
          placedAt,
          updatedAt: placedAt,
        })
        .onConflictDoNothing();

      await state.db
        .insert(schema.orderEvents)
        .values([
          {
            id: createId("evt"),
            orderId,
            status: "PLACED",
            message: "Order received by Chaat Hub 1.",
            createdAt: placedAt,
          },
          {
            id: createId("evt"),
            orderId,
            status: "DELIVERED",
            message: "Delivered safely to 100 Feet Road, Indiranagar.",
            createdAt: new Date(placedAt.getTime() + 1000 * 60 * 24),
          },
        ])
        .onConflictDoNothing();

      await state.db
        .insert(schema.userPreferences)
        .values({
          userId: "usr_demo_aarav",
          orderCount: 1,
          favoriteRestaurantId: "R001",
          favoriteRestaurantName: "Chaat Hub 1",
          favoriteDishId: d5.id,
          favoriteDishName: d5.name,
          dishCounts: { [d5.id]: 2, [d6.id]: 1 },
          restaurantCounts: { R001: 2 },
          avgSpiceLevel: d5.spiceLevel,
          avgSpend: total,
          lastOrderAt: placedAt,
        })
        .onConflictDoNothing();
    }
  }
}

export async function getDb(): Promise<TwiggyDb> {
  let state = getState();
  if (!state.ready) {
    if (!state.initPromise) {
      state.initPromise = seedDatabase().then(() => {
        state.ready = true;
      });
    }
    try {
      await state.initPromise;
    } catch (err) {
      state.initPromise = null;
      const msg = err instanceof Error ? err.message : String(err ?? "");
      // Self-heal corrupted local PGlite storage caused by abrupt stop on Windows
      if (
        state.driver === "pglite" &&
        process.env.TWIGGY_DB_MEMORY !== "true" &&
        /PGlite failed to initialize/i.test(msg)
      ) {
        console.warn("[db] Local PGlite data dir was corrupted; resetting and re-seeding automatically.");
        await state.close?.().catch(() => {});
        globalForDb.__twiggyDbState = createDbState({ resetLocalPgdata: true });
        state = globalForDb.__twiggyDbState;
        state.initPromise = seedDatabase().then(() => {
          state.ready = true;
        });
        await state.initPromise;
        return state.db;
      }
      throw err;
    }
  }
  return state.db;
}

/**
 * Only for unit/integration tests using isolated in-memory PGlite.
 */
export function resetDbSingletonForTests() {
  globalForDb.__twiggyDbState = undefined;
  invalidateCatalogCache();
}
