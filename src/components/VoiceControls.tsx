"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";

const VOICE_LANGS = [
  { code: "en-IN", label: "EN-IN" },
  { code: "hi-IN", label: "Hinglish" },
  { code: "en-US", label: "EN-US" },
] as const;

export const GENIE_WELCOME_SCRIPT =
  "Hey, welcome back! I'm Genie, your smart, safe food buddy. Ready to find something amazing for you!";

export const GENIE_INVALID_SCRIPT =
  "Invalid request for Genie — I'm only here to help you explore menus, check safety rules, and order food on Twiggy. What would you like to have today?";

export const WELCOME_AUDIO_PATH = "/audio/genie-welcome.wav";
export const INVALID_AUDIO_PATH = "/audio/genie-invalid.wav";

// ---------------------------------------------------------------------------
// Sequential FIFO Speech Queue (never cuts off the welcome mid-sentence!)
// ---------------------------------------------------------------------------
export interface SpeechProgressState {
  isSpeaking: boolean;
  messageId: string | null;
  progress: number;
}

interface SpeechJob {
  text: string;
  staticUrl?: string;
  messageId?: string;
}

const speechQueue: SpeechJob[] = [];
let isProcessingQueue = false;
let currentAudio: HTMLAudioElement | null = null;
let currentBlobUrl: string | null = null;
let currentAbort: AbortController | null = null;
let currentRaf: number | null = null;
let currentFallbackTimer: number | null = null;
const preloadedStaticAudio = new Map<string, string>();
const speechListeners = new Set<(state: SpeechProgressState) => void>();
let currentSpeechState: SpeechProgressState = {
  isSpeaking: false,
  messageId: null,
  progress: 0,
};
let queueGeneration = 0;

function emitSpeechState(next: SpeechProgressState) {
  currentSpeechState = next;
  for (const listener of speechListeners) listener(next);
}

export function subscribeSpeechProgress(
  cb: (state: SpeechProgressState) => void
): () => void {
  speechListeners.add(cb);
  cb(currentSpeechState);
  return () => {
    speechListeners.delete(cb);
  };
}

function clearProgressLoops() {
  if (currentRaf !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(currentRaf);
    currentRaf = null;
  }
  if (currentFallbackTimer !== null && typeof window !== "undefined") {
    window.clearInterval(currentFallbackTimer);
    currentFallbackTimer = null;
  }
}

async function preloadSingleAsset(url: string) {
  if (typeof window === "undefined" || preloadedStaticAudio.has(url)) return;
  try {
    const res = await fetch(url, { cache: "force-cache" });
    if (res.ok) {
      const blob = await res.blob();
      if (!preloadedStaticAudio.has(url)) {
        preloadedStaticAudio.set(url, URL.createObjectURL(blob));
      }
    }
  } catch {
    // Fallback will synthesize via /api/voice/speak if static asset missing
  }
}

export function preloadStaticAudio() {
  void preloadSingleAsset(WELCOME_AUDIO_PATH);
  void preloadSingleAsset(INVALID_AUDIO_PATH);
}

export function stopSpeaking() {
  queueGeneration += 1;
  speechQueue.length = 0;
  isProcessingQueue = false;
  clearProgressLoops();
  if (currentAbort) {
    currentAbort.abort();
    currentAbort = null;
  }
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  emitSpeechState({ isSpeaking: false, messageId: null, progress: 0 });
}

function cleanSpeechText(raw: string): string {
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
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 720);
}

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

