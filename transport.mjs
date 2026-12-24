// transport.mjs : how this computer talks to your phone.
//
// Heartbeat has two ways to reach you, and state/device.json says which one this computer uses:
//
//   hosted      (the default) the Agent Ops Club service carries the messages. You link the computer
//               and Telegram from your account in two clicks. node connect.mjs <CODE> sets this up.
//   standalone  this computer talks to a Telegram bot YOU created, directly, with no service in
//               between. node telegram-setup.mjs sets this up.
//
// Both answer the same three calls, so the listener and send-brief.mjs do not care which is in use:
//
//   { op: "send", body, kind?, ref?, actions? }   one message to your phone, with a Start and a Skip
//                                                 button under each proposal it names
//   { op: "poll" }                                what you approved or asked for since the last poll
//   { op: "result", code, state, result? }        what happened to a piece of work
//   { op: "photo", ref, image, mime, caption? }   one picture (base64, PNG or JPEG, under 3 MB) sent
//                                                 after the message it belongs to. Telegram only.
//
// A request in a poll answer may carry image: true, which means you sent a picture with it.
// fetchImage(request) brings that picture to this computer, whichever way it is connected.
//
// Standalone mode keeps everything on this computer: the bot token and your chat id live in
// state/telegram.json, which is never printed. It handles button taps and plain requests. It does
// not read a sentence to work out whether it is a follow up to running work: every plain message
// starts a new session. That, text message and the two click setup are the hosted service.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(ROOT, "state");
const DEVICE = path.join(STATE, "device.json");
const TELEGRAM = path.join(STATE, "telegram.json");
const PROPOSALS = path.join(STATE, "proposals");
const REQUESTS = path.join(STATE, "requests");
const CALL_HARD_MS = 30000;
// A picture is a few megabytes going up, so that one call is given longer.
const PHOTO_HARD_MS = 90000;
// Where Telegram is. The override is for the package's own tests and is honoured only for this computer itself.
const TELEGRAM_API = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.HEARTBEAT_TELEGRAM_API || "") ? process.env.HEARTBEAT_TELEGRAM_API : "https://api.telegram.org";
// What a picture sent with no caption is filed as. The listener tells the session what to do with it.
const IMAGE_ONLY = "I sent an image with no words.";
const ONE_PER_MESSAGE = "I read one image per message for now. Send each image on its own, with your words as its caption.";
// Telegram hands a bot files up to 20 MB.
const INBOUND_MAX = 20 * 1024 * 1024;
const DEFAULT_REQUESTS_PER_DAY = 20;

const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };

export function mode() {
  const device = readJson(DEVICE);
  if (!device) return null;
  return device.mode === "standalone" ? "standalone" : "hosted";
}

