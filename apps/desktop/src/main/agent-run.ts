import {
  Budget,
  DEFAULT_MONTHLY_USD,
  DEFAULT_PER_RUN_USD,
  canonicalUrl,
  cleanBlock,
  createAnthropic,
  createGoogle,
  createOpenAI,
  createOpenRouter,
  defaultRates,
  fallbackLookMessage,
  homeChatPrompt,
  isBakedSource,
  isTemplateCommunityName,
  kindsFor,
  modelWebSearch,
  offThePage,
  pageEditLabels,
  pageInventoryFrom,
  planChatTurn,
  similarSearchQuery,
  proposeIdentity,
  proposeSources,
  remainingBudget,
  replyAfterLook,
  sourcesFromIdentity,
  cuesFromPage,
  minScoreForConfidence,
  resolveConfidenceLevel,
  sweepCommunity,
  sweepSources,
  usageCost,
  writeCommunityProfile,
  type Block,
  type ChatHistoryTurn,
  type Community,
  type Item,
  type ItemKind,
  type LanguageModel,
  type PageEditOp,
  type PageEditProposal,
  type PageInventoryEntry,
  type ProposedSource,
  type SearchProvider,
} from "@kom/core";
import { randomUUID } from "node:crypto";
import { net } from "electron";
import type { Store } from "./db";
import { createAgentFetch, type KernelSessionStats } from "./kernel-fetch";
import { getSecret } from "./secrets";
import { tavilyKey } from "./tts";

type ResolvedModel = {
  provider: "anthropic" | "openai" | "google" | "openrouter";
  apiKey: string;
  model: string;
};

const MODEL_DEFAULTS = {
  anthropic: "claude-haiku-4-5",
  openai: "gpt-4o-mini",
  google: "gemini-3.5-flash-lite",
  openrouter: "openrouter/free",
} as const;

const PROVIDERS = ["anthropic", "openai", "google", "openrouter"] as const;

export function resolveModel(store: Store): ResolvedModel | null {
  const custom = store.setting("model.name").trim();
  const preferred = store.setting("model.provider").trim();
  const keys = {
    anthropic: getSecret("anthropic"),
    openai: getSecret("openai"),
    google: getSecret("google"),
    openrouter: getSecret("openrouter"),
  };
  // Preferred provider is sticky: never silently fall back to another key (e.g. Google).
  if ((PROVIDERS as readonly string[]).includes(preferred)) {
    const provider = preferred as ResolvedModel["provider"];
    const apiKey = keys[provider];
    if (!apiKey) return null;
    return { provider, apiKey, model: modelFor(provider, custom) };
  }
  const provider = PROVIDERS.find((id) => keys[id]);
  if (!provider) return null;
  const apiKey = keys[provider];
  if (!apiKey) return null;
  return { provider, apiKey, model: modelFor(provider, custom) };
}

function modelFor(provider: ResolvedModel["provider"], custom: string): string {
  if (provider === "anthropic" && /claude|anthropic/i.test(custom)) return custom;
  if (provider === "openai" && /gpt|chatgpt|o1|o3|o4/i.test(custom)) return custom;
  if (provider === "google" && /gemini/i.test(custom)) return custom;
  if (provider === "openrouter" && custom && (/[/:]/.test(custom) || /openrouter/i.test(custom))) return custom;
  return MODEL_DEFAULTS[provider];
}

export function buildModel(store: Store): LanguageModel | null {
  const resolved = resolveModel(store);
  if (!resolved) return null;
  if (resolved.provider === "openai") return createOpenAI(resolved.apiKey, resolved.model);
  if (resolved.provider === "google") return createGoogle(resolved.apiKey, resolved.model);
  if (resolved.provider === "openrouter") return createOpenRouter(resolved.apiKey, resolved.model);
  return createAnthropic(resolved.apiKey, resolved.model);
}

