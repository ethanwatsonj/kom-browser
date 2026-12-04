import { app, safeStorage } from "electron";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decryptChromiumSafeStorage } from "./chromium-safe-storage";

const NAMES = ["anthropic", "openai", "google", "openrouter", "kernel"] as const;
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
  return {
    anthropic: Boolean(getSecret("anthropic")),
    openai: Boolean(getSecret("openai")),
    google: Boolean(getSecret("google")),
    openrouter: Boolean(getSecret("openrouter")),
    kernel: Boolean(getSecret("kernel")),
  };
}

export function getSecret(name: SecretName): string | null {
  const encoded = readAll()[name];
  if (!encoded) return null;
  if (safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(encoded, "base64"));
    } catch {
      // Renaming the app (Malo, then Community, now Kom) creates a new Keychain
      // item. Ciphertext copied forward still belongs to the previous name.
    }
  }
  const recovered = unlockWithPreviousApp(encoded);
  if (!recovered) return null;
  try {
    setSecret(name, recovered);
  } catch {
    // The key is usable for this launch even if it cannot be rewritten yet.
  }
  return recovered;
}

// Earlier app names. Electron stores the safeStorage password as
// "<name> Safe Storage" / "<name> Key", and some versions use "<name>" as the account.
const PREVIOUS_APP_NAMES = ["Malo", "Community", "Kom"];
const keychainPasswords = new Map<string, string | null>();

function unlockWithPreviousApp(encoded: string): string | null {
  if (process.platform !== "darwin") return null;
  const current = app.getName();
  for (const name of PREVIOUS_APP_NAMES) {
    if (name === current) continue;
    for (const account of [`${name} Key`, name]) {
      const password = keychainPassword(`${name} Safe Storage`, account);
      if (!password) continue;
      const plain = decryptChromiumSafeStorage(encoded, password);
      if (plain) return plain;
    }
  }
  return null;
}

function keychainPassword(service: string, account: string): string | null {
  const id = `${service}\0${account}`;
  const cached = keychainPasswords.get(id);
  if (cached !== undefined) return cached;
  let password: string | null = null;
  try {
    password = execFileSync("/usr/bin/security", ["find-generic-password", "-s", service, "-a", account, "-w"], {
      encoding: "utf8",
      timeout: 20_000,
    }).replace(/\n$/, "");
  } catch {
    password = null;
  }
  keychainPasswords.set(id, password);
  return password;
}

export function setSecret(name: SecretName, value: string) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("macOS Keychain is unavailable, so Kom will not store this key.");
  }
  const all = readAll();
  if (!value.trim()) delete all[name];
  else all[name] = safeStorage.encryptString(value.trim()).toString("base64");
  writeFileSync(filePath(), JSON.stringify(all));
}
