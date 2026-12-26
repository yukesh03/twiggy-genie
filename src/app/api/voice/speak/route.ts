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
// Skip a rate-limited TTS model for 60s so requests don't burn ~550ms hitting HTTP 429 walls.
const modelCooldownUntil = new Map<string, number>();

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

function wrapPcmToWav(
  pcmBuf: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Buffer {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

function normalizeTtsAudio(
  rawBuf: Buffer,
  rawMime?: string
): { buf: Buffer; mime: string } {
  const mime = (rawMime || "").toLowerCase();
  const isWav =
    rawBuf.length >= 12 &&
    rawBuf.toString("ascii", 0, 4) === "RIFF" &&
    rawBuf.toString("ascii", 8, 12) === "WAVE";
  if (isWav) {
    return { buf: rawBuf, mime: "audio/wav" };
  }
  if (mime.includes("l16") || mime.includes("pcm")) {
    const rateMatch = mime.match(/rate=(\d+)/i);
    const chMatch = mime.match(/channels=(\d+)/i);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const channels = chMatch ? Number(chMatch[1]) : 1;
    return {
      buf: wrapPcmToWav(rawBuf, sampleRate, channels, 16),
      mime: "audio/wav",
    };
  }
  return { buf: rawBuf, mime: rawMime || "audio/wav" };
}

/**
 * Server-side studio-grade sweet female TTS endpoint.
 * Keeps Genie locked to the warm `Aoede` neural voice across automatic
 * quota-aware failover (`3.8-flash-tts` -> `3.8-flash-lite-tts` ->
 * `3.1-flash-tts-preview` -> `2.5-flash-preview-tts`).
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
    // Quota-aware failover chain — ALL use the exact same `Aoede` voice so Genie's voice
    // stays consistent even when one model's free-tier quota hits HTTP 429.
    const chain: Array<{ model: string; timeoutMs: number }> = [
      { model: "gemini-3.8-flash-tts", timeoutMs: 6000 },
      { model: "gemini-3.8-flash-lite-tts", timeoutMs: 6000 },
      { model: "gemini-3.1-flash-tts-preview", timeoutMs: 6500 },
      { model: "gemini-2.5-flash-preview-tts", timeoutMs: 10500 },
    ];
    const now = Date.now();
    const candidates = chain.filter(
      (item) => (modelCooldownUntil.get(item.model) ?? 0) <= now
    );
    const orderedModels = candidates.length > 0 ? candidates : chain.slice(2);

    for (const { model, timeoutMs } of orderedModels) {
      try {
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
            signal: AbortSignal.timeout(timeoutMs),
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
            const rawBuf = Buffer.from(inline.data, "base64");
            const { buf, mime } = normalizeTtsAudio(rawBuf, inline.mimeType);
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
        } else if (res.status === 429 || res.status === 503) {
          // Cool down exhausted models briefly so subsequent calls don't burn time on 429s
          modelCooldownUntil.set(model, Date.now() + 90_000);
        }
      } catch {
        // Timeouts/network errors fall through to next Aoede model cleanly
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
