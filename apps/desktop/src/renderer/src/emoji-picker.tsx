import type { ReactNode } from "react";
import type { CommunityColor } from "@malo/core";
import { NavArrowDown } from "iconoir-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { COMMUNITY_ICONS, CommunityIcon, communityIcon } from "./icons";

export function IconMenu({
  value,
  color,
  onChange,
  className,
  children,
}: {
  value: string;
  color?: CommunityColor;
  onChange: (emoji: string) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Choose icon"
          className={cn(
            "rounded-2xl outline-none hover:bg-neutral-200 focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=open]:bg-neutral-200",
            className,
          )}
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
  const selected = communityIcon(value);
  return (
    <Field>
      <FieldLabel>Icon</FieldLabel>
      <IconMenu
        value={value}
        color={color}
        onChange={onChange}
        className="flex h-8 w-full items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-sm hover:bg-transparent focus-visible:border-ring data-[state=open]:border-ring data-[state=open]:bg-transparent data-[state=open]:ring-3 data-[state=open]:ring-ring/50"
      >
        <CommunityIcon emoji={value} color={color} className="size-4" />
        <span className="min-w-0 flex-1 truncate">{selected.label}</span>
        <NavArrowDown className="size-4 text-muted-foreground" />
      </IconMenu>
    </Field>
  );
}
