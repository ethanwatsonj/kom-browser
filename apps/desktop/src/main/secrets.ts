import { app, safeStorage } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const NAMES = ["anthropic", "openai", "exa", "brave", "ticketmaster", "songkick", "bandsintown"] as const;
export type SecretName = (typeof NAMES)[number];

export function isSecretName(value: string): value is SecretName {
  return (NAMES as readonly string[]).includes(value);
}

function filePath(): string {
  const dir = app.getPath("userData");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "secrets.json");
}

function readAll(): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(filePath(), "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])));
  } catch {
    return {};
  }
}

export function secretStatus(): Record<SecretName, boolean> {
  const all = readAll();
  return {
    anthropic: Boolean(all.anthropic),
    openai: Boolean(all.openai),
    exa: Boolean(all.exa),
    brave: Boolean(all.brave),
    ticketmaster: Boolean(all.ticketmaster),
    songkick: Boolean(all.songkick),
    bandsintown: Boolean(all.bandsintown),
  };
}

export function getSecret(name: SecretName): string | null {
  const encoded = readAll()[name];
  if (!encoded) return null;
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(encoded, "base64"));
  } catch {
    return null;
  }
}

export function setSecret(name: SecretName, value: string) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("macOS Keychain is unavailable, so Malo will not store this key.");
  }
  const all = readAll();
  if (!value.trim()) delete all[name];
  else all[name] = safeStorage.encryptString(value.trim()).toString("base64");
  writeFileSync(filePath(), JSON.stringify(all));
}
