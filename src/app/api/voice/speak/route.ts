import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";
import { getGeminiApiKey } from "@/lib/agent/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const ttsSchema = z.object({
  text: z.string().min(1).max(1200),
  voice: z.enum(["Aoede", "Leda", "Kore", "Zephyr"]).optional().default("Aoede"),
});

// Bounded in-memory cache so the sweet welcome greeting & common phrases play instantly.
const audioCache = new Map<string, { buf: Buffer; mime: string }>();
const MAX_CACHE = 40;

function formatForSweetSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\bcfm_[a-zA-Z0-9_-]+\b/g, "your confirmation ticket")
    .replace(/\bORD-[A-Z0-9-]+\b/g, "your order")
    .replace(/₹\s*([\d,]+)/g, "$1 rupees")
    .replace(/\bETA\b/g, "estimated delivery time")
    .replace(/(\d+)\s*[×x]\s*/gi, "$1 ")
    .replace(/[*_`>#|]+/g, " ")
    .replace(/[•·]/g, ", ")
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 750);
}

/**
 * Server-side studio-grade sweet female TTS endpoint.
 * Uses Gemini TTS (`gemini-3.8-flash-lite-tts` -> `gemini-3.8-flash-tts`)
 * with warm female neural voice `Aoede` (falls back to OpenAI `nova` if configured).
 */
export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required." },
      { status: 401 }
    );
  }

  const parsed = ttsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Invalid TTS payload." },
      { status: 400 }
    );
  }

  const cleanText = formatForSweetSpeech(parsed.data.text);
  if (!cleanText) {
    return NextResponse.json({ ok: false, message: "Nothing to speak." }, { status: 400 });
  }

  const voice = parsed.data.voice;
  const cacheKey = `${voice}:${cleanText}`;
  const cached = audioCache.get(cacheKey);
  if (cached) {
    return new Response(new Uint8Array(cached.buf), {
      status: 200,
      headers: {
        "Content-Type": cached.mime,
        "Cache-Control": "private, max-age=3600",
        "X-Twiggy-TTS": "gemini-cache",
      },
    });
  }

  const geminiKey = getGeminiApiKey();
  if (geminiKey) {
    for (const model of ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"]) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: cleanText }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voice },
                },
              },
            },
          }),
        }
      );

      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
            };
          }>;
        };
        const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (inline?.data) {
          const buf = Buffer.from(inline.data, "base64");
          const mime = inline.mimeType?.startsWith("audio/wav")
            ? "audio/wav"
            : inline.mimeType || "audio/wav";
          if (audioCache.size >= MAX_CACHE) {
            const firstKey = audioCache.keys().next().value;
            if (firstKey) audioCache.delete(firstKey);
          }
          audioCache.set(cacheKey, { buf, mime });
          return new Response(new Uint8Array(buf), {
            status: 200,
            headers: {
              "Content-Type": mime,
              "Cache-Control": "private, max-age=3600",
              "X-Twiggy-TTS": model,
            },
          });
        }
      }
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "tts-1",
        voice: "nova",
        input: cleanText,
        format: "mp3",
      }),
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "private, max-age=3600",
          "X-Twiggy-TTS": "openai-nova",
        },
      });
    }
  }

  return NextResponse.json(
    { ok: false, code: "TTS_UNAVAILABLE", message: "Cloud TTS unavailable; using browser voice fallback." },
    { status: 503 }
  );
}
