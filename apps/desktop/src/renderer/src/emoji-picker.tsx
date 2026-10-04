import type { ReactNode } from "react";
import type { CommunityColor } from "@malo/core";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { COMMUNITY_ICONS, CommunityIcon } from "./icons";

export function IconMenu({
  value,
  color,
  onChange,
  children,
}: {
  value: string;
  color?: CommunityColor;
  onChange: (emoji: string) => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Choose icon"
          className="rounded-2xl outline-none hover:bg-neutral-200 focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=open]:bg-neutral-200"
        >
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52 p-2">
        <DropdownMenuGroup className="grid grid-cols-4 gap-1">
          {COMMUNITY_ICONS.map((choice) => (
            <DropdownMenuItem
              key={choice.emoji}
              aria-label={choice.label}
              className={cn("size-10 justify-center p-0", value === choice.emoji && "bg-neutral-300 focus:bg-neutral-300")}
              onSelect={() => onChange(choice.emoji)}
            >
              <CommunityIcon emoji={choice.emoji} color={color} className="size-6" />
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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
