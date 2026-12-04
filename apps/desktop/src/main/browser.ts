import {
  dialog,
  type BrowserWindow,
  type MediaAccessPermissionRequest,
  type PermissionRequest,
  type Session,
  type WebContents,
  type WebContentsView,
} from "electron";
import { WebContentsView as View } from "electron";
import { canonicalUrl, isSensitiveUrl, normalizeAddress, previewFromDocument, type PagePreview } from "@kom/core";
import { randomUUID } from "node:crypto";

export type TabState = {
  id: string;
  communityId: string | null;
  sourceCommunityId: string | null;
  title: string;
  url: string;
  favicon: string;
  private: boolean;
  loading: boolean;
  active: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
};

export type CaptureOffer = {
  url: string;
  title: string;
  description: string;
  privateWindow: boolean;
};

type Tab = {
  id: string;
  communityId: string | null;
  view: WebContentsView | null;
  title: string;
  url: string;
  favicon: string;
  private: boolean;
  loading: boolean;
  origin: { itemId: string; communityId: string | null; url: string; at: number } | null;
};

export class Browser {
  private tabs: Tab[] = [];
  private communityId: string | null = null;
  private activeId = "";
  private activeByCommunity = new Map<string, string>();
  private bounds = { x: 0, y: 0, width: 0, height: 0 };
  private captureEnabled = false;
  private captureGeneration = 0;

  constructor(
    private readonly win: BrowserWindow,
    private readonly sessions: { persist: Session; priv: Session },
    private readonly hooks: {
      onTabs: (tabs: TabState[]) => void;
      onFound: (matches: number) => void;
      onCapture: (offer: CaptureOffer | null) => void;
      onHistory: (url: string, title: string) => void;
      onDwell: (itemId: string, url: string, dwellMs: number) => void;
      onShortcut: (action: string) => void;
    },
  ) {}

  setCaptureEnabled(value: boolean) {
    this.captureEnabled = value;
  }

  snapshot(): TabState[] {
    return this.tabs.map((tab) => ({
      id: tab.id,
      communityId: tab.communityId,
      sourceCommunityId: this.sourceCommunityId(tab),
      title: tab.title || "New tab",
      url: tab.url,
      favicon: tab.favicon,
      private: tab.private,
      loading: tab.loading,
      active: tab.id === this.activeFor(tab.communityId),
      canGoBack: tab.view?.webContents.navigationHistory.canGoBack() ?? false,
      canGoForward: tab.view?.webContents.navigationHistory.canGoForward() ?? false,
    }));
  }

  activeTab(): TabState | null {
    return this.snapshot().find((tab) => tab.id === this.activeId) ?? null;
  }

  publish() {
    this.hooks.onTabs(this.snapshot());
    this.place();
  }

  setCommunity(id: string | null) {
    this.communityId = id;
    this.activeId = this.activeFor(id);
    this.publish();
    void this.offerCapture();
  }

  openBlank(isPrivate = false, communityId?: string | null, focus = true): string {
    const owner = communityId === undefined ? this.communityId : communityId;
    const tab: Tab = {
      id: randomUUID(),
      communityId: owner,
      view: null,
      title: "New tab",
      url: "",
      favicon: "",
      private: isPrivate,
      loading: false,
      origin: null,
    };
    this.tabs.push(tab);
    this.activeByCommunity.set(this.key(owner), tab.id);
    if (focus) {
      this.communityId = owner;
      this.activeId = tab.id;
      this.hooks.onCapture(null);
    }
    this.publish();
    return tab.id;
  }

  close(id: string) {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (!tab) return;
    this.finishDwell(tab, "");
    this.destroy(tab);
    this.tabs = this.tabs.filter((entry) => entry.id !== id);
    const remaining = this.group(tab.communityId);
    if (remaining.length === 0) {
      this.activeByCommunity.delete(this.key(tab.communityId));
      if (this.same(tab.communityId, this.communityId)) {
        this.activeId = "";
        this.hooks.onCapture(null);
      } else if (this.activeId === id) {
        this.activeId = "";
      }
      this.publish();
      return;
    }
    const remembered = this.activeByCommunity.get(this.key(tab.communityId));
    if (remembered === id || !remaining.some((entry) => entry.id === remembered)) {
      this.activeByCommunity.set(this.key(tab.communityId), remaining.at(-1)!.id);
    }
    if (this.same(tab.communityId, this.communityId)) this.activeId = this.activeFor(this.communityId);
    this.publish();
  }

