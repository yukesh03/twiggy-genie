import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getGeminiApiKey } from "@/lib/agent/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

function cleanSpokenTranscript(raw: string): string {
  const cleaned = raw
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/\brupees?\s+(\d+)/gi, "₹$1")
    .replace(/(\d+)\s+rupees?\b/gi, "₹$1")
    .replace(/\brs\.?\s*(\d+)/gi, "₹$1")
    .trim();

  // Filter out phantom markers & common background-noise hallucinations from STT models
  if (
    /^(?:\[?\s*(?:silence|silent|no\s+speech|none|empty|inaudible|background\s+noise|music|applause|blank_audio|laughter|cough|sigh|uh+|um+|hmm+|ah+)\s*\]?|(?:thank\s+you|thanks)\s+for\s+(?:watching|listening)\.?|please\s+subscribe\.?|subscribe\.?|bye\.?|\.{1,3}|-+)$/i.test(
      cleaned
    )
  ) {
    return "";
  }
  return cleaned;
}

/**
 * Inspects a 16-bit PCM WAV buffer's amplitude to reject silent or near-silent
 * clips BEFORE calling Gemini STT — prevents hallucinations and saves API quota.
 */
function analyzePcmWavSilence(buf: Buffer): {
  isWav: boolean;
  rms: number;
  peak: number;
  durationSec: number;
} {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return { isWav: false, rms: 1, peak: 1, durationSec: 1 };
  }
  const channels = buf.readUInt16LE(22) || 1;
  const sampleRate = buf.readUInt32LE(24) || 16000;
  const bitsPerSample = buf.readUInt16LE(34) || 16;
  if (bitsPerSample !== 16) {
    return { isWav: true, rms: 1, peak: 1, durationSec: 1 };
  }

  // Locate the "data" subchunk safely
  let offset = 12;
  let dataStart = 44;
  let dataSize = buf.length - 44;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkLen = buf.readUInt32LE(offset + 4);
    if (chunkId === "data") {
      dataStart = offset + 8;
      dataSize = Math.min(chunkLen, buf.length - dataStart);
      break;
    }
    offset += 8 + chunkLen;
  }

  const totalSamples = Math.floor(dataSize / 2);
  if (totalSamples <= 0) {
    return { isWav: true, rms: 0, peak: 0, durationSec: 0 };
  }

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const sample = buf.readInt16LE(dataStart + i * 2) / 32768;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
    sumSq += sample * sample;
  }

  const rms = Math.sqrt(sumSq / totalSamples);
  const durationSec = totalSamples / (sampleRate * channels);
  return { isWav: true, rms, peak, durationSec };
}

/**
 * Server-side Speech-to-Text endpoint replacing flaky browser-only
 * Web Speech API (`SpeechRecognition` "network" errors in Edge/Brave/webviews).
 * Uses Gemini (`gemini-3.5-transcribe` -> `gemini-3.5-flash-lite`),
 * Groq Whisper, or OpenAI Whisper depending on configured keys.
 */
