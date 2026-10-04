import { useEffect, useState, type RefObject } from "react";
import { NavArrowLeft, NavArrowRight, Refresh, Search } from "iconoir-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import type { TabState } from "./types";

const noDrag = "[-webkit-app-region:no-drag]";

export function BrowserBar({
  tab,
  addressRef,
  findOpen,
  matches,
  onFindOpen,
  onNavigate,
  onShowPage,
}: {
  tab: TabState | null;
  addressRef: RefObject<HTMLInputElement | null>;
  findOpen: boolean;
  matches: number;
  onFindOpen: (open: boolean) => void;
  onNavigate: (address: string) => void;
  onShowPage: () => void;
}) {
  const url = tab?.url ?? "";
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(url);
  const title = tab && tab.title && tab.title !== "New tab" ? tab.title : "";
  const shown = focused ? draft : siteLabel(url);
  const widthSource = shown || "Search or enter address";

  useEffect(() => {
    if (!focused) setDraft(url);
  }, [url, tab?.id, focused]);

  useEffect(() => {
    if (focused) addressRef.current?.select();
  }, [focused, addressRef]);

  return (
    <div className="flex shrink-0 flex-col [-webkit-app-region:drag]">
      <div className="flex h-12 items-center gap-1.5 px-3">
        <Button
          variant="ghost"
          size="icon-sm"
          className={noDrag}
          aria-label="Back"
          disabled={!tab?.canGoBack}
          onClick={() => {
            if (!tab) return;
            void malo().back(tab.id);
            if (tab.url) onShowPage();
          }}
        >
          <NavArrowLeft />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className={noDrag}
          aria-label="Forward"
          disabled={!tab?.canGoForward}
          onClick={() => {
            if (!tab) return;
            void malo().forward(tab.id);
            if (tab.url) onShowPage();
          }}
        >
          <NavArrowRight />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className={noDrag}
          aria-label="Reload"
          disabled={!tab?.url}
          onClick={() => {
            if (!tab) return;
            void malo().reload(tab.id);
            onShowPage();
          }}
        >
          <Refresh />
        </Button>
        <form
          className={cn(focused ? "min-w-0 flex-1" : "max-w-sm shrink-0", noDrag)}
          style={focused ? undefined : { width: `${Math.min(42, Math.max(18, widthSource.length + 3))}ch` }}
          onSubmit={(event) => {
            event.preventDefault();
            const address = draft.trim();
            if (address) onNavigate(address);
            addressRef.current?.blur();
          }}
        >
          <Input
            ref={addressRef}
            name="address"
            value={shown}
            aria-label="Address"
            placeholder="Search or enter address"
            spellCheck={false}
            className={cn("h-7 rounded-full border-transparent bg-muted px-3 text-sm shadow-none focus-visible:border-ring", noDrag)}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              setDraft(url);
            }}
            onChange={(event) => setDraft(event.target.value)}
          />
        </form>
        {title && !focused ? <p className="min-w-0 shrink truncate text-sm">{title}</p> : null}
        {focused ? null : <div className="min-w-2 flex-1" />}
        <Button
          variant="ghost"
          size="icon-sm"
          className={noDrag}
          aria-label="Find in page"
          disabled={!tab?.url}
          onClick={() => {
            const next = !findOpen;
            onFindOpen(next);
            if (next && tab?.url) onShowPage();
          }}
        >
          <Search />
        </Button>
      </div>
      {findOpen && tab ? (
        <form
          className={cn("flex items-center gap-2 px-3 pb-2", noDrag)}
          onSubmit={(event) => {
            event.preventDefault();
            const text = new FormData(event.currentTarget).get("find");
            if (typeof text === "string") void malo().find(tab.id, text);
          }}
        >
          <Input name="find" aria-label="Find" placeholder="Find in page" autoFocus className="h-7 max-w-sm" />
          <p className="text-xs text-muted-foreground">{matches} matches</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              void malo().stopFind(tab.id);
              onFindOpen(false);
            }}
          >
            Done
          </Button>
        </form>
      ) : null}
    </div>
  );
}

function siteLabel(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
