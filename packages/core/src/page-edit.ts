import { z } from "zod";
import { cleanBlock } from "./blocks.ts";
import { clip, tokens } from "./text.ts";
import { BLOCK_KINDS, ITEM_KINDS, type Block, type BlockKind, type Item, type ItemKind } from "./types.ts";

export const PAGE_EDIT_OP_LIMIT = 40;

const ROLE_NOISE =
  /\b(job|jobs|applications?|openings?|roles?|hiring|careers?|listings?|board|boards|entries|entry)\b/gi;
const FILTER_TRAILING_NOISE =
  /\b(roles?|listings?|jobs?|openings?|entries|entry|positions?|postings?)\b$/i;
const KEEP_ONLY_PHRASE =
  /\b(?:keep\s+only|only\s+keep|filter\s+to|filter\s+for)\s+(?:the\s+)?(.+)$/i;
const ARENT_PHRASE =
  /\b(?:that\s+)?(?:aren'?t|isn'?t|don'?t|doesn'?t|not)\s+(?:have\s+(?:a\s+|an\s+)?)?(?:a\s+|an\s+)?(.+)$/i;

export type PageInventoryEntry = {
  target: "block" | "item";
  id: string;
  kind: string;
  title: string;
  url: string;
  snippet: string;
};

export type PageEditRemoveOp = {
  action: "remove";
  target: "block" | "item";
  id: string;
};

export type PageEditEditBlockOp = {
  action: "edit";
  target: "block";
  id: string;
  kind?: BlockKind;
  text?: string;
  url?: string;
  title?: string;
};

export type PageEditEditItemOp = {
  action: "edit";
  target: "item";
  id: string;
  title?: string;
  summary?: string;
};

export type PageEditAddBlockOp = {
  action: "add";
  target: "block";
  kind: BlockKind;
  text?: string;
  url?: string;
  title?: string;
};

export type PageEditAddItemOp = {
  action: "add";
  target: "item";
  url: string;
  title?: string;
  summary?: string;
  kind?: ItemKind;
};

export type PageEditOp =
  | PageEditRemoveOp
  | PageEditEditBlockOp
  | PageEditEditItemOp
  | PageEditAddBlockOp
  | PageEditAddItemOp;

export type PageEditProposal = {
  summary: string;
  ops: PageEditOp[];
};

const pageEditOpSchema = z.union([
  z.object({
    action: z.literal("remove"),
    target: z.enum(["block", "item"]),
    id: z.string().min(1),
  }),
  z.object({
    action: z.literal("edit"),
    target: z.literal("block"),
    id: z.string().min(1),
    kind: z.enum(BLOCK_KINDS).optional(),
    text: z.string().optional(),
    url: z.string().optional(),
    title: z.string().optional(),
  }),
  z.object({
    action: z.literal("edit"),
    target: z.literal("item"),
    id: z.string().min(1),
    title: z.string().optional(),
    summary: z.string().optional(),
  }),
  z.object({
    action: z.literal("add"),
    target: z.literal("block"),
    kind: z.enum(BLOCK_KINDS),
    text: z.string().optional(),
    url: z.string().optional(),
    title: z.string().optional(),
  }),
  z.object({
    action: z.literal("add"),
    target: z.literal("item"),
    url: z.string().min(1),
    title: z.string().optional(),
    summary: z.string().optional(),
    kind: z.enum(ITEM_KINDS).optional(),
  }),
]);

export const pageEditProposalSchema = z.object({
  summary: z.string().optional().default(""),
  ops: z.array(z.unknown()).max(PAGE_EDIT_OP_LIMIT),
});

export function pageInventoryFrom(
  blocks: Block[],
  items: Pick<Item, "id" | "kind" | "title" | "url" | "summary">[],
): PageInventoryEntry[] {
  const entries: PageInventoryEntry[] = [];
  for (const block of blocks) {
    const title =
      block.title.trim() ||
      (block.kind === "text" ? clip(block.text.trim(), 80) : "") ||
      block.url.trim() ||
      block.kind;
    entries.push({
      target: "block",
      id: block.id,
      kind: block.kind,
      title,
      url: block.url.trim(),
      snippet: block.kind === "text" || block.kind === "clip" ? clip(block.text.trim(), 120) : "",
    });
  }
  for (const item of items) {
    entries.push({
      target: "item",
      id: item.id,
      kind: item.kind,
      title: item.title.trim() || item.url,
      url: item.url,
      snippet: clip(item.summary.trim(), 120),
    });
  }
  return entries;
}

export function formatPageInventory(entries: PageInventoryEntry[]): string {
  if (entries.length === 0) return "Page: empty";
  const lines = entries.slice(0, 80).map((entry) => {
    const bits = [
      `${entry.target}:${entry.id}`,
      entry.kind,
      entry.title ? `title=${JSON.stringify(entry.title)}` : "",
      entry.url ? `url=${entry.url}` : "",
      entry.snippet ? `snippet=${JSON.stringify(entry.snippet)}` : "",
    ].filter(Boolean);
    return `- ${bits.join(" | ")}`;
  });
  if (entries.length > 80) lines.push(`- …and ${entries.length - 80} more`);
  return `Page entries:\n${lines.join("\n")}`;
}