  closeCommunity(id: string) {
    for (const tab of this.group(id)) {
      this.finishDwell(tab, "");
      this.destroy(tab);
    }
    this.tabs = this.tabs.filter((tab) => !this.same(tab.communityId, id));
    this.activeByCommunity.delete(this.key(id));
    if (this.same(this.communityId, id)) {
      this.activeId = "";
      this.hooks.onCapture(null);
    }
    this.publish();
  }

  activate(id: string) {
    const tab = this.tabs.find((entry) => entry.id === id);
    if (!tab) return;
    this.communityId = tab.communityId;
    this.activeByCommunity.set(this.key(tab.communityId), tab.id);
    this.activeId = tab.id;
    this.publish();
    void this.offerCapture();
  }

  async navigate(id: string, address: string, origin?: { itemId: string; communityId: string | null }) {
    const tab = this.tabs.find((entry) => entry.id === id) ?? this.tabs.find((entry) => entry.id === this.activeId);
    if (!tab) return;
    const url = normalizeAddress(address);
    if (!url || !/^https?:/i.test(url)) return;
    this.activeByCommunity.set(this.key(tab.communityId), tab.id);
    if (this.same(tab.communityId, this.communityId)) this.activeId = tab.id;
    const loaded = tab.view ? canonicalUrl(tab.view.webContents.getURL()) : null;
    const target = canonicalUrl(url);
    const samePage = Boolean(loaded && target && loaded === target);
    const previousHost = faviconHost(tab.url);
    this.finishDwell(tab, url);
    const view = this.ensureView(tab);
    tab.url = url;
    if (!samePage) {
      tab.loading = true;
      if (faviconHost(url) !== previousHost) tab.favicon = "";
    }
    if (origin) tab.origin = { itemId: origin.itemId, communityId: origin.communityId, url, at: Date.now() };
    this.publish();
    if (!samePage) await view.webContents.loadURL(url);
  }

  back(id: string) {
    this.view(id)?.webContents.navigationHistory.goBack();
  }

  forward(id: string) {
    this.view(id)?.webContents.navigationHistory.goForward();
  }

  reload(id: string) {
    this.view(id)?.webContents.reload();
  }

  find(id: string, text: string) {
    const contents = this.view(id)?.webContents;
    if (!contents) return;
    if (!text) {
      contents.stopFindInPage("clearSelection");
      return;
    }
    contents.findInPage(text);
  }

  stopFind(id: string) {
    this.view(id)?.webContents.stopFindInPage("clearSelection");
  }

  async readOpenPage(url: string): Promise<PagePreview | null> {
    const target = canonicalUrl(url);
    if (!target || isSensitiveUrl(target)) return null;
    const tab = [...this.tabs].reverse().find((entry) => {
      if (entry.private || !entry.view || !entry.url) return false;
      return canonicalUrl(entry.url) === target;
    });
    if (!tab?.view) return null;
    let fields: unknown = null;
    try {
      fields = await tab.view.webContents.executeJavaScript(READ_PAGE, true);
    } catch {
      fields = null;
    }
    const preview = previewFromDocument(fields && typeof fields === "object" ? fields : {}, target);
    if (preview.title || preview.image || preview.description) return preview;
    const label = tab.title.trim();
    if (!label || label === "New tab") return null;
    return previewFromDocument({ title: label }, target);
  }

  setBounds(bounds: { x: number; y: number; width: number; height: number }) {
    this.bounds = bounds;
    this.place();
  }

  private key(id: string | null): string {
    return id ?? "";
  }

  private same(a: string | null, b: string | null): boolean {
    return a === b;
  }

  private group(id: string | null): Tab[] {
    return this.tabs.filter((tab) => tab.communityId === id);
  }

  private activeFor(id: string | null): string {
    const stored = this.activeByCommunity.get(this.key(id)) ?? "";
    const tabs = this.group(id);
    if (tabs.some((tab) => tab.id === stored)) return stored;
    return tabs.at(-1)?.id ?? "";
  }

  private destroy(tab: Tab) {
    if (!tab.view) return;
    this.win.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
  }

  private view(id: string) {
    return this.tabs.find((tab) => tab.id === id)?.view ?? null;
  }

