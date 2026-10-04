import type { CommunityColor } from "@malo/core";
import { Field, FieldLabel } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { COMMUNITY_ICONS, CommunityIcon } from "./icons";

export function EmojiPicker({
  value,
  color,
  onChange,
}: {
  value: string;
  color?: CommunityColor;
  onChange: (emoji: string) => void;
}) {
  return (
    <Field>
      <FieldLabel>Icon</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        {COMMUNITY_ICONS.map((choice) => (
          <button
            key={choice.emoji}
            type="button"
            aria-label={choice.label}
            aria-pressed={value === choice.emoji}
            className={cn(
              "flex size-10 items-center justify-center rounded-xl",
              value === choice.emoji && "bg-neutral-300 ring-2 ring-ring",
            )}
            onClick={() => onChange(choice.emoji)}
          >
            <CommunityIcon emoji={choice.emoji} color={color} className="size-6" />
          </button>
        ))}
      </div>
    </Field>
  );
}
