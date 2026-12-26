import restaurantsJson from "../../data/restaurants.json";
import dishesJson from "../../data/dishes.json";
import type { RawDishJson, RawRestaurantJson } from "./seed-data";
import type { dishes, restaurants } from "./schema";
import { sanitizeUntrustedText, type PromptGuardResult } from "@/lib/prompt-guard";

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

export interface StaticCatalog {
  restaurants: RestaurantRow[];
  restaurantById: Map<string, RestaurantRow>;
  restaurantsByCity: Map<string, RestaurantRow[]>;
  restaurantGuardById: Map<string, PromptGuardResult>;
  dishes: DishRow[];
  dishById: Map<string, DishRow>;
  dishesByRestaurant: Map<string, DishRow[]>;
  dishesByCity: Map<string, DishRow[]>;
}

const globalForCatalog = globalThis as unknown as {
  __twiggyStaticCatalog?: StaticCatalog;
};

function buildStaticCatalog(): StaticCatalog {
  const rawRestaurants = restaurantsJson as RawRestaurantJson[];
  const rawDishes = dishesJson as RawDishJson[];

  const restRows: RestaurantRow[] = [];
  const restaurantById = new Map<string, RestaurantRow>();
  const restaurantsByCity = new Map<string, RestaurantRow[]>();
  const restaurantGuardById = new Map<string, PromptGuardResult>();

  for (const r of rawRestaurants) {
    const row: RestaurantRow = {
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
    };
    restRows.push(row);
    restaurantById.set(row.id, row);

    const cityList = restaurantsByCity.get(row.city);
    if (cityList) {
      cityList.push(row);
    } else {
      restaurantsByCity.set(row.city, [row]);
    }

    // Pre-compute prompt-injection sanitization once per static restaurant.
    restaurantGuardById.set(row.id, sanitizeUntrustedText(row.description));
  }

  const dishRows: DishRow[] = [];
  const dishById = new Map<string, DishRow>();
  const dishesByRestaurant = new Map<string, DishRow[]>();
  const dishesByCity = new Map<string, DishRow[]>();

  for (const d of rawDishes) {
    const row: DishRow = {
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
    };
    dishRows.push(row);
    dishById.set(row.id, row);

    const restList = dishesByRestaurant.get(row.restaurantId);
    if (restList) {
      restList.push(row);
    } else {
      dishesByRestaurant.set(row.restaurantId, [row]);
    }

    const rest = restaurantById.get(row.restaurantId);
    if (rest) {
      const cityDishes = dishesByCity.get(rest.city);
      if (cityDishes) {
        cityDishes.push(row);
      } else {
        dishesByCity.set(rest.city, [row]);
      }
    }
  }

  // Keep per-restaurant dish order deterministic (matches ORDER BY id ASC).
  for (const list of dishesByRestaurant.values()) {
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  return {
    restaurants: restRows,
    restaurantById,
    restaurantsByCity,
    restaurantGuardById,
    dishes: dishRows,
    dishById,
    dishesByRestaurant,
    dishesByCity,
  };
}

/**
 * Returns the process-cached 120-restaurant / 3,000-dish static catalog.
 * Eliminates repeated full-table Postgres reads and regex scans on every search.
 */
export function getCatalog(): StaticCatalog {
  if (!globalForCatalog.__twiggyStaticCatalog) {
    globalForCatalog.__twiggyStaticCatalog = buildStaticCatalog();
  }
  return globalForCatalog.__twiggyStaticCatalog;
}

export function invalidateCatalogCache() {
  globalForCatalog.__twiggyStaticCatalog = undefined;
}
