// images.mjs : the pictures a session may send with its message.
//
// A session saves up to 3 PNG or JPEG images in state/results/<code>/ before it writes its message
// file. The listener sends them to your phone after the message, one at a time. Nothing else on this
// computer is ever read as an image: only files directly inside that one folder.
//
// Telegram takes a photo up to 10 MB whose width plus height is at most 10,000 and whose longer side
// is at most 20 times the shorter. The hosted service carries one image per call and keeps it under
// 3 MB, so a larger image is saved again as a JPEG that fits (shrink-image.ps1) before it is sent.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const MAX_IMAGES = 3;
export const MAX_BYTES = 3 * 1024 * 1024;
export const MAX_SIDE_SUM = 10000;
export const MAX_RATIO = 20;
// Nothing this large is read into memory, let alone sent.
const READ_CEILING = 60 * 1024 * 1024;

/** The images in a result folder, by name. `send` is the first three, `extra` is how many were left out. */
export function listImages(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(png|jpe?g)$/i.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  } catch { return { send: [], extra: 0 }; }
  return { send: names.slice(0, MAX_IMAGES).map((n) => path.join(dir, n)), extra: Math.max(0, names.length - MAX_IMAGES) };
}

/** What kind of image the bytes are and how large, read from the file's own header. Null when it is neither PNG nor JPEG. */
export function inspect(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    return { mime: "image/png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xff) { i++; continue; }
      if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) { i += 2; continue; }
      // A start of frame segment holds the size. C4, C8 and CC share the range and are not frames.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: "image/jpeg", width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return { mime: "image/jpeg", width: 0, height: 0 };
  }
  return null;
}

function shrink(file, out) {
  return new Promise((resolve) => {
    const ps = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "shrink-image.ps1"),
      "-In", file, "-Out", out, "-MaxBytes", String(MAX_BYTES), "-MaxSideSum", String(MAX_SIDE_SUM)], { windowsHide: true });
    let text = ""; ps.stdout.on("data", (d) => (text += d)); ps.stderr.on("data", (d) => (text += d));
    const timer = setTimeout(() => { try { ps.kill(); } catch {} }, 60000);
    ps.on("error", () => { clearTimeout(timer); resolve("could not run the image helper"); });
    ps.on("close", () => { clearTimeout(timer); resolve(text); });
  });
}

/**
 * One image, ready to send: { ok: true, bytes, mime, name, shrunk } or { ok: false, reason }.
 * An image that already fits is sent as it is. A larger one is saved again as a JPEG under 3 MB.
 */
export async function prepare(file) {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return { ok: false, reason: "could not read it" }; }
  if (!size) return { ok: false, reason: "empty file" };
  if (size > READ_CEILING) return { ok: false, reason: "larger than 60 MB" };
  const bytes = fs.readFileSync(file);
  const info = inspect(bytes);
  if (!info) return { ok: false, reason: "not a PNG or JPEG image" };
  const { width, height } = info;
  if (width && height && Math.max(width, height) / Math.min(width, height) > MAX_RATIO) return { ok: false, reason: "too long and narrow for Telegram to show" };
  const name = path.basename(file);
  const known = width > 0 && height > 0;
  if (size <= MAX_BYTES && known && width + height <= MAX_SIDE_SUM) return { ok: true, bytes, mime: info.mime, name, shrunk: false };
  const out = path.join(os.tmpdir(), `heartbeat-${process.pid}-${Date.now()}.jpg`);
  try {
    const said = await shrink(file, out);
    if (!/^OK /m.test(said) || !fs.existsSync(out)) return { ok: false, reason: `could not make it smaller (${String(said).replace(/\s+/g, " ").trim().slice(0, 120) || "no answer"})` };
    const small = fs.readFileSync(out);
    if (small.length > MAX_BYTES) return { ok: false, reason: "still over 3 MB after making it smaller" };
    return { ok: true, bytes: small, mime: "image/jpeg", name: name.replace(/\.[^.]+$/, "") + ".jpg", shrunk: true };
  } finally { try { fs.unlinkSync(out); } catch {} }
}

/*
  A picture you sent from your phone (0.13.0). The type is read from the first bytes, never from a
  file name, and anything that is not a PNG, JPEG, WEBP or GIF is refused and not written to disk.
  It is saved as image.<type> in the folder given and the full path comes back.
*/
export function inboundType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (/^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return "gif";
  return null;
}

export function saveInbound(buf, dir) {
  const type = inboundType(buf);
  if (!type) return { ok: false, reason: "not a PNG, JPEG, WEBP or GIF image" };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `image.${type}`);
  fs.writeFileSync(file, buf);
  return { ok: true, file, bytes: buf.length };
}
