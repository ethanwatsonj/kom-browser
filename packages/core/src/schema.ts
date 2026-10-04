import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const communitiesTable = sqliteTable("communities", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  emoji: text("emoji").notNull().default(""),
  color: text("color").notNull().default("neutral"),
  type: text("type").notNull(),
  description: text("description").notNull().default(""),
  tasteAbout: text("taste_about").notNull().default(""),
  tasteInclude: text("taste_include").notNull().default("[]"),
  tasteExclude: text("taste_exclude").notNull().default("[]"),
  tasteExamples: text("taste_examples").notNull().default("[]"),
  schedule: text("schedule").notNull().default("daily"),
  captureEnabled: integer("capture_enabled").notNull().default(0),
  location: text("location"),
  profileText: text("profile_text"),
  lastRunAt: text("last_run_at"),
  createdAt: text("created_at").notNull(),
});

export const blocksTable = sqliteTable("blocks", {
  id: text("id").primaryKey(),
  communityId: text("community_id").notNull(),
  position: integer("position").notNull(),
  kind: text("kind").notNull(),
  body: text("text").notNull().default(""),
  url: text("url").notNull().default(""),
  title: text("title").notNull().default(""),
});

export const sourcesTable = sqliteTable("sources", {
  id: text("id").primaryKey(),
  communityId: text("community_id").notNull(),
  kind: text("kind").notNull(),
  tier: integer("tier").notNull(),
  label: text("label").notNull(),
  configJson: text("config_json").notNull().default("{}"),
  health: text("health").notNull().default("working"),
  confirmed: integer("confirmed").notNull().default(1),
  lastError: text("last_error"),
});

export const itemsTable = sqliteTable("items", {
  id: text("id").primaryKey(),
  communityId: text("community_id").notNull(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull().default(""),
  kind: text("kind").notNull(),
  sourceId: text("source_id"),
  foundAt: text("found_at").notNull(),
  score: real("score").notNull().default(0),
  status: text("status"),
  eventDate: text("event_date"),
  venue: text("venue"),
  price: text("price"),
});

export const feedbackTable = sqliteTable("feedback", {
  id: text("id").primaryKey(),
  communityId: text("community_id").notNull(),
  itemId: text("item_id"),
  url: text("url").notNull(),
  signal: text("signal").notNull(),
  dwellMs: integer("dwell_ms"),
  createdAt: text("created_at").notNull(),
});

export const runsTable = sqliteTable("runs", {
  id: text("id").primaryKey(),
  communityId: text("community_id").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at").notNull(),
  itemsFound: integer("items_found").notNull(),
  costUsd: real("cost_usd").notNull(),
  errorsJson: text("errors_json").notNull().default("[]"),
  stopped: integer("stopped").notNull().default(0),
});

export const suggestionsTable = sqliteTable("suggestions", {
  id: text("id").primaryKey(),
  communityId: text("community_id").notNull(),
  url: text("url").notNull(),
  label: text("label").notNull(),
  reason: text("reason").notNull(),
  createdAt: text("created_at").notNull(),
});

export const settingsTable = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const historyTable = sqliteTable("history", {
  id: text("id").primaryKey(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  visitedAt: text("visited_at").notNull(),
});

export const downloadsTable = sqliteTable("downloads", {
  id: text("id").primaryKey(),
  url: text("url").notNull(),
  filename: text("filename").notNull(),
  path: text("path"),
  state: text("state").notNull(),
  createdAt: text("created_at").notNull(),
});
