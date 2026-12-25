import {
  handleMcpDelete,
  handleMcpGet,
  handleMcpHead,
  handleMcpOptions,
  handleMcpPost,
} from "@/lib/mcp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Paste-a-link MCP endpoint: `/mcp/<token>`
 * Lets users paste a single self-contained URL into Claude.ai, ChatGPT,
 * Cursor, Windsurf, or MCP Inspector with zero custom JSON headers.
 * Plain `/mcp` still requires `Authorization: Bearer <token>` or OAuth.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  return handleMcpPost(req, token);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  return handleMcpGet(req, token);
}

export async function HEAD() {
  return handleMcpHead();
}

export async function DELETE() {
  return handleMcpDelete();
}

export async function OPTIONS() {
  return handleMcpOptions();
}
