import { spawnSync } from "node:child_process";
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = process.env;
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT ||
  join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Android", "Sdk");
const tools = join(sdk, "build-tools", "36.0.0");
const platform = join(sdk, "platforms", "android-36", "android.jar");
const android = join(root, "android");
const manifest = join(android, "AndroidManifest.xml");
const minApi = readFileSync(manifest, "utf8").match(/android:minSdkVersion="(\d+)"/)?.[1] || "29";
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const output = join(root, "release", `HetAI-${version}.apk`);
const exe = process.platform === "win32" ? ".exe" : "";
const jdk = name => env.JAVA_HOME ? join(env.JAVA_HOME, "bin", name + exe) : name + exe;
const jvm = ["-Xmx160m", "-XX:+UseSerialGC", "-XX:ActiveProcessorCount=2"];
const jdkFlags = jvm.map(flag => "-J" + flag);

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root, stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit", windowsHide: true, encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (exit ${result.status})`);
  return result.stdout;
}

const keystore = env.HETAI_KEYSTORE ? resolve(env.HETAI_KEYSTORE) : join(homedir(), ".android", "debug.keystore");
if (env.HETAI_KEYSTORE && (!env.HETAI_KEY_ALIAS || !env.HETAI_STORE_PASSWORD)) {
  throw new Error("Set HETAI_KEY_ALIAS and HETAI_STORE_PASSWORD for the custom keystore.");
}
for (const file of [platform, tools, keystore, join(root, "dist", "index.html")]) {
  if (!existsSync(file)) throw new Error(`Missing Android build input: ${file}`);
}

const runDir = join(root, ".run");
mkdirSync(runDir, { recursive: true });
const work = mkdtempSync(join(realpathSync(runDir), "android-build-"));
try {
  const assets = join(work, "assets");
  const generated = join(work, "generated");
  const classes = join(work, "classes");
  const dex = join(work, "dex");
  const resources = join(work, "res.zip");
  const base = join(work, "unsigned.apk");
  const aligned = join(work, "aligned.apk");
  const signed = join(work, "signed.apk");
  for (const dir of [assets, generated, classes, dex]) mkdirSync(dir);

  // Only the public renderer is packaged. Provider credentials stay on the server.
  copyFileSync(join(root, "dist", "index.html"), join(assets, "index.html"));
  cpSync(join(root, "dist", "assets"), join(assets, "assets"), { recursive: true });
  const aapt = join(tools, "aapt2" + exe);
  run(aapt, ["compile", "--dir", join(android, "res"), "-o", resources]);
  run(aapt, ["link", "-I", platform, "--manifest", manifest, "--java", generated, "-o", base, resources]);

  const sources = [join(android, "src"), generated].flatMap(dir =>
    readdirSync(dir, { recursive: true }).filter(f => f.endsWith(".java")).map(f => join(dir, f)));
  run(jdk("javac"), [...jdkFlags, "-proc:none", "-encoding", "UTF-8", "-source", "8", "-target", "8",
    "-bootclasspath", [platform, join(tools, "core-lambda-stubs.jar")].join(delimiter), "-d", classes, ...sources]);
  const bytecode = readdirSync(classes, { recursive: true }).filter(f => f.endsWith(".class"));
  run(jdk("java"), [...jvm, "-cp", join(tools, "lib", "d8.jar"), "com.android.tools.r8.D8",
    "--release", "--min-api", minApi, "--lib", platform, "--output", dex, ...bytecode.map(f => join(classes, f))]);
  // AAPT2 on Windows can store nested asset names with backslashes. Android's
  // AssetManager requires ZIP paths with forward slashes, which jar preserves.
  run(jdk("jar"), [...jdkFlags, "--update", "--file", base, "--no-manifest",
    "-C", dex, "classes.dex", "-C", work, "assets"]);
  const zipalign = join(tools, "zipalign" + exe);
  run(zipalign, ["-f", "4", base, aligned]);

  const signer = [...jvm, "-jar", join(tools, "lib", "apksigner.jar")];
  const signing = env.HETAI_KEYSTORE
    ? ["--ks-key-alias", env.HETAI_KEY_ALIAS, "--ks-pass", "env:HETAI_STORE_PASSWORD",
       "--key-pass", env.HETAI_KEY_PASSWORD ? "env:HETAI_KEY_PASSWORD" : "env:HETAI_STORE_PASSWORD"]
    : ["--ks-key-alias", "androiddebugkey", "--ks-pass", "pass:android", "--key-pass", "pass:android"];
  run(jdk("java"), [...signer, "sign", "--ks", keystore, ...signing,
    "--v4-signing-enabled", "false", "--out", signed, aligned]);
  run(zipalign, ["-c", "4", signed]);
  run(jdk("java"), [...signer, "verify", "--verbose", signed]);
  const entries = new Set(run(jdk("jar"), [...jdkFlags, "--list", "--file", signed], true).split(/\r?\n/));
  for (const file of readdirSync(assets, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const name = "assets/" + relative(assets, join(file.parentPath, file.name)).replaceAll("\\", "/");
    if (!entries.has(name)) throw new Error(`Missing or incorrectly named APK asset: ${name}`);
  }
  mkdirSync(dirname(output), { recursive: true });
  renameSync(signed, output);
  console.log(`Built ${output} (${env.HETAI_KEYSTORE ? "custom signing key" : "local debug key for sideloading"})`);
} finally {
  if (dirname(realpathSync(work)) === realpathSync(runDir)) {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}
