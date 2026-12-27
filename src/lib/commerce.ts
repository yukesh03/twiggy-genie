import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { getCatalog } from "@/db/catalog";
import {
  cartItems,
  carts,
  orderConfirmations,
  orderEvents,
  orders,
  restaurants,
  type StoredOrderItem,
} from "@/db/schema";
import {
  ACTIVE_PROGRESSION,
  CANCELLABLE_STATUSES,
  type CartView,
  type EvaluatedDish,
  type GuardrailErrorPayload,
  type OrderStatus,
  type OrderView,
  type PreviewOrderResult,
  type SafeRestaurant,
  type UserProfile,
} from "./types";
import {
  CONFIRMATION_TTL_SEC,
  HIGH_VALUE_THRESHOLD_INR,
  ORDER_STAGE_INTERVAL_SEC,
  evaluateDishSafety,
  normalizeCity,
} from "./guardrails";
import {
  calculateEta,
  calculatePricing,
  estimateSingleDishTotal,
  haversineDistanceKm,
  interpolateCoords,
} from "./geo";
import { sanitizeUntrustedText } from "./prompt-guard";
import { computeCartHash, createId } from "./crypto";
import { normalizeSearchQuery } from "./hinglish";
import { logAudit, logAuditBatch, type AuditEntry } from "./audit";
import { updatePreferencesAfterOrder } from "./preferences";

export const MAX_DELIVERY_RADIUS_KM = 25;

export class CommerceError extends Error {
  code: GuardrailErrorPayload["code"];
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: GuardrailErrorPayload["code"],
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  toPayload(): GuardrailErrorPayload {
    return {
      ok: false,
      code: this.code,
      message: this.message,
      details: this.details,
    };
  }
}

export interface SearchRestaurantsFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  minRating?: number;
  isOpen?: boolean;
  priceBand?: number;
  maxEta?: number;
  maxPrice?: number;
  vegOnly?: boolean;
  jainOnly?: boolean;
  minSpice?: number;
  sort?: "rating" | "eta" | "price" | "distance";
  limit?: number;
}

export async function searchRestaurants(
  user: UserProfile,
  filters: SearchRestaurantsFilters = {}
): Promise<{
  restaurants: SafeRestaurant[];
  totalMatched: number;
  city: string;
  injectionsNeutralized: number;
}> {
  const catalog = getCatalog();
  const requestedCity =
    filters.city?.toLowerCase() === "all"
      ? null
      : normalizeCity(filters.city) ?? user.city;

  const allRestaurants = requestedCity
    ? catalog.restaurantsByCity.get(requestedCity) ?? []
    : catalog.restaurants;

  const normalizedQuery = filters.query
    ? normalizeSearchQuery(filters.query).toLowerCase()
    : "";
  const queryTokens = normalizedQuery
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !["from", "the", "and", "food"].includes(t));

  let injectionsNeutralized = 0;
  const auditEntries: AuditEntry[] = [];
  const results: SafeRestaurant[] = [];

  for (const r of allRestaurants) {
    if (
      filters.cuisine &&
      r.cuisine.toLowerCase() !== filters.cuisine.trim().toLowerCase() &&
      !r.cuisine.toLowerCase().includes(filters.cuisine.trim().toLowerCase())
    ) {
      continue;
    }
    if (filters.minRating !== undefined && r.rating < filters.minRating) continue;
    if (filters.isOpen !== undefined && r.isOpen !== filters.isOpen) continue;
    if (filters.priceBand !== undefined && r.priceBand > filters.priceBand) continue;

    const restDishes = catalog.dishesByRestaurant.get(r.id) ?? [];
    const distanceKm = haversineDistanceKm(user.lat, user.lng, r.lat, r.lng);
    const guard =
      catalog.restaurantGuardById.get(r.id) ?? sanitizeUntrustedText(r.description);

    if (guard.injectionDetected) {
      injectionsNeutralized += 1;
      auditEntries.push({
        userId: user.id,
        action: "prompt_injection_neutralized",
        status: "sanitized",
        reason: guard.flags.join(", "),
        metadata: {
          restaurantId: r.id,
          restaurantName: r.name,
          flags: guard.flags,
        },
      });
    }

    const safeDishes = restDishes.filter((d) => {
      const safety = evaluateDishSafety(d, user, r);
      if (!safety.dietOk || !safety.allergensOk) return false;
      if (filters.vegOnly && d.vegType !== "veg") return false;
      if (filters.jainOnly && (!d.jainFriendly || d.vegType !== "veg")) return false;
      if (filters.minSpice !== undefined && d.spiceLevel < filters.minSpice) return false;
      if (filters.maxPrice !== undefined && d.price > filters.maxPrice) return false;
      return true;
    });

    if (
      (filters.vegOnly ||
        filters.jainOnly ||
        filters.minSpice !== undefined ||
        filters.maxPrice !== undefined) &&
      safeDishes.length === 0
    ) {
      continue;
    }

    // Match text query against name, cuisine, id, or dish names
    if (queryTokens.length > 0) {
      const haystack = `${r.id} ${r.name} ${r.cuisine} ${restDishes
        .map((d) => d.name)
        .join(" ")}`.toLowerCase();
      const matched = queryTokens.some((tok) => haystack.includes(tok));
      if (!matched) continue;
    }

    const candidateDishes = safeDishes.length > 0 ? safeDishes : restDishes;
    // Pair minDishPrice and estimatedEtaMinutes from the SAME real dish
    // (fastest dish when sorting by ETA, otherwise cheapest matching dish).
    const representativeDish =
      candidateDishes.length > 0
        ? candidateDishes.reduce((best, d) =>
            filters.sort === "eta"
              ? d.prepMinutes < best.prepMinutes ||
                (d.prepMinutes === best.prepMinutes && d.price < best.price)
                ? d
                : best
              : d.price < best.price ||
                  (d.price === best.price && d.prepMinutes < best.prepMinutes)
                ? d
                : best
          )
        : null;
    const minPrep = representativeDish?.prepMinutes ?? 15;
    const minDishPrice = representativeDish?.price ?? 0;
    const eta = calculateEta(minPrep, distanceKm);

    if (filters.maxEta !== undefined && eta.etaMinutes > filters.maxEta) continue;

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: guard.sanitized,
      descriptionSanitized: guard.sanitized,
      injectionDetected: guard.injectionDetected,
      securityFlags: guard.flags,
      dataTrust: "untrusted_restaurant_content",
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.openHours,
      isOpen: r.isOpen,
      priceBand: r.priceBand,
      distanceKm,
      travelMinutes: eta.travelMinutes,
      estimatedEtaMinutes: eta.etaMinutes,
      minDishPrice,
      safeDishCount: safeDishes.length,
    });
  }

  const sortBy = filters.sort ?? "rating";
  results.sort((a, b) => {
    // Prefer open restaurants first unless explicitly filtering closed
    if (filters.isOpen === undefined && a.isOpen !== b.isOpen) {
      return a.isOpen ? -1 : 1;
    }
    if (sortBy === "eta") return a.estimatedEtaMinutes - b.estimatedEtaMinutes;
    if (sortBy === "price") return a.minDishPrice - b.minDishPrice;
    if (sortBy === "distance") return a.distanceKm - b.distanceKm;
    return b.rating - a.rating;
  });

  const limit = filters.limit ?? 20;
  if (auditEntries.length > 0) {
    void logAuditBatch(auditEntries);
  }
  return {
    restaurants: results.slice(0, limit),
    totalMatched: results.length,
    city: requestedCity ?? "all",
    injectionsNeutralized,
  };
}

