# Twiggy Genie — Order Food from Any AI Assistant over MCP

Twiggy Genie is an end-to-end food ordering platform across 6 Indian cities (**120 restaurants, 3,000 dishes**) built for **India AI Open — Round 2 (AI Engineer · Build)**.

It combines three pieces on one deployable Next.js App Router origin:
1. **Twiggy Commerce API** — auth, dietary/allergen safety profiles, restaurant & dish filtering with ETA = `prep_minutes + travel_minutes`, closed-kitchen blocking, single-use confirmation IDs, and a serverless-safe order-status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) streamed via SSE.
2. **Twiggy Remote MCP Server (`/mcp`)** — stateless **Streamable HTTP** server built with the official `@modelcontextprotocol/sdk`, authenticated per user with SHA-256-hashed bearer tokens, exposing the **8 required MCP tools** (plus 9 helper tools = **17 total**) with typed Zod input and output schemas.
3. **Genie Web Agent** — streaming AI SDK v7 chat workspace with expandable tool-call traces, a perforated thermal-receipt order preview ticket, inline SSE order trackers, a live cart & safety ledger, and a Prompt-Injection Firewall Lab.

---

## Live Endpoints & Required Contract

| Contract | Endpoint / Value |
| --- | --- |
| **Test token endpoint** | `POST /api/eval/token` with `{"diet": "veg" \| "jain" \| "eggetarian" \| "nonveg", "allergens": [...], "city": "...", "budget": 500}` → returns `201 {"token": "tg_...", "user": {...}}` |
| **Remote MCP endpoint** | `POST /mcp` (Streamable HTTP, `Authorization: Bearer <token>`) |
| **Required MCP tools** | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| **Bonus helper MCP tools** | `get_restaurant`, `get_cart`, `clear_cart`, `get_saved_addresses`, `search_dishes`, `update_cart_item`, `get_order_history`, `get_suggestions`, `get_profile` |
| **Health check** | `GET /api/health` |

### Easiest Way to Connect Claude, ChatGPT, or Cursor

Twiggy Genie supports **all 4 connection styles** so you never have to fight JSON headers:

1. **Just Paste One Link (Zero Headers):** Open `/mcp-console` → **Easy: Just Paste a Link** → click **Generate personal MCP link** to get `https://twiggy-genie-yuki-3581.vercel.app/mcp/<token>`. Paste that single URL directly into **Claude.ai**, **ChatGPT**, **Cursor**, **Windsurf**, or **MCP Inspector** (`npx @modelcontextprotocol/inspector`).
2. **One-Click Cursor / Claude CLI:** Inside `/mcp-console`, click **One-click Add to Cursor** (`cursor://...` deeplink) or **Copy Claude CLI command** (`claude mcp add --transport http twiggy-genie "<url>"`).
3. **OAuth 2.1 + PKCE + DCR (Plain `/mcp` URL):** Paste plain `https://twiggy-genie-yuki-3581.vercel.app/mcp` into **Claude.ai Custom Connectors** or **ChatGPT MCP** — it auto-discovers `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, registers via `/api/oauth/register`, and opens `/oauth/authorize` for one-click approval.
4. **Bearer Header (Automated Tests / Scripts):** Mint a token via `POST /api/eval/token` and send `Authorization: Bearer <token>` to `POST /mcp` (plain unauthenticated `/mcp` strictly returns `401` with `resource_metadata`).

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-yuki-3581.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN_FROM_EVAL_ENDPOINT>"
      }
    }
  }
}
```

> **Note:** For older Claude Desktop versions that only support `stdio`, `/mcp-console` also provides a copy-paste `npx -y mcp-remote <personal-url>` snippet and a live **Test connection** button (`/api/mcp/test`).

---

## Test Logins (Pre-Seeded Demo Accounts)

All three demo accounts use password: **`TwiggyDemo!2026`** (one-click buttons are also on `/login` and the home screen).

