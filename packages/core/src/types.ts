import type { CommunityColor } from "./colors.ts";

export const COMMUNITY_TYPES = ["people", "project", "connecting"] as const;
export type CommunityType = (typeof COMMUNITY_TYPES)[number];

export const SCHEDULES = ["manual", "daily", "weekly"] as const;
export type Schedule = (typeof SCHEDULES)[number];

export const HEALTH = ["working", "degraded", "failing"] as const;
export type Health = (typeof HEALTH)[number];

export const ITEM_KINDS = [
  "post",
  "release",
  "talk",
  "tweet",
  "job",
  "portfolio",
  "case_study",
  "article",
  "event",
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const SOURCE_KINDS = [
  "rss",
  "search",
  "github",
  "greenhouse",
  "lever",
  "ashby",
  "ticketmaster",
  "bandsintown",
  "songkick",
  "jsonld",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const BLOCK_KINDS = ["text", "image", "website", "clip"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export const FEEDBACK_SIGNALS = ["like", "dislike", "save", "skip", "dwell"] as const;
export type FeedbackSignal = (typeof FEEDBACK_SIGNALS)[number];

export const JOB_STATUSES = ["saved", "applied", "interested"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const PLATFORMS = ["website", "blog", "substack", "github", "youtube", "x", "linkedin"] as const;
export type Platform = (typeof PLATFORMS)[number];

export type TasteProfile = {
  about: string;
  include: string[];
  exclude: string[];
  examples: string[];
};

export type Block = {
  id: string;
  communityId: string;
  position: number;
  kind: BlockKind;
  text: string;
  url: string;
  title: string;
};

export type Community = {
  id: string;
  name: string;
  emoji: string;
  color: CommunityColor;
  type: CommunityType;
  description: string;
  taste: TasteProfile;
  schedule: Schedule;
  captureEnabled: boolean;
  location: string | null;
  profileText: string | null;
  lastRunAt: string | null;
  createdAt: string;
};

export type Source = {
  id: string;
  communityId: string;
  kind: SourceKind;
  tier: 1 | 2 | 3 | 4;
  label: string;
  config: Record<string, string>;
  health: Health;
  confirmed: boolean;
  lastError: string | null;
};

export type Item = {
  id: string;
  communityId: string;
  url: string;
  title: string;
  summary: string;
  kind: ItemKind;
  sourceId: string | null;
  foundAt: string;
  score: number;
  status: JobStatus | null;
  eventDate: string | null;
  venue: string | null;
  price: string | null;
};

export type Feedback = {
  id: string;
  communityId: string;
  itemId: string | null;
  url: string;
  signal: FeedbackSignal;
  dwellMs: number | null;
  createdAt: string;
};

export type RunRecord = {
  id: string;
  communityId: string;
  startedAt: string;
  finishedAt: string;
  itemsFound: number;
  costUsd: number;
  errors: string[];
  stopped: boolean;
};

export type Suggestion = {
  id: string;
  communityId: string;
  url: string;
  label: string;
  reason: string;
  createdAt: string;
};

export type IdentityNode = {
  platform: Platform;
  url: string;
  label: string;
  confidence: number;
};

export type Candidate = {
  url: string;
  title: string;
  summary: string;
  kind: ItemKind;
  sourceId: string;
  eventDate: string | null;
  venue: string | null;
  price: string | null;
};

export type SearchHit = {
  url: string;
  title: string;
  snippet: string;
};

export type SearchOutcome = {
  hits: SearchHit[];
  note?: string;
};

export type SearchProvider = {
  id: string;
  search(query: string, limit: number): Promise<SearchOutcome>;
  findSimilar?(url: string, limit: number): Promise<SearchOutcome>;
};

export type ModelRequest = {
  system: string;
  user: string;
  maxTokens?: number;
  signal?: AbortSignal;
};

export type ModelResponse = {
  text: string;
  inputTokens: number;
  outputTokens: number;
};

export type LanguageModel = {
  id: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
};

export function defaultEmoji(type: CommunityType): string {
  if (type === "people") return "🧑";
  if (type === "project") return "✨";
  return "📍";
}

export function firstGrapheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)][0]?.segment ?? "";
}

export function kindsFor(type: CommunityType): ItemKind[] {
  if (type === "people") return ["post", "release", "talk", "tweet"];
  if (type === "project") return ["job", "portfolio", "case_study", "article"];
  return ["event"];
}

export function tierFor(kind: SourceKind): 1 | 2 {
  return kind === "jsonld" ? 2 : 1;
}

export function emptyTaste(): TasteProfile {
  return { about: "", include: [], exclude: [], examples: [] };
}
