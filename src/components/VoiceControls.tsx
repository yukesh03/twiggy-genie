"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";

const VOICE_LANGS = [
  { code: "en-IN", label: "EN-IN" },
  { code: "hi-IN", label: "Hinglish" },
  { code: "en-US", label: "EN-US" },
] as const;

export const GENIE_WELCOME_SCRIPT =
  "Hi, I'm Genie, your friendly food assistant. Tell me what you're craving, your budget, or any allergies, and I'll handle the rest. What would you like to order today?";

// Shared audio playback manager so new replies smoothly stop previous audio (zero overlap/cutoff).
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let activeRequestAbort: AbortController | null = null;
let speakingListener: ((isSpeaking: boolean) => void) | null = null;

function setSpeakingState(val: boolean) {
  speakingListener?.(val);
}

export function stopSpeaking() {
  if (activeRequestAbort) {
    activeRequestAbort.abort();
    activeRequestAbort = null;
  }
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  setSpeakingState(false);
}

// Browser fallback voice selector (used ONLY if cloud Gemini TTS is offline).
const PREFERRED_FEMALE_PATTERNS: RegExp[] = [
  /microsoft\s+aria\s+online.*natural/i,
  /microsoft\s+ava\s+online.*natural/i,
  /microsoft\s+jenny\s+online.*natural/i,
  /microsoft\s+sonia\s+online.*natural/i,
  /microsoft\s+neerja\s+online.*natural/i,
  /google\s+uk\s+english\s+female/i,
  /\bsamantha\b/i,
  /\bava\b/i,
  /\bkaren\b/i,
  /\bmoira\b/i,
  /microsoft\s+neerja/i,
  /microsoft\s+heera/i,
  /microsoft\s+zira/i,
  /microsoft\s+hazel/i,
];

const MALE_VOICE_RE =
  /\b(male|david|mark|george|ravi|prabhat|rishi|daniel|alex|guy|ryan|andrew|brian|christopher|eric|roger|steffan|fred)\b/i;

function pickBrowserFemaleVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const en = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const pool = en.length ? en : voices;
  for (const pat of PREFERRED_FEMALE_PATTERNS) {
    const match = pool.find((v) => pat.test(v.name) && !MALE_VOICE_RE.test(v.name));
    if (match) return match;
  }
  return pool.find((v) => !MALE_VOICE_RE.test(v.name)) ?? pool[0] ?? null;
}

function speakWithBrowserFallback(clean: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const utter = new SpeechSynthesisUtterance(clean);
  const voice = pickBrowserFemaleVoice();
  if (voice) {
    utter.voice = voice;
    utter.lang = voice.lang;
  } else {
    utter.lang = "en-IN";
  }
  utter.rate = 0.94;
  utter.pitch = 1.07;
  utter.volume = 1.0;
  utter.onstart = () => setSpeakingState(true);
  utter.onend = () => setSpeakingState(false);
  utter.onerror = () => setSpeakingState(false);
  window.speechSynthesis.speak(utter);
}

/**
 * Plays studio-grade, sweet, smooth female neural voice via `/api/voice/speak`
 * (Gemini TTS `Aoede`, cached on server for instant welcome replay).
 * Falls back cleanly to single-utterance browser speechSynthesis only if offline.
 */
