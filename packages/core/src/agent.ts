import { z } from "zod";
import { Budget, ESTIMATED_SEARCH_USD, usageCost, type CostRates } from "./cost.ts";
import { canonicalUrl, dedupeCandidates } from "./canonical.ts";
import { discoverFeedUrl, parseFeed } from "./parse-feed.ts";
import {
  parseAshby,
  parseBandsintown,
  parseGithubReleases,
  parseGreenhouse,
  parseJsonLd,
  parseLever,
  parseSongkick,
  parseTicketmaster,
} from "./parse-structured.ts";
import { identityPrompt, proposeSourcesPrompt, rewritePrompt, scoreSystemPrompt, scoreUserPrompt } from "./prompts.ts";
import { isAutomationBlocked, isSensitiveUrl } from "./privacy.ts";
import { heuristicScore } from "./taste.ts";
import { clip, parseJsonValue } from "./text.ts";
import {
  ITEM_KINDS,
  PLATFORMS,
  SOURCE_KINDS,
  kindsFor,
  type Candidate,
  type Community,
  type Feedback,
  type Health,
  type IdentityNode,
  type Item,
  type ItemKind,
  type LanguageModel,
  type SearchProvider,
  type Source,
  type SourceKind,
  type TasteProfile,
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
  keys: { ticketmaster?: string; songkick?: string; bandsintown?: string };
};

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

