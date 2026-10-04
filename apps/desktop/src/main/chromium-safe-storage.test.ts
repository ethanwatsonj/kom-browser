import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import test from "node:test";
import { decryptChromiumSafeStorage } from "./chromium-safe-storage.ts";

function encrypt(plaintext: string, password: string): string {
  const key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
  return Buffer.concat([Buffer.from("v10"), cipher.update(plaintext, "utf8"), cipher.final()]).toString("base64");
}

test("decrypts a Chromium safeStorage payload with the Keychain password", () => {
  const password = randomBytes(16).toString("hex");
  const encoded = encrypt("AIza-test-key", password);
  assert.equal(decryptChromiumSafeStorage(encoded, password), "AIza-test-key");
  assert.equal(decryptChromiumSafeStorage(encoded, "wrong-password"), null);
  assert.equal(decryptChromiumSafeStorage("not-base64-v10", password), null);
});
