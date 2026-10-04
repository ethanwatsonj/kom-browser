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

const scoredSchema = z.object({
  items: z.array(
    z.object({
      url: z.string(),
      title: z.string().min(1),
      summary: z.string().min(1),
      kind: z.enum(ITEM_KINDS),
      score: z.number().min(0).max(1),
    }),
  ),
});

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

export function communitySearchText(community: Community, blocks: Block[]): string {
  const name = community.name.trim();
  const lines: string[] = [];
  if (name) lines.push(community.type === "people" ? `Name: "${name}"` : `Name: ${name}`);
  const profile = clip(plainProfile(communityProfile(community)), 500);
  if (profile) lines.push(`Community profile: ${profile}`);
  const include = community.taste.include.map((line) => line.trim()).filter(Boolean);
  if (include.length > 0) lines.push(`Include: ${include.join("; ")}`);
  const exclude = community.taste.exclude.map((line) => line.trim()).filter(Boolean);
  if (exclude.length > 0) lines.push(`Skip: ${exclude.join("; ")}`);
  const examples = community.taste.examples.map((line) => line.trim()).filter(Boolean);
  if (examples.length > 0) lines.push(`Examples: ${examples.join(" ")}`);
  const page = notesFromBlocks(blocks);
  if (page.length > 0) lines.push(`Page:\n${page.join("\n")}`);
  return lines.join("\n").slice(0, 1500);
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

export function communitySeedUrls(community: Community, blocks: Block[]): string[] {
  const raw = [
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
    return (await response.text()).slice(0, 200_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readKnownSites(community: Community, blocks: Block[], fetchImpl: typeof fetch): Promise<Candidate[]> {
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

  for (const site of communitySiteUrls(blocks)) {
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

  for (const profile of profiles.slice(0, 2)) {
    const html = await fetchPage(fetchImpl, profile);
    push(profile, html ? titleFrom(html) : profile, html ? blurbFrom(html) : "", tweetKind);
    if (!html) continue;
    for (const post of postsFromProfile(html, profile)) push(post.url, post.title, post.snippet, tweetKind);
  }
  return candidates;
}

async function readCommunityPage(
  community: Community,
  blocks: Block[],
  ctx: ReadContext,
  budget: Budget,
): Promise<{ candidates: Candidate[]; error: string | null }> {
  const query = communitySearchText(community, blocks);
  const seeds = communitySeedUrls(community, blocks);
  const sites = await readKnownSites(community, blocks, ctx.fetch);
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
  try {
    if (query) {
      const hits = await ctx.search.search(query, 8);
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
        const next = hitsToCandidates(hits, kind, sourceId);
        if (next.length > 0) budget.charge(ESTIMATED_SEARCH_USD);
        candidates.push(...next);
      }
    }
    return { candidates: [...sites, ...candidates], error: null };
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
}): Promise<SweepResult> {
  const errors: string[] = [];
  const sourceUpdates: SourceUpdate[] = [];
  const collected: Candidate[] = [];
  const existing = new Set(input.existingUrls.flatMap((url) => canonicalUrl(url) ?? []));
  const page = await readCommunityPage(input.community, input.blocks ?? [], input.ctx, input.budget);
  if (page.error) errors.push(page.error);
  collected.push(...page.candidates);

  for (const source of input.sources.filter((entry) => entry.confirmed && entry.kind !== "search")) {
    const read = await readSource(source, input.community, input.ctx);
    sourceUpdates.push({ id: source.id, health: read.health, lastError: read.error });
    if (read.error && read.health === "failing") errors.push(`${source.label}: ${read.error}`);
    collected.push(...read.candidates);
  }

  const fresh = dedupeCandidates(collected).filter((candidate) => keepCandidate(candidate, existing));
  const scored = await scoreAll(fresh, input.community, input.model, input.rates, input.budget, errors);
  for (const item of scored) {
    if (item.sourceId.startsWith("site:")) item.score = Math.max(item.score, 0.86);
  }
  scored.sort((a, b) => b.score - a.score);
  return {
    items: scored.filter((item) => item.score > 0.3),
    sourceUpdates,
    costUsd: Number(input.budget.spent.toFixed(4)),
    errors,
    stopped: input.budget.stopped,
  };
}

async function scoreAll(
  candidates: Candidate[],
  community: Community,
  model: LanguageModel | null,
  rates: CostRates,
  budget: Budget,
  errors: string[],
): Promise<ScoredCandidate[]> {
  if (!model) {
    return candidates.map((candidate) => ({
      ...candidate,
      score: heuristicScore(community.taste, candidate.title, candidate.summary),
    }));
  }
  const allowed = new Set(kindsFor(community.type));
  const system = scoreSystemPrompt(community);
  const scored: ScoredCandidate[] = [];
  for (let index = 0; index < candidates.length; index += 8) {
    if (!budget.canSpend(0.02)) {
      budget.stopped = true;
      scored.push(
        ...candidates.slice(index).map((candidate) => ({
          ...candidate,
          score: heuristicScore(community.taste, candidate.title, candidate.summary),
        })),
      );
      break;
    }
    const batch = candidates.slice(index, index + 8);
    const user = scoreUserPrompt(batch);
    let response = await completeOnce(model, system, user, 1200);
    budget.charge(usageCost(response.inputTokens, response.outputTokens, rates));
    let parsed = scoredSchema.safeParse(parseJsonValue(response.text));
    if (!parsed.success && budget.canSpend(0.02)) {
      response = await completeOnce(model, system, user, 1200);
      budget.charge(usageCost(response.inputTokens, response.outputTokens, rates));
      parsed = scoredSchema.safeParse(parseJsonValue(response.text));
    }
    const byUrl = new Map<string, z.infer<typeof scoredSchema>["items"][number]>();
    if (parsed.success) {
      for (const item of parsed.data.items) {
        const url = canonicalUrl(item.url);
        if (url) byUrl.set(url, item);
      }
    } else {
      errors.push("A scoring batch did not match the schema.");
    }
    for (const candidate of batch) {
      const match = byUrl.get(candidate.url);
      if (!match) {
        scored.push({
          ...candidate,
          score: heuristicScore(community.taste, candidate.title, candidate.summary),
        });
        continue;
      }
      const kind = allowed.has(match.kind) ? match.kind : candidate.kind;
      scored.push({
        ...candidate,
        title: clip(match.title, 180),
        summary: clip(match.summary, 500),
        kind,
        score: match.score,
      });
    }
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