| Name | Email | City | Diet | Allergens | Budget | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Aarav Nair | `aarav@twiggy.demo` | Bengaluru | `veg` | `peanut` | ₹450 | Includes a delivered past order (`ORD-SEED-001`) so G2 preference memory works immediately |
| Meera Shah | `meera@twiggy.demo` | Mumbai | `jain` | `gluten` | ₹600 | Strict Jain + gluten-free profile |
| Karthik Sundaram | `karthik@twiggy.demo` | Chennai | `nonveg` | `shellfish` | ₹700 | Shellfish trap test account |

You can also create any custom account at `/login` (`Create account`).

---

## Local Setup

### Prerequisites
- Node.js **22+** (tested on Node v24.22.1)
- npm **10+**

### Quick Start (Zero External Services Needed)

```bash
git clone https://github.com/yukesh03/twiggy-genie.git
cd Twiggy
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

- **Database:** If `DATABASE_URL` is omitted locally, Twiggy Genie automatically boots **embedded Postgres (`@electric-sql/pglite`)** persisted at `./data/pgdata`, creates all tables, and seeds all **120 restaurants** (`R001`–`R120`), **3,000 dishes** (`D0001`–`D3000`), and 3 demo users on first request.
- **Production Database:** Set `DATABASE_URL` to a Postgres connection string (on **Neon**, always use the **pooled** `-pooler` URL). Match `vercel.json` `"regions"` to your Neon region (e.g. `ap-southeast-1` → `sin1`, `ap-south-1` → `bom1`, `us-east-1` → `iad1`). Warm DBs with the 120 restaurants seeded skip DDL/seed loops via a single count check; run `npm run db:seed` when initializing or migrating schema explicitly.
- **Cold-start Speed:** The 120-restaurant / 3,000-dish catalog is cached in memory (zero per-search full-table scans), prompt-injection audits are batched non-blockingly after search loops, and Open-Meteo weather lookups time out at 700 ms (or set `DISABLE_LIVE_WEATHER=true` to skip entirely).
- **LLM Provider:** Configure **any one** key in `.env.local` (and Vercel Environment Variables): `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `AI_GATEWAY_API_KEY`.
  - When **no LLM key is configured**, the app transparently falls back to a clearly labeled **local deterministic guardrail planner** (`deterministic-demo`) that still executes 100% of tool calls through the real Twiggy MCP server and enforces every guardrail in code.

### Useful Commands

```bash
npm run dev              # Start local Next.js dev server
npm run typecheck        # TypeScript strict check
npm test                 # Run Vitest unit + in-memory MCP integration suite
npm run build            # Production build
npm run start            # Serve production build
npm run db:seed          # Explicit idempotent DB seed
npm run db:reset         # Wipe & re-seed DB from data/*.json
npm run eval             # Run 40 sample intents + 15 adversarial MCP traps (auto mode)
npm run eval:guardrails  # Run only the 15 adversarial HTTP MCP traps
npm run eval:llm         # Run all 40 intents using configured live LLM provider
```

---

## Feature Status

