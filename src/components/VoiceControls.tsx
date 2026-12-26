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

const SILENCE_AUTO_STOP_MS = 3000;
const NO_SPEECH_TIMEOUT_MS = 10000;
const CALIBRATION_MS = 350;

/**
 * Encodes Float32 PCM chunks downsampled to 16 kHz mono into a universal
 * RIFF/WAVE (`audio/wav`) Blob, trimming leading/trailing dead silence
 * so STT hears only the spoken phrase (zero silence hallucinations).
 */
function encodePcmToWav(
  chunks: Float32Array[],
  sourceSampleRate: number,
  speechThreshold: number
): { blob: Blob | null; rms: number; peak: number } {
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
  const rawLen = Math.max(1, Math.round(merged.length / ratio));
  const raw16 = new Float32Array(rawLen);
  let peak = 0;
  let sumSq = 0;

  for (let i = 0; i < rawLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
      count++;
    }
    const sample = count > 0 ? sum / count : merged[start] ?? 0;
    raw16[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
    sumSq += sample * sample;
  }

  const rms = Math.sqrt(sumSq / rawLen);
  if (peak < 0.035 || rms < 0.008) {
    return { blob: null, rms, peak };
  }

  // Trim dead silence before first and after last active frame (keep 250ms padding)
  const frameWin = 320; // 20ms at 16kHz
  const trimThresh = Math.max(0.018, speechThreshold * 0.65);
  let firstActive = 0;
  let lastActive = rawLen - 1;
  let foundActive = false;

  for (let i = 0; i < rawLen; i += frameWin) {
    const end = Math.min(rawLen, i + frameWin);
    let fSum = 0;
    for (let j = i; j < end; j++) fSum += raw16[j] * raw16[j];
    const fRms = Math.sqrt(fSum / Math.max(1, end - i));
    if (fRms >= trimThresh) {
      if (!foundActive) {
        firstActive = i;
        foundActive = true;
      }
      lastActive = end - 1;
    }
  }

  if (!foundActive) {
    return { blob: null, rms, peak };
  }

  const pad = Math.round(targetRate * 0.25);
  const trimStart = Math.max(0, firstActive - pad);
  const trimEnd = Math.min(rawLen, lastActive + pad);
  const finalLen = trimEnd - trimStart;
  if (finalLen < targetRate * 0.25) {
    return { blob: null, rms, peak };
  }

  const downsampled = new Int16Array(finalLen);
  for (let i = 0; i < finalLen; i++) {
    const clamped = Math.max(-1, Math.min(1, raw16[trimStart + i]));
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
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, downsampled.length * 2, true);

  let pos = 44;
  for (let i = 0; i < downsampled.length; i++, pos += 2) {
    view.setInt16(pos, downsampled[i], true);
  }
  return { blob: new Blob([buffer], { type: "audio/wav" }), rms, peak };
}

/**
 * Reliable Voice Ordering Mic Button with Voice Activity Detection (VAD):
 * 1. Click mic -> calibrates ambient room noise (350 ms).
 * 2. Waits for real human speech (never sends silence -> zero hallucinations, zero wasted 429s).
 * 3. Once the user starts talking and stops, waits 3 FULL SECONDS of silence,
 *    then trims silence and transcribes to `/api/voice/transcribe`.
 * 4. Drops the recognized text INTO THE CHAT INPUT BOX ONLY (never auto-sends),
 *    so the user can review, edit, delete, or press Send.
 */
