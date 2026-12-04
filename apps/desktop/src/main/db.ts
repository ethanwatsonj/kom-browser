import Database from "better-sqlite3";
import { and, asc, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  MIGRATION_SQL,
  blocksTable,
  communitiesTable,
  downloadsTable,
  feedbackTable,
  historyTable,
  itemsTable,
  runsTable,
  settingsTable,
  sourcesTable,
  suggestionsTable,
  communityColor,
  defaultEmoji,
  type Block,
  type BlockKind,
  type Community,
  type CommunityType,
  type Feedback,
  type FeedbackSignal,
  type Health,
  type Item,
  type ItemKind,
  type JobStatus,
  type RunRecord,
  type Schedule,
  type Source,
  type SourceKind,
  type Suggestion,
  type TasteProfile,
} from "@kom/core";

type DB = ReturnType<typeof drizzle>;

function jsonList(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function configOf(value: string): Record<string, string> {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([key, entry]) => (typeof entry === "string" ? [[key, entry]] : [])),
    );
  } catch {
    return {};
  }
}

export class Store {
  readonly sqlite: Database.Database;
  readonly db: DB;

  constructor(filename: string) {
    this.sqlite = new Database(filename);
    this.sqlite.pragma("journal_mode = WAL");
    this.sqlite.pragma("foreign_keys = ON");
    this.sqlite.exec(MIGRATION_SQL);
    const columns = this.sqlite.prepare("PRAGMA table_info(communities)").all() as { name: string }[];
    if (!columns.some((column) => column.name === "emoji")) {
      this.sqlite.exec("ALTER TABLE communities ADD COLUMN emoji TEXT NOT NULL DEFAULT ''");
    }
    if (!columns.some((column) => column.name === "color")) {
      this.sqlite.exec("ALTER TABLE communities ADD COLUMN color TEXT NOT NULL DEFAULT 'neutral'");
    }
    this.db = drizzle(this.sqlite);
    this.ensure("cost.perRunUsd", "2");
    this.ensure("cost.monthlyUsd", "20");
    this.ensure("location", "");
    this.ensure("model.provider", "anthropic");
    this.ensure("model.name", "");
    this.ensure("appearance", "system");
    this.ensure("home.backdrop", "1");
    this.ensure("chat.tts", "0");
    this.ensure("chat.tts.voice", "aura-2-thalia-en");
    this.ensure("chat.confidence", "3");
  }

  private ensure(key: string, value: string) {
    const existing = this.db.select().from(settingsTable).where(eq(settingsTable.key, key)).get();
    if (!existing) this.db.insert(settingsTable).values({ key, value }).run();
  }

  setting(key: string): string {
    return this.db.select().from(settingsTable).where(eq(settingsTable.key, key)).get()?.value ?? "";
  }

  setSetting(key: string, value: string) {
    this.db.insert(settingsTable).values({ key, value }).onConflictDoUpdate({ target: settingsTable.key, set: { value } }).run();
  }

  monthSpend(month: string): number {
    const rows = this.db.select().from(runsTable).all();
    return rows.filter((row) => row.startedAt.startsWith(month)).reduce((sum, row) => sum + row.costUsd, 0);
  }

  communities(): Community[] {
    return this.db.select().from(communitiesTable).all().map(mapCommunity);
  }

  community(id: string): Community | null {
    const row = this.db.select().from(communitiesTable).where(eq(communitiesTable.id, id)).get();
    return row ? mapCommunity(row) : null;
  }

  saveCommunity(community: Community) {
    const values = {
      id: community.id,
      name: community.name,
      emoji: community.emoji,
      color: community.color,
      type: community.type,
      description: community.description,
      tasteAbout: community.taste.about,
      tasteInclude: JSON.stringify(community.taste.include),
      tasteExclude: JSON.stringify(community.taste.exclude),
      tasteExamples: JSON.stringify(community.taste.examples),
      schedule: community.schedule,
      captureEnabled: community.captureEnabled ? 1 : 0,
      location: community.location,
      profileText: community.profileText,
      lastRunAt: community.lastRunAt,
      createdAt: community.createdAt,
    };
    const existing = this.community(community.id);
    if (existing) {
      this.db.update(communitiesTable).set(values).where(eq(communitiesTable.id, community.id)).run();
    } else {
      this.db.insert(communitiesTable).values(values).run();
    }
  }

