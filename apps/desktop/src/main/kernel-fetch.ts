import Kernel, { APIError } from "@onkernel/sdk";
import { net } from "electron";
import type { Store } from "./db";
import { isSearchEngineUrl, shouldUseKernel } from "./kernel-route";
import { getSecret } from "./secrets";

export { shouldUseKernel } from "./kernel-route";

const HEADLESS_USD_PER_SEC = 0.0000166667;
const NAV_TIMEOUT_MS = 15_000;
const MAX_SESSION_MS = 3 * 60_000;

export type KernelSessionStats = {
  enabled: boolean;
  sessionId: string | null;
  navigations: number;
  fallbacks: number;
  estimatedUsd: number;
  creditExhausted: boolean;
};

export type AgentFetchHandle = {
  fetch: typeof fetch;
  searchFetch: typeof fetch;
  dispose: () => Promise<void>;
  stats: () => KernelSessionStats;
};

type KernelPageResult = {
  url: string;
  html: string;
  status: number;
};

class KernelHtmlResponse extends Response {
  #finalUrl: string;

  constructor(body: string, init: { status: number; url: string }) {
    super(body, {
      status: init.status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    this.#finalUrl = init.url;
  }

  override get url(): string {
    return this.#finalUrl;
  }
}

export function kernelConfigured(store: Store): boolean {
  return store.setting("kernel.enabled") === "1" && Boolean(getSecret("kernel"));
}

export function createAgentFetch(store: Store): AgentFetchHandle {
  if (!kernelConfigured(store)) {
    return passthroughHandle(false);
  }

  const apiKey = getSecret("kernel");
  if (!apiKey) return passthroughHandle(false);

  const client = new Kernel({ apiKey });
  let sessionId: string | null = null;
  let creating: Promise<string | null> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let navigations = 0;
  let fallbacks = 0;
  let activeMs = 0;
  let creditExhausted = false;
  let disposed = false;
  const startedAt = Date.now();

  async function ensureSession(): Promise<string | null> {
    if (disposed || creditExhausted) return null;
    if (Date.now() - startedAt > MAX_SESSION_MS) return null;
    if (sessionId) return sessionId;
    if (creating) return creating;
    creating = (async () => {
      try {
        const browser = await client.browsers.create({
          headless: true,
          stealth: true,
          timeout_seconds: 120,
        });
        sessionId = browser.session_id;
        return sessionId;
      } catch (error) {
        if (isCreditExhausted(error)) creditExhausted = true;
        return null;
      } finally {
        creating = null;
      }
    })();
    return creating;
  }

  async function loadPage(url: string): Promise<KernelPageResult | null> {
    const id = await ensureSession();
    if (!id) return null;
    const started = Date.now();
    try {
      const response = await client.browsers.playwright.execute(id, {
        code: [
          `await page.goto(${JSON.stringify(url)}, { waitUntil: "domcontentloaded", timeout: ${NAV_TIMEOUT_MS} });`,
          "return { url: page.url(), html: await page.content(), status: 200 };",
        ].join("\n"),
        timeout_sec: Math.ceil(NAV_TIMEOUT_MS / 1000) + 5,
      });
      activeMs += Date.now() - started;
      if (!response.success) return null;
      const result = response.result as KernelPageResult | null;
      if (!result || typeof result.html !== "string" || typeof result.url !== "string") return null;
      navigations += 1;
      return {
        url: result.url,
        html: result.html,
        status: typeof result.status === "number" ? result.status : 200,
      };
    } catch (error) {
      activeMs += Date.now() - started;
      if (isCreditExhausted(error)) creditExhausted = true;
      return null;
    }
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.then(work, work);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const kernelFetch: typeof fetch = async (input, init) => {
    const url = requestUrl(input);
    if (!shouldUseKernel(url, init) || creditExhausted || disposed) {
      return fetch(input, init);
    }
    const page = await enqueue(() => loadPage(url));
    if (!page) {
      fallbacks += 1;
      return fetch(input, init);
    }
    return new KernelHtmlResponse(page.html, { status: page.status, url: page.url });
  };

  const kernelSearchFetch: typeof fetch = async (input, init) => {
    const url = requestUrl(input);
    if (isSearchEngineUrl(url)) {
      return net.fetch(url, init) as Promise<Response>;
    }
    return kernelFetch(input, init);
  };

  return {
    fetch: kernelFetch,
    searchFetch: kernelSearchFetch,
    async dispose() {
      disposed = true;
      const id = sessionId;
      sessionId = null;
      if (!id) return;
      try {
        await client.browsers.deleteByID(id);
      } catch {
        // Session may already be gone after timeout or credit pause.
      }
    },
    stats: () => ({
      enabled: true,
      sessionId,
      navigations,
      fallbacks,
      estimatedUsd: Number(((activeMs / 1000) * HEADLESS_USD_PER_SEC).toFixed(4)),
      creditExhausted,
    }),
  };
}

function passthroughHandle(enabled: boolean): AgentFetchHandle {
  return {
    fetch,
    searchFetch: nativeSearchFetch,
    dispose: async () => undefined,
    stats: () => ({
      enabled,
      sessionId: null,
      navigations: 0,
      fallbacks: 0,
      estimatedUsd: 0,
      creditExhausted: false,
    }),
  };
}

function nativeSearchFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = requestUrl(input);
  if (isSearchEngineUrl(url)) {
    return net.fetch(url, init) as Promise<Response>;
  }
  return fetch(input, init);
}

function isCreditExhausted(error: unknown): boolean {
  if (error instanceof APIError && error.status === 403) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /403|credit|spending cap|usage limit|quota/i.test(message);
}

function requestUrl(input: RequestInfo | URL): string {
  if (input instanceof URL) return input.href;
  if (typeof input === "string") return input;
  return input.url;
}
