import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { userPreferences, type StoredOrderItem } from "@/db/schema";

export interface PreferenceSummary {
  orderCount: number;
  favoriteRestaurantId: string | null;
  favoriteRestaurantName: string | null;
  favoriteDishId: string | null;
  favoriteDishName: string | null;
  avgSpiceLevel: number;
  avgSpend: number;
  lastOrderAt: string | null;
  summaryLine: string | null;
}

export async function updatePreferencesAfterOrder(params: {
  userId: string;
  restaurantId: string;
  restaurantName: string;
  items: StoredOrderItem[];
  total: number;
}) {
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, params.userId))
    .limit(1);

  const dishCounts: Record<string, number> = { ...(existing?.dishCounts ?? {}) };
  const restaurantCounts: Record<string, number> = {
    ...(existing?.restaurantCounts ?? {}),
  };

  restaurantCounts[params.restaurantId] =
    (restaurantCounts[params.restaurantId] ?? 0) + 1;

  let spiceSum = 0;
  let qtySum = 0;
  let topDishId = existing?.favoriteDishId ?? null;
  let topDishName = existing?.favoriteDishName ?? null;
  let topDishCount = topDishId ? (dishCounts[topDishId] ?? 0) : 0;

  for (const item of params.items) {
    dishCounts[item.dishId] = (dishCounts[item.dishId] ?? 0) + item.quantity;
    spiceSum += item.spiceLevel * item.quantity;
    qtySum += item.quantity;
    if (dishCounts[item.dishId] >= topDishCount) {
      topDishCount = dishCounts[item.dishId];
      topDishId = item.dishId;
      topDishName = item.name;
    }
  }

  let topRestId = existing?.favoriteRestaurantId ?? params.restaurantId;
  let topRestName = existing?.favoriteRestaurantName ?? params.restaurantName;
  const topRestCount = topRestId ? (restaurantCounts[topRestId] ?? 0) : 0;
  if ((restaurantCounts[params.restaurantId] ?? 0) >= topRestCount) {
    topRestId = params.restaurantId;
    topRestName = params.restaurantName;
  }

  const prevCount = existing?.orderCount ?? 0;
  const newCount = prevCount + 1;
  const orderAvgSpice = qtySum > 0 ? spiceSum / qtySum : 2;
  const newAvgSpice =
    Math.round(
      (((existing?.avgSpiceLevel ?? orderAvgSpice) * prevCount + orderAvgSpice) /
        newCount) *
        10
    ) / 10;
  const newAvgSpend = Math.round(
    ((existing?.avgSpend ?? 0) * prevCount + params.total) / newCount
  );

  await db
    .insert(userPreferences)
    .values({
      userId: params.userId,
      orderCount: newCount,
      favoriteRestaurantId: topRestId,
      favoriteRestaurantName: topRestName,
      favoriteDishId: topDishId,
      favoriteDishName: topDishName,
      dishCounts,
      restaurantCounts,
      avgSpiceLevel: newAvgSpice,
      avgSpend: newAvgSpend,
      lastOrderAt: new Date(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: {
        orderCount: newCount,
        favoriteRestaurantId: topRestId,
        favoriteRestaurantName: topRestName,
        favoriteDishId: topDishId,
        favoriteDishName: topDishName,
        dishCounts,
        restaurantCounts,
        avgSpiceLevel: newAvgSpice,
        avgSpend: newAvgSpend,
        lastOrderAt: new Date(),
        updatedAt: new Date(),
      },
    });
}

export async function getUserPreferences(
  userId: string
): Promise<PreferenceSummary | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1);

  if (!row || row.orderCount === 0) return null;

  const summaryLine =
    row.favoriteDishName && row.favoriteRestaurantName
      ? `Your usual ${row.favoriteDishName} from ${row.favoriteRestaurantName}? (${row.orderCount} past order${row.orderCount > 1 ? "s" : ""}, avg ₹${row.avgSpend})`
      : `Favourite spot: ${row.favoriteRestaurantName ?? "none yet"}`;

  return {
    orderCount: row.orderCount,
    favoriteRestaurantId: row.favoriteRestaurantId,
    favoriteRestaurantName: row.favoriteRestaurantName,
    favoriteDishId: row.favoriteDishId,
    favoriteDishName: row.favoriteDishName,
    avgSpiceLevel: row.avgSpiceLevel,
    avgSpend: row.avgSpend,
    lastOrderAt: row.lastOrderAt?.toISOString() ?? null,
    summaryLine,
  };
}