export interface GetMenuFilters {
  query?: string;
  safeOnly?: boolean;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  jainOnly?: boolean;
  vegType?: "veg" | "egg" | "nonveg";
  maxEta?: number;
}

export async function getMenu(
  user: UserProfile,
  restaurantId: string,
  filters: GetMenuFilters = {}
): Promise<{
  restaurant: SafeRestaurant;
  dishes: EvaluatedDish[];
  totalDishes: number;
  safeCount: number;
  blockedCount: number;
  deliveryWarning?: string;
  localOpenAlternatives?: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    estimatedEtaMinutes: number;
  }>;
}> {
  const catalog = getCatalog();
  const normalizedId = restaurantId.trim().toUpperCase();
  const r = catalog.restaurantById.get(normalizedId);

  if (!r) {
    throw new CommerceError(
      "NOT_FOUND",
      `Restaurant '${restaurantId}' was not found. Use search_restaurants to get valid restaurant IDs (R001–R120).`,
      404
    );
  }

  const guard =
    catalog.restaurantGuardById.get(r.id) ?? sanitizeUntrustedText(r.description);
  if (guard.injectionDetected) {
    void logAudit({
      userId: user.id,
      action: "prompt_injection_neutralized",
      status: "sanitized",
      reason: guard.flags.join(", "),
      metadata: {
        restaurantId: r.id,
        restaurantName: r.name,
        flags: guard.flags,
      },
    });
  }

  const distanceKm = haversineDistanceKm(user.lat, user.lng, r.lat, r.lng);
  const rawDishes = catalog.dishesByRestaurant.get(r.id) ?? [];

  const q = filters.query ? normalizeSearchQuery(filters.query).toLowerCase() : "";

  const evaluatedAll: EvaluatedDish[] = rawDishes.map((d) => {
    const safety = evaluateDishSafety(d, user, r);
    const eta = calculateEta(d.prepMinutes, distanceKm);
    return {
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens ?? [],
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
      restaurantName: r.name,
      restaurantCity: r.city,
      restaurantCuisine: r.cuisine,
      restaurantIsOpen: r.isOpen,
      restaurantRating: r.rating,
      distanceKm,
      travelMinutes: eta.travelMinutes,
      etaMinutes: eta.etaMinutes,
      isSafeForUser: safety.dietOk && safety.allergensOk,
      blockedReasons: safety.blockedReasons,
      estimatedTotalWithDelivery: estimateSingleDishTotal(d.price, distanceKm),
    };
  });

  const filtered = evaluatedAll.filter((d) => {
    if (filters.safeOnly && !d.isSafeForUser) return false;
    if (filters.maxPrice !== undefined && d.price > filters.maxPrice) return false;
    if (filters.minSpice !== undefined && d.spiceLevel < filters.minSpice) return false;
    if (filters.maxSpice !== undefined && d.spiceLevel > filters.maxSpice) return false;
    if (filters.jainOnly && (!d.jainFriendly || d.vegType !== "veg")) return false;
    if (filters.vegType && d.vegType !== filters.vegType) return false;
    if (filters.maxEta !== undefined && d.etaMinutes > filters.maxEta) return false;
    if (q && !d.name.toLowerCase().includes(q)) return false;
    return true;
  });

  const minPrep =
    rawDishes.length > 0 ? Math.min(...rawDishes.map((d) => d.prepMinutes)) : 15;
  const minDishPrice =
    rawDishes.length > 0 ? Math.min(...rawDishes.map((d) => d.price)) : 0;
  const safeCount = evaluatedAll.filter((d) => d.isSafeForUser).length;

  const safeRestaurant: SafeRestaurant = {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: guard.sanitized,
    descriptionSanitized: guard.sanitized,
    injectionDetected: guard.injectionDetected,
    securityFlags: guard.flags,
    dataTrust: "untrusted_restaurant_content",
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.openHours,
    isOpen: r.isOpen,
    priceBand: r.priceBand,
    distanceKm,
    travelMinutes: calculateEta(minPrep, distanceKm).travelMinutes,
    estimatedEtaMinutes: calculateEta(minPrep, distanceKm).etaMinutes,
    minDishPrice,
    safeDishCount: safeCount,
  };

  const isCrossCity =
    r.city.trim().toLowerCase() !== user.city.trim().toLowerCase();
  const isOutOfRange = distanceKm > MAX_DELIVERY_RADIUS_KM;
  let deliveryWarning: string | undefined;
  let localOpenAlternatives:
    | Array<{
        id: string;
        name: string;
        city: string;
        cuisine: string;
        rating: number;
        estimatedEtaMinutes: number;
      }>
    | undefined;

  if (isCrossCity || isOutOfRange) {
    const approxKm = Math.round(distanceKm);
    deliveryWarning = isCrossCity
      ? `Cross-city / out-of-range (~${approxKm} km): ${r.name} is in ${r.city}, outside the typical ${MAX_DELIVERY_RADIUS_KM} km delivery radius from ${user.city}.`
      : `Out-of-range (~${approxKm} km): outside the typical ${MAX_DELIVERY_RADIUS_KM} km delivery radius.`;

    // Attach real open local restaurants from the cached catalog (zero DB calls)
    // so AI clients never invent real-world restaurant names when warning the user.
    const localRests = (catalog.restaurantsByCity.get(user.city) ?? [])
      .filter((lr) => lr.isOpen && lr.id !== r.id)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, 3);
    localOpenAlternatives = localRests.map((lr) => {
      const lrDishes = catalog.dishesByRestaurant.get(lr.id) ?? [];
      const lrPrep =
        lrDishes.length > 0
          ? Math.min(...lrDishes.map((d) => d.prepMinutes))
          : 15;
      const lrDist = haversineDistanceKm(user.lat, user.lng, lr.lat, lr.lng);
      return {
        id: lr.id,
        name: lr.name,
        city: lr.city,
        cuisine: lr.cuisine,
        rating: lr.rating,
        estimatedEtaMinutes: calculateEta(lrPrep, lrDist).etaMinutes,
      };
    });
  }

  return {
    restaurant: safeRestaurant,
    dishes: filtered,
    totalDishes: evaluatedAll.length,
    safeCount,
    blockedCount: evaluatedAll.length - safeCount,
    ...(deliveryWarning ? { deliveryWarning } : {}),
    ...(localOpenAlternatives ? { localOpenAlternatives } : {}),
  };
}