export function buildSearch(
  store: Store,
  budget: Budget,
  fetchImpl: typeof fetch = searchFetch,
  focus?: Community["type"],
): SearchProvider | null {
  const resolved = resolveModel(store);
  const tavilyApiKey = tavilyKey() ?? "";
  const tavilyOnly = Boolean(tavilyApiKey) && focus === "project";
  if (!resolved && !tavilyOnly) return null;
  const rates = defaultRates(resolved?.model ?? "tavily");
  const run = async (query: string, limit: number) => {
    const result = await modelWebSearch({
      provider: resolved?.provider ?? "google",
      apiKey: resolved?.apiKey ?? "",
      model: resolved?.model ?? "tavily",
      query,
      limit,
      fetchImpl,
      focus,
      tavilyApiKey: tavilyApiKey || undefined,
    });
    budget.charge(usageCost(result.inputTokens, result.outputTokens, rates));
    return { hits: result.hits, note: result.note };
  };
  return {
    id: resolved?.provider ?? "tavily",
    search: run,
    findSimilar: (url, limit) => run(similarSearchQuery(url, focus), limit),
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

function withAbort(model: LanguageModel, signal?: AbortSignal): LanguageModel {
  if (!signal) return model;
  return {
    id: model.id,
    async complete(request) {
      throwIfAborted(signal);
      return model.complete({ ...request, signal: request.signal ?? signal });
    },
  };
}

function withAbortFetch(fetchImpl: typeof fetch, signal?: AbortSignal): typeof fetch {
  if (!signal) return fetchImpl;
  return (input, init) => fetchImpl(input, { ...init, signal: mergeAbort(init?.signal, signal) });
}

function mergeAbort(a?: AbortSignal | null, b?: AbortSignal | null): AbortSignal | undefined {
  if (!a) return b ?? undefined;
  if (!b) return a;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([a, b]);
  const controller = new AbortController();
  const forward = () => controller.abort();
  if (a.aborted || b.aborted) {
    controller.abort();
    return controller.signal;
  }
  a.addEventListener("abort", forward, { once: true });
  b.addEventListener("abort", forward, { once: true });
  return controller.signal;
}

function attachBudgetAbort(budget: Budget, signal?: AbortSignal): () => void {
  if (!signal) return () => undefined;
  const stop = () => {
    budget.stopped = true;
  };
  if (signal.aborted) {
    stop();
    return () => undefined;
  }
  signal.addEventListener("abort", stop, { once: true });
  return () => signal.removeEventListener("abort", stop);
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && (error.name === "AbortError" || /aborted/i.test(error.message))) ||
    (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError")
  );
}

function stoppedChat(thinking: string[] = [], partial?: Partial<ChatResult>): ChatResult {
  return {
    message: partial?.message?.trim() || "Stopped.",
    looked: partial?.looked ?? false,
    itemsFound: partial?.itemsFound ?? 0,
    costUsd: partial?.costUsd ?? 0,
    errors: partial?.errors ?? [],
    stopped: true,
    recommendation: partial?.recommendation ?? null,
    considered: partial?.considered ?? [],
    pageEdit: partial?.pageEdit ?? null,
    thinking: partial?.thinking ?? thinking,
  };
}

function throwIfAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  throw new DOMException("This operation was aborted", "AbortError");
}

export type ConsideredResult = {
  url: string;
  title: string;
  summary: string;
  kind: ItemKind;
  score: number;
  accepted: boolean;
};

export type RefreshResult = {
  itemsFound: number;
  costUsd: number;
  errors: string[];
  stopped: boolean;
  titles: string[];
  considered: ConsideredResult[];
};

export type ChatRecommendation = ProposedSource & { id: string };

export type ChatPageEdit = PageEditProposal & {
  labels: string[];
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
  thinking: string[];
};

export type ChatProgress = {
  communityId: string;
  step: string;
};