export async function speakText(raw: string): Promise<void> {
  if (typeof window === "undefined") return;
  stopSpeaking();

  const clean = raw
    .replace(/```[\s\S]*?```/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\bcfm_[a-zA-Z0-9_-]+\b/g, "your confirmation ticket")
    .replace(/\bORD-[A-Z0-9-]+\b/g, "your order")
    .replace(/₹\s*([\d,]+)/g, "$1 rupees")
    .replace(/\bETA\b/g, "estimated delivery time")
    .replace(/(\d+)\s*[×x]\s*/gi, "$1 ")
    .replace(/[*_`>#|]+/g, " ")
    .replace(/[•·]/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 720);

  if (!clean) return;

  const ac = new AbortController();
  activeRequestAbort = ac;
  setSpeakingState(true);

  try {
    const res = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean, voice: "Aoede" }),
      signal: ac.signal,
    });

    if (ac.signal.aborted) return;

    if (!res.ok) {
      speakWithBrowserFallback(clean);
      return;
    }

    const blob = await res.blob();
    if (ac.signal.aborted) return;

    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.preload = "auto";
    activeAudioUrl = url;
    activeAudioEl = audio;
    audio.onended = () => stopSpeaking();
    audio.onerror = () => {
      stopSpeaking();
      speakWithBrowserFallback(clean);
    };
    await audio.play();
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    speakWithBrowserFallback(clean);
  } finally {
    if (activeRequestAbort === ac) activeRequestAbort = null;
  }
}

/**
 * Encodes Float32 PCM chunks downsampled to 16 kHz mono into a universal
 * RIFF/WAVE (`audio/wav`) Blob — eliminates WebM/EBML corruption across
 * Chrome, Edge, Brave, Safari, and Firefox.
 */
function encodePcmToWav(chunks: Float32Array[], sourceSampleRate: number): Blob {
  const targetRate = 16000;
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  // Linear downsample to 16 kHz mono
  const ratio = sourceSampleRate / targetRate;
  const newLength = Math.max(1, Math.round(merged.length / ratio));
  const downsampled = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
      count++;
    }
    const sample = count > 0 ? sum / count : merged[start] ?? 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    downsampled[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const buffer = new ArrayBuffer(44 + downsampled.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + downsampled.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // linear PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, downsampled.length * 2, true);

  let pos = 44;
  for (let i = 0; i < downsampled.length; i++, pos += 2) {
    view.setInt16(pos, downsampled[i], true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/**
 * Reliable Voice Ordering Mic Button:
 * Captures real microphone audio as universal 16 kHz mono PCM WAV via Web Audio API
 * (with live audio level bars) and transcribes via `/api/voice/transcribe`
 * (Gemini 3.5 Transcribe -> Gemini Transcribe 1 -> Gemini 3.5 Flash Lite / Whisper).
 * Zero Chromium `SpeechRecognition` "network" errors and zero WebM header corruption!
 */
export function VoiceMicButton({
  onTranscript,
  onSubmitVoice,
  disabled,
}: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onSubmitVoice?: (text: string) => void;
  disabled?: boolean;
}) {
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<"idle" | "recording" | "transcribing">("idle");
  const [lang, setLang] = useState<(typeof VOICE_LANGS)[number]["code"]>("en-IN");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0.15);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(44100);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    setSupported(
      typeof window !== "undefined" &&
        typeof navigator !== "undefined" &&
        Boolean(navigator.mediaDevices?.getUserMedia)
    );
    return () => {
      cleanupHardware();
    };
  }, []);

  const cleanupHardware = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      sourceNodeRef.current.disconnect();
      sourceNodeRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setLevel(0.15);
  };

  if (!supported) return null;

  const uploadForTranscription = async (wavBlob: Blob) => {
    setPhase("transcribing");
    try {
      const fd = new FormData();
      fd.append("audio", new File([wavBlob], "order.wav", { type: "audio/wav" }));
      fd.append("lang", lang);

      const res = await fetch("/api/voice/transcribe", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json()) as {
        ok: boolean;
        transcript?: string;
        message?: string;
      };
      if (!json.ok) {
        setErrorMsg(json.message ?? "Could not transcribe audio. Please try again.");
        return;
      }
      const text = (json.transcript ?? "").trim();
      if (!text) {
        setErrorMsg("Didn't catch any words. Try speaking a bit closer to the mic.");
        return;
      }
      onTranscript(text, true);
      if (onSubmitVoice) onSubmitVoice(text);
    } catch {
      setErrorMsg("Upload failed while transcribing. Check your connection and retry.");
    } finally {
      setPhase("idle");
    }
  };

  const finishRecording = (cancel: boolean) => {
    const captured = pcmChunksRef.current;
    const rate = sampleRateRef.current;
    pcmChunksRef.current = [];
    cleanupHardware();

    if (cancel) {
      setPhase("idle");
      return;
    }

    const totalSamples = captured.reduce((s, c) => s + c.length, 0);
    if (totalSamples < rate * 0.25) {
      setErrorMsg("Recording was too short. Hold and speak your order clearly.");
      setPhase("idle");
      return;
    }

    const wavBlob = encodePcmToWav(captured, rate);
    void uploadForTranscription(wavBlob);
  };

  const startRecording = async () => {
    setErrorMsg(null);
    pcmChunksRef.current = [];
    setElapsedSec(0);
    stopSpeaking();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      sampleRateRef.current = ctx.sampleRate;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        // Copy samples so browser audio ring-buffer reuse doesn't overwrite them
        pcmChunksRef.current.push(new Float32Array(input));
        let sumSq = 0;
        for (let i = 0; i < input.length; i += 4) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / (input.length / 4));
        setLevel(Math.max(0.15, Math.min(1, rms * 6)));
      };

      source.connect(processor);
      // Connect to destination with zero-gain output so Chrome fires onaudioprocess silently
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      audioCtxRef.current = ctx;
      sourceNodeRef.current = source;
      processorRef.current = processor;

      setPhase("recording");
      timerRef.current = setInterval(() => {
        setElapsedSec((s) => {
          if (s >= 29) {
            finishRecording(false);
            return 30;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      cleanupHardware();
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setErrorMsg("Microphone permission blocked. Allow mic access in your browser settings.");
      } else if (name === "NotFoundError") {
        setErrorMsg("No microphone found. Connect a mic and try again.");
      } else {
        setErrorMsg("Could not access microphone. Try typing or check device audio.");
      }
      setPhase("idle");
    }
  };

  const stopRecording = (cancel = false) => {
    finishRecording(cancel);
  };

  const toggle = () => {
    if (phase === "recording") stopRecording(false);
    else if (phase === "idle") void startRecording();
  };

  return (
    <div className="relative flex items-center">
      {(phase !== "idle" || errorMsg) && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 z-40 w-[min(92vw,440px)] -translate-x-1/2 rounded-2xl border border-border bg-white px-4 py-3 shadow-xl space-y-2.5"
        >
          {errorMsg ? (
            <div className="flex items-start justify-between gap-2 text-xs text-danger">
              <span className="font-medium">{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Dismiss voice error"
                className="text-ink-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : phase === "transcribing" ? (
            <div className="flex items-center gap-2.5 py-1 text-xs font-semibold text-spice">
              <Loader2 className="h-4 w-4 animate-spin" />
              Understanding your voice order with Genie AI…
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-spice">
                  <span className="flex h-4 items-center gap-0.5" aria-hidden="true">
                    {[0.6, 1, 0.8, 0.5, 0.9].map((mult, idx) => (
                      <span
                        key={idx}
                        className="w-1 rounded-full bg-spice transition-all duration-100"
                        style={{ height: `${Math.max(4, Math.round(level * 16 * mult))}px` }}
                      />
                    ))}
                  </span>
                  Recording… 0:{String(elapsedSec).padStart(2, "0")}
                </div>
                <div className="flex items-center gap-1">
                  {VOICE_LANGS.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => setLang(l.code)}
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                        lang === l.code
                          ? "bg-ink text-white"
                          : "bg-surface-subtle text-ink-muted hover:text-ink"
                      )}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-ink-muted">
                Speak clearly — e.g. &ldquo;Order something spicy under 300 rupees, no peanuts&rdquo;.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => stopRecording(true)}
                  className="rounded-full border border-border px-3 py-1 text-[11px] font-semibold text-ink-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => stopRecording(false)}
                  className="inline-flex items-center gap-1 rounded-full bg-spice px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-spice-dark"
                >
                  <Square className="h-3 w-3 fill-white" />
                  Stop &amp; Send
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={toggle}
        disabled={disabled || phase === "transcribing"}
        title={
          phase === "recording"
            ? "Stop recording & transcribe"
            : "Voice order with Genie AI (English & Hinglish)"
        }
        aria-label={phase === "recording" ? "Stop recording" : "Start voice order"}
        className={cn(
          "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors",
          phase === "recording"
            ? "border-spice bg-spice text-white"
            : "border-border bg-white text-ink-muted hover:border-border-strong hover:text-ink",
          (disabled || phase === "transcribing") && "opacity-60"
        )}
      >
        {phase === "recording" && (
          <span
            className="absolute inset-0 animate-ping rounded-full bg-spice/35"
            aria-hidden="true"
          />
        )}
        {phase === "transcribing" ? (
          <Loader2 className="h-4 w-4 animate-spin text-spice" />
        ) : phase === "recording" ? (
          <Square className="h-3.5 w-3.5 fill-white" />
        ) : (
          <Mic className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}

export function VoiceOutputToggle({
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: () => void;
}) {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    speakingListener = setSpeaking;
    return () => {
      if (speakingListener === setSpeaking) speakingListener = null;
    };
  }, []);

  const handleClick = () => {
    const next = !enabled;
    onToggle();
    if (next) {
      void speakText(GENIE_WELCOME_SCRIPT);
    } else {
      stopSpeaking();
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title={
        enabled
          ? "Mute Genie voice (sweet HD voice: Aoede)"
          : "Turn on Genie voice (sweet HD voice: Aoede)"
      }
      aria-label={enabled ? "Mute Genie voice" : "Enable Genie voice"}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
        enabled
          ? "border-cardamom/30 bg-cardamom-soft text-cardamom"
          : "border-border bg-white text-ink-muted hover:text-ink"
      )}
    >
      {enabled ? (
        <Volume2
          className={cn("h-3.5 w-3.5", speaking && "animate-pulse")}
          aria-hidden="true"
        />
      ) : (
        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">
        {enabled ? (speaking ? "Speaking…" : "Voice on") : "Voice off"}
      </span>
    </button>
  );
}
