"use client";

import React from "react";
import { ShieldAlert } from "lucide-react";

interface RevealCursor {
  index: number;
  total: number;
  progress: number;
}

function wrapWords(text: string, cursor: RevealCursor | null): React.ReactNode {
  if (!cursor || cursor.total <= 0) return text;
  const parts = text.split(/(\s+)/);
  return parts.map((chunk, i) => {
    if (!chunk) return null;
    if (/^\s+$/.test(chunk)) return chunk;
    const wordPos = cursor.index / cursor.total;
    const activeWindow = Math.max(0.06, 2.2 / cursor.total);
    cursor.index += 1;
    const isActive =
      cursor.progress > 0 &&
      wordPos <= cursor.progress + 0.01 &&
      wordPos >= cursor.progress - activeWindow;
    const isSpoken = wordPos <= cursor.progress + 0.01;
    return (
      <span
        key={i}
        className={
          isActive
            ? "speech-word speech-word-active"
            : isSpoken
              ? "speech-word speech-word-spoken"
              : "speech-word speech-word-upcoming"
        }
      >
        {chunk}
      </span>
    );
  });
}

function countWords(raw: string): number {
  const cleaned = raw.replace(/[*_`>#]/g, " ");
  const tokens = cleaned.trim().split(/\s+/).filter(Boolean);
  return tokens.length;
}

/**
 * Lightweight, XSS-safe markdown renderer for Genie chat replies.
 * Handles bold, italic, inline code, bullet lists, safety callout blockquotes,
 * and optional synchronized left-to-right reveal during Genie voice playback.
 */
function renderInline(
  text: string,
  cursor: RevealCursor | null
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <React.Fragment key={`t-${key++}`}>
          {wrapWords(text.slice(lastIndex, match.index), cursor)}
        </React.Fragment>
      );
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-ink">
          {wrapWords(token.slice(2, -2), cursor)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[12px] text-ink"
        >
          {wrapWords(token.slice(1, -1), cursor)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={key++} className="italic text-ink-muted">
          {wrapWords(token.slice(1, -1), cursor)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(
      <React.Fragment key={`tail-${key++}`}>
        {wrapWords(text.slice(lastIndex), cursor)}
      </React.Fragment>
    );
  }
  return parts;
}

export function MarkdownText({
  content,
  speakingProgress,
}: {
  content: string;
  speakingProgress?: number | null;
}) {
  // Run left-to-right reveal at 2x speed so text reads briskly ahead of Genie's voice
  const acceleratedProgress =
    typeof speakingProgress === "number" && speakingProgress >= 0
      ? Math.min(1, speakingProgress * 2)
      : null;

  const animating =
    acceleratedProgress !== null && acceleratedProgress < 0.99;

  const cursor: RevealCursor | null = animating
    ? {
        index: 0,
        total: Math.max(1, countWords(content)),
        progress: acceleratedProgress,
      }
    : null;

  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let bullets: string[] = [];

  const flushBullets = (idx: number) => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={`ul-${idx}`} className="my-2 space-y-1.5 pl-1">
        {bullets.map((item, i) => (
          <li key={i} className="flex items-start gap-2 text-[14.5px] leading-relaxed">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-spice" />
            <span>{renderInline(item, cursor)}</span>
          </li>
        ))}
      </ul>
    );
    bullets = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushBullets(idx);
      return;
    }
    if (line.startsWith("• ") || line.startsWith("- ") || line.startsWith("* ")) {
      bullets.push(line.slice(2));
      return;
    }
    flushBullets(idx);
    if (line.startsWith("> ")) {
      const inner = line.slice(2);
      blocks.push(
        <div
          key={`bq-${idx}`}
          className="my-2.5 flex items-start gap-2 rounded-xl border border-saffron/30 bg-saffron-soft px-3 py-2 text-[13px] leading-relaxed text-ink"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-saffron" aria-hidden="true" />
          <div>{renderInline(inner, cursor)}</div>
        </div>
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="text-[14.5px] leading-relaxed text-ink">
        {renderInline(line, cursor)}
      </p>
    );
  });

  flushBullets(lines.length);
  return <div className="space-y-2">{blocks}</div>;
}
