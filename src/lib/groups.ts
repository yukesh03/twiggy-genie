import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  dishes,
  groupOrderItems,
  groupOrderMembers,
  groupOrders,
  restaurants,
} from "@/db/schema";
import {
  type Allergen,
  type Diet,
  type UserProfile,
} from "./types";
import {
  evaluateDishSafety,
  getGroupIntersectionProfile,
  normalizeAllergens,
  normalizeDiet,
} from "./guardrails";
import { calculatePricing, haversineDistanceKm } from "./geo";
import { createId } from "./crypto";
import { generateGroupCode } from "./utils";
import { addToCart, clearCart, CommerceError } from "./commerce";

export interface GroupOrderView {
  code: string;
  title: string;
  city: string;
  status: "OPEN" | "LOCKED" | "CHECKED_OUT";
  hostUserId: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
  } | null;
  members: Array<{
    id: string;
    name: string;
    diet: Diet;
    allergens: Allergen[];
    isHost: boolean;
  }>;
  items: Array<{
    id: string;
    memberId: string;
    memberName: string;
    dishId: string;
    dishName: string;
    vegType: string;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: Allergen[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    notes: string | null;
    conflictsWithMembers: string[];
  }>;
  sharedSafetyProfile: {
    strictestDiet: Diet;
    combinedAllergens: Allergen[];
  };
  pricing: {
    subtotal: number;
    deliveryFee: number;
    taxes: number;
    total: number;
  };
  createdAt: string;
}

export async function createGroupOrder(
  host: UserProfile,
  input: { title?: string; restaurantId?: string }
): Promise<GroupOrderView> {
  const db = await getDb();
  const code = generateGroupCode();

  let restaurantId: string | null = null;
  if (input.restaurantId) {
    const [rest] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, input.restaurantId.trim().toUpperCase()))
      .limit(1);
    if (!rest) {
      throw new CommerceError("NOT_FOUND", `Restaurant ${input.restaurantId} not found`, 404);
    }
    if (!rest.isOpen) {
      throw new CommerceError("RESTAURANT_CLOSED", `${rest.name} is closed`, 409);
    }
    restaurantId = rest.id;
  }

  await db.insert(groupOrders).values({
    code,
    hostUserId: host.id,
    restaurantId,
    title: input.title?.trim() || `${host.name}'s Twiggy Group Order`,
    city: host.city,
    status: "OPEN",
  });

  await db.insert(groupOrderMembers).values({
    id: createId("gm"),
    groupCode: code,
    name: host.name,
    diet: host.diet,
    allergens: host.allergens,
    isHost: true,
  });

  return getGroupOrder(code);
}

export async function listUserGroupOrders(hostUserId: string) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.hostUserId, hostUserId))
    .orderBy(desc(groupOrders.createdAt))
    .limit(15);

  const views: GroupOrderView[] = [];
  for (const row of rows) {
    views.push(await getGroupOrder(row.code));
  }
  return views;
}

export async function getGroupOrder(code: string): Promise<GroupOrderView> {
  const db = await getDb();
  const normalizedCode = code.trim().toUpperCase();
  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, normalizedCode))
    .limit(1);

  if (!group) {
    throw new CommerceError("NOT_FOUND", `Group order '${code}' not found.`, 404);
  }

  let restaurantInfo: GroupOrderView["restaurant"] = null;
  let distKm = 4;
  if (group.restaurantId) {
    const [rest] = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, group.restaurantId))
      .limit(1);
    if (rest) {
      restaurantInfo = {
        id: rest.id,
        name: rest.name,
        city: rest.city,
        cuisine: rest.cuisine,
        isOpen: rest.isOpen,
      };
      distKm = haversineDistanceKm(rest.lat, rest.lng, rest.lat + 0.02, rest.lng + 0.02);
    }
  }

  const members = await db
    .select()
    .from(groupOrderMembers)
    .where(eq(groupOrderMembers.groupCode, normalizedCode))
    .orderBy(asc(groupOrderMembers.createdAt));

  const memberMap = new Map(members.map((m) => [m.id, m]));

  const rawItems = await db
    .select({ item: groupOrderItems, dish: dishes })
    .from(groupOrderItems)
    .innerJoin(dishes, eq(groupOrderItems.dishId, dishes.id))
    .where(eq(groupOrderItems.groupCode, normalizedCode))
    .orderBy(asc(groupOrderItems.createdAt));

  const items = rawItems.map(({ item, dish }) => {
    const member = memberMap.get(item.memberId);
    const conflictsWithMembers: string[] = [];
    for (const m of members) {
      const safety = evaluateDishSafety(dish, { diet: m.diet, allergens: m.allergens });
      if (!safety.allergensOk) {
        conflictsWithMembers.push(
          `${m.name} (${safety.blockedReasons
            .filter((r) => r.startsWith("allergen:"))
            .map((r) => r.replace("allergen:", ""))
            .join(", ")})`
        );
      }
    }
    return {
      id: item.id,
      memberId: item.memberId,
      memberName: member?.name ?? "Guest",
      dishId: dish.id,
      dishName: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      spiceLevel: dish.spiceLevel,
      allergens: dish.allergens ?? [],
      unitPrice: dish.price,
      quantity: item.quantity,
      lineTotal: dish.price * item.quantity,
      notes: item.notes,
      conflictsWithMembers,
    };
  });

  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const pricing = calculatePricing(subtotal, distKm);

  return {
    code: group.code,
    title: group.title,
    city: group.city,
    status: group.status,
    hostUserId: group.hostUserId,
    restaurant: restaurantInfo,
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      diet: m.diet,
      allergens: m.allergens ?? [],
      isHost: m.isHost,
    })),
    items,
    sharedSafetyProfile: getGroupIntersectionProfile(
      members.map((m) => ({ diet: m.diet, allergens: m.allergens ?? [] }))
    ),
    pricing: {
      subtotal: pricing.subtotal,
      deliveryFee: pricing.deliveryFee,
      taxes: pricing.taxes,
      total: pricing.total,
    },
    createdAt: group.createdAt.toISOString(),
  };
}

