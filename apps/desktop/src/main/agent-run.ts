import {
  Budget,
  DEFAULT_MONTHLY_USD,
  DEFAULT_PER_RUN_USD,
  createAnthropic,
  createBrave,
  createExa,
  createOpenAI,
  defaultRates,
  proposeIdentity,
  proposeSources,
  remainingBudget,
  rewriteTaste,
  sourcesFromIdentity,
  sweepCommunity,
  usageCost,
  type Community,
  type LanguageModel,
  type SearchProvider,
} from "@malo/core";
import { randomUUID } from "node:crypto";
import type { Store } from "./db";
import { getSecret } from "./secrets";

export function buildModel(store: Store): LanguageModel | null {
  const provider = store.setting("model.provider");
  const name = store.setting("model.name");
  const anthropic = getSecret("anthropic");
  const openai = getSecret("openai");
  if ((provider === "openai" || !anthropic) && openai) return createOpenAI(openai, name || "gpt-4o-mini");
  if (anthropic) return createAnthropic(anthropic, name || "claude-haiku-4-5");
  return null;
}

export function buildSearch(store: Store): SearchProvider | null {
  const provider = store.setting("search.provider");
  const exa = getSecret("exa");
  const brave = getSecret("brave");
  if ((provider === "brave" || !exa) && brave) return createBrave(brave);
  if (exa) return createExa(exa);
  return null;
}

export function budgetFor(store: Store): Budget {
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

export async function refreshCommunity(store: Store, community: Community) {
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
  const result = await sweepCommunity({
    community,
    sources: store.sources(community.id),
    existingUrls: store.items(community.id).map((item) => item.url),
    model,
    rates: defaultRates(model?.id ?? "haiku"),
    budget,
    ctx: {
      fetch,
      search: buildSearch(store),
      keys: {
        ticketmaster: getSecret("ticketmaster") ?? undefined,
        songkick: getSecret("songkick") ?? undefined,
        bandsintown: getSecret("bandsintown") ?? undefined,
      },
    },
  });
  const foundAt = new Date().toISOString();
  for (const candidate of result.items) {
    store.insertItem({
      id: randomUUID(),
      communityId: community.id,
      url: candidate.url,
      title: candidate.title,
      summary: candidate.summary,
      kind: candidate.kind,
      sourceId: candidate.sourceId,
      foundAt,
      score: candidate.score,
      status: null,
      eventDate: candidate.eventDate,
      venue: candidate.venue,
      price: candidate.price,
    });
  }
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
  if (!model) return { sources: [], error: "Add a model API key in Settings." };
  const budget = budgetFor(store);
  const wrapped = metered(model, budget);
  const sources = await proposeSources(community, wrapped.model);
  recordCost(store, community.id, budget.spent, started());
  return { sources, error: null as string | null };
}

export async function identityFor(store: Store, name: string, hints: string) {
  const model = buildModel(store);
  if (!model) return { nodes: [], sources: [], error: "Add a model API key in Settings." };
  const budget = budgetFor(store);
  const wrapped = metered(model, budget);
  const nodes = await proposeIdentity(name, hints, wrapped.model);
  recordCost(store, "_system", budget.spent, started());
  return { nodes, sources: sourcesFromIdentity(nodes), error: null as string | null };
}

export async function rewriteFor(store: Store, community: Community) {
  const model = buildModel(store);
  if (!model) return { taste: null, error: "Add a model API key in Settings." };
  const budget = budgetFor(store);
  const wrapped = metered(model, budget);
  const taste = await rewriteTaste(community.taste, store.feedback(community.id), store.items(community.id), wrapped.model);
  recordCost(store, community.id, budget.spent, started());
  return { taste, error: taste ? null : "The rewrite did not match the profile schema." };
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
