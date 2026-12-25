import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { safeJsonParse } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Live diagnostic endpoint for `/mcp-console`: tests connecting over real
 * Streamable HTTP to any Twiggy MCP URL (`/mcp/<token>` or `/mcp` + Bearer).
 */
export async function POST(req: Request) {
  const parsed = z
    .object({
      url: z.string().url(),
      token: z.string().optional(),
    })
    .safeParse(await req.json());

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Provide a valid MCP URL." },
      { status: 400 }
    );
  }

  const start = Date.now();
  const client = new Client({ name: "twiggy-console-tester", version: "1.0.0" });
  const headers: Record<string, string> = {};
  if (parsed.data.token?.trim()) {
    headers.Authorization = `Bearer ${parsed.data.token.trim()}`;
  }

  const transport = new StreamableHTTPClientTransport(new URL(parsed.data.url), {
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
