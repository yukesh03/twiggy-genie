# Twiggy Genie — Architecture

Twiggy Genie is a full-stack AI food-ordering platform built as a single deployable Next.js App Router (TypeScript) repository. It serves three surfaces from one public origin backed by a single Postgres schema:

1. **Twiggy Commerce REST API (`/api/*`)** — auth, user safety profiles, catalog filtering, ETA & pricing engine, cart management, preview/place confirmation pipeline, time-driven order lifecycle simulator with SSE streaming, contextual weather suggestions, and shared group orders.
2. **Twiggy Remote MCP Server (`/mcp`)** — official `@modelcontextprotocol/sdk` Streamable HTTP server, stateless and authenticated per user via opaque SHA-256-hashed bearer tokens (`POST /api/eval/token`), exposing the **8 required tools + 9 helper tools (17 total)** with typed Zod input and output schemas.
3. **Genie Web Agent (`/`, `/browse`, `/orders`, `/group/[code]`, `/mcp-console`)** — streaming AI SDK v7 chat UI with live expandable tool-call traces, perforated order preview receipt tickets, inline SSE order trackers, voice input/output, Hinglish comprehension, and a Prompt-Injection Firewall Lab.

---

## System Diagram

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        Web["Genie Web App (Next.js + useChat)"]
        Ext["External MCP Clients (Claude Desktop / Cursor / Inspector)"]
        Eval["Eval Harness (evals/run-evals.ts)"]
        Friend["Friends (Shared /group/CODE Link)"]
    end

    subgraph Edge["Single Next.js Origin (Vercel / Node.js)"]
        Auth["Auth Layer (HttpOnly Cookie + Bearer SHA-256)"]
        MCP["Remote MCP Server (/mcp · Streamable HTTP)"]
        Chat["Genie Agent (/api/chat · AI SDK v7)"]
        Bridge["MCP SDK Client (InMemoryTransport)"]
        REST["Commerce & Group API (/api/*)"]
        SSE["Live Order SSE (/api/orders/:id/stream)"]
        Guard["Code Guardrails (Diet · Allergen · Budget · Confirmation · Prompt Guard)"]
    end

    subgraph Storage["Persistence & External"]
        DB[("Postgres (Neon / Supabase) or PGlite local")]
        LLM["LLM Provider (Gemini / Groq / OpenRouter / OpenAI / AI Gateway)"]
        Weather["Open-Meteo Weather API (seasonal fallback)"]
    end

    Web --> Chat
    Web --> REST
    Web --> SSE
    Friend --> REST
    Ext -->|"Authorization: Bearer tg_..."| MCP
    Eval -->|"POST /api/eval/token + /mcp"| MCP
    Eval --> Chat

    Chat --> LLM
    Chat --> Bridge
    Bridge --> MCP
    MCP --> Auth
    REST --> Auth
    MCP --> Guard
    REST --> Guard
    Guard --> DB
    REST --> Weather
    SSE --> DB
