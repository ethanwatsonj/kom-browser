import { firstGrapheme } from "@malo/core";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EMOJI_CHOICES, Twemoji } from "./twemoji";

export function EmojiPicker({ value, onChange }: { value: string; onChange: (emoji: string) => void }) {
  const choices = EMOJI_CHOICES.includes(value) ? EMOJI_CHOICES : [value, ...EMOJI_CHOICES];
  return (
    <Field>
      <FieldLabel>Icon</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        {choices.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={emoji}
            aria-pressed={value === emoji}
            className={cn(
              "flex size-10 items-center justify-center rounded-xl bg-muted",
              value === emoji && "ring-2 ring-ring",
            )}
            onClick={() => onChange(emoji)}
          >
            <Twemoji emoji={emoji} className="size-6" />
          </button>
        ))}
        <Input
          aria-label="Paste an emoji"
          placeholder="+"
          className="size-10 px-0 text-center"
          onChange={(event) => {
            const next = firstGrapheme(event.target.value);
            event.target.value = "";
            if (next) onChange(next);
          }}
        />
      </div>
    </Field>
  );
}
