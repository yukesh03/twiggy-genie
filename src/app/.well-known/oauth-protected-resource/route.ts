import { getPublicOrigin, MCP_CORS_HEADERS } from "@/lib/mcp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const origin = getPublicOrigin(req);
  return new Response(
    JSON.stringify({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header", "query"],
      scopes_supported: ["mcp:tools", "orders:read", "orders:write"],
      resource_name: "Twiggy Genie MCP Server",
      resource_documentation: `${origin}/mcp-console`,
    }),
    {
      status: 200,
      headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
    }
  );
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}
