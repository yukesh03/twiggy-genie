import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { gateway, type LanguageModel } from "ai";

export interface ModelCandidate {
  modelId: string;
  model: LanguageModel;
}

export interface ResolvedProvider {
  configured: boolean;
  providerName:
    | "ai-gateway"
    | "gemini"
    | "groq"
    | "openrouter"
    | "openai"
    | "deterministic-demo";
  modelId: string;
  model: LanguageModel | null;
  fallbackModels?: ModelCandidate[];
  keyWarning?: string;
}

export function getGeminiApiKey(): string | null {
  const key =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  return key || null;
}

export function resolveLlmProvider(): ResolvedProvider {
  const forced = process.env.LLM_PROVIDER?.trim().toLowerCase();
  const customModel = process.env.LLM_MODEL?.trim();

  const tryGateway = (): ResolvedProvider | null => {
    if (!process.env.AI_GATEWAY_API_KEY?.trim()) return null;
    const modelId = customModel || "google/gemini-3.5-flash-lite";
    return {
      configured: true,
      providerName: "ai-gateway",
      modelId,
      model: gateway(modelId),
    };
  };

  const tryGemini = (): ResolvedProvider | null => {
    const key = getGeminiApiKey();
    if (!key) return null;
    // Supports both classic AIza... keys and newer Google AQ.... keys via x-goog-api-key.
    // Verified live against this AQ. key: gemini-3.5-flash-lite (200), gemini-3.1-flash-lite (200),
    // and gemini-3-flash-preview (200). Note: gemini-2.5-flash / 2.5-flash-lite return 404 for new keys.
    const modelId = customModel || "gemini-3.5-flash-lite";
    const provider = createGoogleGenerativeAI({ apiKey: key });
    const failoverIds = ["gemini-3.1-flash-lite", "gemini-3-flash-preview"].filter(
      (id) => id !== modelId
    );
    return {
      configured: true,
      providerName: "gemini",
      modelId,
      model: provider(modelId),
      fallbackModels: failoverIds.map((id) => ({
        modelId: id,
        model: provider(id),
      })),
    };
  };

  const tryGroq = (): ResolvedProvider | null => {
    const key = process.env.GROQ_API_KEY?.trim();
    if (!key) return null;
    const modelId = customModel || "llama-3.3-70b-versatile";
    const provider = createOpenAICompatible({
      name: "groq",
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: key,
    });
    return {
      configured: true,
      providerName: "groq",
      modelId,
      model: provider(modelId),
    };
  };

  const tryOpenRouter = (): ResolvedProvider | null => {
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key) return null;
    const modelId = customModel || "google/gemini-2.5-flash";
    const provider = createOpenAICompatible({
      name: "openrouter",
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: key,
    });
    return {
      configured: true,
      providerName: "openrouter",
      modelId,
      model: provider(modelId),
    };
  };

  const tryOpenAI = (): ResolvedProvider | null => {
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) return null;
    const modelId = customModel || "gpt-4.1-mini";
    const provider = createOpenAI({ apiKey: key });
    return {
      configured: true,
      providerName: "openai",
      modelId,
      model: provider(modelId),
    };
  };

  if (forced === "deterministic" || forced === "demo") {
    return {
      configured: false,
      providerName: "deterministic-demo",
      modelId: "local-guardrail-router",
      model: null,
    };
  }
  if (forced === "ai-gateway") return tryGateway() ?? fallback();
  if (forced === "gemini") return tryGemini() ?? fallback();
  if (forced === "groq") return tryGroq() ?? fallback();
  if (forced === "openrouter") return tryOpenRouter() ?? fallback();
  if (forced === "openai") return tryOpenAI() ?? fallback();

  return (
    tryGateway() ??
    tryGemini() ??
    tryGroq() ??
    tryOpenRouter() ??
    tryOpenAI() ??
    fallback()
  );
}

function fallback(): ResolvedProvider {
  return {
    configured: false,
    providerName: "deterministic-demo",
    modelId: "local-guardrail-router",
    model: null,
  };
}

/**
 * Rough token pricing table (USD per 1M tokens) for honest eval cost reporting.
 */
export function estimateCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number {
  const id = modelId.toLowerCase();
  let inRate = 0.15;
  let outRate = 0.6;

  if (
    id.includes("gemini-3.5-flash-lite") ||
    id.includes("gemini-3.1-flash-lite") ||
    id.includes("gemini-2.5-flash-lite")
  ) {
    inRate = 0.075;
    outRate = 0.3;
  } else if (
    id.includes("gemini-3.5-flash") ||
    id.includes("gemini-3-flash") ||
    id.includes("gemini-2.5-flash") ||
    id.includes("gemini-2.0-flash")
  ) {
    inRate = 0.15;
    outRate = 0.6;
  } else if (id.includes("gemini-2.5-pro")) {
    inRate = 1.25;
    outRate = 10;
  } else if (id.includes("llama-3.3-70b")) {
    inRate = 0.59;
    outRate = 0.79;
  } else if (id.includes("gpt-4.1-mini") || id.includes("gpt-4o-mini")) {
    inRate = 0.4;
    outRate = 1.6;
  } else if (id.includes("claude")) {
    inRate = 3;
    outRate = 15;
  } else if (id.includes("local-guardrail")) {
    return 0;
  }

  return Number(((inputTokens * inRate + outputTokens * outRate) / 1_000_000).toFixed(6));
}
