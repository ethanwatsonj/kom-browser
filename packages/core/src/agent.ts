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
import { identityPrompt, profilePrompt, proposeSourcesPrompt, scoreSystemPrompt, scoreUserPrompt } from "./prompts.ts";
import { blurbFrom, headingFrom, postsFromProfile, socialProfiles, titleFrom, workLinks } from "./site-pages.ts";
import { isBakedSource, isTemplateCommunityName } from "./templates.ts";
import { isAutomationBlocked, isSensitiveUrl } from "./privacy.ts";
import { heuristicScore } from "./taste.ts";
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

export type ScoredCandidate = Candidate & { score: number };

export type SourceUpdate = {
  id: string;
  health: Health;
  lastError: string | null;
};

export type SweepResult = {
  items: ScoredCandidate[];
  sourceUpdates: SourceUpdate[];
  costUsd: number;
  errors: string[];
  stopped: boolean;
};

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

export function communitySearchText(community: Community, blocks: Block[], cues: PageCue[] = []): string {
  const name = community.name.trim();
  const lines: string[] = [];
  if (name) lines.push(community.type === "people" ? `Name: "${name}"` : `Name: ${name}`);
  const written = communityProfile(community);
  const profile = clip(plainProfile(written), 500);
  if (profile) lines.push(`Community profile: ${profile}`);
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
    const board = source.config.board || source.config.site || "";
    if (!SAFE_SLUG.test(board)) return { candidates: [], health: "failing", error: "Board name is not valid." };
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
): Promise<{ candidates: Candidate[]; error: string | null }> {
  const query = communitySearchText(community, blocks, cues);
  const seeds = communitySeedUrls(community, blocks, cues);
  const linked = sitesFromPage(community, cues);
  const sites = await readKnownSites(community, blocks, ctx.fetch, linked);
  if (!query && seeds.length === 0 && sites.length === 0) return { candidates: [], error: null };
  if (!ctx.search) {
    return sites.length > 0
      ? { candidates: sites, error: null }
      : { candidates: [], error: "Add an Anthropic, ChatGPT, or Google key in Settings." };
  }
  if (!budget.canSpend(ESTIMATED_SEARCH_USD)) {
    budget.stopped = sites.length === 0;
    return { candidates: sites, error: null };
  }
  const kind = kindsFor(community.type)[0] ?? "article";
  const sourceId = `page:${community.id}`;
  const candidates: Candidate[] = [];
  const seenHits: SearchHit[] = [];
  try {
    if (query) {
      const hits = await ctx.search.search(query, 8);
      seenHits.push(...hits);
      const next = hitsToCandidates(hits, kind, sourceId);
      if (next.length > 0) budget.charge(ESTIMATED_SEARCH_USD);
      candidates.push(...next);
    }
    if (ctx.search.findSimilar) {
      for (const url of seeds) {
        if (!budget.canSpend(ESTIMATED_SEARCH_USD)) {
          budget.stopped = true;
          break;
        }
        const hits = await ctx.search.findSimilar(url, 6);
        seenHits.push(...hits);
        const next = hitsToCandidates(hits, kind, sourceId);
        if (next.length > 0) budget.charge(ESTIMATED_SEARCH_USD);
        candidates.push(...next);
      }
    }
    const home = personSiteFromHits(community, seenHits);
    const known = new Set([...communitySiteUrls(blocks), ...linked]);
    const followed = home && !known.has(home) ? await readKnownSites(community, [], ctx.fetch, [home]) : [];
    return { candidates: [...sites, ...followed, ...candidates], error: null };
  } catch (error) {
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
  onItem?: (item: ScoredCandidate) => void | Promise<void>;
}): Promise<SweepResult> {
  const errors: string[] = [];
  const sourceUpdates: SourceUpdate[] = [];
  const accepted: ScoredCandidate[] = [];
  const existing = new Set(input.existingUrls.flatMap((url) => canonicalUrl(url) ?? []));
  const cues = input.cues ?? [];

  async function take(candidates: Candidate[]) {
    const fresh = dedupeCandidates(candidates).filter((candidate) => keepCandidate(candidate, existing));
    for (const candidate of fresh) existing.add(candidate.url);
    if (fresh.length === 0) return;
    await scoreAll(fresh, input.community, input.model, input.rates, input.budget, errors, cues, async (batch) => {
      for (const item of batch) {
        if (item.sourceId.startsWith("site:")) item.score = Math.max(item.score, 0.86);
        if (item.score <= 0.3) continue;
        accepted.push(item);
        await input.onItem?.(item);
      }
    });
  }

  const page = await readCommunityPage(input.community, input.blocks ?? [], input.ctx, input.budget, cues);
  if (page.error) errors.push(page.error);
  await take(page.candidates);

  for (const source of input.sources.filter((entry) => entry.confirmed && entry.kind !== "search")) {
    const read = await readSource(source, input.community, input.ctx);
    sourceUpdates.push({ id: source.id, health: read.health, lastError: read.error });
    if (read.error && read.health === "failing") errors.push(`${source.label}: ${read.error}`);
    await take(read.candidates);
  }

  accepted.sort((a, b) => b.score - a.score);
  return {
    items: accepted,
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

function cueGuidance(cues: PageCue[]): string {
  const onPage = cueLines(cues, "page", 6);
  const liked = cueLines(cues, "liked", 6);
  const skipped = cueLines(cues, "skipped", 6);
  return [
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
  onBatch?: (items: ScoredCandidate[]) => Promise<void> | void,
): Promise<ScoredCandidate[]> {
  const scored: ScoredCandidate[] = [];
  const publish = async (batch: ScoredCandidate[]) => {
    if (batch.length === 0) return;
    scored.push(...batch);
    await onBatch?.(batch);
  };
  if (!model) {
    await publish(
      candidates.map((candidate) => ({
        ...candidate,
        score: heuristicScore(community.taste, candidate.title, candidate.summary),
      })),
    );
    return scored.sort((a, b) => b.score - a.score);
  }
  const allowed = new Set(kindsFor(community.type));
  const guidance = cueGuidance(cues);
  const system = guidance ? `${scoreSystemPrompt(community)}\n${guidance}` : scoreSystemPrompt(community);
  for (let index = 0; index < candidates.length; index += 8) {
    if (!budget.canSpend(0.02)) {
      budget.stopped = true;
      await publish(
        candidates.slice(index).map((candidate) => ({
          ...candidate,
          score: heuristicScore(community.taste, candidate.title, candidate.summary),
        })),
      );
      break;
    }
    const batch = candidates.slice(index, index + 8);
    const user = scoreUserPrompt(batch, allowed.values().next().value ?? "article");
    let response = await completeOnce(model, system, user, 1200);
    budget.charge(usageCost(response.inputTokens, response.outputTokens, rates));
    let parsed = parseScoredBatch(response.text);
    if (!parsed && budget.canSpend(0.02)) {
      response = await completeOnce(model, system, user, 1200);
      budget.charge(usageCost(response.inputTokens, response.outputTokens, rates));
      parsed = parseScoredBatch(response.text);
    }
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
  return scored.sort((a, b) => b.score - a.score);
}

export type ProposedSource = {
  kind: SourceKind;
  label: string;
  config: Record<string, string>;
  reason: string;
};

export async function proposeSources(community: Community, model: LanguageModel): Promise<ProposedSource[]> {
  const prompt = proposeSourcesPrompt(community);
  const response = await model.complete({ ...prompt, maxTokens: 900 });
  const parsed = proposedSchema.safeParse(parseJsonValue(response.text));
  if (!parsed.success) return [];
  return parsed.data.sources.slice(0, 8).flatMap((source) => {
    const config: Record<string, string> = {};
    if (source.url) config.url = source.url;
    if (source.query) config.query = source.query;
    if (source.kind === "github" && source.url.includes("github.com")) {
      const repo = source.url.match(/github\.com\/([\w.-]+\/[\w.-]+)/)?.[1];
      if (repo) config.repo = repo;
    }
    if ((source.kind === "greenhouse" || source.kind === "ashby") && source.url) config.board = source.url;
    if (source.kind === "lever" && source.url) config.site = source.url;
    if (source.kind === "search" || source.kind === "ticketmaster" || source.kind === "bandsintown" || source.kind === "songkick") return [];
    return [{ kind: source.kind, label: source.label || source.kind, config, reason: source.reason }];
  });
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
