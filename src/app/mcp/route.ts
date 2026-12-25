import {
  handleMcpDelete,
  handleMcpGet,
  handleMcpHead,
  handleMcpOptions,
  handleMcpPost,
} from "@/lib/mcp-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleMcpPost(req);
}

export async function GET(req: Request) {
  return handleMcpGet(req);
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
