import { canonicalUrl, hostnameOf } from "./canonical.ts";
import { isAutomationBlocked, isSensitiveUrl } from "./privacy.ts";
import { isPublicJobBoardUrl } from "./taste.ts";
import { clip, parseJsonValue } from "./text.ts";
import type { CommunityType, SearchHit } from "./types.ts";

export type WebSearchResult = {
  hits: SearchHit[];
  inputTokens: number;
  outputTokens: number;
  note?: string;
};

type Provider = "anthropic" | "openai" | "google" | "openrouter";
type Asked = { text: string; extra: string; inputTokens: number; outputTokens: number };

export async function modelWebSearch(input: {
  provider: Provider;
  apiKey: string;
  model: string;
  query: string;
  limit: number;
  fetchImpl?: typeof fetch;
  focus?: CommunityType;
  /** Tavily Search API key (free Researcher plan, no card). When set with focus=project, skips model grounding. */
  tavilyApiKey?: string;
}): Promise<WebSearchResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const limit = Math.min(Math.max(input.limit, 1), 8);
  const tavilyKey = input.tavilyApiKey?.trim() ?? "";

  // Free no-card dogfood: Tavily finds boards; Gemini only scores later.
  if (tavilyKey && input.focus === "project") {
    return searchWithTavily(input.query, limit, fetchImpl, input.focus, tavilyKey);
  }

  const asked = await askProvider(input.provider, input.apiKey, input.model, input.query, limit, fetchImpl, input.focus);
  const parsed = mergeHits(parseSearchHits(asked.text, limit), parseSearchHits(asked.extra, limit), limit);
  const ordered = input.focus === "project" ? preferAtsHits(parsed, limit) : parsed;
  let hits = await scrapeHits(ordered, limit, fetchImpl);

  // Project looks: weak grounding junk must not block free HTML discovery.
  const needHtml =
    input.focus === "project"
      ? !hits.some((hit) => isAtsBoardHost(hit.url) || isPublicJobBoardUrl(hit.url))
      : hits.length === 0 && (input.provider === "google" || input.provider === "openrouter");

  if (!needHtml && hits.length > 0) {
    return { hits, inputTokens: asked.inputTokens, outputTokens: asked.outputTokens };
  }

  if (needHtml || input.provider === "google" || input.provider === "openrouter") {
    try {
      const fallback = await htmlSearch(input.query, limit, fetchImpl, input.focus);
      const fallbackParsed = mergeHits(parseSearchHits(fallback.text, limit), parseSearchHits(fallback.extra, limit), limit);
      const merged = preferAtsHits(mergeHits(hits, fallbackParsed, limit * 2), limit);
      const fallbackHits = await scrapeHits(
        input.focus === "project" ? preferAtsHits(fallbackParsed, limit) : fallbackParsed,
        limit,
        fetchImpl,
      );
      if (input.focus === "project") {
        hits = preferAtsHits(mergeHits(hits, fallbackHits, limit), limit);
      } else {
        hits = fallbackHits;
      }
      if (hits.length > 0) {
        return {
          hits,
          inputTokens: asked.inputTokens + fallback.inputTokens,
          outputTokens: asked.outputTokens + fallback.outputTokens,
        };
      }
      return {
        hits: [],
        inputTokens: asked.inputTokens + fallback.inputTokens,
        outputTokens: asked.outputTokens + fallback.outputTokens,
        note: emptySearchNote(asked, mergeHits(parsed, merged, limit)),
      };
    } catch (error) {
      rethrowIfAborted(error);
      const htmlDetail = error instanceof Error ? error.message : "Web search failed.";
      if (hits.length > 0) {
        return { hits, inputTokens: asked.inputTokens, outputTokens: asked.outputTokens };
      }
      const note = emptySearchNote(asked, parsed);
      return {
        hits: [],
        inputTokens: asked.inputTokens,
        outputTokens: asked.outputTokens,
        note: note ? `${htmlDetail} ${note}` : htmlDetail,
      };
    }
  }

  return {
    hits,
    inputTokens: asked.inputTokens,
    outputTokens: asked.outputTokens,
    note: hits.length > 0 ? undefined : emptySearchNote(asked, parsed),
  };
}

