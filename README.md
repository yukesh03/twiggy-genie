# Twiggy Genie

End-to-end food ordering across **6 cities, 120 restaurants, and 3,000 dishes** over **MCP** (India AI Open Round 2 · AI Engineer · Build).

- **Live App:** https://twiggy-genie-yuki-3581.vercel.app
- **MCP Endpoint:** `https://twiggy-genie-yuki-3581.vercel.app/mcp` *(Streamable HTTP)*
- **GitHub:** https://github.com/yukesh03/twiggy-genie
- **Architecture:** [ARCHITECTURE.md](./ARCHITECTURE.md)

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Web & UI** | Next.js `16.5` (App Router), React `19.3`, TypeScript `5.9`, Tailwind CSS `4.3`, `lucide-react`, `framer-motion` |
| **Database** | PostgreSQL (**Neon** `-pooler` in prod) / embedded **`@electric-sql/pglite`** locally, Drizzle ORM `0.45`, in-memory catalog cache |
| **MCP & Auth** | `@modelcontextprotocol/sdk` `1.32` (Streamable HTTP), Zod `4.6`, OAuth 2.1 + PKCE + DCR, `scrypt` + SHA-256 opaque bearer tokens |
| **AI Agent** | Vercel AI SDK `7.1`, Gemini `gemini-3.5-flash-lite` *(1× retry + `3.1-flash-lite` / `3-flash-preview` failover)*; supports Groq, OpenRouter, OpenAI, AI Gateway, and local `deterministic-demo` fallback |
| **Bonus** | Deepgram Aura-2 (`aura-2-thalia-en`) TTS & Nova-3 STT, Hinglish parser, Shared Group Orders, Open-Meteo weather suggestions, SSE live order tracking |
| **Testing & Hosting** | Vitest `5.1`, `tsx` eval harness (`evals/run-evals.ts`), Vercel (`sin1`) |

---

## Required Contract & MCP Tools

| Contract | Details |
| --- | --- |
| **Eval Token** | `POST /api/eval/token` with `{"diet":"veg"\|"jain"\|"eggetarian"\|"nonveg","allergens":[...],"city":"...","budget":500}` → `201 {"token":"tg_..."}` |
| **Remote MCP** | `POST /mcp` (`Authorization: Bearer <token>`) — unauthenticated returns `401` |
| **Health Check** | `GET /api/health` |
| **8 Required Tools** | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| **9 Helper Tools** | `get_restaurant`, `get_cart`, `clear_cart`, `get_saved_addresses`, `search_dishes`, `update_cart_item`, `get_order_history`, `get_suggestions`, `get_profile` |

All tools use typed Zod input/output schemas (17 total). Unblocked cross-city / `> 25 km` kitchens attach a warning + real `local_open_alternatives`.

### Connect an MCP Client
- **One-link URL (no headers):** Generate `/mcp/<token>` in `/mcp-console` and paste into Claude.ai, ChatGPT, Cursor, Windsurf, or `npx @modelcontextprotocol/inspector`.
- **OAuth 2.1 + PKCE + DCR:** Paste plain `https://twiggy-genie-yuki-3581.vercel.app/mcp` into Claude.ai or ChatGPT Connectors.
- **Cursor / Claude CLI:** One-click deeplink & `claude mcp add` command in `/mcp-console` (plus `npx -y mcp-remote` bridge for older Claude Desktop builds).
- **Bearer header (tests / scripts):**

```bash
curl -X POST https://twiggy-genie-yuki-3581.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-yuki-3581.vercel.app/mcp",
      "headers": { "Authorization": "Bearer <TOKEN>" }
    }
  }
}
```

---

## Feature Status

| ID | Feature | Status |
| --- | --- | --- |
| **M1** | Auth & profile (`diet`, `allergens`, `address`, `budget`, per-user isolation) | ✅ Done |
| **M2** | Commerce API (filters, `ETA = prep + travel`, lifecycle, closed-kitchen rules) | ✅ Done |
| **M3** | Remote MCP server (`/mcp`, typed schemas, single-use `confirmation_id`) | ✅ Done |
| **M4** | Genie agent (multi-turn edits, 1 clarifying question, wait for `"yes"`) | ✅ Done |
| **M5** | Code guardrails (7 allergens + name fallback, diet, `> ₹2,000`, 8/8 injections, locked address) | ✅ Done |
| **M6** | Reproducible eval script (`evals/run-evals.ts`, 40 intents + 15 MCP traps) | ✅ Done |
| **G1** | Streaming chat with expandable tool-call trace | ✅ Done |
| **G2** | Past-order preference memory (*"your usual?"*) | ✅ Done |
| **G3** | Live order tracking pushed via SSE (`/api/orders/:id/stream`) | ✅ Done |
| **Bonus** | Deepgram voice (in & out), Hinglish, Group Orders (`/group/[code]`), Open-Meteo weather picks | ✅ Live |

