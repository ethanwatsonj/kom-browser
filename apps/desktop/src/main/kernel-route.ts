import { isAutomationBlocked, isSensitiveUrl } from "@kom/core";

export function shouldUseKernel(url: string, init?: RequestInit): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (isSensitiveUrl(url) || isAutomationBlocked(url)) return false;
  if (isApiOrFeedUrl(url)) return false;
  if (isSearchEngineUrl(url)) return false;
  const accept = headerValue(init?.headers, "accept").toLowerCase();
  if (!accept) return false;
  if (accept.includes("application/json") || accept.includes("github+json")) return false;
  if (accept.includes("application/rss") || accept.includes("application/atom") || accept.includes("application/xml") || accept.includes("text/xml")) {
    return false;
  }
  return accept.includes("text/html");
}

export function isSearchEngineUrl(url: string): boolean {
  return url.includes("://html.duckduckgo.com/") || url.includes("://search.brave.com/");
}

function isApiOrFeedUrl(url: string): boolean {
  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  return (
    hostname === "api.github.com" ||
    hostname === "boards-api.greenhouse.io" ||
    hostname === "api.lever.co" ||
    hostname.endsWith(".ashbyhq.com") ||
    hostname === "html.duckduckgo.com" ||
    hostname === "search.brave.com"
  );
}

function headerValue(headers: HeadersInit | undefined, name: string): string {
  if (!headers) return "";
  if (headers instanceof Headers) return headers.get(name) ?? "";
  if (Array.isArray(headers)) {
    const match = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return match?.[1] ?? "";
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((entry) => entry.toLowerCase() === name.toLowerCase());
  return key ? record[key] : "";
}
