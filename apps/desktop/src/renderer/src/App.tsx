import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Community } from "@malo/core";
import { bestCaptureMatch } from "@malo/core";
import { PlusIcon, SettingsIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { malo } from "./api";
import { BrowserBar } from "./browser-bar";
import { CapturePanel } from "./capture-panel";
import { CommunitySheet } from "./community-sheet";
import { FeedView } from "./feed-view";
import { SettingsView } from "./settings-view";
import { SetupView } from "./setup-view";
import { Twemoji } from "./twemoji";
import type { CaptureOffer, FeedItem, Settings, TabState } from "./types";

type Screen = "feed" | "setup" | "settings";

export function App() {
  const [screen, setScreen] = useState<Screen>("feed");
  const [communityId, setCommunityId] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [digest, setDigest] = useState<FeedItem[]>([]);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [capture, setCapture] = useState<CaptureOffer | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [matches, setMatches] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);

  const active = tabs.find((tab) => tab.active) ?? null;
  const pageOpen = reading && Boolean(active?.url);

  const reload = useCallback(async (nextCommunityId = communityId) => {
    const state = await malo().state();
    setCommunities(state.communities);
    setSettings(state.settings);
    const feed = nextCommunityId ? await malo().feed(nextCommunityId) : state.feed;
    setItems(feed.items);
    setDigest(feed.digest);
  }, [communityId]);

  useEffect(() => {
    void reload(null).catch((error: Error) => toast.error(error.message));
    const offTabs = malo().onTabs(setTabs);
    const offFound = malo().onFound(setMatches);
    const offCapture = malo().onCapture(setCapture);
    const offShortcut = malo().onShortcut((action) => {
      if (action === "focus-address") addressRef.current?.focus();
      if (action === "find") setFindOpen(true);
    });
    return () => {
      offTabs();
      offFound();
      offCapture();
      offShortcut();
    };
  }, [reload]);

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!pageOpen || !element) {
      void malo().setBounds({ x: 0, y: 0, width: 0, height: 0 });
      return;
    }
    const send = () => {
      const rect = element.getBoundingClientRect();
      void malo().setBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    };
    send();
    const observer = new ResizeObserver(send);
    observer.observe(element);
    window.addEventListener("resize", send);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", send);
    };
  }, [pageOpen, capture, screen]);

  async function chooseCommunity(id: string | null) {
    setCommunityId(id);
    setScreen("feed");
    setReading(false);
    const feed = await malo().feed(id);
    setItems(feed.items);
    setDigest(feed.digest);
  }

  async function openItem(item: FeedItem) {
    const tabId = active?.id ?? (await malo().newTab(false));
    await malo().navigate(tabId, item.url, item.id);
    setReading(true);
  }

  const focus = communities.find((community) => community.id === communityId) ?? null;
  const matched = capture ? bestCaptureMatch(capture.communities, capture) : null;

  return (
    <div className="flex h-svh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b pr-3 pl-24">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {tabs.map((tab) => (
            <Button
              key={tab.id}
              variant={tab.active && reading ? "secondary" : "ghost"}
              size="sm"
              className="max-w-40"
              onClick={() => {
                void malo().activateTab(tab.id);
                setReading(Boolean(tab.url));
                setScreen("feed");
              }}
            >
              <span className="truncate">{tab.private ? "Private" : tab.title}</span>
            </Button>
          ))}
          <Button variant="ghost" size="icon-sm" aria-label="New tab" onClick={() => void malo().newTab(false).then(() => setReading(false))}>
            <PlusIcon />
          </Button>
        </div>
      </header>
      {pageOpen && active ? (
        <BrowserBar
          tab={active}
          addressRef={addressRef}
          findOpen={findOpen}
          matches={matches}
          onFindOpen={setFindOpen}
        />
      ) : null}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[72px] shrink-0 flex-col items-center gap-2 border-r py-3">
          <RailButton
            label="All communities"
            active={communityId === null && screen === "feed" && !reading}
            onClick={() => void chooseCommunity(null)}
          >
            <Twemoji emoji="🏠" className="size-7" />
          </RailButton>
          <Separator className="w-8" />
          <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto">
            {communities.map((community) => (
              <RailButton
                key={community.id}
                label={community.name}
                active={community.id === communityId && screen === "feed" && !reading}
                onClick={() => void chooseCommunity(community.id)}
              >
                <Twemoji emoji={community.emoji} className="size-7" />
              </RailButton>
            ))}
          </div>
          <Separator className="w-8" />
          <div className="flex flex-col items-center gap-2">
            <RailButton label="New community" active={screen === "setup"} onClick={() => { setScreen("setup"); setReading(false); }}>
              <PlusIcon className="size-5" />
            </RailButton>
            <RailButton
              label={settings ? `Settings · $${settings.spentThisMonth.toFixed(2)} of $${settings.monthlyUsd}` : "Settings"}
              active={screen === "settings"}
              onClick={() => { setScreen("settings"); setReading(false); }}
            >
              <SettingsIcon className="size-5" />
            </RailButton>
          </div>
        </aside>
        <main className="flex min-w-0 flex-1">
          {pageOpen ? (
            <>
              <div ref={viewportRef} className="min-w-0 flex-1" />
              {capture && capture.communities.length > 0 ? (
                <CapturePanel
                  offer={capture}
                  preferredId={matched?.community.id ?? capture.communities[0]?.id ?? ""}
                  onDone={() => setCapture(null)}
                  onSaved={() => void reload()}
                />
              ) : null}
            </>
          ) : screen === "setup" ? (
            <SetupView
              onCreated={async (id) => {
                await reload(id);
                setCommunityId(id);
                setScreen("feed");
              }}
              onCancel={() => setScreen("feed")}
            />
          ) : screen === "settings" && settings ? (
            <SettingsView
              settings={settings}
              onChange={setSettings}
              onImport={async (id) => {
                await reload(id);
                setCommunityId(id);
                setScreen("feed");
              }}
            />
          ) : (
            <FeedView
              community={focus}
              items={items}
              digest={digest}
              onOpen={(item) => void openItem(item)}
              onChanged={() => void reload()}
              onRefresh={async () => {
                if (!focus) return;
                const result = await malo().refresh(focus.id);
                toast.success(result.stopped ? "Refresh stopped at the cost cap." : `Found ${result.itemsFound} items.`);
                if (result.errors[0]) toast.error(result.errors[0]);
                await reload();
              }}
              onManage={() => focus && setDetailId(focus.id)}
              onCreate={() => setScreen("setup")}
            />
          )}
        </main>
      </div>
      <CommunitySheet
        communityId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={() => void reload()}
      />
    </div>
  );
}

function RailButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-current={active ? "page" : undefined}
          onClick={onClick}
          className={cn(
            "group relative flex size-12 shrink-0 items-center justify-center rounded-2xl bg-muted text-foreground transition-[border-radius,background-color] hover:rounded-xl hover:bg-accent",
            active && "rounded-xl bg-primary text-primary-foreground hover:bg-primary",
          )}
        >
          <span
            className={cn(
              "absolute top-1/2 left-1 w-0.5 -translate-y-1/2 rounded-full transition-all",
              active
                ? "h-5 bg-primary-foreground opacity-100"
                : "h-0 bg-foreground opacity-0 group-hover:h-4 group-hover:opacity-100",
            )}
          />
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
