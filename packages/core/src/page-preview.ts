import { canonicalUrl } from "./canonical.ts";
import { isSensitiveUrl } from "./privacy.ts";
import { clip } from "./text.ts";

export type PagePreview = {
  title: string;
  description: string;
  image: string;
  imageWidth: number;
  imageHeight: number;
  video: string;
  icon: string;
  site: string;
};

const EMPTY: PagePreview = {
  title: "",
  description: "",
  image: "",
  imageWidth: 0,
  imageHeight: 0,
  video: "",
  icon: "",
  site: "",
};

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
    const html = stripEmbedded(await response.text()).slice(0, 200_000);
    return previewFromHtml(html, landed);
  } catch {
    return EMPTY;
  } finally {
    clearTimeout(timer);
  }
}

export function previewFromHtml(html: string, pageUrl: string): PagePreview {
  const publishedTitle = clip(meta(html, ["og:title", "twitter:title"]) || documentTitle(html), 180);
  const publishedDescription = clip(meta(html, ["og:description", "twitter:description", "description"]), 280);
  let title = publishedTitle;
  let description = publishedDescription;
  let image = publicHttps(meta(html, ["og:image", "twitter:image", "twitter:image:src"]), pageUrl);
  let imageWidth = image ? positiveSize(meta(html, ["og:image:width"])) : 0;
  let imageHeight = image ? positiveSize(meta(html, ["og:image:height"])) : 0;
  let video = mediaUrl(meta(html, ["og:video:secure_url", "og:video", "og:video:url"]), pageUrl, true);
  const heading = pageHeading(html);
  if (usePageBody(publishedTitle, documentTitle(html), heading, pageUrl)) {
    title = heading;
    const blurb = pageBlurb(html, heading);
    if (blurb) description = blurb;
    const shot = contentImage(html, pageUrl, image);
    if (shot) {
      image = shot.url;
      imageWidth = shot.width;
      imageHeight = shot.height;
    }
    if (!video) video = pageVideo(html, pageUrl);
  }
  const icon =
    publicHttps(linkHref(html, ["apple-touch-icon", "icon", "shortcut icon"]), pageUrl) ||
    publicHttps("/favicon.ico", pageUrl);
  const site = clip(meta(html, ["og:site_name"]), 80) || siteHost(pageUrl);
  return { title, description, image, imageWidth, imageHeight, video, icon, site };
}

function stripEmbedded(html: string): string {
  return html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
}

function usePageBody(ogTitle: string, docTitle: string, heading: string, pageUrl: string): boolean {
  if (!heading || isHomePage(pageUrl)) return false;
  const og = norm(ogTitle);
  const doc = norm(docTitle);
  const head = norm(heading);
  if (!head || head === og || head === doc) return false;
  if (og && (head.includes(og) || og.includes(head))) return false;
  if (doc && (head.includes(doc) || doc.includes(head))) return false;
  if (og && doc && og !== doc) return false;
  return Boolean(og || doc);
}

function isHomePage(pageUrl: string): boolean {
  try {
    return new URL(pageUrl).pathname.replace(/\/+$/, "") === "";
  } catch {
    return false;
  }
}

function pageHeading(html: string): string {
  const inner = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
  return clip(decode(inner.replace(/<[^>]+>/g, " ")).replace(/-\s+/g, "-"), 180);
}

function pageBlurb(html: string, heading: string): string {
  const start = html.search(/<h1\b/i);
  if (start < 0) return "";
  const region = html.slice(start, start + 12_000);
  for (const match of region.matchAll(/>([^<]{40,})</g)) {
    const text = clip(decode(match[1] ?? ""), 280);
    if (text && norm(text) !== norm(heading)) return text;
  }
  return "";
}

function contentImage(
  html: string,
  pageUrl: string,
  ogImage: string,
): { url: string; width: number; height: number } | null {
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag);
    if (!isContentImage(attrs)) continue;
    const url = publicHttps(imageSource(attrs), pageUrl);
    if (!url || sameResource(url, ogImage)) continue;
    return { url, width: positiveSize(attrs.get("width") ?? ""), height: positiveSize(attrs.get("height") ?? "") };
  }
  return null;
}

