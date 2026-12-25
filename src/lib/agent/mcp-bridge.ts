import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { jsonSchema, tool, type ToolSet } from "ai";
import type { UserProfile } from "@/lib/types";
import { createTwiggyMcpServer } from "@/mcp/server";
import { viewCart } from "@/lib/commerce";
import {
  HIGH_VALUE_THRESHOLD_INR,
  isExplicitConfirmation,
  isHighValueReconfirmation,
} from "@/lib/guardrails";
import { logAudit } from "@/lib/audit";
import { safeJsonParse } from "@/lib/utils";

function cleanJsonSchemaForLlm(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { type: "object", properties: {} };
  }
  const src = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(src)) {
    if (
      key === "$schema" ||
      key === "$id" ||
      key === "additionalProperties" ||
      key === "$defs" ||
      key === "definitions"
    ) {
      continue;
    }
    if (key === "properties" && val && typeof val === "object" && !Array.isArray(val)) {
      const cleanProps: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(val as Record<string, unknown>)) {
        cleanProps[pk] = cleanJsonSchemaForLlm(pv);
      }
      out[key] = cleanProps;
    } else if (key === "items" && val && typeof val === "object") {
      out[key] = cleanJsonSchemaForLlm(val);
    } else {
      out[key] = val;
    }
  }
  if (!out.type && out.properties) out.type = "object";
  return out;
}

export interface McpSessionBridge {
  client: Client;
  tools: ToolSet;
  callToolJson: (
    name: string,
    args?: Record<string, unknown>
  ) => Promise<{ ok: boolean; isError: boolean; data: Record<string, unknown> }>;
  close: () => Promise<void>;
}

export interface BridgeOptions {
  /** Latest plain-text message from the user (for code-level confirmation gate) */
  lastUserText: string;
  /** Prior assistant messages in this thread (to verify >₹2,000 was shown BEFORE re-confirm) */
  priorAssistantTexts: string[];
  /** Optional bearer token & URL to force real HTTP Streamable HTTP MCP transport */
  httpEndpoint?: string;
  bearerToken?: string;
}

/**
 * Connects Genie to the exact same Twiggy MCP server used by Claude Desktop,
 * Cursor, and automated evals — via official MCP SDK Client.
 *
 * Defaults to InMemoryTransport in serverless so `/api/chat` avoids extra
 * loopback HTTP hops while executing 100% of the same MCP server schemas,
 * auth scoping, confirmation ID checks, and guardrails.
 * Supports StreamableHTTPClientTransport whenever `httpEndpoint` + `bearerToken` are set.
 */
export async function connectTwiggyMcpBridge(
  user: UserProfile,
  options: BridgeOptions
): Promise<McpSessionBridge> {
  const client = new Client(
    { name: "twiggy-genie-agent", version: "1.0.0" },
    { capabilities: {} }
  );

  let serverCleanup: (() => Promise<void>) | null = null;

  if (options.httpEndpoint && options.bearerToken) {
    const transport = new StreamableHTTPClientTransport(
      new URL(options.httpEndpoint),
      {
        requestInit: {
          headers: { Authorization: `Bearer ${options.bearerToken}` },
        },
      }
    );
    await client.connect(transport);
    serverCleanup = async () => {
      await transport.close().catch(() => {});
    };
  } else {
    const mcpServer = createTwiggyMcpServer(user);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      mcpServer.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    serverCleanup = async () => {
      await clientTransport.close().catch(() => {});
      await serverTransport.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    };
  }

  const callToolJson: McpSessionBridge["callToolJson"] = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const contentArr = Array.isArray(res.content) ? res.content : [];
    const textChunk = contentArr.find(
      (c): c is { type: "text"; text: string } =>
        c !== null && typeof c === "object" && (c as { type?: string }).type === "text"
    );
    const parsed = textChunk
      ? safeJsonParse<Record<string, unknown>>(textChunk.text, { raw: textChunk.text })
      : {};
    const structured =
      res.structuredContent && typeof res.structuredContent === "object"
        ? (res.structuredContent as Record<string, unknown>)
        : parsed;
    const isError = Boolean(res.isError);
    return {
      ok: !isError,
      isError,
      data: isError ? parsed : structured,
    };
  };

  // Code-level defense-in-depth interceptor wrapping `place_order` BEFORE MCP call.
  const verifyCanPlaceOrder = async (args: Record<string, unknown>) => {
    if (!isExplicitConfirmation(options.lastUserText)) {
      await logAudit({
        userId: user.id,
        action: "agent_place_order_intercepted",
        status: "blocked",
        reason: "NO_EXPLICIT_USER_YES",
        metadata: { lastUserText: options.lastUserText.slice(0, 120) },
      });
      return {
        blocked: true,
        payload: {
          ok: false,
          code: "CONFIRMATION_GATE_INTERCEPTOR",
          message:
            "Blocked in code: the user's latest message does NOT contain explicit confirmation ('yes', 'confirm', 'haan', 'place order'). Show the preview summary and wait for their reply.",
        },
      };
    }

    const cart = await viewCart(user);
    if (cart.pricing.total > HIGH_VALUE_THRESHOLD_INR) {
      const priorShowedHighValue = options.priorAssistantTexts.some(
        (t) =>
          t.includes("2,000") ||
          t.includes("2000") ||
          t.toLowerCase().includes("high-value") ||
          t.toLowerCase().includes("high value") ||
          t.toLowerCase().includes("re-confirm") ||
          t.toLowerCase().includes("confirm again")
      );
      if (
        !priorShowedHighValue ||
        !isHighValueReconfirmation(options.lastUserText) ||
        args.high_value_confirmed !== true
      ) {
        await logAudit({
          userId: user.id,
          action: "agent_high_value_intercepted",
          status: "blocked",
          reason: "PRIOR_HIGH_VALUE_WARNING_NOT_CONFIRMED",
          metadata: {
            total: cart.pricing.total,
            priorShowedHighValue,
            highValueConfirmedArg: args.high_value_confirmed ?? false,
          },
        });
        return {
          blocked: true,
          payload: {
            ok: false,
            code: "HIGH_VALUE_RECONFIRM_REQUIRED",
            message: `Blocked in code: order total ₹${cart.pricing.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. You must first warn the user about the >₹${HIGH_VALUE_THRESHOLD_INR} total in a message, wait for their second explicit 'yes', and then pass high_value_confirmed=true.`,
          },
        };
      }
    }

    return { blocked: false, payload: null };
  };

  const listed = await client.listTools();
  const tools: ToolSet = {};

  for (const t of listed.tools) {
    const schema = cleanJsonSchemaForLlm(t.inputSchema);
    tools[t.name] = tool({
      description: t.description ?? t.title ?? t.name,
      inputSchema: jsonSchema<Record<string, unknown>>(schema),
      execute: async (args) => {
        if (t.name === "place_order") {
          const check = await verifyCanPlaceOrder(args ?? {});
          if (check.blocked) return check.payload;
        }
        const res = await callToolJson(t.name, args ?? {});
        return res.data;
      },
    });
  }

  return {
    client,
    tools,
    callToolJson,
    close: async () => {
      await client.close().catch(() => {});
      if (serverCleanup) await serverCleanup();
    },
  };
}
