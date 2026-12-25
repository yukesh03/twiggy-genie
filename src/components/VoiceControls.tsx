"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

const VOICE_LANGS = [
  { code: "en-IN", label: "EN-IN" },
  { code: "hi-IN", label: "Hinglish" },
  { code: "en-US", label: "EN-US" },
] as const;

/**
 * Cleans up common speech-to-text artifacts for food orders so commands
 * like "spicy under rupees 300 in 30 minutes" parse cleanly.
 */
function normalizeSpokenOrder(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/\brupees?\s+(\d+)/gi, "₹$1")
    .replace(/(\d+)\s+rupees?\b/gi, "₹$1")
    .replace(/\brs\.?\s*(\d+)/gi, "₹$1")
    .replace(/\btwiggy\s+genie\b/gi, "")
    .replace(/\bhey\s+genie\b/gi, "")
    .replace(/\s+([,?.!])/g, "$1")
    .trim();
}

function errorMessageForSpeech(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission blocked. Allow mic access in your browser address bar.";
    case "no-speech":
      return "No speech detected. Speak clearly close to your microphone and try again.";
    case "audio-capture":
      return "No microphone found. Check your audio input device.";
    case "network":
      return "Speech recognition network error. Check your internet connection.";
    default:
      return "Voice input stopped unexpectedly. Please try again.";
  }
}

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
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState<(typeof VOICE_LANGS)[number]["code"]>("en-IN");
  const [liveText, setLiveText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalBufferRef = useRef("");
  const latestCombinedRef = useRef("");
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSilenceTimer = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  };

  useEffect(() => {
    const w = window as SpeechWindow;
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => {
      clearSilenceTimer();
      recognitionRef.current?.abort();
    };
  }, []);

  if (!supported) {
    return null;
  }

  const stopListening = (sendAfter = false) => {
    clearSilenceTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // already stopped
      }
    }
    setListening(false);
    const finalOut = normalizeSpokenOrder(
      latestCombinedRef.current || finalBufferRef.current
    );
    if (sendAfter && finalOut && onSubmitVoice) {
      onSubmitVoice(finalOut);
      setLiveText("");
      finalBufferRef.current = "";
      latestCombinedRef.current = "";
    }
  };

  const startListening = (overrideLang?: (typeof VOICE_LANGS)[number]["code"]) => {
    setErrorMsg(null);
    finalBufferRef.current = "";
    latestCombinedRef.current = "";
    setLiveText("");

    const w = window as SpeechWindow;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.lang = overrideLang ?? lang;

    rec.onresult = (event) => {
      clearSilenceTimer();
      let finalChunk = "";
      let interimChunk = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res[0]?.transcript ?? "";
        if (res.isFinal) {
          finalChunk += `${transcript} `;
        } else {
          interimChunk += transcript;
        }
      }
      finalBufferRef.current = finalChunk.trim();
      const combined = normalizeSpokenOrder(`${finalChunk} ${interimChunk}`);
      latestCombinedRef.current = combined;
      setLiveText(combined);
      onTranscript(combined, !interimChunk && Boolean(finalChunk));

      // Pause cleanly after 2.4s of silence once the user finishes a phrase
      if (finalChunk.trim() && !interimChunk.trim()) {
        silenceTimerRef.current = setTimeout(() => {
          stopListening(false);
        }, 2400);
      }
    };

    rec.onerror = (event) => {
      if (event.error !== "aborted") {
        setErrorMsg(errorMessageForSpeech(event.error));
      }
      clearSilenceTimer();
      setListening(false);
    };

    rec.onend = () => {
      clearSilenceTimer();
      setListening(false);
    };

    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
      setErrorMsg("Could not start microphone. Please click again.");
    }
  };

  const toggle = () => {
    if (listening) stopListening(false);
    else startListening();
  };

  return (
    <div className="relative flex items-center">
      {(listening || errorMsg) && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 z-40 w-[min(92vw,460px)] -translate-x-1/2 rounded-2xl border border-border bg-white px-4 py-3 shadow-xl space-y-2"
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
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-spice">
                  <span className="flex items-center gap-0.5" aria-hidden="true">
                    <span className="h-2 w-1 rounded-full bg-spice animate-pulse" />
                    <span className="h-3.5 w-1 rounded-full bg-spice animate-pulse [animation-delay:120ms]" />
                    <span className="h-2.5 w-1 rounded-full bg-spice animate-pulse [animation-delay:240ms]" />
                  </span>
                  Listening… speak your order
                </div>
                <div className="flex items-center gap-1">
                  {VOICE_LANGS.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => {
                        setLang(l.code);
                        stopListening(false);
                        setTimeout(() => startListening(l.code), 80);
                      }}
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
              <p className="min-h-[1.25rem] text-sm text-ink">
                {liveText || (
                  <span className="text-ink-muted">
                    Try: &ldquo;Order something spicy under 300 rupees&rdquo;
                  </span>
                )}
              </p>
              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    latestCombinedRef.current = "";
                    finalBufferRef.current = "";
                    setLiveText("");
                    stopListening(false);
                  }}
                  className="rounded-full border border-border px-3 py-1 text-[11px] font-semibold text-ink-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => stopListening(Boolean(onSubmitVoice))}
                  disabled={!liveText.trim()}
                  className="inline-flex items-center gap-1 rounded-full bg-spice px-3 py-1 text-[11px] font-semibold text-white hover:bg-spice-dark disabled:opacity-40"
                >
                  <Send className="h-3 w-3" />
                  Use &amp; Send
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={toggle}
        disabled={disabled}
        title={
          listening
            ? "Stop voice dictation"
            : `Voice order (${lang}) — click & speak`
        }
        aria-label={listening ? "Stop listening" : "Start voice input"}
        className={cn(
          "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors",
          listening
            ? "border-spice bg-spice text-white"
            : "border-border bg-white text-ink-muted hover:border-border-strong hover:text-ink",
          disabled && "opacity-50"
        )}
      >
        {listening && (
          <span
            className="absolute inset-0 animate-ping rounded-full bg-spice/35"
            aria-hidden="true"
          />
        )}
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>
    </div>
  );
}