function positiveSize(value: string): number {
  const size = Number(value.trim());
  if (!Number.isFinite(size) || size <= 0 || size > 20_000) return 0;
  return Math.round(size);
}

function isContentImage(attrs: Map<string, string>): boolean {
  const sizes = attrs.get("sizes") ?? "";
  if (sizes) return largestSize(sizes) >= 200;
  const width = Number(attrs.get("width") || 0);
  const height = Number(attrs.get("height") || 0);
  return width >= 400 && height >= 240;
}

function largestSize(sizes: string): number {
  const slot = sizes.replace(/\((?:min|max)-width:[^)]*\)/gi, " ");
  if (/\d+(?:\.\d+)?vw/.test(slot)) return 1000;
  const pixels = [...slot.matchAll(/(\d+(?:\.\d+)?)px/g)].map((match) => Number(match[1]));
  return pixels.length > 0 ? Math.max(...pixels) : 0;
}

function imageSource(attrs: Map<string, string>): string {
  const src = attrs.get("src") ?? "";
  if (src && !src.startsWith("data:")) return src;
  const sources = (attrs.get("srcset") ?? "")
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter((part) => part && !part.startsWith("data:"));
  return sources.find((part) => !part.includes("scale-down-to=")) || sources.at(-1) || "";
}

function pageVideo(html: string, pageUrl: string): string {
  for (const tag of html.match(/<video\b[^>]*>/gi) ?? []) {
    const url = mediaUrl(attributes(tag).get("src") ?? "", pageUrl, false);
    if (url) return url;
  }
  for (const tag of html.match(/<source\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag);
    const type = (attrs.get("type") ?? "").toLowerCase();
    if (type && !type.startsWith("video/")) continue;
    const url = mediaUrl(attrs.get("src") ?? "", pageUrl, false);
    if (url) return url;
  }
  return "";
}

function mediaUrl(raw: string, base: string, allowBare: boolean): string {
  const url = publicHttps(raw, base);
  if (!url) return "";
  if (allowBare || isVideoFile(url)) return url;
  return "";
}

function isVideoFile(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /\.(mp4|webm|mov|m4v)(?:$|\?)/i.test(`${parsed.pathname}${parsed.search}`);
  } catch {
    return false;
  }
}

function sameResource(left: string, right: string): boolean {
  if (!left || !right) return false;
  try {
    const a = new URL(left);
    const b = new URL(right);
    return a.origin === b.origin && a.pathname === b.pathname;
  } catch {
    return left === right;
  }
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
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

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  bull: "•",
  middot: "·",
};

function decode(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_match, code: string) => point(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => point(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED[name.toLowerCase()] ?? match);
}

export function previewFromDocument(
  fields: {
    title?: unknown;
    description?: unknown;
    image?: unknown;
    imageWidth?: unknown;
    imageHeight?: unknown;
    icon?: unknown;
    site?: unknown;
  },
  pageUrl: string,
): PagePreview {
  const title = text(fields.title);
  const description = text(fields.description);
  const image = text(fields.image);
  const imageWidth = text(fields.imageWidth);
  const imageHeight = text(fields.imageHeight);
  const icon = text(fields.icon);
  const site = text(fields.site);
  const html = [
    title ? `<title>${escapeAttr(title)}</title><meta property="og:title" content="${escapeAttr(title)}">` : "",
    description ? `<meta property="og:description" content="${escapeAttr(description)}">` : "",
    image ? `<meta property="og:image" content="${escapeAttr(image)}">` : "",
    imageWidth ? `<meta property="og:image:width" content="${escapeAttr(imageWidth)}">` : "",
    imageHeight ? `<meta property="og:image:height" content="${escapeAttr(imageHeight)}">` : "",
    site ? `<meta property="og:site_name" content="${escapeAttr(site)}">` : "",
    icon ? `<link rel="icon" href="${escapeAttr(icon)}">` : "",
  ].join("");
  return previewFromHtml(html, pageUrl);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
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
