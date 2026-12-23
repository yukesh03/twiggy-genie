"use client";

import React from "react";
import { ShieldAlert } from "lucide-react";

/**
 * Lightweight, XSS-safe markdown renderer for Genie chat replies.
 * Handles bold, italic, inline code, bullet lists, and safety callout blockquotes.
 */
function renderInline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[12px] text-ink"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={key++} className="italic text-ink-muted">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function MarkdownText({ content }: { content: string }) {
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
            <span>{renderInline(item)}</span>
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
          <div>{renderInline(inner)}</div>
        </div>
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="text-[14.5px] leading-relaxed text-ink">
        {renderInline(line)}
      </p>
    );
  });

  flushBullets(lines.length);
  return <div className="space-y-2">{blocks}</div>;
}
