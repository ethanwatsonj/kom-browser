import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, screen, session, shell, type Session } from "electron";
import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import {
  applyCommunityProfile,
  canonicalUrl,
  captureAllowed,
  cleanBlock,
  defaultEmoji,
  resolveCommunityColor,
  discoverFeed,
  firstGrapheme,
  isBakedSource,
  isDue,
  isSensitiveUrl,
  isTemplateCommunityName,
  kindsFor,
  mediaFileName,
  notesFromBlocks,
  offThePage,
  parseCommunityFile,
  readPagePreview,
  type PageEditProposal,
  type PagePreview,
  rankItems,
  HOME_CHAT_ID,
  isHomeChatId,
  resolveConfidenceLevel,
  serializeCommunity,
  tierFor,
  toIcs,
  upcomingEvents,
  type Block,
  type Community,
  type CommunityType,
  type ItemKind,
  type JobStatus,
  type Schedule,
  type SourceKind,
  type TasteProfile,
} from "@kom/core";
import {
  applyPageEdit,
  chatCommunity,
  chatHome,
  identityFor,
  proposeFor,
  refreshCommunity,
  writeProfileFor,
} from "./agent-run";
import { Browser, askPermission } from "./browser";
import { Store } from "./db";
import { isSecretName, secretStatus, setSecret } from "./secrets";
import { loadDotEnv, resolveTtsVoice, speakText } from "./tts";
import { parseWindowPlacement, windowFrame, windowMin, type WindowPlacement } from "./window-state";

const running = new Set<string>();
const chatAbort = new Map<string, AbortController>();
const profileTimers = new Map<string, ReturnType<typeof setTimeout>>();
const profileSeen = new Map<string, string>();
let profileChain = Promise.resolve();
let quitting = false;
let launchSettled = false;
let ignoreActivateUntil = 0;
let store: Store;
let browser: Browser;
const here = path.dirname(fileURLToPath(import.meta.url));

function mainPath(): string {
  return path.join(app.getPath("userData"), "kom.db");
}

function communityCount(filename: string): number | null {
  if (!existsSync(filename)) return 0;
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    const row = db.prepare("SELECT count(*) AS n FROM communities").get() as { n: number } | undefined;
    return row?.n ?? 0;
  } catch {
    return null;
  } finally {
    db.close();
  }
}

function copyDb(from: string, to: string) {
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = `${to}${suffix}`;
    if (existsSync(file)) unlinkSync(file);
  }
  copyFileSync(from, to);
  for (const suffix of ["-wal", "-shm"]) {
    const side = `${from}${suffix}`;
    if (existsSync(side)) copyFileSync(side, `${to}${suffix}`);
  }
}

function libraryDb(dir: string): string | null {
  for (const name of ["kom.db", "malo.db"]) {
    const file = path.join(dir, name);
    if ((communityCount(file) ?? 0) > 0) return file;
  }
  return null;
}

// Earlier names left the library in Malo, then Community; this folder used malo.db.
function adoptLegacyLibrary() {
  const current = app.getPath("userData");
  const currentDb = mainPath();
  if (communityCount(currentDb) !== 0) return;
  const localLegacy = path.join(current, "malo.db");
  if ((communityCount(localLegacy) ?? 0) > 0) {
    copyDb(localLegacy, currentDb);
    return;
  }
  const sources = ["Malo", "Community"]
    .map((name) => path.join(app.getPath("appData"), name))
    .filter((dir) => path.resolve(dir) !== path.resolve(current));
  const library = [...sources].reverse().find((dir) => libraryDb(dir));
  if (!library) return;
  const from = libraryDb(library);
  if (!from) return;
  copyDb(from, currentDb);
  const secretsFrom = [library, ...sources].find((dir) => existsSync(path.join(dir, "secrets.json")));
  const currentSecrets = path.join(current, "secrets.json");
  if (secretsFrom && !existsSync(currentSecrets)) copyFileSync(path.join(secretsFrom, "secrets.json"), currentSecrets);
  const currentMedia = mediaRoot();
  mkdirSync(currentMedia, { recursive: true });
  for (const dir of sources) {
    const legacyMedia = path.join(dir, "media");
    if (!existsSync(legacyMedia)) continue;
    for (const name of readdirSync(legacyMedia)) {
      const mediaFrom = path.join(legacyMedia, name);
      const mediaTo = path.join(currentMedia, name);
      if (!existsSync(mediaTo)) copyFileSync(mediaFrom, mediaTo);
    }
  }
}

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? "#121a2c" : "#f2f2f2";
}

