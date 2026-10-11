import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type TransitionEvent } from "react";
import { bestCaptureMatch, blockKey, canonicalUrl, normalizeAddress, pageOrder, placeFirst, type Community, type CommunityColor } from "@malo/core";
import { Globe, Plus, Settings as SettingsIcon, Xmark } from "iconoir-react";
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
import { CommunitiesIcon, CommunityIcon } from "./icons";
import { NewTabPrompt } from "./new-tab";
import type { CaptureOffer, CommunityView, FeedItem, Settings, TabDropPreview, TabState } from "./types";

type Screen = "feed" | "settings";

export function App() {
  const [screen, setScreen] = useState<Screen>("feed");
  const [communityId, setCommunityId] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [items, setItems] = useState<FeedItem[]>([]);
  const [arrivingId, setArrivingId] = useState<string | null>(null);
  const [feedFor, setFeedFor] = useState<string | null | undefined>(undefined);
  const [digest, setDigest] = useState<FeedItem[]>([]);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [capture, setCapture] = useState<CaptureOffer | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [matches, setMatches] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [communityView, setCommunityView] = useState<CommunityView>(readCommunityView);
  const [dragTab, setDragTab] = useState<TabState | null>(null);
  const [heldPreview, setHeldPreview] = useState<TabDropPreview | null>(null);
  const [pageEpoch, setPageEpoch] = useState(0);
  const [draftColor, setDraftColor] = useState<CommunityColor>("neutral");
  const viewportRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const feedRequest = useRef(0);
  const pendingArrivals = useRef<FeedItem[]>([]);
  const arrivalChain = useRef(Promise.resolve());
  const seenArrivals = useRef(new Set<string>());
  const itemsRef = useRef<FeedItem[]>([]);
  const enqueueArrival = useRef<(item: FeedItem) => void>(() => undefined);
  const activeRef = useRef<TabState | null>(null);
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  const pendingTab = useRef<Promise<string> | null>(null);
  const linkedOpen = useRef<string | null>(null);
  const communityTabCount = useRef(0);
  const [composeId, setComposeId] = useState<string | null>(null);
  const [holdPage, setHoldPage] = useState(false);
  const [pendingPrivate, setPendingPrivate] = useState(false);
  const setupIntent = useRef<"open" | "closed">("closed");
  const showNewTabRef = useRef<(isPrivate: boolean) => void>(() => undefined);
  const [setupMounted, setSetupMounted] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [paneDissolved, setPaneDissolved] = useState(false);

  const communityRef = useRef(communityId);
  communityRef.current = communityId;
  itemsRef.current = items;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const savingTab = useRef(false);

  const clearHeldPreview = useCallback(() => {
    setHeldPreview((current) => (current ? null : current));
  }, []);

  useEffect(() => {
    setDragTab(null);
    setHeldPreview(null);
  }, [communityId]);

  useEffect(() => {
    document.documentElement.dataset.appearance = settings?.appearance ?? "system";
  }, [settings?.appearance]);

  useEffect(() => {
    if (!dragTab) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
  }, [dragTab]);

  function enqueueArrivalItem(item: FeedItem) {
    if (item.communityId !== communityRef.current) return;
    if (seenArrivals.current.has(item.id)) return;
    if (pendingArrivals.current.some((entry) => entry.id === item.id)) return;
    pendingArrivals.current.push(item);
    arrivalChain.current = arrivalChain.current.then(() => drainArrivals()).catch(() => undefined);
  }
  enqueueArrival.current = enqueueArrivalItem;

  async function drainArrivals() {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      const batch = pendingArrivals.current.splice(0);
      const accepted = batch.filter((item) => item.communityId === communityRef.current && !seenArrivals.current.has(item.id));
      for (const item of accepted) seenArrivals.current.add(item.id);
      if (accepted.length === 0) return;
      setItems((current) => {
        const ids = new Set(current.map((entry) => entry.id));
        const next = accepted.filter((item) => item.communityId === communityRef.current && !ids.has(item.id));
        return next.length > 0 ? [...current, ...next] : current;
      });
      return;
    }
    while (pendingArrivals.current.length > 0) {
      const item = pendingArrivals.current.shift();
      if (!item || seenArrivals.current.has(item.id)) continue;
      seenArrivals.current.add(item.id);
      if (item.communityId !== communityRef.current) continue;
      if (itemsRef.current.some((entry) => entry.id === item.id)) continue;
      setItems((current) => {
        if (item.communityId !== communityRef.current) return current;
        if (current.some((entry) => entry.id === item.id)) return current;
        return [...current, item];
      });
      setArrivingId(item.id);
      await new Promise((resolve) => window.setTimeout(resolve, 520));
    }
  }

  async function settleArrivals() {
    let gate = arrivalChain.current;
    for (;;) {
      await gate;
      if (arrivalChain.current === gate && pendingArrivals.current.length === 0) return;
      gate = arrivalChain.current;
    }
  }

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
    pendingArrivals.current = [];
    setArrivingId(null);
  }, [communityId]);

  useEffect(() => {
    const offTabs = malo().onTabs(setTabs);
    const offFound = malo().onFound(setMatches);
    const offCapture = malo().onCapture(setCapture);
    const offProfile = malo().onProfile(() => {
      void reloadRef.current();
    });
    const offFeedItem = malo().onFeedItem((item) => enqueueArrival.current(item));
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
      offFeedItem();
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
    await openLinked(item.url, item.id);
  }

  async function openLinked(url: string, itemId?: string) {
    const target = pageKey(url);
    if (target && linkedOpen.current === target) return;
    linkedOpen.current = target;
    try {
      const existing = target ? communityTabs.find((tab) => !tab.private && pageKey(tab.url) === target) : undefined;
      pendingTab.current = null;
      setComposeId(null);
      if (existing) {
        await malo().activateTab(existing.id);
        if (itemId) await malo().navigate(existing.id, url, itemId);
      } else {
        const tabId = await malo().newTab(false, communityId);
        await malo().navigate(tabId, url, itemId);
      }
      setHoldPage(false);
      setReading(true);
      setScreen("feed");
    } finally {
      linkedOpen.current = null;
    }
  }

  async function openAddress(url: string, itemId?: string) {
    const tabId = active?.id ?? (await malo().newTab(false, communityId));
    await malo().navigate(tabId, url, itemId);
    setHoldPage(false);
    setReading(true);
  }

  async function keepTab(tab: TabState, notify = false) {
    const id = tab.communityId;
    const preview = previewFromTab(tab);
    if (!id || !preview || savingTab.current) return;
    savingTab.current = true;
    setHeldPreview(preview);
    try {
      const pageTitle = tab.title.trim();
      const saved = await malo().saveBlock({
        communityId: id,
        kind: "website",
        text: "",
        url: tab.url,
        title: pageTitle && pageTitle !== "New tab" ? pageTitle : "",
      });
      const [blocks, layout] = await Promise.all([malo().blocks(id), malo().layout(id)]);
      const pageItems = itemsRef.current.filter((item) => item.communityId === id);
      const current = pageOrder({ blocks, items: pageItems, layout });
      const key = blockKey(saved.id);
      const visual = current.visual.includes(key) ? current.visual : [...current.visual, key];
      const next = placeFirst(visual, current.pinned, key);
      await malo().saveLayout({ communityId: id, pinned: next.pinned, order: next.order });
      if (communityRef.current === id) setPageEpoch((epoch) => epoch + 1);
      else setHeldPreview(null);
      if (notify) {
        const name = communities.find((community) => community.id === id)?.name;
        toast.success(name ? `Added to ${name}.` : "Added as a block.");
      }
    } catch (error: unknown) {
      setHeldPreview(null);
      toast.error(error instanceof Error ? error.message : "Could not keep that page.");
    } finally {
      savingTab.current = false;
    }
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
  const barAddress = pageOpen
    ? (active?.url ?? "")
    : showSpotlight || screen !== "feed"
      ? ""
      : focus
        ? `${focus.name}.kom`
        : "Home.kom";
  const matched = capture ? bestCaptureMatch(capture.communities, capture) : null;
  const creating = setupMounted && setupIntent.current === "open";
  const homeActive = screen === "feed" && !reading && !holdPage;
  const spotlightPrivate = holdPage || !active || Boolean(active.url) ? pendingPrivate : active.private;
  const homeLabel = focus?.name ?? "My Communities";
  const showPage = screen === "feed" && !pageOpen;
  const spaceColor = screen === "feed" && focus ? focus.color : null;
  const homeBackdrop = Boolean(settings?.homeBackdrop) && !focus && showPage && !showSpotlight && !creating;
  const plainHome = !focus && showPage && !showSpotlight && !creating && !homeBackdrop;
  const acceptsTabDrop = Boolean(focus) && showPage && !showSpotlight && !creating;
  const dragging = dragTab ? (tabs.find((tab) => tab.id === dragTab.id) ?? dragTab) : null;
  const dropPreview = (dragging ? previewFromTab(dragging) : null) ?? heldPreview;

  return (
    <div
      className={cn(
        "flex h-svh bg-background text-foreground",
        homeBackdrop && "community-page home-backdrop",
      )}
    >
      <aside className="flex w-[72px] shrink-0 flex-col items-center gap-2 pt-12 pb-3">
        <RailButton
          label="My Communities"
          active={communityId === null && screen === "feed" && !reading && !creating}
          onClick={() => void chooseCommunity(null)}
        >
          <CommunitiesIcon className="size-7" />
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
              address={barAddress}
              showTitle={pageOpen}
              addressRef={addressRef}
              findOpen={findOpen}
              matches={matches}
              onFindOpen={setFindOpen}
              view={communityView}
              showView={screen === "feed" && !pageOpen && !showSpotlight && !creating}
              showControls={!setupMounted}
              onView={(next) => {
                setCommunityView(next);
                try {
                  localStorage.setItem(COMMUNITY_VIEW_KEY, next);
                } catch {
                  // The switch still works if storage is unavailable.
                }
              }}
              onNavigate={(address) => {
                setScreen("feed");
                closeSetup();
                if (!pageOpen && address === barAddress) return;
                if (showSpotlight) void submitSpotlight(address);
                else void openAddress(address);
              }}
              onShowPage={() => {
                setScreen("feed");
                closeSetup();
                setReading(true);
              }}
              onAddBlock={() => {
                if (active) void keepTab(active, true);
              }}
            />
          </div>
        </div>
        <div className="relative mr-2 mb-2 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg">
          <div
            inert={setupMounted ? true : undefined}
            data-dissolved={paneDissolved ? "true" : "false"}
            onTransitionEnd={finishPaneMotion}
            className="app-frame pane-swap flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border"
          >
          <aside className="flex w-56 min-w-0 shrink-0 flex-col border-r bg-background">
            {screen === "settings" ? (
              <div className="flex flex-col gap-0.5 px-2 pt-2">
                {SETTINGS_SECTIONS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={settingsSection === id ? "page" : undefined}
                    className={cn(
                      "rounded-xs px-2 py-1.5 text-left text-sm",
                      settingsSection === id ? "bg-neutral-400 font-medium" : "hover:bg-neutral-300",
                    )}
                    onClick={() => setSettingsSection(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="min-w-0 px-2 pt-2 pb-1">
                  <button
                    type="button"
                    aria-current={homeActive ? "page" : undefined}
                    className={cn(
                      "block w-full min-w-0 truncate rounded-xs px-2 py-1.5 text-left text-sm",
                      homeActive ? "bg-neutral-400 font-medium text-foreground" : "text-muted-foreground hover:bg-neutral-300",
                    )}
                    onClick={() => {
                      leaveNewTab();
                      setScreen("feed");
                    }}
                  >
                    {homeLabel}
                  </button>
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-2 pb-2">
                  {communityTabs.map((tab) => (
                    <div
                      key={tab.id}
                      className={cn(
                        "group flex w-full min-w-0 items-center rounded-xs text-sm",
                        tab.active && reading && !holdPage ? "bg-neutral-400 font-medium text-foreground" : "text-muted-foreground hover:bg-neutral-300",
                        dragTab?.id === tab.id && "opacity-40",
                      )}
                    >
                      <button
                        type="button"
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left",
                          acceptsTabDrop && tab.url && !tab.private && "cursor-grab touch-none",
                        )}
                        onPointerDown={(event) => {
                          if (!acceptsTabDrop || !tab.url || tab.private) return;
                          watchTabDrag(event, {
                            onStart: () => setDragTab(tab),
                            onCancel: () => setDragTab(null),
                            onFinish: (point) => {
                              setDragTab(null);
                              swallowNextClick();
                              const zone = document.querySelector("[data-tab-drop]");
                              const hit = document.elementFromPoint(point.x, point.y);
                              const current = tabsRef.current.find((entry) => entry.id === tab.id) ?? tab;
                              if (zone && hit instanceof Node && zone.contains(hit)) void keepTab(current);
                            },
                          });
                        }}
                        onClick={() => {
                          pendingTab.current = null;
                          void malo().activateTab(tab.id);
                          setHoldPage(false);
                          setReading(true);
                          setScreen("feed");
                          closeSetup();
                        }}
                      >
                        <TabMark
                          tab={tab}
                          community={
                            tab.sourceCommunityId
                              ? communities.find((community) => community.id === tab.sourceCommunityId)
                              : undefined
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{tab.private ? "Private" : tab.title || "New tab"}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Close ${tab.private ? "private tab" : tab.title || "tab"}`}
                        className={cn(
                          "mr-1 shrink-0 rounded-xs p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                          tab.active && reading && !holdPage ? "hover:bg-neutral-400" : "hover:bg-neutral-300",
                        )}
                        onClick={() => void malo().closeTab(tab.id)}
                      >
                        <Xmark className="size-3.5" />
                      </button>
                    </div>
                  ))}
                  <Button variant="ghost" className="w-full justify-start rounded-xs font-normal text-muted-foreground" onClick={() => openNewTab(false)}>
                    <Plus data-icon="inline-start" />
                    New Tab
                  </Button>
                </div>
              </>
            )}
          </aside>
          <main
            data-community-color={spaceColor && showPage ? spaceColor : plainHome ? "neutral" : undefined}
            className={cn(
              "flex min-h-0 min-w-0 flex-1",
              (spaceColor && showPage) || plainHome ? "community-page" : "bg-transparent",
            )}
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
              communities={communities}
              items={items}
              digest={digest}
              onOpen={(item) => void openItem(item)}
              onOpenUrl={(url) => void openLinked(url)}
              onChanged={() => void reload()}
              onRefresh={async () => {
                if (!focus) return;
                const result = await malo().refresh(focus.id);
                toast.success(result.stopped ? "Refresh stopped at the cost cap." : `Found ${result.itemsFound} items.`);
                if (result.errors[0]) toast.error(result.errors[0]);
                await settleArrivals();
                await reload();
                setArrivingId(null);
              }}
              arrivingId={arrivingId}
              onManage={() => focus && setDetailId(focus.id)}
              onCreate={openSetup}
              onOpenCommunity={(id) => void chooseCommunity(id)}
              itemsReady={feedFor !== undefined && feedFor === (focus?.id ?? null)}
              view={communityView}
              dropPreview={acceptsTabDrop ? dropPreview : null}
              pageEpoch={pageEpoch}
              acceptsTabDrop={acceptsTabDrop}
              onPageLoaded={clearHeldPreview}
            />
          )}
          </main>
          </div>
          {setupMounted ? (
            <div
              data-open={setupOpen ? "true" : "false"}
              data-community-color={draftColor}
              className="app-frame setup-takeover community-page absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden rounded-lg border"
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

const COMMUNITY_VIEW_KEY = "malo.community-view";

function readCommunityView(): CommunityView {
  try {
    return localStorage.getItem(COMMUNITY_VIEW_KEY) === "page" ? "page" : "gallery";
  } catch {
    return "gallery";
  }
}

function pageKey(url: string): string | null {
  return canonicalUrl(normalizeAddress(url));
}

function TabMark({ tab, community }: { tab: TabState; community?: Community }) {
  if (!tab.url) return <CommunitiesIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />;
  if (tab.private) return <span className="size-3.5 shrink-0" aria-hidden />;
  if (community) return <CommunityIcon emoji={community.emoji} color={community.color} className="size-3.5" />;
  return <SiteFavicon favicon={tab.favicon} url={tab.url} />;
}

function SiteFavicon({ favicon, url }: { favicon: string; url: string }) {
  const src = favicon || guessedFavicon(url);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <Globe className="size-3.5 shrink-0" aria-hidden />;
  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      className="size-3.5 shrink-0 rounded-sm object-contain"
      onError={() => setFailed(true)}
    />
  );
}

function guessedFavicon(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return `${parsed.origin}/favicon.ico`;
  } catch {
    return "";
  }
}

function previewFromTab(tab: TabState): TabDropPreview | null {
  if (tab.private || !tab.url) return null;
  const title = tab.title.trim();
  return { title: title && title !== "New tab" ? title : siteHost(tab.url), url: tab.url };
}

function siteHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function watchTabDrag(
  event: ReactPointerEvent<HTMLButtonElement>,
  handlers: {
    onStart: () => void;
    onCancel: () => void;
    onFinish: (point: { x: number; y: number }) => void;
  },
) {
  if (event.button !== 0) return;
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  const move = (next: PointerEvent) => {
    if (moved || Math.hypot(next.clientX - startX, next.clientY - startY) < 4) return;
    moved = true;
    handlers.onStart();
  };
  const end = (next: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    if (!moved) return;
    handlers.onFinish({ x: next.clientX, y: next.clientY });
  };
  const cancel = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
    if (moved) handlers.onCancel();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", cancel);
}

function swallowNextClick() {
  const stop = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    window.removeEventListener("click", stop, true);
  };
  window.addEventListener("click", stop, true);
  window.setTimeout(() => window.removeEventListener("click", stop, true), 0);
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
            "group relative flex size-12 shrink-0 appearance-none items-center justify-center rounded-2xl border-0 bg-transparent text-foreground transition-[border-radius,background-color] hover:rounded-xl hover:bg-neutral-300",
            active && "rounded-xl bg-neutral-400 hover:bg-neutral-400",
          )}
        >
          <span
            className={cn(
              "pointer-events-none absolute top-1/2 -left-3 w-1 -translate-y-1/2 rounded-r-full bg-foreground transition-all",
              active ? "h-6 opacity-100" : "h-0 opacity-0 group-hover:h-4 group-hover:opacity-100",
            )}
          />
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
