import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { isValidRedirectUri, signAuthCode } from "@/lib/oauth";
import { readJsonBody } from "@/lib/utils";

export const runtime = "nodejs";

const approveSchema = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().min(1),
  state: z.string().optional(),
  code_challenge: z.string().optional(),
  code_challenge_method: z.string().optional(),
});

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, message: "Sign in first to authorize this MCP client." },
      { status: 401 }
    );
  }

  const jsonBody = await readJsonBody(req);
  if (!jsonBody.ok) return jsonBody.response;
  const parsed = approveSchema.safeParse(jsonBody.data);
  if (!parsed.success || !isValidRedirectUri(parsed.data.redirect_uri)) {
    return NextResponse.json(
      { ok: false, message: "Invalid OAuth redirect_uri or parameters." },
      { status: 400 }
    );
  }

  const code = signAuthCode({
    userId: user.id,
    clientId: parsed.data.client_id,
    redirectUri: parsed.data.redirect_uri,
    codeChallenge: parsed.data.code_challenge || null,
    codeChallengeMethod: parsed.data.code_challenge_method || null,
  });

  const target = new URL(parsed.data.redirect_uri);
  target.searchParams.set("code", code);
  if (parsed.data.state) target.searchParams.set("state", parsed.data.state);

  return NextResponse.json({ ok: true, redirect_to: target.toString() });
}
