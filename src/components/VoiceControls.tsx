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

export const GENIE_ORDER_PLACED_SCRIPT =
  "Awesome! Your order has been placed and sent to the kitchen. You can track it live right here!";

export const WELCOME_AUDIO_PATH = "/audio/genie-welcome.wav";
export const INVALID_AUDIO_PATH = "/audio/genie-invalid.wav";
export const ORDER_PLACED_AUDIO_PATH = "/audio/genie-order-placed.wav";

// ---------------------------------------------------------------------------
// Sequential FIFO Speech Queue (locked to ONE consistent Aoede voice!)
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
let sharedAudioEl: HTMLAudioElement | null = null;
let audioUnlocked = false;
let currentBlobUrl: string | null = null;
let currentAbort: AbortController | null = null;
let currentRaf: number | null = null;
const preloadedStaticAudio = new Map<string, string>();
const speechListeners = new Set<(state: SpeechProgressState) => void>();
let currentSpeechState: SpeechProgressState = {
  isSpeaking: false,
  messageId: null,
  progress: 0,
};
let queueGeneration = 0;

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = "auto";
  }
  return sharedAudioEl;
}

// Tiny silent WAV used purely to unlock browser autoplay on any direct user click gesture
const SILENT_UNLOCK_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

/**
 * Unlocks the single shared HTMLAudioElement synchronously inside a user click
 * so async Genie replies arriving 3–6 seconds later ALWAYS play cleanly with Aoede!
 */
export function unlockAudioPlayback() {
  if (typeof window === "undefined" || audioUnlocked || isProcessingQueue || speechQueue.length > 0) return;
  const el = getSharedAudio();
  if (!el) return;
  try {
    el.src = SILENT_UNLOCK_DATA_URI;
    el.muted = true;
    const p = el.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        if (el.src === SILENT_UNLOCK_DATA_URI) {
          el.pause();
          el.currentTime = 0;
        }
        el.muted = false;
        audioUnlocked = true;
      }).catch(() => {
        el.muted = false;
      });
    } else {
      el.muted = false;
      audioUnlocked = true;
    }
  } catch {
    el.muted = false;
  }
}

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
  void preloadSingleAsset(ORDER_PLACED_AUDIO_PATH);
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
  if (sharedAudioEl) {
    sharedAudioEl.onplay = null;
    sharedAudioEl.onended = null;
    sharedAudioEl.onerror = null;
    sharedAudioEl.pause();
    sharedAudioEl.currentTime = 0;
  }
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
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
    const audio = getSharedAudio();
    if (!audio) {
      resolve(false);
      return;
    }
    clearProgressLoops();
    audio.muted = false;
    audio.src = url;
    audio.load();

    const tick = () => {
      if (gen !== queueGeneration) return;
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
      if (gen !== queueGeneration) return;
      audioUnlocked = true;
      emitSpeechState({
        isSpeaking: true,
        messageId: messageId ?? null,
        progress: 0.01,
      });
      currentRaf = window.requestAnimationFrame(tick);
    };
    audio.onended = () => {
      clearProgressLoops();
      emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: 1 });
      resolve(true);
    };
    audio.onerror = () => {
      clearProgressLoops();
      resolve(false);
    };
    audio.play().catch(() => {
      clearProgressLoops();
      resolve(false);
    });
  });
}

async function fetchAoedeAudioBlob(
  clean: string,
  signal: AbortSignal
): Promise<Blob | null> {
  // Retry once on transient blip — NEVER swap mid-session to a robotic OS voice!
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) return null;
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean, voice: "Aoede" }),
        signal,
      });
      if (res.ok) return await res.blob();
      // Don't double-hammer server when it already tried all 4 Aoede models (503)
      if (res.status === 503 || res.status === 401 || res.status === 400) return null;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return null;
    }
    if (attempt === 0 && !signal.aborted) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return null;
}

