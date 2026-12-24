// send-brief.mjs : sends one check in message to your phone.
//
// Usage: node send-brief.mjs "<message>" [P1 "<title of P1>"] [P2 "<title of P2>"] [--ask <ref> "<question>"] [--ambition]
// Uses whichever connection this computer has (hosted or your own Telegram bot) and never prints a token.
//
// --ask names a question in the message that one session is waiting on: <ref> is the ref the digest
// printed for that session, and "<question>" is the question as the message words it. Up to 5.
// Two things happen with it:
//   - Before anything is sent, that session is read once more. If you have already answered it in the
//     app, nothing is sent and the script says which question to take out. A check in takes a few
//     minutes to write, and an answer given in those minutes used to be asked again.
//   - The question is saved in state\questions with the session that asked it, and its id goes out
//     with the message. Your reply by message is then put into that session, not into a new one.
//
// --ambition adds the Ambitious mode suggestions that `node ambition.mjs commit` prepared in
// state\ambition-send.json. The message may be "" when the suggestions are all there is to say.
// One message carries at most 3 suggestions. If the message is not sent, the suggestions it carried
// are marked unsent, so nothing stays open that you were never shown.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { call } from "./transport.mjs";
import { scan, recordFor, listQuestions, saveQuestion, nextQuestionCode, DIGEST_SESSIONS, MAX_QUESTIONS } from "./questions.mjs";

const STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "state");
const PREPARED = path.join(STATE, "ambition-send.json");
const MAX_ACTIONS = 3;

const all = process.argv.slice(2);
// --ask <ref> "<question>" comes out first, so the rest reads as it always did.
const asks = [];
const argv = [];
for (let i = 0; i < all.length; i++) {
  if (all[i] === "--ask") { asks.push({ ref: String(all[i + 1] ?? "").trim().toLowerCase(), text: String(all[i + 2] ?? "").replace(/\s+/g, " ").trim() }); i += 2; }
  else argv.push(all[i]);
}
const withAmbition = argv.includes("--ambition");
const [first, ...pairs] = argv.filter((a) => a !== "--ambition");
let body = String(first ?? "").trim();

let prepared = null;
if (withAmbition) { try { prepared = JSON.parse(fs.readFileSync(PREPARED, "utf8")); } catch {} }
if (!body && !prepared) { console.log('usage: node send-brief.mjs "<message>" [P1 "<title>"] [--ambition]'); process.exit(2); }

// The questions this message asks, each tied to the session that is waiting on it.
const hhmm = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
let digest = {};
try { digest = JSON.parse(fs.readFileSync(DIGEST_SESSIONS, "utf8")).sessions ?? {}; } catch {}
const questions = [];
const answered = [];
for (const a of asks.slice(0, MAX_QUESTIONS)) {
  const from = digest[a.ref];
  if (!from || !a.text) { console.log(`note: no session for ref "${a.ref}"; that question goes out without one`); continue; }
  const s = scan(from.file);
  if (s.personTs > (from.spokeMs || 0)) { answered.push(`${from.name} in ${from.folder} (answered in the app at ${hhmm(s.personTs)})`); continue; }
  questions.push({ from, text: a.text.slice(0, 240) });
}
if (answered.length) {
  // Nothing is sent and nothing prepared is dropped, so the same command can run again without the question.
  console.log(`NOT SENT. The owner has already answered: ${answered.join("; ")}. Take that question out of the message and run this once more. If the message then asks nothing and carries no suggestion, do not send it.`);
  process.exit(3);
}

// Ambitious mode suggestions go first: they were already written to disk and counted.
const actions = [];
const mine = [];
for (const a of prepared?.actions ?? []) { if (actions.length < MAX_ACTIONS) { actions.push({ code: a.code, title: a.title }); mine.push(a.code); } }
for (let i = 0; i + 1 < pairs.length && actions.length < MAX_ACTIONS; i += 2) actions.push({ code: pairs[i], title: pairs[i + 1] });
if (prepared?.body) body = body ? `${body}\n\n${prepared.body}` : prepared.body;

// A question asked again in a later message keeps its id, so one session never has two open questions.
const stillOpen = listQuestions().filter((q) => q.status === "open");
const outgoing = [];
for (const q of questions) {
  const same = stillOpen.find((o) => o.cliSessionId === q.from.cliSessionId && o.askedMs === (q.from.spokeMs || 0));
  if (same) { outgoing.push({ ...same, ask: q.text, known: true }); continue; }
  const rec = recordFor(q.from.cliSessionId);
  const code = nextQuestionCode();
  const title = String(rec?.title || q.from.name || "A session").replace(/\s+/g, " ").trim().slice(0, 80);
  const row = {
    code, status: "open", title, ask: q.text, kind: q.from.kind, folder: q.from.folder, cwd: q.from.cwd,
    cliSessionId: q.from.cliSessionId, transcript: q.from.file, sessionId: rec?.sessionId ?? null, recordFile: rec?.recordFile ?? null,
    askedMs: q.from.spokeMs || 0,
  };
  // Saved before the send so the next question in this message gets the next id; removed again if nothing went out.
  saveQuestion({ ...row, status: "unsent" });
  outgoing.push(row);
}

let res;
try { res = await call({ op: "send", body, actions, ...(outgoing.length ? { questions: outgoing.map((q) => ({ code: q.code, title: q.title, text: q.ask })) } : {}) }); }
catch (e) { res = { status: 0, json: { sent: false, reason: e.message } }; }

for (const q of outgoing) {
  const { known, ...row } = q;
  if (res.json?.sent === true) saveQuestion({ ...row, status: "open", sentMs: known ? row.sentMs : Date.now(), lastSentMs: Date.now() });
  else if (!known) saveQuestion({ ...row, status: "unsent" });
}

if (prepared) {
  const dropped = (prepared.actions ?? []).map((a) => a.code).filter((code) => res.json?.sent !== true || !mine.includes(code));
  for (const code of dropped) {
    const file = path.join(STATE, "proposals", `${code}.json`);
    try { const p = JSON.parse(fs.readFileSync(file, "utf8")); if (p.status === "open") { p.status = "unsent"; fs.writeFileSync(file, JSON.stringify(p, null, 2)); } } catch {}
  }
  try { fs.unlinkSync(PREPARED); } catch {}
}
console.log(res.status, JSON.stringify(res.json));