  deleteCommunity(id: string) {
    this.db.delete(blocksTable).where(eq(blocksTable.communityId, id)).run();
    this.db.delete(feedbackTable).where(eq(feedbackTable.communityId, id)).run();
    this.db.delete(itemsTable).where(eq(itemsTable.communityId, id)).run();
    this.db.delete(sourcesTable).where(eq(sourcesTable.communityId, id)).run();
    this.db.delete(suggestionsTable).where(eq(suggestionsTable.communityId, id)).run();
    this.db.delete(runsTable).where(eq(runsTable.communityId, id)).run();
    this.db.delete(communitiesTable).where(eq(communitiesTable.id, id)).run();
    this.sqlite.prepare("DELETE FROM layouts WHERE community_id = ?").run(id);
    this.sqlite.prepare("DELETE FROM chat_histories WHERE community_id = ?").run(id);
  }

  layout(communityId: string): { pinned: string[]; order: string[] } | null {
    const row = this.sqlite
      .prepare("SELECT pinned_json, order_json FROM layouts WHERE community_id = ?")
      .get(communityId) as { pinned_json: string; order_json: string } | undefined;
    if (!row) return null;
    return { pinned: jsonList(row.pinned_json), order: jsonList(row.order_json) };
  }

  saveLayout(communityId: string, layout: { pinned: string[]; order: string[] }) {
    this.sqlite
      .prepare(
        `INSERT INTO layouts (community_id, pinned_json, order_json) VALUES (?, ?, ?)
         ON CONFLICT(community_id) DO UPDATE SET pinned_json = excluded.pinned_json, order_json = excluded.order_json`,
      )
      .run(communityId, JSON.stringify(layout.pinned), JSON.stringify(layout.order));
  }

  chatHistory(communityId: string): unknown[] {
    const row = this.sqlite
      .prepare("SELECT turns_json FROM chat_histories WHERE community_id = ?")
      .get(communityId) as { turns_json: string } | undefined;
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.turns_json) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  saveChatHistory(communityId: string, turns: unknown[]) {
    this.sqlite
      .prepare(
        `INSERT INTO chat_histories (community_id, turns_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(community_id) DO UPDATE SET turns_json = excluded.turns_json, updated_at = excluded.updated_at`,
      )
      .run(communityId, JSON.stringify(turns), new Date().toISOString());
  }

  blocks(communityId: string): Block[] {
    return this.db
      .select()
      .from(blocksTable)
      .where(eq(blocksTable.communityId, communityId))
      .orderBy(asc(blocksTable.position))
      .all()
      .map(mapBlock);
  }

  block(id: string): Block | null {
    const row = this.db.select().from(blocksTable).where(eq(blocksTable.id, id)).get();
    return row ? mapBlock(row) : null;
  }

  mediaInUse(url: string): boolean {
    if (!url) return false;
    return Boolean(this.db.select().from(blocksTable).where(eq(blocksTable.url, url)).get());
  }

  insertBlock(block: Block, afterId: string | null): Block {
    const list = this.blocks(block.communityId);
    const index = afterId ? list.findIndex((entry) => entry.id === afterId) : -1;
    const at = index === -1 ? list.length : index + 1;
    this.db.insert(blocksTable).values(blockRow(block, at)).run();
    const ids = list.map((entry) => entry.id);
    ids.splice(at, 0, block.id);
    this.writePositions(block.communityId, ids);
    return { ...block, position: at };
  }

  updateBlock(block: Block) {
    this.db
      .update(blocksTable)
      .set({ kind: block.kind, body: block.text, url: block.url, title: block.title })
      .where(eq(blocksTable.id, block.id))
      .run();
  }

  deleteBlock(id: string) {
    const row = this.block(id);
    if (!row) return;
    this.db.delete(blocksTable).where(eq(blocksTable.id, id)).run();
    this.writePositions(
      row.communityId,
      this.blocks(row.communityId).map((entry) => entry.id),
    );
  }

