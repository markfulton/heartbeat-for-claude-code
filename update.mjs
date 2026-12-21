// update.mjs : keeps Heartbeat on this computer current.
//
// Usage:
//   node update.mjs            which version is here and which is the newest. Changes nothing.
//   node update.mjs apply      download the newest package, install it and restart the listener
//
// The listener uses the same code. It learns of a newer version (hosted: the club says so in the answer
// to the check it already makes every few seconds; standalone: it reads the public VERSION file of the
// open source repository once a day), sends you ONE message about it, and installs it when you press
// Start under that message, or by itself when state\config.json says "autoUpdate": true.
//
// What an install does, and what it never does:
//   - The package comes from where this computer's Heartbeat came from: the club, with this computer's
//     own device token (hosted), or the public GitHub repository (standalone).
//   - It is unpacked in state\update\staged and checked there first: a newer VERSION, the program files
//     present, every script readable by Node. A package that fails a check is never installed.
//   - The files in this folder are copied to state\update\backup, then the new package's own
//     "install.mjs files" copies the program in. Nothing in state is overwritten: your settings stay.
//   - The new listener is started and has two minutes to report that it runs. If it does not, the backup
//     is put back and the old copy keeps running.
//   - It never changes a scheduled task, a setting or a credential, and it uses none of your Claude plan.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(ROOT, "state");
const WORK = path.join(STATE, "update");
const STAGED = path.join(WORK, "staged");
const BACKUP = path.join(WORK, "backup");
const FILE = path.join(STATE, "update.json");
const LOCK = path.join(STATE, "listener.lock");
const ALIVE = path.join(STATE, "listener.alive");

const REPO = "markfulton/heartbeat-for-claude-code";
// Where the open source version looks. The override is for the package's own tests and is honoured only
// for this computer itself.
const SOURCE_OVERRIDE = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.HEARTBEAT_UPDATE_SOURCE || "") ? process.env.HEARTBEAT_UPDATE_SOURCE : null;
const GITHUB = SOURCE_OVERRIDE
  ? { version: `${SOURCE_OVERRIDE}/VERSION`, changelog: `${SOURCE_OVERRIDE}/CHANGELOG.md`, zip: `${SOURCE_OVERRIDE}/package.zip` }
  : {
      version: `https://raw.githubusercontent.com/${REPO}/main/VERSION`,
      changelog: `https://raw.githubusercontent.com/${REPO}/main/CHANGELOG.md`,
      zip: `https://codeload.github.com/${REPO}/zip/refs/heads/main`,
    };
const MAX_PACKAGE = 20 * 1024 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
// How long a new copy has to say it runs before the old one is put back. Tests shorten it.
const CONFIRM_MS = Number(process.env.HEARTBEAT_UPDATE_CONFIRM_MS) > 0 ? Number(process.env.HEARTBEAT_UPDATE_CONFIRM_MS) : 120000;
const REQUIRED = ["VERSION", "listener.mjs", "transport.mjs", "install.mjs", "update.mjs"];