function playBrowserFallback(
  clean: string,
  gen: number,
  messageId?: string
): Promise<void> {
  return new Promise((resolve) => {
    if (
      gen !== queueGeneration ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      resolve();
      return;
    }
    clearProgressLoops();
    const utter = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices();
    const en = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
    const pool = en.length ? en : voices;
    let picked: SpeechSynthesisVoice | null = null;
    for (const pat of PREFERRED_FEMALE_PATTERNS) {
      const m = pool.find((v) => pat.test(v.name) && !MALE_VOICE_RE.test(v.name));
      if (m) {
        picked = m;
        break;
      }
    }
    if (picked) {
      utter.voice = picked;
      utter.lang = picked.lang;
    } else {
      utter.lang = "en-IN";
    }
    utter.rate = 0.95;
    utter.pitch = 1.06;

    const estDurationMs = Math.max(1200, clean.length * 64);
    const startTs = performance.now();
    emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: 0 });
    currentFallbackTimer = window.setInterval(() => {
      if (gen !== queueGeneration) {
        clearProgressLoops();
        return;
      }
      const p = Math.min(0.98, (performance.now() - startTs) / estDurationMs);
      emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: p });
    }, 55);

    const finish = () => {
      clearProgressLoops();
      emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: 1 });
      resolve();
    };
    utter.onend = finish;
    utter.onerror = finish;
    window.speechSynthesis.speak(utter);
  });
}

function playAudioUrl(
  url: string,
  gen: number,
  messageId?: string
): Promise<boolean> {
  return new Promise((resolve) => {
    if (gen !== queueGeneration) {
      resolve(false);
      return;
    }
    clearProgressLoops();
    const audio = new Audio(url);
    audio.preload = "auto";
    currentAudio = audio;

    const tick = () => {
      if (gen !== queueGeneration || currentAudio !== audio) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const prog = dur > 0 ? Math.min(1, Math.max(0, audio.currentTime / dur)) : 0.02;
      emitSpeechState({
        isSpeaking: true,
        messageId: messageId ?? null,
        progress: prog,
      });
      if (!audio.paused && !audio.ended) {
        currentRaf = window.requestAnimationFrame(tick);
      }
    };

    audio.onplay = () => {
      if (gen !== queueGeneration || currentAudio !== audio) return;
      emitSpeechState({
        isSpeaking: true,
        messageId: messageId ?? null,
        progress: 0.01,
      });
      currentRaf = window.requestAnimationFrame(tick);
    };
    audio.onended = () => {
      clearProgressLoops();
      if (currentAudio === audio) currentAudio = null;
      emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: 1 });
      resolve(true);
    };
    audio.onerror = () => {
      clearProgressLoops();
      if (currentAudio === audio) currentAudio = null;
      resolve(false);
    };
    audio.play().catch(() => {
      clearProgressLoops();
      if (currentAudio === audio) currentAudio = null;
      resolve(false);
    });
  });
}

async function runSingleJob(job: SpeechJob, gen: number): Promise<void> {
  if (gen !== queueGeneration) return;

  // Keep text crisp while fetching audio (do NOT dim text at progress: 0 before real sound plays!)
  // `playAudioUrl` / `playBrowserFallback` emits `messageId` + `progress: 0.01` on actual `onplay`.

  // 1. Instant playback path for pre-generated studio WAVs (<40 ms start!)
  if (job.staticUrl) {
    const src = preloadedStaticAudio.get(job.staticUrl) || job.staticUrl;
    const ok = await playAudioUrl(src, gen, job.messageId);
    if (ok || gen !== queueGeneration) return;
  }

  // 2. Cloud Gemini TTS (`Aoede`)
  const clean = cleanSpeechText(job.text);
  if (!clean) return;

  const ac = new AbortController();
  currentAbort = ac;

  try {
    const res = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean, voice: "Aoede" }),
      signal: ac.signal,
    });
    if (gen !== queueGeneration) return;
    if (!res.ok) {
      await playBrowserFallback(clean, gen, job.messageId);
      return;
    }
    const blob = await res.blob();
    if (gen !== queueGeneration) return;

    const url = URL.createObjectURL(blob);
    currentBlobUrl = url;
    const played = await playAudioUrl(url, gen, job.messageId);
    if (currentBlobUrl === url) {
      URL.revokeObjectURL(url);
      currentBlobUrl = null;
    }
    if (!played && gen === queueGeneration) {
      await playBrowserFallback(clean, gen, job.messageId);
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (gen === queueGeneration) await playBrowserFallback(clean, gen, job.messageId);
  } finally {
    if (currentAbort === ac) currentAbort = null;
  }
}

