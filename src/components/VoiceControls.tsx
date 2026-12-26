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
  fallbackStaticUrl?: string;
  messageId?: string;
}

const speechQueue: SpeechJob[] = [];
let isProcessingQueue = false;
let sharedAudioEl: HTMLAudioElement | null = null;
let audioUnlocked = false;
let currentBlobUrl: string | null = null;
let currentAbort: AbortController | null = null;
let currentRaf: number | null = null;
let sweepRaf: number | null = null;
let sweepToken = 0;
const preloadedStaticAudio = new Map<string, string>();
const speechListeners = new Set<(state: SpeechProgressState) => void>();
const revealCompleteListeners = new Set<(messageId: string) => void>();
let currentJobMessageId: string | null = null;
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

export function subscribeRevealComplete(
  cb: (messageId: string) => void
): () => void {
  revealCompleteListeners.add(cb);
  return () => {
    revealCompleteListeners.delete(cb);
  };
}

function notifyRevealComplete(messageId?: string | null) {
  if (!messageId) return;
  for (const listener of revealCompleteListeners) listener(messageId);
}

function clearSweepLoop() {
  sweepToken += 1;
  if (sweepRaf !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(sweepRaf);
    sweepRaf = null;
  }
}

function clearProgressLoops() {
  if (currentRaf !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(currentRaf);
    currentRaf = null;
  }
  if (fallbackProgressTimer !== null && typeof window !== "undefined") {
    window.clearInterval(fallbackProgressTimer);
    fallbackProgressTimer = null;
  }
  if (fallbackWatchdogTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(fallbackWatchdogTimer);
    fallbackWatchdogTimer = null;
  }
  clearSweepLoop();
}

/**
 * Runs a crisp 60fps left-to-right blue text reveal sweep synchronized to reading pace.
 * Automatically yields immediately if real `Aoede` audio starts playing on the same turn.
 */
