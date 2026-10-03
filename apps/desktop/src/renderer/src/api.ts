import type { Community } from "@malo/core";
import type { CaptureOffer, CommunityDetail, FeedItem, IdentityResult, ProposedSource, RefreshResult, Settings, TabState } from "./types";

type Bridge = {
  state(): Promise<{ communities: Community[]; settings: Settings; feed: { items: FeedItem[]; digest: FeedItem[] } }>;
  feed(communityId: string | null): Promise<{ items: FeedItem[]; digest: FeedItem[] }>;
  community(id: string): Promise<CommunityDetail>;
  saveCommunity(input: unknown): Promise<Community>;
  deleteCommunity(id: string): Promise<void>;
  saveSource(input: unknown): Promise<void>;
  deleteSource(id: string): Promise<void>;
  acceptSuggestion(id: string): Promise<void>;
  dismissSuggestion(id: string): Promise<void>;
  refresh(id: string): Promise<RefreshResult>;
  propose(input: unknown): Promise<{ sources: ProposedSource[]; error: string | null }>;
  identity(name: string, hints: string): Promise<IdentityResult>;
  rewrite(id: string): Promise<{ taste: Community["taste"] | null; error: string | null }>;
  feedback(input: unknown): Promise<void>;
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
  newTab(isPrivate?: boolean): Promise<string>;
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
  onShortcut(callback: (action: string) => void): () => void;
};

export function malo(): Bridge {
  return window.malo;
}

declare global {
  interface Window {
    malo: Bridge;
  }
}