export async function refreshCommunity(
  store: Store,
  community: Community,
  onItem?: (item: Item) => void,
  guidance = "",
  options?: { deferItems?: boolean; minAcceptScore?: number; signal?: AbortSignal },
): Promise<RefreshResult> {
  const deferItems = options?.deferItems === true;
  const signal = options?.signal;
  const minAcceptScore =
    typeof options?.minAcceptScore === "number" && Number.isFinite(options.minAcceptScore)
      ? options.minAcceptScore
      : undefined;
  const startedAt = new Date().toISOString();
  const budget = budgetFor(store);
  const detachAbort = attachBudgetAbort(budget, signal);
  if (!budget.canSpend()) {
    detachAbort();
    const finishedAt = new Date().toISOString();
    const aborted = Boolean(signal?.aborted);
    store.addRun({
      id: randomUUID(),
      communityId: community.id,
      startedAt,
      finishedAt,
      itemsFound: 0,
      costUsd: 0,
      errors: aborted ? [] : ["Monthly or per-run cost cap reached."],
      stopped: true,
    });
    return {
      itemsFound: 0,
      costUsd: 0,
      errors: aborted ? [] : ["Monthly or per-run cost cap reached."],
      stopped: true,
      titles: [],
      considered: [],
    };
  }
  const model = buildModel(store);
  const sources = sweepSources(community, store.sources(community.id));
  let clock = Date.now();
  let retired = false;
  const agentFetch = createAgentFetch(store);
  try {
    throwIfAborted(signal);
    const result = await sweepCommunity({
      community,
      sources,
      blocks: store.blocks(community.id),
      cues: cuesFromPage(store.items(community.id), store.feedback(community.id)),
      guidance,
      existingUrls: [
        ...store.items(community.id).map((item) => item.url),
        ...store.blocks(community.id).flatMap((block) => (block.url ? [block.url] : [])),
        ...store.feedback(community.id).flatMap((entry) => (entry.signal === "skip" ? [entry.url] : [])),
      ],
      model: model ? withAbort(model, signal) : null,
      rates: defaultRates(model?.id ?? "haiku"),
      budget,
      minAcceptScore,
      ctx: {
        fetch: withAbortFetch(agentFetch.fetch, signal),
        search: buildSearch(store, budget, withAbortFetch(agentFetch.searchFetch, signal), community.type),
      },
      onItem: deferItems
        ? undefined
        : (candidate) => {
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
    const kernel = agentFetch.stats();
    const errors = [...result.errors, ...kernelNotes(kernel)];
    const costUsd = Number((result.costUsd + kernel.estimatedUsd).toFixed(4));
    store.addRun({
      id: randomUUID(),
      communityId: community.id,
      startedAt,
      finishedAt: new Date().toISOString(),
      itemsFound: deferItems ? 0 : result.items.length,
      costUsd,
      errors,
      stopped: result.stopped,
    });
    return {
      itemsFound: result.items.length,
      costUsd,
      errors,
      stopped: result.stopped,
      titles: result.items.slice(0, 6).map((item) => item.title),
      considered: result.considered,
    };
  } finally {
    detachAbort();
    await agentFetch.dispose();
  }
}

export async function chatCommunity(
  store: Store,
  community: Community,
  input: {
    message: string;
    history: ChatHistoryTurn[];
    forceLook?: boolean;
  },
  onProgress?: (step: string) => void,
  signal?: AbortSignal,
): Promise<ChatResult> {
  try {
    return await runChatCommunity(store, community, input, onProgress, signal);
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) return stoppedChat();
    const message = chatFailureMessage(error);
    return {
      message,
      looked: false,
      itemsFound: 0,
      costUsd: 0,
      errors: [message],
      stopped: false,
      recommendation: null,
      considered: [],
      pageEdit: null,
      thinking: [],
    };
  }
}

export async function chatHome(
  store: Store,
  input: {
    message: string;
    history: ChatHistoryTurn[];
  },
  onProgress?: (step: string) => void,
  signal?: AbortSignal,
): Promise<ChatResult> {
  const thinking: string[] = [];
  const note = (step: string) => {
    const text = step.trim();
    if (!text || thinking[thinking.length - 1] === text) return;
    thinking.push(text);
    onProgress?.(text);
  };

  try {
    const model = buildModel(store);
    const history = input.history.slice(-12);
    const userMessage = input.message.trim();
    if (!userMessage) {
      return {
        message: "Ask anything about your communities.",
        looked: false,
        itemsFound: 0,
        costUsd: 0,
        errors: [],
        stopped: false,
        recommendation: null,
        considered: [],
        pageEdit: null,
        thinking,
      };
    }
    if (!model) {
      note("Need a model key before I can chat.");
      return {
        message: "Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings to chat.",
        looked: false,
        itemsFound: 0,
        costUsd: 0,
        errors: ["Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings."],
        stopped: false,
        recommendation: null,
        considered: [],
        pageEdit: null,
        thinking,
      };
    }

    throwIfAborted(signal);
    note("Reading your communities…");
    const budget = budgetFor(store);
    const wrapped = metered(withAbort(model, signal), budget);
    const communities = store.communities().map((community) => ({
      name: community.name,
      type: community.type,
      description: community.description,
    }));
    note("Drafting a reply…");
    throwIfAborted(signal);
    const prompt = homeChatPrompt(communities, history, userMessage);
    const response = await wrapped.model.complete({ ...prompt, maxTokens: 700 });
    recordCost(store, "_home", budget.spent, started());
    const message = response.text.trim() || "Done.";
    return {
      message,
      looked: false,
      itemsFound: 0,
      costUsd: Number(budget.spent.toFixed(4)),
      errors: [],
      stopped: false,
      recommendation: null,
      considered: [],
      pageEdit: null,
      thinking,
    };
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) return stoppedChat(thinking);
    const message = chatFailureMessage(error);
    return {
      message,
      looked: false,
      itemsFound: 0,
      costUsd: 0,
      errors: [message],
      stopped: false,
      recommendation: null,
      considered: [],
      pageEdit: null,
      thinking,
    };
  }
}

function chatFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Chat failed.";
  if (/temporarily overloaded|rate-?limited the request|returned 429|returned 503/i.test(message)) {
    return "That attempt hit a temporary overload. Send the request again and I'll retry with your preferred provider.";
  }
  return message;
}