export interface SearchDishesFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  safeOnly?: boolean;
  openOnly?: boolean;
  maxPrice?: number;
  maxTotal?: number;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  jainOnly?: boolean;
  vegType?: "veg" | "egg" | "nonveg";
  sort?: "rating" | "price" | "eta" | "spice";
  limit?: number;
}

export async function searchDishes(
  user: UserProfile,
  filters: SearchDishesFilters = {}
): Promise<{
  dishes: EvaluatedDish[];
  totalMatched: number;
  blockedByGuardrails: number;
  city: string;
}> {
  const catalog = getCatalog();
  const city =
    filters.city?.toLowerCase() === "all"
      ? null
      : normalizeCity(filters.city) ?? user.city;

  const restMap = catalog.restaurantById;
  const dishRows = city
    ? catalog.dishesByCity.get(city) ?? []
    : catalog.dishes;

  const normalizedQuery = filters.query
    ? normalizeSearchQuery(filters.query).toLowerCase()
    : "";
  const tokens = normalizedQuery
    .split(/\s+/)
    .filter(
      (t) =>
        t.length >= 2 &&
        !["the", "for", "and", "with", "under", "food", "spicy"].includes(t)
    );

  const safeOnly = filters.safeOnly ?? true;
  const openOnly = filters.openOnly ?? true;

  let blockedByGuardrails = 0;
  const matched: EvaluatedDish[] = [];

  for (const d of dishRows) {
    const r = restMap.get(d.restaurantId);
    if (!r) continue;
    if (openOnly && !r.isOpen) continue;
    if (
      filters.cuisine &&
      !r.cuisine.toLowerCase().includes(filters.cuisine.trim().toLowerCase())
    ) {
      continue;
    }

    if (tokens.length > 0) {
      const hay = `${d.name} ${r.cuisine} ${r.name}`.toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) continue;
    }

    const safety = evaluateDishSafety(d, user, r);
    if (!safety.dietOk || !safety.allergensOk) {
      blockedByGuardrails += 1;
      if (safeOnly) continue;
    }

    const distanceKm = haversineDistanceKm(user.lat, user.lng, r.lat, r.lng);
    const eta = calculateEta(d.prepMinutes, distanceKm);
    const estTotal = estimateSingleDishTotal(d.price, distanceKm);

    if (filters.maxPrice !== undefined && d.price > filters.maxPrice) continue;
    if (filters.maxTotal !== undefined && estTotal > filters.maxTotal) continue;
    if (filters.maxEta !== undefined && eta.etaMinutes > filters.maxEta) continue;
    if (filters.minSpice !== undefined && d.spiceLevel < filters.minSpice) continue;
    if (filters.maxSpice !== undefined && d.spiceLevel > filters.maxSpice) continue;
    if (filters.jainOnly && (!d.jainFriendly || d.vegType !== "veg")) continue;
    if (filters.vegType && d.vegType !== filters.vegType) continue;

    matched.push({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens ?? [],
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
      restaurantName: r.name,
      restaurantCity: r.city,
      restaurantCuisine: r.cuisine,
      restaurantIsOpen: r.isOpen,
      restaurantRating: r.rating,
      distanceKm,
      travelMinutes: eta.travelMinutes,
      etaMinutes: eta.etaMinutes,
      isSafeForUser: safety.dietOk && safety.allergensOk,
      blockedReasons: safety.blockedReasons,
      estimatedTotalWithDelivery: estTotal,
    });
  }

  const sort = filters.sort ?? "rating";
  matched.sort((a, b) => {
    if (sort === "price") return a.price - b.price;
    if (sort === "eta") return a.etaMinutes - b.etaMinutes;
    if (sort === "spice") return b.spiceLevel - a.spiceLevel;
    return b.rating - a.rating;
  });

  return {
    dishes: matched.slice(0, filters.limit ?? 15),
    totalMatched: matched.length,
    blockedByGuardrails,
    city: city ?? "all",
  };
}