async function searchWithTavily(
  query: string,
  limit: number,
  fetchImpl: typeof fetch,
  focus: CommunityType | undefined,
  tavilyApiKey: string,
): Promise<WebSearchResult> {
  try {
    const searched = htmlSearchQuery(query, focus);
    let apiHits = await tavilyApiHits(searched, limit, tavilyApiKey, fetchImpl, focus === "project" ? "week" : undefined);
    if (apiHits.length === 0 && focus === "project") {
      apiHits = await tavilyApiHits(searched, limit, tavilyApiKey, fetchImpl, "month");
    }
    if (apiHits.length === 0) {
      const web = await htmlSearch(query, limit, fetchImpl, focus);
      const parsed = mergeHits(parseSearchHits(web.text, limit), parseSearchHits(web.extra, limit), limit);
      apiHits = preferAtsHits(parsed, limit);
    }
    const ordered = preferAtsHits(apiHits, limit);
    const hits = await scrapeHits(ordered, limit, fetchImpl);
    if (hits.length > 0) {
      return { hits, inputTokens: 0, outputTokens: 0 };
    }
    return {
      hits: [],
      inputTokens: 0,
      outputTokens: 0,
      note: emptySearchNote({ text: "", extra: "" }, ordered),
    };
  } catch (error) {
    rethrowIfAborted(error);
    const detail = error instanceof Error ? error.message : "Web search failed.";
    return { hits: [], inputTokens: 0, outputTokens: 0, note: detail };
  }
}

/** Tavily Search API — free Researcher plan (no credit card). */
export async function tavilyApiHits(
  query: string,
  limit: number,
  apiKey: string,
  fetchImpl: typeof fetch,
  timeRange?: "day" | "week" | "month" | "year",
): Promise<SearchHit[]> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 20_000);
  try {
    const response = await fetchImpl("https://api.tavily.com/search", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        max_results: Math.min(Math.max(limit, 1), 20),
        search_depth: "basic",
        include_answer: false,
        ...(timeRange ? { time_range: timeRange } : {}),
      }),
    });
    if (!response.ok) return [];
    const body = (await response.json()) as {
      results?: { url?: unknown; title?: unknown; content?: unknown }[];
    };
    const rows = Array.isArray(body.results) ? body.results : [];
    const hits: SearchHit[] = [];
    for (const row of rows) {
      if (hits.length >= limit) break;
      if (!row || typeof row.url !== "string") continue;
      const url = canonicalUrl(row.url);
      if (!url || isSensitiveUrl(url) || isAutomationBlocked(url)) continue;
      hits.push({
        url,
        title: clip(typeof row.title === "string" ? row.title : "", 180),
        snippet: clip(typeof row.content === "string" ? row.content : "", 500),
      });
    }
    return hits;
  } catch (error) {
    if (isAbortError(error) && !timedOut) throw abortError();
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Prefer Greenhouse / Lever / Ashby / Wellfound / YC board URLs so expandJobBoardUrls can explode openings. */
export function preferAtsHits(hits: SearchHit[], limit: number): SearchHit[] {
  const boards: SearchHit[] = [];
  const rest: SearchHit[] = [];
  for (const hit of hits) {
    if (isAtsBoardHost(hit.url) || isPublicJobBoardUrl(hit.url)) boards.push(hit);
    else rest.push(hit);
  }
  return [...boards, ...rest].slice(0, Math.max(1, limit));
}

export function emptySearchNote(asked: Pick<Asked, "text" | "extra">, parsed: SearchHit[]): string {
  const said = clip([asked.text, asked.extra].filter(Boolean).join("\n").trim(), 400);
  if (parsed.length > 0) {
    const urls = parsed.slice(0, 3).map((hit) => hit.url).join(", ");
    const loaded = `Found ${parsed.length} url${parsed.length === 1 ? "" : "s"} but none could be loaded (${urls}).`;
    return said ? `${loaded} Model said: ${said}` : loaded;
  }
  if (said) return `Model said: ${said}`;
  return "The model returned no pages.";
}

function isAtsBoardHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host.includes("greenhouse.io")
      || host.includes("lever.co")
      || host.includes("ashbyhq.com")
      || host.includes("wellfound.com")
      || host.includes("workatastartup.com")
    );
  } catch {
    return false;
  }
}

