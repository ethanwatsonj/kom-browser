import { z } from "zod";
import { Budget, ESTIMATED_SEARCH_USD, usageCost, type CostRates } from "./cost.ts";
import { canonicalUrl, dedupeCandidates } from "./canonical.ts";
import { discoverFeedUrl, parseFeed } from "./parse-feed.ts";
import {
  parseAshby,
  parseGithubReleases,
  parseGreenhouse,
  parseJsonLd,
  parseLever,
} from "./parse-structured.ts";
import { notesFromBlocks } from "./blocks.ts";
import { communityProfile, plainProfile } from "./profile.ts";
import {
  identityPrompt,
  lookReplyPrompt,
  planChatPrompt,
  profilePrompt,
  proposeSourcesPrompt,
  recoverPageEditPrompt,
  scoreSystemPrompt,
  scoreUserPrompt,
  type ChatHistoryTurn,
} from "./prompts.ts";
import {
  extractPageFilterPhrase,
  formatPageInventory,
  pageEditFromCompactFilter,
  pageEditFromTitleFilter,
  parseCompactPageEditFilter,
  parsePageEditProposal,
  validatePageEdit,
  type PageEditProposal,
  type PageInventoryEntry,
} from "./page-edit.ts";
import { blurbFrom, headingFrom, postsFromProfile, socialProfiles, titleFrom, workLinks } from "./site-pages.ts";
import { isBakedSource, isTemplateCommunityName } from "./templates.ts";
import { isAutomationBlocked, isSensitiveUrl } from "./privacy.ts";
import {
  applyRelevanceScoreFloor,
  applyRoleMismatchCap,
  heuristicScore,
  isPublicJobBoardUrl,
  matchesCommunityRole,
  roleTokensFromCommunity,
  shouldEnforceCommunityRole,
} from "./taste.ts";
import { clip, parseJsonValue } from "./text.ts";
import {
  ITEM_KINDS,
  PLATFORMS,
  SOURCE_KINDS,
  kindsFor,
  type Block,
  type Candidate,
  type Community,
  type Health,
  type IdentityNode,
  type ItemKind,
  type LanguageModel,
  type SearchHit,
  type SearchProvider,
  type Source,
  type SourceKind,
} from "./types.ts";

const SAFE_SLUG = /^[\w.-]+$/;
const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/;
const JOB_BOARD_KINDS = new Set<SourceKind>(["greenhouse", "lever", "ashby"]);

export function jobBoardFromUrl(url: string): { kind: "greenhouse" | "lever" | "ashby"; board: string } | null {
  let hostname = "";
  let pathname = "";
  try {
    const parsed = new URL(url);
    hostname = parsed.hostname.toLowerCase();
    pathname = parsed.pathname;
  } catch {
    return null;
  }
  const parts = pathname.split("/").filter(Boolean);
  const board = parts[0] ?? "";
  if (!board || !SAFE_SLUG.test(board)) return null;
  if (hostname === "boards.greenhouse.io" || hostname === "job-boards.greenhouse.io" || hostname.endsWith(".greenhouse.io")) {
    if (board === "embed" || board === "v1") return null;
    return { kind: "greenhouse", board };
  }
  if (hostname === "jobs.lever.co" || hostname.endsWith(".lever.co")) {
    return { kind: "lever", board };
  }
  if (hostname === "jobs.ashbyhq.com" || hostname.endsWith(".ashbyhq.com")) {
    return { kind: "ashby", board };
  }
  return null;
}

/** True for board home pages (not an individual opening). */
export function isJobBoardIndexUrl(url: string): boolean {
  const board = jobBoardFromUrl(url);
  if (!board) return false;
  let parts: string[] = [];
  try {
    parts = new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return true;
  }
  if (board.kind === "greenhouse") return !(parts.length >= 3 && parts[1] === "jobs");
  return parts.length < 2;
}

function boardSlug(kind: "greenhouse" | "lever" | "ashby", config: Record<string, string>): string {
  const raw = (config.board || config.site || config.url || "").trim();
  if (SAFE_SLUG.test(raw)) return raw;
  const parsed = jobBoardFromUrl(raw);
  if (parsed && (parsed.kind === kind || JOB_BOARD_KINDS.has(kind))) return parsed.board;
  return "";
}

export type ScoredCandidate = Candidate & { score: number };

export type ConsideredCandidate = {
  url: string;
  title: string;
  summary: string;
  kind: ItemKind;
  score: number;
  accepted: boolean;
};

export type SourceUpdate = {
  id: string;
  health: Health;
  lastError: string | null;
};

export type SweepResult = {
  items: ScoredCandidate[];
  considered: ConsideredCandidate[];
  sourceUpdates: SourceUpdate[];
  costUsd: number;
  errors: string[];
  stopped: boolean;
};

const ACCEPT_SCORE = 0.3;
const RESCUE_MIN_SCORE = 0.22;
const RESCUE_FLOOR = 0.45;
const RESCUE_LIMIT = 3;
const CONSIDERED_LIMIT = 8;
/** Keep looks cheap: only a shortlist hits the model; the rest use heuristics. */
const SCORE_MODEL_LIMIT = 24;
const SCORE_BATCH_SIZE = 8;
const SCORE_MAX_TOKENS = 500;
const BOARD_EXPAND_LIMIT = 4;
const BOARD_CANDIDATE_LIMIT = 32;

export type ReadContext = {
  fetch: typeof fetch;
  search: SearchProvider | null;
};

export function sweepSources(community: Community, sources: Source[]): Source[] {
  const confirmed = sources.filter((source) => source.confirmed);
  if (isTemplateCommunityName(community.name)) return confirmed;
  return confirmed.filter((source) => !isBakedSource(source));
}

type ScoredRow = {
  url: string;
  title: string;
  summary: string;
  kind: string;
  score: number | null;
};

const proposedSchema = z.object({
  sources: z.array(
    z.object({
      kind: z.enum(SOURCE_KINDS),
      label: z.string(),
      url: z.string().optional().default(""),
      query: z.string().optional().default(""),
      reason: z.string().optional().default(""),
    }),
  ),
});

