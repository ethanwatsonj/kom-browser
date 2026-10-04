import { useEffect, useRef, useState } from "react";
import { Search } from "iconoir-react";

export function NewTabPrompt({
  tabKey,
  isPrivate,
  onSubmit,
  onDismiss,
}: {
  tabKey: string;
  isPrivate: boolean;
  onSubmit: (address: string) => void;
  onDismiss: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");

  useEffect(() => {
    setValue("");
    inputRef.current?.focus();
  }, [tabKey]);

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <form
        className="absolute top-[22%] left-1/2 w-full max-w-xl -translate-x-1/2 px-6 animate-in fade-in zoom-in-95 duration-150"
        onSubmit={(event) => {
          event.preventDefault();
          const address = value.trim();
          if (address) onSubmit(address);
        }}
      >
        <div className="flex items-center gap-3 rounded-2xl bg-popover px-4 shadow-lg ring-1 ring-foreground/10">
          <Search className="size-5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onDismiss();
            }}
            aria-label="Search or enter address"
            placeholder="Search or enter address"
            spellCheck={false}
            className="h-14 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
        </div>
        {isPrivate ? <p className="mt-3 text-center text-sm text-muted-foreground">Private tab</p> : null}
      </form>
    </div>
  );
}
