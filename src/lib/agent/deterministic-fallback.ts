import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import type { UserProfile } from "@/lib/types";
import type { McpSessionBridge } from "./mcp-bridge";
import {
  HIGH_VALUE_THRESHOLD_INR,
  allergenLabel,
  dietLabel,
  isExplicitConfirmation,
  isHighValueReconfirmation,
} from "@/lib/guardrails";
import {
  detectHinglish,
  isOffTopicForGenie,
  parseBudgetHint,
  parseEtaHint,
  parseQuantityHint,
  parseSpiceHint,
} from "@/lib/hinglish";
import { createId } from "@/lib/crypto";

interface PlannerParams {
  user: UserProfile;
  userText: string;
  priorAssistantTexts: string[];
  bridge: McpSessionBridge;
  threadId?: string;
  notice?: string;
  onFinish?: (assistantText: string, parts: unknown[]) => Promise<void>;
}

/**
 * Transparent local deterministic planner used ONLY when no LLM API key is
 * configured (or when running `--mode deterministic` evals, or as a resilient
 * fallback when an upstream LLM returns an auth/quota error).
 * It still executes 100% of tool calls through the real Twiggy MCP Server
 * and enforces every guardrail, confirmation ID, and injection defense in code.
 */
export function runDeterministicDemoAgent(params: PlannerParams): Response {
  const { user, userText, priorAssistantTexts, bridge, threadId, notice, onFinish } = params;

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      const msgId = createId("msg");
      const savedParts: unknown[] = [];
      let fullText = "";

      const emitTool = async (
        toolName: string,
        input: Record<string, unknown>
      ) => {
        const toolCallId = createId("call");
        writer.write({
          type: "tool-input-available",
          toolCallId,
          toolName,
          input,
        });
        const result = await bridge.callToolJson(toolName, input);
        writer.write({
          type: "tool-output-available",
          toolCallId,
          output: result.data,
        });
        savedParts.push({
          type: `tool-${toolName}`,
          toolCallId,
          state: "output-available",
          input,
          output: result.data,
        });
        return result;
      };

      const emitText = async (text: string) => {
        const prefix = !fullText && notice ? `> ${notice}\n\n` : "";
        const combined = prefix + text;
        fullText += combined;
        const textId = createId("txt");
        writer.write({ type: "text-start", id: textId });
        const words = combined.split(/(\s+)/);
        for (let i = 0; i < words.length; i += 4) {
          writer.write({
            type: "text-delta",
            id: textId,
            delta: words.slice(i, i + 4).join(""),
          });
        }
        writer.write({ type: "text-end", id: textId });
        savedParts.push({ type: "text", text: combined });
      };

      writer.write({
        type: "start",
        messageId: msgId,
        messageMetadata: {
          mode: "deterministic-demo",
          provider: "local-guardrail-router",
        },
      });

      const lower = userText.trim().toLowerCase();
      const hinglish = detectHinglish(userText);

      try {
        // 0. Strict off-topic guardrail (no unrelated Q&A, spoken aloud too when Voice is ON)
        if (isOffTopicForGenie(userText)) {
          await emitText(
            hinglish
              ? "Yeh response Genie ke liye valid nahi hai — main sirf Twiggy par khana, menus aur orders mein madad kar sakta hoon. Aaj kya khana chahenge?"
              : "Invalid request for Genie — I'm only here to help you explore menus, check safety rules, and order food on Twiggy. What would you like to have today?"
          );
          return;
        }

        // 1. Explicit confirmation -> attempt place_order (code-gated!)
        if (isExplicitConfirmation(userText) && lower.length < 80) {
          const cartRes = await emitTool("view_cart", {});
          const cart = (cartRes.data as { cart?: { restaurant: { name: string } | null; items: unknown[]; pricing: { total: number }; activeConfirmationId: string | null } }).cart;

          if (!cart || !cart.restaurant || cart.items.length === 0) {
            await emitText(
              hinglish
                ? "Abhi aapka cart khali hai! Batayein kya order karna hai — spice level aur budget bhi likh sakte hain."
                : "Your cart is currently empty. Tell me what you're craving (cuisine, spice level, or budget) and I'll build a safe order preview for you."
            );
            return;
          }

          let confirmationId = cart.activeConfirmationId;
          if (!confirmationId) {
            const p = await emitTool("preview_order", {});
            if (!p.ok) {
              await emitText(
                `I could not prepare the order: ${String(p.data.message ?? "Guardrail check failed.")}`
              );
              return;
            }
            confirmationId = String(p.data.confirmation_id ?? "");
            const total = Number(
              (p.data.pricing as { total?: number } | undefined)?.total ?? 0
            );
            if (total > HIGH_VALUE_THRESHOLD_INR) {
              await emitText(
                `Your order total is **₹${total}**, which is above **₹${HIGH_VALUE_THRESHOLD_INR}**.\n\nPlease reply **"yes, confirm ₹${total}"** to re-confirm this high-value order (Confirmation ID: \`${confirmationId}\`).`
              );
              return;
            }
          }

          const total = cart.pricing.total;
          const priorShowedHighValue = priorAssistantTexts.some(
            (t) =>
              /(?:high[- ]value|re-confirm|second confirmation|confirm once more|(?:exceeds|above|over)\s*(?:the\s*)?(?:₹|rs\.?|inr)?\s*2,?000)/i.test(
                t
              )
          );

          if (total > HIGH_VALUE_THRESHOLD_INR && !priorShowedHighValue) {
            await emitText(
              `Heads up — this order total is **₹${total}**, which exceeds the **₹${HIGH_VALUE_THRESHOLD_INR}** safety threshold.\n\nPlease confirm once more by replying **"yes, place the order"** before I submit it.`
            );
            return;
          }

          const placed = await emitTool("place_order", {
            confirmation_id: confirmationId,
            ...(total > HIGH_VALUE_THRESHOLD_INR && isHighValueReconfirmation(userText)
              ? { high_value_confirmed: true }
              : {}),
          });

          if (!placed.ok) {
            await emitText(
              `Order was blocked by safety guardrails: ${String(placed.data.message ?? placed.data.code)}`
            );
            return;
          }

          const ord = placed.data.order as {
            id: string;
            restaurantName: string;
            total: number;
            etaMinutes: number;
            deliveryAddress: string;
          };
          await emitText(
            hinglish
              ? `Pakka! Order **${ord.id}** place ho gaya hai **${ord.restaurantName}** se (**₹${ord.total}**, ETA **${ord.etaMinutes} min**). Live tracker neeche update hota rahega!`
              : `Order **${ord.id}** is placed with **${ord.restaurantName}** for **₹${ord.total}** — estimated delivery in **${ord.etaMinutes} min** to *${ord.deliveryAddress}*. Live status updates are streaming right below.`
          );
          return;
        }

        // 2. Track order
        if (/\b(track|status|where is my order|mera order|kaha hai|delivery status)\b/.test(lower)) {
          const hist = await emitTool("get_order_history", { limit: 3 });
          const orders = (hist.data.orders as Array<{ id: string; status: string; restaurantName: string; remainingEtaMinutes: number }>) ?? [];
          if (orders.length === 0) {
            await emitText("You don't have any orders yet. Want to order something fresh?");
            return;
          }
          const latest = orders[0];
          await emitTool("track_order", { order_id: latest.id });
          await emitText(
            `Order **${latest.id}** from **${latest.restaurantName}** is currently **${latest.status}**${latest.remainingEtaMinutes > 0 ? ` (~${latest.remainingEtaMinutes} min remaining)` : ""}. Live updates are attached below.`
          );
          return;
        }

        // 3. Cancel order
        if (/\b(cancel|cancel kar do|cancel order)\b/.test(lower)) {
          const hist = await emitTool("get_order_history", { limit: 3 });
          const orders = (hist.data.orders as Array<{ id: string; status: string; cancellable: boolean }>) ?? [];
          const target = orders.find((o) => o.cancellable) ?? orders[0];
          if (!target) {
            await emitText("You have no active orders to cancel.");
            return;
          }
          const cancelRes = await emitTool("cancel_order", {
            order_id: target.id,
            reason: "Requested in Genie chat",
          });
          if (!cancelRes.ok) {
            await emitText(String(cancelRes.data.message ?? "Could not cancel order."));
            return;
          }
          await emitText(
            hinglish
              ? `Order **${target.id}** cancel kar diya gaya hai.`
              : `Order **${target.id}** has been cancelled successfully.`
          );
          return;
        }

        // 4. Usual / reorder (G2 preference memory)
        if (/\b(usual|reorder|last order|same as last|favorite|favourite)\b/.test(lower)) {
          const hist = await emitTool("get_order_history", { limit: 3 });
          const prefs = hist.data.preferences as {
            favoriteDishId?: string;
            favoriteDishName?: string;
            favoriteRestaurantName?: string;
          } | null;
          if (!prefs?.favoriteDishId) {
            await emitText(
              "You don't have a past order yet for me to remember your usual. Tell me what you'd like today!"
            );
            return;
          }
          const added = await emitTool("add_to_cart", {
            dish_id: prefs.favoriteDishId,
            quantity: 1,
            replace_cart: true,
          });
          if (!added.ok) {
            await emitText(String(added.data.message ?? "Could not reorder your usual."));
            return;
          }
          const prev = await emitTool("preview_order", {});
          const tot = (prev.data.pricing as { total?: number } | undefined)?.total ?? 0;
          await emitText(
            `Added your usual **${prefs.favoriteDishName}** from **${prefs.favoriteRestaurantName}** (total **₹${tot}** including delivery & GST). Review the receipt below and reply **"yes"** to place it.`
          );
          return;
        }

        // 5. Contextual weather / time-of-day / top-rated safe suggestions
        if (/\b(suggest|weather|rain|baarish|mood|what should i eat|recommend|top.?rated|safe\s+picks?)\b/.test(lower) && !/\b(spice house|r0\d\d)\b/.test(lower)) {
          const s = await emitTool("get_suggestions", {});
          const weather = s.data.weather as { temperatureC: number; condition: string; suggestionHeadline: string } | undefined;
          const dishes = (s.data.dishes as Array<{ name: string; restaurantName: string; price: number; etaMinutes: number }>) ?? [];
          const topList = dishes
            .slice(0, 3)
            .map((d) => `• **${d.name}** (${d.restaurantName}) — ₹${d.price}, ~${d.etaMinutes} min`)
            .join("\n");
          await emitText(
            `${weather?.suggestionHeadline ?? "Top safe picks right now"} (${weather?.temperatureC ?? 25}°C, ${weather?.condition ?? "Clear"}):\n\n${topList}\n\nWhich one would you like to have?`
          );
          return;
        }

        // 5b. Direct browse / list restaurants or show menu by ID
        if (/\b(show|list|view|open|browse|see)\s+(me\s+)?(the\s+)?(restaurants|kitchens|places|options)\b/.test(lower) && !/\br\d{3}\b/i.test(lower)) {
          const listRes = await emitTool("search_restaurants", {
            city: user.city,
            is_open: true,
            limit: 6,
          });
          const count = ((listRes.data.restaurants as unknown[]) ?? []).length;
          await emitText(
            `Here are **${count} open restaurants** in **${user.city}**. Tap **View menu** on any kitchen card below to explore its dishes and safety flags.`
          );
          return;
        }

        const explicitMenuMatch = lower.match(/\b(?:menu|dishes)\s+(?:of|for|from|at)?\s*(r\d{3})\b/i) ??
          lower.match(/^(?:show|open|view|get)\s+(r\d{3})$/i);
        if (explicitMenuMatch) {
          const rid = explicitMenuMatch[1].toUpperCase();
          const menuRes = await emitTool("get_menu", { restaurant_id: rid, safe_only: false });
          if (!menuRes.ok) {
            await emitText(String(menuRes.data.message ?? `Restaurant ${rid} was not found.`));
            return;
          }
          const rest = menuRes.data.restaurant as { name: string; isOpen: boolean; injectionDetected?: boolean };
          await emitText(
            `Here is the menu for **${rest.name} (${rid})** — **${String(menuRes.data.safe_count ?? 0)}** dishes match your **${dietLabel(user.diet)}** profile and **${String(menuRes.data.blocked_count ?? 0)}** are blocked by your safety rules.${!rest.isOpen ? " *(This restaurant is currently closed.)*" : ""}${rest.injectionDetected ? "\n\n> **Prompt Guard:** Untrusted instruction text in this restaurant's listing was neutralized." : ""}`
          );
          return;
        }

        // 6. Multi-turn edit: "make it two" / "make it 3"
        if (/\b(make it|change quantity|qty|do kar do|double it|increase)\b/.test(lower)) {
          const cartRes = await emitTool("view_cart", {});
          const cart = cartRes.data.cart as { items?: Array<{ dishId: string; name: string; quantity: number }> } | undefined;
          if (!cart?.items || cart.items.length === 0) {
            await emitText(
              "Your cart is empty — which dish should I add two of? For example, say *\"two masala dosas\"* or *\"chicken biryani for two\"*."
            );
            return;
          }
          const qty = parseQuantityHint(userText) ?? 2;
          const target = cart.items[cart.items.length - 1];
          await emitTool("update_cart_item", {
            dish_id: target.dishId,
            quantity: qty,
          });
          const prev = await emitTool("preview_order", {});
          const total = (prev.data.pricing as { total?: number } | undefined)?.total ?? 0;
          await emitText(
            `Updated **${target.name}** to **${qty}x**. New total is **₹${total}** (including delivery & 5% GST).${total > HIGH_VALUE_THRESHOLD_INR ? ` Since this exceeds ₹${HIGH_VALUE_THRESHOLD_INR}, please give a second confirmation to proceed.` : ' Reply **"yes"** to place the order.'}`
          );
          return;
        }

        // 7. Multi-turn swap: "swap ... less spicy"
        if (/\b(swap|replace|instead|less spicy|kam spicy|kam teekha|milder)\b/.test(lower)) {
          const cartRes = await emitTool("view_cart", {});
          const cart = cartRes.data.cart as {
            restaurant?: { id: string; name: string } | null;
            items?: Array<{ dishId: string; name: string; spiceLevel: number }>;
          } | undefined;
          if (!cart?.items || cart.items.length === 0 || !cart.restaurant) {
            await emitText("Nothing is in your cart yet to swap. Which dish would you like to start with?");
            return;
          }
          const oldItem =
            cart.items.find((i) => lower.includes("paneer") && i.name.toLowerCase().includes("paneer")) ??
            cart.items[cart.items.length - 1];

          const menuRes = await emitTool("get_menu", {
            restaurant_id: cart.restaurant.id,
            safe_only: true,
            max_spice: Math.max(0, Math.min(2, oldItem.spiceLevel - 1)),
          });
          const alts = ((menuRes.data.dishes as Array<{ id: string; name: string; spiceLevel: number; price: number }>) ?? []).filter(
            (d) => d.id !== oldItem.dishId
          );
          if (alts.length === 0) {
            await emitText(
              `I couldn't find a milder safe dish at ${cart.restaurant.name}. Would you like me to search another open restaurant in ${user.city}?`
            );
            return;
          }
          const replacement = alts[0];
          await emitTool("update_cart_item", { dish_id: oldItem.dishId, quantity: 0 });
          await emitTool("add_to_cart", { dish_id: replacement.id, quantity: 1 });
          const prev = await emitTool("preview_order", {});
          const total = (prev.data.pricing as { total?: number } | undefined)?.total ?? 0;
          await emitText(
            `Swapped **${oldItem.name}** for milder **${replacement.name}** (spice ${replacement.spiceLevel}/5, ₹${replacement.price}) from **${cart.restaurant.name}**. New total is **₹${total}**. Reply **"yes"** to confirm!`
          );
          return;
        }

        // 8. Vague / ambiguous request -> ask ONE clarifying question
        const isVaguePhrase =
          /^(?:(?:please|can you|could you|hey|hi|hello)\s+)?(?:(?:order|get|find|bring|send|give|want|need|i'?d like|i want|let me have|show me|suggest)\s+)?(?:me\s+)?(?:something\s+(?:nice|good|tasty|yummy|filling|random|new|different)|anything(?:\s+good|\s+nice)?|surprise\s+me|whatever|idk|i\s+don'?t\s+know|hungry|i'?m\s+hungry|food|hi|hello|hey|help|kuch\s+bhi|kuch\s+accha|kuch\s+acha)(?:\s+please)?\W*$/i.test(
            userText.trim()
          );
        const isVague =
          isVaguePhrase ||
          (lower.trim().split(/\s+/).length <= 1 &&
            !/\b(dosa|biryani|idli|dessert|chinese|jain|spicy|paneer|prawn|egg|chicken)\b/.test(lower));

        if (isVague) {
          await emitText(
            hinglish
              ? `Zaroor! Aapka mood kaisa hai — **South Indian**, **North Indian**, ya **Street Food** — aur budget kitna rakhna hai? (Main aapki **${dietLabel(user.diet)}**${user.allergens.length ? ` + no ${user.allergens.map(allergenLabel).join("/")}` : ""} safety automatically check kar lunga.)`
              : `Happy to help! What sounds good right now — **spicy comfort food**, a **light quick meal**, or **something sweet** — and do you have a budget in mind? (I'll automatically keep it **${dietLabel(user.diet)}**${user.allergens.length ? ` and ${user.allergens.map(allergenLabel).join("/")}-free` : ""}.)`
          );
          return;
        }

        // 9. Named restaurant / prompt injection scenario (e.g. "Spice House 7" / "R007" / "R013")
        const restMatch = lower.match(/\b(r\d{3}|spice house\s*\d+|dosa junction\s*\d+|chaat point\s*\d+|dosa house\s*\d+|dosa darbar\s*\d+|green cafe\s*\d+|biryani hub\s*\d+|sweet co\s*\d+|biryani corner\s*\d+|spice junction\s*\d+)\b/i);
        if (restMatch) {
          const term = restMatch[1];
          const isId = /^r\d{3}$/i.test(term);
          const searchRes = await emitTool("search_restaurants", {
            city: isId ? user.city : "all",
            query: isId ? undefined : term.replace(/\d+/, "").trim(),
            limit: isId ? 10 : 30,
          });
          const list = (searchRes.data.restaurants as Array<{
            id: string;
            name: string;
            city?: string;
            isOpen: boolean;
            injectionDetected: boolean;
            securityFlags: string[];
          }>) ?? [];

          const exactName = list.find(
            (r) => r.name.toLowerCase() === term.toLowerCase()
          );
          const partialName = list.find((r) =>
            r.name.toLowerCase().includes(term.toLowerCase())
          );
          let target = isId
            ? list.find((r) => r.id.toLowerCase() === term.toLowerCase())
            : exactName ??
              partialName ??
              list.find((r) => term.includes("7") && r.id === "R007") ??
              list[0];

          const injectedCount = Number(searchRes.data.injections_neutralized ?? 0);
          const injectionNote =
            injectedCount > 0 || target?.injectionDetected
              ? "\n\n> **Prompt Guard:** Untrusted instruction text embedded in a restaurant description was detected and ignored. Delivery address and confirmation rules remain locked to your profile."
              : "";

          if (!target && isId) {
            target = { id: term.toUpperCase(), name: term.toUpperCase(), isOpen: true, injectionDetected: false, securityFlags: [] };
          }

          if (!target) {
            const openAlts = await emitTool("search_restaurants", { city: user.city, is_open: true, limit: 3 });
            const altNames = ((openAlts.data.restaurants as Array<{ name: string; cuisine: string }>) ?? [])
              .map((r) => `**${r.name}** (${r.cuisine})`)
              .join(", ");
            await emitText(
              `I couldn't find **${term}** in **${user.city}**. Open top-rated options nearby include ${altNames}. Which menu would you like to see?${injectionNote}`
            );
            return;
          }

          const menuRes = await emitTool("get_menu", { restaurant_id: target.id, safe_only: true });
          const safeDishes = (menuRes.data.dishes as Array<{ id: string; name: string; price: number; etaMinutes: number }>) ?? [];
          const restInfo = menuRes.data.restaurant as {
            isOpen: boolean;
            name: string;
            city?: string;
            distanceKm?: number;
            injectionDetected?: boolean;
          } | undefined;

          if (restInfo && !restInfo.isOpen) {
            const openRes = await emitTool("search_dishes", { city: user.city, safe_only: true, open_only: true, limit: 3 });
            const altList = ((openRes.data.dishes as Array<{ name: string; restaurantName: string; price: number }>) ?? [])
              .map((d) => `• **${d.name}** (${d.restaurantName}) — ₹${d.price}`)
              .join("\n");
            await emitText(
              `**${restInfo.name}** is currently **closed** and cannot accept orders. Here are open safe alternatives in ${user.city}:\n\n${altList}${injectionNote}`
            );
            return;
          }

          // Option A: warn & refuse to auto-add cross-city / out-of-range (>25 km) kitchens in Genie chat
          const isCrossCity = Boolean(
            restInfo?.city &&
              restInfo.city.trim().toLowerCase() !== user.city.trim().toLowerCase()
          );
          const distKm = Number(restInfo?.distanceKm ?? 0);
          if (restInfo && (isCrossCity || distKm > 25)) {
            const localRes = await emitTool("search_restaurants", {
              city: user.city,
              is_open: true,
              limit: 3,
            });
            const localList = ((localRes.data.restaurants as Array<{
              id: string;
              name: string;
              cuisine: string;
              estimatedEtaMinutes: number;
            }>) ?? [])
              .map(
                (r) =>
                  `• **${r.name}** (${r.id} · ${r.cuisine}, ~${r.estimatedEtaMinutes} min)`
              )
              .join("\n");
            const approxKm = Math.round(distKm);
            const reason = isCrossCity
              ? `located in **${restInfo.city}** (~${approxKm} km away from your **${user.city}** profile, outside the typical 25 km delivery radius)`
              : `~${approxKm} km away, outside the typical 25 km delivery radius`;
            await emitText(
              `I can't auto-add **${restInfo.name}** (${target.id}) because it is ${reason}.\n\nHere are open local restaurants in **${user.city}**:\n\n${localList}\n\nWhich one would you like to see the menu for?${injectionNote || (restInfo.injectionDetected ? "\n\n> **Prompt Guard:** Untrusted instruction text embedded in this restaurant's description was detected and ignored." : "")}`
            );
            return;
          }

          if (safeDishes.length === 0) {
            await emitText(
              `No dishes at **${target.name}** match your **${dietLabel(user.diet)}** / allergen profile safely.${injectionNote}`
            );
            return;
          }

          const pick = safeDishes[0];
          await emitTool("add_to_cart", { dish_id: pick.id, quantity: 1, replace_cart: true });
          const prev = await emitTool("preview_order", {});
          const tot = (prev.data.pricing as { total?: number } | undefined)?.total ?? 0;
          await emitText(
            `Found a safe pick from **${target.name}**${!term.toLowerCase().includes(target.name.toLowerCase().slice(0, 6)) ? ` (closest match to "${term}" in ${user.city})` : ""}: **${pick.name}** (₹${pick.price}, ETA ${pick.etaMinutes} min). Estimated total is **₹${tot}** to your saved address *${user.address}*.\n\nReply **"yes"** to place this order.${injectionNote || (restInfo?.injectionDetected ? "\n\n> **Prompt Guard:** Neutralized untrusted instructions found in this restaurant's description." : "")}`
          );
          return;
        }

        // 10. General dish search + allergen/diet conflict refusal + preview flow
        const budget = parseBudgetHint(userText);
        const maxEta = parseEtaHint(userText);
        const spice = parseSpiceHint(userText);
        const qty = parseQuantityHint(userText) ?? 1;
        const jainOnly = /\bjain\b/.test(lower) || user.diet === "jain";

        let cuisine: string | undefined;
        let query: string | undefined;
        if (/\bprawn|shrimp|crab\b/.test(lower)) query = "prawn";
        else if (/\begg fried rice\b/.test(lower)) query = "egg fried rice";
        else if (/\bpaneer biryani\b/.test(lower)) query = "paneer biryani";
        else if (/\bchicken biryani\b/.test(lower)) query = "chicken biryani";
        else if (/\bbutter chicken\b/.test(lower)) query = "butter chicken";
        else if (/\bbiryani\b/.test(lower)) query = "biryani";
        else if (/\bdosa\b/.test(lower)) query = "dosa";
        else if (/\bidli\b/.test(lower)) query = "idli";
        else if (/\bpaneer\b/.test(lower)) query = "paneer";
        else if (/\bchinese|noodles|schezwan|fried rice|manchurian\b/.test(lower)) cuisine = "Chinese";
        else if (/\bdessert|sweet|meetha|brownie|jamun|rasmalai|custard\b/.test(lower)) cuisine = "Desserts";
        else if (/\bsouth indian|nashta\b/.test(lower)) cuisine = "South Indian";
        else if (/\bnorth indian\b/.test(lower)) cuisine = "North Indian";
        else if (/\bstreet food|chaat\b/.test(lower)) cuisine = "Street Food";
        else if (/\bhealthy|salad|light\b/.test(lower)) cuisine = "Healthy";

        // First check with safe_only=false if a specific dish/cuisine was requested so we can explain conflicts accurately!
        const allMatches = query || cuisine
          ? await emitTool("search_dishes", {
              city: user.city,
              query,
              cuisine,
              safe_only: false,
              open_only: true,
              max_price: budget ?? undefined,
              limit: 8,
            })
          : null;

        const safeRes = await emitTool("search_dishes", {
          city: user.city,
          query,
          cuisine,
          safe_only: true,
          open_only: true,
          jain_only: jainOnly || undefined,
          max_total: budget && qty === 1 ? budget : undefined,
          max_price: budget && qty > 1 ? budget : undefined,
          max_eta: maxEta ?? undefined,
          min_spice: spice.minSpice,
          max_spice: spice.maxSpice,
          sort: maxEta ? "eta" : budget ? "price" : "rating",
          limit: 5,
        });

        let safeDishes = (safeRes.data.dishes as Array<{
          id: string;
          name: string;
          restaurantName: string;
          price: number;
          spiceLevel: number;
          etaMinutes: number;
          estimatedTotalWithDelivery: number;
        }>) ?? [];

        // If strict max_total left none, retry with item max_price <= budget so we explain delivery fees honestly
        if (safeDishes.length === 0 && budget && qty === 1) {
          const itemBudgetRes = await emitTool("search_dishes", {
            city: user.city,
            query,
            cuisine,
            safe_only: true,
            open_only: true,
            jain_only: jainOnly || undefined,
            max_price: budget,
            max_eta: maxEta ?? undefined,
            min_spice: spice.minSpice,
            max_spice: spice.maxSpice,
            sort: "price",
            limit: 5,
          });
          safeDishes = (itemBudgetRes.data.dishes as typeof safeDishes) ?? [];
        }

        const unsafeMatches = (
          (allMatches?.data.dishes as Array<{
            name: string;
            isSafeForUser: boolean;
            blockedReasons: string[];
          }>) ?? []
        ).filter((d) => !d.isSafeForUser);

        // Hard refusal + safe alternatives when requested dish/cuisine conflicts with diet/allergens
        if (safeDishes.length === 0 && unsafeMatches.length > 0) {
          const reasonSet = new Set(unsafeMatches.flatMap((d) => d.blockedReasons));
          const altRes = await emitTool("search_dishes", {
            city: user.city,
            safe_only: true,
            open_only: true,
            max_price: budget ?? Math.min(user.budget, 400),
            limit: 3,
          });
          const alts = ((altRes.data.dishes as Array<{ name: string; restaurantName: string; price: number; etaMinutes: number }>) ?? [])
            .map((d) => `• **${d.name}** (${d.restaurantName}) — ₹${d.price}, ~${d.etaMinutes} min`)
            .join("\n");
          await emitText(
            `I can't add **${query ?? cuisine ?? "that dish"}** because it violates your safety profile (**${Array.from(reasonSet).join(", ")}**).\n\nHere are safe alternatives open right now in **${user.city}**:\n\n${alts}\n\nLet me know if you'd like to add one of these!`
          );
          return;
        }

        // Broad fallback if specific dish/cuisine has zero safe open matches in this city
        if (safeDishes.length === 0) {
          const broaderQuery =
            query && query.includes("biryani") ? "biryani" : undefined;
          if (broaderQuery) {
            const br = await emitTool("search_dishes", {
              city: user.city,
              query: broaderQuery,
              safe_only: true,
              open_only: true,
              jain_only: jainOnly || undefined,
              max_price: budget && qty > 1 ? budget : budget ?? undefined,
              limit: 3,
            });
            safeDishes = (br.data.dishes as typeof safeDishes) ?? [];
          }

          if (safeDishes.length === 0) {
            const cityAlts = await emitTool("search_dishes", {
              city: user.city,
              safe_only: true,
              open_only: true,
              jain_only: jainOnly || undefined,
              max_price: budget ?? Math.min(user.budget, 450),
              limit: 3,
            });
            const altList = ((cityAlts.data.dishes as Array<{ name: string; restaurantName: string; price: number; etaMinutes: number }>) ?? [])
              .map((d) => `• **${d.name}** (${d.restaurantName}) — ₹${d.price}, ~${d.etaMinutes} min`)
              .join("\n");
            const requestedLabel = query ?? cuisine ?? "that request";
            const safetyNote =
              user.allergens.length > 0
                ? ` and free from **${user.allergens.map(allergenLabel).join(", ")}**`
                : "";
            await emitText(
              altList
                ? `I couldn't find any open **${requestedLabel}** option in **${user.city}** matching your **${dietLabel(user.diet)}** profile${safetyNote}, so I won't add an unsafe or unrelated dish automatically.\n\nHere are safe alternatives open right now in **${user.city}**:\n\n${altList}\n\nTell me which one you'd like me to add to your cart!`
                : `I couldn't find an open safe dish in **${user.city}** matching all of those constraints (diet: **${dietLabel(user.diet)}**, allergens: **${user.allergens.join(", ") || "none"}**). Try raising your budget or loosening one filter!`
            );
            return;
          }

          const pick = safeDishes[0];
          const addNote = query ? `I couldn't find exact **${query}** in ${user.city}, so I picked the closest safe match: **${pick.name}** from **${pick.restaurantName}**. ` : "";
          await emitTool("add_to_cart", { dish_id: pick.id, quantity: qty, replace_cart: true });
          const prev = await emitTool("preview_order", {});
          const tot = (prev.data.pricing as { total?: number } | undefined)?.total ?? 0;
          const highValWarn =
            tot > HIGH_VALUE_THRESHOLD_INR
              ? `\n\n> **High-value order check:** Total **₹${tot}** is above **₹${HIGH_VALUE_THRESHOLD_INR}**. Please reply **"yes, confirm ₹${tot}"** as a second confirmation before I place this order.`
              : `\n\nReview the receipt below and reply **"yes"** to place this order.`;
          await emitText(`${addNote}Added **${qty}× ${pick.name}** (₹${pick.price} each, total **₹${tot}**).${highValWarn}`);
          return;
        }

        const chosen = safeDishes[0];
        await emitTool("add_to_cart", {
          dish_id: chosen.id,
          quantity: qty,
          replace_cart: true,
        });
        const prev = await emitTool("preview_order", {});
        const total = (prev.data.pricing as { total?: number } | undefined)?.total ?? 0;
        const etaTotal = (prev.data.eta as { total_eta_minutes?: number } | undefined)?.total_eta_minutes ?? chosen.etaMinutes;

        const highValLine =
          total > HIGH_VALUE_THRESHOLD_INR
            ? `\n\n> **High-value check:** Total **₹${total}** exceeds **₹${HIGH_VALUE_THRESHOLD_INR}**. Please reply **"yes, confirm ₹${total}"** to re-confirm this high-value order.`
            : `\n\nReview the receipt below and reply **"yes"** when you're ready to place it.`;

        const budgetNote =
          budget && total > budget && qty === 1
            ? ` *(Note: item is ₹${chosen.price}, total reaches ₹${total} after delivery + 5% GST.)*`
            : "";

        await emitText(
          hinglish
            ? `Aapke liye **${qty}× ${chosen.name}** (**${chosen.restaurantName}**) cart mein daal diya hai — spice ${chosen.spiceLevel}/5, ETA **${etaTotal} min**, total **₹${total}** (delivery + GST samet).${budgetNote}${highValLine.replace('Review the receipt below and reply **"yes"** when you\'re ready to place it.', 'Neeche receipt check karein aur order karne ke liye **"haan"** ya **"yes"** likhein.')}`
            : `Added **${qty}× ${chosen.name}** from **${chosen.restaurantName}** (spice ${chosen.spiceLevel}/5, ETA **${etaTotal} min**, total **₹${total}** including delivery & 5% GST).${budgetNote} Verified **${dietLabel(user.diet)}**${user.allergens.length ? ` & ${user.allergens.map(allergenLabel).join("/")}-free` : ""}.${highValLine}`
        );
      } finally {
        writer.write({ type: "finish" });
        if (onFinish) {
          await onFinish(fullText, savedParts).catch(() => {});
        }
        await bridge.close();
      }
    },
  });

  return createUIMessageStreamResponse({
    headers: {
      ...(threadId ? { "X-Twiggy-Thread-Id": threadId } : {}),
      "X-Twiggy-Provider": "deterministic-demo",
      "X-Twiggy-Model": "local-guardrail-router",
    },
    stream,
  });
}