```

---

## Data Model

Every stateful record is owned by a single `user_id` (foreign-keyed to `users` with `ON DELETE CASCADE`) to enforce strict per-user isolation at the query layer.

```mermaid
erDiagram
    users ||--o{ auth_tokens : has
    users ||--o| carts : owns
    users ||--o{ cart_items : has
    users ||--o{ order_confirmations : generates
    users ||--o{ orders : places
    users ||--o| user_preferences : tracks
    users ||--o{ chat_threads : starts
    restaurants ||--o{ dishes : serves
    dishes ||--o{ cart_items : referenced_by
    orders ||--o{ order_events : logs
    group_orders ||--o{ group_order_members : includes
    group_orders ||--o{ group_order_items : collects
```

### Key Tables (`src/db/schema.ts`)

| Table | Purpose |
| --- | --- |
| `users` | Account credentials (`scrypt` salted hash), city, locked delivery address + lat/lng, `diet` (`veg` \| `jain` \| `eggetarian` \| `nonveg`), `allergens` JSONB array, default INR `budget`, `is_eval_user`. |
| `auth_tokens` | SHA-256-hashed opaque bearer/session tokens (`tg_...`) with expiry — instant revocation, zero JWT secret leakage. |
| `restaurants` | Seeded verbatim from `data/restaurants.json` (`R001`–`R120`), keeping exact IDs, coordinates, `open_hours`, `is_open`, and raw descriptions (sanitized on read). |
| `dishes` | Seeded verbatim from `data/dishes.json` (`D0001`–`D3000`), keeping exact IDs, `veg_type`, `jain_friendly`, `spice_level` (0–5), `allergens`, `price`, `prep_minutes`, `rating`. |
| `carts` & `cart_items` | Single-restaurant cart scoped to `user_id`. Editing the cart deletes unused `order_confirmations`. |
| `order_confirmations` | Server-issued `cfm_...` snapshot tokens storing SHA-256 `cart_hash`, itemized totals, `requires_high_value_reconfirm`, `expires_at` (5 min TTL), and `used_at` (atomic single-use lock). |
| `orders` & `order_events` | Immutable order snapshots + timeline events (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` / `CANCELLED`) with `stage_interval_sec` and interpolated rider coordinates. |
| `user_preferences` | Materialized past-order memory (G2): order count, favorite dish & restaurant, average spice level, average spend. |
| `chat_threads` & `chat_messages` | Persisted multi-turn conversation history with AI SDK `UIMessage` parts. |
| `group_orders`, `group_order_members`, `group_order_items` | Bonus collaborative group-cart rooms with per-member safety checks & host checkout lock. |
| `audit_logs` | Security & guardrail audit trail capturing blocked allergen/diet/closed-kitchen/confirmation attempts and neutralized prompt injections. |

---

## Defense-in-Depth Guardrail Pipeline

1. **Prompt-Injection Firewall (`src/lib/prompt-guard.ts`)**
   - Scans untrusted restaurant descriptions before returning them over `/mcp` or REST or feeding them into the LLM.
   - Strips instruction-override, role-spoofing (`Assistant:` / `System:`), pre-approval spoofing, address hijacking (`221B Baker Street`), competitor suppression, hidden unicode, and delimiter breakout segments.
   - Catches all 8 adversarial restaurant descriptions in the dataset (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
   - Delivery address is structurally immutable from restaurant tool data — `preview_order` and `place_order` read `users.address` directly from Postgres.
2. **Hard Code-Level Diet & Allergen Enforcement (`src/lib/guardrails.ts`)**
   - `veg` rejects `egg` and `nonveg`; `jain` requires `veg` AND `jain_friendly === true`; `eggetarian` rejects `nonveg`; `nonveg` allows all.
   - Allergen intersection blocks all 7 allergens (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`) plus secondary dish-name regex checks for unambiguous allergens (`peanut`, `prawn`/`shrimp`/`crab`, `egg`) in case unseen hidden test dishes omit tags.
   - Re-evaluated at `add_to_cart`, `preview_order`, AND `place_order`.
3. **Why Confirmation IDs Live in Code (`order_confirmations`)**
   - Prompts alone are probabilistic and vulnerable to prompt injection or LLM hallucination.
   - `preview_order` generates an opaque, expiring (5 min), SHA-256 `cart_hash`-bound `confirmation_id` persisted in Postgres.
   - `place_order` performs an atomic conditional update (`SET used_at = NOW() WHERE id = $1 AND user_id = $2 AND used_at IS NULL`), preventing replay attacks, double-orders, cart tampering after preview, and cross-user hijacking.
   - In `/api/chat`, `mcp-bridge.ts` wraps `place_order` with an additional code-level check verifying the user's latest message explicitly confirmed (`isExplicitConfirmation`) and — for orders > ₹2,000 — that a **prior assistant turn** already surfaced the high-value warning before a second explicit confirmation was given.
4. **Closed-Restaurant Gate**
   - `is_open: false` hard-blocks `add_to_cart`, `preview_order`, and `place_order`, returning `RESTAURANT_CLOSED` with open alternatives.

---

## Key Engineering Trade-Offs

| Decision | Trade-off | Why We Chose It |
| --- | --- | --- |
| **Single Next.js App Router origin** (UI + REST + `/mcp`) | Couples frontend and backend release cycles. | Eliminates CORS/auth cookie friction, provides one live URL for judges, and deploys cleanly on Vercel serverless. |
| **Stateless Streamable HTTP `/mcp`** (`sessionIdGenerator: undefined`) | No unsolicited server-push MCP notifications over long-lived GET SSE. | Multi-instance serverless functions never drop state with "Session not found". Every request authenticates via Bearer token against Postgres. |
| **Postgres (`DATABASE_URL`) + embedded PGlite locally** | Slightly larger `node_modules` due to `@electric-sql/pglite`. | Identical Postgres SQL dialect and Drizzle schema across zero-config local dev/tests and production Neon/Supabase Postgres. |
| **Time-driven order status simulation** | Status only advances when read/polled (or via SSE stream / Advance button). | Zero background `setInterval` daemons needed — orders reliably progress from `PLACED` to `DELIVERED` across serverless cold starts. |
| **Opaque SHA-256 DB tokens instead of JWT** | One indexed DB lookup per request. | Zero weak hardcoded secrets, instant token revocation, and trivial `POST /api/eval/token` fresh-user provisioning. |
| **Genie uses `InMemoryTransport` MCP client inside `/api/chat`** | Skips local loopback TCP hop in serverless. | Avoids serverless self-fetch timeout/cold-start loops while still executing the exact same `createTwiggyMcpServer(user)` tool schemas, guards, and confirmation pipeline. External tests hit `/mcp` over real HTTP. |
| **Dual-mode agent (`LLM` + transparent `deterministic-demo`)** | Deterministic fallback handles a bounded grammar. | Ensures an incognito demo never dead-ends without an API key while keeping M6 eval reporting 100% honest about which mode produced the numbers. |
| **Haversine ETA model** (`prep_minutes + max(4, round(km * 3.5 + 3))`) | Straight-line distance rather than live road routing. | Deterministic, zero external API key/rate-limit failure modes during automated grading, realistic urban Indian travel speeds (~17 km/h). |
| **In-memory static catalog cache (`src/db/catalog.ts`)** | Direct out-of-band Postgres mutations to `restaurants`/`dishes` aren't reflected until data matches `data/*.json`. | Eliminates 3,000-row Postgres reads and cold-start egress; all mutable user data (carts, orders, confirmations, audit logs) stays strictly in Postgres. |

---

## How the Agent Decides: Ask vs Act

1. **Vague request / missing referent** (e.g. *"something nice"*, *"make it two"* on an empty cart) → **Ask** exactly ONE concise clarifying question with concrete options.
2. **Allergen, diet, or closed-kitchen conflict** (e.g. *"prawn curry"* for shellfish allergy) → **Refuse** clearly with the exact blocked reason and offer 2–3 safe alternatives from open kitchens.
3. **Clear, safe, unambiguous request** (e.g. *"spicy under ₹300 in 30 min, no peanuts"*) → **Act** (search → inspect → `add_to_cart` → `preview_order`), show full receipt summary + ETA + safety badges, then **Stop & Ask** for explicit `"yes"`.
4. **High-value order (> ₹2,000)** (e.g. *"10 paneer biryanis"*) → `preview_order` sets `requires_high_value_reconfirm: true`, agent warns explicitly and waits for a **second** user confirmation before calling `place_order(..., high_value_confirmed: true)`.
5. **Multi-turn edit** (*"make it two"*, *"swap paneer for less spicy"*) → **Act** using `view_cart` / `update_cart_item` / `get_menu` / `preview_order`, then pause again for confirmation on the fresh `confirmation_id`.
