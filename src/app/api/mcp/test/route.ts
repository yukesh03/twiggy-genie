import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, getUserByToken } from "@/lib/auth";
import { getPublicOrigin } from "@/lib/mcp-http";
import { safeJsonParse } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAllowedMcpTarget(target: URL, req: Request): boolean {
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  if (!target.pathname.startsWith("/mcp")) return false;

  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(req.url).origin);
  } catch {}
  try {
    allowedOrigins.add(new URL(getPublicOrigin(req)).origin);
  } catch {}
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      allowedOrigins.add(new URL(configured).origin);
    } catch {}
  }
  return allowedOrigins.has(target.origin);
}

/**
 * Live diagnostic endpoint for `/mcp-console`: tests connecting over real
 * Streamable HTTP to THIS Twiggy deployment's `/mcp` or `/mcp/<token>` URL.
 * Enforces same-origin SSRF protection and requires either an authenticated
 * session or a valid Twiggy MCP bearer/path token.
 */
export async function POST(req: Request) {
  const parsed = z
    .object({
      url: z.string().url(),
      token: z.string().optional(),
    })
    .safeParse(await req.json().catch(() => ({})));

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Provide a valid MCP URL." },
      { status: 400 }
    );
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(parsed.data.url);
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid MCP URL." }, { status: 400 });
  }

  if (!isAllowedMcpTarget(targetUrl, req)) {
    return NextResponse.json(
      {
        ok: false,
        code: "FORBIDDEN_TARGET",
        message: "Only this Twiggy deployment's /mcp endpoint can be tested here.",
      },
      { status: 403 }
    );
  }

  // Require either a signed-in user OR a valid Twiggy token (so signed-out console users can still test their fresh eval link).
  const sessionUser = await authenticateRequest(req);
  const pathMatch = targetUrl.pathname.match(/^\/mcp\/([^/]+)$/);
  const candidateToken = parsed.data.token?.trim() || (pathMatch ? decodeURIComponent(pathMatch[1]) : "");
  const tokenUser = candidateToken ? await getUserByToken(candidateToken) : null;
  if (!sessionUser && !tokenUser) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in or supply a valid Twiggy MCP link/token." },
      { status: 401 }
    );
  }

  const start = Date.now();
  const client = new Client({ name: "twiggy-console-tester", version: "1.0.0" });
  const headers: Record<string, string> = {};
  if (parsed.data.token?.trim()) {
    headers.Authorization = `Bearer ${parsed.data.token.trim()}`;
  }

  const transport = new StreamableHTTPClientTransport(targetUrl, {
    requestInit: { headers },
  });

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const profRes = await client.callTool({ name: "get_profile", arguments: {} });
    const textPart = (profRes.content as Array<{ type: string; text?: string }>).find(
      (c) => c.type === "text"
    )?.text;
    const profilePayload = safeJsonParse<Record<string, unknown>>(textPart ?? "{}", {});

    return NextResponse.json({
      ok: true,
      latencyMs: Date.now() - start,
      toolCount: listed.tools.length,
      tools: listed.tools.map((t) => t.name),
      profile: profilePayload.profile ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : "MCP connection test failed.",
      },
      { status: 502 }
    );
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}