export function validatePageEdit(
  proposal: PageEditProposal | null | undefined,
  inventory: PageInventoryEntry[],
): PageEditProposal | null {
  if (!proposal || !Array.isArray(proposal.ops) || proposal.ops.length === 0) return null;
  const byKey = new Map(inventory.map((entry) => [`${entry.target}:${entry.id}`, entry]));
  const ops: PageEditOp[] = [];
  for (const op of proposal.ops.slice(0, PAGE_EDIT_OP_LIMIT)) {
    const next = sanitizeOp(op, byKey);
    if (next) ops.push(next);
  }
  if (ops.length === 0) return null;
  const summary = proposal.summary.trim() || defaultSummary(ops, byKey);
  return { summary, ops };
}

function sanitizeOp(op: PageEditOp, byKey: Map<string, PageInventoryEntry>): PageEditOp | null {
  if (op.action === "remove") {
    if (!byKey.has(`${op.target}:${op.id}`)) return null;
    return { action: "remove", target: op.target, id: op.id };
  }
  if (op.action === "edit" && op.target === "block") {
    const existing = byKey.get(`block:${op.id}`);
    if (!existing) return null;
    if (op.kind && !BLOCK_KINDS.includes(op.kind)) return null;
    const hasField =
      op.kind !== undefined ||
      typeof op.text === "string" ||
      typeof op.url === "string" ||
      typeof op.title === "string";
    if (!hasField) return null;
    return {
      action: "edit",
      target: "block",
      id: op.id,
      kind: op.kind,
      text: typeof op.text === "string" ? op.text.slice(0, 20_000) : undefined,
      url: typeof op.url === "string" ? op.url.trim().slice(0, 2000) : undefined,
      title: typeof op.title === "string" ? op.title.trim().slice(0, 300) : undefined,
    };
  }
  if (op.action === "edit" && op.target === "item") {
    if (!byKey.has(`item:${op.id}`)) return null;
    const title = typeof op.title === "string" ? op.title.trim().slice(0, 300) : undefined;
    const summary = typeof op.summary === "string" ? op.summary.trim().slice(0, 2000) : undefined;
    if (title === undefined && summary === undefined) return null;
    return { action: "edit", target: "item", id: op.id, title, summary };
  }
  if (op.action === "add" && op.target === "block") {
    const cleaned = cleanBlock({
      kind: op.kind,
      text: op.text ?? "",
      url: op.url ?? "",
      title: op.title ?? "",
    });
    if (!cleaned.ok) return null;
    if (cleaned.block.kind === "text" && !cleaned.block.text.trim()) return null;
    if ((cleaned.block.kind === "website" || cleaned.block.kind === "image") && !cleaned.block.url.trim()) return null;
    return {
      action: "add",
      target: "block",
      kind: cleaned.block.kind,
      text: cleaned.block.text,
      url: cleaned.block.url,
      title: cleaned.block.title,
    };
  }
  if (op.action === "add" && op.target === "item") {
    const url = op.url.trim();
    if (!url) return null;
    return {
      action: "add",
      target: "item",
      url,
      title: (op.title ?? "").trim().slice(0, 300),
      summary: (op.summary ?? "").trim().slice(0, 2000),
      kind: op.kind,
    };
  }
  return null;
}

function defaultSummary(ops: PageEditOp[], byKey: Map<string, PageInventoryEntry>): string {
  const removes = ops.filter((op) => op.action === "remove");
  const edits = ops.filter((op) => op.action === "edit");
  const adds = ops.filter((op) => op.action === "add");
  const parts: string[] = [];
  if (removes.length > 0) {
    const labels = removes
      .slice(0, 3)
      .map((op) => byKey.get(`${op.target}:${op.id}`)?.title || op.id)
      .filter(Boolean);
    parts.push(
      removes.length === 1
        ? `Remove ${labels[0] || "1 entry"}`
        : `Remove ${removes.length} entries${labels.length ? ` (${labels.join(", ")}${removes.length > 3 ? ", …" : ""})` : ""}`,
    );
  }
  if (edits.length > 0) parts.push(edits.length === 1 ? "Edit 1 entry" : `Edit ${edits.length} entries`);
  if (adds.length > 0) parts.push(adds.length === 1 ? "Add 1 entry" : `Add ${adds.length} entries`);
  return parts.join(". ") || "Update the page";
}

export function parsePageEditProposal(value: unknown): PageEditProposal | null {
  const parsed = pageEditProposalSchema.safeParse(value);
  if (!parsed.success) return null;
  const ops: PageEditOp[] = [];
  for (const raw of parsed.data.ops) {
    const op = pageEditOpSchema.safeParse(raw);
    if (op.success) ops.push(op.data as PageEditOp);
  }
  if (ops.length === 0) return null;
  return {
    summary: parsed.data.summary.trim(),
    ops,
  };
}

