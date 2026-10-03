import { app, BrowserWindow, dialog, ipcMain, session, shell, type Session } from "electron";
import { existsSync } from "node:fs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  canonicalUrl,
  captureAllowed,
  defaultEmoji,
  discoverFeed,
  firstGrapheme,
  isDue,
  isSensitiveUrl,
  kindsFor,
  parseCommunityFile,
  rankItems,
  serializeCommunity,
  tierFor,
  toIcs,
  upcomingEvents,
  type Community,
  type CommunityType,
  type ItemKind,
  type JobStatus,
  type Schedule,
  type SourceKind,
  type TasteProfile,
} from "@malo/core";
import { identityFor, proposeFor, refreshCommunity, rewriteFor } from "./agent-run";
import { Browser, askPermission } from "./browser";
import { Store } from "./db";
import { isSecretName, secretStatus, setSecret } from "./secrets";

const running = new Set<string>();
let store: Store;
let browser: Browser;
const here = path.dirname(fileURLToPath(import.meta.url));

function mainPath(): string {
  return path.join(app.getPath("userData"), "malo.db");
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: "#f4f1ea",
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (!(input.meta || input.control)) return;
    const key = input.key.toLowerCase();
    if (input.type === "keyUp") return;
    if (key === "t" && !input.shift) {
      event.preventDefault();
      browser.openBlank(false);
    } else if (key === "n" && input.shift) {
      event.preventDefault();
      browser.openBlank(true);
    } else if (key === "w") {
      event.preventDefault();
      const active = browser.snapshot().find((tab) => tab.active);
      if (active) browser.close(active.id);
    } else if (key === "l") {
      event.preventDefault();
      win.webContents.send("shortcut", "focus-address");
    } else if (key === "f") {
      event.preventDefault();
      win.webContents.send("shortcut", "find");
    }
  });
  const { persist, priv } = browserSessions();
  browser = new Browser(win, { persist, priv }, {
    onTabs: (tabs) => win.webContents.send("tabs", tabs),
    onFound: (matches) => win.webContents.send("found", matches),
    onCapture: (offer) => {
      if (!offer) {
        win.webContents.send("capture", null);
        return;
      }
      const communities = store.communities().filter((community) =>
        captureAllowed({ url: offer.url, captureEnabled: community.captureEnabled, privateWindow: offer.privateWindow }).ok,
      );
      win.webContents.send("capture", { ...offer, communities });
    },
    onHistory: (url, title) => {
      if (isSensitiveUrl(url)) return;
      store.addHistory({ id: randomUUID(), url, title, visitedAt: new Date().toISOString() });
    },
    onDwell: (itemId, url, dwellMs) => {
      const item = store.item(itemId);
      if (!item) return;
      store.addFeedback({
        id: randomUUID(),
        communityId: item.communityId,
        itemId,
        url,
        signal: "dwell",
        dwellMs,
        createdAt: new Date().toISOString(),
      });
    },
    onShortcut: (action) => {
      const active = browser.snapshot().find((tab) => tab.active);
      if (!active) return;
      if (action === "new-tab") browser.openBlank(false);
      if (action === "private") browser.openBlank(true);
      if (action === "close-tab") browser.close(active.id);
      if (action === "back") browser.back(active.id);
      if (action === "forward") browser.forward(active.id);
      if (action === "reload") browser.reload(active.id);
      if (action === "focus-address" || action === "find") win.webContents.send("shortcut", action);
    },
  });
  browser.openBlank(false);
  syncCapture();
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(here, "../renderer/index.html"));
  return win;
}