function storedAppearance(): "light" | "dark" | "system" {
  const value = store.setting("appearance");
  return value === "light" || value === "dark" ? value : "system";
}

function applyStoredAppearance() {
  nativeTheme.themeSource = storedAppearance();
}

// electron-vite kills and relaunches the app on every main-process rebuild.
// A new window shows itself and becomes the frontmost app. Remember whether
// this dev session was already in front so a reload can stay out of the way.
function devFocusPath(): string {
  return path.join(app.getPath("userData"), "dev-focus.json");
}

function readDevFocus(): { ppid: number; focused: boolean } | null {
  try {
    const parsed = JSON.parse(readFileSync(devFocusPath(), "utf8")) as { ppid?: unknown; focused?: unknown };
    if (typeof parsed.ppid !== "number" || typeof parsed.focused !== "boolean") return null;
    return { ppid: parsed.ppid, focused: parsed.focused };
  } catch {
    return null;
  }
}

function writeDevFocus(focused: boolean) {
  if (!process.env.ELECTRON_RENDERER_URL || quitting) return;
  try {
    writeFileSync(devFocusPath(), JSON.stringify({ ppid: process.ppid, focused }));
  } catch {
    // A missing preference should not block the window from opening.
  }
}

function windowStatePath(): string {
  return path.join(app.getPath("userData"), "window-state.json");
}

function readWindowPlacement(): WindowPlacement | null {
  try {
    return parseWindowPlacement(JSON.parse(readFileSync(windowStatePath(), "utf8")));
  } catch {
    return null;
  }
}

function writeWindowPlacement(win: BrowserWindow) {
  if (win.isDestroyed()) return;
  const restored = win.isMaximized() || win.isFullScreen() || win.isMinimized();
  const bounds = restored ? win.getNormalBounds() : win.getBounds();
  const placement: WindowPlacement = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    maximized: win.isMaximized(),
    fullscreen: win.isFullScreen(),
  };
  try {
    writeFileSync(windowStatePath(), JSON.stringify(placement));
  } catch {
    // A missing preference should not block the window from closing.
  }
}

function applySavedChrome(win: BrowserWindow) {
  const frame = windowFrame(readWindowPlacement(), screen.getAllDisplays().map((display) => display.bounds));
  if (frame.fullscreen) {
    if (!win.isFullScreen()) win.setFullScreen(true);
    return;
  }
  if (frame.maximized && !win.isMaximized()) win.maximize();
}

function rememberWindow(win: BrowserWindow) {
  const save = () => writeWindowPlacement(win);
  win.on("resized", save);
  win.on("moved", save);
  win.on("maximize", save);
  win.on("unmaximize", save);
  win.on("enter-full-screen", save);
  win.on("leave-full-screen", save);
  win.on("close", save);
}

