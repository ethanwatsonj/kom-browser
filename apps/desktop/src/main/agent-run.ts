import {
  Budget,
  DEFAULT_MONTHLY_USD,
  DEFAULT_PER_RUN_USD,
  createAnthropic,
  createGoogle,
  createOpenAI,
  defaultRates,
  isBakedSource,
  isTemplateCommunityName,
  modelWebSearch,
  proposeIdentity,
  proposeSources,
  remainingBudget,
  sourcesFromIdentity,
  cuesFromPage,
  sweepCommunity,
  sweepSources,
  usageCost,
  writeCommunityProfile,
  type Block,
  type Community,
  type Item,
  type LanguageModel,
  type SearchProvider,
} from "@malo/core";
import { randomUUID } from "node:crypto";
import { net } from "electron";
import type { Store } from "./db";
import { getSecret } from "./secrets";

type ResolvedModel = {
  provider: "anthropic" | "openai" | "google";
  apiKey: string;
  model: string;
};

const MODEL_DEFAULTS = {
  anthropic: "claude-haiku-4-5",
  openai: "gpt-4o-mini",
  google: "gemini-3.5-flash-lite",
} as const;

export function resolveModel(store: Store): ResolvedModel | null {
  const custom = store.setting("model.name").trim();
  const preferred = store.setting("model.provider");
  const keys = {
    anthropic: getSecret("anthropic"),
    openai: getSecret("openai"),
    google: getSecret("google"),
  };
  const order = ["anthropic", "openai", "google"] as const;
  const preferredOk =
    (preferred === "anthropic" || preferred === "openai" || preferred === "google") && Boolean(keys[preferred]);
  const provider = preferredOk ? preferred : order.find((id) => keys[id]);
  if (!provider) return null;
  const apiKey = keys[provider];
  if (!apiKey) return null;
  return { provider, apiKey, model: modelFor(provider, custom) };
}

function modelFor(provider: ResolvedModel["provider"], custom: string): string {
  if (provider === "anthropic" && /claude|anthropic/i.test(custom)) return custom;
  if (provider === "openai" && /gpt|chatgpt|o1|o3|o4/i.test(custom)) return custom;
  if (provider === "google" && /gemini/i.test(custom)) return custom;
  return MODEL_DEFAULTS[provider];
}

export function buildModel(store: Store): LanguageModel | null {
  const resolved = resolveModel(store);
  if (!resolved) return null;
  if (resolved.provider === "openai") return createOpenAI(resolved.apiKey, resolved.model);
  if (resolved.provider === "google") return createGoogle(resolved.apiKey, resolved.model);
  return createAnthropic(resolved.apiKey, resolved.model);
}

export function buildSearch(store: Store, budget: Budget): SearchProvider | null {
  const resolved = resolveModel(store);
  if (!resolved) return null;
  const rates = defaultRates(resolved.model);
  const run = async (query: string, limit: number) => {
    const result = await modelWebSearch({ ...resolved, query, limit, fetchImpl: searchFetch });
    budget.charge(usageCost(result.inputTokens, result.outputTokens, rates));
    return result.hits;
  };
  return {
    id: resolved.provider,
    search: run,
    findSimilar: (url, limit) => run(`pages similar to ${url}`, limit),
  };
}

export function searchFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
  if (url.includes("://html.duckduckgo.com/") || url.includes("://search.brave.com/")) {
    return net.fetch(url, init) as Promise<Response>;
  }
  return fetch(input, init);
}

function budgetFor(store: Store): Budget {
  const perRun = numberSetting(store, "cost.perRunUsd", DEFAULT_PER_RUN_USD);
  const monthly = numberSetting(store, "cost.monthlyUsd", DEFAULT_MONTHLY_USD);
  const month = new Date().toISOString().slice(0, 7);
  return new Budget(remainingBudget({ perRunUsd: perRun, monthlyUsd: monthly, spentThisMonth: store.monthSpend(month) }));
}

