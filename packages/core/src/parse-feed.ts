import { canonicalUrl } from "./canonical.ts";
import { clip } from "./text.ts";
import type { Candidate, ItemKind } from "./types.ts";

function tagText(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  if (!match) return "";
  const raw = match[1].trim();
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return clip(cdata ? cdata[1] : raw, 500);
}

function atomLink(block: string): string {
  const href = block.match(/<link[^>]+href=["']([^"']+)["'][^>]*>/i);
  if (href) return href[1];
  return tagText(block, "link");
}

export function parseFeed(xml: string, sourceId: string, kind: ItemKind = "article"): Candidate[] {
  if (!/<rss[\s>]|<feed[\s>]/i.test(xml)) return [];
  const chunks = xml.split(/<item\b|<entry\b/i).slice(1);
  const items: Candidate[] = [];
  for (const chunk of chunks) {
    const block = chunk.split(/<\/item>|<\/entry>/i)[0] ?? chunk;
    const link = atomLink(block);
    const url = canonicalUrl(link);
    if (!url) continue;
    const title = tagText(block, "title") || url;
    const summary = tagText(block, "description") || tagText(block, "summary") || tagText(block, "content");
    items.push({
      url,
      title,
      summary,
      kind,
      sourceId,
      eventDate: null,
      venue: null,
      price: null,
    });
  }
  return items;
}

export function discoverFeedUrl(html: string, pageUrl: string): string | null {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const link of links) {
    if (!/rel=["'][^"']*alternate[^"']*["']/i.test(link)) continue;
    if (!/type=["']application\/(rss|atom)\+xml["']/i.test(link)) continue;
    const href = link.match(/href=["']([^"']+)["']/i);
    if (!href) continue;
    try {
      return canonicalUrl(new URL(href[1], pageUrl).toString());
    } catch {
      continue;
    }
  }
  return null;
}
