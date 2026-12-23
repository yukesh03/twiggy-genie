import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createTwiggyMcpServer } from "@/mcp/server";
import { getUserByToken } from "@/lib/auth";
import { extractBearerToken } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function corsHeaders(extra?: Record<string, string>) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, mcp-session-id, Last-Event-ID, mcp-protocol-version",
    "Access-Control-Expose-Headers": "mcp-session-id, WWW-Authenticate",
    ...extra,
  };
}

function unauthorizedResponse(message: string) {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32001, message },
      id: null,
    }),
    {
      status: 401,
      headers: corsHeaders({
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="twiggy-genie-mcp"',
      }),
    }
  );
}

async function handleMcpRequest(req: Request): Promise<Response> {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return unauthorizedResponse(
      "Missing Authorization: Bearer <token>. Create a test token via POST /api/eval/token."
    );
  }

  const user = await getUserByToken(token);
  if (!user) {
    return unauthorizedResponse(
      "Invalid or expired bearer token. Request a fresh token via POST /api/eval/token."
    );
  }

  // Stateless per-request Streamable HTTP transport so serverless deployments
  // across multiple instances never lose session affinity.
  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    const bodyText = await response.text();
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(corsHeaders())) {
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
        headers: corsHeaders({ "Content-Type": "application/json" }),
      }
    );
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function POST(req: Request) {
  return handleMcpRequest(req);
}

export async function GET(req: Request) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return unauthorizedResponse(
      "Twiggy Genie MCP Server (Streamable HTTP). Send POST /mcp with Authorization: Bearer <token>."
    );
  }
  const user = await getUserByToken(token);
  if (!user) {
    return unauthorizedResponse("Invalid or expired bearer token.");
  }
  // Stateless HTTP servers return 405 Method Not Allowed for unsolicited SSE GET streams
  // per MCP Streamable HTTP spec, while advertising server health on JSON Accept.
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/event-stream")) {
    return new Response(null, {
      status: 405,
      headers: corsHeaders({ Allow: "POST, OPTIONS" }),
    });
  }
  return new Response(
    JSON.stringify({
      name: "twiggy-genie-mcp",
      version: "1.0.0",
      transport: "streamable-http",
      stateless: true,
      authenticated_user: { id: user.id, city: user.city, diet: user.diet },
      tools: [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
        "search_dishes",
        "update_cart_item",
        "get_order_history",
        "get_suggestions",
        "get_profile",
      ],
    }),
    {
      status: 200,
      headers: corsHeaders({ "Content-Type": "application/json" }),
    }
  );
}

export async function DELETE() {
  return new Response(null, {
    status: 405,
    headers: corsHeaders({ Allow: "POST, OPTIONS" }),
  });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}
