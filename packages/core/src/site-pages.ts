import { canonicalUrl } from "./canonical.ts";
import { clip } from "./text.ts";

export type PageLink = { url: string; title: string };

const UTILITY = new Set([
  "about",
  "archive",
  "contact",
  "resume",
  "privacy",
  "legal",
  "terms",
  "login",
  "signin",
  "signup",
  "sitemap",
]);

const GITHUB_SKIP = new Set([
  "about",
  "account",
  "apps",
  "codespaces",
  "collections",
  "copilot",
  "customer-stories",
  "education",
  "enterprise",
  "events",
  "explore",
  "features",
  "github",
  "issues",
  "login",
  "marketplace",
  "new",
  "nonprofit",
  "notifications",
  "open-source",
  "orgs",
  "organizations",
  "pricing",
  "pull",
  "readme",
  "search",
  "security",
  "settings",
  "signup",
  "site",
  "sponsors",
  "team",
  "topics",
  "trending",
]);

const SKIP_HANDLES = new Set([
  "home",
  "intent",
  "share",
  "search",
  "explore",
  "settings",
  "tos",
  "privacy",
  "login",
  "signup",
  "hashtag",
  "compose",
  "i",
  "jobs",
  "about",
]);

const ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|mp4|webm|woff2?|ttf|pdf|zip)$/i;

export function workLinks(html: string, pageUrl: string): PageLink[] {
  const base = canonicalUrl(pageUrl);
  if (!base) return [];
  const host = hostKey(new URL(base).hostname);
  const found = new Map<string, PageLink>();
  for (const anchor of anchors(html)) {
    const url = sameSitePage(anchor.href, base, host);
    if (!url || found.has(url)) continue;
    found.set(url, { url, title: linkTitle(anchor.text) });
    if (found.size >= 8) break;
  }
  return [...found.values()];
}

export function socialProfiles(html: string, pageUrl: string): string[] {
  const found: string[] = [];
  for (const anchor of anchors(html)) {
    const url = profileUrl(anchor.href, pageUrl);
    if (!url || found.includes(url)) continue;
    found.push(url);
    if (found.length >= 4) break;
  }
  return found;
}

export function postsFromProfile(
  html: string,
  profileUrl: string,
): { url: string; title: string; snippet: string }[] {
  const handle = handleOf(profileUrl);
  if (!handle) return [];
  const hits: { url: string; title: string; snippet: string }[] = [];
  const seen = new Set<string>();
  const pattern = new RegExp(`data-href="/${handle}/status/(\\d+)"`, "gi");
  for (const match of html.matchAll(pattern)) {
    const id = match[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const slice = html.slice(match.index ?? 0, (match.index ?? 0) + 12_000);
    const text = tweetText(slice);
    if (!text) continue;
    const url = `https://x.com/${handle}/status/${id}`;
    hits.push({ url, title: clip(text, 140), snippet: clip(text, 500) });
    if (hits.length >= 8) break;
  }
  return hits;
}

export function headingFrom(html: string): string {
  return clip(decode(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? ""), 180);
}

export function blurbFrom(html: string): string {
  const heading = headingFrom(html);
  const start = html.search(/<h1\b/i);
  const region = html.slice(start >= 0 ? start : 0, (start >= 0 ? start : 0) + 4_000);
  for (const match of region.matchAll(/>([^<]{40,})</g)) {
    const text = clip(decode(match[1] ?? ""), 500);
    if (text && text !== heading) return text;
  }
  const description =
    html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ??
    html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i)?.[1] ??
    "";
  return clip(decode(description), 500);
}

export function titleFrom(html: string): string {
  return clip(decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""), 180);
}

function anchors(html: string): { href: string; text: string }[] {
  const found: { href: string; text: string }[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = (match[1] ?? "").match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const value = href?.[1] ?? href?.[2] ?? "";
    if (!value) continue;
    found.push({ href: value, text: match[2] ?? "" });
  }
  return found;
}

function sameSitePage(href: string, base: string, host: string): string | null {
  const url = canonicalUrl(resolve(href, base));
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (hostKey(parsed.hostname) !== host || isPrivateHost(parsed.hostname)) return null;
  if (parsed.pathname === "/" || ASSET.test(parsed.pathname)) return null;
  const slug = parsed.pathname.split("/").filter(Boolean).at(-1)?.toLowerCase() ?? "";
  if (!slug || UTILITY.has(slug)) return null;
  return url;
}

function profileUrl(href: string, base: string): string | null {
  const url = canonicalUrl(resolve(href, base));
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = hostKey(parsed.hostname);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const handle = parts[0]?.toLowerCase() ?? "";
  if (parts.length !== 1 || !handle) return null;
  if (host === "x.com" || host === "twitter.com") {
    if (!/^[a-z0-9_]{1,15}$/.test(handle) || SKIP_HANDLES.has(handle)) return null;
    return `https://x.com/${handle}`;
  }
  if (host === "github.com") {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(handle) || GITHUB_SKIP.has(handle)) return null;
    return `https://github.com/${handle}`;
  }
  return null;
}

function handleOf(profileUrlValue: string): string {
  try {
    const handle = new URL(profileUrlValue).pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    return /^[a-z0-9_]{1,15}$/.test(handle) ? handle : "";
  } catch {
    return "";
  }
}

function tweetText(slice: string): string {
  for (const match of slice.matchAll(/dir="auto"[^>]*>([\s\S]*?)<\/div>/gi)) {
    const text = clip(decode(match[1] ?? ""), 500);
    if (text.length >= 12 && !/^[A-Z][a-z]{2} \d{1,2}$/.test(text)) return text;
  }
  const full = slice.match(/full_text:"((?:\\.|[^"\\])*)"/)?.[1];
  if (!full) return "";
  return clip(
    full
      .replace(/\\n/g, " ")
      .replace(/\\"/g, '"')
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
      .replace(/\\\\/g, "\\"),
    500,
  );
}

function linkTitle(value: string): string {
  const text = clip(decode(value), 180);
  if (text.length < 3 || UTILITY.has(text.toLowerCase())) return "";
  return text;
}

function resolve(href: string, base: string): string {
  try {
    return new URL(href, base).href;
  } catch {
    return "";
  }
}

function hostKey(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".local") || host.startsWith("127.") || host.startsWith("10.");
}

function decode(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