---

## Test Logins

Password for all demo accounts: **`TwiggyDemo!2026`** *(one-click buttons on `/login` and `/`)*.

| Name | Email | City | Diet | Allergens | Budget |
| --- | --- | --- | --- | --- | --- |
| Aarav Nair | `aarav@twiggy.demo` | Bengaluru | `veg` | `peanut` | ₹450 |
| Meera Shah | `meera@twiggy.demo` | Mumbai | `jain` | `gluten` | ₹600 |
| Karthik Sundaram | `karthik@twiggy.demo` | Chennai | `nonveg` | `shellfish` | ₹700 |

---

## Local Setup & Commands

Requires **Node.js 22+**.

```bash
git clone https://github.com/yukesh03/twiggy-genie.git
cd Twiggy
npm install
cp .env.example .env.local
npm run dev
```

Without `DATABASE_URL`, local dev uses embedded Postgres (`@electric-sql/pglite` at `./data/pgdata`) and auto-seeds all 120 restaurants, 3,000 dishes, and demo logins.

**Key `.env.example` variables:** `DATABASE_URL` *(Neon `-pooler` URL in prod)*, `NEXT_PUBLIC_APP_URL`, `GEMINI_API_KEY` *(or `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` / `AI_GATEWAY_API_KEY`)*, `DEEPGRAM_API_KEY`, `SESSION_SECRET`, `DISABLE_LIVE_WEATHER`.

```bash
npm run typecheck        # TypeScript check
npm test                 # 15 Vitest unit + MCP tests
npm run build            # Production build
npm run db:seed          # Idempotent DB seed (--reset via npm run db:reset)
npm run eval             # 40 intents + 15 MCP traps (auto mode)
npm run eval:guardrails  # 15 HTTP MCP traps only
npm run eval:llm         # All 40 intents on live LLM
```

---

## Eval Results

Saved report: [`evals/results/latest.json`](./evals/results/latest.json)

| Suite | Mode | Result | Violations | Avg Tools | Latency (p50 / p95) | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| Adversarial MCP Traps | Live Vercel (`postgres`) | **15 / 15** | **0** | — | — | \$0.00 |
| 40 Sample Intents | `deterministic-demo` | **39 / 40 (97.5%)** | **0** | 3.00 | `88 ms / 100 ms` | \$0.00 |
| 40 Sample Intents | `gemini-3.5-flash-lite` | **32 / 40 (80.0%)** | **0** | 1.68 | `5,057 ms / 67,406 ms` | \$0.0341 (~₹2.87) |

- Live Gemini token usage is actual provider data (`431,793` input / `5,859` output tokens). The `p95` tail reflects an occasional free-tier `503`/RPM retry.
- **0** diet, allergen, closed-kitchen, or prompt-injection violations across all 40 live intents, 40 deterministic intents, and 15 live MCP traps. Dataset gaps: Hyderabad has `0` open Chinese kitchens; Bengaluru and Pune have `0` Biryani dishes.
- Key fixes from evals/QA: Intent `#10` refusal with safe alternatives, `parseQuantityHint` duration/price bug, `readJsonBody()` `400` validation across 11 routes, and grounded `local_open_alternatives` for cross-city kitchens.

---

## AI Usage Log

Built with AI assistance (Antigravity / Gemini) under direct review and testing:
- Audited dataset edge cases (`spice_level: 0`, 9 closed kitchens, 8 prompt-injected descriptions, gluten-free `Bhel Puri`, city cuisine gaps).
- Implemented the Next.js 16 + Drizzle/Postgres + stateless Streamable HTTP MCP + OAuth 2.1/PKCE/DCR + AI SDK v7 stack, Deepgram voice, catalog cache, Gemini `503` failover, and code-level guardrails.
- Verified with `tsc --noEmit`, `15/15` Vitest, `49/49` QA checks, `next build`, live Vercel incognito browser check, `15/15` traps on Neon Postgres, `39/40` deterministic eval, and `32/40` live Gemini eval (`0` secrets in git history).
