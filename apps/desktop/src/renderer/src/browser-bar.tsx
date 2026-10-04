import { useEffect, useState, type RefObject } from "react";
import { Asterisk, List, NavArrowLeft, NavArrowRight, Refresh, ViewGrid } from "iconoir-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import type { CommunityView, TabState } from "./types";

const noDrag = "[-webkit-app-region:no-drag]";

export function BrowserBar({
  tab,
  addressRef,
  findOpen,
  matches,
  onFindOpen,
  onNavigate,
  onShowPage,
  onAddBlock,
  view,
  showView,
  onView,
}: {
  tab: TabState | null;
  addressRef: RefObject<HTMLInputElement | null>;
  findOpen: boolean;
  matches: number;
  onFindOpen: (open: boolean) => void;
  onNavigate: (address: string) => void;
  onShowPage: () => void;
  onAddBlock: () => void;
  view: CommunityView;
  showView: boolean;
  onView: (view: CommunityView) => void;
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
            className={cn("h-7 rounded-full border-foreground/10 bg-muted px-3 text-sm shadow-none focus-visible:border-ring", noDrag)}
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
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={noDrag}
              aria-label="Add as block"
              disabled={!tab?.url || tab.private || !tab.communityId}
              onClick={onAddBlock}
            >
              <Asterisk />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left" sideOffset={6}>
            Add as block
          </TooltipContent>
        </Tooltip>
        {showView ? <ViewSwitch view={view} onView={onView} /> : null}
        <span
          aria-hidden
          className={cn(
            "flex size-7 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-foreground",
            noDrag,
          )}
        >
          EW
        </span>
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

function ViewSwitch({ view, onView }: { view: CommunityView; onView: (view: CommunityView) => void }) {
  const options = [
    { value: "gallery" as const, label: "Gallery", icon: ViewGrid },
    { value: "page" as const, label: "List", icon: List },
  ];
  return (
    <div role="group" aria-label="Community view" className={cn("flex h-7 shrink-0 items-center rounded-[4px] bg-neutral-400 p-0.5", noDrag)}>
      {options.map((option) => {
        const selected = view === option.value;
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={option.label}
                aria-pressed={selected}
                className={cn(
                  "flex size-6 items-center justify-center rounded-[2px] text-muted-foreground",
                  noDrag,
                  selected ? "bg-card text-foreground shadow-sm" : "hover:text-foreground",
                )}
                onClick={() => onView(option.value)}
              >
                <option.icon className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left" sideOffset={6}>
              {option.label}
            </TooltipContent>
          </Tooltip>
        );
      })}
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
