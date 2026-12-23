import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { chatMessages, chatThreads } from "@/db/schema";
import { authenticateRequest } from "@/lib/auth";
import { createId } from "@/lib/crypto";
import { getUserPreferences } from "@/lib/preferences";
import { getWeatherContext } from "@/lib/suggestions";
import { resolveLlmProvider } from "@/lib/agent/provider";
import { buildGenieSystemPrompt } from "@/lib/agent/prompts";
import { connectTwiggyMcpBridge } from "@/lib/agent/mcp-bridge";
import { runDeterministicDemoAgent } from "@/lib/agent/deterministic-fallback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function extractPlainText(msg: UIMessage | undefined): string {
  if (!msg) return "";
  return (msg.parts ?? [])
    .filter((p): p is { type: "text"; text: string } => p.type === "text" && typeof (p as { text?: string }).text === "string")
    .map((p) => p.text)
    .join(" ")
    .trim();
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return new Response(
      JSON.stringify({ ok: false, code: "UNAUTHENTICATED", message: "Sign in required." }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  const body = (await req.json()) as {
    messages?: UIMessage[];
    threadId?: string;
    mode?: "auto" | "llm" | "deterministic";
  };

  const uiMessages = Array.isArray(body.messages) ? body.messages : [];
  if (uiMessages.length === 0) {
    return new Response(
      JSON.stringify({ ok: false, message: "No messages supplied." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const lastUserMsg = [...uiMessages].reverse().find((m) => m.role === "user");
  const lastUserText = extractPlainText(lastUserMsg);
  const priorAssistantTexts = uiMessages
    .filter((m) => m.role === "assistant")
    .map((m) => extractPlainText(m));

  // Persist thread & latest user message cleanly
  const db = await getDb();
  let threadId = body.threadId;
  if (threadId) {
    const [existingThread] = await db
      .select()
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.userId, user.id)))
      .limit(1);
    if (!existingThread) threadId = undefined;
  }
  if (!threadId) {
    threadId = createId("thr");
    await db.insert(chatThreads).values({
      id: threadId,
      userId: user.id,
      title: lastUserText.slice(0, 60) || "Order chat",
    });
  } else {
    await db
      .update(chatThreads)
      .set({ updatedAt: new Date() })
      .where(eq(chatThreads.id, threadId));
  }

  if (lastUserMsg) {
    await db.insert(chatMessages).values({
      id: createId("msg"),
      threadId,
      userId: user.id,
      role: "user",
      parts: lastUserMsg.parts as unknown[],
      textContent: lastUserText,
    });
  }

  const saveAssistant = async (textContent: string, parts: unknown[]) => {
    await db.insert(chatMessages).values({
      id: createId("msg"),
      threadId: threadId!,
      userId: user.id,
      role: "assistant",
      parts,
      textContent,
    });
  };

  // Connect Genie to the exact same Twiggy MCP server via official MCP SDK Client
  const bridge = await connectTwiggyMcpBridge(user, {
    lastUserText,
    priorAssistantTexts,
  });

  const provider =
    body.mode === "deterministic"
      ? {
          configured: false,
          providerName: "deterministic-demo" as const,
          modelId: "local-guardrail-router",
          model: null,
        }
      : resolveLlmProvider();

  if (!provider.configured || !provider.model) {
    return runDeterministicDemoAgent({
      user,
      userText: lastUserText,
      priorAssistantTexts,
      bridge,
      threadId,
      onFinish: saveAssistant,
    });
  }

  const [preferences, weather] = await Promise.all([
    getUserPreferences(user.id),
    getWeatherContext(user.city),
  ]);

  const instructions = buildGenieSystemPrompt({ user, preferences, weather });
  const modelMessages = await convertToModelMessages(uiMessages);

  const result = streamText({
    model: provider.model,
    system: instructions,
    messages: modelMessages,
    tools: bridge.tools,
    stopWhen: isStepCount(8),
    temperature: 0.2,
    onFinish: async (event) => {
      try {
        const text = event.text ?? "";
        const toolParts = event.steps.flatMap((step) =>
          step.toolCalls.map((call, idx) => ({
            type: `tool-${call.toolName}`,
            toolCallId: call.toolCallId,
            state: "output-available",
            input: call.input,
            output: step.toolResults[idx]?.output ?? null,
          }))
        );
        await saveAssistant(text, [
          ...toolParts,
          ...(text ? [{ type: "text", text }] : []),
        ]);
      } finally {
        await bridge.close();
      }
    },
  });

  return createUIMessageStreamResponse({
    headers: {
      "X-Twiggy-Thread-Id": threadId,
      "X-Twiggy-Provider": provider.providerName,
      "X-Twiggy-Model": provider.modelId,
    },
    stream: toUIMessageStream({
      stream: result.stream,
      messageMetadata: () => ({
        mode: "llm",
        provider: provider.providerName,
        model: provider.modelId,
        threadId,
      }),
    }),
  });
}