async function runSingleJob(job: SpeechJob, gen: number): Promise<void> {
  if (gen !== queueGeneration) return;

  // 1. Instant playback path for pre-generated studio Aoede WAVs (<40 ms start!)
  if (job.staticUrl) {
    const src = preloadedStaticAudio.get(job.staticUrl) || job.staticUrl;
    const ok = await playAudioUrl(src, gen, job.messageId);
    if (ok || gen !== queueGeneration) return;
  }

  // 2. Cloud Gemini TTS locked strictly to `Aoede` (consistent voice everywhere!)
  const clean = cleanSpeechText(job.text);
  if (!clean) return;

  const ac = new AbortController();
  currentAbort = ac;

  try {
    const blob = await fetchAoedeAudioBlob(clean, ac.signal);
    if (!blob || gen !== queueGeneration) return;

    const url = URL.createObjectURL(blob);
    currentBlobUrl = url;
    await playAudioUrl(url, gen, job.messageId);
    if (currentBlobUrl === url) {
      URL.revokeObjectURL(url);
      currentBlobUrl = null;
    }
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
  if (peak < 0.045) return { blob: null };

  const frameWin = 320;
  const trimThresh = Math.max(0.022, speechThreshold * 0.65);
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
  if (finalLen < targetRate * 0.3) return { blob: null };

  // Check RMS on the trimmed active speech segment instead of the entire clip
  let activeSumSq = 0;
  for (let i = trimStart; i < trimEnd; i++) {
    activeSumSq += raw16[i] * raw16[i];
  }
  const activeRms = Math.sqrt(activeSumSq / Math.max(1, finalLen));
  if (activeRms < 0.012) return { blob: null };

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
  // Strict manual-only lock: mic NEVER starts or emits errors unless directly clicked by the user
  const userClickedMicRef = useRef(false);
  const micButtonRef = useRef<HTMLButtonElement | null>(null);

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
    const stopOnHide = () => {
      if (document.visibilityState === "hidden") {
        cleanupHardware();
        if (transcribeAbortRef.current) {
          transcribeAbortRef.current.abort();
          transcribeAbortRef.current = null;
        }
        userClickedMicRef.current = false;
        finishingRef.current = false;
        setPhase("idle");
        setErrorMsg(null);
      }
    };
    document.addEventListener("visibilitychange", stopOnHide);
    window.addEventListener("pagehide", stopOnHide);
    return () => {
      document.removeEventListener("visibilitychange", stopOnHide);
      window.removeEventListener("pagehide", stopOnHide);
      cleanupHardware();
      if (transcribeAbortRef.current) {
        transcribeAbortRef.current.abort();
        transcribeAbortRef.current = null;
      }
    };
  }, []);

  // Stop any open recording & clear stale mic error whenever chat starts streaming
  useEffect(() => {
    if (disabled) {
      cleanupHardware();
      userClickedMicRef.current = false;
      setPhase((prev) => (prev === "recording" ? "idle" : prev));
      setErrorMsg(null);
    }
  }, [disabled]);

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
        if (userClickedMicRef.current) setErrorMsg("No speech detected.");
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
        userClickedMicRef.current = false;
        setPhase("idle");
        finishingRef.current = false;
      }
    }
  };

  const finishRecording = (cancel: boolean) => {
    if (finishingRef.current) return;
    finishingRef.current = true;

    const wasUserClick = userClickedMicRef.current;
    const captured = pcmChunksRef.current;
    const rate = sampleRateRef.current;
    const heardSpeech = speechDetectedRef.current && activeFramesRef.current >= 3;
    const thresh = speechThresholdRef.current;
    pcmChunksRef.current = [];
    cleanupHardware();

    if (cancel || !wasUserClick) {
      userClickedMicRef.current = false;
      finishingRef.current = false;
      setPhase("idle");
      return;
    }

    if (!heardSpeech) {
      userClickedMicRef.current = false;
      finishingRef.current = false;
      setErrorMsg("No speech detected.");
      setPhase("idle");
      return;
    }

    const encoded = encodePcmToWav(captured, rate, thresh);
    if (!encoded.blob) {
      userClickedMicRef.current = false;
      finishingRef.current = false;
      setErrorMsg("No clear speech detected.");
      setPhase("idle");
      return;
    }

    void uploadForTranscription(encoded.blob);
  };

  const startRecording = async () => {
    // Hard safety lock: refuse to open the microphone without an explicit button click
    if (!userClickedMicRef.current) return;
    setErrorMsg(null);
    finishingRef.current = false;
    pcmChunksRef.current = [];
    noiseSamplesRef.current = [];
    speechThresholdRef.current = 0.036;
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
          // Disable AGC so laptop fans/room hum are never boosted into fake "speech"
          autoGainControl: false,
        },
      });
      // Bail if user navigated away or cancelled while permission dialog was open
      if (!userClickedMicRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      for (const track of stream.getTracks()) {
        track.onended = () => {
          cleanupHardware();
          userClickedMicRef.current = false;
          setPhase("idle");
        };
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      sampleRateRef.current = ctx.sampleRate;
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);

      processor.onaudioprocess = (event) => {
        if (finishingRef.current || !userClickedMicRef.current) return;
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
          const floor = Math.max(0.003, Math.min(0.05, avg));
          speechThresholdRef.current = Math.max(0.036, floor * 3.5);
          noiseSamplesRef.current = [];
          setSpeechState("waiting");
        }

        if (rms >= speechThresholdRef.current) {
          consecutiveLoudRef.current += 1;
          if (consecutiveLoudRef.current >= 3) {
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

  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!e.isTrusted) return;
    if (phase === "recording") {
      finishRecording(false);
    } else if (phase === "idle") {
      userClickedMicRef.current = true;
      void startRecording();
    }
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
        ref={micButtonRef}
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
