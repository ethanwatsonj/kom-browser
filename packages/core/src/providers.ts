import type { CostRates } from "./cost.ts";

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

export function createGoogle(apiKey: string, model: string, fetchImpl: typeof fetch = fetch) {
  return {
    id: model,
    async complete(request: { system: string; user: string; maxTokens?: number }) {
      const response = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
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
      );
      if (!response.ok) throw new Error(`Google returned ${response.status}`);
      const payload = (await response.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
      return {
        text,
        inputTokens: payload.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: payload.usageMetadata?.candidatesTokenCount ?? 0,
      };
    },
  };
}

export function defaultRates(modelId: string): CostRates {
  if (modelId.includes("mini") || modelId.includes("flash") || modelId.includes("gemini")) {
    return { inputPerMillion: 0.15, outputPerMillion: 0.6 };
  }
  if (modelId.includes("haiku")) return { inputPerMillion: 1, outputPerMillion: 5 };
  return { inputPerMillion: 3, outputPerMillion: 15 };
}