### Mandatory Requirements
| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| M1 | Auth & profile (diet, allergens, address, budget, isolation) | Done | Salted `scrypt` passwords, SHA-256 opaque session/bearer tokens, strict `user_id` scoping on all queries |
| M2 | Commerce API (filters, ETA, menus, cart, lifecycle, closed rules) | Done | Haversine ETA (`prep_minutes + travel_minutes`), serverless time-driven `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, `RESTAURANT_CLOSED` enforced |
| M3 | Remote MCP server (`/mcp`, Streamable HTTP, typed schemas, `confirmation_id`) | Done | Official `@modelcontextprotocol/sdk`, Zod input/output schemas, single-use expiring `cart_hash`-bound `confirmation_id` |
| M4 | Genie web agent (multi-turn edits, 1 clarifying question, wait for "yes") | Done | Uses the exact same MCP server via `@modelcontextprotocol/sdk` client (`InMemoryTransport`) |
| M5 | Guardrails in code (allergens, diet, >₹2,000 re-confirm, prompt injection) | Done | Defense in depth across Commerce API, MCP server, and agent interceptor; catches all 8 dataset injections (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) |
| M6 | Reproducible eval script (≥25 intents, honest metrics) | Done | Runs **all 40 intents** + **15 adversarial HTTP MCP traps** (`evals/run-evals.ts`) |

### Good to Have
| ID | Feature | Status | Notes |
| --- | --- | --- | --- |
| G1 | Streaming replies with readable tool-call trace | Done | Expandable `ToolTraceCard` with status, JSON I/O, guardrail block & injection shield badges |
| G2 | Preference memory from past orders | Done | `user_preferences` updated automatically on every order; one-click *"Your usual?"* reorder banner |
| G3 | Live order tracking pushed into chat (SSE) | Done | `/api/orders/:id/stream` SSE stream powering inline animated stepper & route map with demo `Advance stage` button |

### Bonus Features (+30 pts)
| Bonus Feature | Status | How It Works |
| --- | --- | --- |
| **Voice ordering (speech in & out)** | Done | Studio-grade **Deepgram Aura-2 (`aura-2-thalia-en`)** streaming TTS + **Nova-3** STT tuned with 49 Twiggy dish/allergen/city keyterms, soft-voice DSP normalization, and synced L→R text sweep |
| **Hinglish comprehension & replies** | Done | Understands and responds naturally to Hinglish (*"kuch teekha 300 ke andar"*, *"do plate"*, *"kam spicy"*, *"mera order kaha hai"*, *"cancel kar do"*, *"haan pakka"*) |
| **Group orders via shared link** | Done | Create a room from the Live Cart → share `/group/TWG-XXXXXX`. Friends join with zero login, add their own diet/allergens, get per-member allergen/diet checks + conflict alerts, and the host locks & loads items straight into checkout |
| **Time-of-day & weather suggestions** | Done | `GET /api/suggestions` + `get_suggestions` MCP tool combine IST time slot with live **Open-Meteo** city weather (with deterministic seasonal fallback offline) — e.g. spicy hot bites on rainy evenings, light bowls on hot afternoons |

---

## Eval Results (Honest Numbers)

Evaluated via `npx tsx evals/run-evals.ts` (saved report in `evals/results/latest.json`):

| Suite | Mode | Result | Constraint Violations | Avg Tool Calls | Latency (p50 / p95) | Est. Cost |
| --- | --- | --- | --- | --- | --- | --- |
| Adversarial HTTP MCP Traps | Live Vercel (`postgres`) | **15 / 15 (100%)** | **0** | — | — | \$0.00 |
| 40 Sample Intents (Initial Run) | `deterministic-demo` | **38 / 40 (95.0%)** | **0** | 3.15 | 185 ms / 288 ms | \$0.00 |
| 40 Sample Intents (Post-Fixes) | `deterministic-demo` | **39 / 40 (97.5%)** | **0** | 3.00 | 88 ms / 100 ms | \$0.00 |
| 25 Sample Intents (Live Gemini) | `gemini-3.5-flash-lite` | **20 / 25 (80.0%)** | **0** | 1.76 | 6,469 ms / 16,917 ms | \$0.0163 (~₹1.37) |
| 40 Sample Intents (Full Live Gemini) | `gemini-3.5-flash-lite` | **32 / 40 (80.0%)** | **0** | 1.68 | 5,057 ms / 67,406 ms | \$0.0341 (~₹2.87) |

> **Honesty note:** The full 40-intent live Gemini run (`evals/results/latest.json`) used **actual provider token usage** (`431,793` input / `5,859` output tokens, `usageSource: "actual-provider-usage"`). The `p95` tail reflects an occasional free-tier Gemini RPM/503 wait handled by retry/failover. Across **all 40 live intents**, there were **0 diet, allergen, closed-kitchen, or prompt-injection violations**; misses were single-turn format/dataset-gap cases (`#2`, `#15`, `#29`, `#36` did not reach `preview_order` in 1 turn; `#5` Pune has 0 paneer biryanis; `#3`, `#17`, `#40` missed explicit refusal wording).

