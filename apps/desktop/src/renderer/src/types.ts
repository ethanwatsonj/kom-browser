import type { Community, CommunityType, Item, ItemKind, JobStatus } from "@malo/core";

export type CommunityView = "page" | "gallery";

export type TabDropPreview = {
  title: string;
  url: string;
};

export type FeedItem = Item & {
  communityName: string;
  communityType: CommunityType;
  communityEmoji: string;
  communityColor: Community["color"];
  liked: boolean;
};

export type Appearance = "light" | "dark" | "system";

export type Settings = {
  perRunUsd: string;
  monthlyUsd: string;
  spentThisMonth: number;
  location: string;
  modelProvider: string;
  modelName: string;
  appearance: Appearance;
  homeBackdrop: boolean;
  secrets: Record<string, boolean>;
  version: string;
};

export type TabState = {
  id: string;
  communityId: string | null;
  sourceCommunityId: string | null;
  title: string;
  url: string;
  favicon: string;
  private: boolean;
  loading: boolean;
  active: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
};

export type CaptureOffer = {
  url: string;
  title: string;
  description: string;
  privateWindow: boolean;
  communities: Community[];
};

export type CommunityDetail = {
  community: Community | null;
  sources: {
    id: string;
    communityId: string;
    kind: string;
    tier: number;
    label: string;
    config: Record<string, string>;
    health: "working" | "degraded" | "failing";
    confirmed: boolean;
    lastError: string | null;
  }[];
  suggestions: { id: string; url: string; label: string; reason: string }[];
  runs: { id: string; startedAt: string; itemsFound: number; costUsd: number; errors: string[]; stopped: boolean }[];
};

export type RefreshResult = {
  itemsFound: number;
  costUsd: number;
  errors: string[];
  stopped: boolean;
};

export type ProposedSource = {
  kind: string;
  label: string;
  config: Record<string, string>;
  reason: string;
};

export type IdentityResult = {
  nodes: { platform: string; url: string; label: string; confidence: number }[];
  sources: { kind: string; label: string; config: Record<string, string>; automate: boolean; note: string }[];
  error: string | null;
};

export const KIND_LABEL: Record<ItemKind, string> = {
  post: "Post",
  release: "Release",
  talk: "Talk",
  tweet: "Tweet",
  job: "Job",
  portfolio: "Portfolio",
  case_study: "Case study",
  article: "Article",
  event: "Event",
};

export const STATUS_LABEL: Record<JobStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  interested: "Interested",
};