export function pageInventoryFor(store: Store, community: Community): PageInventoryEntry[] {
  const blocks = store.blocks(community.id);
  const feedback = store.feedback(community.id);
  const hidden = isTemplateCommunityName(community.name)
    ? new Set<string>()
    : new Set(store.sources(community.id).filter((source) => isBakedSource(source)).map((source) => source.id));
  const items = store
    .items(community.id)
    .filter((item) => (!item.sourceId || !hidden.has(item.sourceId)) && !offThePage(item.url, feedback, blocks));
  return pageInventoryFrom(blocks, items);
}

export type ApplyPageEditResult = {
  applied: number;
  removed: number;
  edited: number;
  added: number;
};

export function applyPageEdit(
  store: Store,
  community: Community,
  proposal: PageEditProposal,
  options?: { onForgetMedia?: (url: string) => void; onProfile?: (communityId: string) => void },
): ApplyPageEditResult {
  const inventory = pageInventoryFor(store, community);
  const byKey = new Map(inventory.map((entry) => [`${entry.target}:${entry.id}`, entry]));
  let removed = 0;
  let edited = 0;
  let added = 0;
  let touchedBlocks = false;

  for (const op of proposal.ops) {
    const result = applyOp(store, community, op, byKey, options?.onForgetMedia);
    if (!result) continue;
    if (result === "remove") removed += 1;
    else if (result === "edit") edited += 1;
    else added += 1;
    if (op.target === "block") touchedBlocks = true;
  }

  if (touchedBlocks) options?.onProfile?.(community.id);
  return { applied: removed + edited + added, removed, edited, added };
}