const identitySchema = z.object({
  nodes: z.array(
    z.object({
      platform: z.enum(PLATFORMS),
      url: z.string(),
      label: z.string(),
      confidence: z.number().min(0).max(1),
    }),
  ),
});

const profileSchema = z.object({
  profile: z.string().min(1),
});

const recommendationSchema = z
  .object({
    kind: z.enum(SOURCE_KINDS),
    label: z.string(),
    url: z.string().optional().default(""),
    query: z.string().optional().default(""),
    reason: z.string().optional().default(""),
  })
  .nullable()
  .optional();

function coerceLook(value: unknown): unknown {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true") return true;
    if (lower === "false") return false;
  }
  return value;
}

function softRecommendation(value: unknown): unknown {
  if (value == null) return null;
  const parsed = recommendationSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const chatPlanSchema = z.object({
  look: z.preprocess(coerceLook, z.boolean()),
  guidance: z.string().optional().default(""),
  message: z.preprocess((value) => (typeof value === "string" ? value : ""), z.string().default("")),
  recommendation: z.preprocess(softRecommendation, recommendationSchema),
  pageEdit: z.unknown().nullable().optional(),
});

const lookReplySchema = z.object({
  message: z.string().min(1),
  recommendation: recommendationSchema,
});

async function readBody(
  fetchImpl: typeof fetch,
  url: string,
  headers?: Record<string, string>,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const response = await fetchImpl(url, { headers });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    return { ok: true, text: await response.text() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Request failed" };
  }
}

function kindForSource(source: Source, community: Community): ItemKind {
  const allowed = kindsFor(community.type);
  if (source.kind === "github" && allowed.includes("release")) return "release";
  if ((source.kind === "greenhouse" || source.kind === "lever" || source.kind === "ashby") && allowed.includes("job")) {
    return "job";
  }
  if (
    (source.kind === "ticketmaster" || source.kind === "bandsintown" || source.kind === "songkick") &&
    allowed.includes("event")
  ) {
    return "event";
  }
  return allowed[0] ?? "article";
}

export type PageCue = {
  url: string;
  title: string;
  mark: "page" | "liked" | "skipped";
};

export function cuesFromPage(
  items: { url: string; title: string }[],
  feedback: { url: string; signal: string }[],
): PageCue[] {
  const liked = new Set(
    feedback.flatMap((entry) => (entry.signal === "like" || entry.signal === "save" ? [canonicalUrl(entry.url) ?? entry.url] : [])),
  );
  const skipped = new Set(feedback.flatMap((entry) => (entry.signal === "skip" ? [canonicalUrl(entry.url) ?? entry.url] : [])));
  const cues: PageCue[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const url = canonicalUrl(item.url);
    if (!url || seen.has(url) || skipped.has(url)) continue;
    seen.add(url);
    cues.push({ url, title: item.title.trim(), mark: liked.has(url) ? "liked" : "page" });
  }
  for (const url of skipped) {
    if (seen.has(url)) continue;
    seen.add(url);
    const item = items.find((row) => canonicalUrl(row.url) === url);
    cues.push({ url, title: item?.title.trim() ?? "", mark: "skipped" });
  }
  return cues;
}

function cueLines(cues: PageCue[], mark: PageCue["mark"], limit: number): string[] {
  return cues
    .filter((cue) => cue.mark === mark)
    .slice(0, limit)
    .map((cue) => [cue.title, cue.url].filter(Boolean).join(" "));
}

export function communitySearchText(community: Community, blocks: Block[], cues: PageCue[] = [], guidance = ""): string {
  const name = community.name.trim();
  const lines: string[] = [];
  if (name) lines.push(community.type === "people" ? `Name: "${name}"` : `Name: ${name}`);
  const written = communityProfile(community);
  const profile = clip(plainProfile(written), 500);
  if (profile) lines.push(`Community profile: ${profile}`);
  const focus = guidance.trim();
  if (focus) lines.push(`Focus this look: ${clip(focus, 400)}`);
  const lookFor = [...written.matchAll(/\*\*([^*]+)\*\*/g)]
    .map((match) => match[1].replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 5);
  if (lookFor.length > 0) lines.push(`Look for: ${lookFor.join("; ")}`);
  const include = community.taste.include.map((line) => line.trim()).filter(Boolean);
  if (include.length > 0) lines.push(`Include: ${include.join("; ")}`);
  const exclude = community.taste.exclude.map((line) => line.trim()).filter(Boolean);
  if (exclude.length > 0) lines.push(`Skip: ${exclude.join("; ")}`);
  const examples = community.taste.examples.map((line) => line.trim()).filter(Boolean);
  if (examples.length > 0) lines.push(`Examples: ${examples.join(" ")}`);
  const page = notesFromBlocks(blocks);
  if (page.length > 0) lines.push(`Page:\n${page.join("\n")}`);
  const onPage = cueLines(cues, "page", 8);
  if (onPage.length > 0) lines.push(`Already on the page:\n${onPage.join("\n")}`);
  const liked = cueLines(cues, "liked", 6);
  if (liked.length > 0) lines.push(`Liked:\n${liked.join("\n")}`);
  const skipped = cueLines(cues, "skipped", 6);
  if (skipped.length > 0) lines.push(`Skipped:\n${skipped.join("\n")}`);
  return lines.join("\n").slice(0, 1800);
}

/** Extra board-oriented searches for project spaces (role + ATS / career pages). */
export function projectListingQueries(community: Community, _hasSeeds = false): string[] {
  if (community.type !== "project") return [];
  const role = roleTokensFromCommunity(community).join(" ");
  const label = role || community.name.trim();
  if (!label) return [];
  const year = new Date().getFullYear();
  // One sharp query keeps Brave free-tier dogfood under budget; expandJobBoardUrls fills openings.
  return [
    `${label} (site:jobs.ashbyhq.com OR site:boards.greenhouse.io OR site:job-boards.greenhouse.io OR site:jobs.lever.co OR wellfound OR "work at a startup") (${year} OR hiring OR "job openings")`,
  ];
}

export function communitySiteUrls(blocks: Block[]): string[] {
  const found: string[] = [];
  for (const block of blocks) {
    if (block.kind !== "website" || !block.url.trim()) continue;
    const url = canonicalUrl(block.url);
    if (!url || found.includes(url)) continue;
    found.push(url);
    if (found.length >= 4) break;
  }
  return found;
}

export function communitySeedUrls(community: Community, blocks: Block[], cues: PageCue[] = []): string[] {
  const raw = [
    ...cues.flatMap((cue) => (cue.mark === "liked" || cue.mark === "page" ? [cue.url] : [])),
    ...blocks.flatMap((block) =>
      (block.kind === "website" || block.kind === "clip") && block.url.trim() ? [block.url] : [],
    ),
    ...community.taste.examples,
  ];
  const found: string[] = [];
  for (const entry of raw) {
    const url = canonicalUrl(entry);
    if (!url || found.includes(url)) continue;
    found.push(url);
    if (found.length >= 6) break;
  }
  return found;
}

export async function readSource(source: Source, community: Community, ctx: ReadContext): Promise<{
  candidates: Candidate[];
  health: Health;
  error: string | null;
}> {
  if (source.tier >= 3) {
    return { candidates: [], health: "failing", error: "This source is not automated." };
  }
  const kind = kindForSource(source, community);
  if (source.kind === "rss") {
    const url = source.config.url ?? "";
    if (!canonicalUrl(url)) return { candidates: [], health: "failing", error: "Feed URL is missing." };
    const body = await readBody(ctx.fetch, url, { "user-agent": "Kom/0.1" });
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    const candidates = parseFeed(body.text, source.id, kind);
    if (candidates.length === 0) return { candidates: [], health: "degraded", error: "Feed parsed with no items." };
    return { candidates, health: "working", error: null };
  }
  if (source.kind === "github") {
    const repo = source.config.repo ?? "";
    if (!GITHUB_REPO.test(repo)) return { candidates: [], health: "failing", error: "GitHub repo must look like owner/name." };
    const body = await readBody(ctx.fetch, `https://api.github.com/repos/${repo}/releases?per_page=5`, {
      accept: "application/vnd.github+json",
      "user-agent": "Kom/0.1",
    });
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    try {
      const candidates = parseGithubReleases(JSON.parse(body.text) as unknown, source.id);
      return candidates.length
        ? { candidates, health: "working", error: null }
        : { candidates, health: "degraded", error: "No releases." };
    } catch {
      return { candidates: [], health: "failing", error: "GitHub response was not JSON." };
    }
  }
  if (source.kind === "jsonld") {
    const url = source.config.url ?? "";
    if (!canonicalUrl(url)) return { candidates: [], health: "failing", error: "Page URL is missing." };
    const body = await readBody(ctx.fetch, url, { "user-agent": "Kom/0.1" });
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    const candidates = parseJsonLd(body.text.slice(0, 500_000), source.id, url);
    return candidates.length
      ? { candidates, health: "working", error: null }
      : { candidates, health: "degraded", error: "No JSON-LD articles or events." };
  }

  if (source.kind === "greenhouse" || source.kind === "lever" || source.kind === "ashby") {
    const board = boardSlug(source.kind, source.config);
    if (!board) return { candidates: [], health: "failing", error: "Board name is not valid." };
    const endpoint =
      source.kind === "greenhouse"
        ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs`
        : source.kind === "lever"
          ? `https://api.lever.co/v0/postings/${board}?mode=json`
          : `https://api.ashbyhq.com/posting-api/job-board/${board}`;
    const body = await readBody(ctx.fetch, endpoint, { "user-agent": "Kom/0.1" });
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    try {
      const json = JSON.parse(body.text) as unknown;
      const candidates =
        source.kind === "greenhouse"
          ? parseGreenhouse(json, source.id)
          : source.kind === "lever"
            ? parseLever(json, source.id)
            : parseAshby(json, source.id);
      return candidates.length
        ? { candidates, health: "working", error: null }
        : { candidates, health: "degraded", error: "No jobs." };
    } catch {
      return { candidates: [], health: "failing", error: "Job board response was not JSON." };
    }
  }

  if (source.kind === "ticketmaster" || source.kind === "bandsintown" || source.kind === "songkick") {
    return { candidates: [], health: "failing", error: "This source is no longer supported." };
  }
  return { candidates: [], health: "failing", error: "Unknown source." };
}

function keepCandidate(candidate: Candidate, existing: Set<string>): boolean {
  if (existing.has(candidate.url)) return false;
  if (isSensitiveUrl(candidate.url) || isAutomationBlocked(candidate.url)) return false;
  return true;
}

async function completeOnce(model: LanguageModel, system: string, user: string, maxTokens: number) {
  return model.complete({ system, user, maxTokens });
}

function hitsToCandidates(hits: SearchHit[], kind: ItemKind, sourceId: string): Candidate[] {
  return hits.flatMap((hit) => {
    const url = canonicalUrl(hit.url);
    if (!url) return [];
    return [
      {
        url,
        title: clip(hit.title || url, 180),
        summary: clip(hit.snippet, 500),
        kind,
        sourceId,
        eventDate: null,
        venue: null,
        price: null,
      } satisfies Candidate,
    ];
  });
}

function temporaryBoardSource(communityId: string, kind: "greenhouse" | "lever" | "ashby", board: string, url = ""): Source {
  return {
    id: `board:${kind}:${board}`,
    communityId,
    kind,
    tier: 1,
    label: board,
    config: {
      board,
      site: board,
      ...(url ? { url } : {}),
    },
    health: "working",
    confirmed: true,
    lastError: null,
  };
}

/** Pull individual openings from Greenhouse / Lever / Ashby board URLs found during a look. */
export async function expandJobBoardUrls(
  urls: string[],
  community: Community,
  ctx: ReadContext,
): Promise<Candidate[]> {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const entry of urls) {
    if (seen.size >= BOARD_EXPAND_LIMIT) break;
    const parsed = jobBoardFromUrl(entry);
    if (!parsed) continue;
    const key = `${parsed.kind}:${parsed.board}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const read = await readSource(temporaryBoardSource(community.id, parsed.kind, parsed.board, entry), community, ctx);
    candidates.push(...read.candidates);
  }
  return preferRoleCandidates(community, candidates).slice(0, BOARD_CANDIDATE_LIMIT);
}

function preferRoleCandidates(community: Community, candidates: Candidate[]): Candidate[] {
  return [...candidates].sort((a, b) => {
    const roleA = matchesCommunityRole(community, a.title, a.summary) ? 1 : 0;
    const roleB = matchesCommunityRole(community, b.title, b.summary) ? 1 : 0;
    if (roleA !== roleB) return roleB - roleA;
    return heuristicScore(community.taste, b.title, b.summary) - heuristicScore(community.taste, a.title, a.summary);
  });
}

const PAGE_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml",
};

async function fetchPage(fetchImpl: typeof fetch, url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: "follow", headers: PAGE_HEADERS });
    if (!response.ok) return null;
    const type = response.headers.get("content-type") ?? "";
    if (type && !type.includes("html") && !type.includes("text")) return null;
    return (await response.text())
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .slice(0, 200_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const SOCIAL_HOSTS = new Set([
  "facebook.com",
  "github.com",
  "instagram.com",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "youtu.be",
]);

function accountKind(url: string, tweetKind: ItemKind, pageKind: ItemKind): ItemKind {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (host === "x.com" || host === "twitter.com") return tweetKind;
  } catch {
    return pageKind;
  }
  return pageKind;
}

export function personSiteFromHits(community: Community, hits: SearchHit[]): string | null {
  if (community.type !== "people") return null;
  const tokens = community.name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
  if (tokens.length === 0) return null;
  let best: { url: string; rank: number } | null = null;
  for (const hit of hits) {
    const url = canonicalUrl(hit.url);
    if (!url || isSensitiveUrl(url) || isAutomationBlocked(url)) continue;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.pathname !== "/") continue;
    const host = parsed.hostname.replace(/^www\./, "");
    if (SOCIAL_HOSTS.has(host) || host.endsWith(".linkedin.com")) continue;
    const inHost = tokens.filter((token) => host.includes(token)).length;
    const hay = `${hit.title} ${hit.snippet}`.toLowerCase();
    const inTitle = tokens.filter((token) => hay.includes(token)).length;
    if (inHost === 0 || inTitle < tokens.length) continue;
    const rank = inHost * 2 + inTitle;
    if (!best || rank > best.rank) best = { url, rank };
  }
  return best?.url ?? null;
}

function sitesFromPage(community: Community, cues: PageCue[]): string[] {
  if (community.type !== "people") return [];
  const tokens = community.name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
  if (tokens.length === 0) return [];
  const found: string[] = [];
  const add = (value: string | null) => {
    if (!value || found.includes(value) || found.length >= 4) return;
    found.push(value);
  };
  for (const cue of cues) {
    if (cue.mark === "skipped") continue;
    const url = canonicalUrl(cue.url);
    if (!url || isSensitiveUrl(url) || isAutomationBlocked(url)) continue;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const host = parsed.hostname.replace(/^www\./, "");
    if (SOCIAL_HOSTS.has(host) || host.endsWith(".linkedin.com")) continue;
    if (!tokens.some((token) => host.includes(token))) continue;
    add(url);
    if (parsed.pathname !== "/") add(canonicalUrl(`${parsed.protocol}//${parsed.host}`));
  }
  return found;
}

