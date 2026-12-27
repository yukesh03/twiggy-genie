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
import { detectHinglish, isOffTopicForGenie } from "@/lib/hinglish";
import { readJsonBody } from "@/lib/utils";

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

function sanitizeUiMessages(messages: UIMessage[]): UIMessage[] {
  const cleaned: UIMessage[] = [];
  for (const msg of messages) {
    const rawParts = Array.isArray(msg.parts) ? msg.parts : [];
    const safeParts = rawParts.filter((part) => {
      if (!part || typeof part !== "object") return false;
      const p = part as {
        type?: string;
        state?: string;
        toolCallId?: string;
        input?: unknown;
        output?: unknown;
      };
      if (typeof p.type !== "string") return false;
      if (p.type === "text") return true;
      if (p.type.startsWith("tool-")) {
        // Drop incomplete/interrupted tool parts from failed prior turns so
        // convertToModelMessages never throws on follow-up questions.
        return (
          Boolean(p.toolCallId) &&
          p.input !== undefined &&
          (p.state === "output-available" || p.state === "output-error")
        );
      }
      return p.type === "step-start";
    });
    if (safeParts.length > 0 || msg.role === "user") {
      cleaned.push({ ...msg, parts: safeParts });
    }
  }
  return cleaned;
}

function buildTextOnlyMessages(messages: UIMessage[]): UIMessage[] {
  return messages
    .map((m) => {
      const text = extractPlainText(m);
      return {
        ...m,
        parts: text ? [{ type: "text" as const, text }] : [],
      };
    })
    .filter((m) => m.parts.length > 0);
}

function isTransientLlmError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return /503|429|unavailable|high demand|overloaded|resource_exhausted|quota|rate limit|timeout|aborted|fetch failed|econnreset|socket/i.test(
    raw
  );
}