function applyOp(
  store: Store,
  community: Community,
  op: PageEditOp,
  byKey: Map<string, PageInventoryEntry>,
  onForgetMedia?: (url: string) => void,
): "remove" | "edit" | "add" | null {
  if (op.action === "remove") {
    if (!byKey.has(`${op.target}:${op.id}`)) return null;
    if (op.target === "block") {
      const existing = store.block(op.id);
      if (!existing || existing.communityId !== community.id) return null;
      store.deleteBlock(op.id);
      if (existing.url) onForgetMedia?.(existing.url);
      return "remove";
    }
    const item = store.item(op.id);
    if (!item || item.communityId !== community.id) return null;
    store.addFeedback({
      id: randomUUID(),
      communityId: community.id,
      itemId: item.id,
      url: item.url,
      signal: "skip",
      dwellMs: null,
      createdAt: new Date().toISOString(),
    });
    return "remove";
  }

  if (op.action === "edit" && op.target === "block") {
    const existing = store.block(op.id);
    if (!existing || existing.communityId !== community.id) return null;
    const cleaned = cleanBlock({
      kind: op.kind ?? existing.kind,
      text: op.text ?? existing.text,
      url: op.url ?? existing.url,
      title: op.title ?? existing.title,
    });
    if (!cleaned.ok) return null;
    const next: Block = {
      ...existing,
      kind: cleaned.block.kind,
      text: cleaned.block.text,
      url: cleaned.block.url,
      title: cleaned.block.title,
    };
    store.updateBlock(next);
    if (existing.url !== next.url) onForgetMedia?.(existing.url);
    return "edit";
  }

  if (op.action === "edit" && op.target === "item") {
    const existing = store.item(op.id);
    if (!existing || existing.communityId !== community.id) return null;
    store.updateItem(op.id, {
      title: op.title !== undefined ? op.title || existing.url : undefined,
      summary: op.summary,
    });
    return "edit";
  }

  if (op.action === "add" && op.target === "block") {
    const cleaned = cleanBlock({
      kind: op.kind,
      text: op.text ?? "",
      url: op.url ?? "",
      title: op.title ?? "",
    });
    if (!cleaned.ok) return null;
    if (cleaned.block.kind === "text" && !cleaned.block.text.trim()) return null;
    if ((cleaned.block.kind === "website" || cleaned.block.kind === "image") && !cleaned.block.url.trim()) return null;
    store.insertBlock(
      {
        id: randomUUID(),
        communityId: community.id,
        position: 0,
        kind: cleaned.block.kind,
        text: cleaned.block.text,
        url: cleaned.block.url,
        title: cleaned.block.title,
      },
      null,
    );
    return "add";
  }

  if (op.action === "add" && op.target === "item") {
    const url = canonicalUrl(op.url);
    if (!url) return null;
    if (store.items(community.id).some((item) => item.url === url)) return null;
    const allowed = kindsFor(community.type) as readonly string[];
    const kind = (op.kind && allowed.includes(op.kind) ? op.kind : allowed[0] ?? "article") as ItemKind;
    const item: Item = {
      id: randomUUID(),
      communityId: community.id,
      url,
      title: (op.title ?? "").trim() || url,
      summary: (op.summary ?? "").trim(),
      kind,
      sourceId: null,
      foundAt: new Date().toISOString(),
      score: 0.72,
      status: null,
      eventDate: null,
      venue: null,
      price: null,
    };
    store.insertItem(item);
    store.addFeedback({
      id: randomUUID(),
      communityId: community.id,
      itemId: item.id,
      url,
      signal: "save",
      dwellMs: null,
      createdAt: new Date().toISOString(),
    });
    return "add";
  }

  return null;
}