async function readKnownSites(
  community: Community,
  blocks: Block[],
  fetchImpl: typeof fetch,
  extras: string[] = [],
): Promise<Candidate[]> {
  const sourceId = `site:${community.id}`;
  const allowed = kindsFor(community.type);
  const pageKind = (["case_study", "post"] as const).find((kind) => allowed.includes(kind)) ?? allowed[0] ?? "post";
  const tweetKind = allowed.includes("tweet") ? "tweet" : pageKind;
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  const profiles: string[] = [];
  const push = (url: string, title: string, summary: string, kind: ItemKind) => {
    const canonical = canonicalUrl(url);
    if (!canonical || seen.has(canonical)) return;
    if (isSensitiveUrl(canonical) || isAutomationBlocked(canonical)) return;
    seen.add(canonical);
    candidates.push({
      url: canonical,
      title: clip(title || canonical, 180),
      summary: clip(summary, 500),
      kind,
      sourceId,
      eventDate: null,
      venue: null,
      price: null,
    });
  };

  const sites = [...communitySiteUrls(blocks)];
  for (const extra of extras) {
    const url = canonicalUrl(extra);
    if (url && !sites.includes(url)) sites.push(url);
  }

  for (const site of sites) {
    const html = await fetchPage(fetchImpl, site);
    if (!html) continue;
    const siteTitle = titleFrom(html);
    for (const link of workLinks(html, site)) {
      const page = await fetchPage(fetchImpl, link.url);
      const heading = page ? headingFrom(page) : "";
      const title = heading && heading.toLowerCase() !== siteTitle.toLowerCase() ? heading : link.title || heading;
      push(link.url, title, page ? blurbFrom(page) : "", pageKind);
    }
    for (const profile of socialProfiles(html, site)) {
      if (!profiles.includes(profile)) profiles.push(profile);
    }
  }

  for (const profile of profiles.slice(0, 4)) {
    const html = await fetchPage(fetchImpl, profile);
    const kind = accountKind(profile, tweetKind, pageKind);
    push(profile, html ? titleFrom(html) : profile, html ? blurbFrom(html) : "", kind);
    if (!html || kind !== tweetKind) continue;
    for (const post of postsFromProfile(html, profile)) push(post.url, post.title, post.snippet, tweetKind);
  }
  return candidates;
}