// Ranked warm, crystal-clear female neural voices closest to Amazon Alexa's calm tone.
const PREFERRED_FEMALE_PATTERNS: RegExp[] = [
  /microsoft\s+aria\s+online.*natural/i,
  /microsoft\s+ava\s+online.*natural/i,
  /microsoft\s+jenny\s+online.*natural/i,
  /microsoft\s+sonia\s+online.*natural/i,
  /microsoft\s+neerja\s+online.*natural/i,
  /microsoft\s+emma\s+online.*natural/i,
  /microsoft\s+libby\s+online.*natural/i,
  /google\s+uk\s+english\s+female/i,
  /\bsamantha\b/i,
  /\bava\b/i,
  /\ballison\b/i,
  /\bkaren\b/i,
  /\bmoira\b/i,
  /\bserena\b/i,
  /\btessa\b/i,
  /\bveena\b/i,
  /microsoft\s+neerja/i,
  /microsoft\s+heera/i,
  /microsoft\s+zira/i,
  /microsoft\s+hazel/i,
  /microsoft\s+susan/i,
  /google\s+us\s+english/i,
  /\b(female|woman|aria|jenny|sonia|neerja|emma|hazel|libby|zira|samantha|heera)\b/i,
];

const MALE_VOICE_RE =
  /\b(male|david|mark|george|ravi|prabhat|rishi|daniel|alex|guy|ryan|andrew|brian|christopher|eric|roger|steffan|fred|thomas|oliver|aaron|nathan)\b/i;

function pickAlexaStyleFemaleVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const englishVoices = voices.filter((v) =>
    v.lang.toLowerCase().startsWith("en")
  );
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  for (const pat of PREFERRED_FEMALE_PATTERNS) {
    const match = pool.find((v) => pat.test(v.name) && !MALE_VOICE_RE.test(v.name));
    if (match) return match;
  }

  return (
    pool.find((v) => !MALE_VOICE_RE.test(v.name)) ??
    englishVoices[0] ??
    voices[0]
  );
}

function formatForNaturalSpeech(raw: string): string {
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
    .trim();
}

export function VoiceOutputToggle({
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: () => void;
}) {
  const [supported, setSupported] = useState(false);
  const [voiceName, setVoiceName] = useState<string>("");

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    setSupported(true);

    const refreshVoice = () => {
      const picked = pickAlexaStyleFemaleVoice();
      if (picked) {
        setVoiceName(
          picked.name
            .replace(/Microsoft\s+/i, "")
            .replace(/\s+Online\s+\(Natural\).*/i, " Neural")
            .replace(/\s+-\s+.*/, "")
        );
      }
    };
    refreshVoice();
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoice);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", refreshVoice);
    };
  }, []);

  if (!supported) return null;

  const handleClick = () => {
    const next = !enabled;
    onToggle();
    if (next) {
      speakText("Voice replies are on. I'm ready to help with your order.");
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title={
        enabled
          ? `Mute spoken replies (${voiceName || "Female neural voice"})`
          : `Read Genie replies aloud (${voiceName || "Alexa-style female voice"})`
      }
      aria-label={enabled ? "Mute spoken replies" : "Read Genie replies aloud"}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
        enabled
          ? "border-cardamom/30 bg-cardamom-soft text-cardamom"
          : "border-border bg-white text-ink-muted hover:text-ink"
      )}
    >
      {enabled ? (
        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">
        {enabled ? voiceName || "Voice on" : "Voice off"}
      </span>
    </button>
  );
}

export function speakText(raw: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  synth.cancel();

  const clean = formatForNaturalSpeech(raw).slice(0, 680);
  if (!clean) return;

  const voice = pickAlexaStyleFemaleVoice();
  const chunks = clean.match(/[^.!?]+[.!?]*/g) ?? [clean];

  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const utter = new SpeechSynthesisUtterance(trimmed);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = "en-IN";
    }
    // Warm, calm, clear Alexa-style cadence
    utter.rate = 0.96;
    utter.pitch = 1.05;
    utter.volume = 1.0;
    synth.speak(utter);
  }
}