  moveBlock(id: string, direction: "up" | "down"): Block[] {
    const row = this.block(id);
    if (!row) return [];
    const list = this.blocks(row.communityId);
    const index = list.findIndex((entry) => entry.id === id);
    const target = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || target < 0 || target >= list.length) return list;
    const ids = list.map((entry) => entry.id);
    const [moved] = ids.splice(index, 1);
    if (moved) ids.splice(target, 0, moved);
    this.writePositions(row.communityId, ids);
    return this.blocks(row.communityId);
  }

  orderBlocks(communityId: string, ids: string[]) {
    const existing = this.blocks(communityId).map((entry) => entry.id);
    const have = new Set(existing);
    const ordered = ids.filter((id) => have.has(id));
    for (const id of existing) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    this.writePositions(communityId, ordered);
  }

  private writePositions(communityId: string, ids: string[]) {
    const update = this.sqlite.prepare("UPDATE blocks SET position = ? WHERE id = ? AND community_id = ?");
    this.sqlite.transaction((ordered: string[]) => {
      for (let position = 0; position < ordered.length; position += 1) {
        update.run(position, ordered[position], communityId);
      }
    })(ids);
  }

  sources(communityId?: string): Source[] {
    const rows = communityId
      ? this.db.select().from(sourcesTable).where(eq(sourcesTable.communityId, communityId)).all()
      : this.db.select().from(sourcesTable).all();
    return rows.map(mapSource);
  }

  saveSource(source: Source) {
    const values = {
      id: source.id,
      communityId: source.communityId,
      kind: source.kind,
      tier: source.tier,
      label: source.label,
      configJson: JSON.stringify(source.config),
      health: source.health,
      confirmed: source.confirmed ? 1 : 0,
      lastError: source.lastError,
    };
    const existing = this.db.select().from(sourcesTable).where(eq(sourcesTable.id, source.id)).get();
    if (existing) this.db.update(sourcesTable).set(values).where(eq(sourcesTable.id, source.id)).run();
    else this.db.insert(sourcesTable).values(values).run();
  }

  deleteSource(id: string) {
    this.db.delete(sourcesTable).where(eq(sourcesTable.id, id)).run();
  }

  deleteItemsBySource(communityId: string, sourceId: string) {
    this.db.delete(itemsTable).where(and(eq(itemsTable.communityId, communityId), eq(itemsTable.sourceId, sourceId))).run();
  }

  items(communityId?: string): Item[] {
    const rows = communityId
      ? this.db.select().from(itemsTable).where(eq(itemsTable.communityId, communityId)).all()
      : this.db.select().from(itemsTable).all();
    return rows.map(mapItem);
  }

  item(id: string): Item | null {
    const row = this.db.select().from(itemsTable).where(eq(itemsTable.id, id)).get();
    return row ? mapItem(row) : null;
  }

  insertItem(item: Item) {
    this.db.insert(itemsTable).values(itemRow(item)).onConflictDoNothing().run();
  }

  setItemStatus(id: string, status: JobStatus | null) {
    this.db.update(itemsTable).set({ status }).where(eq(itemsTable.id, id)).run();
  }

  updateItem(id: string, patch: { title?: string; summary?: string }) {
    const existing = this.item(id);
    if (!existing) return null;
    const title = patch.title !== undefined ? patch.title.slice(0, 300) : existing.title;
    const summary = patch.summary !== undefined ? patch.summary.slice(0, 2000) : existing.summary;
    this.db.update(itemsTable).set({ title, summary }).where(eq(itemsTable.id, id)).run();
    return { ...existing, title, summary };
  }

  feedback(communityId?: string): Feedback[] {
    const rows = communityId
      ? this.db.select().from(feedbackTable).where(eq(feedbackTable.communityId, communityId)).all()
      : this.db.select().from(feedbackTable).all();
    return rows.map(mapFeedback);
  }

  addFeedback(entry: Feedback) {
    this.db.insert(feedbackTable).values({
      id: entry.id,
      communityId: entry.communityId,
      itemId: entry.itemId,
      url: entry.url,
      signal: entry.signal,
      dwellMs: entry.dwellMs,
      createdAt: entry.createdAt,
    }).run();
  }

  clearSkips(communityId: string) {
    this.db
      .delete(feedbackTable)
      .where(and(eq(feedbackTable.communityId, communityId), eq(feedbackTable.signal, "skip")))
      .run();
  }

  suggestions(communityId: string): Suggestion[] {
    return this.db
      .select()
      .from(suggestionsTable)
      .where(eq(suggestionsTable.communityId, communityId))
      .all()
      .map((row) => ({
        id: row.id,
        communityId: row.communityId,
        url: row.url,
        label: row.label,
        reason: row.reason,
        createdAt: row.createdAt,
      }));
  }

  addSuggestion(entry: Suggestion) {
    this.db.insert(suggestionsTable).values(entry).run();
  }

  suggestion(id: string): Suggestion | null {
    const row = this.db.select().from(suggestionsTable).where(eq(suggestionsTable.id, id)).get();
    return row
      ? { id: row.id, communityId: row.communityId, url: row.url, label: row.label, reason: row.reason, createdAt: row.createdAt }
      : null;
  }

  deleteSuggestion(id: string) {
    this.db.delete(suggestionsTable).where(eq(suggestionsTable.id, id)).run();
  }

  runs(communityId: string): RunRecord[] {
    return this.db
      .select()
      .from(runsTable)
      .where(eq(runsTable.communityId, communityId))
      .orderBy(desc(runsTable.startedAt))
      .all()
      .map(mapRun);
  }

  addRun(run: RunRecord) {
    this.db.insert(runsTable).values({
      id: run.id,
      communityId: run.communityId,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      itemsFound: run.itemsFound,
      costUsd: run.costUsd,
      errorsJson: JSON.stringify(run.errors),
      stopped: run.stopped ? 1 : 0,
    }).run();
  }

  history(limit = 100) {
    return this.db.select().from(historyTable).orderBy(desc(historyTable.visitedAt)).limit(limit).all();
  }

  addHistory(entry: { id: string; url: string; title: string; visitedAt: string }) {
    this.db.insert(historyTable).values(entry).run();
  }

  clearHistory() {
    this.db.delete(historyTable).run();
  }

  downloads() {
    return this.db.select().from(downloadsTable).orderBy(desc(downloadsTable.createdAt)).all();
  }

  addDownload(entry: { id: string; url: string; filename: string; path: string | null; state: string; createdAt: string }) {
    this.db.insert(downloadsTable).values(entry).run();
  }

  setDownload(id: string, state: string, path: string | null) {
    this.db.update(downloadsTable).set({ state, path }).where(eq(downloadsTable.id, id)).run();
  }
}