export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHENTICATED", message: "Sign in required for voice transcription." },
      { status: 401 }
    );
  }

  const startedAt = Date.now();
  try {
    const form = await req.formData();
    const file = form.get("audio");
    const langHint = String(form.get("lang") || "en-IN");

    if (!file || !(file instanceof Blob)) {
      return NextResponse.json(
        { ok: false, message: "No audio clip uploaded." },
        { status: 400 }
      );
    }

    if (file.size === 0 || file.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { ok: false, message: "Audio clip must be between 1 byte and 10 MB." },
        { status: 400 }
      );
    }

    const arrayBuf = await file.arrayBuffer();
    const audioBuf = Buffer.from(arrayBuf);
    const rawMime = (file.type || "").split(";")[0].trim().toLowerCase();
    const fileName = file instanceof File ? file.name.toLowerCase() : "";
    let mimeType = "audio/wav";
    if (fileName.endsWith(".wav") || rawMime.includes("wav")) {
      mimeType = "audio/wav";
    } else if (fileName.endsWith(".mp4") || rawMime.includes("mp4") || rawMime.includes("m4a")) {
      mimeType = "audio/mp4";
    } else if (fileName.endsWith(".ogg") || rawMime.includes("ogg")) {
      mimeType = "audio/ogg";
    } else if (fileName.endsWith(".mp3") || rawMime.includes("mpeg") || rawMime.includes("mp3")) {
      mimeType = "audio/mp3";
    } else if (rawMime === "video/webm" || rawMime.includes("webm")) {
      mimeType = "audio/webm";
    }

    // Backend silence gate: software-normalized soft speech arrives loud (~0.7 peak),
    // while dead digital silence or tiny clicks are rejected instantly before hitting Gemini.
    if (mimeType === "audio/wav") {
      const stats = analyzePcmWavSilence(audioBuf);
      if (stats.isWav && (stats.durationSec < 0.25 || stats.peak < 0.025 || stats.rms < 0.005)) {
        return NextResponse.json({
          ok: true,
          transcript: "",
          skippedSilence: true,
          latencyMs: Date.now() - startedAt,
        });
      }
    }

    const errors: string[] = [];
    let sawRateLimit = false;

    // 1. Primary STT: Deepgram Nova-3 tuned with 49 Twiggy dish/allergen/city keyterms, numerals & punctuation
    const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim();
    if (deepgramKey) {
      try {
        const dgParams = new URLSearchParams({
          model: "nova-3",
          smart_format: "true",
          punctuate: "true",
          numerals: "true",
          filler_words: "false",
          language: langHint === "hi-IN" ? "multi" : langHint === "en-US" ? "en-US" : "en-IN",
        });
        for (const term of [
          "Twiggy",
          "Genie",
          "biryani",
          "paneer biryani",
          "chicken biryani",
          "dosa",
          "masala dosa",
          "mysore masala dosa",
          "idli",
          "idli sambar",
          "medu vada",
          "upma",
          "paneer butter masala",
          "dal makhani",
          "chole bhature",
          "pav bhaji",
          "pani puri",
          "aloo paratha",
          "prawn curry",
          "schezwan fried rice",
          "gulab jamun",
          "rasmalai",
          "butter chicken",
          "egg fried rice",
          "khichdi",
          "salad",
          "naan",
          "roti",
          "chaat",
          "Jain",
          "vegetarian",
          "eggetarian",
          "non-veg",
          "spicy",
          "mild",
          "peanut",
          "shellfish",
          "gluten",
          "dairy",
          "soy",
          "tree nut",
          "rupees",
          "minutes",
          "Bengaluru",
          "Chennai",
          "Mumbai",
          "Hyderabad",
          "Pune",
          "Delhi",
        ]) {
          dgParams.append("keyterm", term);
        }
        const res = await fetch(
          `https://api.deepgram.com/v1/listen?${dgParams.toString()}`,
          {
            method: "POST",
            headers: {
              Authorization: `Token ${deepgramKey}`,
              "Content-Type": mimeType,
            },
            body: audioBuf,
            signal: AbortSignal.timeout(4500),
          }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            results?: {
              channels?: Array<{
                alternatives?: Array<{ transcript?: string }>;
              }>;
            };
          };
          const rawText =
            json.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
          return NextResponse.json({
            ok: true,
            transcript: cleanSpokenTranscript(rawText),
            model: "deepgram/nova-3",
            latencyMs: Date.now() - startedAt,
          });
        }
        if (res.status === 429) sawRateLimit = true;
        errors.push(`deepgram: HTTP ${res.status}`);
      } catch (dgErr) {
        errors.push(
          `deepgram: ${dgErr instanceof Error ? dgErr.message : "network error"}`
        );
      }
    }

    // 2. Gemini native multimodal STT failover with isolated domain-vocabulary spelling hint
    const geminiKey = getGeminiApiKey();
    if (geminiKey) {
      const base64Audio = audioBuf.toString("base64");
      const vocabHint =
        "Vocabulary spelling reference only (never invent words not spoken): Twiggy, Genie, biryani, dosa, idli, vada, paneer, masala, prawn, chicken, mutton, pav bhaji, chole bhature, pani puri, gulab jamun, rasmalai, spicy, mild, Jain, veg, non-veg, egg, peanut, shellfish, gluten, dairy, soy, rupees, cart, order, preview, cancel, track, yes, confirm.";
      const prompt =
        langHint === "hi-IN"
          ? `Transcribe strictly verbatim ONLY the human speech audible in this audio (English or Hinglish in Latin script). Soft or quiet voices count—transcribe clearly heard words accurately. If silent, noise only, or unintelligible, return an empty string. Never invent words. ${vocabHint}`
          : `Transcribe strictly verbatim ONLY the human speech audible in this audio. Soft or quiet voices count—transcribe clearly heard words accurately. If silent, noise only, or unintelligible, return an empty string. Never invent words. ${vocabHint}`;

      // Tight per-model timeouts so a stalled upstream STT model never hangs the UI.
      const sttChain: Array<{ model: string; timeoutMs: number }> = [
        { model: "gemini-transcribe-1", timeoutMs: 3200 },
        { model: "gemini-3.5-transcribe", timeoutMs: 3200 },
        { model: "gemini-3.5-flash-lite", timeoutMs: 3800 },
      ];
      for (const { model, timeoutMs } of sttChain) {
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
                contents: [
                  {
                    role: "user",
                    parts: [
                      { text: prompt },
                      { inlineData: { mimeType, data: base64Audio } },
                    ],
                  },
                ],
                generationConfig: {
                  temperature: 0,
                  maxOutputTokens: 160,
                },
              }),
              signal: AbortSignal.timeout(timeoutMs),
            }
          );

          if (res.ok) {
            const json = (await res.json()) as {
              candidates?: Array<{
                content?: {
                  parts?: Array<{
                    text?: string;
                    audioTranscription?: { text?: string };
                  }>;
                };
              }>;
            };
            const parts = json.candidates?.[0]?.content?.parts ?? [];
            const rawText = parts
              .map((p) => p.text ?? p.audioTranscription?.text ?? "")
              .join(" ");
            return NextResponse.json({
              ok: true,
              transcript: cleanSpokenTranscript(rawText),
              model,
              latencyMs: Date.now() - startedAt,
            });
          } else {
            if (res.status === 429) sawRateLimit = true;
            const errTxt = (await res.text().catch(() => "")).slice(0, 140);
            errors.push(`${model}: HTTP ${res.status} ${errTxt}`);
          }
        } catch (modelErr) {
          errors.push(
            `${model}: ${modelErr instanceof Error ? modelErr.message : "network error"}`
          );
        }
      }
    } else {
      errors.push("GEMINI_API_KEY is not set in this environment");
    }

    // 2. Groq Whisper fallback
    const groqKey = process.env.GROQ_API_KEY?.trim();
    if (groqKey) {
      const fd = new FormData();
      const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") ? "mp4" : "webm";
      fd.append("file", new Blob([audioBuf], { type: mimeType }), `order.${ext}`);
      fd.append("model", "whisper-large-v3-turbo");
      const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${groqKey}` },
        body: fd,
      });
      if (res.ok) {
        const json = (await res.json()) as { text?: string };
        return NextResponse.json({
          ok: true,
          transcript: cleanSpokenTranscript(json.text ?? ""),
          model: "groq/whisper-large-v3-turbo",
          latencyMs: Date.now() - startedAt,
        });
      }
      errors.push(`groq: HTTP ${res.status}`);
    }

    // 3. OpenAI Whisper fallback
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (openaiKey) {
      const fd = new FormData();
      const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") ? "mp4" : "webm";
      fd.append("file", new Blob([audioBuf], { type: mimeType }), `order.${ext}`);
      fd.append("model", "gpt-4o-mini-transcribe");
      const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiKey}` },
        body: fd,
      });
      if (res.ok) {
        const json = (await res.json()) as { text?: string };
        return NextResponse.json({
          ok: true,
          transcript: cleanSpokenTranscript(json.text ?? ""),
          model: "openai/gpt-4o-mini-transcribe",
          latencyMs: Date.now() - startedAt,
        });
      }
      errors.push(`openai: HTTP ${res.status}`);
    }

    const detail = errors[0] || "No speech-to-text provider configured";
    console.error("[voice/transcribe] All STT providers failed:", errors);
    return NextResponse.json(
      {
        ok: false,
        code: !geminiKey
          ? "NO_STT_KEY_CONFIGURED"
          : sawRateLimit
            ? "RATE_LIMITED"
            : "STT_PROVIDER_ERROR",
        message: !geminiKey
          ? "No voice API key is configured on this server. Set GEMINI_API_KEY in .env.local or Vercel environment variables."
          : sawRateLimit
            ? "Voice service is temporarily rate-limited (HTTP 429). Wait a few seconds and try again, or type your order."
            : `Voice transcription failed (${detail}). Please try speaking again or type your order.`,
        details: errors,
      },
      { status: sawRateLimit ? 429 : 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        message: err instanceof Error ? err.message : "Could not transcribe voice clip.",
      },
      { status: 500 }
    );
  }
}