async function scrapeHits(parsed: SearchHit[], limit: number, fetchImpl: typeof fetch): Promise<SearchHit[]> {
  const hits: SearchHit[] = [];
  for (const hit of parsed) {
    if (hits.length >= limit) break;
    const page = await scrapePage(fetchImpl, hit.url);
    if (page === null) {
      // Keep ATS board URLs even when the HTML page will not scrape; the agent expands them via public APIs.
      if (!isAtsBoardHost(hit.url)) continue;
      const url = canonicalUrl(hit.url);
      if (!url) continue;
      hits.push({
        url,
        title: clip(hit.title || url, 180),
        snippet: clip(hit.snippet, 500),
      });
      continue;
    }
    hits.push({
      url: page.url,
      title: clip(page.title || hit.title || page.url, 180),
      snippet: clip(page.snippet || hit.snippet, 500),
    });
  }
  return hits;
}

function mergeHits(primary: SearchHit[], extra: SearchHit[], limit: number): SearchHit[] {
  const found = new Map<string, SearchHit>();
  for (const hit of [...primary, ...extra]) {
    if (found.size >= limit) break;
    if (!found.has(hit.url)) found.set(hit.url, hit);
  }
  return [...found.values()];
}

export function parseSearchHits(text: string, limit: number): SearchHit[] {
  const found = new Map<string, SearchHit>();
  const add = (url: string, title = "", snippet = "") => {
    if (found.size >= limit) return;
    const canonical = canonicalUrl(url);
    if (!canonical || found.has(canonical)) return;
    if (isSensitiveUrl(canonical) || isAutomationBlocked(canonical)) return;
    found.set(canonical, { url: canonical, title: clip(title, 180), snippet: clip(snippet, 500) });
  };

  const parsed = jsonFrom(text);
  for (const row of rowsFrom(parsed)) add(row.url, row.title, row.snippet);
  if (found.size === 0) {
    for (const match of text.matchAll(/https:\/\/[^\s"'<>)\\]+/g)) add(match[0]);
  }
  return [...found.values()];
}

function jsonFrom(text: string): unknown | null {
  const direct = parseJsonValue(text);
  if (direct) return direct;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return parseJsonValue(text.slice(start, end + 1));
}

function rowsFrom(value: unknown): { url: string; title: string; snippet: string }[] {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? ((value as { results?: unknown; items?: unknown }).results ?? (value as { items?: unknown }).items)
      : [];
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as { url?: unknown; title?: unknown; snippet?: unknown };
    if (typeof row.url !== "string") return [];
    return [{
      url: row.url,
      title: typeof row.title === "string" ? row.title : "",
      snippet: typeof row.snippet === "string" ? row.snippet : "",
    }];
  });
}

export function searchGuidance(focus?: CommunityType): string {
  if (focus === "project") {
    return [
      "Skip login walls and LinkedIn.",
      "Prefer recent public job openings on Ashby, Greenhouse, Lever, Wellfound, YC Work at a Startup, and company /careers pages that match the role and profile.",
      "Skip funding roundups, investor lists, startups-to-watch listicles, and industry blogs unless the page is an actual open role.",
    ].join(" ");
  }
  if (focus === "connecting") {
    return "Skip login walls and LinkedIn. Prefer public event pages, venue calendars, and ticket listings.";
  }
  return "Skip login walls and LinkedIn. Include case studies on the person's own site, their GitHub account, and their X or Twitter account and posts.";
}

export function similarSearchQuery(url: string, focus?: CommunityType): string {
  if (focus === "project") return `recent job listings like ${url}`;
  return `pages similar to ${url}`;
}

export function searchPrompt(query: string, limit: number, focus?: CommunityType): string {
  return [
    "Find public pages for this community. Follow the community profile for what to look for and what to leave out. Also use the name and the pages already on it.",
    query,
    "Return only JSON: {\"results\":[{\"url\":\"\",\"title\":\"\",\"snippet\":\"\"}]}",
    `Include at most ${limit} pages.`,
    "Every url must be a real https page from the search. Do not invent urls.",
    searchGuidance(focus),
    "Prefer pages like the ones already on the page and the ones marked liked. Leave out topics marked skipped.",
  ].join("\n");
}

async function askProvider(
  provider: Provider,
  apiKey: string,
  model: string,
  query: string,
  limit: number,
  fetchImpl: typeof fetch,
  focus?: CommunityType,
): Promise<{ text: string; extra: string; inputTokens: number; outputTokens: number }> {
  const prompt = searchPrompt(query, limit, focus);
  if (provider === "anthropic") return anthropicSearch(apiKey, model, prompt, fetchImpl);
  if (provider === "openai") return openAISearch(apiKey, model, prompt, fetchImpl);
  // OpenRouter has no built-in grounding; use public HTML search (Tavily covers project looks).
  if (provider === "openrouter") return htmlSearch(query, limit, fetchImpl, focus);
  return googleSearch(apiKey, model, query, limit, prompt, fetchImpl, focus);
}

async function anthropicSearch(apiKey: string, model: string, prompt: string, fetchImpl: typeof fetch) {
  const payload = await postJson(
    fetchImpl,
    "https://api.anthropic.com/v1/messages",
    {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "web-search-2025-03-05",
    },
    {
      model,
      max_tokens: 1200,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
      messages: [{ role: "user", content: prompt }],
    },
    "Anthropic",
  );
  const plain = payload.body ? payload : await postJson(
    fetchImpl,
    "https://api.anthropic.com/v1/messages",
    {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    {
      model,
      max_tokens: 1200,
      temperature: 0,
      messages: [{ role: "user", content: prompt }],
    },
    "Anthropic",
  );
  if (!plain.body) throw new Error(searchFailure(plain.error ?? payload.error));
  const body = plain.body;
  const blocks = Array.isArray(body.content) ? body.content : [];
  const texts: string[] = [];
  const urls: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const record = block as {
      type?: string;
      text?: string;
      content?: unknown;
      citations?: { url?: string; title?: string; cited_text?: string }[];
    };
    if (typeof record.text === "string") texts.push(record.text);
    for (const citation of record.citations ?? []) {
      if (citation.url) urls.push(JSON.stringify({ url: citation.url, title: citation.title ?? "", snippet: citation.cited_text ?? "" }));
    }
    if (record.type === "web_search_tool_result" && Array.isArray(record.content)) {
      for (const item of record.content) {
        if (!item || typeof item !== "object") continue;
        const hit = item as { url?: string; title?: string };
        if (hit.url) urls.push(JSON.stringify({ url: hit.url, title: hit.title ?? "", snippet: "" }));
      }
    }
  }
  const usage = body.usage as { input_tokens?: number; output_tokens?: number } | undefined;
  return {
    text: texts.join("\n"),
    extra: urls.join("\n"),
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
  };
}

async function openAISearch(apiKey: string, model: string, prompt: string, fetchImpl: typeof fetch) {
  const payload = await postJson(
    fetchImpl,
    "https://api.openai.com/v1/responses",
    { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    { model, tools: [{ type: "web_search" }], input: prompt },
    "OpenAI",
  );
  if (!payload.body) {
    const plain = await postJson(
      fetchImpl,
      "https://api.openai.com/v1/chat/completions",
      { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      {
        model,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
      },
      "OpenAI",
    );
    if (!plain.body) throw new Error(searchFailure(plain.error ?? payload.error));
    const text = (plain.body.choices as { message?: { content?: string } }[] | undefined)?.[0]?.message?.content ?? "";
    const usage = plain.body.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    return {
      text,
      extra: "",
      inputTokens: usage?.prompt_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0,
    };
  }
  const output = Array.isArray(payload.body.output) ? payload.body.output : [];
  const texts: string[] = [];
  const urls: string[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const record = part as { text?: string; annotations?: { url?: string; title?: string }[] };
      if (typeof record.text === "string") texts.push(record.text);
      for (const annotation of record.annotations ?? []) {
        if (annotation.url) urls.push(JSON.stringify({ url: annotation.url, title: annotation.title ?? "", snippet: "" }));
      }
    }
  }
  const usage = payload.body.usage as { input_tokens?: number; output_tokens?: number } | undefined;
  return {
    text: texts.join("\n"),
    extra: urls.join("\n"),
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
  };
}

const FREE_GROUNDING_MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash"];

function googleSearchModels(requested: string): string[] {
  const models = [...FREE_GROUNDING_MODELS];
  if (/gemini-2\.5/i.test(requested)) models.unshift(requested);
  return [...new Set(models)];
}

async function googleSearch(
  apiKey: string,
  model: string,
  query: string,
  limit: number,
  prompt: string,
  fetchImpl: typeof fetch,
  focus?: CommunityType,
) {
  const errors: string[] = [];
  for (const searchModel of googleSearchModels(model)) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(searchModel)}:generateContent`;
    const headers = { "content-type": "application/json", "x-goog-api-key": apiKey };
    const withSearch = await postJson(
      fetchImpl,
      endpoint,
      headers,
      {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
      },
      "Google",
    );
    const plain = withSearch.body || !isRetryable(withSearch.error)
      ? withSearch
      : await postJson(
        fetchImpl,
        endpoint,
        headers,
        { contents: [{ role: "user", parts: [{ text: prompt }] }] },
        "Google",
      );
    if (plain.body) return googleAnswer(plain.body);
    const error = plain.error ?? withSearch.error;
    if (error) errors.push(error);
    if (!error?.includes("returned 404")) break;
  }
  const missing = errors.length > 0 && errors.every((error) => error.includes("returned 404"));
  if (missing) return htmlSearch(query, limit, fetchImpl, focus);
  throw new Error(groundingFailure(errors));
}

const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml",
};

function profileFocus(profile: string): string {
  const plain = profile.replace(/\s+/g, " ").trim();
  if (!plain) return "";
  const sentence = plain.split(/(?<=[.!?])\s+/)[0] ?? plain;
  return sentence.replace(/[.!?]+$/, "").slice(0, 140);
}

const PROJECT_BOARD_QUERY = 'ashby OR greenhouse OR lever OR wellfound OR "work at a startup"';

export function htmlSearchQuery(query: string, focus?: CommunityType): string {
  const similarJob = query.match(/recent job listings like\s+(https?:\/\/\S+)/i)?.[1];
  if (similarJob) {
    const host = hostnameOf(similarJob) ?? similarJob;
    return `${host} similar jobs ${PROJECT_BOARD_QUERY}`.slice(0, 240);
  }
  const similar = query.match(/pages similar to\s+(https?:\/\/\S+)/i)?.[1];
  if (similar) return hostnameOf(similar) ?? similar;
  if (focus === "project") {
    const named =
      query.match(/^Name:\s*"([^"]+)"/m)?.[1]?.trim() ??
      query.match(/^Name:\s*(.+)$/m)?.[1]?.trim() ??
      "";
    const lookFor = query.match(/^Look for:\s*(.+)$/m)?.[1]?.replace(/;/g, " ").replace(/\s+/g, " ").trim() ?? "";
    const role = (lookFor || named).replace(/\b(job|jobs|applications?|openings?|roles?|hiring|careers?|listings?|board|boards)\b/gi, " ").replace(/\s+/g, " ").trim();
    const year = new Date().getFullYear();
    if (role) return `${role} jobs ${PROJECT_BOARD_QUERY} (${year} OR hiring)`.slice(0, 240);
  }
  const named = query.match(/^Name:\s*"([^"]+)"/m)?.[1]?.trim() ?? "";
  const lookFor = query.match(/^Look for:\s*(.+)$/m)?.[1]?.replace(/;/g, " ").replace(/\s+/g, " ").trim() ?? "";
  const profile = query.match(/^(?:Community profile|Taste):\s*(.+)$/m)?.[1]?.trim() ?? "";
  const topic = lookFor || profileFocus(profile);
  const hosts = [...new Set([...query.split(/^Skipped:/m)[0].matchAll(/https?:\/\/\S+/g)].flatMap((match) => hostnameOf(match[0]) ?? []))].slice(0, 4);
  const parts = [named, topic, ...hosts].filter(Boolean);
  if (parts.length > 0) return parts.join(" ").slice(0, 240);
  return query.replace(/\s+/g, " ").trim().slice(0, 240);
}

async function htmlSearch(
  query: string,
  limit: number,
  fetchImpl: typeof fetch,
  focus?: CommunityType,
) {
  const searched = htmlSearchQuery(query, focus);
  const brave = await braveHits(searched, limit, fetchImpl);
  if (brave.length > 0) return packedHits(brave);
  const duckHtml = await fetchHtml(fetchImpl, `https://html.duckduckgo.com/html/?q=${encodeURIComponent(searched)}`);
  const challenged = Boolean(duckHtml?.includes("anomaly-modal"));
  const duckHits = duckHtml && !challenged ? parseDuckDuckGo(duckHtml, limit) : [];
  if (duckHits.length === 0) {
    throw new Error(challenged ? "Web search failed. The search asked for a challenge." : "Web search failed. The search returned nothing.");
  }
  return packedHits(duckHits);
}

function packedHits(hits: SearchHit[]) {
  return { text: "", extra: hits.map((hit) => JSON.stringify(hit)).join("\n"), inputTokens: 0, outputTokens: 0 };
}

async function braveHits(query: string, limit: number, fetchImpl: typeof fetch): Promise<SearchHit[]> {
  const html = await fetchHtml(fetchImpl, `https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`);
  if (!html) return [];
  return parseBrave(html, limit);
}

async function fetchHtml(fetchImpl: typeof fetch, url: string): Promise<string | null> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15_000);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: BROWSER_HEADERS });
    if (!response.ok) return null;
    return await response.text();
  } catch (error) {
    if (isAbortError(error) && !timedOut) throw abortError();
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function parseDuckDuckGo(html: string, limit: number): SearchHit[] {
  const snippets = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\//g)].map((match) => decodeHtml(match[1] ?? ""));
  const hits: SearchHit[] = [];
  let snippetIndex = 0;
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    if (hits.length >= limit) break;
    const attrs = match[1] ?? "";
    if (!attrs.includes("result__a")) continue;
    const href = attrs.match(/href="([^"]+)"/i)?.[1] ?? "";
    const url = duckTarget(href);
    if (!url) continue;
    hits.push({
      url,
      title: clip(decodeHtml(match[2] ?? ""), 180),
      snippet: clip(snippets[snippetIndex] ?? "", 500),
    });
    snippetIndex += 1;
  }
  return hits;
}

