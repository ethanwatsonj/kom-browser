import type { Block, BlockKind, Community, CommunityColor, CommunityType, PageLayout, PagePreview, Schedule, TasteProfile } from "@malo/core";
import type { CaptureOffer, CommunityDetail, FeedItem, IdentityResult, ProposedSource, RefreshResult, Settings, TabState } from "./types";

type Bridge = {
  state(): Promise<{ communities: Community[]; settings: Settings; feed: { items: FeedItem[]; digest: FeedItem[] } }>;
  feed(communityId: string | null): Promise<{ items: FeedItem[]; digest: FeedItem[] }>;
  community(id: string): Promise<CommunityDetail>;
  saveCommunity(input: unknown): Promise<Community>;
  deleteCommunity(id: string): Promise<void>;
  blocks(communityId: string): Promise<Block[]>;
  saveBlock(input: unknown): Promise<Block>;
  deleteBlock(id: string): Promise<void>;
  moveBlock(id: string, direction: "up" | "down"): Promise<Block[]>;
  layout(communityId: string): Promise<PageLayout | null>;
  saveLayout(input: { communityId: string; pinned: string[]; order: string[] }): Promise<PageLayout>;
  previewPage(url: string): Promise<PagePreview>;
  pickImage(): Promise<string | null>;
  saveSource(input: unknown): Promise<void>;
  deleteSource(id: string): Promise<void>;
  acceptSuggestion(id: string): Promise<void>;
  dismissSuggestion(id: string): Promise<void>;
  refresh(id: string): Promise<RefreshResult>;
  propose(input: unknown): Promise<{ sources: ProposedSource[]; error: string | null }>;
  identity(name: string, hints: string): Promise<IdentityResult>;
  feedback(input: unknown): Promise<void>;
  clearSkips(communityId: string): Promise<void>;
  setStatus(id: string, status: string | null): Promise<void>;
  captureAdd(input: unknown): Promise<void>;
  setSetting(key: string, value: string): Promise<Settings>;
  setSecret(name: string, value: string): Promise<Record<string, boolean>>;
  exportCommunity(id: string): Promise<boolean>;
  importCommunity(): Promise<string | null>;
  saveCalendar(itemId: string): Promise<boolean>;
  history(): Promise<{ id: string; url: string; title: string; visitedAt: string }[]>;
  clearHistory(): Promise<void>;
  downloads(): Promise<{ id: string; filename: string; path: string | null; state: string; createdAt: string }[]>;
  setTabCommunity(communityId: string | null): Promise<void>;
  newTab(isPrivate?: boolean, communityId?: string | null): Promise<string>;
  closeTab(id: string): Promise<void>;
  activateTab(id: string): Promise<void>;
  navigate(id: string, address: string, itemId?: string): Promise<void>;
  back(id: string): Promise<void>;
  forward(id: string): Promise<void>;
  reload(id: string): Promise<void>;
  find(id: string, text: string): Promise<void>;
  stopFind(id: string): Promise<void>;
  setBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void>;
  onTabs(callback: (tabs: TabState[]) => void): () => void;
  onFound(callback: (matches: number) => void): () => void;
  onCapture(callback: (offer: CaptureOffer | null) => void): () => void;
  onProfile(callback: (communityId: string) => void): () => void;
  onFeedItem(callback: (item: FeedItem) => void): () => void;
  onShortcut(callback: (action: string) => void): () => void;
};

const previewSettings: Settings = {
  perRunUsd: "2",
  monthlyUsd: "20",
  spentThisMonth: 0,
  location: "",
  modelProvider: "",
  modelName: "",
  appearance: "system",
  homeBackdrop: false,
  secrets: {},
  version: "preview",
};