export function startTextSweep(messageId: string, rawText: string) {
  if (typeof window === "undefined" || !messageId) return;
  const clean = cleanSpeechText(rawText);
  if (!clean) return;
  clearSweepLoop();
  const token = sweepToken;
  const words = clean.split(/\s+/).filter(Boolean).length;
  // Adaptive reading sweep: crisp 1.4s–3.6s so short and long replies feel lively and natural
  const durationMs = Math.max(1400, Math.min(3600, words * 95));
  const startedAt = performance.now();
  // Emit opening frame synchronously so the blue sweep never misses its first tick
  emitSpeechState({
    isSpeaking: isProcessingQueue,
    messageId,
    progress: 0.02,
  });

  const step = (now: number) => {
    if (token !== sweepToken) return;
    const progress = Math.min(1, Math.max(0.01, (now - startedAt) / durationMs));
    emitSpeechState({
      isSpeaking: isProcessingQueue,
      messageId,
      progress,
    });
    if (progress < 1) {
      sweepRaf = window.requestAnimationFrame(step);
    } else {
      sweepRaf = null;
      notifyRevealComplete(messageId);
      emitSpeechState({
        isSpeaking: isProcessingQueue,
        messageId: null,
        progress: 0,
      });
    }
  };
  sweepRaf = window.requestAnimationFrame(step);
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
  const prevMsgId = currentJobMessageId || currentSpeechState.messageId;
  queueGeneration += 1;
  const queuedIds = speechQueue.map((j) => j.messageId).filter(Boolean) as string[];
  speechQueue.length = 0;
  currentJobMessageId = null;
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
  if (activeStreamAudioCtx) {
    void activeStreamAudioCtx.close().catch(() => {});
    activeStreamAudioCtx = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
  emitSpeechState({ isSpeaking: false, messageId: null, progress: 0 });
  if (prevMsgId) notifyRevealComplete(prevMsgId);
  for (const id of queuedIds) notifyRevealComplete(id);
}

function cleanSpeechText(raw: string): string {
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
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .trim()
    .slice(0, 320);
}

// Slightly brisk, lively speech rate (preserves sweet Aoede pitch!)
const GENIE_PLAYBACK_RATE = 1.08;
let activeStreamAudioCtx: AudioContext | null = null;
let fallbackProgressTimer: number | null = null;
let fallbackWatchdogTimer: number | null = null;
let lockedBrowserVoiceName: string | null = null;
// Avoid ping-ponging between Aoede static WAVs and browser voice when Gemini hits 10/day RPD
let cloudTtsCooldownUntil = 0;
let currentVoiceMode: "aoede" | "backup" = "aoede";
const voiceModeListeners = new Set<(mode: "aoede" | "backup") => void>();

function setVoiceMode(mode: "aoede" | "backup") {
  if (currentVoiceMode === mode) return;
  currentVoiceMode = mode;
  for (const cb of voiceModeListeners) cb(mode);
}

const CONSISTENT_FEMALE_VOICES: RegExp[] = [
  /microsoft\s+aria\s+online.*natural/i,
  /microsoft\s+neerja\s+online.*natural/i,
  /microsoft\s+ava\s+online.*natural/i,
  /microsoft\s+jenny\s+online.*natural/i,
  /microsoft\s+sonia\s+online.*natural/i,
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
const MALE_VOICE_FILTER =
  /\b(male|david|mark|george|ravi|prabhat|rishi|daniel|alex|guy|ryan|andrew|brian|christopher|eric|roger|steffan|fred)\b/i;

function pickConsistentFemaleVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  if (lockedBrowserVoiceName) {
    const locked = voices.find((v) => v.name === lockedBrowserVoiceName);
    if (locked) return locked;
  }

  const enPool = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const pool = enPool.length ? enPool : voices;
  for (const pat of CONSISTENT_FEMALE_VOICES) {
    const match = pool.find((v) => pat.test(v.name) && !MALE_VOICE_FILTER.test(v.name));
    if (match) {
      lockedBrowserVoiceName = match.name;
      return match;
    }
  }
  const nonMale = pool.find((v) => !MALE_VOICE_FILTER.test(v.name)) ?? pool[0] ?? null;
  if (nonMale) lockedBrowserVoiceName = nonMale.name;
  return nonMale;
}

/**
 * Zero-silence fallback when Gemini TTS daily free-tier quota (10/day/model) hits HTTP 429:
 * - Waits 55ms after cancel() to dodge Windows Chromium's stuck-utterance bug
 * - Drives a smooth monotonic 60fps progress clock (nudged forward by `onboundary`, never backward!)
 * - Enforces a guaranteed watchdog timeout so the text animation can NEVER freeze mid-word.
 */
function playConsistentBrowserVoice(
  clean: string,
  gen: number,
  messageId?: string
): Promise<boolean> {
  return new Promise((resolve) => {
    if (
      gen !== queueGeneration ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      resolve(false);
      return;
    }

    const wasBusy =
      window.speechSynthesis.speaking || window.speechSynthesis.pending;
    if (wasBusy) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    let settled = false;
    let rafId = 0;
    let maxProgress = 0.01;
    const estMs = Math.max(1400, clean.length * 58);

    const cleanup = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (fallbackProgressTimer !== null) {
        window.clearInterval(fallbackProgressTimer);
        fallbackProgressTimer = null;
      }
      if (fallbackWatchdogTimer !== null) {
        window.clearTimeout(fallbackWatchdogTimer);
        fallbackWatchdogTimer = null;
      }
      if (ok && gen === queueGeneration) {
        emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: 1 });
      }
      resolve(ok);
    };

    const startClock = () => {
      const startedAt = performance.now();
      const step = (now: number) => {
        if (settled || gen !== queueGeneration) return;
        const timed = Math.min(0.98, Math.max(0.01, (now - startedAt) / estMs));
        if (timed > maxProgress) maxProgress = timed;
        emitSpeechState({
          isSpeaking: true,
          messageId: messageId ?? null,
          progress: maxProgress,
        });
        rafId = window.requestAnimationFrame(step);
      };
      rafId = window.requestAnimationFrame(step);
    };

    const dispatchSpeak = () => {
      if (settled || gen !== queueGeneration) return;
      try {
        window.speechSynthesis.resume();
      } catch {
        // Ignore
      }

      const utter = new SpeechSynthesisUtterance(clean);
      const voice = pickConsistentFemaleVoice();
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang;
      } else {
        utter.lang = "en-IN";
      }
      utter.rate = 1.04;
      utter.pitch = 1.02;

      let clockStarted = false;
      const dispatchedAt = performance.now();
      utter.onstart = () => {
        if (gen !== queueGeneration) {
          cleanup(false);
          return;
        }
        if (!clockStarted) {
          clockStarted = true;
          startClock();
        }
      };

      utter.onboundary = (ev) => {
        if (settled || gen !== queueGeneration) return;
        if (!clockStarted) {
          clockStarted = true;
          startClock();
        }
        if (typeof ev.charIndex === "number" && clean.length > 0) {
          const boundProg = Math.min(0.98, (ev.charIndex + 4) / clean.length);
          if (boundProg > maxProgress) maxProgress = boundProg;
        }
      };

      // If browser finishes suspiciously fast (<300ms without ever speaking), fall back to full visual sweep!
      utter.onend = () => {
        const elapsed = performance.now() - dispatchedAt;
        cleanup(elapsed >= 300 || clockStarted);
      };
      utter.onerror = () => cleanup(false);

      // Watchdog ensures text reveal completes smoothly even if Chromium drops onend
      fallbackWatchdogTimer = window.setTimeout(() => {
        cleanup(true);
      }, estMs + 1400);

      // If browser delays `onstart` >300ms, kick off smooth sweep anyway so text never stalls
      fallbackProgressTimer = window.setInterval(() => {
        if (!clockStarted && gen === queueGeneration) {
          clockStarted = true;
          startClock();
        }
      }, 320);

      try {
        window.speechSynthesis.speak(utter);
      } catch {
        cleanup(false);
      }
    };

    if (wasBusy) {
      window.setTimeout(dispatchSpeak, 60);
    } else {
      dispatchSpeak();
    }
  });
}