export async function addGroupMember(
  code: string,
  input: { name: string; diet?: string; allergens?: string[] }
) {
  const db = await getDb();
  const normalizedCode = code.trim().toUpperCase();
  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, normalizedCode))
    .limit(1);

  if (!group) throw new CommerceError("NOT_FOUND", "Group order not found.", 404);
  if (group.status !== "OPEN") {
    throw new CommerceError("GROUP_LOCKED", "This group order is locked.", 409);
  }

  const memberId = createId("gm");
  await db.insert(groupOrderMembers).values({
    id: memberId,
    groupCode: normalizedCode,
    name: input.name.trim().slice(0, 40) || "Friend",
    diet: normalizeDiet(input.diet) ?? "nonveg",
    allergens: normalizeAllergens(input.allergens),
    isHost: false,
  });

  return { memberId, group: await getGroupOrder(normalizedCode) };
}

export async function addItemToGroup(
  code: string,
  input: {
    memberId: string;
    dishId: string;
    quantity?: number;
    notes?: string;
  }
) {
  const db = await getDb();
  const normalizedCode = code.trim().toUpperCase();
  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, normalizedCode))
    .limit(1);

  if (!group) throw new CommerceError("NOT_FOUND", "Group order not found.", 404);
  if (group.status !== "OPEN") {
    throw new CommerceError("GROUP_LOCKED", "This group order is locked.", 409);
  }

  const [member] = await db
    .select()
    .from(groupOrderMembers)
    .where(
      and(
        eq(groupOrderMembers.id, input.memberId),
        eq(groupOrderMembers.groupCode, normalizedCode)
      )
    )
    .limit(1);
  if (!member) {
    throw new CommerceError("NOT_FOUND", "Member not found in this group.", 404);
  }

  const [row] = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, input.dishId.trim().toUpperCase()))
    .limit(1);
  if (!row) throw new CommerceError("NOT_FOUND", "Dish not found.", 404);

  const safety = evaluateDishSafety(
    row.dish,
    { diet: member.diet, allergens: member.allergens ?? [] },
    row.restaurant
  );
  if (!safety.restaurantOpen) {
    throw new CommerceError("RESTAURANT_CLOSED", `${row.restaurant.name} is closed.`, 409);
  }
  if (!safety.allergensOk) {
    throw new CommerceError(
      "ALLERGEN_VIOLATION",
      `Blocked for ${member.name}: ${row.dish.name} contains a listed allergen (${safety.blockedReasons.join(", ")}).`,
      422
    );
  }
  if (!safety.dietOk) {
    throw new CommerceError(
      "DIET_VIOLATION",
      `Blocked for ${member.name}: ${row.dish.name} breaks ${member.diet} diet.`,
      422
    );
  }

  if (group.restaurantId && group.restaurantId !== row.restaurant.id) {
    throw new CommerceError(
      "DIFFERENT_RESTAURANT",
      `This group order is ordering from ${group.restaurantId}. Pick a dish from the same restaurant.`,
      409
    );
  }

  if (!group.restaurantId) {
    await db
      .update(groupOrders)
      .set({ restaurantId: row.restaurant.id, updatedAt: new Date() })
      .where(eq(groupOrders.code, normalizedCode));
  }

  await db.insert(groupOrderItems).values({
    id: createId("gi"),
    groupCode: normalizedCode,
    memberId: member.id,
    dishId: row.dish.id,
    quantity: Math.max(1, Math.min(20, Math.round(input.quantity ?? 1))),
    notes: input.notes ?? null,
  });

  return getGroupOrder(normalizedCode);
}

export async function removeGroupItem(code: string, itemId: string) {
  const db = await getDb();
  const normalizedCode = code.trim().toUpperCase();
  await db
    .delete(groupOrderItems)
    .where(
      and(
        eq(groupOrderItems.id, itemId),
        eq(groupOrderItems.groupCode, normalizedCode)
      )
    );
  return getGroupOrder(normalizedCode);
}

export async function lockAndLoadGroupIntoHostCart(
  host: UserProfile,
  code: string
) {
  const db = await getDb();
  const group = await getGroupOrder(code);
  if (group.hostUserId !== host.id) {
    throw new CommerceError("FORBIDDEN", "Only the group host can move items to checkout.", 403);
  }
  if (group.items.length === 0) {
    throw new CommerceError("EMPTY_CART", "Add at least one group item before checkout.", 400);
  }

  // Merge quantities by dishId before loading into host cart
  const qtyByDish = new Map<string, number>();
  for (const item of group.items) {
    qtyByDish.set(item.dishId, (qtyByDish.get(item.dishId) ?? 0) + item.quantity);
  }

  await clearCart(host);
  const warnings: string[] = [];
  for (const [dishId, qty] of qtyByDish.entries()) {
    try {
      await addToCart(host, { dishId, quantity: qty, mode: "set", replaceCart: true });
    } catch (err) {
      if (err instanceof CommerceError) {
        warnings.push(`Skipped ${dishId}: ${err.message}`);
      } else {
        throw err;
      }
    }
  }

  await db
    .update(groupOrders)
    .set({ status: "LOCKED", updatedAt: new Date() })
    .where(eq(groupOrders.code, group.code));

  return { group: await getGroupOrder(group.code), warnings };
}
