// questions.mjs : which session asked you what, and whether you have answered. Zero model tokens.
//
// Two things this is for:
//   1. A check in must never ask you something you have already answered in the app. The digest
//      used to keep a session's question for as long as no newer report replaced it.
//   2. Your reply by message to a question that a session asked should go into that session, which
//      has the right folder and the whole context, and not start a new one.
//
// So this file reads a session's own record and says who spoke last, and it keeps one small file per
// question that was sent to your phone: state\questions\Q<n>.json, with the session that asked it.
// It only reads session files. It never writes to one and never opens the app.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(ROOT, "state");
export const QUESTIONS = path.join(STATE, "questions");
export const DIGEST_SESSIONS = path.join(STATE, "digest-sessions.json");
export const PROJECTS = path.join(os.homedir(), ".claude", "projects");
/** A question stays answerable by message for this long. */
export const QUESTION_TTL_MS = 48 * 3600 * 1000;
/** Questions one message may carry. */
export const MAX_QUESTIONS = 5;

const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };

export function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((x) => x && x.type === "text").map((x) => x.text || "").join(" ");
}

// Rows the app or a script wrote into the session, which are not the person answering.
const AUTOMATIC = /^\s*<(scheduled-task|task-notification|local-command|command-name|command-message|system-reminder|side-sessions-event|ci-monitor-event)\b/;

/** True when this row is something the person typed or sent into the session. */
export function isPersonMessage(r, text) {
  if (r.type !== "user" || !r.message || r.isMeta || r.isCompactSummary || r.isSidechain) return false;
  const c = r.message.content;
  if (Array.isArray(c) && c.some((x) => x && x.type === "tool_result")) return false;
  if (!String(text).trim()) return false;
  if (r.turnOrigin) return r.turnOrigin === "human";
  return !AUTOMATIC.test(text);
}

/**
 * Reads one session file from start to end.
 * recap and ask are the session's closing summary and question, and they are emptied the moment the
 * person writes into the session after them: an answered question is not a question any more.
 * replied is true when the person's message is the newest thing in the session, so the session is
 * (or was) acting on it and its last report is out of date.
 */
export function scan(file) {
  const s = { first: "", firstTs: 0, model: "", cwd: "", lastText: "", lastTextTs: 0, recap: "", ask: "", askTs: 0, personTs: 0, personText: "", replied: false };
  let spoke = false;
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); } catch { return s; }
  for (const line of raw.split("\n")) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch { continue; }
    const ts = r.timestamp ? Date.parse(r.timestamp) : 0;
    if (r.cwd && !s.cwd) s.cwd = r.cwd;
    if (ts && !s.firstTs) s.firstTs = ts;
    if (r.type === "user" && r.message) {
      const text = textOf(r.message.content);
      if (!s.first) s.first = text;
      if (spoke && isPersonMessage(r, text)) { s.personTs = ts; s.personText = text; s.recap = ""; s.ask = ""; s.askTs = 0; }
    }
    if (r.type === "assistant" && r.message) {
      s.model = r.message.model || s.model;
      for (const part of r.message.content || []) {
        if (part.type === "text" && part.text && part.text.trim()) { s.lastText = part.text; s.lastTextTs = ts; spoke = true; }
        if (part.type === "tool_use" && /wrap_up$/.test(part.name || "")) { s.recap = part.input?.recap || ""; s.ask = part.input?.ask || ""; s.askTs = ts; spoke = true; }
      }
    }
  }
  s.replied = s.personTs > 0 && s.personTs >= s.lastTextTs && s.personTs >= s.askTs;
  return s;
}

/** When the session last said something to the person: its closing question, or its last words. */
export function spokeAt(s) { return Math.max(s.askTs || 0, s.lastTextTs || 0); }

/**
 * The desktop app's own record for a session, found by the id its session file is named with.
 * Read only. A reply by message is put into the session this names.
 */
export function recordFor(cliSessionId) {
  if (!/^[0-9a-f-]{36}$/.test(String(cliSessionId))) return null;
  const base = path.join(process.env.LOCALAPPDATA || "", "Claude-Data");
  const found = [];
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 4) walk(full, depth + 1); continue; }
      if (!/^local_[0-9a-f-]{36}\.json$/.test(e.name)) continue;
      try { found.push({ full, mtime: fs.statSync(full).mtimeMs }); } catch {}
    }
  };
  try { for (const profile of fs.readdirSync(base)) walk(path.join(base, profile, "claude-code-sessions"), 0); } catch {}
  // A session that just asked something was written to lately, so its record is among the newest.
  found.sort((a, b) => b.mtime - a.mtime);
  for (const f of found.slice(0, 600)) {
    let raw; try { raw = fs.readFileSync(f.full, "utf8"); } catch { continue; }
    if (!raw.includes(cliSessionId)) continue;
    let rec; try { rec = JSON.parse(raw); } catch { continue; }
    if (rec.cliSessionId !== cliSessionId && rec.lastAssistantCliSessionId !== cliSessionId) continue;
    if (!/^local_[0-9a-f-]{36}$/.test(String(rec.sessionId))) continue;
    return { sessionId: rec.sessionId, recordFile: f.full, title: typeof rec.title === "string" ? rec.title : "" };
  }
  return null;
}

/* ------------------------------------------------------------------ the question files */

export function listQuestions() {
  let names = []; try { names = fs.readdirSync(QUESTIONS).filter((n) => /^Q\d+\.json$/.test(n)); } catch {}
  const out = [];
  for (const n of names) { const q = readJson(path.join(QUESTIONS, n)); if (q && q.code) out.push(q); }
  return out.sort((a, b) => Number(a.code.slice(1)) - Number(b.code.slice(1)));
}

export function saveQuestion(q) {
  fs.mkdirSync(QUESTIONS, { recursive: true });
  fs.writeFileSync(path.join(QUESTIONS, `${q.code}.json`), JSON.stringify(q, null, 2));
}

export function readQuestion(code) {
  if (!/^Q\d{1,6}$/.test(String(code))) return null;
  return readJson(path.join(QUESTIONS, `${code}.json`));
}

export function nextQuestionCode() {
  let n = 0;
  try { for (const f of fs.readdirSync(QUESTIONS)) { const m = f.match(/^Q(\d+)\.json$/); if (m) n = Math.max(n, Number(m[1])); } } catch {}
  return `Q${n + 1}`;
}

/**
 * Looks again at every question that is still open and settles the ones that are over:
 *   answered  you wrote into that session after the question was asked (in the app or by message)
 *   expired   it is older than two days
 *   gone      the session's file is no longer there
 * Returns { open, settled }: settled holds only the ones that changed in this call.
 * With save false nothing is written, which is how a dry run looks.
 */
export function refreshQuestions(now = Date.now(), save = true) {
  const open = [], settled = [];
  for (const q of listQuestions()) {
    if (q.status !== "open") continue;
    let next = null;
    if (now - (q.sentMs || 0) > QUESTION_TTL_MS) next = { status: "expired" };
    else if (!q.transcript || !fs.existsSync(q.transcript)) next = { status: "gone" };
    else {
      const s = scan(q.transcript);
      if (s.personTs > (q.askedMs || 0)) next = { status: "answered", answeredMs: s.personTs, answeredHow: q.answeredHow || "in the app" };
    }
    if (!next) { open.push(q); continue; }
    Object.assign(q, next, { told: false });
    if (save) saveQuestion(q);
    settled.push(q);
  }
  return { open, settled };
}
