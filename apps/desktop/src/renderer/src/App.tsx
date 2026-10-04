import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type TransitionEvent } from "react";
import { type Community, type CommunityColor } from "@malo/core";
import { bestCaptureMatch } from "@malo/core";
import { Plus, Settings as SettingsIcon, Xmark } from "iconoir-react";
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
import { SETTINGS_SECTIONS, SettingsView, type SettingsSection } from "./settings-view";
import { SetupView } from "./setup-view";
import { CommunityIcon } from "./icons";
import { NewTabPrompt } from "./new-tab";
import type { CaptureOffer, FeedItem, Settings, TabState } from "./types";

type Screen = "feed" | "settings";

export function App() {
  const [screen, setScreen] = useState<Screen>("feed");
  const [communityId, setCommunityId] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("keys");
  const [items, setItems] = useState<FeedItem[]>([]);
  const [feedFor, setFeedFor] = useState<string | null | undefined>(undefined);
  const [digest, setDigest] = useState<FeedItem[]>([]);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [capture, setCapture] = useState<CaptureOffer | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [matches, setMatches] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [draftColor, setDraftColor] = useState<CommunityColor>("neutral");
  const viewportRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const feedRequest = useRef(0);
  const activeRef = useRef<TabState | null>(null);
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  const pendingTab = useRef<Promise<string> | null>(null);
  const communityTabCount = useRef(0);
  const [composeId, setComposeId] = useState<string | null>(null);
  const [holdPage, setHoldPage] = useState(false);
  const [pendingPrivate, setPendingPrivate] = useState(false);
  const setupIntent = useRef<"open" | "closed">("closed");
  const showNewTabRef = useRef<(isPrivate: boolean) => void>(() => undefined);
  const [setupMounted, setSetupMounted] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [paneDissolved, setPaneDissolved] = useState(false);

  const communityTabs = tabs.filter((tab) => tab.communityId === communityId);
  const active = communityTabs.find((tab) => tab.active) ?? null;
  activeRef.current = active;
  const showSpotlight = screen === "feed" && (holdPage || (reading && active !== null && !active.url));
  const pageOpen = reading && Boolean(active?.url) && !showSpotlight;

  const reload = useCallback(async (nextCommunityId = communityId) => {
    const ticket = ++feedRequest.current;
    const state = await malo().state();
    if (ticket !== feedRequest.current) return;
    setCommunities(state.communities);
    setSettings(state.settings);
    const feed = nextCommunityId ? await malo().feed(nextCommunityId) : state.feed;
    if (ticket !== feedRequest.current) return;
    setItems(feed.items);
    setDigest(feed.digest);
    setFeedFor(nextCommunityId);
  }, [communityId]);
  reloadRef.current = () => reload();

  useEffect(() => {
    void reload().catch((error: Error) => toast.error(error.message));
  }, [reload]);

  useEffect(() => {
    const offTabs = malo().onTabs(setTabs);
    const offFound = malo().onFound(setMatches);
    const offCapture = malo().onCapture(setCapture);
    const offProfile = malo().onProfile(() => {
      void reloadRef.current();
    });
    const offShortcut = malo().onShortcut((action) => {
      if (action === "focus-address") addressRef.current?.focus();
      if (action === "find") {
        setFindOpen(true);
        if (activeRef.current?.url) setReading(true);
      }
      if (action === "new-tab" || action === "private") showNewTabRef.current(action === "private");
    });
    return () => {
      offTabs();
      offFound();
      offCapture();
      offProfile();
      offShortcut();
    };
  }, []);

  useEffect(() => {
    if (!holdPage || !active || active.url) return;
    if (pendingTab.current && composeId !== active.id) return;
    setHoldPage(false);
  }, [holdPage, active, composeId]);

  useLayoutEffect(() => {
    void malo().setTabCommunity(communityId);
  }, [communityId]);

  useEffect(() => {
    const previous = communityTabCount.current;
    communityTabCount.current = communityTabs.length;
    if (previous === 0 || communityTabs.length > 0) return;
    pendingTab.current = null;
    setComposeId(null);
    setHoldPage(false);
    setFindOpen(false);
    setReading(false);
  }, [communityTabs.length]);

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

  useEffect(() => {
    if (!paneDissolved || setupOpen || setupIntent.current !== "open") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timeout = window.setTimeout(() => {
      if (setupIntent.current === "open") setSetupOpen(true);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [paneDissolved, setupOpen]);

  useEffect(() => {
    if (!setupMounted || setupOpen || setupIntent.current !== "closed") return;
    const timeout = window.setTimeout(() => {
      if (setupIntent.current !== "closed") return;
      setSetupMounted(false);
      setPaneDissolved(false);
    }, 280);
    return () => window.clearTimeout(timeout);
  }, [setupMounted, setupOpen]);

  function paintCommunity(community: Community) {
    setCommunities((list) => list.map((entry) => (entry.id === community.id ? { ...entry, color: community.color } : entry)));
  }

  async function chooseCommunity(id: string | null) {
    if (active) void malo().stopFind(active.id);
    setFindOpen(false);
    setCommunityId(id);
    setScreen("feed");
    setReading(false);
    setHoldPage(false);
    closeSetup();
    void malo().setTabCommunity(id);
    await reload(id);
  }

  function openSetup() {
    if (setupIntent.current === "open" && setupMounted) return;
    setupIntent.current = "open";
    setReading(false);
    setHoldPage(false);
    setFindOpen(false);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const alreadyGone = paneDissolved;
    setPaneDissolved(true);
    setSetupMounted(true);
    setSetupOpen(reduce || alreadyGone);
  }

  function closeSetup() {
    if (setupIntent.current === "closed" && !setupMounted) return;
    setupIntent.current = "closed";
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !setupOpen) {
      setSetupOpen(false);
      setSetupMounted(false);
      setPaneDissolved(false);
      return;
    }
    setSetupOpen(false);
  }

  function finishPaneMotion(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.propertyName !== "opacity") return;
    if (setupIntent.current === "open" && !setupOpen) setSetupOpen(true);
  }

  function finishSetupMotion(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.propertyName !== "opacity") return;
    if (setupIntent.current !== "closed") return;
    setSetupMounted(false);
    setPaneDissolved(false);
  }

  function showNewTab(isPrivate: boolean) {
    pendingTab.current = null;
    setComposeId(null);
    if (activeRef.current) void malo().stopFind(activeRef.current.id);
    setPendingPrivate(isPrivate);
    setHoldPage(true);
    setScreen("feed");
    setFindOpen(false);
    setReading(true);
    closeSetup();
  }
  showNewTabRef.current = showNewTab;

  function openNewTab(isPrivate = false) {
    showNewTab(isPrivate);
    const pending = malo().newTab(isPrivate, communityId);
    pendingTab.current = pending;
    void pending.then((id) => {
      if (pendingTab.current === pending) setComposeId(id);
    });
  }

  function leaveNewTab() {
    pendingTab.current = null;
    setComposeId(null);
    setHoldPage(false);
    setReading(false);
  }

  async function openItem(item: FeedItem) {
    await openAddress(item.url, item.id);
  }

  async function openAddress(url: string, itemId?: string) {
    const tabId = active?.id ?? (await malo().newTab(false, communityId));
    await malo().navigate(tabId, url, itemId);
    setHoldPage(false);
    setReading(true);
  }

  async function submitSpotlight(address: string) {
    const created = pendingTab.current ? await pendingTab.current : null;
    const current = activeRef.current;
    const tabId = created ?? (current && !current.url ? current.id : null);
    if (!tabId) return;
    pendingTab.current = null;
    await malo().navigate(tabId, address);
    setHoldPage(false);
    setReading(true);
    setScreen("feed");
  }

  const focus = communities.find((community) => community.id === communityId) ?? null;
  const matched = capture ? bestCaptureMatch(capture.communities, capture) : null;
  const creating = setupMounted && setupIntent.current === "open";
  const homeActive = screen === "feed" && !reading && !holdPage;
  const spotlightPrivate = holdPage || !active || Boolean(active.url) ? pendingPrivate : active.private;
  const homeLabel = focus?.name ?? "My Communities";
  const showPage = screen === "feed" && !pageOpen;
  const spaceColor = screen === "feed" && focus ? focus.color : null;

  return (
    <div className={cn("flex h-svh text-foreground", spaceColor || !showPage ? "bg-background" : "community-page")}>
      <aside className="flex w-[72px] shrink-0 flex-col items-center gap-2 pt-12 pb-3">
        <RailButton
          label="My Communities"
          active={communityId === null && screen === "feed" && !reading && !creating}
          onClick={() => void chooseCommunity(null)}
        >
          <CommunityIcon emoji="🏠" className="size-7" />
        </RailButton>
        <Separator className="w-8" />
        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto">
          {communities.map((community) => (
            <RailButton
              key={community.id}
              label={community.name}
              active={community.id === communityId && screen === "feed" && !reading && !creating}
              onClick={() => void chooseCommunity(community.id)}
            >
              <CommunityIcon emoji={community.emoji} color={community.color} className="size-7" />
            </RailButton>
          ))}
        </div>
        <Separator className="w-8" />
        <div className="flex flex-col items-center gap-2">
          <RailButton label="New community" active={creating} onClick={openSetup}>
            <Plus className="size-5" />
          </RailButton>
          <RailButton
            label={settings ? `Settings · $${settings.spentThisMonth.toFixed(2)} of $${settings.monthlyUsd}` : "Settings"}
            active={screen === "settings" && !creating}
            onClick={() => { setScreen("settings"); setReading(false); setHoldPage(false); closeSetup(); }}
          >
            <SettingsIcon className="size-5" />
          </RailButton>
        </div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0">
          <div className="w-56 shrink-0 [-webkit-app-region:drag]" />
          <div className="min-w-0 flex-1">
            <BrowserBar
              tab={active}
              addressRef={addressRef}
              findOpen={findOpen}
              matches={matches}
              onFindOpen={setFindOpen}
              onNavigate={(address) => {
                setScreen("feed");
                closeSetup();
                if (showSpotlight) void submitSpotlight(address);
                else void openAddress(address);
              }}
              onShowPage={() => {
                setScreen("feed");
                closeSetup();
                setReading(true);
              }}
            />
          </div>
        </div>
        <div className="relative mr-2 mb-2 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl">
          <div
            inert={setupMounted ? true : undefined}
            data-dissolved={paneDissolved ? "true" : "false"}
            onTransitionEnd={finishPaneMotion}
            className="app-frame pane-swap flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border"
          >
          <aside className="flex w-56 shrink-0 flex-col border-r bg-background">
            {screen === "settings" ? (
              <div className="flex flex-col gap-0.5 px-2 pt-2">
                {SETTINGS_SECTIONS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={settingsSection === id ? "page" : undefined}
                    className={cn(
                      "rounded-lg px-2 py-1.5 text-left text-sm",
                      settingsSection === id ? "bg-neutral-300 font-medium" : "hover:bg-neutral-200",
                    )}
                    onClick={() => setSettingsSection(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="px-2 pt-2 pb-1">
                  <button
                    type="button"
                    aria-current={homeActive ? "page" : undefined}
                    className={cn(
                      "flex w-full items-center truncate rounded-lg px-2 py-1.5 text-left text-sm",
                      homeActive ? "bg-neutral-300 font-medium text-foreground" : "text-muted-foreground hover:bg-neutral-200",
                    )}
                    onClick={() => {
                      leaveNewTab();
                      setScreen("feed");
                    }}
                  >
                    {homeLabel}
                  </button>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
                  {communityTabs.map((tab) => (
                    <div
                      key={tab.id}
                      className={cn(
                        "group flex items-center rounded-lg text-sm",
                        tab.active && reading && !holdPage ? "bg-neutral-300 font-medium text-foreground" : "text-muted-foreground hover:bg-neutral-200",
                      )}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate px-2 py-1.5 text-left"
                        onClick={() => {
                          pendingTab.current = null;
                          void malo().activateTab(tab.id);
                          setHoldPage(false);
                          setReading(true);
                          setScreen("feed");
                          closeSetup();
                        }}
                      >
                        {tab.private ? "Private" : tab.title || "New tab"}
                      </button>
                      <button
                        type="button"
                        aria-label={`Close ${tab.private ? "private tab" : tab.title || "tab"}`}
                        className={cn(
                          "mr-1 rounded-md p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                          tab.active && reading && !holdPage ? "hover:bg-neutral-400" : "hover:bg-neutral-300",
                        )}
                        onClick={() => void malo().closeTab(tab.id)}
                      >
                        <Xmark className="size-3.5" />
                      </button>
                    </div>
                  ))}
                  <Button variant="ghost" className="w-full justify-start" onClick={() => openNewTab(false)}>
                    <Plus data-icon="inline-start" />
                    New tab
                  </Button>
                </div>
              </>
            )}
          </aside>
          <main
            data-community-color={spaceColor && showPage ? spaceColor : undefined}
            className={cn("flex min-h-0 min-w-0 flex-1", spaceColor && showPage ? "community-page" : "bg-transparent")}
          >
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
          ) : showSpotlight ? (
            <NewTabPrompt
              tabKey={active && !active.url ? active.id : "opening"}
              isPrivate={spotlightPrivate}
              onSubmit={(address) => void submitSpotlight(address)}
              onDismiss={leaveNewTab}
            />
          ) : screen === "settings" && settings ? (
            <SettingsView
              settings={settings}
              section={settingsSection}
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
              onOpenUrl={(url) => void openAddress(url)}
              onChanged={() => void reload()}
              onRefresh={async () => {
                if (!focus) return;
                const result = await malo().refresh(focus.id);
                toast.success(result.stopped ? "Refresh stopped at the cost cap." : `Found ${result.itemsFound} items.`);
                if (result.errors[0]) toast.error(result.errors[0]);
                await reload();
              }}
              onManage={() => focus && setDetailId(focus.id)}
              onCreate={openSetup}
              itemsReady={feedFor === focus?.id}
            />
          )}
          </main>
          </div>
          {setupMounted ? (
            <div
              data-open={setupOpen ? "true" : "false"}
              data-community-color={draftColor}
              className="app-frame setup-takeover community-page absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden rounded-xl border"
              onTransitionEnd={finishSetupMotion}
            >
              <SetupView
                onColorChange={setDraftColor}
                onCreated={async (id) => {
                  await reload(id);
                  setCommunityId(id);
                  setScreen("feed");
                  closeSetup();
                }}
                onCancel={closeSetup}
              />
            </div>
          ) : null}
        </div>
      </div>
      <CommunitySheet
        communityId={detailId}
        onClose={() => setDetailId(null)}
        onChanged={() => void reload()}
        onPaint={paintCommunity}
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
            "group relative flex size-12 shrink-0 appearance-none items-center justify-center rounded-2xl border-0 bg-transparent text-foreground transition-[border-radius,background-color] hover:rounded-xl hover:bg-neutral-200",
            active && "rounded-xl bg-neutral-300 hover:bg-neutral-300",
          )}
        >
          <span
            className={cn(
              "pointer-events-none absolute top-1/2 -left-3 w-1 -translate-y-1/2 rounded-r-full bg-foreground transition-all",
              active ? "h-5 opacity-100" : "h-0 opacity-0 group-hover:h-4 group-hover:opacity-100",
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