/** One call to your phone's side, whichever way this computer is connected. Returns { status, json }. */
export function call(payload) {
  let timer;
  const limit = payload?.op === "photo" ? PHOTO_HARD_MS : CALL_HARD_MS;
  const hard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer after ${limit / 1000}s`)), limit); });
  const run = mode() === "standalone" ? standalone(payload) : hosted(payload);
  return Promise.race([run, hard]).finally(() => clearTimeout(timer));
}

/**
 * The picture you sent with a request. Returns { ok: true, bytes } or { ok: false, reason }.
 * Hosted: the club service fetches it from Telegram and passes it through, by the request's code.
 * Standalone: this computer asks your own bot for it.
 */
export async function fetchImage(q) {
  try {
    if (mode() === "standalone") {
      const t = readJson(TELEGRAM);
      if (!t?.token || !q?.imageFileId) return { ok: false, reason: "no image with that request" };
      const meta = await telegram(t.token, "getFile", { file_id: String(q.imageFileId) });
      const filePath = String(meta.result?.file_path ?? "");
      if (!meta.ok || !/^[\w./-]{1,200}$/.test(filePath) || filePath.includes("..")) return { ok: false, reason: meta.description || "Telegram gave no file" };
      const res = await fetch(`${TELEGRAM_API}/file/bot${t.token}/${filePath}`, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) return { ok: false, reason: `Telegram answered ${res.status}` };
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > INBOUND_MAX) return { ok: false, reason: "image larger than 20 MB" };
      return { ok: true, bytes };
    }
    const device = readJson(DEVICE);
    if (!device?.token || !device?.base) return { ok: false, reason: "this computer is not connected" };
    const res = await fetch(`${device.base}/api/text/device`, {
      method: "POST",
      headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ op: "file", code: String(q?.code ?? "") }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok || !String(res.headers.get("content-type") ?? "").startsWith("image/")) {
      let json = null; try { json = await res.json(); } catch {}
      return { ok: false, reason: json?.error || `answered ${res.status}` };
    }
    return { ok: true, bytes: Buffer.from(await res.arrayBuffer()) };
  } catch (e) {
    // Never echo the address: in standalone mode it holds the bot token.
    return { ok: false, reason: e?.name === "TimeoutError" ? "timed out" : "network error" };
  }
}

/** The picture in a Telegram message, if it has one: a photo (the largest size) or an image sent as a file. */
function pictureOf(message) {
  if (Array.isArray(message?.photo) && message.photo.length) {
    const largest = message.photo[message.photo.length - 1];
    return largest?.file_id ? { fileId: String(largest.file_id), size: Number(largest.file_size ?? 0) } : null;
  }
  const file = message?.document;
  if (file?.file_id && String(file.mime_type ?? "").startsWith("image/")) return { fileId: String(file.file_id), size: Number(file.file_size ?? 0) };
  return null;
}

/* ------------------------------------------------------------------ hosted */

async function hosted(payload) {
  const device = readJson(DEVICE);
  if (!device?.token || !device?.base) return { status: 401, json: { error: "this computer is not connected" } };
  const res = await fetch(`${device.base}/api/text/device`, {
    method: "POST",
    headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(payload?.op === "photo" ? 75000 : 20000),
  });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

/* -------------------------------------------------------------- standalone */

export async function telegram(token, method, params = {}) {
  const res = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(20000),
  });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, ok: Boolean(json?.ok), result: json?.result ?? null, description: json?.description ?? null };
}

/** One picture to a chat, as a file upload. Telegram shows the caption under it. */
export async function telegramPhoto(token, chatId, bytes, mime, name, caption = "") {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  if (caption) form.set("caption", String(caption).slice(0, 1024));
  form.set("photo", new Blob([bytes], { type: mime }), name || (mime === "image/png" ? "image.png" : "image.jpg"));
  const res = await fetch(`${TELEGRAM_API}/bot${token}/sendPhoto`, { method: "POST", body: form, signal: AbortSignal.timeout(75000) });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, ok: Boolean(json?.ok), result: json?.result ?? null, description: json?.description ?? null };
}

function saveTelegram(t) { fs.writeFileSync(TELEGRAM, JSON.stringify(t, null, 2)); }
function config() { return readJson(path.join(STATE, "config.json"), {}) ?? {}; }
const today = () => new Date().toLocaleDateString("sv-SE");

function nextRequestCode(t) {
  let n = Number(t.requestCounter || 0);
  try { for (const f of fs.readdirSync(REQUESTS)) { const m = f.match(/^R(\d+)\.json$/); if (m) n = Math.max(n, Number(m[1])); } } catch {}
  n += 1; t.requestCounter = n;
  return `R${n}`;
}

async function standalone(payload) {
  const t = readJson(TELEGRAM);
  if (!t?.token || !t?.chatId) return { status: 401, json: { error: "no Telegram bot is set up; run node telegram-setup.mjs" } };
  const say = (text, extra = {}) => telegram(t.token, "sendMessage", { chat_id: t.chatId, text, link_preview_options: { is_disabled: true }, ...extra });

  if (payload.op === "result") return { status: 200, json: { ok: true } };

  if (payload.op === "send") {
    const body = String(payload.body ?? "").trim().slice(0, 3900);
    if (!body) return { status: 400, json: { sent: false, reason: "empty message" } };
    const first = await say(body);
    if (!first.ok) return { status: 200, json: { sent: false, reason: first.description || `telegram answered ${first.status}` } };
    for (const a of Array.isArray(payload.actions) ? payload.actions.slice(0, 4) : []) {
      const code = String(a?.code ?? "").toUpperCase();
      if (!/^P\d{1,4}$/.test(code)) continue;
      await say(`Suggested next step: ${String(a.title ?? "").slice(0, 120)}`, {
        reply_markup: { inline_keyboard: [[{ text: "Start", callback_data: `a:${code}` }, { text: "Skip", callback_data: `d:${code}` }]] },
      });
    }
    // Which questions this message asked, by its Telegram message id. A reply to the message itself
    // (swipe it, or press and hold and choose Reply) is then known to answer that question. With your
    // own bot there is no service that reads the reply, so the swipe is how Heartbeat knows.
    const asked = (Array.isArray(payload.questions) ? payload.questions : []).map((q) => String(q?.code ?? "").toUpperCase()).filter((c) => /^Q\d{1,6}$/.test(c)).slice(0, 5);
    const sentId = first.result?.message_id;
    if (asked.length && sentId) {
      const kept = Object.entries(t.asked ?? {}).slice(-29);
      t.asked = Object.fromEntries([...kept, [String(sentId), asked]]);
      saveTelegram(t);
    }
    return { status: 200, json: { sent: true, channel: "telegram" } };
  }

  if (payload.op === "photo") {
    const mime = payload.mime === "image/png" ? "image/png" : "image/jpeg";
    let bytes = null; try { bytes = Buffer.from(String(payload.image ?? ""), "base64"); } catch {}
    if (!bytes?.length) return { status: 400, json: { sent: false, reason: "empty image" } };
    const sent = await telegramPhoto(t.token, t.chatId, bytes, mime, String(payload.name ?? "").replace(/[^\w.-]/g, "_").slice(0, 80), String(payload.caption ?? "").trim());
    if (!sent.ok) return { status: 200, json: { sent: false, reason: sent.description || `telegram answered ${sent.status}` } };
    return { status: 200, json: { sent: true, channel: "telegram" } };
  }

  if (payload.op === "poll") {
    const got = await telegram(t.token, "getUpdates", { offset: t.offset || 0, timeout: 0, allowed_updates: ["message", "callback_query"] });
    if (got.status === 401 || got.status === 404) return { status: 401, json: { error: "Telegram refused the bot token" } };
    if (!got.ok) return { status: got.status || 502, json: { error: got.description || "telegram poll failed" } };
    const approvals = [], requests = [];
    const cfg = config();
    const cap = Number(cfg.requestsPerDay) > 0 ? Number(cfg.requestsPerDay) : DEFAULT_REQUESTS_PER_DAY;
    if (t.requestDay !== today()) { t.requestDay = today(); t.requestsToday = 0; }
    for (const u of got.result ?? []) {
      t.offset = Math.max(t.offset || 0, Number(u.update_id) + 1);
      const tap = u.callback_query;
      const chat = String(tap?.message?.chat?.id ?? u.message?.chat?.id ?? "");
      // A bot is public. Only the chat that set this computer up is ever obeyed.
      if (chat !== String(t.chatId)) {
        if (tap) await telegram(t.token, "answerCallbackQuery", { callback_query_id: tap.id });
        else if (chat) await telegram(t.token, "sendMessage", { chat_id: chat, text: "This is a private Heartbeat bot." });
        continue;
      }
      if (tap) {
        const m = String(tap.data ?? "").match(/^([ad]):(P\d{1,4})$/);
        if (!m) { await telegram(t.token, "answerCallbackQuery", { callback_query_id: tap.id }); continue; }
        const file = path.join(PROPOSALS, `${m[2]}.json`);
        const p = readJson(file);
        if (!p || p.status !== "open") { await telegram(t.token, "answerCallbackQuery", { callback_query_id: tap.id, text: "That one is no longer open." }); continue; }
        if (m[1] === "a") { approvals.push({ code: m[2], note: null }); await telegram(t.token, "answerCallbackQuery", { callback_query_id: tap.id, text: "Starting it on your computer." }); }
        else { p.status = "declined"; fs.writeFileSync(file, JSON.stringify(p, null, 2)); await telegram(t.token, "answerCallbackQuery", { callback_query_id: tap.id, text: "Skipped." }); }
        continue;
      }
      const text = String(u.message?.text ?? "").trim();
      // A picture: its caption is your words. One picture per message; an album is several messages
      // and only one carries the caption, so that one is taken and you are told once about the rest.
      const picture = !text ? pictureOf(u.message) : null;
      if (picture) {
        const words = String(u.message.caption ?? "").trim();
        const album = u.message.media_group_id ? String(u.message.media_group_id) : null;
        if (album && !words) { if (t.lastAlbum !== album) { t.lastAlbum = album; await say(ONE_PER_MESSAGE); } continue; }
        if (cfg.workByMessage !== true) { await say("Starting work by message is off on this computer. Set \"workByMessage\": true in the Heartbeat state\\config.json to turn it on."); continue; }
        if (cfg.readImages === false) { await say("Reading images is off on this computer. Send it to me in words, or set \"readImages\": true in the Heartbeat state\\config.json."); continue; }
        if (picture.size > INBOUND_MAX) { await say("That image is too large to bring in. Send it as a photo, not as a file, and it will fit."); continue; }
        if ((t.requestsToday || 0) >= cap) { await say(`That is ${cap} requests today, which is the limit set on this computer. It resets at midnight.`); continue; }
        t.requestsToday = (t.requestsToday || 0) + 1;
        requests.push({ code: nextRequestCode(t), text: words || IMAGE_ONLY, title: words ? null : "Image from my phone", followOf: null, image: true, imageFileId: picture.fileId });
        await say("On it. Starting that on your computer.");
        continue;
      }
      if (!text || text.startsWith("/")) continue;
      if (cfg.workByMessage !== true) { await say("Starting work by message is off on this computer. Set \"workByMessage\": true in the Heartbeat state\\config.json to turn it on."); continue; }
      if ((t.requestsToday || 0) >= cap) { await say(`That is ${cap} requests today, which is the limit set on this computer. It resets at midnight.`); continue; }
      t.requestsToday = (t.requestsToday || 0) + 1;
      // A reply to a message that asked exactly one question answers that question. The listener puts
      // it into the session that asked, when that question is still open.
      const about = t.asked?.[String(u.message?.reply_to_message?.message_id ?? "")];
      const followOf = Array.isArray(about) && about.length === 1 ? about[0] : null;
      requests.push({ code: nextRequestCode(t), text, title: null, followOf });
      await say(followOf ? "On it. Passing that to your computer." : "On it. Starting that on your computer.");
    }
    // Saved before the work starts, so a restart never replays a message.
    saveTelegram(t);
    return { status: 200, json: { approvals, requests } };
  }

  return { status: 400, json: { error: "unknown op" } };
}
