import type { CostRates } from "./cost.ts";

export function createExa(apiKey: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: "exa" as const,
    async search(query: string, limit: number) {
      return exa(fetchImpl, apiKey, "https://api.exa.ai/search", { query, numResults: limit });
    },
    async findSimilar(url: string, limit: number) {
      return exa(fetchImpl, apiKey, "https://api.exa.ai/findSimilar", {
        url,
        numResults: limit,
        excludeSourceDomain: true,
      });
    },
  };
}

async function exa(fetchImpl: typeof fetch, apiKey: string, endpoint: string, body: Record<string, unknown>) {
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Exa returned ${response.status}`);
  const payload = (await response.json()) as { results?: { url?: string; title?: string; highlights?: string[] }[] };
  return (payload.results ?? []).flatMap((result) => {
    if (!result.url) return [];
    return [{ url: result.url, title: result.title ?? result.url, snippet: (result.highlights ?? []).join(" ") }];
  });
}

export function createBrave(apiKey: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: "brave" as const,
    async search(query: string, limit: number) {
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q", query);
      url.searchParams.set("count", String(limit));
      const response = await fetchImpl(url, { headers: { "X-Subscription-Token": apiKey, Accept: "application/json" } });
      if (!response.ok) throw new Error(`Brave returned ${response.status}`);
      const payload = (await response.json()) as {
        web?: { results?: { url?: string; title?: string; description?: string }[] };
      };
      return (payload.web?.results ?? []).flatMap((result) => {
        if (!result.url) return [];
        return [{ url: result.url, title: result.title ?? result.url, snippet: result.description ?? "" }];
      });
    },
  };
}

export function createAnthropic(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: model,
    async complete(request: { system: string; user: string; maxTokens?: number }) {
      const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: request.maxTokens ?? 800,
          temperature: 0,
          system: request.system,
          messages: [{ role: "user", content: request.user }],
        }),
      });
      if (!response.ok) throw new Error(`Anthropic returned ${response.status}`);
      const payload = (await response.json()) as {
        content?: { type: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = payload.content?.find((block) => block.type === "text")?.text ?? "";
      return {
        text,
        inputTokens: payload.usage?.input_tokens ?? 0,
        outputTokens: payload.usage?.output_tokens ?? 0,
      };
    },
  };
}

export function createOpenAI(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: model,
    async complete(request: { system: string; user: string; maxTokens?: number }) {
      const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: request.maxTokens ?? 800,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.user },
          ],
        }),
      });
      if (!response.ok) throw new Error(`OpenAI returned ${response.status}`);
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      return {
        text: payload.choices?.[0]?.message?.content ?? "",
        inputTokens: payload.usage?.prompt_tokens ?? 0,
        outputTokens: payload.usage?.completion_tokens ?? 0,
      };
    },
  };
}

export function defaultRates(modelId: string): CostRates {
  if (modelId.includes("mini")) return { inputPerMillion: 0.15, outputPerMillion: 0.6 };
  if (modelId.includes("haiku")) return { inputPerMillion: 1, outputPerMillion: 5 };
  return { inputPerMillion: 3, outputPerMillion: 15 };
}
