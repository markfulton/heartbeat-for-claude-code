// beat.mjs : the Heartbeat digest. Zero model tokens. Run at the start of every beat.
//
// Prints one of:
//   SKIP                      nothing ran since the last beat
//   a digest of at most 40 lines: header, PUSH line, next proposal number, one line per changed session
//   ERROR <text>
// It reads only transcript files changed since the last beat, never prints a URL, a code block or
// a credential-shaped string, and saves the new beat time itself.
//
// Answered questions: a session's question is dropped the moment you write into that
// session after it, and such a line reads REPLIED. Questions already sent to your phone are listed as
// STILL OPEN or ANSWERED, from the files in state\questions. questions.mjs holds how that is worked out.
// Flags: --since-minutes N (ignore saved state, look back N minutes), --dry (do not save the beat time)
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { scan, spokeAt, refreshQuestions, DIGEST_SESSIONS } from "./questions.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(ROOT, "state");
const LAST = path.join(STATE, "last-beat.json");
const PROJECTS = path.join(os.homedir(), ".claude", "projects");
const args = process.argv.slice(2);
const dry = args.includes("--dry");
const sinceArg = args.indexOf("--since-minutes");

try {
  fs.mkdirSync(path.join(STATE, "proposals"), { recursive: true });
  const now = Date.now();
  let since = now - 30 * 60 * 1000, beat = 1;
  if (fs.existsSync(LAST)) { const s = JSON.parse(fs.readFileSync(LAST, "utf8")); since = Date.parse(s.at); beat = (s.beat || 0) + 1; }
  if (sinceArg !== -1) since = now - Number(args[sinceArg + 1]) * 60 * 1000;
  // A gap longer than 12 hours (overnight) is capped so the first morning beat stays small.
  if (now - since > 12 * 3600 * 1000) since = now - 12 * 3600 * 1000;

  const changed = [];
  for (const dir of fs.readdirSync(PROJECTS)) {
    const full = path.join(PROJECTS, dir);
    let names; try { names = fs.readdirSync(full); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(full, name);
      const st = fs.statSync(file);
      if (st.mtimeMs > since) changed.push({ file, mtime: st.mtimeMs });
    }
  }

  const clean = (t) => String(t)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+|www\.\S+|claude:\/\/\S+/gi, "[link]")
    .replace(/\b(sk_|whsec_|ghp_|AIza|eyJ)[A-Za-z0-9_\-.]{8,}/g, "[redacted]")
    .replace(/[*_#`>|]/g, "").replace(/\s+/g, " ").trim();
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const NEEDS = /\b(fail(ed|ure)?|error|blocked|denied|refused|could not|couldn't|cannot|needs you|waiting on you|your (call|decision|click|approval)|not (published|pushed|sent)|402|expired)\b/i;

  const rows = [];
  for (const { file, mtime } of changed) {
    const s = scan(file);
    const { first, firstTs, model, cwd, lastText, recap, ask } = s;
    const sched = (first.match(/<scheduled-task name="([^"]+)"/) || [])[1] || null;
    if (sched === "heartbeat-check-in") continue;       // never report on itself
    if (path.basename(cwd || "") === path.basename(ROOT)) continue;      // sessions run in the Heartbeat folder itself
    // The owner's own message is the newest thing in the session: they have answered, and the session's last
    // report is from before that answer. For 20 minutes after it the session counts as working on it.
    const replied = s.replied;
    const running = now - mtime < 90 * 1000 || (replied && now - s.personTs < 20 * 60 * 1000);
    const report = replied
      ? `The owner replied in this session at ${hhmm(s.personTs)}: "${clean(s.personText).slice(0, 90)}". The session is acting on that. Whatever it asked before is answered.`
      : clean(recap || lastText).slice(0, 240);
    rows.push({
      kind: sched ? "routine" : "working", name: sched || "working session", folder: path.basename(cwd || "") || "?",
      model: model.replace("claude-", ""), from: firstTs, to: mtime, running, replied, ask: replied ? "" : clean(ask).slice(0, 120), report,
      needs: !running && !replied && (Boolean(ask) || NEEDS.test(report)),
      ref: path.basename(file, ".jsonl").slice(0, 8), cliSessionId: path.basename(file, ".jsonl"), file, cwd, spokeMs: spokeAt(s),
    });
  }

  if (!dry) fs.writeFileSync(LAST, JSON.stringify({ at: new Date(now).toISOString(), beat }, null, 2));
  // Questions already sent to the phone: which are still open, and which have been answered since.
  const asked = refreshQuestions(now, !dry);
  if (rows.length === 0) { console.log("SKIP"); process.exit(0); }
  // Which session each ref names, so send-brief.mjs can record who asked a question and look once more
  // whether it was answered in the minutes between this digest and the send.
  if (!dry) {
    const map = {};
    for (const r of rows) map[r.ref] = { cliSessionId: r.cliSessionId, file: r.file, name: r.name, kind: r.kind, folder: r.folder, cwd: r.cwd, ask: r.ask, spokeMs: r.spokeMs };
    try { fs.writeFileSync(DIGEST_SESSIONS, JSON.stringify({ at: new Date(now).toISOString(), sessions: map }, null, 2)); } catch {}
  }

  rows.sort((a, b) => a.to - b.to);
  const working = rows.filter((r) => r.kind === "working");
  const finishedWork = working.filter((r) => !r.running);
  const needs = rows.filter((r) => r.needs);
  const reasons = [];
  if (finishedWork.length) reasons.push(`${finishedWork.length} working session(s) finished`);
  if (needs.length) reasons.push(`${needs.length} session(s) may need you`);
  let nextP = 1;
  for (const f of fs.readdirSync(path.join(STATE, "proposals"))) { const m = f.match(/^P(\d+)\.json$/); if (m) nextP = Math.max(nextP, Number(m[1]) + 1); }
  let openToday = 0; const today = new Date(now).toLocaleDateString("sv-SE");
  for (const f of fs.readdirSync(path.join(STATE, "proposals"))) { if (!f.endsWith(".json")) continue; try { const p = JSON.parse(fs.readFileSync(path.join(STATE, "proposals", f), "utf8")); if ((p.made || "").startsWith(today) && p.source !== "ambition" && p.source !== "update") openToday++; } catch {} }

  const out = [];
  out.push(`BEAT ${beat} at ${hhmm(now)} since ${hhmm(since)} | ${rows.length} session(s) changed: ${working.length} working, ${rows.length - working.length} routine`);
  out.push(`PUSH: ${reasons.length ? "yes" : "no"}${reasons.length ? " (" + reasons.join("; ") + ")" : " (routine runs only, nothing flagged)"}`);
  // Proposals from this step that are still waiting for an answer. Ambitious mode shares the same 6 open places.
  let waiting = 0;
  for (const f of fs.readdirSync(path.join(STATE, "proposals"))) { if (!f.endsWith(".json")) continue; try { const p = JSON.parse(fs.readFileSync(path.join(STATE, "proposals", f), "utf8")); if (p.status === "open" && p.source !== "ambition" && new Date(p.expires || 0).getTime() > now) waiting++; } catch {} }
  out.push(`NEXT PROPOSAL: P${nextP} | proposals made today: ${openToday} of 6 | still waiting for an answer: ${waiting}`);
  for (const r of rows.slice(-37)) {
    out.push(`- [${r.kind}] ${r.name} | ${r.folder} | ${r.model} | ${hhmm(r.from)} to ${hhmm(r.to)} | ${r.running ? "RUNNING" : "ended"}${r.replied ? " | REPLIED" : ""}${r.needs ? " | FLAG" : ""} | ref ${r.ref}${r.ask ? ` | asks: ${r.ask}` : ""} | ${r.report || "(no report text)"}`);
  }
  if (asked.open.length) {
    out.push("STILL OPEN (questions already sent to the owner and not answered; a still open line may name only these):");
    for (const q of asked.open.slice(-6)) out.push(`- ${clean(q.title).slice(0, 60)} | asked ${hhmm(q.sentMs)} | ${clean(q.ask).slice(0, 140)}`);
  }
  if (asked.settled.length) {
    out.push("ANSWERED OR OVER SINCE THE LAST BEAT (never ask these again and never list them as open):");
    for (const q of asked.settled.slice(-6)) out.push(`- ${clean(q.title).slice(0, 60)} | ${q.status === "answered" ? `answered ${q.answeredHow || "in the app"} at ${hhmm(q.answeredMs)}` : q.status} | ${clean(q.ask).slice(0, 100)}`);
  }
  console.log(out.join("\n"));
} catch (e) {
  console.log(`ERROR ${e.message}`);
  process.exit(1);
}
