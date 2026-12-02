// telegram-setup.mjs : connects this computer to a Telegram bot you created. Standalone mode.
//
// Usage: node telegram-setup.mjs
//
// Before you run it:
//   1. In Telegram, open @BotFather, send /newbot and follow the two questions. BotFather gives you a token.
//   2. Save that token, alone, in a text file named telegram-token.txt inside the Heartbeat state folder.
//      Do not paste the token into a chat with an AI agent. Save the file yourself.
//   3. In Telegram, open your new bot and press Start.
//
// This script reads the token from that file, checks it with Telegram, waits up to two minutes for
// your Start message, and saves the token and your chat id in state/telegram.json. Then it deletes
// telegram-token.txt. It never prints the token. From then on only your chat is obeyed.
//
// The hosted version needs none of this: https://club.reinventing.ai/heartbeat
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { telegram } from "./transport.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(ROOT, "state");
const TOKEN_FILE = path.join(STATE, "telegram-token.txt");
const TELEGRAM = path.join(STATE, "telegram.json");
const DEVICE = path.join(STATE, "device.json");
fs.mkdirSync(STATE, { recursive: true });

if (!fs.existsSync(TOKEN_FILE)) {
  console.log(`No token file yet. Save the token BotFather gave you, alone, in:\n  ${TOKEN_FILE}\nThen run this again.`);
  process.exit(2);
}
const token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
if (!/^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(token)) { console.log("That file does not hold a Telegram bot token. It looks like 123456789:AA... with nothing else in the file."); process.exit(2); }

const me = await telegram(token, "getMe");
if (!me.ok) { console.log(`Telegram did not accept the token (${me.description || me.status}). Copy it again from BotFather.`); process.exit(1); }
console.log(`Bot found: @${me.result.username}. Open it in Telegram and press Start (or send it any message). Waiting up to two minutes.`);

// A bot with a webhook cannot be polled. This bot is yours and new, so clearing it is safe.
await telegram(token, "deleteWebhook", { drop_pending_updates: false });

let chatId = null, offset = 0;
const until = Date.now() + 120000;
while (!chatId && Date.now() < until) {
  const got = await telegram(token, "getUpdates", { offset, timeout: 10, allowed_updates: ["message"] });
  for (const u of got.result ?? []) {
    offset = Number(u.update_id) + 1;
    if (u.message?.chat?.type === "private") { chatId = String(u.message.chat.id); break; }
  }
}
if (!chatId) { console.log("No message arrived. Open the bot in Telegram, press Start, and run this again."); process.exit(1); }

fs.writeFileSync(TELEGRAM, JSON.stringify({ token, chatId, bot: me.result.username, offset, created: new Date().toISOString() }, null, 2));
if (fs.existsSync(DEVICE)) fs.copyFileSync(DEVICE, path.join(STATE, "device.previous.json"));
fs.writeFileSync(DEVICE, JSON.stringify({ mode: "standalone", created: new Date().toISOString() }, null, 2));
fs.unlinkSync(TOKEN_FILE);
await telegram(token, "sendMessage", { chat_id: chatId, text: "Heartbeat is connected to this chat. Briefs from your computer arrive here." });
console.log("Connected in standalone mode. The token file was deleted. Restart the listener so it uses this connection.");
