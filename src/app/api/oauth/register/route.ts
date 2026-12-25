import { randomBytes } from "node:crypto";
import { MCP_CORS_HEADERS } from "@/lib/mcp-http";
import { isValidRedirectUri } from "@/lib/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RFC 7591 Dynamic Client Registration endpoint used automatically by
 * Claude.ai Custom Connectors, ChatGPT MCP, and Cursor OAuth.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    client_name?: string;
    redirect_uris?: string[];
    grant_types?: string[];
    response_types?: string[];
    token_endpoint_auth_method?: string;
  };

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u) => typeof u === "string" && isValidRedirectUri(u))
    : [];

  const clientId = `twiggy_client_${randomBytes(12).toString("base64url")}`;
  return new Response(
    JSON.stringify({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: body.client_name?.slice(0, 80) || "External MCP Client",
      redirect_uris: redirectUris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    {
      status: 201,
      headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
    }
  );
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}
