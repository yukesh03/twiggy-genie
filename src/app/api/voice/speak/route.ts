import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const ttsSchema = z.object({
  text: z.string().min(1).max(1200),
  voice: z.string().optional().default("aura-2-thalia-en"),
});

// Single locked Deepgram Aura-2 female voice across the entire Genie app (matches public/audio/*.mp3!)
const DEFAULT_DEEPGRAM_VOICE = process.env.DEEPGRAM_VOICE?.trim() || "aura-2-thalia-en";
const DEFAULT_DEEPGRAM_SPEED = "1.15";

// Bounded in-memory cache so common phrases & repeats return in <15ms.
const audioCache = new Map<string, { buf: Buffer; mime: string }>();
const MAX_CACHE = 80;

function formatForSweetSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\((?:[^)]*(?:estimated|approx|total with|id:|r\d{3}|d\d{4})[^)]*)\)/gi, "")
    .replace(/\b(?:spice\s*level|rating)\s*:\s*[\d./]+/gi, "")
    .replace(/\bcfm_[a-zA-Z0-9_-]+\b/g, "your confirmation ticket")
    .replace(/\bORD-[A-Z0-9-]+\b/g, "your order")
    .replace(/\b[RD]\d{3,4}\b/g, "")
    .replace(/₹\s*([\d,]+)/g, "$1 rupees")
    .replace(/\bETA\b/g, "estimated delivery time")
    .replace(/\bmin(?:s)?\b/gi, "minutes")
    .replace(/(\d+)\s*[×x]\s*/gi, "$1 ")
    .replace(/[*_`>#|]+/g, " ")
    .replace(/[•·]/g, ", ")
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, "")
    .replace(/\b(\d+)\.\s+/g, ", ")
    .replace(/\s+[-—–]\s+/g, ", ")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/,\s*,+/g, ", ")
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
 * Server-side studio-grade female TTS endpoint locked strictly to Deepgram
 * Aura-2 (`aura-2-thalia-en`) matching the pre-generated `public/audio/*.mp3` clips.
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

  const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim();
  const isStreamMode = new URL(req.url).searchParams.get("stream") === "1";
  const cacheKey = `${deepgramKey ? `${DEFAULT_DEEPGRAM_VOICE}:${DEFAULT_DEEPGRAM_SPEED}` : parsed.data.voice}:${cleanText}`;
  const cached = audioCache.get(cacheKey);
  if (cached) {
    if (isStreamMode) {
      const payload =
        JSON.stringify({
          type: "wav",
          b64: cached.buf.toString("base64"),
          mime: cached.mime,
          model: "tts-cache",
        }) + "\n";
      return new Response(payload, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "private, max-age=3600",
          "X-Twiggy-TTS": "tts-cache",
        },
      });
    }
    return new Response(new Uint8Array(cached.buf), {
      status: 200,
      headers: {
        "Content-Type": cached.mime,
        "Cache-Control": "private, max-age=3600",
        "X-Twiggy-TTS": "tts-cache",
      },
    });
  }

  // Primary engine: Deepgram Aura-2 (locked to ONE single voice matching public/audio/*.mp3!)
  if (deepgramKey) {
    if (isStreamMode) {
      try {
        const upstream = await fetch(
          `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(DEFAULT_DEEPGRAM_VOICE)}&encoding=linear16&sample_rate=24000&container=none&speed=${DEFAULT_DEEPGRAM_SPEED}`,
          {
            method: "POST",
            headers: {
              Authorization: `Token ${deepgramKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ text: cleanText }),
            signal: AbortSignal.timeout(16000),
          }
        );

        if (upstream.ok && upstream.body) {
          const reader = upstream.body.getReader();
          const encoder = new TextEncoder();
          const collectedPcm: Buffer[] = [];
          let leftover: Buffer = Buffer.alloc(0);

          const stream = new ReadableStream({
            async start(controller) {
              try {
                while (true) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  if (!value || value.byteLength === 0) continue;
                  // Keep 16-bit PCM sample alignment strictly even across chunk boundaries
                  const combined = leftover.length
                    ? Buffer.concat([leftover, Buffer.from(value)])
                    : Buffer.from(value);
                  const usableLen = combined.length - (combined.length % 2);
                  leftover = combined.subarray(usableLen);
                  if (usableLen <= 0) continue;

                  const chunkBuf = combined.subarray(0, usableLen);
                  collectedPcm.push(chunkBuf);
                  controller.enqueue(
                    encoder.encode(
                      JSON.stringify({
                        type: "pcm",
                        b64: chunkBuf.toString("base64"),
                        mime: "audio/l16;rate=24000;channels=1",
                        model: `deepgram/${DEFAULT_DEEPGRAM_VOICE}`,
                      }) + "\n"
                    )
                  );
                }
                if (collectedPcm.length > 0) {
                  const merged = Buffer.concat(collectedPcm);
                  const normalized = normalizeTtsAudio(merged, "audio/l16;rate=24000;channels=1");
                  if (audioCache.size >= MAX_CACHE) {
                    const firstKey = audioCache.keys().next().value;
                    if (firstKey) audioCache.delete(firstKey);
                  }
                  audioCache.set(cacheKey, normalized);
                }
                controller.enqueue(encoder.encode(JSON.stringify({ type: "done" }) + "\n"));
                controller.close();
              } catch {
                controller.close();
              }
            },
          });

          return new Response(stream, {
            status: 200,
            headers: {
              "Content-Type": "application/x-ndjson",
              "Cache-Control": "no-store",
              "X-Twiggy-TTS": `deepgram/${DEFAULT_DEEPGRAM_VOICE}`,
            },
          });
        }
        return NextResponse.json(
          { ok: false, code: "TTS_ERROR", message: `Deepgram TTS returned HTTP ${upstream.status}` },
          { status: 503 }
        );
      } catch (err) {
        return NextResponse.json(
          {
            ok: false,
            code: "TTS_TIMEOUT",
            message: err instanceof Error ? err.message : "Deepgram TTS request timed out.",
          },
          { status: 503 }
        );
      }
    }

    // Non-streaming MP3 endpoint
    try {
      const res = await fetch(
        `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(DEFAULT_DEEPGRAM_VOICE)}&encoding=mp3&speed=${DEFAULT_DEEPGRAM_SPEED}`,
        {
          method: "POST",
          headers: {
            Authorization: `Token ${deepgramKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ text: cleanText }),
          signal: AbortSignal.timeout(10000),
        }
      );
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (audioCache.size >= MAX_CACHE) {
          const firstKey = audioCache.keys().next().value;
          if (firstKey) audioCache.delete(firstKey);
        }
        audioCache.set(cacheKey, { buf, mime: "audio/mpeg" });
        return new Response(new Uint8Array(buf), {
          status: 200,
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "private, max-age=3600",
            "X-Twiggy-TTS": `deepgram/${DEFAULT_DEEPGRAM_VOICE}`,
          },
        });
      }
    } catch {
      // Fall through to clean 503 below — never mix a different voice!
    }
    return NextResponse.json(
      { ok: false, code: "TTS_UNAVAILABLE", message: "Deepgram Aura-2 voice is temporarily unavailable." },
      { status: 503 }
    );
  }

  // Never silently swap to a different provider/voice (e.g., Gemini Aoede, OpenAI nova, or OS TTS).
  return NextResponse.json(
    {
      ok: false,
      code: "TTS_UNAVAILABLE",
      message: "DEEPGRAM_API_KEY is required for Genie's locked aura-2-thalia-en voice.",
    },
    { status: 503 }
  );
}