function playAudioUrl(
  url: string,
  gen: number,
  messageId?: string,
  range?: { start: number; end: number }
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
    const rStart = range?.start ?? 0;
    const rEnd = range?.end ?? 1;
    clearProgressLoops();
    audio.muted = false;
    audio.src = url;
    audio.playbackRate = GENIE_PLAYBACK_RATE;
    audio.preservesPitch = true;
    audio.load();

    const tick = () => {
      if (gen !== queueGeneration) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const local = dur > 0 ? Math.min(1, Math.max(0, audio.currentTime / dur)) : 0.02;
      const globalProg = rStart + (rEnd - rStart) * local;
      emitSpeechState({
        isSpeaking: true,
        messageId: messageId ?? null,
        progress: globalProg,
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
        progress: Math.max(0.01, rStart),
      });
      currentRaf = window.requestAnimationFrame(tick);
    };
    audio.onended = () => {
      clearProgressLoops();
      emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: rEnd });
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

function trimToNaturalLength(clean: string, maxChars = 240): string {
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastEnd = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (lastEnd >= 80) return slice.slice(0, lastEnd + 1).trim();
  const lastSpace = slice.lastIndexOf(" ");
  return (lastSpace >= 80 ? slice.slice(0, lastSpace) : slice).trim();
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = window.atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Plays streamed NDJSON audio chunks progressively via Web Audio API so Genie
 * starts speaking on the very first chunk (~0.7–1.2s TTFB instead of 3–5s!)
 * while syncing the blue L→R text sweep smoothly with the audio playback clock.
 */
async function streamAoedeSpeech(
  clean: string,
  gen: number,
  messageId: string | undefined,
  signal: AbortSignal
): Promise<boolean> {
  try {
    const res = await fetch("/api/voice/speak?stream=1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean, voice: "Aoede" }),
      signal,
    });
    if (!res.ok || !res.body || gen !== queueGeneration) return false;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    let ctx: AudioContext | null = null;
    let nextPlayTime = 0;
    let firstStartTime = 0;
    let started = false;
    let playedAny = false;
    let buffer = "";
    const estTotalSec = Math.max(1.2, (clean.length * 0.056) / GENIE_PLAYBACK_RATE);

    const startTick = () => {
      if (!ctx || !messageId) return;
      const tick = () => {
        if (gen !== queueGeneration || !ctx || ctx.state === "closed") return;
        const elapsed = Math.max(0, ctx.currentTime - firstStartTime);
        const denom = Math.max(estTotalSec, nextPlayTime - firstStartTime);
        const prog = Math.min(0.98, Math.max(0.01, elapsed / denom));
        emitSpeechState({ isSpeaking: true, messageId, progress: prog });
        currentRaf = window.requestAnimationFrame(tick);
      };
      clearProgressLoops();
      currentRaf = window.requestAnimationFrame(tick);
    };

    while (true) {
      if (gen !== queueGeneration || signal.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.trim()) continue;
        let evt: { type?: string; b64?: string; mime?: string };
        try {
          evt = JSON.parse(line) as { type?: string; b64?: string; mime?: string };
        } catch {
          continue;
        }
        if (evt.type === "wav" && evt.b64) {
          // Cached full WAV returned in <15ms -> play straight on unlocked sharedAudioEl!
          const bytes = base64ToUint8(evt.b64);
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const blob = new Blob([copy], { type: "audio/wav" });
          const url = URL.createObjectURL(blob);
          currentBlobUrl = url;
          const ok = await playAudioUrl(url, gen, messageId);
          if (currentBlobUrl === url) {
            URL.revokeObjectURL(url);
            currentBlobUrl = null;
          }
          await reader.cancel().catch(() => {});
          return ok;
        }
        if (evt.type === "pcm" && evt.b64) {
          const bytes = base64ToUint8(evt.b64);
          const sampleCount = Math.floor(bytes.byteLength / 2);
          if (sampleCount <= 0) continue;
          const rateMatch = (evt.mime || "").match(/rate=(\d+)/i);
          const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;

          if (!ctx) {
            ctx = new AudioCtx();
            activeStreamAudioCtx = ctx;
            if (ctx.state === "suspended") void ctx.resume().catch(() => {});
          }
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          const audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
          const ch = audioBuf.getChannelData(0);
          for (let i = 0; i < sampleCount; i++) {
            ch[i] = view.getInt16(i * 2, true) / 32768;
          }
          const src = ctx.createBufferSource();
          src.buffer = audioBuf;
          src.playbackRate.value = GENIE_PLAYBACK_RATE;
          src.connect(ctx.destination);

          if (!started) {
            started = true;
            firstStartTime = ctx.currentTime + 0.03;
            nextPlayTime = firstStartTime;
            startTick();
          }
          const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTime);
          src.start(startAt);
          nextPlayTime = startAt + audioBuf.duration / GENIE_PLAYBACK_RATE;
          playedAny = true;
        }
      }
    }

    if (playedAny && ctx && gen === queueGeneration) {
      const waitMs = Math.max(0, (nextPlayTime - ctx.currentTime) * 1000);
      await new Promise((r) => setTimeout(r, waitMs + 40));
      clearProgressLoops();
      if (activeStreamAudioCtx === ctx) activeStreamAudioCtx = null;
      void ctx.close().catch(() => {});
      emitSpeechState({ isSpeaking: true, messageId: messageId ?? null, progress: 1 });
      return true;
    }

    if (ctx) {
      if (activeStreamAudioCtx === ctx) activeStreamAudioCtx = null;
      void ctx.close().catch(() => {});
    }
    return false;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return false;
    return false;
  }
}