const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const stamp = () => new Date().toLocaleString("sv-SE").replace(" ", "T");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export const VERSION = (() => { try { return fs.readFileSync(path.join(ROOT, "VERSION"), "utf8").trim(); } catch { return "0.0.0"; } })();
const isVersion = (v) => /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(String(v ?? ""));
/** True when version a is newer than version b. Anything that is not three numbers is never newer. */
export function newer(a, b) {
  if (!isVersion(a) || !isVersion(b)) return false;
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** What this computer knows about updates: state\update.json. Never holds a token. */
export function readState() { return readJson(FILE, {}) ?? {}; }
export function saveState(change) {
  const next = { ...readState(), ...change };
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}

/** The first line under a version's heading in CHANGELOG.md: what that version fixes, in one sentence. */
export function summaryOf(changelog, version) {
  const lines = String(changelog ?? "").replace(/\r\n?/g, "\n").split("\n");
  const at = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (at === -1) return "";
  for (const line of lines.slice(at + 1)) {
    if (/^##\s/.test(line)) break;
    const text = line.replace(/^[-*]\s+/, "").trim();
    if (text) return oneLine(text, 240);
  }
  return "";
}
/** Plain words only: a message to a phone carries no link, no long dash and no markup. */
function oneLine(text, max) {
  return String(text).replace(/https?:\/\/\S+|www\.\S+/gi, "").replace(/[\u2013\u2014]/g, ",").replace(/[`*_]/g, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

async function getText(url, max = 400000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "heartbeat-update-check" } });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return (await res.text()).slice(0, max);
}

/**
 * The newest open source version, read from the public repository: { version, summary }, or null when
 * it could not be read. Used by standalone installs only; a hosted install is told by the club.
 */
export async function latestFromGithub() {
  try {
    const version = (await getText(GITHUB.version, 40)).trim();
    if (!isVersion(version)) return null;
    let summary = "";
    if (newer(version, VERSION)) { try { summary = summaryOf(await getText(GITHUB.changelog), version); } catch {} }
    return { version, summary };
  } catch { return null; }
}

function connection() {
  const device = readJson(path.join(STATE, "device.json"));
  if (!device) return null;
  return device.mode === "standalone" ? { mode: "standalone" } : { mode: "hosted", base: device.base, token: device.token };
}

/** The newest package as bytes, from wherever this computer's Heartbeat is connected to. */
async function download() {
  const c = connection();
  let res;
  if (c?.mode === "hosted") {
    if (!c.token || !c.base) throw new Error("this computer is not connected");
    res = await fetch(`${c.base}/api/text/device`, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ op: "package" }),
      signal: AbortSignal.timeout(60000),
    });
    if (res.status === 402) throw new Error("Heartbeat is not active on this club account");
    if (!res.ok || !String(res.headers.get("content-type") ?? "").includes("zip")) throw new Error(`the club answered ${res.status}`);
  } else {
    res = await fetch(GITHUB.zip, { signal: AbortSignal.timeout(60000), headers: { "User-Agent": "heartbeat-update-check" } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_PACKAGE) throw new Error("the package is larger than 20 MB");
  return bytes;
}

/**
 * The files in a zip, by name. Reads the plain zip that the club and GitHub both produce (stored or
 * deflated entries, no encryption). Only top level program files are kept: a name with a folder in it,
 * or anything that is not letters, digits, dot, dash or underscore, is left out, so nothing can be
 * written outside the staging folder.
 */
export function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("the download is not a zip file");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Error("the zip file is damaged");
    const flags = buf.readUInt16LE(at + 8), method = buf.readUInt16LE(at + 10);
    const packed = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), noteLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + noteLen;
    if (name.endsWith("/")) continue;
    entries.push({ name, flags, method, packed, size, local });
  }
  // GitHub wraps the repository in one folder. When every entry shares it, it is taken off.
  const tops = new Set(entries.map((e) => (e.name.includes("/") ? e.name.slice(0, e.name.indexOf("/") + 1) : "")));
  const wrap = tops.size === 1 && !tops.has("") ? [...tops][0] : "";
  const files = new Map();
  for (const e of entries) {
    const name = e.name.slice(wrap.length);
    if (!/^[\w][\w.-]{0,80}$/.test(name) || name.includes("..")) continue;
    if (e.flags & 1) throw new Error("the zip file is encrypted");
    if (e.size > MAX_FILE) throw new Error(`${name} is larger than 5 MB`);
    if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) throw new Error("the zip file is damaged");
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const data = buf.subarray(start, start + e.packed);
    if (e.method === 0) files.set(name, Buffer.from(data));
    else if (e.method === 8) files.set(name, zlib.inflateRawSync(data, { maxOutputLength: MAX_FILE }));
    else throw new Error(`${name} is packed in a way this reader does not know`);
  }
  return files;
}

/**
 * Runs Node on a script and waits for it without holding this process up: the listener keeps answering
 * and keeps writing state\listener.alive while a package is checked and copied, however slow the computer is.
 */
function runNode(args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    let out = "", done = false;
    const finish = (status) => { if (!done) { done = true; clearTimeout(timer); resolve({ status, out }); } };
    let child;
    try { child = spawn(process.execPath, args, { cwd, env, windowsHide: true }); } catch { return resolve({ status: -1, out: "" }); }
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish(-1); }, timeoutMs);
    child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
    child.on("error", () => finish(-1));
    child.on("close", (code) => finish(code));
  });
}

const topFiles = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); } catch { return []; } };
function emptyDir(dir) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); }
function restoreBackup() { for (const name of topFiles(BACKUP)) fs.copyFileSync(path.join(BACKUP, name), path.join(ROOT, name)); }
const hashOf = (file) => { try { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); } catch { return null; } };

/**
 * Downloads the newest package, checks it and copies it in. Does not restart anything.
 * Returns { ok: true, version, from, routineChanged } or { ok: false, reason }. On any failure the
 * program files in this folder are the ones that were here before.
 */
export async function install({ log = () => {} } = {}) {
  const from = VERSION;
  let version = "";
  try {
    const files = unzip(await download());
    version = String(files.get("VERSION") ?? "").trim();
    if (!isVersion(version)) return { ok: false, reason: "the package has no version" };
    if (!newer(version, from)) return { ok: false, current: true, reason: `this computer already has ${from}, the newest` };
    const missing = REQUIRED.filter((name) => !files.has(name));
    if (missing.length) return { ok: false, reason: `the package is missing ${missing.join(", ")}` };

    emptyDir(STAGED);
    for (const [name, bytes] of files) fs.writeFileSync(path.join(STAGED, name), bytes);
    const scripts = [...files.keys()].filter((n) => n.endsWith(".mjs"));
    const checks = await Promise.all(scripts.map((name) => runNode(["--check", path.join(STAGED, name)], { cwd: STAGED, timeoutMs: 180000 })));
    const bad = scripts.find((_, i) => checks[i].status !== 0);
    if (bad) return { ok: false, reason: `${bad} in the package does not load` };
    log(`update: package ${version} downloaded and checked (${files.size} files)`);
  } catch (e) {
    return { ok: false, reason: oneLine(e?.name === "TimeoutError" ? "the download timed out" : e?.message || "the download failed", 160) };
  }

  const routineBefore = hashOf(path.join(ROOT, "routine.md"));
  try {
    emptyDir(BACKUP);
    for (const name of topFiles(ROOT)) fs.copyFileSync(path.join(ROOT, name), path.join(BACKUP, name));
    // The new package installs itself the way a hand install does, into this folder. Settings in state are kept.
    const ran = await runNode([path.join(STAGED, "install.mjs"), "files"], { cwd: STAGED, env: { ...process.env, HEARTBEAT_HOME: ROOT }, timeoutMs: 180000 });
    const now = (() => { try { return fs.readFileSync(path.join(ROOT, "VERSION"), "utf8").trim(); } catch { return ""; } })();
    if (ran.status !== 0 || now !== version) throw new Error(oneLine(ran.out.split("\n").filter(Boolean).pop() || "the files were not copied", 120));
  } catch (e) {
    try { restoreBackup(); } catch {}
    log(`update: ${version} was not installed (${e.message}); the files of ${from} were put back`);
    return { ok: false, reason: `the files could not be copied (${oneLine(e.message, 120)})` };
  }
  const routineChanged = routineBefore !== null && routineBefore !== hashOf(path.join(ROOT, "routine.md"));
  log(`update: ${version} is installed in place of ${from}`);
  return { ok: true, version, from, routineChanged };
}

/**
 * Starts the listener from the files now in this folder and waits for it to say it runs. The new
 * listener writes that into state\update.json on its first pass. Returns { ok, pid }.
 */
export async function startCopy({ waitForConfirm = true } = {}) {
  let child;
  try {
    const out = fs.openSync(path.join(STATE, "listener-console.log"), "a");
    child = spawn(process.execPath, [path.join(ROOT, "listener.mjs")], { cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: true });
    child.unref();
    fs.closeSync(out);
  } catch { return { ok: false, pid: 0 }; }
  if (!waitForConfirm) return { ok: true, pid: child.pid };
  let gone = false; child.on("exit", () => { gone = true; });
  const until = Date.now() + CONFIRM_MS;
  while (Date.now() < until) {
    await sleep(500);
    const a = readState().applied;
    if (a?.confirmed === true && a.pid === child.pid) return { ok: true, pid: child.pid };
    if (gone) break;
  }
  if (!gone && alive(child.pid)) { try { process.kill(child.pid); } catch {} }
  return { ok: false, pid: child.pid };
}

/**
 * The whole update, for a caller that is NOT the running listener: install, stop the listener that is
 * running, start the new one, and put the old files back if the new one does not come up.
 * The listener does the same steps itself (it has to give up its own lock first); see listener.mjs.
 */
export async function installAndRestart({ log = console.log } = {}) {
  const done = await install({ log });
  if (!done.ok) return done;
  const pid = (() => { try { return Number(fs.readFileSync(LOCK, "utf8")) || 0; } catch { return 0; } })();
  const wasRunning = pid > 0 && alive(pid);
  saveState({ applied: { version: done.version, from: done.from, at: stamp(), routineChanged: done.routineChanged, confirmed: false, announced: false }, failed: null });
  if (!wasRunning) { log("update: no listener was running, so none was started"); return { ...done, restarted: false }; }
  try { process.kill(pid); } catch {}
  try { fs.unlinkSync(LOCK); } catch {}
  try { fs.unlinkSync(ALIVE); } catch {}
  const up = await startCopy();
  if (up.ok) return { ...done, restarted: true };
  try { restoreBackup(); } catch {}
  try { fs.unlinkSync(LOCK); } catch {}
  saveState({ applied: null, failed: { version: done.version, at: stamp(), reason: "the new copy did not start" } });
  await startCopy({ waitForConfirm: false });
  log(`update: ${done.version} did not start, so ${done.from} was put back and is running again`);
  return { ok: false, reason: `the new copy did not start, so ${done.from} was put back and is running` };
}

/** Puts back the files that were here before the last install. Used by the listener when a new copy does not come up. */
export function putBack() { restoreBackup(); }

/* ---------------------------------------------------------------- command */

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2] || "check";
  if (command === "check") {
    const c = connection();
    const seen = readState().seen;
    let latest = c?.mode === "hosted" ? (seen?.version ? seen : null) : await latestFromGithub();
    console.log(`this computer: ${VERSION}`);
    if (!latest) console.log(c?.mode === "hosted" ? "newest: the club has not named a newer version" : "newest: could not be read right now");
    else if (newer(latest.version, VERSION)) console.log(`newest: ${latest.version}${latest.summary ? `. ${latest.summary}` : ""}\nto install it: node update.mjs apply`);
    else console.log(`newest: ${latest.version}. This computer is current.`);
  } else if (command === "apply") {
    const r = await installAndRestart({ log: (m) => console.log(m) });
    if (r.ok) console.log(`updated ${r.from} to ${r.version}${r.restarted ? "; the listener is running the new version" : ""}${r.routineChanged ? "\nroutine.md changed: replace the text of the heartbeat-check-in scheduled task with it (CLAUDE.md, Updating)" : ""}`);
    else { console.log(r.current ? r.reason : `not updated: ${r.reason}`); process.exit(r.current ? 0 : 1); }
  } else { console.log("usage: node update.mjs [check | apply]"); process.exit(2); }
}