const emptyFeed = { items: [] as FeedItem[], digest: [] as FeedItem[] };
const emptyPreview: PagePreview = {
  title: "",
  description: "",
  image: "",
  imageWidth: 0,
  imageHeight: 0,
  video: "",
  icon: "",
  site: "",
};
const emptyRefresh: RefreshResult = { itemsFound: 0, costUsd: 0, errors: [], stopped: false };
const emptyIdentity: IdentityResult = { nodes: [], sources: [], error: null };
const emptyTaste: TasteProfile = { about: "", include: [], exclude: [], examples: [] };

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function previewCommunity(input: unknown): Community {
  const data = record(input);
  const type = data.type === "people" || data.type === "connecting" ? data.type : "project";
  const schedule = data.schedule === "manual" || data.schedule === "weekly" ? data.schedule : "daily";
  const taste = record(data.taste);
  return {
    id: text(data.id, "preview"),
    name: text(data.name, "Preview"),
    emoji: text(data.emoji, "✦"),
    color: (text(data.color, "neutral") || "neutral") as CommunityColor,
    type: type as CommunityType,
    description: text(data.description),
    taste: {
      about: text(taste.about),
      include: Array.isArray(taste.include) ? taste.include.filter((entry): entry is string => typeof entry === "string") : emptyTaste.include,
      exclude: Array.isArray(taste.exclude) ? taste.exclude.filter((entry): entry is string => typeof entry === "string") : emptyTaste.exclude,
      examples: Array.isArray(taste.examples) ? taste.examples.filter((entry): entry is string => typeof entry === "string") : emptyTaste.examples,
    },
    schedule: schedule as Schedule,
    captureEnabled: data.captureEnabled === true,
    location: typeof data.location === "string" ? data.location : null,
    profileText: typeof data.profileText === "string" ? data.profileText : null,
    lastRunAt: null,
    createdAt: new Date().toISOString(),
  };
}

function previewBlock(input: unknown): Block {
  const data = record(input);
  return {
    id: text(data.id, `preview-${crypto.randomUUID()}`),
    communityId: text(data.communityId),
    position: 0,
    kind: (text(data.kind, "note") || "note") as BlockKind,
    text: text(data.text),
    url: text(data.url),
    title: text(data.title),
  };
}

function previewLayout(input: unknown): PageLayout {
  const data = record(input);
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
  return { pinned: strings(data.pinned), order: strings(data.order) };
}

// The Vite renderer is also opened in a normal browser, where Electron never
// injects window.malo. This stub keeps the shell from crashing on subscribe.
function previewBridge(): Bridge {
  const off = () => undefined;
  return {
    state: async () => ({ communities: [], settings: previewSettings, feed: emptyFeed }),
    feed: async () => emptyFeed,
    community: async () => ({ community: null, sources: [], suggestions: [], runs: [] }),
    saveCommunity: async (input) => previewCommunity(input),
    deleteCommunity: async () => undefined,
    blocks: async () => [],
    saveBlock: async (input) => previewBlock(input),
    deleteBlock: async () => undefined,
    moveBlock: async () => [],
    layout: async () => null,
    saveLayout: async (input) => previewLayout(input),
    previewPage: async () => emptyPreview,
    pickImage: async () => null,
    saveSource: async () => undefined,
    deleteSource: async () => undefined,
    acceptSuggestion: async () => undefined,
    dismissSuggestion: async () => undefined,
    refresh: async () => emptyRefresh,
    propose: async () => ({ sources: [], error: null }),
    identity: async () => emptyIdentity,
    feedback: async () => undefined,
    clearSkips: async () => undefined,
    setStatus: async () => undefined,
    captureAdd: async () => undefined,
    setSetting: async () => previewSettings,
    setSecret: async () => ({}),
    exportCommunity: async () => false,
    importCommunity: async () => null,
    saveCalendar: async () => false,
    history: async () => [],
    clearHistory: async () => undefined,
    downloads: async () => [],
    setTabCommunity: async () => undefined,
    newTab: async () => "preview-tab",
    closeTab: async () => undefined,
    activateTab: async () => undefined,
    navigate: async () => undefined,
    back: async () => undefined,
    forward: async () => undefined,
    reload: async () => undefined,
    find: async () => undefined,
    stopFind: async () => undefined,
    setBounds: async () => undefined,
    onTabs: () => off,
    onFound: () => off,
    onCapture: () => off,
    onProfile: () => off,
    onFeedItem: () => off,
    onShortcut: () => off,
  };
}

export function malo(): Bridge {
  return window.malo ?? previewBridge();
}

declare global {
  interface Window {
    malo: Bridge;
  }
}
