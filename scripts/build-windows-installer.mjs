// Low-space Windows rebuild. Run npm run build first. Reuse an unpacked
// Electron runtime from npm run build:win without staging a second copy.
import { createPackage, extractFile } from "@electron/asar";
import { execFileSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const release = join(root, "release");
const runtime = join(release, "win-unpacked");
const metadata = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const { name, productName, version, description, author, type, main } = metadata;
if (process.platform !== "win32" || process.arch !== "x64" || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("A Windows x64 build of HetAI with a numeric X.Y.Z version is required.");
}
if (readFileSync(join(runtime, "version"), "utf8").trim() !==
    readFileSync(join(root, "node_modules/electron/dist/version"), "utf8").trim()) {
  throw new Error("Regenerate the matching Electron runtime with npm run build:win.");
}

const nsisCache = join(process.env.LOCALAPPDATA, "electron-builder", "Cache", "nsis");
const compiler = process.env.MAKENSIS || (existsSync(nsisCache) && readdirSync(nsisCache)
  .map(id => join(nsisCache, id, "Bin", "makensis.exe")).find(existsSync));
if (!compiler) throw new Error("Set MAKENSIS to the path of the NSIS 3 compiler.");

const temp = mkdtempSync(join(release, ".nsis-"));
try {
  const stage = join(temp, "app");
  const sources = [
    ...readdirSync(join(root, "dist"), { recursive: true, withFileTypes: true })
      .filter(file => file.isFile() && /\.(?:html|css|js|svg|png|webp|woff2?)$/.test(file.name))
      .map(file => relative(root, join(file.parentPath, file.name))),
    ...["main.mjs", "preload.cjs", "capture-privacy.mjs", "windows-capabilities.mjs"]
      .map(file => join("electron", file)),
  ];
  if (!sources.includes(join("dist", "index.html"))) throw new Error("Run npm run build first.");
  for (const source of sources) {
    const target = join(stage, source);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, source), target);
  }
  writeFileSync(join(stage, "package.json"), JSON.stringify({ name, productName, version, description, author, type, main }));
  const archive = join(temp, "app.asar");
  // NSIS needs the ASAR write handle closed before it can read the file.
  await finished(await createPackage(stage, archive));
  for (const source of [...sources, "package.json"]) {
    if (!extractFile(archive, source).equals(readFileSync(join(stage, source)))) {
      throw new Error("ASAR verification failed for " + source);
    }
  }
  renameSync(archive, join(runtime, "resources/app.asar"));

  // The installer and uninstaller use the same explicit runtime file list.
  const files = [
    ...readdirSync(runtime).filter(file => /^(?:HetAI\.exe|version|LICENSE\.electron\.txt|LICENSES\.chromium\.html|vk_swiftshader_icd\.json|[\w.-]+\.(?:dll|pak|bin|dat))$/.test(file)),
    ...readdirSync(join(runtime, "locales")).filter(f => /^[\w-]+\.pak$/.test(f)).map(f => join("locales", f)),
    join("resources", "app.asar"),
  ];
  if (!files.includes("HetAI.exe")) throw new Error("Unpacked HetAI.exe is missing.");
  const install = [];
  let lastDir;
  for (const file of files) {
    const dir = dirname(file);
    if (dir !== lastDir) install.push('SetOutPath "$INSTDIR' + (dir === "." ? "" : "\\" + dir) + '"');
    install.push('File "win-unpacked\\' + file + '"');
    lastDir = dir;
  }
  writeFileSync(join(temp, "install.nsh"), install.join("\n"));
  writeFileSync(join(temp, "remove.nsh"), files.map(f => 'Delete "$INSTDIR\\' + f + '"').join("\n"));
  execFileSync(compiler, ["/NOCD", "/V3", "/DAPP_VERSION=" + version,
    "/DMANIFEST_DIR=" + basename(temp), join(root, "scripts/windows-setup.nsi")],
    { cwd: release, stdio: "inherit", windowsHide: true });
} finally {
  if (dirname(temp) === release && basename(temp).startsWith(".nsis-")) {
    rmSync(temp, { recursive: true, force: true });
  }
}