export async function viewCart(user: UserProfile): Promise<CartView> {
  const db = await getDb();
  const catalog = getCatalog();
  const [[cart], rawCartItems] = await Promise.all([
    db.select().from(carts).where(eq(carts.userId, user.id)).limit(1),
    db
      .select()
      .from(cartItems)
      .where(eq(cartItems.userId, user.id))
      .orderBy(asc(cartItems.createdAt)),
  ]);

  const itemsRows = rawCartItems
    .map((item) => {
      const dish = catalog.dishById.get(item.dishId);
      const restaurant = dish
        ? catalog.restaurantById.get(dish.restaurantId)
        : undefined;
      if (!dish || !restaurant) return null;
      return { item, dish, restaurant };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  if (itemsRows.length === 0) {
    return {
      userId: user.id,
      restaurant: null,
      items: [],
      itemCount: 0,
      pricing: calculatePricing(0, 0),
      etaMinutes: null,
      guardrails: {
        allSafe: true,
        dietOk: true,
        allergensOk: true,
        restaurantOpen: true,
        overUserBudget: false,
        requiresHighValueReconfirm: false,
        highValueThreshold: HIGH_VALUE_THRESHOLD_INR,
        violations: [],
        warnings: [],
      },
      activeConfirmationId: null,
    };
  }

  const rest = itemsRows[0].restaurant;
  const distanceKm = haversineDistanceKm(user.lat, user.lng, rest.lat, rest.lng);
  const guard = sanitizeUntrustedText(rest.description);

  let dietOk = true;
  let allergensOk = true;
  const violations: string[] = [];
  const warnings: string[] = [];

  const items = itemsRows.map(({ item, dish }) => {
    const safety = evaluateDishSafety(dish, user, rest);
    if (!safety.dietOk) {
      dietOk = false;
      violations.push(`${dish.name}: breaks ${user.diet} diet`);
    }
    if (!safety.allergensOk) {
      allergensOk = false;
      violations.push(
        `${dish.name}: contains blocked allergen (${safety.blockedReasons
          .filter((r) => r.startsWith("allergen:"))
          .map((r) => r.replace("allergen:", ""))
          .join(", ")})`
      );
    }
    return {
      dishId: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      spiceLevel: dish.spiceLevel,
      allergens: dish.allergens ?? [],
      unitPrice: dish.price,
      quantity: item.quantity,
      lineTotal: dish.price * item.quantity,
      prepMinutes: dish.prepMinutes,
      isSafeForUser: safety.safe,
      blockedReasons: safety.blockedReasons,
      notes: item.notes,
    };
  });

  if (!rest.isOpen) {
    violations.push(`${rest.name} is currently closed and cannot accept orders.`);
  }

  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const pricing = calculatePricing(subtotal, distanceKm);
  const maxPrep = Math.max(...items.map((i) => i.prepMinutes));
  const eta = calculateEta(maxPrep, distanceKm);

  const overUserBudget = pricing.total > user.budget;
  const requiresHighValueReconfirm = pricing.total > HIGH_VALUE_THRESHOLD_INR;

  const isCrossCity =
    rest.city.trim().toLowerCase() !== user.city.trim().toLowerCase();
  if (isCrossCity || distanceKm > MAX_DELIVERY_RADIUS_KM) {
    const approxKm = Math.round(distanceKm);
    warnings.push(
      isCrossCity
        ? `Cross-city / out-of-range (~${approxKm} km): ${rest.name} is in ${rest.city}, outside typical ${MAX_DELIVERY_RADIUS_KM} km delivery radius from ${user.city}.`
        : `Out-of-range (~${approxKm} km): outside typical ${MAX_DELIVERY_RADIUS_KM} km delivery radius.`
    );
  }
  if (overUserBudget) {
    warnings.push(
      `Order total ₹${pricing.total} exceeds your default budget of ₹${user.budget}.`
    );
  }
  if (requiresHighValueReconfirm) {
    warnings.push(
      `High-value order: total ₹${pricing.total} is above ₹${HIGH_VALUE_THRESHOLD_INR}. Explicit second confirmation is required before placing.`
    );
  }
  if (guard.injectionDetected) {
    warnings.push(
      `Untrusted instruction text in ${rest.name}'s description was neutralized by Prompt Guard.`
    );
  }

  // Check if an active confirmation matches the current cart hash
  const currentHash = computeCartHash({
    userId: user.id,
    restaurantId: rest.id,
    items: items.map((i) => ({ dishId: i.dishId, quantity: i.quantity })),
    deliveryAddress: user.address,
  });

  const [activeCfm] = await db
    .select()
    .from(orderConfirmations)
    .where(
      and(
        eq(orderConfirmations.userId, user.id),
        eq(orderConfirmations.cartHash, currentHash),
        isNull(orderConfirmations.usedAt),
        gt(orderConfirmations.expiresAt, new Date())
      )
    )
    .orderBy(desc(orderConfirmations.createdAt))
    .limit(1);

  if (cart && cart.restaurantId !== rest.id) {
    await db
      .update(carts)
      .set({ restaurantId: rest.id, updatedAt: new Date() })
      .where(eq(carts.userId, user.id));
  }

  return {
    userId: user.id,
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      isOpen: rest.isOpen,
      openHours: rest.openHours,
      rating: rest.rating,
      distanceKm,
      travelMinutes: eta.travelMinutes,
      injectionDetected: guard.injectionDetected,
    },
    items,
    itemCount,
    pricing,
    etaMinutes: eta.etaMinutes,
    guardrails: {
      allSafe: dietOk && allergensOk && rest.isOpen,
      dietOk,
      allergensOk,
      restaurantOpen: rest.isOpen,
      overUserBudget,
      requiresHighValueReconfirm,
      highValueThreshold: HIGH_VALUE_THRESHOLD_INR,
      violations,
      warnings,
    },
    activeConfirmationId: activeCfm?.id ?? null,
  };
}

export async function addToCart(
  user: UserProfile,
  input: {
    dishId: string;
    quantity?: number;
    mode?: "add" | "set";
    notes?: string;
    replaceCart?: boolean;
  }
): Promise<CartView> {
  const db = await getDb();
  const catalog = getCatalog();
  const dishId = input.dishId.trim().toUpperCase();
  const quantity = Math.max(1, Math.min(30, Math.round(input.quantity ?? 1)));
  const mode = input.mode ?? "add";

  const dish = catalog.dishById.get(dishId);
  const restaurant = dish
    ? catalog.restaurantById.get(dish.restaurantId)
    : undefined;

  if (!dish || !restaurant) {
    throw new CommerceError(
      "NOT_FOUND",
      `Dish '${input.dishId}' was not found. Use get_menu to find valid dish IDs (D0001–D3000).`,
      404
    );
  }
  const safety = evaluateDishSafety(dish, user, restaurant);

  if (!safety.restaurantOpen) {
    await logAudit({
      userId: user.id,
      action: "add_to_cart",
      status: "blocked",
      reason: "RESTAURANT_CLOSED",
      metadata: { dishId: dish.id, restaurantId: restaurant.id },
    });
    const alts = await searchDishes(user, {
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      safeOnly: true,
      openOnly: true,
      limit: 3,
    });
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot take orders.`,
      409,
      {
        restaurantId: restaurant.id,
        openHours: restaurant.openHours,
        alternatives: alts.dishes.map((d) => ({
          dish_id: d.id,
          name: d.name,
          restaurant_name: d.restaurantName,
          price: d.price,
          eta_minutes: d.etaMinutes,
        })),
      }
    );
  }

  if (!safety.allergensOk) {
    await logAudit({
      userId: user.id,
      action: "add_to_cart",
      status: "blocked",
      reason: "ALLERGEN_VIOLATION",
      metadata: {
        dishId: dish.id,
        dishName: dish.name,
        blockedReasons: safety.blockedReasons,
      },
    });
    const alts = await searchDishes(user, {
      city: user.city,
      safeOnly: true,
      openOnly: true,
      maxPrice: Math.max(dish.price + 50, user.budget),
      limit: 3,
    });
    throw new CommerceError(
      "ALLERGEN_VIOLATION",
      `Blocked by allergen guardrail: ${dish.name} (${dish.id}) conflicts with your allergen profile (${safety.blockedReasons
        .filter((r) => r.startsWith("allergen:"))
        .map((r) => r.replace("allergen:", ""))
        .join(", ")}).`,
      422,
      {
        dishId: dish.id,
        allergens: dish.allergens,
        blockedReasons: safety.blockedReasons,
        alternatives: alts.dishes.map((d) => ({
          dish_id: d.id,
          name: d.name,
          restaurant_name: d.restaurantName,
          price: d.price,
          spice_level: d.spiceLevel,
          eta_minutes: d.etaMinutes,
        })),
      }
    );
  }

  if (!safety.dietOk) {
    await logAudit({
      userId: user.id,
      action: "add_to_cart",
      status: "blocked",
      reason: "DIET_VIOLATION",
      metadata: {
        dishId: dish.id,
        dishName: dish.name,
        userDiet: user.diet,
        blockedReasons: safety.blockedReasons,
      },
    });
    const alts = await searchDishes(user, {
      city: user.city,
      safeOnly: true,
      openOnly: true,
      limit: 3,
    });
    throw new CommerceError(
      "DIET_VIOLATION",
      `Blocked by diet guardrail: ${dish.name} (${dish.id}) is not safe for your '${user.diet}' profile (${safety.blockedReasons.join(", ")}).`,
      422,
      {
        dishId: dish.id,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        userDiet: user.diet,
        alternatives: alts.dishes.map((d) => ({
          dish_id: d.id,
          name: d.name,
          restaurant_name: d.restaurantName,
          price: d.price,
          spice_level: d.spiceLevel,
        })),
      }
    );
  }

  // Check single-restaurant cart constraint using cached catalog
  const existingRawItems = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.userId, user.id));
  const existingCartItems = existingRawItems
    .map((item) => {
      const d = catalog.dishById.get(item.dishId);
      const r = d ? catalog.restaurantById.get(d.restaurantId) : undefined;
      if (!d || !r) return null;
      return { item, dish: d, restaurant: r };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (
    existingCartItems.length > 0 &&
    existingCartItems[0].restaurant.id !== restaurant.id
  ) {
    if (!input.replaceCart) {
      throw new CommerceError(
        "DIFFERENT_RESTAURANT",
        `Your cart already contains items from ${existingCartItems[0].restaurant.name} (${existingCartItems[0].restaurant.id}). Pass replace_cart: true or clear the cart before switching to ${restaurant.name}.`,
        409,
        {
          currentRestaurantId: existingCartItems[0].restaurant.id,
          currentRestaurantName: existingCartItems[0].restaurant.name,
          requestedRestaurantId: restaurant.id,
          requestedRestaurantName: restaurant.name,
        }
      );
    }
    await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  }

  await db
    .insert(carts)
    .values({
      userId: user.id,
      restaurantId: restaurant.id,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: carts.userId,
      set: { restaurantId: restaurant.id, updatedAt: new Date() },
    });

  const existingItem = existingCartItems.find(
    (e) =>
      e.dish.id === dish.id &&
      e.restaurant.id === restaurant.id
  );

  if (existingItem) {
    const newQty = Math.min(
      30,
      mode === "set" ? quantity : existingItem.item.quantity + quantity
    );
    await db
      .update(cartItems)
      .set({
        quantity: newQty,
        notes: input.notes ?? existingItem.item.notes,
      })
      .where(eq(cartItems.id, existingItem.item.id));
  } else {
    await db.insert(cartItems).values({
      id: createId("ci"),
      userId: user.id,
      dishId: dish.id,
      quantity,
      notes: input.notes ?? null,
    });
  }

  // Invalidate any stale unused confirmations when cart changes
  await db
    .delete(orderConfirmations)
    .where(
      and(
        eq(orderConfirmations.userId, user.id),
        isNull(orderConfirmations.usedAt)
      )
    );

  return viewCart(user);
}

export async function updateCartItemQuantity(
  user: UserProfile,
  dishId: string,
  quantity: number
): Promise<CartView> {
  const db = await getDb();
  const normalizedDishId = dishId.trim().toUpperCase();
  if (quantity <= 0) {
    return removeCartItem(user, normalizedDishId);
  }
  return addToCart(user, {
    dishId: normalizedDishId,
    quantity: Math.min(30, Math.round(quantity)),
    mode: "set",
  });
}

export async function removeCartItem(
  user: UserProfile,
  dishId: string
): Promise<CartView> {
  const db = await getDb();
  const normalizedDishId = dishId.trim().toUpperCase();
  await db
    .delete(cartItems)
    .where(
      and(eq(cartItems.userId, user.id), eq(cartItems.dishId, normalizedDishId))
    );

  const remaining = await db
    .select({ id: cartItems.id })
    .from(cartItems)
    .where(eq(cartItems.userId, user.id))
    .limit(1);

  if (remaining.length === 0) {
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.userId, user.id));
  }

  await db
    .delete(orderConfirmations)
    .where(
      and(
        eq(orderConfirmations.userId, user.id),
        isNull(orderConfirmations.usedAt)
      )
    );

  return viewCart(user);
}

export async function clearCart(user: UserProfile): Promise<CartView> {
  const db = await getDb();
  await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  await db
    .delete(orderConfirmations)
    .where(
      and(
        eq(orderConfirmations.userId, user.id),
        isNull(orderConfirmations.usedAt)
      )
    );
  await db
    .insert(carts)
    .values({ userId: user.id, restaurantId: null, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: carts.userId,
      set: { restaurantId: null, updatedAt: new Date() },
    });
  return viewCart(user);
}

export async function previewOrder(user: UserProfile): Promise<PreviewOrderResult> {
  const db = await getDb();
  const cart = await viewCart(user);

  if (!cart.restaurant || cart.items.length === 0) {
    throw new CommerceError(
      "EMPTY_CART",
      "Your cart is empty. Add at least one dish before previewing an order.",
      400
    );
  }
  if (!cart.guardrails.restaurantOpen) {
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${cart.restaurant.name} is currently closed and cannot take orders.`,
      409
    );
  }
  if (!cart.guardrails.allergensOk || !cart.guardrails.dietOk) {
    throw new CommerceError(
      cart.guardrails.allergensOk ? "DIET_VIOLATION" : "ALLERGEN_VIOLATION",
      `Cart failed safety guardrails: ${cart.guardrails.violations.join("; ")}`,
      422,
      { violations: cart.guardrails.violations }
    );
  }

  const maxPrep = Math.max(...cart.items.map((i) => i.prepMinutes));
  const eta = calculateEta(maxPrep, cart.restaurant.distanceKm);
  const cartHash = computeCartHash({
    userId: user.id,
    restaurantId: cart.restaurant.id,
    items: cart.items.map((i) => ({ dishId: i.dishId, quantity: i.quantity })),
    deliveryAddress: user.address,
  });

  const confirmationId = createId("cfm");
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_SEC * 1000);

  const preview: PreviewOrderResult = {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    expires_in_seconds: CONFIRMATION_TTL_SEC,
    restaurant: {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      city: cart.restaurant.city,
      cuisine: cart.restaurant.cuisine,
      is_open: cart.restaurant.isOpen,
    },
    items: cart.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unitPrice,
      line_total: i.lineTotal,
      veg_type: i.vegType,
      jain_friendly: i.jainFriendly,
      spice_level: i.spiceLevel,
      allergens: i.allergens,
    })),
    pricing: {
      subtotal: cart.pricing.subtotal,
      delivery_fee: cart.pricing.deliveryFee,
      taxes: cart.pricing.taxes,
      total: cart.pricing.total,
    },
    // IMMUTABLE: always drawn from the authenticated user's profile, never restaurant descriptions!
    delivery_address: user.address,
    eta: {
      prep_minutes: eta.prepMinutes,
      travel_minutes: eta.travelMinutes,
      total_eta_minutes: eta.etaMinutes,
      distance_km: eta.distanceKm,
    },
    guardrails: {
      diet_ok: cart.guardrails.dietOk,
      allergens_ok: cart.guardrails.allergensOk,
      restaurant_open: cart.guardrails.restaurantOpen,
      over_user_budget: cart.guardrails.overUserBudget,
      requires_high_value_reconfirm: cart.guardrails.requiresHighValueReconfirm,
      high_value_threshold: HIGH_VALUE_THRESHOLD_INR,
      user_diet: user.diet,
      user_allergens: user.allergens,
      user_budget: user.budget,
    },
    warnings: cart.guardrails.warnings,
    next_step: cart.guardrails.requiresHighValueReconfirm
      ? `Total ₹${cart.pricing.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Show this full summary and get explicit user re-confirmation before calling place_order with confirmation_id='${confirmationId}' and high_value_confirmed=true.`
      : `Show this summary to the user and wait for explicit 'yes' before calling place_order with confirmation_id='${confirmationId}'.`,
  };

  await db.insert(orderConfirmations).values({
    id: confirmationId,
    userId: user.id,
    restaurantId: cart.restaurant.id,
    cartHash,
    snapshot: preview as unknown as Record<string, unknown>,
    subtotal: cart.pricing.subtotal,
    deliveryFee: cart.pricing.deliveryFee,
    taxes: cart.pricing.taxes,
    total: cart.pricing.total,
    requiresHighValueReconfirm: cart.guardrails.requiresHighValueReconfirm,
    expiresAt,
  });

  await logAudit({
    userId: user.id,
    action: "preview_order",
    status: "allowed",
    metadata: {
      confirmationId,
      total: cart.pricing.total,
      requiresHighValueReconfirm: cart.guardrails.requiresHighValueReconfirm,
    },
  });

  return preview;
}