function mapBlock(row: typeof blocksTable.$inferSelect): Block {
  const kind: BlockKind = row.kind === "image" || row.kind === "website" || row.kind === "clip" ? row.kind : "text";
  return {
    id: row.id,
    communityId: row.communityId,
    position: row.position,
    kind,
    text: row.body,
    url: row.url,
    title: row.title,
  };
}

function blockRow(block: Block, position: number) {
  return {
    id: block.id,
    communityId: block.communityId,
    position,
    kind: block.kind,
    body: block.text,
    url: block.url,
    title: block.title,
  };
}

function mapCommunity(row: typeof communitiesTable.$inferSelect): Community {
  const taste: TasteProfile = {
    about: row.tasteAbout,
    include: jsonList(row.tasteInclude),
    exclude: jsonList(row.tasteExclude),
    examples: jsonList(row.tasteExamples),
  };
  return {
    id: row.id,
    name: row.name,
    emoji: row.emoji || defaultEmoji(row.type as CommunityType),
    color: communityColor(row.color),
    type: row.type as CommunityType,
    description: row.description,
    taste,
    schedule: row.schedule as Schedule,
    captureEnabled: row.captureEnabled === 1,
    location: row.location,
    profileText: row.profileText,
    lastRunAt: row.lastRunAt,
    createdAt: row.createdAt,
  };
}

function mapSource(row: typeof sourcesTable.$inferSelect): Source {
  return {
    id: row.id,
    communityId: row.communityId,
    kind: row.kind as SourceKind,
    tier: row.tier as Source["tier"],
    label: row.label,
    config: configOf(row.configJson),
    health: row.health as Health,
    confirmed: row.confirmed === 1,
    lastError: row.lastError,
  };
}

function mapItem(row: typeof itemsTable.$inferSelect): Item {
  return {
    id: row.id,
    communityId: row.communityId,
    url: row.url,
    title: row.title,
    summary: row.summary,
    kind: row.kind as ItemKind,
    sourceId: row.sourceId,
    foundAt: row.foundAt,
    score: row.score,
    status: (row.status as JobStatus | null) ?? null,
    eventDate: row.eventDate,
    venue: row.venue,
    price: row.price,
  };
}

function itemRow(item: Item) {
  return {
    id: item.id,
    communityId: item.communityId,
    url: item.url,
    title: item.title,
    summary: item.summary,
    kind: item.kind,
    sourceId: item.sourceId,
    foundAt: item.foundAt,
    score: item.score,
    status: item.status,
    eventDate: item.eventDate,
    venue: item.venue,
    price: item.price,
  };
}

function mapFeedback(row: typeof feedbackTable.$inferSelect): Feedback {
  return {
    id: row.id,
    communityId: row.communityId,
    itemId: row.itemId,
    url: row.url,
    signal: row.signal as FeedbackSignal,
    dwellMs: row.dwellMs,
    createdAt: row.createdAt,
  };
}

function mapRun(row: typeof runsTable.$inferSelect): RunRecord {
  return {
    id: row.id,
    communityId: row.communityId,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    itemsFound: row.itemsFound,
    costUsd: row.costUsd,
    errors: jsonList(row.errorsJson),
    stopped: row.stopped === 1,
  };
}