export function pageEditLabels(proposal: PageEditProposal, inventory: PageInventoryEntry[]): string[] {
  const byKey = new Map(inventory.map((entry) => [`${entry.target}:${entry.id}`, entry]));
  return proposal.ops.map((op) => {
    if (op.action === "remove" || op.action === "edit") {
      const entry = byKey.get(`${op.target}:${op.id}`);
      return entry?.title || `${op.action} ${op.target}`;
    }
    if (op.target === "block") return op.title?.trim() || op.url?.trim() || `new ${op.kind}`;
    return op.title?.trim() || op.url || "new item";
  });
}

export type CompactPageEditFilter = {
  mode: "keep" | "remove";
  ids: string[];
  summary: string;
  message: string;
};

const compactPageEditFilterSchema = z.object({
  mode: z.enum(["keep", "remove"]),
  ids: z.array(z.string()).optional().default([]),
  summary: z.string().optional().default(""),
  message: z.string().optional().default(""),
});

function resolveInventoryKey(raw: string, known: Set<string>): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (known.has(trimmed)) return trimmed;
  if (known.has(`item:${trimmed}`)) return `item:${trimmed}`;
  if (known.has(`block:${trimmed}`)) return `block:${trimmed}`;
  return null;
}

function splitInventoryKey(key: string): { target: "block" | "item"; id: string } | null {
  const sep = key.indexOf(":");
  if (sep <= 0) return null;
  const target = key.slice(0, sep);
  const id = key.slice(sep + 1);
  if ((target !== "block" && target !== "item") || !id) return null;
  return { target, id };
}

export function parseCompactPageEditFilter(value: unknown): CompactPageEditFilter | null {
  const parsed = compactPageEditFilterSchema.safeParse(value);
  if (!parsed.success) return null;
  return {
    mode: parsed.data.mode,
    ids: parsed.data.ids.map((id) => id.trim()).filter(Boolean),
    summary: parsed.data.summary.trim(),
    message: parsed.data.message.trim(),
  };
}

export function pageEditFromCompactFilter(
  filter: CompactPageEditFilter,
  inventory: PageInventoryEntry[],
): PageEditProposal | null {
  const known = new Set(inventory.map((entry) => `${entry.target}:${entry.id}`));
  const selected = new Set(
    filter.ids.map((id) => resolveInventoryKey(id, known)).filter((key): key is string => Boolean(key)),
  );
  const ops: PageEditOp[] = [];
  if (filter.mode === "remove") {
    for (const key of selected) {
      if (ops.length >= PAGE_EDIT_OP_LIMIT) break;
      const parts = splitInventoryKey(key);
      if (!parts) continue;
      ops.push({ action: "remove", target: parts.target, id: parts.id });
    }
  } else {
    for (const entry of inventory) {
      if (ops.length >= PAGE_EDIT_OP_LIMIT) break;
      const key = `${entry.target}:${entry.id}`;
      if (selected.has(key)) continue;
      ops.push({ action: "remove", target: entry.target, id: entry.id });
    }
  }
  if (ops.length === 0) return null;
  const byKey = new Map(inventory.map((entry) => [`${entry.target}:${entry.id}`, entry]));
  return {
    summary: filter.summary || defaultSummary(ops, byKey),
    ops,
  };
}

function cleanFilterPhrase(raw: string): string {
  return raw
    .replace(/[“”"']/g, "")
    .replace(ROLE_NOISE, " ")
    .replace(FILTER_TRAILING_NOISE, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractPageFilterPhrase(message: string, communityName = ""): string {
  const trimmed = message.trim();
  if (!trimmed) return cleanFilterPhrase(communityName);

  const keepOnly = trimmed.match(KEEP_ONLY_PHRASE);
  if (keepOnly?.[1]) {
    const phrase = cleanFilterPhrase(keepOnly[1]);
    if (phrase) return phrase;
  }

  const arent = trimmed.match(ARENT_PHRASE);
  if (arent?.[1]) {
    const phrase = cleanFilterPhrase(arent[1]);
    if (phrase) return phrase;
  }

  return cleanFilterPhrase(communityName);
}

function entryMatchesPhrase(entry: PageInventoryEntry, phrase: string): boolean {
  const wanted = tokens(phrase);
  if (wanted.length === 0) return false;
  const haystack = `${entry.title} ${entry.snippet}`.toLowerCase();
  return wanted.every((token) => haystack.includes(token));
}

export function pageEditFromTitleFilter(
  phrase: string,
  inventory: PageInventoryEntry[],
): PageEditProposal | null {
  const cleaned = phrase.trim();
  if (!cleaned || inventory.length === 0) return null;
  const keepIds = inventory
    .filter((entry) => entryMatchesPhrase(entry, cleaned))
    .map((entry) => `${entry.target}:${entry.id}`);
  const label = cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
  return pageEditFromCompactFilter(
    {
      mode: "keep",
      ids: keepIds,
      summary: `Remove non ${label} listings`,
      message: `I'll remove listings that aren't ${cleaned}.`,
    },
    inventory,
  );
}