function numberSetting(store: Store, key: string, fallback: number): number {
  const value = Number(store.setting(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function metered(model: LanguageModel, budget: Budget) {
  const rates = defaultRates(model.id);
  return {
    model: {
      id: model.id,
      async complete(request: Parameters<LanguageModel["complete"]>[0]) {
        const response = await model.complete(request);
        budget.charge(usageCost(response.inputTokens, response.outputTokens, rates));
        return response;
      },
    } satisfies LanguageModel,
    rates,
  };
}

export async function refreshCommunity(store: Store, community: Community, onItem?: (item: Item) => void) {
  const startedAt = new Date().toISOString();
  const budget = budgetFor(store);
  if (!budget.canSpend()) {
    const finishedAt = new Date().toISOString();
    store.addRun({
      id: randomUUID(),
      communityId: community.id,
      startedAt,
      finishedAt,
      itemsFound: 0,
      costUsd: 0,
      errors: ["Monthly or per-run cost cap reached."],
      stopped: true,
    });
    return { itemsFound: 0, costUsd: 0, errors: ["Monthly or per-run cost cap reached."], stopped: true };
  }
  const model = buildModel(store);
  const sources = sweepSources(community, store.sources(community.id));
  let clock = Date.now();
  let retired = false;
  const result = await sweepCommunity({
    community,
    sources,
    blocks: store.blocks(community.id),
    cues: cuesFromPage(store.items(community.id), store.feedback(community.id)),
    existingUrls: [
      ...store.items(community.id).map((item) => item.url),
      ...store.blocks(community.id).flatMap((block) => (block.url ? [block.url] : [])),
      ...store.feedback(community.id).flatMap((entry) => (entry.signal === "skip" ? [entry.url] : [])),
    ],
    model,
    rates: defaultRates(model?.id ?? "haiku"),
    budget,
    ctx: {
      fetch,
      search: buildSearch(store, budget),
    },
    onItem: (candidate) => {
      if (!retired) {
        retired = true;
        retireBakedSources(store, community);
      }
      clock = Math.max(Date.now(), clock + 1);
      const item: Item = {
        id: randomUUID(),
        communityId: community.id,
        url: candidate.url,
        title: candidate.title,
        summary: candidate.summary,
        kind: candidate.kind,
        sourceId: candidate.sourceId,
        foundAt: new Date(clock).toISOString(),
        score: candidate.score,
        status: null,
        eventDate: candidate.eventDate,
        venue: candidate.venue,
        price: candidate.price,
      };
      store.insertItem(item);
      onItem?.(item);
    },
  });
  const foundAt = new Date().toISOString();
  for (const update of result.sourceUpdates) {
    const source = store.sources(community.id).find((entry) => entry.id === update.id);
    if (!source) continue;
    store.saveSource({ ...source, health: update.health, lastError: update.lastError });
  }
  store.saveCommunity({ ...community, lastRunAt: foundAt });
  store.addRun({
    id: randomUUID(),
    communityId: community.id,
    startedAt,
    finishedAt: new Date().toISOString(),
    itemsFound: result.items.length,
    costUsd: result.costUsd,
    errors: result.errors,
    stopped: result.stopped,
  });
  return { itemsFound: result.items.length, costUsd: result.costUsd, errors: result.errors, stopped: result.stopped };
}

export async function proposeFor(store: Store, community: Community) {
  const model = buildModel(store);
  if (!model) return { sources: [], error: "Add an Anthropic, ChatGPT, or Google key in Settings." };
  const budget = budgetFor(store);
  const wrapped = metered(model, budget);
  const sources = await proposeSources(community, wrapped.model);
  recordCost(store, community.id, budget.spent, started());
  return { sources, error: null as string | null };
}

export async function identityFor(store: Store, name: string, hints: string) {
  const model = buildModel(store);
  if (!model) return { nodes: [], sources: [], error: "Add an Anthropic, ChatGPT, or Google key in Settings." };
  const budget = budgetFor(store);
  const wrapped = metered(model, budget);
  const nodes = await proposeIdentity(name, hints, wrapped.model);
  recordCost(store, "_system", budget.spent, started());
  return { nodes, sources: sourcesFromIdentity(nodes), error: null as string | null };
}

export async function writeProfileFor(store: Store, community: Community, blocks: Block[]): Promise<string | null> {
  const model = buildModel(store);
  if (!model) return null;
  const budget = budgetFor(store);
  if (!budget.canSpend(0.02)) return null;
  const wrapped = metered(model, budget);
  const profile = await writeCommunityProfile(community, blocks, wrapped.model);
  recordCost(store, community.id, budget.spent, started());
  return profile;
}

function retireBakedSources(store: Store, community: Community) {
  if (isTemplateCommunityName(community.name)) return;
  for (const source of store.sources(community.id)) {
    if (!isBakedSource(source)) continue;
    store.deleteItemsBySource(community.id, source.id);
    store.deleteSource(source.id);
  }
}

function started(): string {
  return new Date().toISOString();
}

function recordCost(store: Store, communityId: string, costUsd: number, startedAt: string) {
  if (costUsd <= 0) return;
  store.addRun({
    id: randomUUID(),
    communityId,
    startedAt,
    finishedAt: new Date().toISOString(),
    itemsFound: 0,
    costUsd,
    errors: [],
    stopped: false,
  });
}
