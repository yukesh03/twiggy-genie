import { MCP_CORS_HEADERS } from "@/lib/mcp-http";
import { verifyAuthCode, verifyPkceS256 } from "@/lib/oauth";
import { issueTokenForUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * OAuth 2.1 Authorization Code + PKCE token exchange.
 * Issues a real SHA-256-hashed `tg_...` bearer token stored in `auth_tokens`.
 */
export async function POST(req: Request) {
  const contentType = req.headers.get("content-type") || "";
  let params: Record<string, string> = {};

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = await req.formData();
    for (const [k, v] of form.entries()) {
      params[k] = String(v);
    }
  } else {
    const json = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    for (const [k, v] of Object.entries(json)) {
      if (v !== undefined && v !== null) params[k] = String(v);
    }
  }

  const grantType = params.grant_type || "authorization_code";
  if (grantType !== "authorization_code") {
    return new Response(
      JSON.stringify({
        error: "unsupported_grant_type",
        error_description: "Only authorization_code grant is supported.",
      }),
      {
        status: 400,
        headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  const code = params.code || "";
  const verified = verifyAuthCode(code);
  if (!verified) {
    return new Response(
      JSON.stringify({
        error: "invalid_grant",
        error_description: "Authorization code is invalid or expired.",
      }),
      {
        status: 400,
        headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  if (verified.redirectUri && params.redirect_uri && params.redirect_uri !== verified.redirectUri) {
    return new Response(
      JSON.stringify({
        error: "invalid_grant",
        error_description: "redirect_uri mismatch.",
      }),
      {
        status: 400,
        headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  if (verified.codeChallenge) {
    const verifier = params.code_verifier || "";
    if (!verifier || !verifyPkceS256(verifier, verified.codeChallenge)) {
      return new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description: "PKCE code_verifier verification failed.",
        }),
        {
          status: 400,
          headers: { ...MCP_CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }
  }

  const { token, expiresAt } = await issueTokenForUser(
    verified.userId,
    `oauth:${verified.clientId.slice(0, 24)}`,
    30
  );
  const expiresIn = Math.max(60, Math.floor((expiresAt.getTime() - Date.now()) / 1000));

  return new Response(
    JSON.stringify({
      access_token: token,
      token_type: "Bearer",
      expires_in: expiresIn,
      scope: "mcp:tools orders:read orders:write",
    }),
    {
      status: 200,
      headers: {
        ...MCP_CORS_HEADERS,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}
