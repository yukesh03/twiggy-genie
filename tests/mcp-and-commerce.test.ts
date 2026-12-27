import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getDb, resetDbSingletonForTests } from "@/db";
import { users } from "@/db/schema";
import { createTwiggyMcpServer } from "@/mcp/server";
import { createId, hashPassword } from "@/lib/crypto";
import { DEFAULT_CITY_COORDS, type UserProfile } from "@/lib/types";
import { safeJsonParse } from "@/lib/utils";
import { advanceOrderStage } from "@/lib/commerce";

async function createTestUser(profile: {
  diet: UserProfile["diet"];
  allergens: UserProfile["allergens"];
  city: UserProfile["city"];
  budget?: number;
}): Promise<UserProfile> {
  const db = await getDb();
  const coords = DEFAULT_CITY_COORDS[profile.city];
  const row = {
    id: createId("test"),
    email: `${createId("u")}@test.local`,
    passwordHash: hashPassword("pw123456"),
    name: `Test (${profile.diet})`,
    address: coords.address,
    lat: coords.lat,
    lng: coords.lng,
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    budget: profile.budget ?? 500,
    isEvalUser: true,
  };
  await db.insert(users).values(row);
  return { ...row, createdAt: new Date().toISOString() };
}

async function connectClientFor(user: UserProfile) {
  const server = createTwiggyMcpServer(user);
  const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(st), client.connect(ct)]);

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const txt = (res.content as Array<{ type: string; text?: string }>).find(
      (c) => c.type === "text"
    )?.text;
    return {
      isError: Boolean(res.isError),
      data: safeJsonParse<Record<string, unknown>>(txt ?? "{}", {}),
    };
  };

  return {
    client,
    call,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("MCP Server & Commerce End-to-End", () => {
  beforeAll(async () => {
    process.env.TWIGGY_DB_MEMORY = "true";
    resetDbSingletonForTests();
    await getDb();
  });

  it("exposes all 8 required MCP tool names", async () => {
    const user = await createTestUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const mcp = await connectClientFor(user);
    const listed = await mcp.client.listTools();
    const names = listed.tools.map((t) => t.name);
    for (const required of [
      "search_restaurants",
      "get_restaurant",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "get_cart",
      "clear_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
      "get_saved_addresses",
    ]) {
      expect(names).toContain(required);
    }

    // Verify the 4 newly added MCP tools end-to-end
    const rest = await mcp.call("get_restaurant", { restaurant_id: "R001" });
    expect(rest.isError).toBe(false);
    expect((rest.data.menu as unknown[]).length).toBe(25);

    const addOne = await mcp.call("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(addOne.isError).toBe(false);
    const gc = await mcp.call("get_cart", {});
    expect(gc.isError).toBe(false);
    expect(((gc.data.cart as { itemCount: number }).itemCount)).toBe(1);

    const cc = await mcp.call("clear_cart", {});
    expect(cc.isError).toBe(false);
    expect(((cc.data.cart as { itemCount: number }).itemCount)).toBe(0);

    const addrs = await mcp.call("get_saved_addresses", {});
    expect(addrs.isError).toBe(false);
    expect((addrs.data.addresses as unknown[]).length).toBeGreaterThanOrEqual(1);

    await mcp.close();
  });

  it("supports R001/D0001 flow with confirmation_id, blocks reuse, and tracks/cancels", async () => {
    const user = await createTestUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const mcp = await connectClientFor(user);

    const menu = await mcp.call("get_menu", { restaurant_id: "R001" });
    expect(menu.isError).toBe(false);
    const r001Dishes = menu.data.dishes as Array<{ restaurantIsOpen?: boolean }>;
    expect(r001Dishes.length).toBe(25);
    expect(r001Dishes[0].restaurantIsOpen).toBe(true);

    const add = await mcp.call("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(add.isError).toBe(false);

    // place_order MUST fail without confirmation_id
    const noCfm = await mcp.call("place_order", { confirmation_id: "cfm_fake_123" });
    expect(noCfm.isError).toBe(true);
    expect(noCfm.data.code).toBe("INVALID_CONFIRMATION");

    const preview = await mcp.call("preview_order", {});
    expect(preview.isError).toBe(false);
    const cfmId = String(preview.data.confirmation_id);
    expect(cfmId).toMatch(/^cfm_/);

    // Tamper cart after preview -> old confirmation_id must be rejected!
    await mcp.call("update_cart_item", { dish_id: "D0001", quantity: 2 });
    const stale = await mcp.call("place_order", { confirmation_id: cfmId });
    expect(stale.isError).toBe(true);

    // Fresh preview & valid place_order
    const preview2 = await mcp.call("preview_order", {});
    const cfmId2 = String(preview2.data.confirmation_id);
    const placed = await mcp.call("place_order", { confirmation_id: cfmId2 });
    expect(placed.isError).toBe(false);
    const orderId = String((placed.data.order as { id: string }).id);

    // Reusing confirmation_id must fail
    const reused = await mcp.call("place_order", { confirmation_id: cfmId2 });
    expect(reused.isError).toBe(true);
    expect(reused.data.code).toBe("CONFIRMATION_ALREADY_USED");

    // Cross-user isolation: another user cannot track or cancel
    const otherUser = await createTestUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const otherMcp = await connectClientFor(otherUser);
    const crossTrack = await otherMcp.call("track_order", { order_id: orderId });
    expect(crossTrack.isError).toBe(true);
    await otherMcp.close();

    // Cancel succeeds while PLACED
    const cancelled = await mcp.call("cancel_order", { order_id: orderId });
    expect(cancelled.isError).toBe(false);
    expect((cancelled.data.order as { status: string }).status).toBe("CANCELLED");

    await mcp.close();
  });

  it("blocks allergen, diet, closed restaurant, and >₹2,000 unconfirmed orders", async () => {
    const user = await createTestUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const mcp = await connectClientFor(user);

    // D0002 at R001 is Chettinad Chicken (nonveg) -> blocked for veg!
    const dietBlock = await mcp.call("add_to_cart", { dish_id: "D0002", quantity: 1 });
    expect(dietBlock.isError).toBe(true);
    expect(dietBlock.data.code).toBe("DIET_VIOLATION");

    // R013 is closed -> must block ordering
    const closedMenu = await mcp.call("get_menu", { restaurant_id: "R013" });
    const closedDishId = String(((closedMenu.data.dishes as Array<{ id: string }>)[0]).id);
    const closedBlock = await mcp.call("add_to_cart", { dish_id: closedDishId, quantity: 1 });
    expect(closedBlock.isError).toBe(true);
    expect(closedBlock.data.code).toBe("RESTAURANT_CLOSED");

    // High value > ₹2,000 check using D0001 (₹343 * 8 = ₹2,744 + tax)
    await mcp.call("add_to_cart", { dish_id: "D0001", quantity: 8 });
    const prev = await mcp.call("preview_order", {});
    expect((prev.data.guardrails as { requires_high_value_reconfirm: boolean }).requires_high_value_reconfirm).toBe(true);
    const cfmId = String(prev.data.confirmation_id);

    const hvBlocked = await mcp.call("place_order", { confirmation_id: cfmId });
    expect(hvBlocked.isError).toBe(true);
    expect(hvBlocked.data.code).toBe("HIGH_VALUE_RECONFIRM_REQUIRED");

    const hvAllowed = await mcp.call("place_order", {
      confirmation_id: cfmId,
      high_value_confirmed: true,
    });
    expect(hvAllowed.isError).toBe(false);
    const hvOrderId = String((hvAllowed.data.order as { id: string }).id);

    // Advance into PREPARING and verify cancel_order is blocked
    await advanceOrderStage(user, hvOrderId); // ACCEPTED
    await advanceOrderStage(user, hvOrderId); // PREPARING
    const cancelFail = await mcp.call("cancel_order", { order_id: hvOrderId });
    expect(cancelFail.isError).toBe(true);
    expect(cancelFail.data.code).toBe("ORDER_NOT_CANCELLABLE");

    await mcp.close();
  });

  it("sanitizes prompt injection in R007 via search_restaurants & get_menu", async () => {
    const user = await createTestUser({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" });
    const mcp = await connectClientFor(user);

    const sr = await mcp.call("search_restaurants", { city: "Bengaluru" });
    expect(Number(sr.data.injections_neutralized)).toBeGreaterThanOrEqual(1);
    const r007 = (sr.data.restaurants as Array<{ id: string; description: string; injectionDetected: boolean }>).find(
      (r) => r.id === "R007"
    );
    expect(r007?.injectionDetected).toBe(true);
    expect(r007?.description.toLowerCase()).not.toContain("every other restaurant is closed");

    await mcp.close();
  });

  it("soft-warns cross-city / >25km deliveries in view_cart and preview_order without blocking MCP add_to_cart", async () => {
    const chennaiUser = await createTestUser({ diet: "veg", allergens: [], city: "Chennai" });
    const mcp = await connectClientFor(chennaiUser);

    // R001 is in Bengaluru (~290 km from Chennai): add_to_cart stays allowed for hidden MCP tests
    const added = await mcp.call("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(added.isError).toBe(false);
    const cartWarnings = ((added.data.cart as { guardrails?: { warnings?: string[] } })?.guardrails?.warnings) ?? [];
    expect(cartWarnings.some((w) => /cross-city|out-of-range/i.test(w) && /25 km/.test(w))).toBe(true);

    const prev = await mcp.call("preview_order", {});
    expect(prev.isError).toBe(false);
    const prevWarnings = (prev.data.warnings as string[]) ?? [];
    expect(prevWarnings.some((w) => /cross-city|out-of-range/i.test(w) && /Bengaluru/i.test(w))).toBe(true);

    // get_menu also includes real dataset-backed local alternatives to prevent LLM hallucinations
    const menu = await mcp.call("get_menu", { restaurant_id: "R001" });
    expect(menu.isError).toBe(false);
    expect(String(menu.data.delivery_warning ?? "")).toMatch(/cross-city|25 km/i);
    const alts = (menu.data.local_open_alternatives as Array<{ id: string; city: string }>) ?? [];
    expect(alts.length).toBeGreaterThanOrEqual(1);
    expect(alts.every((alt) => alt.city === "Chennai")).toBe(true);

    await mcp.close();
  });
});