function browserSessions() {
  if (wiredSessions) return wiredSessions;
  const persist = session.fromPartition("persist:malo");
  const priv = session.fromPartition("malo-private");
  for (const ses of [persist, priv]) {
    ses.setPermissionRequestHandler((_contents, permission, callback) => {
      void askPermission(permission).then(callback);
    });
    ses.on("will-download", (_event, item) => {
      const filename = path.basename(item.getFilename() || "download");
      let savePath = path.join(app.getPath("downloads"), filename);
      if (existsSync(savePath)) savePath = path.join(app.getPath("downloads"), `${Date.now()}-${filename}`);
      item.setSavePath(savePath);
      const id = randomUUID();
      store.addDownload({ id, url: item.getURL(), filename, path: savePath, state: "progressing", createdAt: new Date().toISOString() });
      item.once("done", (_done, state) => store.setDownload(id, state, savePath));
    });
  }
  wiredSessions = { persist, priv };
  return wiredSessions;
}

let wiredSessions: { persist: Session; priv: Session } | null = null;

function frontWindow(): BrowserWindow {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!win) throw new Error("Malo has no window open.");
  return win;
}

function syncCapture() {
  browser?.setCaptureEnabled(store.communities().some((community) => community.captureEnabled));
}

function feed(communityId: string | null) {
  const communities = communityId ? [store.community(communityId)].filter((entry): entry is Community => Boolean(entry)) : store.communities();
  const rows = communities.flatMap((community) => {
    const ranked = rankItems(store.items(community.id), store.feedback(community.id), community);
    return ranked.map((item) => ({
      ...item,
      communityName: community.name,
      communityType: community.type,
      communityEmoji: community.emoji,
    }));
  });
  rows.sort((a, b) => b.score - a.score || b.foundAt.localeCompare(a.foundAt));
  const focus = communityId ? store.community(communityId) : null;
  const digest = focus?.type === "connecting" ? upcomingEvents(store.items(focus.id), new Date()) : [];
  return { items: rows, digest };
}

function requireCommunity(id: string): Community {
  const community = store.community(id);
  if (!community) throw new Error("Community not found.");
  return community;
}

function asTaste(value: unknown): TasteProfile {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const list = (entry: unknown) => (Array.isArray(entry) ? entry.filter((item): item is string => typeof item === "string") : []);
  return {
    about: typeof record.about === "string" ? record.about : "",
    include: list(record.include),
    exclude: list(record.exclude),
    examples: list(record.examples),
  };
}

app.setName("Malo");
app.userAgentFallback = app.userAgentFallback.replace(/\sElectron\/\S+/, "");

