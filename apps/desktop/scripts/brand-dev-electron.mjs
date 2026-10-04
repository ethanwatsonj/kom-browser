import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const name = "Kom";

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

const iconPng = path.join(path.dirname(fileURLToPath(import.meta.url)), "../resources/icon.png");
const electronIcns = path.join(electronDir, "dist/Electron.app/Contents/Resources/electron.icns");
if (existsSync(iconPng) && existsSync(path.dirname(electronIcns))) {
  const work = mkdtempSync(path.join(tmpdir(), "kom-icon-"));
  const iconset = path.join(work, "icon.iconset");
  mkdirSync(iconset);
  const sizes = [
    [16, "icon_16x16.png"],
    [32, "icon_16x16@2x.png"],
    [32, "icon_32x32.png"],
    [64, "icon_32x32@2x.png"],
    [128, "icon_128x128.png"],
    [256, "icon_128x128@2x.png"],
    [256, "icon_256x256.png"],
    [512, "icon_256x256@2x.png"],
    [512, "icon_512x512.png"],
    [1024, "icon_512x512@2x.png"],
  ];
  for (const [size, filename] of sizes) {
    execFileSync("sips", ["-z", String(size), String(size), iconPng, "--out", path.join(iconset, filename)], {
      stdio: "ignore",
    });
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", electronIcns], { stdio: "inherit" });
  rmSync(work, { recursive: true, force: true });
}
