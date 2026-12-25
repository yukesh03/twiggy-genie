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
    const rawMime = (file.type || "audio/webm").split(";")[0].trim();
    const mimeType = rawMime === "video/webm" ? "audio/webm" : rawMime || "audio/webm";

    // 1. Gemini native multimodal STT (high accuracy for Indian English & Hinglish)
    const geminiKey = getGeminiApiKey();
    if (geminiKey) {
      const base64Audio = audioBuf.toString("base64");
      const prompt =
        langHint === "hi-IN"
          ? "Transcribe this food-delivery voice order accurately in Hinglish (Latin script) or English. Recognize Indian dishes (dosa, biryani, paneer, prawn curry, idli, jain), spice terms (teekha, kam spicy), and rupee budgets. Return ONLY the exact spoken words — no quotes, labels, or commentary. If silent, return empty string."
          : "Transcribe this food-delivery voice order accurately into plain English (preserve Indian dish names and Hinglish words if spoken). Return ONLY the exact spoken words — no quotes, labels, or commentary. If silent, return empty string.";

      for (const model of ["gemini-3.5-transcribe", "gemini-3.5-flash-lite"]) {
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
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };
          const rawText =
            json.candidates?.[0]?.content?.parts
              ?.map((p) => p.text ?? "")
              .join(" ") ?? "";
          return NextResponse.json({
            ok: true,
            transcript: cleanSpokenTranscript(rawText),
            model,
            latencyMs: Date.now() - startedAt,
          });
        }
      }
    }

    // 2. Groq Whisper fallback
    const groqKey = process.env.GROQ_API_KEY?.trim();
    if (groqKey) {
      const fd = new FormData();
      fd.append("file", new Blob([audioBuf], { type: mimeType }), "order.webm");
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
    }

    // 3. OpenAI Whisper fallback
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (openaiKey) {
      const fd = new FormData();
      fd.append("file", new Blob([audioBuf], { type: mimeType }), "order.webm");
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
    }

    return NextResponse.json(
      {
        ok: false,
        code: "STT_UNAVAILABLE",
        message: "Voice transcription service is unavailable. Check GEMINI_API_KEY or type your order.",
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
