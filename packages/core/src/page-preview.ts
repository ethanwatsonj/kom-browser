import { canonicalUrl } from "./canonical.ts";
import { isSensitiveUrl } from "./privacy.ts";
import { clip } from "./text.ts";

export type PagePreview = {
  title: string;
  description: string;
  image: string;
  icon: string;
  site: string;
};

const EMPTY: PagePreview = { title: "", description: "", image: "", icon: "", site: "" };

export async function readPagePreview(raw: string, fetchImpl: typeof fetch = fetch): Promise<PagePreview> {
  const url = canonicalUrl(raw);
  if (!url || isSensitiveUrl(url)) return EMPTY;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      redirect: "follow",
      credentials: "omit",
      headers: {
        accept: "text/html,text/plain",
        "user-agent": "Mozilla/5.0 (compatible; Kom/0.1; +https://kommunity.com)",
      },
    });
    const landed = canonicalUrl(response.url || url);
    if (!response.ok || !landed || isSensitiveUrl(landed) || isPrivateHost(new URL(landed).hostname)) return EMPTY;
    const type = response.headers.get("content-type") ?? "";
    if (type && !type.includes("html") && !type.includes("text") && !type.includes("xml")) return EMPTY;
    const html = (await response.text()).slice(0, 150_000);
    return previewFromHtml(html, landed);
  } catch {
    return EMPTY;
  } finally {
    clearTimeout(timer);
  }
}

export function previewFromHtml(html: string, pageUrl: string): PagePreview {
  const title = clip(meta(html, ["og:title", "twitter:title"]) || documentTitle(html), 180);
  const description = clip(meta(html, ["og:description", "twitter:description", "description"]), 280);
  const image = publicHttps(meta(html, ["og:image", "twitter:image", "twitter:image:src"]), pageUrl);
  const icon =
    publicHttps(linkHref(html, ["apple-touch-icon", "icon", "shortcut icon"]), pageUrl) ||
    publicHttps("/favicon.ico", pageUrl);
  const site = clip(meta(html, ["og:site_name"]), 80) || siteHost(pageUrl);
  return { title, description, image, icon, site };
}

function meta(html: string, keys: string[]): string {
  const found = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag);
    const name = (attrs.get("property") || attrs.get("name") || "").toLowerCase();
    const content = attrs.get("content") ?? "";
    if (content && !found.has(name)) found.set(name, content);
  }
  for (const key of keys) {
    const content = found.get(key);
    if (content) return content;
  }
  return "";
}

function linkHref(html: string, rels: string[]): string {
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const rel of rels) {
    for (const tag of tags) {
      const attrs = attributes(tag);
      const names = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
      if (names.includes(rel)) return attrs.get("href") ?? "";
    }
  }
  return "";
}

function documentTitle(html: string): string {
  return decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
}

function attributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of tag.matchAll(/([:@\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    attrs.set(match[1].toLowerCase(), decode(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return attrs;
}

function decode(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_match, code: string) => point(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => point(Number.parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function point(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  return String.fromCodePoint(code);
}

function publicHttps(raw: string, base: string): string {
  if (!raw.trim()) return "";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  if (isSensitiveUrl(url.href) || isPrivateHost(url.hostname)) return "";
  return url.href;
}

function siteHost(pageUrl: string): string {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "0.0.0.0" || host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.")) return true;
  if (host.startsWith("169.254.") || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return true;
  return false;
}