async function readCommunityPage(
  community: Community,
  blocks: Block[],
  ctx: ReadContext,
  budget: Budget,
  cues: PageCue[] = [],
  guidance = "",
): Promise<{ candidates: Candidate[]; error: string | null }> {
  const query = communitySearchText(community, blocks, cues, guidance);
  const seeds = communitySeedUrls(community, blocks, cues);
  const linked = sitesFromPage(community, cues);
  const sites = await readKnownSites(community, blocks, ctx.fetch, linked);
  if (!query && seeds.length === 0 && sites.length === 0) return { candidates: [], error: null };
  if (!ctx.search) {
    return sites.length > 0
      ? { candidates: sites, error: null }
      : { candidates: [], error: "Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings." };
  }
  if (!budget.canSpend(ESTIMATED_SEARCH_USD)) {
    budget.stopped = sites.length === 0;
    return { candidates: sites, error: null };
  }
  const kind = kindsFor(community.type)[0] ?? "article";
  const sourceId = `page:${community.id}`;
  const candidates: Candidate[] = [];
  const seenHits: SearchHit[] = [];
  const searchNotes: string[] = [];
  const runSearch = async (searchQuery: string, limit: number) => {
    if (!budget.canSpend(ESTIMATED_SEARCH_USD)) {
      budget.stopped = true;
      return;
    }
    const outcome = await ctx.search!.search(searchQuery, limit);
    if (outcome.note) searchNotes.push(outcome.note);
    seenHits.push(...outcome.hits);
    const next = hitsToCandidates(outcome.hits, kind, sourceId);
    if (next.length > 0) budget.charge(ESTIMATED_SEARCH_USD);
    candidates.push(...next);
  };

  try {
    const boardQueries = projectListingQueries(community, seeds.length > 0);
    if (query) await runSearch(query, 8);
    // Cap board extras at one query for project looks (~1–3 Brave calls per look with similar).
    for (const extra of boardQueries.slice(0, community.type === "project" ? 1 : boardQueries.length)) {
      await runSearch(extra, 6);
    }
    const hasAtsBoard = candidates.some((row) => Boolean(jobBoardFromUrl(row.url)) || isPublicJobBoardUrl(row.url));
    // Skip similar-seed fan-out when ATS boards already landed — expansion covers openings.
    if (ctx.search.findSimilar && !(community.type === "project" && hasAtsBoard)) {
      const similarSeeds = community.type === "project" ? seeds.slice(0, 1) : seeds;
      for (const url of similarSeeds) {
        if (!budget.canSpend(ESTIMATED_SEARCH_USD)) {
          budget.stopped = true;
          break;
        }
        const outcome = await ctx.search.findSimilar(url, 6);
        if (outcome.note) searchNotes.push(outcome.note);
        seenHits.push(...outcome.hits);
        const next = hitsToCandidates(outcome.hits, kind, sourceId);
        if (next.length > 0) budget.charge(ESTIMATED_SEARCH_USD);
        candidates.push(...next);
      }
    }
    const home = personSiteFromHits(community, seenHits);
    const known = new Set([...communitySiteUrls(blocks), ...linked]);
    const followed = home && !known.has(home) ? await readKnownSites(community, [], ctx.fetch, [home]) : [];
    const found = [...sites, ...followed, ...candidates];
    const searched = Boolean(query) || seeds.length > 0 || boardQueries.length > 0;
    if (searched && found.length === 0) {
      const detail = searchNotes.find(Boolean);
      return {
        candidates: found,
        error: detail
          ? `Search found no pages for this community profile. ${detail}`
          : "Search found no pages for this community profile.",
      };
    }
    return { candidates: found, error: null };
  } catch (error) {
    if (
      (error instanceof Error && (error.name === "AbortError" || /aborted/i.test(error.message))) ||
      (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError")
    ) {
      throw error;
    }
    return { candidates: [...sites, ...candidates], error: error instanceof Error ? error.message : "Search failed" };
  }
}

export async function sweepCommunity(input: {
  community: Community;
  sources: Source[];
  blocks?: Block[];
  existingUrls: string[];
  model: LanguageModel | null;
  rates: CostRates;
  budget: Budget;
  ctx: ReadContext;
  cues?: PageCue[];
  guidance?: string;
  /** Minimum 0–1 score to suggest/accept. Defaults to ACCEPT_SCORE. */
  minAcceptScore?: number;
  onItem?: (item: ScoredCandidate) => void | Promise<void>;
}): Promise<SweepResult> {
  const errors: string[] = [];
  const sourceUpdates: SourceUpdate[] = [];
  const accepted: ScoredCandidate[] = [];
  const considered: ScoredCandidate[] = [];
  const existing = new Set(input.existingUrls.flatMap((url) => canonicalUrl(url) ?? []));
  const cues = input.cues ?? [];
  const guidance = input.guidance?.trim() ?? "";
  const acceptScore =
    typeof input.minAcceptScore === "number" && Number.isFinite(input.minAcceptScore)
      ? Math.min(1, Math.max(0, input.minAcceptScore))
      : ACCEPT_SCORE;

  const allowedKinds = kindsFor(input.community.type);

  async function accept(item: ScoredCandidate) {
    accepted.push(item);
    await input.onItem?.(item);
  }

  async function take(candidates: Candidate[]) {
    const fresh = dedupeCandidates(candidates).filter((candidate) => keepCandidate(candidate, existing));
    for (const candidate of fresh) existing.add(candidate.url);
    if (fresh.length === 0) return;
    await scoreAll(fresh, input.community, input.model, input.rates, input.budget, errors, cues, guidance, async (batch) => {
      for (const item of batch) {
        if (item.sourceId.startsWith("site:")) item.score = Math.max(item.score, 0.86);
        item.score = applyRelevanceScoreFloor(input.community, item);
        item.score = applyRoleMismatchCap(input.community, item);
        if (input.community.type === "project" && isPublicJobBoardUrl(item.url) && allowedKinds.includes("job")) {
          item.kind = "job";
        }
        considered.push(item);
        if (item.score < acceptScore) continue;
        if (input.community.type === "project" && isJobBoardIndexUrl(item.url)) continue;
        if (
          shouldEnforceCommunityRole(input.community, item)
          && !matchesCommunityRole(input.community, item.title, item.summary)
        ) {
          continue;
        }
        await accept(item);
      }
    });
  }

  const page = await readCommunityPage(input.community, input.blocks ?? [], input.ctx, input.budget, cues, guidance);
  const searchError = page.error;
  await take(page.candidates);

  if (input.community.type === "project") {
    const fromHits = await expandJobBoardUrls(
      page.candidates.map((candidate) => candidate.url),
      input.community,
      input.ctx,
    );
    await take(fromHits);
  }

  for (const source of input.sources.filter((entry) => entry.confirmed && entry.kind !== "search")) {
    const read = await readSource(source, input.community, input.ctx);
    sourceUpdates.push({ id: source.id, health: read.health, lastError: read.error });
    if (read.error && read.health === "failing") errors.push(`${source.label}: ${read.error}`);
    await take(read.candidates);
  }

  if (input.community.type === "project" && accepted.length === 0 && input.model && input.budget.canSpend(0.02)) {
    const proposed = await proposeSources(input.community, input.model);
    input.budget.charge(0.02);
    const seenBoards = new Set<string>();
    for (const entry of proposed.filter((row) => JOB_BOARD_KINDS.has(row.kind)).slice(0, 3)) {
      const kind = entry.kind as "greenhouse" | "lever" | "ashby";
      const board = boardSlug(kind, entry.config);
      if (!board || seenBoards.has(`${kind}:${board}`)) continue;
      seenBoards.add(`${kind}:${board}`);
      const read = await readSource(
        temporaryBoardSource(input.community.id, kind, board, entry.config.url ?? ""),
        input.community,
        input.ctx,
      );
      await take(read.candidates);
    }
  }

  if (accepted.length === 0 && considered.length > 0 && acceptScore <= RESCUE_FLOOR) {
    const rescued = [...considered]
      .sort((a, b) => b.score - a.score)
      .filter((item) => item.score >= RESCUE_MIN_SCORE)
      .filter((item) =>
        input.community.type !== "project" || item.kind === "job" || isPublicJobBoardUrl(item.url),
      )
      .filter((item) => input.community.type !== "project" || !isJobBoardIndexUrl(item.url))
      .filter(
        (item) =>
          !shouldEnforceCommunityRole(input.community, item)
          || matchesCommunityRole(input.community, item.title, item.summary),
      )
      .slice(0, RESCUE_LIMIT);
    for (const item of rescued) {
      item.score = Math.max(item.score, Math.max(RESCUE_FLOOR, acceptScore));
      await accept(item);
    }
  }

  if (accepted.length === 0 && searchError) errors.push(searchError);

  if (accepted.length === 0 && considered.length > 0) {
    errors.push(
      `Found ${considered.length} page${considered.length === 1 ? "" : "s"}; none scored high enough for this space.`,
    );
  }

  accepted.sort((a, b) => b.score - a.score);
  const acceptedUrls = new Set(accepted.map((item) => item.url));
  const consideredOut = [...considered]
    .sort((a, b) => b.score - a.score)
    .slice(0, CONSIDERED_LIMIT)
    .map((item) => ({
      url: item.url,
      title: item.title,
      summary: item.summary,
      kind: item.kind,
      score: Number(item.score.toFixed(2)),
      accepted: acceptedUrls.has(item.url),
    }));
  return {
    items: accepted,
    considered: consideredOut,
    sourceUpdates,
    costUsd: Number(input.budget.spent.toFixed(4)),
    errors,
    stopped: input.budget.stopped,
  };
}

function isItemKind(value: string): value is ItemKind {
  return (ITEM_KINDS as readonly string[]).includes(value);
}

function jsonObject(text: string): unknown | null {
  const direct = parseJsonValue(text);
  if (direct) return direct;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return parseJsonValue(text.slice(start, end + 1));
}

function scoreOf(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) return null;
  const scaled = number > 1 && number <= 100 ? number / 100 : number;
  if (scaled < 0 || scaled > 1) return null;
  return scaled;
}

