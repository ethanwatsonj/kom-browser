export const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS communities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'neutral',
  type TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  taste_about TEXT NOT NULL DEFAULT '',
  taste_include TEXT NOT NULL DEFAULT '[]',
  taste_exclude TEXT NOT NULL DEFAULT '[]',
  taste_examples TEXT NOT NULL DEFAULT '[]',
  schedule TEXT NOT NULL DEFAULT 'daily',
  capture_enabled INTEGER NOT NULL DEFAULT 0,
  location TEXT,
  profile_text TEXT,
  last_run_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blocks (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  tier INTEGER NOT NULL,
  label TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  health TEXT NOT NULL DEFAULT 'working',
  confirmed INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  source_id TEXT,
  found_at TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  status TEXT,
  event_date TEXT,
  venue TEXT,
  price TEXT,
  UNIQUE (community_id, url),
  FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  item_id TEXT,
  url TEXT NOT NULL,
  signal TEXT NOT NULL,
  dwell_ms INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  items_found INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  errors_json TEXT NOT NULL DEFAULT '[]',
  stopped INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS suggestions (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  url TEXT NOT NULL,
  label TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  visited_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS downloads (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  filename TEXT NOT NULL,
  path TEXT,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS layouts (
  community_id TEXT PRIMARY KEY,
  pinned_json TEXT NOT NULL DEFAULT '[]',
  order_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS chat_histories (
  community_id TEXT PRIMARY KEY,
  turns_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS blocks_community ON blocks(community_id, position);
CREATE INDEX IF NOT EXISTS items_community ON items(community_id);
CREATE INDEX IF NOT EXISTS feedback_community ON feedback(community_id);
CREATE INDEX IF NOT EXISTS history_visited ON history(visited_at);
`;
