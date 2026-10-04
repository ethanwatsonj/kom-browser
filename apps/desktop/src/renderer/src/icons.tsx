import type { ComponentType, SVGProps } from "react";
import { communityShade, type CommunityColor } from "@malo/core";
import {
  Archery,
  Book,
  FireFlame,
  Flask,
  HalfMoon,
  Home,
  JournalPage,
  Leaf,
  LightBulb,
  MusicNote,
  Palette,
  Pin,
  Sparks,
  Suitcase,
  User,
  Wrench,
} from "iconoir-react";
import { cn } from "@/lib/utils";

type IconoirIcon = ComponentType<SVGProps<SVGSVGElement>>;

type CommunityIconChoice = {
  emoji: string;
  label: string;
  icon: IconoirIcon;
};

export const COMMUNITY_ICONS: CommunityIconChoice[] = [
  { emoji: "🧑", label: "Person", icon: User },
  { emoji: "✨", label: "Spark", icon: Sparks },
  { emoji: "💼", label: "Work", icon: Suitcase },
  { emoji: "📍", label: "Place", icon: Pin },
  { emoji: "🎨", label: "Design", icon: Palette },
  { emoji: "📰", label: "News", icon: JournalPage },
  { emoji: "🔥", label: "Heat", icon: FireFlame },
  { emoji: "🌱", label: "Growth", icon: Leaf },
  { emoji: "🎵", label: "Music", icon: MusicNote },
  { emoji: "📚", label: "Reading", icon: Book },
  { emoji: "🔧", label: "Tools", icon: Wrench },
  { emoji: "💡", label: "Idea", icon: LightBulb },
  { emoji: "🎯", label: "Focus", icon: Archery },
  { emoji: "🧪", label: "Lab", icon: Flask },
  { emoji: "🌙", label: "Night", icon: HalfMoon },
  { emoji: "🏠", label: "Home", icon: Home },
];

const byEmoji = new Map(COMMUNITY_ICONS.map((choice) => [choice.emoji, choice]));
const fallback = COMMUNITY_ICONS[1]!;

export function communityIcon(emoji: string): CommunityIconChoice {
  return byEmoji.get(emoji) ?? fallback;
}

export function CommunityIcon({
  emoji,
  color,
  className,
}: {
  emoji: string;
  color?: CommunityColor;
  className?: string;
}) {
  const choice = communityIcon(emoji);
  const Icon = choice.icon;
  const ink = color ? communityShade(color, 700) : undefined;
  return (
    <Icon
      aria-hidden
      color={ink ?? "currentColor"}
      className={cn("shrink-0", !ink && "text-foreground", className)}
      strokeWidth={1.75}
      style={ink ? { color: ink } : undefined}
    />
  );
}

export function CommunityMark({
  emoji,
  color,
  className,
  emojiClassName,
}: {
  emoji: string;
  color?: CommunityColor;
  className?: string;
  emojiClassName?: string;
}) {
  return (
    <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl", className)}>
      <CommunityIcon emoji={emoji} color={color} className={cn("size-7", emojiClassName)} />
    </span>
  );
}