app.whenReady().then(() => {
  mkdirSync(app.getPath("userData"), { recursive: true });
  store = new Store(mainPath());
  createWindow();
  registerIpc();
  void catchUp();
  setInterval(() => void catchUp(), 15 * 60 * 1000);
  if (app.isPackaged) {
    void import("electron-updater")
      .then(({ autoUpdater }) => autoUpdater.checkForUpdatesAndNotify())
      .catch(() => undefined);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

async function catchUp() {
  for (const community of store.communities()) {
    if (!isDue(community.lastRunAt, community.schedule, new Date())) continue;
    if (running.has(community.id)) continue;
    running.add(community.id);
    try {
      await refreshCommunity(store, community);
    } catch (error) {
      store.addRun({
        id: randomUUID(),
        communityId: community.id,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        itemsFound: 0,
        costUsd: 0,
        errors: [error instanceof Error ? error.message : "Refresh failed"],
        stopped: true,
      });
    } finally {
      running.delete(community.id);
    }
  }
}

function registerIpc() {
  ipcMain.handle("state:get", () => ({
    communities: store.communities(),
    settings: settingsView(),
    feed: feed(null),
  }));
  ipcMain.handle("feed:get", (_event, communityId: string | null) => feed(communityId));
  ipcMain.handle("community:get", (_event, id: string) => ({
    community: store.community(id),
    sources: store.sources(id),
    suggestions: store.suggestions(id),
    runs: store.runs(id).slice(0, 20),
  }));
  ipcMain.handle("community:save", async (_event, input: Record<string, unknown>) => {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const type = input.type;
    if (!name) throw new Error("Name is required.");
    if (type !== "people" && type !== "project" && type !== "connecting") throw new Error("Unknown community type.");
    const id = typeof input.id === "string" && input.id ? input.id : randomUUID();
    const existing = store.community(id);
    const community: Community = {
      id,
      name,
      emoji: firstGrapheme(typeof input.emoji === "string" ? input.emoji : existing?.emoji ?? "") || defaultEmoji(type),
      type,
      description: typeof input.description === "string" ? input.description : "",
      taste: asTaste(input.taste),
      schedule: input.schedule === "manual" || input.schedule === "weekly" ? input.schedule : "daily",
      captureEnabled: Boolean(input.captureEnabled),
      location: typeof input.location === "string" && input.location ? input.location : null,
      profileText: typeof input.profileText === "string" ? input.profileText : null,
      lastRunAt: existing?.lastRunAt ?? null,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    store.saveCommunity(community);
    if (Array.isArray(input.sources) && !existing) {
      for (const entry of input.sources) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as Record<string, unknown>;
        const kind = record.kind;
        if (typeof kind !== "string") continue;
        const config = record.config && typeof record.config === "object" ? (record.config as Record<string, string>) : {};
        if (kind === "rss" && typeof config.url === "string") {
          const discovered = await discoverFeed(config.url, fetch).catch(() => null);
          if (discovered) config.url = discovered;
        }
        store.saveSource({
          id: randomUUID(),
          communityId: id,
          kind: kind as SourceKind,
          tier: tierFor(kind as SourceKind),
          label: typeof record.label === "string" ? record.label : kind,
          config,
          health: "working",
          confirmed: record.confirmed !== false,
          lastError: null,
        });
      }
    }
    syncCapture();
    return community;
  });
  ipcMain.handle("community:delete", (_event, id: string) => {
    store.deleteCommunity(id);
    syncCapture();
  });
  ipcMain.handle("source:save", (_event, input: Record<string, unknown>) => {
    const communityId = String(input.communityId ?? "");
    requireCommunity(communityId);
    const kind = String(input.kind ?? "") as SourceKind;
    const id = typeof input.id === "string" && input.id ? input.id : randomUUID();
    store.saveSource({
      id,
      communityId,
      kind,
      tier: tierFor(kind),
      label: typeof input.label === "string" ? input.label : kind,
      config: input.config && typeof input.config === "object" ? (input.config as Record<string, string>) : {},
      health: "working",
      confirmed: input.confirmed !== false,
      lastError: null,
    });
  });
  ipcMain.handle("source:delete", (_event, id: string) => store.deleteSource(id));
  ipcMain.handle("suggestion:accept", (_event, id: string) => {
    const suggestion = store.suggestion(id);
    if (!suggestion) return;
    const url = canonicalUrl(suggestion.url) ?? suggestion.url;
    store.saveSource({
      id: randomUUID(),
      communityId: suggestion.communityId,
      kind: /feed|rss|atom/i.test(url) ? "rss" : "jsonld",
      tier: /feed|rss|atom/i.test(url) ? 1 : 2,
      label: suggestion.label,
      config: { url },
      health: "working",
      confirmed: true,
      lastError: null,
    });
    store.deleteSuggestion(id);
  });
  ipcMain.handle("suggestion:dismiss", (_event, id: string) => store.deleteSuggestion(id));
  ipcMain.handle("agent:refresh", async (_event, id: string) => {
    const community = requireCommunity(id);
    if (running.has(id)) return { itemsFound: 0, costUsd: 0, errors: ["A refresh is already running."], stopped: false };
    running.add(id);
    try {
      return await refreshCommunity(store, community);
    } finally {
      running.delete(id);
    }
  });
  ipcMain.handle("agent:propose", async (_event, input: Record<string, unknown>) => {
    const draft = draftCommunity(input);
    return proposeFor(store, draft);
  });
  ipcMain.handle("agent:identity", async (_event, input: { name?: string; hints?: string }) =>
    identityFor(store, input.name ?? "", input.hints ?? ""),
  );
  ipcMain.handle("agent:rewrite", async (_event, id: string) => rewriteFor(store, requireCommunity(id)));
  ipcMain.handle("feedback:add", (_event, input: { communityId: string; itemId?: string; url: string; signal: "like" | "dislike" | "save" | "skip" | "dwell" }) => {
    const url = canonicalUrl(input.url) ?? input.url;
    store.addFeedback({
      id: randomUUID(),
      communityId: input.communityId,
      itemId: input.itemId ?? null,
      url,
      signal: input.signal,
      dwellMs: null,
      createdAt: new Date().toISOString(),
    });
  });
  ipcMain.handle("item:status", (_event, input: { id: string; status: JobStatus | null }) => {
    store.setItemStatus(input.id, input.status);
  });
  ipcMain.handle("capture:add", (_event, input: { communityId: string; url: string; title: string; summary: string }) => {
    const community = requireCommunity(input.communityId);
    const allowed = captureAllowed({ url: input.url, captureEnabled: community.captureEnabled, privateWindow: false });
    if (!allowed.ok) throw new Error(allowed.reason);
    const url = canonicalUrl(input.url);
    if (!url) throw new Error("That link is not a page Malo can save.");
    const kind = (kindsFor(community.type)[0] ?? "article") as ItemKind;
    store.insertItem({
      id: randomUUID(),
      communityId: community.id,
      url,
      title: input.title || url,
      summary: input.summary,
      kind,
      sourceId: null,
      foundAt: new Date().toISOString(),
      score: 0.72,
      status: null,
      eventDate: null,
      venue: null,
      price: null,
    });
    store.addFeedback({
      id: randomUUID(),
      communityId: community.id,
      itemId: null,
      url,
      signal: "save",
      dwellMs: null,
      createdAt: new Date().toISOString(),
    });
  });
  ipcMain.handle("settings:set", (_event, input: { key: string; value: string }) => {
    const allowed = new Set(["cost.perRunUsd", "cost.monthlyUsd", "location", "model.provider", "model.name", "search.provider"]);
    if (!allowed.has(input.key)) throw new Error("Unknown setting.");
    store.setSetting(input.key, input.value);
    return settingsView();
  });
  ipcMain.handle("secrets:set", (_event, input: { name: string; value: string }) => {
    if (!isSecretName(input.name)) throw new Error("Unknown key.");
    setSecret(input.name, input.value);
    return secretStatus();
  });
  ipcMain.handle("file:export", async (_event, id: string) => {
    const community = requireCommunity(id);
    const choice = await dialog.showSaveDialog(frontWindow(), { defaultPath: `${community.name}.malo.json`, filters: [{ name: "Malo community", extensions: ["json"] }] });
    if (choice.canceled || !choice.filePath) return false;
    writeFileSync(
      choice.filePath,
      serializeCommunity({
        community,
        sources: store.sources(id),
        items: store.items(id),
        feedback: store.feedback(id),
      }),
    );
    return true;
  });
  ipcMain.handle("file:import", async () => {
    const choice = await dialog.showOpenDialog(frontWindow(), { filters: [{ name: "Malo community", extensions: ["json"] }], properties: ["openFile"] });
    const filePath = choice.filePaths[0];
    if (choice.canceled || !filePath) return null;
    const parsed = parseCommunityFile(readFileSync(filePath, "utf8"));
    if (!parsed.ok) throw new Error(parsed.error);
    const id = randomUUID();
    const now = new Date().toISOString();
    store.saveCommunity({
      id,
      ...parsed.file.community,
      emoji: firstGrapheme(parsed.file.community.emoji) || defaultEmoji(parsed.file.community.type),
      schedule: parsed.file.community.schedule as Schedule,
      type: parsed.file.community.type as CommunityType,
      lastRunAt: null,
      createdAt: now,
    });
    const sourceIds = new Map<string, string>();
    for (const source of parsed.file.sources) {
      const sourceId = randomUUID();
      sourceIds.set(source.label, sourceId);
      store.saveSource({
        id: sourceId,
        communityId: id,
        kind: source.kind,
        tier: source.tier,
        label: source.label,
        config: source.config,
        health: "working",
        confirmed: source.confirmed,
        lastError: null,
      });
    }
    for (const item of parsed.file.items) {
      store.insertItem({
        id: randomUUID(),
        communityId: id,
        url: item.url,
        title: item.title,
        summary: item.summary,
        kind: item.kind,
        sourceId: item.sourceLabel ? sourceIds.get(item.sourceLabel) ?? null : null,
        foundAt: item.foundAt,
        score: item.score,
        status: item.status,
        eventDate: item.eventDate,
        venue: item.venue,
        price: item.price,
      });
    }
    for (const entry of parsed.file.feedback) {
      store.addFeedback({
        id: randomUUID(),
        communityId: id,
        itemId: null,
        url: entry.url,
        signal: entry.signal,
        dwellMs: entry.dwellMs,
        createdAt: entry.createdAt,
      });
    }
    return id;
  });
  ipcMain.handle("calendar:save", async (_event, itemId: string) => {
    const item = store.item(itemId);
    if (!item) throw new Error("Item not found.");
    const choice = await dialog.showSaveDialog(frontWindow(), { defaultPath: `${item.title}.ics`, filters: [{ name: "Calendar", extensions: ["ics"] }] });
    if (choice.canceled || !choice.filePath) return false;
    writeFileSync(choice.filePath, toIcs(item));
    void shell.openPath(choice.filePath);
    return true;
  });
  ipcMain.handle("history:list", () => store.history());
  ipcMain.handle("history:clear", () => store.clearHistory());
  ipcMain.handle("downloads:list", () => store.downloads());
  ipcMain.handle("browser:new", (_event, isPrivate?: boolean) => browser.openBlank(Boolean(isPrivate)));
  ipcMain.handle("browser:close", (_event, id: string) => browser.close(id));
  ipcMain.handle("browser:activate", (_event, id: string) => browser.activate(id));
  ipcMain.handle("browser:navigate", async (_event, input: { id: string; address: string; itemId?: string }) => {
    await browser.navigate(input.id, input.address, input.itemId ? { itemId: input.itemId } : undefined);
  });
  ipcMain.handle("browser:back", (_event, id: string) => browser.back(id));
  ipcMain.handle("browser:forward", (_event, id: string) => browser.forward(id));
  ipcMain.handle("browser:reload", (_event, id: string) => browser.reload(id));
  ipcMain.handle("browser:find", (_event, input: { id: string; text: string }) => browser.find(input.id, input.text));
  ipcMain.handle("browser:stopFind", (_event, id: string) => browser.stopFind(id));
  ipcMain.handle("browser:bounds", (_event, bounds: { x: number; y: number; width: number; height: number }) => {
    browser.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
  });
}

function settingsView() {
  const month = new Date().toISOString().slice(0, 7);
  return {
    perRunUsd: store.setting("cost.perRunUsd"),
    monthlyUsd: store.setting("cost.monthlyUsd"),
    spentThisMonth: store.monthSpend(month),
    location: store.setting("location"),
    modelProvider: store.setting("model.provider"),
    modelName: store.setting("model.name"),
    searchProvider: store.setting("search.provider"),
    secrets: secretStatus(),
    version: app.getVersion(),
  };
}

function draftCommunity(input: Record<string, unknown>): Community {
  const type = input.type === "people" || input.type === "connecting" ? input.type : "project";
  return {
    id: "draft",
    name: typeof input.name === "string" ? input.name : "Draft",
    emoji: defaultEmoji(type),
    type,
    description: typeof input.description === "string" ? input.description : "",
    taste: asTaste(input.taste),
    schedule: "daily",
    captureEnabled: false,
    location: typeof input.location === "string" ? input.location : null,
    profileText: typeof input.profileText === "string" ? input.profileText : null,
    lastRunAt: null,
    createdAt: new Date().toISOString(),
  };
}
