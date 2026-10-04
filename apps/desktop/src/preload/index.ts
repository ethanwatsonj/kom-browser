import { contextBridge, ipcRenderer } from "electron";

const api = {
  state: () => ipcRenderer.invoke("state:get"),
  feed: (communityId: string | null) => ipcRenderer.invoke("feed:get", communityId),
  community: (id: string) => ipcRenderer.invoke("community:get", id),
  saveCommunity: (input: unknown) => ipcRenderer.invoke("community:save", input),
  deleteCommunity: (id: string) => ipcRenderer.invoke("community:delete", id),
  blocks: (communityId: string) => ipcRenderer.invoke("block:list", communityId),
  saveBlock: (input: unknown) => ipcRenderer.invoke("block:save", input),
  deleteBlock: (id: string) => ipcRenderer.invoke("block:delete", id),
  moveBlock: (id: string, direction: "up" | "down") => ipcRenderer.invoke("block:move", { id, direction }),
  layout: (communityId: string) => ipcRenderer.invoke("layout:get", communityId),
  saveLayout: (input: unknown) => ipcRenderer.invoke("layout:save", input),
  previewPage: (url: string) => ipcRenderer.invoke("block:preview", url),
  pickImage: () => ipcRenderer.invoke("block:pickImage"),
  saveSource: (input: unknown) => ipcRenderer.invoke("source:save", input),
  deleteSource: (id: string) => ipcRenderer.invoke("source:delete", id),
  acceptSuggestion: (id: string) => ipcRenderer.invoke("suggestion:accept", id),
  dismissSuggestion: (id: string) => ipcRenderer.invoke("suggestion:dismiss", id),
  refresh: (id: string) => ipcRenderer.invoke("agent:refresh", id),
  propose: (input: unknown) => ipcRenderer.invoke("agent:propose", input),
  identity: (name: string, hints: string) => ipcRenderer.invoke("agent:identity", { name, hints }),
  feedback: (input: unknown) => ipcRenderer.invoke("feedback:add", input),
  clearSkips: (communityId: string) => ipcRenderer.invoke("feedback:clearSkips", communityId),
  setStatus: (id: string, status: string | null) => ipcRenderer.invoke("item:status", { id, status }),
  captureAdd: (input: unknown) => ipcRenderer.invoke("capture:add", input),
  setSetting: (key: string, value: string) => ipcRenderer.invoke("settings:set", { key, value }),
  setSecret: (name: string, value: string) => ipcRenderer.invoke("secrets:set", { name, value }),
  exportCommunity: (id: string) => ipcRenderer.invoke("file:export", id),
  importCommunity: () => ipcRenderer.invoke("file:import"),
  saveCalendar: (itemId: string) => ipcRenderer.invoke("calendar:save", itemId),
  history: () => ipcRenderer.invoke("history:list"),
  clearHistory: () => ipcRenderer.invoke("history:clear"),
  downloads: () => ipcRenderer.invoke("downloads:list"),
  setTabCommunity: (communityId: string | null) => ipcRenderer.invoke("browser:community", communityId),
  newTab: (isPrivate?: boolean, communityId?: string | null) => ipcRenderer.invoke("browser:new", isPrivate, communityId),
  closeTab: (id: string) => ipcRenderer.invoke("browser:close", id),
  activateTab: (id: string) => ipcRenderer.invoke("browser:activate", id),
  navigate: (id: string, address: string, itemId?: string) => ipcRenderer.invoke("browser:navigate", { id, address, itemId }),
  back: (id: string) => ipcRenderer.invoke("browser:back", id),
  forward: (id: string) => ipcRenderer.invoke("browser:forward", id),
  reload: (id: string) => ipcRenderer.invoke("browser:reload", id),
  find: (id: string, text: string) => ipcRenderer.invoke("browser:find", { id, text }),
  stopFind: (id: string) => ipcRenderer.invoke("browser:stopFind", id),
  setBounds: (bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.invoke("browser:bounds", bounds),
  onTabs: (callback: (tabs: unknown) => void) => subscribe("tabs", callback),
  onFound: (callback: (matches: number) => void) => subscribe("found", callback),
  onCapture: (callback: (offer: unknown) => void) => subscribe("capture", callback),
  onProfile: (callback: (communityId: unknown) => void) => subscribe("profile", callback),
  onFeedItem: (callback: (item: unknown) => void) => subscribe("feed:item", callback),
  onShortcut: (callback: (action: string) => void) => subscribe("shortcut", callback),
};

function subscribe<T>(channel: string, callback: (value: T) => void) {
  const listener = (_event: unknown, value: T) => callback(value);
  ipcRenderer.on(channel, listener as Parameters<typeof ipcRenderer.on>[1]);
  return () => ipcRenderer.removeListener(channel, listener as Parameters<typeof ipcRenderer.on>[1]);
}

contextBridge.exposeInMainWorld("malo", api);
