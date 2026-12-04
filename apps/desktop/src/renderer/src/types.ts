import type { Community, CommunityType, Item, ItemKind, JobStatus } from "@kom/core";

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
  kernelEnabled: boolean;
  ttsEnabled: boolean;
  ttsVoice: string;
  chatConfidence: 1 | 2 | 3 | 4 | 5;
  secrets: Record<string, boolean>;
  version: string;
};

export type TtsVoice = {
  id: string;
  label: string;
};

export type SpeakResult = {
  audioBase64: string;
  mimeType: string;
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

export type ConsideredResult = {
  url: string;
  title: string;
  summary: string;
  kind: string;
  score: number;
  accepted: boolean;
  status?: "pending" | "added" | "dismissed";
};

export type RefreshResult = {
  itemsFound: number;
  costUsd: number;
  errors: string[];
  stopped: boolean;
  titles?: string[];
  considered?: ConsideredResult[];
};

export type ProposedSource = {
  kind: string;
  label: string;
  config: Record<string, string>;
  reason: string;
};

export type ChatRecommendation = ProposedSource & { id: string };

export type PageEditOp =
  | { action: "remove"; target: "block" | "item"; id: string }
  | {
      action: "edit";
      target: "block";
      id: string;
      kind?: string;
      text?: string;
      url?: string;
      title?: string;
    }
  | { action: "edit"; target: "item"; id: string; title?: string; summary?: string }
  | { action: "add"; target: "block"; kind: string; text?: string; url?: string; title?: string }
  | { action: "add"; target: "item"; url: string; title?: string; summary?: string; kind?: string };

export type ChatPageEdit = {
  summary: string;
  ops: PageEditOp[];
  labels: string[];
  status?: "pending" | "applied" | "dismissed";
};

export type ChatTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  recommendation?: ChatRecommendation | null;
  looked?: boolean;
  itemsFound?: number;
  considered?: ConsideredResult[];
  pageEdit?: ChatPageEdit | null;
  thinking?: string[];
};

export type ChatProgress = {
  communityId: string;
  step: string;
};

export type ChatResult = {
  message: string;
  looked: boolean;
  itemsFound: number;
  costUsd: number;
  errors: string[];
  stopped: boolean;
  recommendation: ChatRecommendation | null;
  considered: ConsideredResult[];
  pageEdit: ChatPageEdit | null;
  thinking?: string[];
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
