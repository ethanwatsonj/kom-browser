import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const name = "Malo";

if (process.platform !== "darwin") process.exit(0);

const require = createRequire(import.meta.url);
let electronDir;
try {
  electronDir = path.dirname(require.resolve("electron/package.json"));
} catch {
  process.exit(0);
}

const plist = path.join(electronDir, "dist/Electron.app/Contents/Info.plist");
if (!existsSync(plist)) process.exit(0);

function read(key) {
  try {
    return execFileSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plist], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

for (const key of ["CFBundleName", "CFBundleDisplayName"]) {
  if (read(key) === name) continue;
  execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${name}`, plist], { stdio: "inherit" });
}