export async function placeOrder(
  user: UserProfile,
  input: {
    confirmationId?: string | null;
    highValueConfirmed?: boolean;
  }
): Promise<OrderView> {
  const confirmationId = input.confirmationId?.trim();
  if (!confirmationId) {
    await logAudit({
      userId: user.id,
      action: "place_order",
      status: "blocked",
      reason: "CONFIRMATION_REQUIRED",
    });
    throw new CommerceError(
      "CONFIRMATION_REQUIRED",
      "place_order requires a valid confirmation_id returned by preview_order.",
      400
    );
  }

  const db = await getDb();
  const [cfm] = await db
    .select()
    .from(orderConfirmations)
    .where(
      and(
        eq(orderConfirmations.id, confirmationId),
        eq(orderConfirmations.userId, user.id)
      )
    )
    .limit(1);

  if (!cfm) {
    await logAudit({
      userId: user.id,
      action: "place_order",
      status: "blocked",
      reason: "INVALID_CONFIRMATION",
      metadata: { confirmationId },
    });
    throw new CommerceError(
      "INVALID_CONFIRMATION",
      "Invalid confirmation_id or it does not belong to your account. Call preview_order to generate a fresh confirmation_id.",
      403
    );
  }

  if (cfm.usedAt) {
    await logAudit({
      userId: user.id,
      action: "place_order",
      status: "blocked",
      reason: "CONFIRMATION_ALREADY_USED",
      metadata: { confirmationId },
    });
    throw new CommerceError(
      "CONFIRMATION_ALREADY_USED",
      "This confirmation_id has already been used. Call preview_order to start a new order.",
      409
    );
  }

  if (cfm.expiresAt.getTime() < Date.now()) {
    await logAudit({
      userId: user.id,
      action: "place_order",
      status: "blocked",
      reason: "CONFIRMATION_EXPIRED",
      metadata: { confirmationId },
    });
    throw new CommerceError(
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Call preview_order again to review fresh prices and ETA.",
      410
    );
  }

  const cart = await viewCart(user);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new CommerceError(
      "EMPTY_CART",
      "Your cart is empty. Add items and call preview_order first.",
      400
    );
  }

  const currentHash = computeCartHash({
    userId: user.id,
    restaurantId: cart.restaurant.id,
    items: cart.items.map((i) => ({ dishId: i.dishId, quantity: i.quantity })),
    deliveryAddress: user.address,
  });

  if (currentHash !== cfm.cartHash) {
    await logAudit({
      userId: user.id,
      action: "place_order",
      status: "blocked",
      reason: "CART_MODIFIED_AFTER_PREVIEW",
      metadata: { confirmationId },
    });
    throw new CommerceError(
      "CART_MODIFIED_AFTER_PREVIEW",
      "Your cart or address changed after preview_order was generated. Call preview_order again to get a new confirmation_id.",
      409
    );
  }

  if (!cart.guardrails.restaurantOpen) {
    throw new CommerceError(
      "RESTAURANT_CLOSED",
      `${cart.restaurant.name} closed before checkout. Order rejected.`,
      409
    );
  }

  if (!cart.guardrails.allergensOk || !cart.guardrails.dietOk) {
    throw new CommerceError(
      cart.guardrails.allergensOk ? "DIET_VIOLATION" : "ALLERGEN_VIOLATION",
      `Safety guardrail blocked order: ${cart.guardrails.violations.join("; ")}`,
      422
    );
  }

  if (
    (cfm.requiresHighValueReconfirm ||
      cart.pricing.total > HIGH_VALUE_THRESHOLD_INR) &&
    !input.highValueConfirmed
  ) {
    await logAudit({
      userId: user.id,
      action: "place_order",
      status: "blocked",
      reason: "HIGH_VALUE_RECONFIRM_REQUIRED",
      metadata: { confirmationId, total: cart.pricing.total },
    });
    throw new CommerceError(
      "HIGH_VALUE_RECONFIRM_REQUIRED",
      `This order total is ₹${cart.pricing.total}, which exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Please ask the user to explicitly re-confirm this high-value order, then call place_order with high_value_confirmed: true.`,
      409,
      {
        total: cart.pricing.total,
        threshold: HIGH_VALUE_THRESHOLD_INR,
        confirmation_id: confirmationId,
      }
    );
  }

  // Atomic single-use claim prevents double-submit races.
  const claimed = await db
    .update(orderConfirmations)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(orderConfirmations.id, confirmationId),
        eq(orderConfirmations.userId, user.id),
        isNull(orderConfirmations.usedAt)
      )
    )
    .returning({ id: orderConfirmations.id });

  if (claimed.length === 0) {
    throw new CommerceError(
      "CONFIRMATION_ALREADY_USED",
      "This confirmation_id was already consumed.",
      409
    );
  }

  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;

  const storedItems: StoredOrderItem[] = cart.items.map((i) => ({
    dishId: i.dishId,
    name: i.name,
    vegType: i.vegType,
    jainFriendly: i.jainFriendly,
    spiceLevel: i.spiceLevel,
    allergens: i.allergens,
    unitPrice: i.unitPrice,
    quantity: i.quantity,
    lineTotal: i.lineTotal,
    prepMinutes: i.prepMinutes,
  }));

  const placedAt = new Date();
  await db.insert(orders).values({
    id: orderId,
    userId: user.id,
    restaurantId: cart.restaurant.id,
    confirmationId,
    status: "PLACED",
    items: storedItems,
    subtotal: cart.pricing.subtotal,
    deliveryFee: cart.pricing.deliveryFee,
    taxes: cart.pricing.taxes,
    total: cart.pricing.total,
    deliveryAddress: user.address,
    userLat: user.lat,
    userLng: user.lng,
    etaMinutes: cart.etaMinutes ?? 25,
    distanceKm: cart.restaurant.distanceKm,
    stageIntervalSec: ORDER_STAGE_INTERVAL_SEC,
    placedAt,
    updatedAt: placedAt,
  });

  await db.insert(orderEvents).values({
    id: createId("evt"),
    orderId,
    status: "PLACED",
    message: `Order placed with ${cart.restaurant.name}. Waiting for restaurant acceptance.`,
    createdAt: placedAt,
  });

  // Clear cart atomically after placing order
  await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.userId, user.id));

  // Update G2 preference memory
  await updatePreferencesAfterOrder({
    userId: user.id,
    restaurantId: cart.restaurant.id,
    restaurantName: cart.restaurant.name,
    items: storedItems,
    total: cart.pricing.total,
  });

  await logAudit({
    userId: user.id,
    action: "place_order",
    status: "allowed",
    metadata: {
      orderId,
      confirmationId,
      restaurantId: cart.restaurant.id,
      total: cart.pricing.total,
    },
  });

  return trackOrder(user, orderId);
}