function formatReadableStreamError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (/503|unavailable|high demand|overloaded/i.test(raw)) {
    return "Gemini is experiencing brief high demand. Please retry in a moment.";
  }
  if (/429|quota|rate limit|resource_exhausted/i.test(raw)) {
    return "Gemini rate limit reached briefly. Please wait a few seconds and retry.";
  }
  if (/an error occurred/i.test(raw) || !raw.trim()) {
    return "Temporary interruption while connecting to Genie. Please retry.";
  }
  return raw.slice(0, 220);
}

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return new Response(
      JSON.stringify({ ok: false, code: "UNAUTHENTICATED", message: "Sign in required." }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  const jsonBody = await readJsonBody(req);
  if (!jsonBody.ok) return jsonBody.response;
  const body = (jsonBody.data && typeof jsonBody.data === "object"
    ? jsonBody.data
    : {}) as {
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

  // Instant code-level scope guard: reject clearly unrelated prompts cleanly in both LLM and demo modes
  if (isOffTopicForGenie(lastUserText)) {
    const hinglish = detectHinglish(lastUserText);
    const refusal = hinglish
      ? "Yeh response Genie ke liye valid nahi hai — main sirf Twiggy par khana, menus aur orders mein madad kar sakta hoon. Aaj kya khana chahenge?"
      : "Invalid request for Genie — I'm only here to help you explore menus, check safety rules, and order food on Twiggy. What would you like to have today?";
    const msgId = createId("msg");
    const txtId = createId("txt");
    await saveAssistant(refusal, [{ type: "text", text: refusal }]);
    const { createUIMessageStream, createUIMessageStreamResponse } = await import("ai");
    const stream = createUIMessageStream({
      execute: ({ writer }) => {
        writer.write({ type: "start", messageId: msgId });
        writer.write({ type: "text-start", id: txtId });
        writer.write({ type: "text-delta", id: txtId, delta: refusal });
        writer.write({ type: "text-end", id: txtId });
        writer.write({ type: "finish" });
      },
    });
    return createUIMessageStreamResponse({
      headers: {
        "X-Twiggy-Thread-Id": threadId,
        "X-Twiggy-Provider": "scope-guard",
      },
      stream,
    });
  }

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
  const sanitizedMessages = sanitizeUiMessages(uiMessages);
  let modelMessages;
  try {
    modelMessages = await convertToModelMessages(sanitizedMessages);
  } catch {
    modelMessages = await convertToModelMessages(buildTextOnlyMessages(uiMessages));
  }

  let bridgeClosed = false;
  const closeBridgeOnce = async () => {
    if (!bridgeClosed) {
      bridgeClosed = true;
      await bridge.close().catch(() => {});
    }
  };

  // In explicit `llm` eval mode, let provider errors surface loudly for honest metrics.
  // In interactive web chat (`auto`), if the upstream LLM fails (e.g. invalid API key,
  // 429 quota, timeout), gracefully fall back to the local guardrail planner WITH a
  // clear visible warning so the user NEVER gets a blank screen.
  if (body.mode !== "llm" && provider.keyWarning) {
    return runDeterministicDemoAgent({
      user,
      userText: lastUserText,
      priorAssistantTexts,
      bridge,
      threadId,
      notice: `**Live LLM notice (${provider.providerName}):** ${provider.keyWarning} Running local guardrail planner so menus and safety checks keep working — update \`GEMINI_API_KEY\` in \`.env.local\` for live Gemini mode.`,
      onFinish: saveAssistant,
    });
  }

  try {
    // Ordered retry + failover chain to survive transient Gemini 503/high-demand spikes:
    // 1x quick retry on the primary model after 350ms, then verified Gemini 3.x fallbacks
    // (gemini-3.1-flash-lite -> gemini-3-flash-preview). Only retries BEFORE any visible
    // text or tool output is emitted so cart/tool actions are never duplicated.
    const primaryCandidate = { modelId: provider.modelId, model: provider.model };
    const attempts: Array<{ modelId: string; model: typeof provider.model; delayMs: number }> = [
      { ...primaryCandidate, delayMs: 0 },
      { ...primaryCandidate, delayMs: 350 },
      ...(provider.fallbackModels ?? []).map((fb) => ({ ...fb, delayMs: 0 })),
    ];

    let lastErrorText = "Upstream LLM returned an error";
    let winning: {
      modelId: string;
      reader: ReadableStreamDefaultReader<unknown>;
      preamble: unknown[];
    } | null = null;

    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i];
      if (attempt.delayMs > 0) {
        await new Promise((r) => setTimeout(r, attempt.delayMs));
      }

      let wonThisAttempt = false;
      let lastUsage: { inputTokens: number; outputTokens: number; totalTokens: number } | null = null;
      const attemptAbort = new AbortController();
      // Abort stalled upstream spikes after 10s so failover fires well inside serverless limits
      const firstChunkTimer = setTimeout(() => {
        if (!wonThisAttempt) attemptAbort.abort(new Error("timeout waiting for first LLM chunk"));
      }, 10_000);

      try {
        const result = streamText({
          model: attempt.model,
          system: instructions,
          messages: modelMessages,
          tools: bridge.tools,
          stopWhen: isStepCount(8),
          maxRetries: 0,
          abortSignal: attemptAbort.signal,
          temperature: 0.2,
          onFinish: async (event) => {
            if (!wonThisAttempt) return;
            try {
              const u = event.totalUsage ?? event.usage;
              if (u) {
                const inputTokens = Number(u.inputTokens ?? 0);
                const outputTokens = Number(u.outputTokens ?? 0);
                const totalTokens = Number(u.totalTokens ?? inputTokens + outputTokens);
                lastUsage = { inputTokens, outputTokens, totalTokens };
              }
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
            } catch {
              // Keep stream shutdown resilient even if history write fails
            }
          },
        });

        const baseStream = toUIMessageStream({
          stream: result.stream,
          onError: (e) => {
            lastErrorText = e instanceof Error ? e.message : String(e ?? "");
            return formatReadableStreamError(e);
          },
          messageMetadata: ({ part }) => {
            if (part.type === "finish") {
              const u = part.totalUsage;
              const inputTokens = Number(u?.inputTokens ?? 0);
              const outputTokens = Number(u?.outputTokens ?? 0);
              const usage = u
                ? {
                    inputTokens,
                    outputTokens,
                    totalTokens: Number(u.totalTokens ?? inputTokens + outputTokens),
                  }
                : lastUsage;
              return {
                mode: "llm",
                provider: provider.providerName,
                model: attempt.modelId,
                threadId,
                ...(usage ? { usage } : {}),
              };
            }
            if (part.type === "start") {
              return {
                mode: "llm",
                provider: provider.providerName,
                model: attempt.modelId,
                threadId,
              };
            }
            return undefined;
          },
        });

        // Buffer non-content opening chunks (`start`, `start-step`) so we catch
        // transient 503 errors emitted right after `start` before committing to the client.
        const reader = baseStream.getReader();
        const preamble: unknown[] = [];
        let sawError = false;
        let sawContent = false;

        while (true) {
          const next = await reader.read();
          if (next.done) break;
          const chunk = next.value as { type?: string; errorText?: string };
          if (chunk?.type === "error") {
            sawError = true;
            lastErrorText = chunk.errorText || lastErrorText;
            break;
          }
          preamble.push(next.value);
          if (
            chunk?.type === "text-start" ||
            chunk?.type === "text-delta" ||
            chunk?.type === "tool-input-available" ||
            chunk?.type === "tool-output-available" ||
            chunk?.type === "tool-input-start" ||
            chunk?.type === "finish"
          ) {
            sawContent = true;
            break;
          }
        }

        if (!sawError && sawContent) {
          wonThisAttempt = true;
          clearTimeout(firstChunkTimer);
          winning = {
            modelId: attempt.modelId,
            reader,
            preamble,
          };
          break;
        }

        clearTimeout(firstChunkTimer);
        await reader.cancel().catch(() => {});
        const hasMore = i < attempts.length - 1;
        if (!hasMore || (sawError && !isTransientLlmError(lastErrorText) && i === 0)) {
          // Non-transient error (e.g. bad key 401): skip redundant retries
          if (!isTransientLlmError(lastErrorText)) break;
        }
      } catch (attemptErr) {
        clearTimeout(firstChunkTimer);
        lastErrorText = attemptErr instanceof Error ? attemptErr.message : String(attemptErr ?? "");
        if (!isTransientLlmError(lastErrorText)) break;
      }
    }

    if (!winning) {
      if (body.mode === "llm") {
        await closeBridgeOnce();
        return new Response(
          JSON.stringify({ ok: false, code: "LLM_ERROR", message: formatReadableStreamError(lastErrorText) }),
          { status: 502, headers: { "Content-Type": "application/json" } }
        );
      }
      return runDeterministicDemoAgent({
        user,
        userText: lastUserText,
        priorAssistantTexts,
        bridge,
        threadId,
        notice: `**Live LLM fallback (${provider.providerName}):** ${formatReadableStreamError(lastErrorText).slice(0, 180)}. Switched to local guardrail planner so you still get menus, safety checks, and previews.`,
        onFinish: saveAssistant,
      });
    }

    const activeReader = winning.reader;
    const activePreamble = winning.preamble;
    const activeModelId = winning.modelId;
    const assistantSavedRef = { saved: false };

    const replayStream = new ReadableStream({
      async start(controller) {
        let activeTextId: string | null = null;
        let textEnded = true;
        let hasToolOutput = false;
        let sawRecoveredError = false;
        let accumulatedText = "";

        const emitRecoveryNote = async (reasonText: string) => {
          sawRecoveredError = true;
          if (activeTextId && !textEnded) {
            controller.enqueue({ type: "text-end", id: activeTextId });
            textEnded = true;
          }
          const note = hasToolOutput
            ? `${accumulatedText ? "\n\n" : ""}*${reasonText} Your latest menu, cart, or preview updates above are already saved — send a quick follow-up to continue.*`
            : reasonText;
          const recId = createId("txt");
          controller.enqueue({ type: "text-start", id: recId });
          controller.enqueue({ type: "text-delta", id: recId, delta: note });
          controller.enqueue({ type: "text-end", id: recId });
          controller.enqueue({ type: "finish" });
          if (!assistantSavedRef.saved) {
            assistantSavedRef.saved = true;
            await saveAssistant(accumulatedText + note, [
              { type: "text", text: accumulatedText + note },
            ]).catch(() => {});
          }
        };

        const processChunk = async (chunk: unknown): Promise<boolean> => {
          const c = chunk as { type?: string; id?: string; delta?: string; errorText?: string };
          if (c?.type === "text-start") {
            activeTextId = c.id ?? null;
            textEnded = false;
          } else if (c?.type === "text-delta" && typeof c.delta === "string") {
            accumulatedText += c.delta;
          } else if (c?.type === "text-end") {
            textEnded = true;
          } else if (c?.type === "tool-output-available") {
            hasToolOutput = true;
          } else if (c?.type === "finish") {
            // Prevent abrupt sub-sentence replies (e.g. just "Chaat Hub 1") from leaving the user hanging
            if (
              hasToolOutput &&
              accumulatedText.trim().length > 0 &&
              accumulatedText.trim().length < 22 &&
              !sawRecoveredError
            ) {
              const tail = " — check the restaurant, menu, or preview card above and let me know how you'd like to proceed.";
              const tailId = createId("txt");
              controller.enqueue({ type: "text-start", id: tailId });
              controller.enqueue({ type: "text-delta", id: tailId, delta: tail });
              controller.enqueue({ type: "text-end", id: tailId });
              accumulatedText += tail;
            }
            assistantSavedRef.saved = true;
          } else if (c?.type === "error" && body.mode !== "llm") {
            await emitRecoveryNote(formatReadableStreamError(c.errorText));
            await activeReader.cancel().catch(() => {});
            return true;
          }
          controller.enqueue(chunk);
          return false;
        };

        try {
          for (const preChunk of activePreamble) {
            const stopped = await processChunk(preChunk);
            if (stopped) {
              controller.close();
              return;
            }
          }
          while (true) {
            const { value, done } = await activeReader.read();
            if (done) break;
            const stopped = await processChunk(value);
            if (stopped) break;
          }
          controller.close();
        } catch (streamErr) {
          if (body.mode !== "llm" && !sawRecoveredError) {
            await emitRecoveryNote(formatReadableStreamError(streamErr));
          } else if (!sawRecoveredError) {
            controller.enqueue({
              type: "error",
              errorText: formatReadableStreamError(streamErr),
            });
          }
          controller.close();
        } finally {
          await closeBridgeOnce();
        }
      },
    });

    return createUIMessageStreamResponse({
      headers: {
        "X-Twiggy-Thread-Id": threadId,
        "X-Twiggy-Provider": provider.providerName,
        "X-Twiggy-Model": activeModelId,
      },
      stream: replayStream,
    });
  } catch (err) {
    const msg = formatReadableStreamError(err);
    if (body.mode === "llm") {
      await closeBridgeOnce();
      return new Response(
        JSON.stringify({ ok: false, code: "LLM_ERROR", message: msg }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }
    return runDeterministicDemoAgent({
      user,
      userText: lastUserText,
      priorAssistantTexts,
      bridge,
      threadId,
      notice: `**Live LLM fallback (${provider.providerName}):** ${msg.slice(0, 180)}. Running local guardrail planner so you can still order.`,
      onFinish: saveAssistant,
    });
  }
}