async function runChatCommunity(
  store: Store,
  community: Community,
  input: {
    message: string;
    history: ChatHistoryTurn[];
    forceLook?: boolean;
  },
  onProgress?: (step: string) => void,
  signal?: AbortSignal,
): Promise<ChatResult> {
  const thinking: string[] = [];
  const note = (step: string) => {
    const text = step.trim();
    if (!text || thinking[thinking.length - 1] === text) return;
    thinking.push(text);
    onProgress?.(text);
  };

  const model = buildModel(store);
  const history = input.history.slice(-12);
  const userMessage = input.message.trim();
  const forceLook = input.forceLook === true;

  if (!model) {
    if (!forceLook && userMessage) {
      note("Need a model key before I can chat.");
      return {
        message: "Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings to chat and look.",
        looked: false,
        itemsFound: 0,
        costUsd: 0,
        errors: ["Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings."],
        stopped: false,
        recommendation: null,
        considered: [],
        pageEdit: null,
        thinking,
      };
    }
    note("Looking across sources…");
    const refresh = await refreshCommunity(store, community, undefined, userMessage, {
      deferItems: true,
      minAcceptScore: chatMinAcceptScore(store),
      signal,
    });
    if (signal?.aborted) {
      return stoppedChat(thinking, {
        looked: true,
        itemsFound: refresh.itemsFound,
        costUsd: refresh.costUsd,
        considered: refresh.considered,
      });
    }
    note(
      refresh.itemsFound === 0
        ? "Nothing new fit this pass."
        : refresh.itemsFound === 1
          ? "Found 1 suggestion to review."
          : `Found ${refresh.itemsFound} suggestions to review.`,
    );
    return {
      message: fallbackLookMessage(refresh.itemsFound, refresh.errors, refresh.stopped, true),
      looked: true,
      itemsFound: refresh.itemsFound,
      costUsd: refresh.costUsd,
      errors: refresh.errors,
      stopped: refresh.stopped,
      recommendation: null,
      considered: refresh.considered,
      pageEdit: null,
      thinking,
    };
  }

  let look = forceLook;
  let guidance = userMessage;
  let preface = "";
  let recommendation: ProposedSource | null = null;
  let pageEdit: ChatPageEdit | null = null;
  let planCost = 0;

  if (!forceLook) {
    throwIfAborted(signal);
    note("Reading what's on the page…");
    const budget = budgetFor(store);
    const wrapped = metered(withAbort(model, signal), budget);
    const inventory = pageInventoryFor(store, community);
    note("Deciding whether to look, reply, or edit…");
    const plan = await planChatTurn(community, history, userMessage || "Look for more", wrapped.model, inventory);
    throwIfAborted(signal);
    planCost = budget.spent;
    look = plan.look;
    guidance = plan.guidance || userMessage;
    preface = plan.message;
    recommendation = plan.recommendation;
    if (plan.pageEdit) {
      pageEdit = {
        summary: plan.pageEdit.summary,
        ops: plan.pageEdit.ops,
        labels: pageEditLabels(plan.pageEdit, inventory),
      };
      note(
        pageEdit.summary
          ? `Preparing page changes: ${pageEdit.summary}`
          : pageEdit.ops.length === 1
            ? "Preparing 1 page change…"
            : `Preparing ${pageEdit.ops.length} page changes…`,
      );
    } else if (look) {
      note(guidance ? `Looking with focus: ${guidance}` : "Looking for new finds…");
    } else {
      note("Drafting a reply…");
    }
    if (!look) {
      recordCost(store, community.id, budget.spent, started());
      return {
        message: preface || pageEdit?.summary || "Done.",
        looked: false,
        itemsFound: 0,
        costUsd: Number(budget.spent.toFixed(4)),
        errors: [],
        stopped: false,
        recommendation: persistRecommendation(store, community.id, recommendation),
        considered: [],
        pageEdit,
        thinking,
      };
    }
  } else {
    note(guidance ? `Looking with focus: ${guidance}` : "Looking for new finds…");
  }

  throwIfAborted(signal);
  note("Searching sources…");
  const refresh = await refreshCommunity(store, community, undefined, guidance, {
    deferItems: true,
    minAcceptScore: chatMinAcceptScore(store),
    signal,
  });
  if (signal?.aborted) {
    return stoppedChat(thinking, {
      looked: true,
      itemsFound: refresh.itemsFound,
      costUsd: Number((refresh.costUsd + planCost).toFixed(4)),
      considered: refresh.considered,
    });
  }
  note(
    refresh.itemsFound === 0
      ? "Nothing new fit this pass."
      : refresh.itemsFound === 1
        ? "Found 1 suggestion to review."
        : `Found ${refresh.itemsFound} suggestions to review.`,
  );
  note("Writing a reply…");
  throwIfAborted(signal);
  const replyBudget = budgetFor(store);
  const replyWrapped = metered(withAbort(model, signal), replyBudget);
  const reply = await replyAfterLook(
    community,
    {
      itemsFound: refresh.itemsFound,
      titles: refresh.titles,
      considered: refresh.considered,
      errors: refresh.errors,
      stopped: refresh.stopped,
      guidance,
      history,
      userMessage: userMessage || "Look for more",
      suggestOnly: true,
    },
    replyWrapped.model,
  );
  recordCost(store, community.id, replyBudget.spent, started());
  return {
    message: reply.message || preface || fallbackLookMessage(refresh.itemsFound, refresh.errors, refresh.stopped, true),
    looked: true,
    itemsFound: refresh.itemsFound,
    costUsd: Number((refresh.costUsd + planCost + replyBudget.spent).toFixed(4)),
    errors: refresh.errors,
    stopped: refresh.stopped,
    recommendation: persistRecommendation(store, community.id, reply.recommendation ?? recommendation),
    considered: refresh.considered,
    pageEdit: null,
    thinking,
  };
}