function createWindow(options?: { focus?: boolean }) {
  const dev = Boolean(process.env.ELECTRON_RENDERER_URL);
  const previous = dev ? readDevFocus() : null;
  const sameSession = previous?.ppid === process.ppid;
  const stayBack = Boolean(dev && !options?.focus && previous && sameSession && !previous.focused);
  // A process launch can emit activate while the window is still hidden.
  // Dock clicks come later, after this window has settled.
  if (dev && !options?.focus) ignoreActivateUntil = Date.now() + 800;
  const frame = windowFrame(readWindowPlacement(), screen.getAllDisplays().map((display) => display.bounds));
  const restoreChrome = !stayBack && (frame.maximized || frame.fullscreen);
  const win = new BrowserWindow({
    ...(frame.x !== undefined && frame.y !== undefined ? { x: frame.x, y: frame.y } : {}),
    width: frame.width,
    height: frame.height,
    minWidth: windowMin.width,
    minHeight: windowMin.height,
    show: !dev && !restoreChrome,
    focusable: !stayBack,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (restoreChrome) applySavedChrome(win);
  rememberWindow(win);
  nativeTheme.on("updated", () => win.setBackgroundColor(windowBackground()));
  if (dev) {
    win.on("focus", () => writeDevFocus(true));
    win.on("blur", () => writeDevFocus(false));
    win.once("ready-to-show", () => {
      if (win.isDestroyed()) return;
      ignoreActivateUntil = Date.now() + 500;
      if (stayBack) {
        writeDevFocus(false);
        return;
      }
      win.setFocusable(true);
      win.show();
      writeDevFocus(true);
    });
  } else if (restoreChrome) {
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) win.show();
    });
  }
  win.webContents.on("before-input-event", (event, input) => {
    if (!(input.meta || input.control)) return;
    const key = input.key.toLowerCase();
    if (input.type === "keyUp") return;
    if (key === "t" && !input.shift) {
      event.preventDefault();
      browser.openBlank(false);
      win.webContents.send("shortcut", "new-tab");
    } else if (key === "n" && input.shift) {
      event.preventDefault();
      browser.openBlank(true);
      win.webContents.send("shortcut", "private");
    } else if (key === "w") {
      event.preventDefault();
      const active = browser.activeTab();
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
      const active = browser.activeTab();
      if (action === "new-tab" || action === "private") {
        browser.openBlank(action === "private");
        win.webContents.send("shortcut", action);
      }
      if (!active) return;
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
  const persist = session.fromPartition("persist:kom");
  const priv = session.fromPartition("kom-private");
  for (const ses of [persist, priv]) {
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      void askPermission(permission, contents, details).then(callback);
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
  if (!win) throw new Error("Kom has no window open.");
  return win;
}

function syncCapture() {
  browser?.setCaptureEnabled(store.communities().some((community) => community.captureEnabled));
}

function feed(communityId: string | null) {
  const communities = communityId ? [store.community(communityId)].filter((entry): entry is Community => Boolean(entry)) : store.communities();
  const rows = communities.flatMap((community) => {
    const hidden = isTemplateCommunityName(community.name)
      ? new Set<string>()
      : new Set(store.sources(community.id).filter((source) => isBakedSource(source)).map((source) => source.id));
    const feedback = store.feedback(community.id);
    const blocks = store.blocks(community.id);
    const visible = store
      .items(community.id)
      .filter((item) => (!item.sourceId || !hidden.has(item.sourceId)) && !offThePage(item.url, feedback, blocks));
    const ranked = rankItems(visible, feedback, community);
    return ranked.map((item) => ({
      ...item,
      liked: likedItem(item, feedback),
      communityName: community.name,
      communityType: community.type,
      communityEmoji: community.emoji,
      communityColor: community.color,
    }));
  });
  rows.sort((a, b) =>
    communityId
      ? b.score - a.score || b.foundAt.localeCompare(a.foundAt) || a.id.localeCompare(b.id)
      : b.foundAt.localeCompare(a.foundAt) || a.id.localeCompare(b.id),
  );
  const focus = communityId ? store.community(communityId) : null;
  const digest = focus?.type === "connecting" ? digestItems(focus) : [];
  return { items: rows, digest };
}

function likedItem(item: { id: string; url: string }, feedback: { signal: string; itemId: string | null; url: string }[]): boolean {
  return feedback.some((entry) => entry.signal === "like" && (entry.itemId === item.id || entry.url === item.url));
}

function digestItems(focus: Community) {
  const feedback = store.feedback(focus.id);
  return upcomingEvents(
    store.items(focus.id).filter((item) => !offThePage(item.url, feedback, store.blocks(focus.id))),
    new Date(),
  ).map((item) => ({
    ...item,
    liked: likedItem(item, feedback),
    communityName: focus.name,
    communityType: focus.type,
    communityEmoji: focus.emoji,
    communityColor: focus.color,
  }));
}

function scheduleProfile(communityId: string) {
  const existing = profileTimers.get(communityId);
  if (existing) clearTimeout(existing);
  profileTimers.set(
    communityId,
    setTimeout(() => {
      profileTimers.delete(communityId);
      profileChain = profileChain.then(
        () => refreshProfile(communityId),
        () => refreshProfile(communityId),
      );
    }, 1200),
  );
}

async function refreshProfile(communityId: string) {
  const community = store.community(communityId);
  if (!community) return;
  const signature = notesFromBlocks(store.blocks(communityId)).join("\n");
  if (!signature || profileSeen.get(communityId) === signature) return;
  const before = community.description;
  let profile: string | null = null;
  try {
    profile = await writeProfileFor(store, community, store.blocks(communityId));
  } catch {
    return;
  }
  if (!profile) return;
  if (notesFromBlocks(store.blocks(communityId)).join("\n") !== signature) return;
  const current = store.community(communityId);
  if (!current || current.description !== before) return;
  const next = applyCommunityProfile(current, profile);
  profileSeen.set(communityId, signature);
  if (next.description === current.description) return;
  store.saveCommunity(next);
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) win.webContents.send("profile", communityId);
}

function entryKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && /^(block|item):[\w-]+$/.test(entry)).slice(0, 500);
}

