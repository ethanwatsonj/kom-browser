import { useState } from "react";
import { cn } from "@/lib/utils";

const TWEMOJI_SVG = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.2/assets/svg";

export const EMOJI_CHOICES = ["🧑", "✨", "💼", "📍", "🎨", "📰", "🔥", "🌱", "🎵", "📚", "🔧", "💡", "🎯", "🧪", "🌙", "🏠"];

export function toTwemojiCode(emoji: string): string {
  const chars = Array.from(emoji);
  const hasZwj = chars.some((char) => char === "\u200d");
  return chars
    .filter((char) => hasZwj || char !== "\ufe0f")
    .map((char) => char.codePointAt(0)!.toString(16))
    .join("-");
}

export function Twemoji({ emoji, className }: { emoji: string; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const code = toTwemojiCode(emoji);
  if (!code || broken === emoji) {
    return <span className={cn("leading-none", className)}>{emoji}</span>;
  }
  return (
    <img
      src={`${TWEMOJI_SVG}/${code}.svg`}
      alt=""
      draggable={false}
      className={cn("pointer-events-none select-none object-contain", className)}
      onError={() => setBroken(emoji)}
    />
  );
}

export function CommunityMark({ emoji, className, emojiClassName }: { emoji: string; className?: string; emojiClassName?: string }) {
  return (
    <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl bg-muted", className)}>
      <Twemoji emoji={emoji} className={cn("size-7", emojiClassName)} />
    </span>
  );
}
