import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { getGeminiApiKey } from "@/lib/agent/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

function cleanSpokenTranscript(raw: string): string {
  return raw
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/\brupees?\s+(\d+)/gi, "₹$1")
    .replace(/(\d+)\s+rupees?\b/gi, "₹$1")
    .replace(/\brs\.?\s*(\d+)/gi, "₹$1")
    .trim();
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

    const errors: string[] = [];

    // 1. Gemini native multimodal STT (high accuracy for Indian English & Hinglish)
    const geminiKey = getGeminiApiKey();
    if (geminiKey) {
      const base64Audio = audioBuf.toString("base64");
      const prompt =
        langHint === "hi-IN"
          ? "Transcribe this food-delivery voice order accurately in Hinglish (Latin script) or English. Recognize Indian dishes (dosa, biryani, paneer, prawn curry, idli, jain), spice terms (teekha, kam spicy), and rupee budgets. Return ONLY the exact spoken words — no quotes, labels, or commentary. If silent, return empty string."
          : "Transcribe this food-delivery voice order accurately into plain English (preserve Indian dish names and Hinglish words if spoken). Return ONLY the exact spoken words — no quotes, labels, or commentary. If silent, return empty string.";

      for (const model of ["gemini-3.5-transcribe", "gemini-transcribe-1", "gemini-3.5-flash-lite"]) {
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
              }),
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
            const errTxt = (await res.text().catch(() => "")).slice(0, 180);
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
        code: geminiKey ? "STT_PROVIDER_ERROR" : "NO_STT_KEY_CONFIGURED",
        message: geminiKey
          ? `Transcription failed (${detail}). Please try speaking again or type your order.`
          : "No voice API key is configured on this server. Set GEMINI_API_KEY in .env.local or Vercel environment variables.",
        details: errors,
      },
      { status: 503 }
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
