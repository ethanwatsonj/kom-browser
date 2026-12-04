import type { CostRates } from "./cost.ts";

const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;

export function createAnthropic(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: model,
    async complete(request: { system: string; user: string; maxTokens?: number; signal?: AbortSignal }) {
      return postComplete({
        label: "Anthropic",
        signal: request.signal,
        run: () =>
          fetchImpl("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": apiKey,
              "anthropic-version": "2023-06-01",
            },
            signal: request.signal,
            body: JSON.stringify({
              model,
              max_tokens: request.maxTokens ?? 800,
              temperature: 0,
              system: request.system,
              messages: [{ role: "user", content: request.user }],
            }),
          }),
        read: async (payload) => {
          const body = payload as {
            content?: { type: string; text?: string }[];
            usage?: { input_tokens?: number; output_tokens?: number };
          };
          const text = body.content?.find((block) => block.type === "text")?.text ?? "";
          return {
            text,
            inputTokens: body.usage?.input_tokens ?? 0,
            outputTokens: body.usage?.output_tokens ?? 0,
          };
        },
      });
    },
  };
}

export function createOpenAI(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return openAiCompatible({
    label: "OpenAI",
    apiKey,
    model,
    url: "https://api.openai.com/v1/chat/completions",
    fetchImpl,
  });
}

/** OpenRouter BYOK — OpenAI-compatible chat completions. Default free router: openrouter/free. */
export function createOpenRouter(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return openAiCompatible({
    label: "OpenRouter",
    apiKey,
    model,
    url: "https://openrouter.ai/api/v1/chat/completions",
    fetchImpl,
    headers: {
      "HTTP-Referer": "https://github.com/kom-browser/kom",
      "X-Title": "Kom",
    },
  });
}

function openAiCompatible(input: {
  label: string;
  apiKey: string;
  model: string;
  url: string;
  fetchImpl: typeof fetch;
  headers?: Record<string, string>;
}) {
  return {
    id: input.model,
    async complete(request: { system: string; user: string; maxTokens?: number; signal?: AbortSignal }) {
      return postComplete({
        label: input.label,
        signal: request.signal,
        run: () =>
          input.fetchImpl(input.url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              Authorization: `Bearer ${input.apiKey}`,
              ...input.headers,
            },
            signal: request.signal,
            body: JSON.stringify({
              model: input.model,
              temperature: 0,
              max_tokens: request.maxTokens ?? 800,
              response_format: { type: "json_object" },
              messages: [
                { role: "system", content: request.system },
                { role: "user", content: request.user },
              ],
            }),
          }),
        read: async (payload) => {
          const body = payload as {
            choices?: { message?: { content?: string } }[];
            usage?: { prompt_tokens?: number; completion_tokens?: number };
          };
          return {
            text: body.choices?.[0]?.message?.content ?? "",
            inputTokens: body.usage?.prompt_tokens ?? 0,
            outputTokens: body.usage?.completion_tokens ?? 0,
          };
        },
      });
    },
  };
}

export function createGoogle(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: model,
    async complete(request: { system: string; user: string; maxTokens?: number; signal?: AbortSignal }) {
      return postComplete({
        label: "Google",
        signal: request.signal,
        run: () =>
          fetchImpl(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: "POST",
              headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
              signal: request.signal,
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: request.system }] },
                contents: [{ role: "user", parts: [{ text: request.user }] }],
                generationConfig: {
                  temperature: 0,
                  maxOutputTokens: request.maxTokens ?? 800,
                  responseMimeType: "application/json",
                },
              }),
            },
          ),
        read: async (payload) => {
          const body = payload as {
            candidates?: { content?: { parts?: { text?: string }[] } }[];
            usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
          };
          const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
          return {
            text,
            inputTokens: body.usageMetadata?.promptTokenCount ?? 0,
            outputTokens: body.usageMetadata?.candidatesTokenCount ?? 0,
          };
        },
      });
    },
  };
}

export function defaultRates(modelId: string): CostRates {
  if (modelId.includes(":free") || modelId === "openrouter/free" || modelId.includes("openrouter/free")) {
    return { inputPerMillion: 0, outputPerMillion: 0 };
  }
  if (modelId.includes("mini") || modelId.includes("flash") || modelId.includes("gemini")) {
    return { inputPerMillion: 0.15, outputPerMillion: 0.6 };
  }
  if (modelId.includes("haiku")) return { inputPerMillion: 1, outputPerMillion: 5 };
  return { inputPerMillion: 3, outputPerMillion: 15 };
}

export function providerErrorMessage(label: string, status: number): string {
  if (status === 503) return `${label} is temporarily overloaded. Try again in a moment.`;
  if (status === 429) return `${label} rate-limited the request. Try again in a moment.`;
  return `${label} returned ${status}`;
}

async function postComplete(input: {
  label: string;
  signal?: AbortSignal;
  run: () => Promise<Response>;
  read: (payload: unknown) => Promise<{ text: string; inputTokens: number; outputTokens: number }>;
}) {
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (input.signal?.aborted) throw abortError();
    let response: Response;
    try {
      response = await input.run();
    } catch (error) {
      if (isAbortError(error) || input.signal?.aborted) throw abortError();
      throw error;
    }
    if (response.ok) return input.read(await response.json());
    lastStatus = response.status;
    if (!TRANSIENT_STATUSES.has(response.status) || attempt === MAX_ATTEMPTS - 1) break;
    await sleep(400 * 2 ** attempt, input.signal);
  }
  throw new Error(providerErrorMessage(input.label, lastStatus));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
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
