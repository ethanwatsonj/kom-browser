import { createDecipheriv, pbkdf2Sync } from "node:crypto";

const PREFIX = "v10";

// Chromium and Electron safeStorage on macOS: AES-128-CBC, PBKDF2-SHA1, salt
// "saltysalt", 1003 rounds, and a 16-byte IV of spaces. The password lives in
// Keychain under "<app name> Safe Storage".
export function decryptChromiumSafeStorage(encoded: string, password: string): string | null {
  const raw = Buffer.from(encoded, "base64");
  if (raw.subarray(0, PREFIX.length).toString("utf8") !== PREFIX || raw.length <= PREFIX.length) return null;
  const key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
  try {
    const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    return Buffer.concat([decipher.update(raw.subarray(PREFIX.length)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
