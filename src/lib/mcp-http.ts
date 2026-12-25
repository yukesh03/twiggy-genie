import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createTwiggyMcpServer } from "@/mcp/server";
import { getUserByToken } from "@/lib/auth";
import { extractBearerToken } from "@/lib/utils";
import type { UserProfile } from "@/lib/types";

export const MCP_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, HEAD, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, mcp-session-id, Last-Event-ID, mcp-protocol-version",
  "Access-Control-Expose-Headers": "mcp-session-id, WWW-Authenticate",
};

export function getPublicOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const forwardedHost = req.headers.get("x-forwarded-host");
  const forwardedProto = req.headers.get("x-forwarded-proto") || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`.replace(/\/$/, "");
  }
  const url = new URL(req.url);
  if (
    url.hostname !== "127.0.0.1" &&
    url.hostname !== "localhost" &&
    url.hostname !== "0.0.0.0"
  ) {
    return url.origin;
  }
  return (configured || url.origin).replace(/\/$/, "");
}

function unauthorizedMcpResponse(req: Request, message: string) {
  const origin = getPublicOrigin(req);
  const resourceMetadata = `${origin}/.well-known/oauth-protected-resource`;
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32001, message },
      id: null,
    }),
    {
      status: 401,
      headers: {
        ...MCP_CORS_HEADERS,
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer realm="twiggy-genie-mcp", resource_metadata="${resourceMetadata}"`,
      },
    }
  );
}

/**
 * Resolves the bearer token from:
 * 1) Standard `Authorization: Bearer <token>` header (automated evals / OAuth / config)
 * 2) URL path token `/mcp/<token>` (zero-config paste-a-link connectors)
 * 3) Query param `/mcp?token=<token>` (fallback for clients that only accept a URL)
 */
export function resolveMcpToken(req: Request, pathToken?: string): string | null {
  const bearer = extractBearerToken(req.headers.get("authorization"));
  if (bearer) return bearer;
  if (pathToken && pathToken.trim().length > 0) {
    return decodeURIComponent(pathToken.trim());
  }
  const url = new URL(req.url);
  const queryToken = url.searchParams.get("token") || url.searchParams.get("api_key");
  if (queryToken && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  return null;
}

/**
 * Ensures older/minimal MCP clients (like curl, Cursor, or simple HTTP scripts)
 * that omit `text/event-stream` or `application/json` in the `Accept` header
 * don't hit a spurious `406 Not Acceptable` from Streamable HTTP validation.
 */
async function buildCompatibleMcpRequest(req: Request): Promise<Request> {
  const headers = new Headers(req.headers);
  const accept = (headers.get("accept") || "").toLowerCase();
  if (
    !accept.includes("application/json") ||
    !accept.includes("text/event-stream")
  ) {
    headers.set("accept", "application/json, text/event-stream");
  }
  if (req.method === "POST" && !headers.get("content-type")?.includes("json")) {
    headers.set("content-type", "application/json");
  }
  const body =
    req.method === "GET" || req.method === "HEAD" || req.method === "DELETE"
      ? undefined
      : await req.text();
  return new Request(req.url, {
    method: req.method,
    headers,
    body,
  });
}

async function authenticateMcp(
  req: Request,
  pathToken?: string
): Promise<{ user: UserProfile } | { response: Response }> {
  const token = resolveMcpToken(req, pathToken);
  if (!token) {
    return {
      response: unauthorizedMcpResponse(
        req,
        "Authentication required. Paste your personal /mcp/<token> link, connect via OAuth, or send Authorization: Bearer <token> (mint via POST /api/eval/token)."
      ),
    };
  }
  const user = await getUserByToken(token);
  if (!user) {
    return {
      response: unauthorizedMcpResponse(
        req,
        "Invalid or expired MCP token. Generate a fresh link or token from /mcp-console or POST /api/eval/token."
      ),
    };
  }
  return { user };
}

export async function handleMcpPost(req: Request, pathToken?: string): Promise<Response> {
  const auth = await authenticateMcp(req, pathToken);
  if ("response" in auth) return auth.response;

  const compatReq = await buildCompatibleMcpRequest(req);
  const server = createTwiggyMcpServer(auth.user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(compatReq);
    const bodyText = await response.text();
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(MCP_CORS_HEADERS)) {
      headers.set(k, v);
    }
    return new Response(bodyText, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : "MCP transport error",
        },
        id: null,
      }),
      {
        status: 500,
        headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function handleMcpGet(req: Request, pathToken?: string): Promise<Response> {
  const auth = await authenticateMcp(req, pathToken);
  if ("response" in auth) return auth.response;

  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/event-stream") && !accept.includes("application/json")) {
    // Stateless Streamable HTTP server does not keep unsolicited GET SSE streams open.
    return new Response(null, {
      status: 405,
      headers: { ...MCP_CORS_HEADERS, Allow: "POST, GET, HEAD, OPTIONS" },
    });
  }

  return new Response(
    JSON.stringify({
      name: "twiggy-genie-mcp",
      version: "1.0.0",
      transport: "streamable-http",
      stateless: true,
      oauth_protected_resource: `${getPublicOrigin(req)}/.well-known/oauth-protected-resource`,
      authenticated_user: {
        id: auth.user.id,
        name: auth.user.name,
        city: auth.user.city,
        diet: auth.user.diet,
        allergens: auth.user.allergens,
      },
      tools: [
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
        "search_dishes",
        "update_cart_item",
        "get_order_history",
        "get_suggestions",
        "get_profile",
      ],
    }),
    {
      status: 200,
      headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
    }
  );
}

export function handleMcpDelete(): Response {
  return new Response(null, {
    status: 405,
    headers: { ...MCP_CORS_HEADERS, Allow: "POST, GET, HEAD, OPTIONS" },
  });
}

export function handleMcpOptions(): Response {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export function handleMcpHead(): Response {
  return new Response(null, { status: 200, headers: MCP_CORS_HEADERS });
}