export function parseBrave(html: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const block of html.split(/class="result-content/).slice(1)) {
    if (hits.length >= limit) break;
    const href = block.match(/<a\b[^>]*href="(https?:\/\/[^"]+)"/i)?.[1] ?? "";
    const url = braveTarget(href);
    if (!url) continue;
    const title = block.match(/search-snippet-title[^"]*"[^>]*>([\s\S]*?)<\//)?.[1] ?? "";
    const snippet = block.match(/line-clamp-dynamic[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
    hits.push({
      url,
      title: clip(decodeHtml(title), 180),
      snippet: clip(decodeHtml(snippet), 500),
    });
  }
  return hits;
}

function braveTarget(href: string): string {
  const raw = decodeHtml(href);
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (url.hostname === "search.brave.com" || url.hostname.endsWith(".brave.com")) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function duckTarget(href: string): string {
  const raw = decodeHtml(href);
  try {
    const url = new URL(raw, "https://duckduckgo.com");
    return url.searchParams.get("uddg") || (url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "");
  } catch {
    return "";
  }
}

function decodeHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function groundingFailure(errors: string[]): string {
  const missing = errors.length > 0 && errors.every((error) => error.includes("returned 404"));
  if (missing) {
    return "Web search failed. Free Google keys search with Gemini 2.5, and this key can't use that model. Google Search on Gemini 3 needs a billed plan.";
  }
  return searchFailure(errors.at(-1) ?? null);
}

function googleAnswer(body: Record<string, unknown>) {
  const candidate = (body.candidates as {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] };
  }[] | undefined)?.[0];
  const text = candidate?.content?.parts?.flatMap((part) => (part.thought ? [] : [part.text ?? ""])).join("") ?? "";
  const urls = (candidate?.groundingMetadata?.groundingChunks ?? []).flatMap((chunk) => {
    const uri = chunk.web?.uri;
    if (!uri) return [];
    return [JSON.stringify({ url: uri, title: chunk.web?.title ?? "", snippet: "" })];
  });
  const usage = body.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
  return {
    text,
    extra: urls.join("\n"),
    inputTokens: usage?.promptTokenCount ?? 0,
    outputTokens: usage?.candidatesTokenCount ?? 0,
  };
}

function searchFailure(detail: string | null): string {
  return detail ? `Web search failed. ${detail}` : "Web search failed. Check the API key in Settings.";
}

function isRetryable(error: string | null): boolean {
  return Boolean(error?.includes("returned 400"));
}

type JsonPost = { body: Record<string, unknown> | null; error: string | null };

const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  label: string,
): Promise<JsonPost> {
  let last: JsonPost = { body: null, error: null };
  for (let attempt = 0; attempt < 3; attempt++) {
    last = await postJsonOnce(fetchImpl, url, headers, body, label);
    if (last.body) return last;
    const status = statusFromError(last.error);
    if (!status || !TRANSIENT_STATUSES.has(status) || attempt === 2) return last;
    await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
  }
  return last;
}

async function postJsonOnce(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  label: string,
): Promise<JsonPost> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 45_000);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = clip(await errorDetail(response), 240);
      return { body: null, error: detail ? `${label} returned ${response.status}: ${detail}` : `${label} returned ${response.status}` };
    }
    return { body: (await response.json()) as Record<string, unknown>, error: null };
  } catch (error) {
    if (isAbortError(error) && !timedOut) throw abortError();
    const detail = timedOut ? "timed out" : error instanceof Error ? error.message : "request failed";
    return { body: null, error: `${label} request failed: ${detail}` };
  } finally {
    clearTimeout(timer);
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && (error.name === "AbortError" || /aborted/i.test(error.message))) ||
    (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError")
  );
}

