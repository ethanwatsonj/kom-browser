import { useId, type ComponentType, SVGProps } from "react";
import { communityShade, type CommunityColor } from "@kom/core";
import {
  Archery,
  Book,
  FireFlame,
  Flask,
  HalfMoon,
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

/** Compact six-point capture mark. Shorter arms and a heavier stroke than Iconoir's Asterisk. */
export function CaptureIcon({ strokeWidth = 2.5, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1.5em"
      height="1.5em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M12 4v16" />
      <path d="M5.07 8 18.93 16" />
      <path d="M18.93 8 5.07 16" />
    </svg>
  );
}

/** Surviving Mars dome: hemisphere on a foundation line, stroked like the Iconoir set. */
function Dome({ strokeWidth = 1.5, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1.5em"
      height="1.5em"
      viewBox="0 0 24 24"
      fill="none"
      color="currentColor"
      strokeWidth={strokeWidth}
      {...props}
    >
      <path
        d="M4.25 14.6a7.75 8.5 0 0 1 15.5 0"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.75 17.15h18.5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Triangulated browser dome used for My Communities. No foundation line.
 *  Scaled to the 20-unit icon grid and stroked at the community weight (1.75). */
export function CommunitiesIcon({ strokeWidth = 1.75, ...props }: SVGProps<SVGSVGElement>) {
  const clipId = useId().replace(/:/g, "");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1.5em"
      height="1.5em"
      viewBox="0 0 24 24"
      fill="none"
      color="currentColor"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M2 17.484a10 10.968 0 0 1 20 0Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <path d="M12 3.806 7.533 12.555" />
        <path d="M12 3.806v15.484" />
        <path d="M12 3.806 16.467 12.555" />
        <path d="M-.903 12.555h25.806" />
        <path d="M7.533 12.555a5 10.968 0 0 1-.533 4.929" />
        <path d="M16.467 12.555a5 10.968 0 0 1 .533 4.929" />
      </g>
      <path d="M2 17.484a10 10.968 0 0 1 20 0" />
      <path d="M2 17.484h20" />
    </svg>
  );
}

/**
 * The communities dome used as a search loader.
 * The shell and latitude stay put. Meridians stay pinned to the axis and widen and narrow,
 * so their sides travel horizontally the way a wireframe globe turns.
 */
export function GlobeSpin({ strokeWidth = 1.75, className, ...props }: SVGProps<SVGSVGElement>) {
  const clipId = useId().replace(/:/g, "");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="1.5em"
      height="1.5em"
      viewBox="0 0 24 24"
      fill="none"
      color="currentColor"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("globe-spin", className)}
      aria-hidden
      {...props}
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M2 17.484a10 10.968 0 0 1 20 0Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <path d="M-.903 12.555h25.806" />
        {[0, 1, 2].map((index) => (
          <ellipse
            key={index}
            className="globe-spin-line"
            style={{ animationDelay: `${index * -3}s` }}
            cx="12"
            cy="17.484"
            rx="10"
            ry="10.968"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
      <path d="M2 17.484a10 10.968 0 0 1 20 0" />
      <path d="M2 17.484h20" />
    </svg>
  );
}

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
  { emoji: "🏠", label: "Home", icon: Dome },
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

export function CommunitiesMark({
  className,
  iconClassName,
}: {
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl", className)}>
      <CommunitiesIcon className={cn("size-7", iconClassName)} />
    </span>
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
