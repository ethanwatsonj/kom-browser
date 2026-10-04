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
  if (parsed.protocol !== "malo-media:" || parsed.hostname !== "asset") return null;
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
  if (!url) return { ok: false, error: "That link is not a page Malo can keep." };
  if (kind === "image") return { ok: true, block: { kind, text: "", url, title } };
  if (kind === "website") return { ok: true, block: { kind, text: "", url, title: "" } };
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

function pageUrl(raw: string): string | null {
  if (/^https?:\/\//i.test(raw)) return canonicalUrl(raw);
  if (/^[\w.-]+\.[a-z]{2,}([/:?#]|$)/i.test(raw)) return canonicalUrl(`https://${raw}`);
  return null;
}