function abortError(): DOMException {
  return new DOMException("This operation was aborted", "AbortError");
}

function rethrowIfAborted(error: unknown): void {
  if (!isAbortError(error)) return;
  throw error instanceof DOMException ? error : abortError();
}

function statusFromError(error: string | null): number | null {
  const match = error?.match(/returned (\d{3})\b/);
  return match ? Number(match[1]) : null;
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: { message?: string } | string; message?: string };
    if (typeof payload.error === "string") return payload.error;
    if (payload.error && typeof payload.error.message === "string") return payload.error.message;
    if (typeof payload.message === "string") return payload.message;
  } catch {
    return "";
  }
  return "";
}

async function scrapePage(fetchImpl: typeof fetch, url: string): Promise<{ url: string; title: string; snippet: string } | null> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 8_000);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "Kom/0.1", accept: "text/html,text/plain" },
    });
    if (response.status === 404 || response.status === 410) return null;
    const landed = landedUrl(response.url || url);
    if (!landed) return null;
    if (!response.ok) return { url: landed, title: "", snippet: "" };
    const type = response.headers.get("content-type") ?? "";
    if (type && !type.includes("html") && !type.includes("text") && !type.includes("xml")) return { url: landed, title: "", snippet: "" };
    const html = (await response.text()).slice(0, 150_000);
    const title = clip(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "", 180);
    const description = clip(
      html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1]
        ?? html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i)?.[1]
        ?? html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']*)["']/i)?.[1]
        ?? "",
      500,
    );
    return { url: landed, title, snippet: description };
  } catch (error) {
    if (isAbortError(error) && !timedOut) throw abortError();
    const landed = landedUrl(url);
    return landed ? { url: landed, title: "", snippet: "" } : null;
  } finally {
    clearTimeout(timer);
  }
}

function landedUrl(input: string): string | null {
  const canonical = canonicalUrl(input);
  if (!canonical || isGroundingRedirect(canonical)) return null;
  if (isSensitiveUrl(canonical) || isAutomationBlocked(canonical)) return null;
  return canonical;
}

function isGroundingRedirect(url: string): boolean {
  try {
    return new URL(url).hostname === "vertexaisearch.cloud.google.com";
  } catch {
    return false;
  }
}