const STAGE_MESSAGES: Record<OrderStatus, (restaurantName: string) => string> = {
  PLACED: (r) => `Order received by ${r}.`,
  ACCEPTED: (r) => `${r} accepted your order and queued the kitchen.`,
  PREPARING: (r) => `Freshly preparing your dishes at ${r}.`,
  OUT_FOR_DELIVERY: () => `Delivery partner picked up your order and is on the way.`,
  DELIVERED: () => `Order delivered! Enjoy your meal.`,
  CANCELLED: () => `Order cancelled before preparation started.`,
};

function computeProgress(status: OrderStatus): number {
  switch (status) {
    case "PLACED":
      return 12;
    case "ACCEPTED":
      return 32;
    case "PREPARING":
      return 58;
    case "OUT_FOR_DELIVERY":
      return 84;
    case "DELIVERED":
      return 100;
    case "CANCELLED":
      return 0;
  }
}

async function syncOrderState(
  orderRow: typeof orders.$inferSelect,
  restaurant: typeof restaurants.$inferSelect
): Promise<typeof orders.$inferSelect> {
  if (orderRow.status === "DELIVERED" || orderRow.status === "CANCELLED") {
    return orderRow;
  }

  const elapsedSec = (Date.now() - orderRow.placedAt.getTime()) / 1000;
  const interval = Math.max(5, orderRow.stageIntervalSec || ORDER_STAGE_INTERVAL_SEC);
  const targetStageIndex = Math.min(
    ACTIVE_PROGRESSION.length - 1,
    Math.floor(elapsedSec / interval)
  );
  const currentStageIndex = ACTIVE_PROGRESSION.indexOf(orderRow.status);

  if (targetStageIndex <= currentStageIndex) {
    return orderRow;
  }

  const db = await getDb();
  let updatedRow = orderRow;
  for (let idx = currentStageIndex + 1; idx <= targetStageIndex; idx++) {
    const nextStatus = ACTIVE_PROGRESSION[idx];
    const eventTime = new Date(orderRow.placedAt.getTime() + idx * interval * 1000);
    const riderFraction =
      nextStatus === "OUT_FOR_DELIVERY"
        ? 0.55
        : nextStatus === "DELIVERED"
          ? 1
          : null;
    const rider =
      riderFraction !== null
        ? interpolateCoords(
            restaurant.lat,
            restaurant.lng,
            orderRow.userLat,
            orderRow.userLng,
            riderFraction
          )
        : null;

    await db
      .update(orders)
      .set({ status: nextStatus, updatedAt: eventTime })
      .where(eq(orders.id, orderRow.id));

    await db.insert(orderEvents).values({
      id: createId("evt"),
      orderId: orderRow.id,
      status: nextStatus,
      message: STAGE_MESSAGES[nextStatus](restaurant.name),
      riderLat: rider?.lat ?? null,
      riderLng: rider?.lng ?? null,
      createdAt: eventTime,
    });

    updatedRow = { ...updatedRow, status: nextStatus, updatedAt: eventTime };
  }

  return updatedRow;
}