function requireCommunity(id: string): Community {
  const community = store.community(id);
  if (!community) throw new Error("Community not found.");
  return community;
}

function requireChatScope(id: string): string {
  if (isHomeChatId(id)) return HOME_CHAT_ID;
  requireCommunity(id);
  return id;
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

const mediaPrivileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true };
protocol.registerSchemesAsPrivileged([
  { scheme: "kom-media", privileges: mediaPrivileges },
  { scheme: "malo-media", privileges: mediaPrivileges },
]);

app.setName("Kom");
app.userAgentFallback = app.userAgentFallback.replace(/\sElectron\/\S+/, "");

app.whenReady().then(() => {
  loadDotEnv();
  mkdirSync(app.getPath("userData"), { recursive: true });
  adoptLegacyLibrary();
  mkdirSync(mediaRoot(), { recursive: true });
  const serveMedia = (request: Request) => {
    const name = mediaFileName(request.url);
    const file = name ? mediaPath(name) : null;
    if (!file) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  };
  protocol.handle("kom-media", serveMedia);
  protocol.handle("malo-media", serveMedia);
  store = new Store(mainPath());
  applyStoredAppearance();
  createWindow();
  launchSettled = true;
  registerIpc();
  void catchUp();
  setInterval(() => void catchUp(), 15 * 60 * 1000);
  if (app.isPackaged) {
    void import("electron-updater")
      .then(({ autoUpdater }) => autoUpdater.checkForUpdatesAndNotify())
      .catch(() => undefined);
  }
});