export function VoiceMicButton({
  onTranscript,
  disabled,
}: {
  onTranscript: (text: string, isFinal: boolean) => void;
  disabled?: boolean;
}) {
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<"idle" | "recording" | "transcribing">("idle");
  const [lang, setLang] = useState<(typeof VOICE_LANGS)[number]["code"]>("en-IN");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [speechState, setSpeechState] = useState<"calibrating" | "waiting" | "speaking" | "countdown">("calibrating");
  const [silenceCountdown, setSilenceCountdown] = useState<number>(3);
  const [level, setLevel] = useState(0.15);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(44100);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // VAD refs
  const startedAtRef = useRef(0);
  const noiseSamplesRef = useRef<number[]>([]);
  const noiseFloorRef = useRef(0.006);
  const speechThresholdRef = useRef(0.028);
  const consecutiveLoudRef = useRef(0);
  const activeFramesRef = useRef(0);
  const speechDetectedRef = useRef(false);
  const silenceSinceRef = useRef<number | null>(null);
  const finishingRef = useRef(false);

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
        skippedSilence?: boolean;
      };
      if (!json.ok) {
        setErrorMsg(json.message ?? "Could not transcribe audio. Please try again.");
        return;
      }
      const text = (json.transcript ?? "").trim();
      if (!text || json.skippedSilence) {
        setErrorMsg("No clear speech detected. Speak closer to the mic and try again.");
        return;
      }
      // Put recognized words into the chat box ONLY — never auto-send!
      onTranscript(text, true);
    } catch {
      setErrorMsg("Upload failed while transcribing. Check your connection and retry.");
    } finally {
      setPhase("idle");
      finishingRef.current = false;
    }
  };

  const finishRecording = (cancel: boolean) => {
    if (finishingRef.current) return;
    finishingRef.current = true;

    const captured = pcmChunksRef.current;
    const rate = sampleRateRef.current;
    const heardSpeech = speechDetectedRef.current && activeFramesRef.current >= 2;
    const thresh = speechThresholdRef.current;
    pcmChunksRef.current = [];
    cleanupHardware();

    if (cancel) {
      finishingRef.current = false;
      setPhase("idle");
      return;
    }

    if (!heardSpeech) {
      finishingRef.current = false;
      setErrorMsg("No speech detected — I didn't send anything to Genie.");
      setPhase("idle");
      return;
    }

    const encoded = encodePcmToWav(captured, rate, thresh);
    if (!encoded.blob) {
      finishingRef.current = false;
      setErrorMsg("Only quiet background noise was detected — try speaking a bit closer to the mic.");
      setPhase("idle");
      return;
    }

    void uploadForTranscription(encoded.blob);
  };

  const startRecording = async () => {
    setErrorMsg(null);
    finishingRef.current = false;
    pcmChunksRef.current = [];
    noiseSamplesRef.current = [];
    noiseFloorRef.current = 0.006;
    speechThresholdRef.current = 0.028;
    consecutiveLoudRef.current = 0;
    activeFramesRef.current = 0;
    speechDetectedRef.current = false;
    silenceSinceRef.current = null;
    startedAtRef.current = Date.now();
    setElapsedSec(0);
    setSpeechState("calibrating");
    setSilenceCountdown(3);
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
        if (finishingRef.current) return;
        const input = event.inputBuffer.getChannelData(0);
        pcmChunksRef.current.push(new Float32Array(input));

        let sumSq = 0;
        for (let i = 0; i < input.length; i += 4) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / (input.length / 4));
        setLevel(Math.max(0.15, Math.min(1, rms * 6)));

        const now = Date.now();
        const elapsedMs = now - startedAtRef.current;

        // 1. Calibrate ambient room noise floor during the first 350ms
        if (elapsedMs < CALIBRATION_MS) {
          noiseSamplesRef.current.push(rms);
          return;
        }
        if (noiseSamplesRef.current.length > 0) {
          const avg =
            noiseSamplesRef.current.reduce((s, v) => s + v, 0) /
            noiseSamplesRef.current.length;
          noiseFloorRef.current = Math.max(0.002, Math.min(0.04, avg));
          speechThresholdRef.current = Math.max(0.028, noiseFloorRef.current * 3.2);
          noiseSamplesRef.current = [];
          setSpeechState("waiting");
        }

        // 2. Voice Activity Detection (ignore single clicks/pops)
        if (rms >= speechThresholdRef.current) {
          consecutiveLoudRef.current += 1;
          if (consecutiveLoudRef.current >= 2) {
            speechDetectedRef.current = true;
            activeFramesRef.current += 1;
            silenceSinceRef.current = null;
            setSpeechState("speaking");
            setSilenceCountdown(3);
          }
        } else {
          consecutiveLoudRef.current = 0;
          if (speechDetectedRef.current) {
            // 3. Start 3-second silence timer once user stops speaking
            if (silenceSinceRef.current === null) {
              silenceSinceRef.current = now;
              setSpeechState("countdown");
              setSilenceCountdown(3);
            } else {
              const silentMs = now - silenceSinceRef.current;
              const remSec = Math.max(0, Math.ceil((SILENCE_AUTO_STOP_MS - silentMs) / 1000));
              setSilenceCountdown(remSec);
              if (silentMs >= SILENCE_AUTO_STOP_MS) {
                finishRecording(false);
                return;
              }
            }
          } else if (elapsedMs >= NO_SPEECH_TIMEOUT_MS) {
            // 4. Stop cleanly without hitting Gemini if user never spoke
            finishRecording(false);
            return;
          }
        }
      };

      source.connect(processor);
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
              Transcribing your exact words into the chat box…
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
                  {speechState === "calibrating"
                    ? "Calibrating mic…"
                    : speechState === "waiting"
                      ? `Listening… (${elapsedSec}s)`
                      : speechState === "speaking"
                        ? `Speaking detected… (${elapsedSec}s)`
                        : `Pasting in ${silenceCountdown}s…`}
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
                {speechState === "countdown"
                  ? "Silence detected — waiting 3 seconds, then placing the text in the chat box for you to review or send."
                  : "Speak your order clearly. After you stop, I'll wait 3 seconds and place the words in the chat box (without sending automatically)."}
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
                  disabled={speechState === "calibrating" || speechState === "waiting"}
                  className="inline-flex items-center gap-1 rounded-full bg-spice px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-spice-dark disabled:opacity-40"
                >
                  <Square className="h-3 w-3 fill-white" />
                  Stop &amp; Put in Box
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