function persistRecommendation(
  store: Store,
  communityId: string,
  proposal: ProposedSource | null,
): ChatRecommendation | null {
  if (!proposal) return null;
  const url = proposal.config.url || proposal.config.board || proposal.config.site || "";
  if (!url && !proposal.config.repo) return null;
  const id = randomUUID();
  const suggestionUrl = url || (proposal.config.repo ? `https://github.com/${proposal.config.repo}` : "");
  if (!suggestionUrl) return null;
  store.addSuggestion({
    id,
    communityId,
    url: suggestionUrl,
    label: proposal.label,
    reason: proposal.reason,
    createdAt: new Date().toISOString(),
  });
  return { ...proposal, id };
}

function chatMinAcceptScore(store: Store): number {
  return minScoreForConfidence(resolveConfidenceLevel(store.setting("chat.confidence")));
}

function kernelNotes(stats: KernelSessionStats): string[] {
  if (!stats.enabled) return [];
  const notes: string[] = [];
  if (stats.navigations > 0 || stats.fallbacks > 0) {
    notes.push(
      `Kernel: ${stats.navigations} page${stats.navigations === 1 ? "" : "s"} rendered` +
        (stats.fallbacks ? `, ${stats.fallbacks} fallback${stats.fallbacks === 1 ? "" : "s"} to local fetch` : "") +
        (stats.estimatedUsd > 0 ? `, ~$${stats.estimatedUsd.toFixed(4)} browser time` : "") +
        ".",
    );
  }
  if (stats.creditExhausted) {
    notes.push("Kernel free credits or spending cap reached; used local fetch for the rest of this run.");
  }
  return notes;
}

export async function proposeFor(store: Store, community: Community) {
  const model = buildModel(store);
  if (!model) return { sources: [], error: "Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings." };
  const budget = budgetFor(store);
  const wrapped = metered(model, budget);
  const sources = await proposeSources(community, wrapped.model);
  recordCost(store, community.id, budget.spent, started());
  return { sources, error: null as string | null };
}

export async function identityFor(store: Store, name: string, hints: string) {
  const model = buildModel(store);
  if (!model) return { nodes: [], sources: [], error: "Add an Anthropic, ChatGPT, Google, or OpenRouter key in Settings." };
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