async function runSingleJob(job: SpeechJob, gen: number): Promise<void> {
  if (gen !== queueGeneration) return;
  currentJobMessageId = job.messageId ?? null;

  const clean = cleanSpeechText(job.text);
  const concise = trimToNaturalLength(clean, 240);
  const cloudCooledDown = Date.now() < cloudTtsCooldownUntil;

  // 1. Instant studio Aoede WAVs (only when session isn't already locked to backup voice!)
  if (job.staticUrl && !cloudCooledDown) {
    const src = preloadedStaticAudio.get(job.staticUrl) || job.staticUrl;
    const ok = await playAudioUrl(src, gen, job.messageId);
    if (ok || gen !== queueGeneration) {
      if (ok) {
        setVoiceMode("aoede");
        notifyRevealComplete(job.messageId);
      }
      currentJobMessageId = null;
      return;
    }
  }

  if (!concise) {
    notifyRevealComplete(job.messageId);
    currentJobMessageId = null;
    return;
  }

  // 2. Progressive streaming Aoede TTS (skip instantly while Gemini daily quota is cooled down)
  if (!cloudCooledDown) {
    const ac = new AbortController();
    currentAbort = ac;
    try {
      const streamedOk = await streamAoedeSpeech(concise, gen, job.messageId, ac.signal);
      if (streamedOk) {
        setVoiceMode("aoede");
        notifyRevealComplete(job.messageId);
        return;
      }
      // Remember quota exhaustion for 10 min so the entire session stays on ONE consistent voice
      cloudTtsCooldownUntil = Date.now() + 10 * 60_000;
      setVoiceMode("backup");
    } finally {
      if (currentAbort === ac) currentAbort = null;
    }
  }

  // 3. Consistent locked neural female voice for every chat while Gemini daily TTS quota resets
  try {
    if (gen === queueGeneration) {
      const spokeLocally = await playConsistentBrowserVoice(concise, gen, job.messageId);
      if (spokeLocally) {
        notifyRevealComplete(job.messageId);
        return;
      }
    }

    // Final safety net if browser has no speech engine at all: run blue L→R reading sweep
    if (job.messageId && gen === queueGeneration) {
      startTextSweep(job.messageId, concise);
      await new Promise((r) => setTimeout(r, 120));
    }
  } finally {
    if (currentJobMessageId === (job.messageId ?? null)) currentJobMessageId = null;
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
      if (currentRaf !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(currentRaf);
        currentRaf = null;
      }
      isProcessingQueue = false;
      // Preserve an active visual text sweep if fallback sweep is currently running
      if (sweepRaf === null) {
        emitSpeechState({ isSpeaking: false, messageId: null, progress: 0 });
      } else {
        emitSpeechState({ ...currentSpeechState, isSpeaking: false });
      }
    }
  }
}