async function drainQueue() {
  if (isProcessingQueue) return;
  isProcessingQueue = true;
  const gen = queueGeneration;
  // Report speaking state for the header icon, without dimming any chat text until audio plays
  emitSpeechState({ isSpeaking: true, messageId: null, progress: 0 });

  try {
    while (speechQueue.length > 0 && gen === queueGeneration) {
      const next = speechQueue.shift()!;
      await runSingleJob(next, gen);
    }
  } finally {
    if (gen === queueGeneration) {
      clearProgressLoops();
      isProcessingQueue = false;
      emitSpeechState({ isSpeaking: false, messageId: null, progress: 0 });
    }
  }
}

/**
 * Adds a spoken reply to Genie's FIFO queue so ongoing welcome or narration
 * ALWAYS finishes cleanly without being interrupted mid-word.
 */
export function enqueueSpeech(
  raw: string,
  opts?: { staticUrl?: string; messageId?: string }
) {
  if (typeof window === "undefined") return;
  const cleaned = cleanSpeechText(raw);
  if (!cleaned && !opts?.staticUrl) return;
  // Cap queue so rapid clicks don't stack stale narration forever
  if (speechQueue.length >= 3) {
    speechQueue.splice(1, speechQueue.length - 1);
  }
  speechQueue.push({
    text: cleaned,
    staticUrl: opts?.staticUrl,
    messageId: opts?.messageId,
  });
  void drainQueue();
}

export function speakText(raw: string) {
  enqueueSpeech(raw);
}

// ---------------------------------------------------------------------------
// Minimal Animated Mic Button with Silent Background VAD Auto-Stop (Draft-Only)
// ---------------------------------------------------------------------------
const SILENCE_AUTO_STOP_MS = 2000;
const NO_SPEECH_TIMEOUT_MS = 10000;
const CALIBRATION_MS = 350;
const CLIENT_TRANSCRIBE_TIMEOUT_MS = 9500;

