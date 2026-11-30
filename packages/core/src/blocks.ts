import { canonicalUrl } from "./canonical.ts";
import { clip } from "./text.ts";
import { BLOCK_KINDS, type Block, type BlockKind } from "./types.ts";

const MEDIA_NAME = /^[0-9a-f-]{36}\.(png|jpe?g|gif|webp|avif)$/i;

export type BlockFields = {
  kind: BlockKind;
  text: string;
  url: string;
  title: string;
};

export function mediaFileName(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  // Older libraries stored malo-media:// assets; both schemes resolve the same files.
  if ((parsed.protocol !== "kom-media:" && parsed.protocol !== "malo-media:") || parsed.hostname !== "asset") return null;
  const name = parsed.pathname.replace(/^\//, "");
  if (name.includes("/") || name.includes("\\") || !MEDIA_NAME.test(name)) return null;
  return name;
}

export function cleanBlock(input: {
  kind?: unknown;
  text?: unknown;
  url?: unknown;
  title?: unknown;
}): { ok: true; block: BlockFields } | { ok: false; error: string } {
  if (!BLOCK_KINDS.includes(input.kind as BlockKind)) return { ok: false, error: "Unknown block." };
  const kind = input.kind as BlockKind;
  const text = typeof input.text === "string" ? input.text.slice(0, 20_000) : "";
  const title = typeof input.title === "string" ? input.title.slice(0, 300) : "";
  const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
  if (rawUrl.length > 2000) return { ok: false, error: "That link is too long." };
  if (kind === "text") return { ok: true, block: { kind, text, url: "", title: "" } };
  if (kind === "image" && mediaFileName(rawUrl)) return { ok: true, block: { kind, text: "", url: rawUrl, title } };
  if (!rawUrl) {
    return {
      ok: true,
      block: {
        kind,
        text: kind === "clip" ? text : "",
        url: "",
        title: kind === "website" ? "" : title,
      },
    };
  }
  const url = pageUrl(rawUrl);
  if (!url) return { ok: false, error: "That link is not a page Kom can keep." };
  if (kind === "image") return { ok: true, block: { kind, text: "", url, title } };
  if (kind === "website") return { ok: true, block: { kind, text: "", url, title: title.trim() } };
  return { ok: true, block: { kind: "clip", text, url, title } };
}

export function notesFromBlocks(blocks: Block[]): string[] {
  const lines: string[] = [];
  for (const block of blocks) {
    if (block.kind === "text") {
      const text = block.text.trim();
      if (text) lines.push(clip(text, 240));
    } else if (block.kind === "clip") {
      const text = [block.title, block.text].map((part) => part.trim()).filter(Boolean).join(" ");
      const line = [text ? clip(text, 240) : "", block.url.trim()].filter(Boolean).join(" ");
      if (line) lines.push(line);
    } else if (block.kind === "website" && block.url.trim()) {
      lines.push(block.url.trim());
    } else if (block.kind === "image" && block.title.trim()) {
      lines.push(clip(block.title.trim(), 240));
    }
    if (lines.length >= 12) break;
  }
  return lines;
}

export function pageInformsProfile(blocks: Block[]): boolean {
  return notesFromBlocks(blocks).length > 0;
}

export const PIN_LIMIT = 3;

export type PageLayout = {
  pinned: string[];
  order: string[];
};

export function blockKey(id: string): string {
  return `block:${id}`;
}

export function itemKey(id: string): string {
  return `item:${id}`;
}

export function parseEntryKey(key: string): { kind: "block" | "item"; id: string } | null {
  if (key.startsWith("block:")) return { kind: "block", id: key.slice("block:".length) };
  if (key.startsWith("item:")) return { kind: "item", id: key.slice("item:".length) };
  return null;
}

type Arranged = PageLayout & { visual: string[] };

function arranged(visual: string[], pinned: string[]): Arranged {
  const allowed = new Set(pinned);
  const pins = visual.filter((key) => allowed.has(key)).slice(0, PIN_LIMIT);
  const pinSet = new Set(pins);
  const order = [...pins, ...visual.filter((key) => !pinSet.has(key))];
  return { pinned: pins, order, visual: order };
}

export function pageOrder(input: {
  blocks: { id: string }[];
  items: { id: string; foundAt: string }[];
  layout: PageLayout | null;
}): Arranged {
  const blocks = input.blocks.map((block) => blockKey(block.id));
  const live = new Set([...blocks, ...input.items.map((item) => itemKey(item.id))]);
  if (!input.layout) return arranged([...blocks, ...input.items.map((item) => itemKey(item.id))], []);
  const pinned = input.layout.pinned.filter((key) => live.has(key)).slice(0, PIN_LIMIT);
  const pinSet = new Set(pinned);
  const known = new Set([...input.layout.pinned, ...input.layout.order]);
  const fresh = input.items
    .filter((item) => !known.has(itemKey(item.id)))
    .sort((a, b) => b.foundAt.localeCompare(a.foundAt) || a.id.localeCompare(b.id))
    .map((item) => itemKey(item.id));
  const freshSet = new Set(fresh);
  const rest = input.layout.order.filter((key) => live.has(key) && !pinSet.has(key) && !freshSet.has(key));
  const placed = new Set([...pinned, ...fresh, ...rest]);
  const stray = blocks.filter((key) => !placed.has(key));
  return arranged([...pinned, ...fresh, ...rest, ...stray], pinned);
}

export function placeFirst(visual: string[], pinned: string[], key: string): Arranged {
  const rest = visual.filter((entry) => entry !== key);
  const kept = pinned.filter((entry) => entry !== key && rest.includes(entry));
  return arranged([key, ...rest], [key, ...kept]);
}

export function moveEntry(visual: string[], pinned: string[], key: string, toIndex: number): Arranged {
  if (!visual.includes(key)) return arranged(visual, pinned);
  const pinCount = Math.min(pinned.filter((entry) => visual.includes(entry)).length, PIN_LIMIT);
  const wasPinned = pinned.includes(key);
  let target = Math.max(0, Math.min(toIndex, visual.length - 1));
  if (!wasPinned && pinCount >= PIN_LIMIT && target < pinCount) target = pinCount;
  const next = visual.filter((entry) => entry !== key);
  next.splice(Math.max(0, Math.min(target, next.length)), 0, key);
  const pinSet = new Set(pinned.filter((entry) => entry !== key && visual.includes(entry)));
  if (next.indexOf(key) < pinCount && (wasPinned || pinSet.size < PIN_LIMIT)) pinSet.add(key);
  return arranged(next, [...pinSet]);
}

export function pinEntry(
  visual: string[],
  pinned: string[],
  key: string,
): ({ ok: true } & Arranged) | { ok: false; error: string } {
  if (!visual.includes(key)) return { ok: false, error: "That block is not on the page." };
  if (pinned.includes(key)) return { ok: true, ...arranged(visual, pinned) };
  const pins = pinned.filter((entry) => visual.includes(entry));
  if (pins.length >= PIN_LIMIT) return { ok: false, error: "You can pin three things." };
  const next = visual.filter((entry) => entry !== key);
  next.splice(Math.min(pins.length, next.length), 0, key);
  return { ok: true, ...arranged(next, [...pins, key]) };
}

export function unpinEntry(visual: string[], pinned: string[], key: string): Arranged {
  const pins = pinned.filter((entry) => entry !== key && visual.includes(entry));
  const next = visual.filter((entry) => entry !== key);
  next.splice(Math.min(pins.length, next.length), 0, key);
  return arranged(next, pins);
}

function pageUrl(raw: string): string | null {
  if (/^https?:\/\//i.test(raw)) return canonicalUrl(raw);
  if (/^[\w.-]+\.[a-z]{2,}([/:?#]|$)/i.test(raw)) return canonicalUrl(`https://${raw}`);
  return null;
}
