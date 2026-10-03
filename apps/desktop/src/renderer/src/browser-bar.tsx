import type { RefObject } from "react";
import { ArrowLeftIcon, ArrowRightIcon, RotateCwIcon, SearchIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { malo } from "./api";
import type { TabState } from "./types";

export function BrowserBar({
  tab,
  addressRef,
  findOpen,
  matches,
  onFindOpen,
}: {
  tab: TabState;
  addressRef: RefObject<HTMLInputElement | null>;
  findOpen: boolean;
  matches: number;
  onFindOpen: (open: boolean) => void;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" aria-label="Back" disabled={!tab.canGoBack} onClick={() => void malo().back(tab.id)}>
          <ArrowLeftIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Forward" disabled={!tab.canGoForward} onClick={() => void malo().forward(tab.id)}>
          <ArrowRightIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Reload" onClick={() => void malo().reload(tab.id)}>
          <RotateCwIcon />
        </Button>
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            const address = new FormData(event.currentTarget).get("address");
            if (typeof address === "string") void malo().navigate(tab.id, address);
          }}
        >
          <Input
            ref={addressRef}
            name="address"
            key={tab.url}
            defaultValue={tab.url}
            aria-label="Address"
            spellCheck={false}
          />
        </form>
        <Button variant="ghost" size="icon-sm" aria-label="Find in page" onClick={() => onFindOpen(!findOpen)}>
          <SearchIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close tab" onClick={() => void malo().closeTab(tab.id)}>
          <XIcon />
        </Button>
      </div>
      {findOpen ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const text = new FormData(event.currentTarget).get("find");
            if (typeof text === "string") void malo().find(tab.id, text);
          }}
        >
          <Input name="find" aria-label="Find" placeholder="Find in page" autoFocus />
          <p className="text-xs text-muted-foreground">{matches} matches</p>
          <Button type="button" variant="ghost" size="sm" onClick={() => { void malo().stopFind(tab.id); onFindOpen(false); }}>
            Done
          </Button>
        </form>
      ) : null}
    </div>
  );
}