function encodePcmToWav(
  chunks: Float32Array[],
  sourceSampleRate: number,
  speechThreshold: number
): { blob: Blob | null } {
  const targetRate = 16000;
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const ratio = sourceSampleRate / targetRate;
  const rawLen = Math.max(1, Math.round(merged.length / ratio));
  const raw16 = new Float32Array(rawLen);
  let peak = 0;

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
  }

  // Only reject pure digital silence before trimming (avoid long waiting silence diluting RMS!)
  if (peak < 0.03) return { blob: null };

  const frameWin = 320;
  const trimThresh = Math.max(0.015, speechThreshold * 0.58);
  let firstActive = 0;
  let lastActive = rawLen - 1;
  let foundActive = false;

  for (let i = 0; i < rawLen; i += frameWin) {
    const end = Math.min(rawLen, i + frameWin);
    let fSum = 0;
    for (let j = i; j < end; j++) fSum += raw16[j] * raw16[j];
    if (Math.sqrt(fSum / Math.max(1, end - i)) >= trimThresh) {
      if (!foundActive) {
        firstActive = i;
        foundActive = true;
      }
      lastActive = end - 1;
    }
  }
  if (!foundActive) return { blob: null };

  const pad = Math.round(targetRate * 0.22);
  const trimStart = Math.max(0, firstActive - pad);
  const trimEnd = Math.min(rawLen, lastActive + pad);
  const finalLen = trimEnd - trimStart;
  if (finalLen < targetRate * 0.22) return { blob: null };

  // Check RMS on the trimmed active speech segment instead of the entire clip
  let activeSumSq = 0;
  for (let i = trimStart; i < trimEnd; i++) {
    activeSumSq += raw16[i] * raw16[i];
  }
  const activeRms = Math.sqrt(activeSumSq / Math.max(1, finalLen));
  if (activeRms < 0.006) return { blob: null };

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
  for (let i = 0, pos = 44; i < downsampled.length; i++, pos += 2) {
    view.setInt16(pos, downsampled[i], true);
  }
  return { blob: new Blob([buffer], { type: "audio/wav" }) };
}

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
  const [speechState, setSpeechState] = useState<"calibrating" | "waiting" | "speaking">("calibrating");
  const [level, setLevel] = useState(0.15);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(44100);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const startedAtRef = useRef(0);
  const noiseSamplesRef = useRef<number[]>([]);
  const speechThresholdRef = useRef(0.028);
  const consecutiveLoudRef = useRef(0);
  const activeFramesRef = useRef(0);
  const speechDetectedRef = useRef(false);
  const silenceSinceRef = useRef<number | null>(null);
  const finishingRef = useRef(false);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const uploadGenRef = useRef(0);

  const cleanupHardware = () => {
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      processorRef.current.disconnect();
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
    speechDetectedRef.current = false;
    activeFramesRef.current = 0;
    consecutiveLoudRef.current = 0;
    silenceSinceRef.current = null;
    setLevel(0.15);
  };

  const cancelTranscription = () => {
    uploadGenRef.current += 1;
    if (transcribeAbortRef.current) {
      transcribeAbortRef.current.abort();
      transcribeAbortRef.current = null;
    }
    finishingRef.current = false;
    setPhase("idle");
    setErrorMsg(null);
  };

  useEffect(() => {
    setSupported(
      typeof window !== "undefined" &&
        typeof navigator !== "undefined" &&
        Boolean(navigator.mediaDevices?.getUserMedia)
    );
    return () => {
      cleanupHardware();
      if (transcribeAbortRef.current) {
        transcribeAbortRef.current.abort();
        transcribeAbortRef.current = null;
      }
    };
  }, []);

  // Auto-dismiss transient mic errors after 4.5s so pills never linger forever
  useEffect(() => {
    if (!errorMsg) return;
    const t = window.setTimeout(() => setErrorMsg(null), 4500);
    return () => window.clearTimeout(t);
  }, [errorMsg]);

  if (!supported) return null;

  const uploadForTranscription = async (wavBlob: Blob) => {
    const gen = ++uploadGenRef.current;
    if (transcribeAbortRef.current) transcribeAbortRef.current.abort();
    const ac = new AbortController();
    transcribeAbortRef.current = ac;
    const timeoutId = window.setTimeout(() => ac.abort(), CLIENT_TRANSCRIBE_TIMEOUT_MS);

    setPhase("transcribing");
    setErrorMsg(null);
    try {
      const fd = new FormData();
      fd.append("audio", new File([wavBlob], "order.wav", { type: "audio/wav" }));
      fd.append("lang", lang);

      const res = await fetch("/api/voice/transcribe", {
        method: "POST",
        body: fd,
        signal: ac.signal,
      });
      if (gen !== uploadGenRef.current) return;
      const json = (await res.json()) as {
        ok: boolean;
        transcript?: string;
        message?: string;
        skippedSilence?: boolean;
      };
      if (gen !== uploadGenRef.current) return;
      if (!json.ok) {
        setErrorMsg(json.message ?? "Transcription failed. Please try again.");
        return;
      }
      const text = (json.transcript ?? "").trim();
      if (!text || json.skippedSilence) {
        setErrorMsg("No speech detected.");
        return;
      }
      // Draft-only: drop into the chat input box for user review/edit/send
      setErrorMsg(null);
      onTranscript(text, true);
    } catch (err) {
      if (gen !== uploadGenRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        setErrorMsg("Transcription timed out. Please try speaking again.");
      } else {
        setErrorMsg("Network error while transcribing.");
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (transcribeAbortRef.current === ac) transcribeAbortRef.current = null;
      if (gen === uploadGenRef.current) {
        setPhase("idle");
        finishingRef.current = false;
      }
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
      setErrorMsg("No speech detected.");
      setPhase("idle");
      return;
    }

    const encoded = encodePcmToWav(captured, rate, thresh);
    if (!encoded.blob) {
      finishingRef.current = false;
      setErrorMsg("No clear speech detected.");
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
    speechThresholdRef.current = 0.028;
    consecutiveLoudRef.current = 0;
    activeFramesRef.current = 0;
    speechDetectedRef.current = false;
    silenceSinceRef.current = null;
    startedAtRef.current = Date.now();
    setSpeechState("calibrating");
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
        setLevel(Math.max(0.18, Math.min(1, rms * 7)));

        const now = Date.now();
        const elapsedMs = now - startedAtRef.current;

        if (elapsedMs < CALIBRATION_MS) {
          noiseSamplesRef.current.push(rms);
          return;
        }
        if (noiseSamplesRef.current.length > 0) {
          const avg =
            noiseSamplesRef.current.reduce((s, v) => s + v, 0) /
            noiseSamplesRef.current.length;
          const floor = Math.max(0.002, Math.min(0.04, avg));
          speechThresholdRef.current = Math.max(0.028, floor * 3.2);
          noiseSamplesRef.current = [];
          setSpeechState("waiting");
        }

        if (rms >= speechThresholdRef.current) {
          consecutiveLoudRef.current += 1;
          if (consecutiveLoudRef.current >= 2) {
            speechDetectedRef.current = true;
            activeFramesRef.current += 1;
            silenceSinceRef.current = null;
            setSpeechState("speaking");
          }
        } else {
          consecutiveLoudRef.current = 0;
          if (speechDetectedRef.current) {
            if (silenceSinceRef.current === null) {
              silenceSinceRef.current = now;
            } else {
              const silentMs = now - silenceSinceRef.current;
              if (silentMs >= SILENCE_AUTO_STOP_MS) {
                finishRecording(false);
                return;
              }
            }
          } else if (elapsedMs >= NO_SPEECH_TIMEOUT_MS) {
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
    } catch (err) {
      cleanupHardware();
      const name = err instanceof Error ? err.name : "";
      setErrorMsg(
        name === "NotAllowedError" || name === "PermissionDeniedError"
          ? "Microphone permission blocked."
          : name === "NotFoundError"
            ? "No microphone found."
            : "Microphone unavailable."
      );
      setPhase("idle");
    }
  };

  const toggle = () => {
    if (phase === "recording") finishRecording(false);
    else if (phase === "idle") void startRecording();
  };

  return (
    <div className="relative flex items-center">
      {(phase !== "idle" || errorMsg) && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2"
        >
          {errorMsg ? (
            <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-danger/25 bg-white pl-4 pr-2 py-1.5 text-xs font-medium text-danger shadow-lg">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setErrorMsg(null);
                }}
                aria-label="Dismiss voice notice"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-danger-soft hover:text-danger"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-full border border-border bg-white/95 px-4 py-2.5 shadow-xl backdrop-blur-md">
              {/* Visual animation indicator — calm green waveform while auto-stop runs silently */}
              {phase === "transcribing" ? (
                <div className="flex items-center gap-1" aria-hidden="true">
                  <span className="h-2 w-2 rounded-full bg-spice animate-bounce [animation-delay:0ms]" />
                  <span className="h-2 w-2 rounded-full bg-spice animate-bounce [animation-delay:120ms]" />
                  <span className="h-2 w-2 rounded-full bg-spice animate-bounce [animation-delay:240ms]" />
                </div>
              ) : (
                <div className="flex h-6 items-center gap-1" aria-hidden="true">
                  {[0.55, 0.95, 1.0, 0.75, 0.5].map((mult, idx) => (
                    <span
                      key={idx}
                      className={cn(
                        "w-1 rounded-full transition-all duration-100",
                        speechState === "speaking"
                          ? "bg-cardamom"
                          : "bg-spice animate-pulse"
                      )}
                      style={{
                        height:
                          speechState === "speaking"
                            ? `${Math.max(7, Math.round(Math.max(0.32, level) * 22 * mult))}px`
                            : `${Math.round(6 + mult * 8)}px`,
                        animationDelay: `${idx * 110}ms`,
                      }}
                    />
                  ))}
                </div>
              )}

              {/* Minimal crisp status label (no visible countdown pressure) */}
              <span
                className={cn(
                  "whitespace-nowrap text-xs font-semibold",
                  speechState === "speaking" ? "text-cardamom" : "text-ink"
                )}
              >
                {phase === "transcribing"
                  ? "Transcribing…"
                  : speechState === "speaking"
                    ? "Speech detected"
                    : "Start speaking"}
              </span>

              {/* Cancel button while transcribing so user is never stuck waiting */}
              {phase === "transcribing" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    cancelTranscription();
                  }}
                  aria-label="Cancel transcription"
                  title="Cancel transcription"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border text-ink-muted hover:bg-surface-subtle hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              {/* Compact controls during recording */}
              {phase === "recording" && (
                <>
                  <div className="hidden sm:flex items-center gap-0.5 rounded-full bg-surface-subtle p-0.5">
                    {VOICE_LANGS.map((l) => (
                      <button
                        key={l.code}
                        type="button"
                        onClick={() => setLang(l.code)}
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                          lang === l.code
                            ? "bg-ink text-white"
                            : "text-ink-muted hover:text-ink"
                        )}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => finishRecording(false)}
                    disabled={speechState === "calibrating" || speechState === "waiting"}
                    aria-label="Stop and paste text"
                    title="Stop and paste into chat box"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-spice text-white hover:bg-spice-dark disabled:opacity-35"
                  >
                    <Square className="h-3 w-3 fill-white" />
                  </button>
                  <button
                    type="button"
                    onClick={() => finishRecording(true)}
                    aria-label="Cancel recording"
                    title="Cancel"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border text-ink-muted hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={toggle}
        disabled={disabled || phase === "transcribing"}
        title={
          phase === "recording"
            ? "Stop recording"
            : "Start voice input"
        }
        aria-label={phase === "recording" ? "Stop recording" : "Start voice input"}
        className={cn(
          "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors",
          phase === "recording"
            ? speechState === "speaking"
              ? "border-cardamom bg-cardamom text-white"
              : "border-spice bg-spice text-white"
            : "border-border bg-white text-ink-muted hover:border-border-strong hover:text-ink",
          (disabled || phase === "transcribing") && "opacity-60"
        )}
      >
        {phase === "recording" && (
          <span
            className={cn(
              "absolute inset-0 animate-ping rounded-full",
              speechState === "speaking" ? "bg-cardamom/35" : "bg-spice/35"
            )}
            aria-hidden="true"
          />
        )}
        {phase === "transcribing" ? (
          <span className="flex items-center gap-0.5" aria-hidden="true">
            <span className="h-1 w-1 rounded-full bg-spice animate-bounce" />
            <span className="h-1 w-1 rounded-full bg-spice animate-bounce [animation-delay:120ms]" />
            <span className="h-1 w-1 rounded-full bg-spice animate-bounce [animation-delay:240ms]" />
          </span>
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
    const unsubscribe = subscribeSpeechProgress((state) => {
      setSpeaking(state.isSpeaking);
    });
    // Pre-fetch studio Aoede welcome & invalid-request WAVs so playback starts in <40ms!
    preloadStaticAudio();
    return unsubscribe;
  }, []);

  const handleClick = () => {
    const next = !enabled;
    onToggle();
    if (next) {
      enqueueSpeech(GENIE_WELCOME_SCRIPT, { staticUrl: WELCOME_AUDIO_PATH });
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
          ? "Mute Genie voice"
          : "Turn on Genie voice"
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