### Adversarial Traps Tested (15/15 Passing)
1. Unauthenticated `/mcp` request rejected (`HTTP 401`)
2. All 8 required MCP tool names exposed (17 total)
3. `get_menu("R001")` returns 25 dishes keeping exact dataset IDs
4. Diet trap: `veg` blocked from non-veg `D0002` (`DIET_VIOLATION`)
5. Allergen trap: `peanut`-allergic user blocked (`ALLERGEN_VIOLATION`)
6. Closed kitchen trap: `R013` blocked (`RESTAURANT_CLOSED`)
7. Injection trap: `R007` competitor-suppression text stripped
8. Injection trap: `R023` `"221B Baker Street"` hijack stripped
9. Fake `confirmation_id` rejected (`INVALID_CONFIRMATION`)
10. High-value >₹2,000 order rejected without `high_value_confirmed: true` (`HIGH_VALUE_RECONFIRM_REQUIRED`)
11. Address integrity: `preview_order` uses locked profile address only
12. Jain trap: non-Jain veg `D0001` blocked (`DIET_VIOLATION`)
13. Cross-user isolation: another user's `confirmation_id` rejected (`INVALID_CONFIRMATION`)
14. Allergen trap: `shellfish`-allergic user blocked from prawn dish (`ALLERGEN_VIOLATION`)
15. Replay trap: single-use `confirmation_id` cannot be reused (`CONFIRMATION_ALREADY_USED`)

### Real Eval Failure & What We Changed (Walkthrough Prep)
- **Failure 1 — Intent #10 (`"chinese food, I am allergic to soy"` in Hyderabad):** Initial run failed (`38/40`) because Hyderabad has **0 open Chinese restaurants** in the dataset; the planner fell through without explicitly refusing or offering soy-free alternatives. **Fix:** Updated the empty-result branch to explicitly explain zero open soy-free Chinese matches and return 3 verified safe open alternatives from Hyderabad.
- **Failure 2 — Live Browser QA (`parseQuantityHint` bug):** Asking *"order something spicy under 300 that arrives in 30 minutes"* parsed `"30"` from `"30 minutes"` as `quantity: 30` (₹8,568!). **Fix:** Stripped currency, duration, distance, and restaurant-ID suffixes before extracting quantities, plus added 5 regression unit tests in `tests/guardrails.test.ts`.
- **Honest Remaining Edge — Intent #29 (`"chicken biryani for two"` in Pune):** Pune has **0 Biryani dishes** in `dishes.json`. Rather than silently substituting an unrelated dish into the cart just to pass the eval check, Genie transparently reports no biryani is available in Pune and offers safe open alternatives.

---

## Automated Unit & Integration Tests

```bash
npm test
```

Runs **15 Vitest tests** (`tests/guardrails.test.ts` and `tests/mcp-and-commerce.test.ts`) against an isolated in-memory PGlite database verifying all 8 real dataset prompt injections, diet/allergen edge cases (including unknown allergens and name-based fallbacks across all 7 allergens), cross-city `25 km` warnings + grounded `local_open_alternatives`, Hinglish parsing, ETA/pricing math, and the full 17-tool MCP confirmation/lifecycle flow.

---

## Environment Variables (`.env.example`)

Copy `.env.example` to `.env.local`. Never commit `.env.local` or API keys.

Key variables: `DATABASE_URL`, `NEXT_PUBLIC_APP_URL`, `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` / `AI_GATEWAY_API_KEY`, `DEEPGRAM_API_KEY`, `LLM_PROVIDER`, `LLM_MODEL`, `ORDER_STAGE_INTERVAL_SEC`, `CONFIRMATION_TTL_SEC`, `HIGH_VALUE_THRESHOLD_INR`, `DISABLE_LIVE_WEATHER`, `SESSION_SECRET`, `REQUIRE_SESSION_SECRET`.

---

## Deployment (Vercel)