app.on("before-quit", () => {
  quitting = true;
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (win) writeWindowPlacement(win);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  // Launching the process also emits activate. That must not undo a reload
  // that intentionally left the window hidden.
  if (!launchSettled || Date.now() < ignoreActivateUntil) return;
  const windows = BrowserWindow.getAllWindows();
  if (windows.length === 0) {
    createWindow({ focus: true });
    return;
  }
  for (const win of windows) {
    win.setFocusable(true);
    if (!win.isVisible()) {
      applySavedChrome(win);
      win.show();
    }
  }
  writeDevFocus(true);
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

const pagePreviews = new Map<string, PagePreview>();

async function previewFor(raw: string): Promise<PagePreview> {
  const key = canonicalUrl(raw) ?? raw;
  const cached = pagePreviews.get(key);
  if (cached) return cached;
  const live = browser ? await browser.readOpenPage(raw) : null;
  const preview = live && pageLabel(live) ? live : await readPagePreview(raw);
  if (pageLabel(preview)) {
    pagePreviews.set(key, preview);
    rememberPageLabel(key, preview.title);
  }
  return preview;
}

function pageLabel(preview: PagePreview | null): preview is PagePreview {
  return Boolean(preview && (preview.title || preview.image || preview.description));
}

function rememberPageLabel(url: string, title: string) {
  const label = title.trim();
  const key = canonicalUrl(url);
  if (!label || !key) return;
  for (const community of store.communities()) {
    for (const block of store.blocks(community.id)) {
      if (block.kind !== "website" || block.title.trim() || canonicalUrl(block.url) !== key) continue;
      store.updateBlock({ ...block, title: label });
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
      color: resolveCommunityColor(input.color, existing?.color),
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
    const urls = store.blocks(id).map((block) => block.url);
    store.deleteCommunity(id);
    browser.closeCommunity(id);
    for (const url of urls) forgetMedia(url);
    syncCapture();
  });
  ipcMain.handle("block:list", (_event, communityId: string) => {
    requireCommunity(communityId);
    return store.blocks(communityId);
  });
  ipcMain.handle("block:save", (_event, input: Record<string, unknown>) => {
    const communityId = String(input.communityId ?? "");
    requireCommunity(communityId);
    const cleaned = cleanBlock(input);
    if (!cleaned.ok) throw new Error(cleaned.error);
    const id = typeof input.id === "string" && input.id ? input.id : randomUUID();
    const existing = store.block(id);
    if (existing && existing.communityId !== communityId) throw new Error("Block not found.");
    const block: Block = { id, communityId, position: existing?.position ?? 0, ...cleaned.block };
    if (existing) {
      store.updateBlock(block);
      if (existing.url !== block.url) forgetMedia(existing.url);
      scheduleProfile(communityId);
      return { ...block, position: existing.position };
    }
    const afterId = typeof input.afterId === "string" ? input.afterId : null;
    const saved = store.insertBlock(block, afterId);
    scheduleProfile(communityId);
    return saved;
  });
  ipcMain.handle("block:delete", (_event, id: string) => {
    const existing = store.block(id);
    store.deleteBlock(id);
    if (existing) {
      forgetMedia(existing.url);
      scheduleProfile(existing.communityId);
    }
  });
  ipcMain.handle("block:move", (_event, input: { id: string; direction: "up" | "down" }) => {
    if (input.direction !== "up" && input.direction !== "down") throw new Error("Unknown move.");
    return store.moveBlock(input.id, input.direction);
  });
  ipcMain.handle("layout:get", (_event, communityId: string) => {
    requireCommunity(communityId);
    return store.layout(communityId);
  });
  ipcMain.handle("layout:save", (_event, input: { communityId?: string; pinned?: unknown; order?: unknown }) => {
    const communityId = String(input.communityId ?? "");
    requireCommunity(communityId);
    const order = entryKeys(input.order);
    const pinned = entryKeys(input.pinned).filter((key) => order.includes(key)).slice(0, 3);
    const layout = { pinned, order };
    store.saveLayout(communityId, layout);
    const visual = [...pinned, ...order.filter((key) => !pinned.includes(key))];
    store.orderBlocks(
      communityId,
      visual.flatMap((key) => (key.startsWith("block:") ? [key.slice("block:".length)] : [])),
    );
    return layout;
  });
  ipcMain.handle("chat:history:get", (_event, communityId: string) => {
    return store.chatHistory(requireChatScope(communityId));
  });
  ipcMain.handle("chat:history:save", (_event, input: { communityId?: string; turns?: unknown }) => {
    const communityId = requireChatScope(String(input.communityId ?? ""));
    const turns = Array.isArray(input.turns) ? input.turns.slice(-100) : [];
    store.saveChatHistory(communityId, turns);
    return turns;
  });
  ipcMain.handle("block:preview", (_event, url: string) => previewFor(String(url ?? "")));
  ipcMain.handle("block:pickImage", async () => {
    const choice = await dialog.showOpenDialog(frontWindow(), {
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "gif", "webp", "avif"] }],
      properties: ["openFile"],
    });
    const filePath = choice.filePaths[0];
    if (choice.canceled || !filePath) return null;
    const ext = path.extname(filePath).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif"].includes(ext)) throw new Error("Choose a PNG, JPEG, GIF, WebP, or AVIF.");
    const name = `${randomUUID()}${ext === ".jpeg" ? ".jpg" : ext}`;
    mkdirSync(mediaRoot(), { recursive: true });
    copyFileSync(filePath, path.join(mediaRoot(), name));
    return `kom-media://asset/${name}`;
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
    const github = url.match(/github\.com\/([\w.-]+\/[\w.-]+)/)?.[1];
    const kind: SourceKind = github ? "github" : /feed|rss|atom/i.test(url) ? "rss" : "jsonld";
    store.saveSource({
      id: randomUUID(),
      communityId: suggestion.communityId,
      kind,
      tier: tierFor(kind),
      label: suggestion.label,
      config: github ? { repo: github, url } : { url },
      health: "working",
      confirmed: true,
      lastError: null,
    });
    store.deleteSuggestion(id);
  });
  ipcMain.handle("suggestion:dismiss", (_event, id: string) => store.deleteSuggestion(id));
  ipcMain.handle("agent:refresh", async (event, id: string) => {
    const community = requireCommunity(id);
    if (running.has(id)) {
      return { itemsFound: 0, costUsd: 0, errors: ["A refresh is already running."], stopped: false, titles: [], considered: [] };
    }
    running.add(id);
    try {
      return await refreshCommunity(store, community, (item) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || win.isDestroyed()) return;
        win.webContents.send("feed:item", {
          ...item,
          liked: false,
          communityName: community.name,
          communityType: community.type,
          communityEmoji: community.emoji,
          communityColor: community.color,
        });
      });
    } finally {
      running.delete(id);
    }
  });
  ipcMain.handle(
    "agent:chat",
    async (
      event,
      input: { communityId?: string; message?: string; history?: { role?: string; text?: string }[]; forceLook?: boolean },
    ) => {
      const scopeId = requireChatScope(String(input.communityId ?? ""));
      if (running.has(scopeId)) {
        return {
          message: isHomeChatId(scopeId) ? "Chat is already running." : "A look is already running for this space.",
          looked: false,
          itemsFound: 0,
          costUsd: 0,
          errors: [isHomeChatId(scopeId) ? "Chat is already running." : "A look is already running for this space."],
          stopped: false,
          recommendation: null,
          considered: [],
          pageEdit: null,
          thinking: [],
        };
      }
      const controller = new AbortController();
      running.add(scopeId);
      chatAbort.set(scopeId, controller);
      try {
        const history = Array.isArray(input.history)
          ? input.history.flatMap((turn): { role: "user" | "assistant"; text: string }[] => {
              const role = turn.role === "assistant" || turn.role === "user" ? turn.role : null;
              const text = typeof turn.text === "string" ? turn.text.trim() : "";
              return role && text ? [{ role, text }] : [];
            })
          : [];
        const message = typeof input.message === "string" ? input.message : "";
        const onProgress = (step: string) => {
          const win = BrowserWindow.fromWebContents(event.sender);
          if (!win || win.isDestroyed()) return;
          win.webContents.send("chat:progress", { communityId: scopeId, step });
        };
        if (isHomeChatId(scopeId)) {
          return await chatHome(store, { message, history }, onProgress, controller.signal);
        }
        return await chatCommunity(
          store,
          requireCommunity(scopeId),
          {
            message,
            history,
            forceLook: input.forceLook === true,
          },
          onProgress,
          controller.signal,
        );
      } finally {
        chatAbort.delete(scopeId);
        running.delete(scopeId);
      }
    },
  );
  ipcMain.handle("agent:chat:stop", (_event, communityId: string) => {
    const scopeId = requireChatScope(String(communityId ?? ""));
    const controller = chatAbort.get(scopeId);
    if (!controller) return { ok: false };
    controller.abort();
    return { ok: true };
  });
  ipcMain.handle(
    "page:applyEdit",
    (_event, input: { communityId?: string; summary?: string; ops?: PageEditProposal["ops"] }) => {
      const community = requireCommunity(String(input.communityId ?? ""));
      const ops = Array.isArray(input.ops) ? input.ops : [];
      if (ops.length === 0) return { applied: 0, removed: 0, edited: 0, added: 0 };
      return applyPageEdit(
        store,
        community,
        { summary: typeof input.summary === "string" ? input.summary : "", ops },
        { onForgetMedia: forgetMedia, onProfile: scheduleProfile },
      );
    },
  );
  ipcMain.handle("agent:propose", async (_event, input: Record<string, unknown>) => {
    const draft = draftCommunity(input);
    return proposeFor(store, draft);
  });
  ipcMain.handle("agent:identity", async (_event, input: { name?: string; hints?: string }) =>
    identityFor(store, input.name ?? "", input.hints ?? ""),
  );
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
  ipcMain.handle("feedback:clearSkips", (_event, communityId: string) => {
    requireCommunity(communityId);
    store.clearSkips(communityId);
  });
  ipcMain.handle("item:status", (_event, input: { id: string; status: JobStatus | null }) => {
    store.setItemStatus(input.id, input.status);
  });
  ipcMain.handle(
    "item:add",
    (
      event,
      input: { communityId?: string; url?: string; title?: string; summary?: string; kind?: string; score?: number },
    ) => {
      const community = requireCommunity(String(input.communityId ?? ""));
      const url = canonicalUrl(String(input.url ?? ""));
      if (!url) throw new Error("That link is not a page Kom can save.");
      if (store.items(community.id).some((item) => item.url === url)) {
        throw new Error("That page is already on the board.");
      }
      const allowed = kindsFor(community.type) as readonly string[];
      const kind = (allowed.includes(String(input.kind ?? "")) ? String(input.kind) : allowed[0] ?? "article") as ItemKind;
      const score = typeof input.score === "number" && Number.isFinite(input.score) ? Math.min(1, Math.max(0, input.score)) : 0.72;
      const item = {
        id: randomUUID(),
        communityId: community.id,
        url,
        title: String(input.title ?? "").trim() || url,
        summary: String(input.summary ?? "").trim(),
        kind,
        sourceId: null,
        foundAt: new Date().toISOString(),
        score,
        status: null,
        eventDate: null,
        venue: null,
        price: null,
      };
      store.insertItem(item);
      store.addFeedback({
        id: randomUUID(),
        communityId: community.id,
        itemId: item.id,
        url,
        signal: "save",
        dwellMs: null,
        createdAt: new Date().toISOString(),
      });
      const payload = {
        ...item,
        liked: true,
        communityName: community.name,
        communityType: community.type,
        communityEmoji: community.emoji,
        communityColor: community.color,
      };
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) win.webContents.send("feed:item", payload);
      return payload;
    },
  );
  ipcMain.handle("capture:add", (_event, input: { communityId: string; url: string; title: string; summary: string }) => {
    const community = requireCommunity(input.communityId);
    const allowed = captureAllowed({ url: input.url, captureEnabled: community.captureEnabled, privateWindow: false });
    if (!allowed.ok) throw new Error(allowed.reason);
    const url = canonicalUrl(input.url);
    if (!url) throw new Error("That link is not a page Kom can save.");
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
    const allowed = new Set([
      "cost.perRunUsd",
      "cost.monthlyUsd",
      "location",
      "model.provider",
      "model.name",
      "appearance",
      "home.backdrop",
      "kernel.enabled",
      "chat.tts",
      "chat.tts.voice",
      "chat.confidence",
    ]);
    if (!allowed.has(input.key)) throw new Error("Unknown setting.");
    if (input.key === "appearance" && input.value !== "light" && input.value !== "dark" && input.value !== "system") {
      throw new Error("Unknown appearance.");
    }
    if (input.key === "kernel.enabled" && input.value !== "0" && input.value !== "1") {
      throw new Error("Unknown kernel setting.");
    }
    if (input.key === "chat.tts" && input.value !== "0" && input.value !== "1") {
      throw new Error("Unknown chat voice setting.");
    }
    if (input.key === "chat.tts.voice") {
      store.setSetting(input.key, resolveTtsVoice(input.value));
      return settingsView();
    }
    if (input.key === "chat.confidence") {
      store.setSetting(input.key, String(resolveConfidenceLevel(input.value)));
      return settingsView();
    }
    if (
      input.key === "model.provider"
      && input.value !== "anthropic"
      && input.value !== "openai"
      && input.value !== "google"
      && input.value !== "openrouter"
    ) {
      throw new Error("Unknown model provider.");
    }
    store.setSetting(input.key, input.value);
    if (input.key === "appearance") applyStoredAppearance();
    return settingsView();
  });
  ipcMain.handle("tts:speak", async (_event, input: { text?: string }) => {
    const text = typeof input?.text === "string" ? input.text : "";
    return speakText(text, store.setting("chat.tts.voice"));
  });
  ipcMain.handle("secrets:set", (_event, input: { name: string; value: string }) => {
    if (!isSecretName(input.name)) throw new Error("Unknown key.");
    setSecret(input.name, input.value);
    return secretStatus();
  });
  ipcMain.handle("file:export", async (_event, id: string) => {
    const community = requireCommunity(id);
    const choice = await dialog.showSaveDialog(frontWindow(), { defaultPath: `${community.name}.kommunity.json`, filters: [{ name: "Kom file", extensions: ["json"] }] });
    if (choice.canceled || !choice.filePath) return false;
    writeFileSync(
      choice.filePath,
      serializeCommunity({
        community,
        sources: store.sources(id),
        items: store.items(id),
        feedback: store.feedback(id),
        blocks: store.blocks(id),
      }),
    );
    return true;
  });
  ipcMain.handle("file:import", async () => {
    const choice = await dialog.showOpenDialog(frontWindow(), { filters: [{ name: "Kom file", extensions: ["json"] }], properties: ["openFile"] });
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
      color: resolveCommunityColor(parsed.file.community.color),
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
    for (const block of parsed.file.blocks) {
      store.insertBlock(
        {
          id: randomUUID(),
          communityId: id,
          position: 0,
          kind: block.kind,
          text: block.text,
          url: block.url,
          title: block.title,
        },
        null,
      );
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
  ipcMain.handle("browser:community", (_event, communityId: string | null) => {
    browser.setCommunity(communityId ?? null);
  });
  ipcMain.handle("browser:new", (_event, isPrivate?: boolean, communityId?: string | null) => browser.openBlank(Boolean(isPrivate), communityId));
  ipcMain.handle("browser:close", (_event, id: string) => browser.close(id));
  ipcMain.handle("browser:activate", (_event, id: string) => browser.activate(id));
  ipcMain.handle("browser:navigate", async (_event, input: { id: string; address: string; itemId?: string }) => {
    const item = input.itemId ? store.item(input.itemId) : null;
    await browser.navigate(
      input.id,
      input.address,
      input.itemId ? { itemId: input.itemId, communityId: item?.communityId ?? null } : undefined,
    );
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
    appearance: storedAppearance(),
    homeBackdrop: store.setting("home.backdrop") === "1",
    kernelEnabled: store.setting("kernel.enabled") === "1",
    ttsEnabled: store.setting("chat.tts") === "1",
    ttsVoice: resolveTtsVoice(store.setting("chat.tts.voice")),
    chatConfidence: resolveConfidenceLevel(store.setting("chat.confidence")),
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
    color: resolveCommunityColor(input.color),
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

function mediaRoot(): string {
  return path.join(app.getPath("userData"), "media");
}

function mediaPath(name: string): string | null {
  const root = path.resolve(mediaRoot());
  const file = path.resolve(root, name);
  if (file !== path.join(root, name)) return null;
  if (!existsSync(file)) return null;
  return file;
}

function forgetMedia(url: string) {
  const name = mediaFileName(url);
  if (!name || store.mediaInUse(url)) return;
  const file = mediaPath(name);
  if (file) unlinkSync(file);
}