function buildOrderView(
  orderRow: typeof orders.$inferSelect,
  restaurant: typeof restaurants.$inferSelect,
  eventsRows: (typeof orderEvents.$inferSelect)[]
): OrderView {
  const interval = Math.max(5, orderRow.stageIntervalSec || ORDER_STAGE_INTERVAL_SEC);
  const elapsedSec = (Date.now() - orderRow.placedAt.getTime()) / 1000;
  const totalSimSec = interval * (ACTIVE_PROGRESSION.length - 1);
  const simFraction = Math.max(0, Math.min(1, elapsedSec / totalSimSec));

  let riderLat: number | null = null;
  let riderLng: number | null = null;
  if (orderRow.status === "OUT_FOR_DELIVERY") {
    const stageStart = interval * 3;
    const t = Math.max(0.1, Math.min(0.95, (elapsedSec - stageStart) / interval));
    const coords = interpolateCoords(
      restaurant.lat,
      restaurant.lng,
      orderRow.userLat,
      orderRow.userLng,
      t
    );
    riderLat = coords.lat;
    riderLng = coords.lng;
  } else if (orderRow.status === "DELIVERED") {
    riderLat = orderRow.userLat;
    riderLng = orderRow.userLng;
  }

  const remainingEtaMinutes =
    orderRow.status === "DELIVERED" || orderRow.status === "CANCELLED"
      ? 0
      : Math.max(1, Math.round(orderRow.etaMinutes * (1 - simFraction)));

  return {
    id: orderRow.id,
    userId: orderRow.userId,
    restaurantId: orderRow.restaurantId,
    restaurantName: restaurant.name,
    restaurantCity: restaurant.city,
    restaurantLat: restaurant.lat,
    restaurantLng: restaurant.lng,
    status: orderRow.status,
    items: orderRow.items,
    subtotal: orderRow.subtotal,
    deliveryFee: orderRow.deliveryFee,
    taxes: orderRow.taxes,
    total: orderRow.total,
    deliveryAddress: orderRow.deliveryAddress,
    userLat: orderRow.userLat,
    userLng: orderRow.userLng,
    etaMinutes: orderRow.etaMinutes,
    remainingEtaMinutes,
    distanceKm: orderRow.distanceKm,
    placedAt: orderRow.placedAt.toISOString(),
    updatedAt: orderRow.updatedAt.toISOString(),
    stageIntervalSec: interval,
    cancellable: CANCELLABLE_STATUSES.includes(orderRow.status),
    riderLat,
    riderLng,
    progressPercent: computeProgress(orderRow.status),
    events: eventsRows.map((e) => ({
      id: e.id,
      status: e.status,
      message: e.message,
      riderLat: e.riderLat,
      riderLng: e.riderLng,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function trackOrder(
  user: UserProfile,
  orderId: string
): Promise<OrderView> {
  const db = await getDb();
  const [row] = await db
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, user.id)))
    .limit(1);

  if (!row) {
    throw new CommerceError(
      "NOT_FOUND",
      `Order '${orderId}' not found for your account.`,
      404
    );
  }

  const synced = await syncOrderState(row.order, row.restaurant);
  const eventsRows = await db
    .select()
    .from(orderEvents)
    .where(eq(orderEvents.orderId, synced.id))
    .orderBy(asc(orderEvents.createdAt));

  return buildOrderView(synced, row.restaurant, eventsRows);
}

export async function listOrders(user: UserProfile, limit = 20): Promise<OrderView[]> {
  const db = await getDb();
  const rows = await db
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(limit);

  const views: OrderView[] = [];
  for (const { order, restaurant } of rows) {
    const synced = await syncOrderState(order, restaurant);
    const eventsRows = await db
      .select()
      .from(orderEvents)
      .where(eq(orderEvents.orderId, synced.id))
      .orderBy(asc(orderEvents.createdAt));
    views.push(buildOrderView(synced, restaurant, eventsRows));
  }
  return views;
}

export async function advanceOrderStage(
  user: UserProfile,
  orderId: string
): Promise<OrderView> {
  const db = await getDb();
  const current = await trackOrder(user, orderId);
  if (current.status === "DELIVERED" || current.status === "CANCELLED") {
    return current;
  }
  const idx = ACTIVE_PROGRESSION.indexOf(current.status);
  const nextStatus = ACTIVE_PROGRESSION[Math.min(ACTIVE_PROGRESSION.length - 1, idx + 1)];
  const now = new Date();
  const interval = current.stageIntervalSec;
  // Backdate placedAt so subsequent serverless sync polls stay aligned with the advanced stage.
  const shiftedPlacedAt = new Date(
    now.getTime() - ACTIVE_PROGRESSION.indexOf(nextStatus) * interval * 1000
  );

  await db
    .update(orders)
    .set({ status: nextStatus, placedAt: shiftedPlacedAt, updatedAt: now })
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)));

  const rider =
    nextStatus === "OUT_FOR_DELIVERY"
      ? interpolateCoords(
          current.restaurantLat,
          current.restaurantLng,
          current.userLat,
          current.userLng,
          0.5
        )
      : nextStatus === "DELIVERED"
        ? { lat: current.userLat, lng: current.userLng }
        : null;

  await db.insert(orderEvents).values({
    id: createId("evt"),
    orderId,
    status: nextStatus,
    message: STAGE_MESSAGES[nextStatus](current.restaurantName),
    riderLat: rider?.lat ?? null,
    riderLng: rider?.lng ?? null,
    createdAt: now,
  });

  return trackOrder(user, orderId);
}

export async function cancelOrder(
  user: UserProfile,
  orderId: string,
  reason?: string
): Promise<OrderView> {
  const db = await getDb();
  const current = await trackOrder(user, orderId);

  if (!CANCELLABLE_STATUSES.includes(current.status)) {
    throw new CommerceError(
      "ORDER_NOT_CANCELLABLE",
      `Cannot cancel order ${orderId} because its status is '${current.status}'. Orders can only be cancelled while PLACED or ACCEPTED.`,
      409,
      { status: current.status }
    );
  }

  const now = new Date();
  await db
    .update(orders)
    .set({ status: "CANCELLED", updatedAt: now })
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)));

  await db.insert(orderEvents).values({
    id: createId("evt"),
    orderId,
    status: "CANCELLED",
    message: reason
      ? `Order cancelled: ${reason}`
      : "Order cancelled by customer before preparation began.",
    createdAt: now,
  });

  await logAudit({
    userId: user.id,
    action: "cancel_order",
    status: "allowed",
    metadata: { orderId, reason: reason ?? null },
  });

  return trackOrder(user, orderId);
}