function parseScoredBatch(text: string): ScoredRow[] | null {
  const value = jsonObject(text);
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as { items?: unknown; results?: unknown }) : null;
  const list = Array.isArray(value) ? value : record?.items ?? record?.results;
  if (!Array.isArray(list)) return null;
  const items = list.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as { url?: unknown; title?: unknown; summary?: unknown; kind?: unknown; score?: unknown };
    if (typeof row.url !== "string" || !row.url.trim()) return [];
    return [{
      url: row.url,
      title: typeof row.title === "string" ? row.title : "",
      summary: typeof row.summary === "string" ? row.summary : "",
      kind: typeof row.kind === "string" ? row.kind : "",
      score: scoreOf(row.score),
    }];
  });
  return items.length > 0 ? items : null;
}

function cueGuidance(cues: PageCue[], focus = ""): string {
  const onPage = cueLines(cues, "page", 6);
  const liked = cueLines(cues, "liked", 6);
  const skipped = cueLines(cues, "skipped", 6);
  return [
    focus.trim() ? `Focus this look: ${clip(focus.trim(), 400)}` : "",
    onPage.length > 0 ? `Already on the page: ${onPage.join("; ")}` : "",
    liked.length > 0 ? `Liked: ${liked.join("; ")}` : "",
    skipped.length > 0 ? `Skipped: ${skipped.join("; ")}. Score more of the same at 0.3 or below.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function scoreAll(
  candidates: Candidate[],
  community: Community,
  model: LanguageModel | null,
  rates: CostRates,
  budget: Budget,
  errors: string[],
  cues: PageCue[] = [],
  focus = "",
  onBatch?: (items: ScoredCandidate[]) => Promise<void> | void,
): Promise<ScoredCandidate[]> {
  const scored: ScoredCandidate[] = [];
  const publish = async (batch: ScoredCandidate[]) => {
    if (batch.length === 0) return;
    scored.push(...batch);
    await onBatch?.(batch);
  };
  const withHeuristic = (rows: Candidate[]) =>
    rows.map((candidate) => ({
      ...candidate,
      score: heuristicScore(community.taste, candidate.title, candidate.summary),
    }));
  if (!model) {
    await publish(withHeuristic(candidates));
    return scored.sort((a, b) => b.score - a.score);
  }
  const ranked = preferRoleCandidates(community, candidates);
  const forModel = ranked.slice(0, SCORE_MODEL_LIMIT);
  const heuristicOnly = ranked.slice(SCORE_MODEL_LIMIT);
  const allowed = new Set(kindsFor(community.type));
  const guidance = cueGuidance(cues, focus);
  const system = guidance ? `${scoreSystemPrompt(community)}\n${guidance}` : scoreSystemPrompt(community);
  for (let index = 0; index < forModel.length; index += SCORE_BATCH_SIZE) {
    if (!budget.canSpend(0.01)) {
      budget.stopped = true;
      await publish(withHeuristic(forModel.slice(index)));
      break;
    }
    const batch = forModel.slice(index, index + SCORE_BATCH_SIZE);
    const user = scoreUserPrompt(batch, allowed.values().next().value ?? "article");
    const response = await completeOnce(model, system, user, SCORE_MAX_TOKENS);
    budget.charge(usageCost(response.inputTokens, response.outputTokens, rates));
    const parsed = parseScoredBatch(response.text);
    const byUrl = new Map<string, ScoredRow>();
    if (parsed) {
      for (const item of parsed) {
        const url = canonicalUrl(item.url);
        if (url) byUrl.set(url, item);
      }
    } else {
      errors.push("A scoring batch did not match the schema.");
    }
    const batchScored: ScoredCandidate[] = [];
    for (const candidate of batch) {
      const match = byUrl.get(candidate.url);
      if (!match || match.score === null) {
        batchScored.push({
          ...candidate,
          score: heuristicScore(community.taste, candidate.title, candidate.summary),
        });
        continue;
      }
      const kind = isItemKind(match.kind) && allowed.has(match.kind) ? match.kind : candidate.kind;
      batchScored.push({
        ...candidate,
        title: clip(match.title || candidate.title, 180),
        summary: clip(match.summary || candidate.summary, 500),
        kind,
        score: match.score,
      });
    }
    await publish(batchScored);
  }
  if (heuristicOnly.length > 0) await publish(withHeuristic(heuristicOnly));
  return scored.sort((a, b) => b.score - a.score);
}

export type ProposedSource = {
  kind: SourceKind;
  label: string;
  config: Record<string, string>;
  reason: string;
};

export type ChatPlan = {
  look: boolean;
  guidance: string;
  message: string;
  recommendation: ProposedSource | null;
  pageEdit: PageEditProposal | null;
};

export type LookReply = {
  message: string;
  recommendation: ProposedSource | null;
};

function proposedFromRow(source: {
  kind: SourceKind;
  label: string;
  url?: string;
  query?: string;
  reason?: string;
}): ProposedSource | null {
  if (source.kind === "search" || source.kind === "ticketmaster" || source.kind === "bandsintown" || source.kind === "songkick") {
    return null;
  }
  const config: Record<string, string> = {};
  const url = source.url?.trim() ?? "";
  const query = source.query?.trim() ?? "";
  if (url) config.url = url;
  if (query) config.query = query;
  if (source.kind === "github" && url.includes("github.com")) {
    const repo = url.match(/github\.com\/([\w.-]+\/[\w.-]+)/)?.[1];
    if (repo) config.repo = repo;
  }
  if (source.kind === "greenhouse" || source.kind === "lever" || source.kind === "ashby") {
    const parsed = url ? jobBoardFromUrl(url) : null;
    const slug = parsed?.board || (SAFE_SLUG.test(url) ? url : "");
    if (slug) {
      config.board = slug;
      if (source.kind === "lever") config.site = slug;
    }
  }
  if (!config.url && !config.repo && !config.board && !config.site && !config.query) return null;
  return { kind: source.kind, label: source.label || source.kind, config, reason: source.reason ?? "" };
}

export async function proposeSources(community: Community, model: LanguageModel): Promise<ProposedSource[]> {
  const prompt = proposeSourcesPrompt(community);
  const response = await model.complete({ ...prompt, maxTokens: 900 });
  const parsed = proposedSchema.safeParse(parseJsonValue(response.text));
  if (!parsed.success) return [];
  return parsed.data.sources.slice(0, 8).flatMap((source) => {
    const next = proposedFromRow(source);
    return next ? [next] : [];
  });
}

const PAGE_EDIT_INTENT =
  /\b(remove|delete|clear|dismiss|drop|filter\s+out|keep\s+only|that\s+don'?t|that\s+doesn'?t|that\s+aren'?t|that\s+isn'?t)\b/i;

const LOOK_INTENT =
  /\b(find|search|look\s+for|look\s+again|retry|more\s+(jobs|roles|listings|finds|items|pages)|another\s+look)\b/i;

export function looksLikePageEditIntent(message: string): boolean {
  return PAGE_EDIT_INTENT.test(message.trim());
}

export function looksLikeLookIntent(message: string): boolean {
  const text = message.trim();
  if (!text || looksLikePageEditIntent(text)) return false;
  return LOOK_INTENT.test(text);
}

function planChatMaxTokens(inventorySize: number): number {
  if (inventorySize <= 10) return 1200;
  if (inventorySize <= 40) return 2000;
  return 2800;
}

const PAGE_EDIT_FAIL_PLAN: ChatPlan = {
  look: false,
  guidance: "",
  message: "I couldn't prepare those board changes. Try again, or name specific entries to remove.",
  recommendation: null,
  pageEdit: null,
};

function pageEditPlanFromLocalFilter(
  community: Community,
  message: string,
  inventory: PageInventoryEntry[],
): ChatPlan | null {
  const phrase = extractPageFilterPhrase(message, community.name);
  const pageEdit = pageEditFromTitleFilter(phrase, inventory);
  if (!pageEdit) return null;
  return {
    look: false,
    guidance: "",
    message: `I'll remove listings that aren't ${phrase}.`,
    recommendation: null,
    pageEdit,
  };
}

async function recoverPageEditPlan(
  community: Community,
  message: string,
  model: LanguageModel,
  inventory: PageInventoryEntry[],
): Promise<ChatPlan | null> {
  const prompt = recoverPageEditPrompt(community, message, formatPageInventory(inventory));
  const response = await model.complete({ ...prompt, maxTokens: 1200 });
  const raw = jsonObject(response.text) ?? parseJsonValue(response.text);
  const filter = parseCompactPageEditFilter(raw);
  if (filter) {
    const pageEdit = pageEditFromCompactFilter(filter, inventory);
    if (pageEdit) {
      return {
        look: false,
        guidance: "",
        message: filter.message || pageEdit.summary || "I'll update the board.",
        recommendation: null,
        pageEdit,
      };
    }
  }
  return pageEditPlanFromLocalFilter(community, message, inventory);
}

export async function planChatTurn(
  community: Community,
  history: ChatHistoryTurn[],
  message: string,
  model: LanguageModel,
  inventory: PageInventoryEntry[] = [],
): Promise<ChatPlan> {
  const prompt = planChatPrompt(community, history, message, formatPageInventory(inventory));
  const response = await model.complete({ ...prompt, maxTokens: planChatMaxTokens(inventory.length) });
  const parsed = chatPlanSchema.safeParse(jsonObject(response.text) ?? parseJsonValue(response.text));
  const needsRecovery = looksLikePageEditIntent(message) && inventory.length > 0;
  if (!parsed.success) {
    if (needsRecovery) {
      return (await recoverPageEditPlan(community, message, model, inventory)) ?? PAGE_EDIT_FAIL_PLAN;
    }
    return {
      look: true,
      guidance: message.trim(),
      message: "I'll look again with that in mind.",
      recommendation: null,
      pageEdit: null,
    };
  }
  let pageEdit = validatePageEdit(parsePageEditProposal(parsed.data.pageEdit), inventory);
  if (!pageEdit && needsRecovery) {
    const recovered = await recoverPageEditPlan(community, message, model, inventory);
    if (recovered) return recovered;
    return PAGE_EDIT_FAIL_PLAN;
  }
  // Models sometimes refuse a retry after stale "Google overloaded" chat history.
  const look = pageEdit ? false : parsed.data.look || looksLikeLookIntent(message);
  return {
    look,
    guidance: parsed.data.guidance.trim() || message.trim(),
    message: look
      ? parsed.data.message.trim() || "I'll look again with that in mind."
      : parsed.data.message.trim() || pageEdit?.summary || "Done.",
    recommendation: parsed.data.recommendation ? proposedFromRow(parsed.data.recommendation) : null,
    pageEdit,
  };
}

export async function replyAfterLook(
  community: Community,
  input: {
    itemsFound: number;
    titles: string[];
    considered?: ConsideredCandidate[];
    errors: string[];
    stopped: boolean;
    guidance: string;
    history: ChatHistoryTurn[];
    userMessage: string;
    suggestOnly?: boolean;
  },
  model: LanguageModel,
): Promise<LookReply> {
  const prompt = lookReplyPrompt(community, input);
  const response = await model.complete({ ...prompt, maxTokens: 700 });
  const parsed = lookReplySchema.safeParse(jsonObject(response.text) ?? parseJsonValue(response.text));
  const suggestOnly = input.suggestOnly === true;
  if (!parsed.success) {
    return { message: fallbackLookMessage(input.itemsFound, input.errors, input.stopped, suggestOnly), recommendation: null };
  }
  return {
    message: parsed.data.message.trim() || fallbackLookMessage(input.itemsFound, input.errors, input.stopped, suggestOnly),
    recommendation: parsed.data.recommendation ? proposedFromRow(parsed.data.recommendation) : null,
  };
}

export function fallbackLookMessage(itemsFound: number, errors: string[], stopped: boolean, suggestOnly = false): string {
  if (stopped && itemsFound === 0) return "I stopped at the cost cap before finding anything new. Say what to prioritize and I can try again.";
  if (itemsFound === 0) {
    const detail = errors.find(Boolean);
    if (detail && /overloaded|rate-?limited|returned 429|returned 503/i.test(detail)) {
      return "Search was overloaded, so this look ended without new finds. Try again in a moment, or narrow by company, seniority, or role.";
    }
    return detail
      ? `I looked and nothing new fit. ${detail} Tell me how to narrow or widen the next look.`
      : "I looked and nothing new fit this space. Tell me what to lean toward or leave out next.";
  }
  if (suggestOnly) {
    if (itemsFound === 1) return "I found 1 suggestion below. Add it to the board, dismiss it, or tell me how to tailor the next look.";
    return `I found ${itemsFound} suggestions below. Add the ones you want, dismiss the rest, or tell me how to tailor the next look.`;
  }
  if (itemsFound === 1) return "I found 1 new item and added it to the space. Want me to look for a different angle?";
  return `I found ${itemsFound} new items and added them to the space. Want me to look for a different angle?`;
}

export async function proposeIdentity(name: string, hints: string, model: LanguageModel): Promise<IdentityNode[]> {
  const prompt = identityPrompt(name, hints);
  const response = await model.complete({ ...prompt, maxTokens: 900 });
  const parsed = identitySchema.safeParse(parseJsonValue(response.text));
  if (!parsed.success) return [];
  return parsed.data.nodes.flatMap((node) => {
    const url = canonicalUrl(node.url);
    if (!url) return [];
    return [{ ...node, url, label: node.label || name }];
  });
}

export async function writeCommunityProfile(
  community: Community,
  blocks: Block[],
  model: LanguageModel,
): Promise<string | null> {
  if (!notesFromBlocks(blocks).length) return null;
  const prompt = profilePrompt(community, blocks);
  const response = await model.complete({ ...prompt, maxTokens: 500 });
  const parsed = profileSchema.safeParse(parseJsonValue(response.text));
  if (!parsed.success) return null;
  const profile = parsed.data.profile.trim().slice(0, 2_000);
  return profile || null;
}

export async function discoverFeed(pageUrl: string, fetchImpl: typeof fetch): Promise<string | null> {
  const body = await readBody(fetchImpl, pageUrl, { "user-agent": "Kom/0.1" });
  if (!body.ok) return null;
  return discoverFeedUrl(body.text, pageUrl);
}