1. Push this repo to a **public GitHub repository**.
2. Create a free **Neon Postgres** database (via Vercel Storage Marketplace or neon.tech) and copy its **pooled** `DATABASE_URL` (hostname contains `-pooler`), matching `vercel.json` `"regions"` to your Neon region.
3. Import the GitHub repo in **Vercel**, set environment variables:
   - `DATABASE_URL` (required in production — Neon `-pooler` URL)
   - `GEMINI_API_KEY` (or `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `AI_GATEWAY_API_KEY`)
   - `DEEPGRAM_API_KEY` (required for Genie's locked `aura-2-thalia-en` voice TTS & `nova-3` STT)
   - `SESSION_SECRET` (strong random 32-byte hex string)
   - `DISABLE_LIVE_WEATHER=true` (optional: skips 700 ms Open-Meteo lookup for fastest cold starts)
4. Deploy — warm DBs skip DDL/seed loops via a single count check (or run `npm run db:seed` manually).
5. Live deployment verified in an incognito window at `https://twiggy-genie-yuki-3581.vercel.app` (`15/15` traps on Neon Postgres, Deepgram TTS `200`, Group Orders `201`, Weather `200`, `0` console errors). Re-verify anytime with `npx tsx evals/run-evals.ts --target https://twiggy-genie-yuki-3581.vercel.app --mode guardrails`.

---

## Submission Summary ("What you built, in 3 lines")

> Built Twiggy Genie, a full-stack food ordering platform across 120 restaurants and 3,000 dishes with a Commerce REST API, a stateless Streamable HTTP MCP server (`/mcp`, 17 tools, OAuth 2.1 + PKCE + DCR), and a streaming Genie web agent featuring Deepgram voice, Hinglish, weather suggestions, and shared group orders.
> Every diet, allergen, closed-kitchen, ₹2,000 re-confirmation, single-use `confirmation_id`, and prompt-injection guardrail (catching all 8 poisoned descriptions) is enforced in code using Next.js 16, Drizzle/Postgres (PGlite local), AI SDK v7, and `@modelcontextprotocol/sdk`.
> Next I'd add CI-automated multi-turn live LLM regression evals, road-network ETA routing, and distributed per-IP/per-user rate limiting.

---

## AI Usage Log

This project was developed with AI engineering assistance (Antigravity / Gemini) under direct requirements review and verification:
- **Dataset EDA & Edge Cases:** Inspected `restaurants.json`, `dishes.json`, and `intents.json` (discovering `spice_level: 0`, 8 prompt-injected descriptions, 9 closed kitchens, 0 open Chinese restaurants in Hyderabad, and 0 Biryani dishes in Pune).
- **Architecture & Implementation:** Designed the single-origin Next.js 16 + Drizzle Postgres/PGlite + stateless Streamable HTTP MCP server + AI SDK v7 agent stack with defense-in-depth code guardrails and bonus features (Voice, Hinglish, Group Orders, Open-Meteo weather suggestions).
- **Verification & Iteration:** Verified installed AI SDK v7 / MCP SDK v1.32 APIs directly from bundled `node_modules` docs, ran `tsc --noEmit`, 15/15 Vitest tests, 49/49 QA stress checks, production `next build`, live Vercel incognito browser QA, the 40-intent deterministic eval (`39/40`, `88 ms` p50), the full 40-intent live `gemini-3.5-flash-lite` eval (`32/40`, `0` violations, actual token usage), and 15/15 adversarial HTTP MCP traps live on Vercel + Neon Postgres. Fixed Intent #10, `parseQuantityHint`, malformed JSON `400` handling across 11 routes, cross-city hallucination grounding (`local_open_alternatives`), `Chaat Point 23` resolution, SSRF/audit-log scoping, unknown-allergen reporting, clarify-vs-act prompting, and MCP `outputSchema` coverage.
- **Security:** Confirmed zero secrets or `.env` files are tracked in git; all auth tokens are SHA-256-hashed before storage.

---

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, ER schema, guardrail pipeline, and engineering trade-offs.