/**
 * Adds a spoken reply to Genie's FIFO queue so ongoing welcome or narration
 * ALWAYS finishes cleanly without being interrupted mid-word.
 */
export function enqueueSpeech(
  raw: string,
  opts?: { staticUrl?: string; fallbackStaticUrl?: string; messageId?: string }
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
    fallbackStaticUrl: opts?.fallbackStaticUrl,
    messageId: opts?.messageId,
  });
  void drainQueue();
}

export function speakText(raw: string) {
  enqueueSpeech(raw);
}

// ---------------------------------------------------------------------------
// Minimal Animated Mic Button with Adaptive Soft-Voice DSP + Manual-Only Lock
// ---------------------------------------------------------------------------
const SILENCE_AUTO_STOP_MS = 1600;
const NO_SPEECH_TIMEOUT_MS = 10000;
const CALIBRATION_MS = 300;
const CLIENT_TRANSCRIBE_TIMEOUT_MS = 9500;

function encodePcmToWav(
  chunks: Float32Array[],
  sourceSampleRate: number,
  speechThreshold: number,
  noiseFloor: number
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

  // Downsample to 16 kHz mono + apply gentle 85 Hz high-pass filter to strip fan/AC rumble
  const ratio = sourceSampleRate / targetRate;
  const rawLen = Math.max(1, Math.round(merged.length / ratio));
  const raw16 = new Float32Array(rawLen);
  const hpAlpha = Math.exp((-2 * Math.PI * 85) / targetRate);
  let prevX = 0;
  let prevY = 0;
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
    const x = count > 0 ? sum / count : merged[start] ?? 0;
    const y = hpAlpha * (prevY + x - prevX);
    prevX = x;
    prevY = y;
    raw16[i] = y;
    const abs = Math.abs(y);
    if (abs > peak) peak = abs;
  }

  // Sensitive soft-voice floor: accepts quiet speech (~0.015 peak) while rejecting pure digital silence
  if (peak < 0.015) return { blob: null };

  const frameWin = 320; // 20ms frames at 16kHz
  const trimThresh = Math.max(0.006, Math.min(speechThreshold * 0.55, noiseFloor * 2.1 + 0.004));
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

  const pad = Math.round(targetRate * 0.24);
  const trimStart = Math.max(0, firstActive - pad);
  const trimEnd = Math.min(rawLen, lastActive + pad);
  const finalLen = trimEnd - trimStart;
  if (finalLen < targetRate * 0.25) return { blob: null };

  // Measure SNR strictly on the trimmed active speech segment
  let activeSumSq = 0;
  let activePeak = 0;
  for (let i = trimStart; i < trimEnd; i++) {
    const s = raw16[i];
    const abs = Math.abs(s);
    if (abs > activePeak) activePeak = abs;
    activeSumSq += s * s;
  }
  const activeRms = Math.sqrt(activeSumSq / Math.max(1, finalLen));
  const minRequiredRms = Math.max(0.0038, noiseFloor * 1.9);
  if (activeRms < minRequiredRms || activePeak < 0.015) return { blob: null };

  // Software speech normalization: boost soft/low voices up to crisp studio level (~0.72 peak, max 12x gain)
  const targetPeak = 0.72;
  const gain = Math.min(12, Math.max(1, targetPeak / activePeak));

  const downsampled = new Int16Array(finalLen);
  for (let i = 0; i < finalLen; i++) {
    // Gentle soft-clip limiter so loud shouts never distort into harsh clipping
    const boosted = raw16[trimStart + i] * gain;
    const clamped = Math.tanh(boosted * 1.05);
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
  const noiseFloorRef = useRef(0.002);
  const speechThresholdRef = useRef(0.011);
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
    const heardSpeech = speechDetectedRef.current && activeFramesRef.current >= 2;
    const thresh = speechThresholdRef.current;
    const floor = noiseFloorRef.current;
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

    const encoded = encodePcmToWav(captured, rate, thresh, floor);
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
    noiseFloorRef.current = 0.002;
    speechThresholdRef.current = 0.011;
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
        // Scale visual green waveform relative to the adaptive threshold so soft voices animate vividly
        const visualGain = Math.min(28, 0.7 / Math.max(0.01, speechThresholdRef.current));
        setLevel(Math.max(0.18, Math.min(1, rms * visualGain)));

        const now = Date.now();
        const elapsedMs = now - startedAtRef.current;

        if (elapsedMs < CALIBRATION_MS) {
          noiseSamplesRef.current.push(rms);
          return;
        }
        if (noiseSamplesRef.current.length > 0) {
          const sorted = [...noiseSamplesRef.current].sort((a, b) => a - b);
          const median = sorted[Math.floor(sorted.length / 2)] ?? 0.002;
          const floor = Math.max(0.001, Math.min(0.03, median));
          noiseFloorRef.current = floor;
          // Adaptive SNR gate: catches quiet voices in quiet rooms while ignoring steady fan hum
          speechThresholdRef.current = Math.max(0.010, floor * 2.5);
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
  const [voiceMode, setLocalVoiceMode] = useState<"aoede" | "backup">(currentVoiceMode);

  useEffect(() => {
    const unsubMode = (m: "aoede" | "backup") => setLocalVoiceMode(m);
    voiceModeListeners.add(unsubMode);
    const unsubscribe = subscribeSpeechProgress((state) => {
      setSpeaking(state.isSpeaking);
    });
    // Pre-fetch studio Aoede WAVs & warm browser voices list so fallback voice locks consistently
    preloadStaticAudio();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      pickConsistentFemaleVoice();
      const onVoices = () => {
        pickConsistentFemaleVoice();
      };
      window.speechSynthesis.addEventListener?.("voiceschanged", onVoices);
      return () => {
        voiceModeListeners.delete(unsubMode);
        unsubscribe();
        window.speechSynthesis.removeEventListener?.("voiceschanged", onVoices);
      };
    }
    return () => {
      voiceModeListeners.delete(unsubMode);
      unsubscribe();
    };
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
          ? voiceMode === "backup"
            ? "Mute Genie voice (using consistent backup voice while Gemini daily TTS quota resets)"
            : "Mute Genie voice (Aoede)"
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