  private ensureView(tab: Tab): WebContentsView {
    if (tab.view) return tab.view;
    const view = new View({
      webPreferences: {
        partition: tab.private ? "kom-private" : "persist:kom",
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    view.webContents.setWindowOpenHandler(({ url }) => {
      const focus = tab.communityId === this.communityId;
      const opened = this.openBlank(tab.private, tab.communityId, focus);
      void this.navigate(opened, url);
      return { action: "deny" };
    });
    view.webContents.on("before-input-event", (event, input) => {
      const action = shortcut(input);
      if (!action) return;
      event.preventDefault();
      this.hooks.onShortcut(action);
    });
    view.webContents.on("page-title-updated", (_event, title) => {
      tab.title = title;
      this.publish();
    });
    view.webContents.on("page-favicon-updated", (_event, favicons) => {
      const next = pickFavicon(favicons);
      if (next === tab.favicon) return;
      tab.favicon = next;
      this.publish();
    });
    view.webContents.on("did-start-navigation", (details) => {
      if (!details.isMainFrame || !/^https?:/i.test(details.url)) return;
      const nextHost = faviconHost(details.url);
      const previousHost = faviconHost(tab.url);
      tab.url = details.url;
      if (!details.isSameDocument) {
        tab.loading = true;
        if (nextHost !== previousHost) tab.favicon = "";
      }
      this.publish();
    });
    view.webContents.on("did-start-loading", () => {
      tab.loading = true;
      this.publish();
    });
    view.webContents.on("did-stop-loading", () => {
      tab.loading = false;
      tab.url = view.webContents.getURL();
      tab.title = view.webContents.getTitle() || tab.title;
      this.publish();
      if (!tab.private && /^https?:/i.test(tab.url)) this.hooks.onHistory(tab.url, tab.title);
      void this.offerCapture();
    });
    view.webContents.on("found-in-page", (_event, result) => {
      this.hooks.onFound(result.matches);
    });
    view.webContents.on("will-navigate", (event, url) => {
      if (!/^https?:/i.test(url)) event.preventDefault();
    });
    this.win.contentView.addChildView(view);
    tab.view = view;
    return view;
  }

  private place() {
    for (const tab of this.tabs) {
      if (!tab.view) continue;
      const visible = tab.id === this.activeId && tab.communityId === this.communityId && this.bounds.width > 8 && this.bounds.height > 8 && tab.url !== "";
      tab.view.setVisible(visible);
      if (visible) tab.view.setBounds(this.bounds);
    }
  }

  private sourceCommunityId(tab: Tab): string | null {
    const communityId = tab.origin?.communityId;
    if (!communityId || !tab.origin) return null;
    if (canonicalUrl(tab.url) !== canonicalUrl(tab.origin.url)) return null;
    return communityId;
  }

  private finishDwell(tab: Tab, nextUrl: string) {
    if (!tab.origin) return;
    if (nextUrl && canonicalize(nextUrl) === canonicalize(tab.origin.url)) return;
    const dwellMs = Date.now() - tab.origin.at;
    if (dwellMs >= 15_000) this.hooks.onDwell(tab.origin.itemId, tab.origin.url, dwellMs);
    tab.origin = null;
  }

  private async offerCapture() {
    const generation = ++this.captureGeneration;
    const tab = this.tabs.find((entry) => entry.id === this.activeId);
    if (!tab || !tab.view || !tab.url || tab.private || !this.captureEnabled || isSensitiveUrl(tab.url) || tab.communityId !== this.communityId) {
      this.hooks.onCapture(null);
      return;
    }
    let description = "";
    try {
      const value = await tab.view.webContents.executeJavaScript(
        `document.querySelector('meta[name="description"]')?.content || ""`,
        true,
      );
      description = typeof value === "string" ? value.slice(0, 500) : "";
    } catch {
      description = "";
    }
    if (generation !== this.captureGeneration) return;
    this.hooks.onCapture({
      url: tab.url,
      title: tab.title,
      description,
      privateWindow: tab.private,
    });
  }
}

const READ_PAGE = `(() => {
  const content = (selectors) => {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      const value = node && node.getAttribute("content");
      if (value && value.trim()) return value.trim();
    }
    return "";
  };
  const icon = document.querySelector('link[rel="apple-touch-icon"], link[rel="icon"], link[rel="shortcut icon"]');
  return {
    title: content(['meta[property="og:title"]', 'meta[name="twitter:title"]']) || (document.title || "").trim(),
    description: content(['meta[property="og:description"]', 'meta[name="description"]', 'meta[name="twitter:description"]']),
    image: content(['meta[property="og:image"]', 'meta[name="twitter:image"]', 'meta[property="twitter:image"]']),
    imageWidth: content(['meta[property="og:image:width"]']),
    imageHeight: content(['meta[property="og:image:height"]']),
    icon: icon && icon.href ? icon.href : "",
    site: content(['meta[property="og:site_name"]']),
  };
})()`;

function faviconHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function pickFavicon(favicons: string[]): string {
  for (const favicon of favicons) {
    const safe = safeFavicon(favicon);
    if (safe) return safe;
  }
  return "";
}

function safeFavicon(value: string): string {
  if (value.length > 64_000) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (/^data:image\/[a-z0-9.+-]+;/i.test(value)) return value;
  return "";
}

function canonicalize(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

export function shortcut(input: { meta?: boolean; control?: boolean; shift?: boolean; key: string; type?: string }): string | null {
  if (input.type === "keyUp") return null;
  const command = Boolean(input.meta || input.control);
  if (!command) return null;
  const key = input.key.toLowerCase();
  if (key === "t") return "new-tab";
  if (key === "w") return "close-tab";
  if (key === "l") return "focus-address";
  if (key === "f") return "find";
  if (key === "r") return "reload";
  if (key === "[") return "back";
  if (key === "]") return "forward";
  if (key === "n" && input.shift) return "private";
  return null;
}

export async function askPermission(
  permission: string,
  contents?: WebContents | null,
  details?: PermissionRequest | MediaAccessPermissionRequest,
): Promise<boolean> {
  const quiet = new Set(["clipboard-sanitized-write", "fullscreen", "pointerLock"]);
  // Sites such as X request motion sensors from several frames on every load.
  // A desktop browser has no use for them, and each request was its own dialog.
  const denied = new Set(["sensors", "accelerometer", "gyroscope", "magnetometer", "ambient-light-sensor"]);
  if (denied.has(permission)) return false;
  if (quiet.has(permission)) return true;

  const requestingHost = hostFromUrl(details?.requestingUrl) ?? hostFromUrl(contents?.getURL()) ?? "This site";
  const topLevelHost = hostFromUrl(contents?.getURL()) ?? "this site";
  const prompt = permissionPrompt(permission, requestingHost, topLevelHost, details);

  const choice = await dialog.showMessageBox({
    type: "question",
    message: prompt.message,
    detail: prompt.detail,
    buttons: ["Block", "Allow"],
    defaultId: 0,
    cancelId: 0,
  });
  return choice.response === 1;
}

function hostFromUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).host;
    return host || null;
  } catch {
    return null;
  }
}

function permissionPrompt(
  permission: string,
  requestingHost: string,
  topLevelHost: string,
  details?: PermissionRequest | MediaAccessPermissionRequest,
): { message: string; detail?: string } {
  if (permission === "storage-access" || permission === "top-level-storage-access") {
    return {
      message: `${requestingHost} wants to use cookies and site data on ${topLevelHost}`,
      detail:
        "This will otherwise be blocked by your privacy settings. It helps the content you interacted with work correctly, but may allow tracking.",
    };
  }

  if (permission === "media") {
    const types = "mediaTypes" in (details ?? {}) ? (details as MediaAccessPermissionRequest).mediaTypes ?? [] : [];
    const camera = types.includes("video");
    const mic = types.includes("audio");
    if (camera && mic) return { message: `${requestingHost} wants to use your camera and microphone` };
    if (camera) return { message: `${requestingHost} wants to use your camera` };
    if (mic) return { message: `${requestingHost} wants to use your microphone` };
    return { message: `${requestingHost} wants to use your camera and microphone` };
  }

  if (permission === "geolocation") return { message: `${requestingHost} wants to use your location` };
  if (permission === "notifications") return { message: `${requestingHost} wants to send you notifications` };
  if (permission === "clipboard-read") {
    return { message: `${requestingHost} wants to see text and images copied to the clipboard` };
  }
  if (permission === "display-capture") return { message: `${requestingHost} wants to share your screen` };
  if (permission === "midi" || permission === "midiSysex") {
    return { message: `${requestingHost} wants to access MIDI devices` };
  }
  if (permission === "idle-detection") return { message: `${requestingHost} wants to know when you're actively using this device` };
  if (permission === "window-management") return { message: `${requestingHost} wants to manage windows on your screens` };
  if (permission === "openExternal") return { message: `${requestingHost} wants to open an external application` };
  if (permission === "fileSystem") return { message: `${requestingHost} wants to access files on your device` };
  if (permission === "speaker-selection") return { message: `${requestingHost} wants to select an audio output device` };
  if (permission === "keyboardLock") return { message: `${requestingHost} wants to lock your keyboard` };
  if (permission === "mediaKeySystem") return { message: `${requestingHost} wants to play protected media` };

  const readable = permission.replace(/-/g, " ");
  return { message: `${requestingHost} wants to use ${readable}` };
}