const tasteSchema = z.object({
  about: z.string().min(1),
  include: z.array(z.string()),
  exclude: z.array(z.string()),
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
    const body = await readBody(ctx.fetch, url, { "user-agent": "Malo/0.1" });
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    const candidates = parseFeed(body.text, source.id, kind);
    if (candidates.length === 0) return { candidates: [], health: "degraded", error: "Feed parsed with no items." };
    return { candidates, health: "working", error: null };
  }
  if (source.kind === "search") {
    const query = source.config.query?.trim() ?? "";
    const similar = source.config.similarTo?.trim() ?? "";
    if (!ctx.search) return { candidates: [], health: "failing", error: "No search API key." };
    try {
      const hits = similar && ctx.search.findSimilar
        ? await ctx.search.findSimilar(similar, 10)
        : await ctx.search.search(query, 10);
      const candidates = hits.flatMap((hit) => {
        const url = canonicalUrl(hit.url);
        if (!url) return [];
        return [
          {
            url,
            title: clip(hit.title || url, 180),
            summary: clip(hit.snippet, 500),
            kind,
            sourceId: source.id,
            eventDate: null,
            venue: null,
            price: null,
          } satisfies Candidate,
        ];
      });
      if (candidates.length === 0) return { candidates, health: "degraded", error: "Search returned nothing." };
      return { candidates, health: "working", error: null };
    } catch (error) {
      return {
        candidates: [],
        health: "failing",
        error: error instanceof Error ? error.message : "Search failed",
      };
    }
  }
  if (source.kind === "github") {
    const repo = source.config.repo ?? "";
    if (!GITHUB_REPO.test(repo)) return { candidates: [], health: "failing", error: "GitHub repo must look like owner/name." };
    const body = await readBody(ctx.fetch, `https://api.github.com/repos/${repo}/releases?per_page=5`, {
      accept: "application/vnd.github+json",
      "user-agent": "Malo/0.1",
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
    const body = await readBody(ctx.fetch, url, { "user-agent": "Malo/0.1" });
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
    const body = await readBody(ctx.fetch, endpoint, { "user-agent": "Malo/0.1" });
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

  if (source.kind === "ticketmaster") {
    if (!ctx.keys.ticketmaster) return { candidates: [], health: "failing", error: "Ticketmaster API key is missing." };
    const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
    url.searchParams.set("apikey", ctx.keys.ticketmaster);
    url.searchParams.set("size", "20");
    if (source.config.city || community.location) url.searchParams.set("city", source.config.city || community.location || "");
    if (source.config.keyword) url.searchParams.set("keyword", source.config.keyword);
    const body = await readBody(ctx.fetch, url.toString());
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    try {
      const candidates = parseTicketmaster(JSON.parse(body.text) as unknown, source.id);
      return candidates.length
        ? { candidates, health: "working", error: null }
        : { candidates, health: "degraded", error: "No events." };
    } catch {
      return { candidates: [], health: "failing", error: "Ticketmaster response was not JSON." };
    }
  }
  if (source.kind === "bandsintown") {
    if (!ctx.keys.bandsintown) return { candidates: [], health: "failing", error: "Bandsintown app id is missing." };
    const artist = source.config.artist ?? "";
    if (!artist) return { candidates: [], health: "failing", error: "Artist is missing." };
    const endpoint = `https://rest.bandsintown.com/artists/${encodeURIComponent(artist)}/events?app_id=${encodeURIComponent(ctx.keys.bandsintown)}&date=upcoming`;
    const body = await readBody(ctx.fetch, endpoint);
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    try {
      const candidates = parseBandsintown(JSON.parse(body.text) as unknown, source.id);
      return candidates.length
        ? { candidates, health: "working", error: null }
        : { candidates, health: "degraded", error: "No events." };
    } catch {
      return { candidates: [], health: "failing", error: "Bandsintown response was not JSON." };
    }
  }
  if (source.kind === "songkick") {
    if (!ctx.keys.songkick) return { candidates: [], health: "failing", error: "Songkick API key is missing." };
    const url = new URL("https://api.songkick.com/api/3.0/events.json");
    url.searchParams.set("apikey", ctx.keys.songkick);
    if (source.config.query) url.searchParams.set("query", source.config.query);
    const body = await readBody(ctx.fetch, url.toString());
    if (!body.ok) return { candidates: [], health: "failing", error: body.error };
    try {
      const candidates = parseSongkick(JSON.parse(body.text) as unknown, source.id);
      return candidates.length
        ? { candidates, health: "working", error: null }
        : { candidates, health: "degraded", error: "No events." };
    } catch {
      return { candidates: [], health: "failing", error: "Songkick response was not JSON." };
    }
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

export async function sweepCommunity(input: {
  community: Community;
  sources: Source[];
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

  for (const source of input.sources.filter((entry) => entry.confirmed)) {
    if (!input.budget.canSpend(ESTIMATED_SEARCH_USD) && source.kind === "search") {
      input.budget.stopped = true;
      sourceUpdates.push({ id: source.id, health: source.health, lastError: "Stopped at the cost cap." });
      break;
    }
    const read = await readSource(source, input.community, input.ctx);
    if (source.kind === "search" && read.candidates.length > 0) input.budget.charge(ESTIMATED_SEARCH_USD);
    sourceUpdates.push({ id: source.id, health: read.health, lastError: read.error });
    if (read.error && read.health === "failing") errors.push(`${source.label}: ${read.error}`);
    collected.push(...read.candidates);
  }

  const fresh = dedupeCandidates(collected).filter((candidate) => keepCandidate(candidate, existing));
  const scored = await scoreAll(fresh, input.community, input.model, input.rates, input.budget, errors);
  return {
    items: scored,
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

export async function rewriteTaste(
  taste: TasteProfile,
  feedback: Feedback[],
  items: Item[],
  model: LanguageModel,
): Promise<TasteProfile | null> {
  const prompt = rewritePrompt(taste, feedback, items);
  const response = await model.complete({ ...prompt, maxTokens: 700 });
  const parsed = tasteSchema.safeParse(parseJsonValue(response.text));
  if (!parsed.success) return null;
  return { ...taste, about: parsed.data.about, include: parsed.data.include, exclude: parsed.data.exclude };
}

export async function discoverFeed(pageUrl: string, fetchImpl: typeof fetch): Promise<string | null> {
  const body = await readBody(fetchImpl, pageUrl, { "user-agent": "Malo/0.1" });
  if (!body.ok) return null;
  return discoverFeedUrl(body.text, pageUrl);
}
