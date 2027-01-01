// picks.mjs : reads a message for the model, the effort and the folder a session should start with.
// Zero model tokens: plain rules, so the same words always give the same start.
//
// Word picks (0.17.0). Before, every request you sent by message started with the three values in
// state\config.json (direct.folder, direct.model, direct.effort). A message such as "start a new session
// using Fable 5.2 high" reached the session only as text, and a session cannot change its own model, so the
// words had no effect. Now the listener reads them before it starts the session.
//
// What is read:
//   model   "using Fable 5.2", "on opus", "with sonnet 5.6", "Fable 5.2 high: ...". The name is matched
//           to the app's own model list (state\menus.json, written by start-session.ps1).
//   effort  a level right after the model ("Fable 5.2 high") or next to the word effort ("high effort").
//           "high priority" is not an effort.
//   folder  "in Client Sites", "in the shop folder", "folder: Newsletter". A name is matched to the folders
//           and saved environments the app has shown, capitals and spaces ignored.
//   default "from now on", "by default", "set the default ..." with any of the three changes what later
//           requests start with.
// A model you only write about ("write a post about Opus 5.6") changes nothing.
// A name the app does not have never stops a start: the listener starts with the usual values and says so.
import fs from "node:fs";
import path from "node:path";

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase();
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Used only until start-session.ps1 has written state\menus.json once.
const BUILT_IN_MODELS = ["Opus 5.6", "Fable 5.2", "Sonnet 5.6", "Haiku 5.5"];
export const LEVELS = ["Low", "Medium", "High", "Extra", "Max"];
const LEVEL_WORDS = "low|medium|med|high|extra[\\s-]*high|extra|x-?high|maximum|max";
const levelOf = (word) => {
  const w = String(word).toLowerCase().replace(/[\s-]+/g, "");
  if (w === "med" || w === "medium") return "Medium";
  if (w === "extra" || w === "extrahigh" || w === "xhigh") return "Extra";
  if (w === "max" || w === "maximum") return "Max";
  return cap(w);
};
// "high priority", "low risk": the word is about the task, not the effort.
const NOT_EFFORT = "(?!\\s*(?:priority|quality|value|risk|impact|level\\s+of|end|ticket|volume|traffic|intent|converting|leverage|stakes|cost|budget|touch))";

/** The names a message can be matched against: the app's menus, the settings file and earlier suggestions. */
export function vocabulary(stateDir) {
  const menus = readJson(path.join(stateDir, "menus.json")) ?? {};
  const cfg = readJson(path.join(stateDir, "config.json")) ?? {};
  const models = Array.isArray(menus.models) && menus.models.length ? menus.models.map(String) : BUILT_IN_MODELS;
  const efforts = menus.efforts && typeof menus.efforts === "object" ? menus.efforts : {};
  const places = [];
  const add = (name) => { const n = String(name ?? "").trim(); if (n && !places.some((p) => p === n)) places.push(n); };
  // Folders first: for a name that is both, the helper ticks the folder box.
  for (const n of Array.isArray(menus.folders) ? menus.folders : []) add(n);
  for (const n of Array.isArray(menus.environments) ? menus.environments : []) add(n);
  add(cfg.direct?.folder);
  try {
    for (const f of fs.readdirSync(path.join(stateDir, "proposals"))) {
      if (!f.endsWith(".json")) continue;
      add(readJson(path.join(stateDir, "proposals", f))?.folder);
    }
  } catch {}
  // "places": { "shop": "Client Sites" } in state\config.json gives a short name to a place.
  const aliases = cfg.places && typeof cfg.places === "object" ? Object.entries(cfg.places).map(([k, v]) => [String(k), String(v)]).filter(([k, v]) => k.trim() && v.trim()) : [];
  return { models, efforts, places, aliases, direct: cfg.direct ?? {} };
}

/** A place name as a pattern: "Client Sites" also matches "client-sites" and "clientsites". */
function placePattern(name) {
  const words = String(name)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  return words.map(esc).join("[\\s._-]*");
}

const STOP_PLACE = new Set(["this", "that", "the", "same", "a", "an", "another", "other", "new", "right", "wrong", "current", "usual", "default", "correct", "whole", "entire", "main", "root", "my", "our", "your", "any", "each", "every", "which", "what", "one", "it", "its", "their", "his", "her", "client", "clients", "next", "last", "first"]);

/** Which known place a said name means. Returns { name } for one match, { many } for several, {} for none. */
function resolvePlace(said, vocab) {
  const n = norm(said);
  if (n.length < 2) return {};
  for (const [alias, target] of vocab.aliases) if (norm(alias) === n) return { name: target };
  const exact = vocab.places.find((p) => norm(p) === n);
  if (exact) return { name: exact };
  if (n.length < 3) return {};
  const starts = [...new Set(vocab.places.filter((p) => norm(p).startsWith(n)).map((p) => norm(p)))];
  const holds = [...new Set(vocab.places.filter((p) => norm(p).includes(n) || (norm(p).length >= 4 && n.includes(norm(p)))).map((p) => norm(p)))];
  const pick = starts.length === 1 ? starts : holds;
  if (pick.length === 1) return { name: vocab.places.find((p) => norm(p) === pick[0]) };
  if (pick.length > 1) return { many: pick.map((k) => vocab.places.find((p) => norm(p) === k)).slice(0, 4) };
  return {};
}

const sentenceAt = (text, index) => {
  const before = text.slice(0, index), after = text.slice(index);
  const start = Math.max(before.lastIndexOf(". "), before.lastIndexOf("! "), before.lastIndexOf("? "), before.lastIndexOf("\n")) + 1;
  const endRel = after.search(/[.!?](?:\s|$)|\n/);
  return text.slice(start, endRel < 0 ? text.length : index + endRel);
};

// "use opus instead of the default" is not in this list on purpose: it asks for one start, not a new default.
const DEFAULT_RE = /\b(?:from\s+now\s+on|going\s+forward|by\s+default|as\s+(?:the|my|your|a)\s+(?:new\s+)?default|(?:set|make|change|update|switch)\s+(?:the\s+|my\s+|your\s+|heartbeat'?s?\s+)?defaults?|(?:make|set|keep)\s+(?:[^.!?\n]|\.(?=\d)){1,60}?\s+(?:as\s+)?(?:the|my|your)\s+(?:new\s+)?default|defaults?\s+(?:model|effort|folder|project)|for\s+all\s+(?:future\s+|new\s+|my\s+)?(?:sessions|requests|messages|chats)|for\s+every\s+(?:new\s+)?(?:session|request|message|chat))\b/i;
const LAUNCH_RE = /\b(?:session|sessions|chat|chats|start|starting|run|running|launch|open|spin\s+up|kick\s+off|model|effort|heartbeat|default)\b/i;
const TOPIC_RE = /\b(?:compare|comparing|comparison|versus|vs|difference|between|about|review\s+of|pricing|benchmark|announce|announcement|launch\s+of|release\s+of)\b/i;
const NEGATED_RE = /\b(?:don'?t|do\s+not|not|never|instead\s+of|rather\s+than|without|stop\s+using|avoid)\s+(?:use\s+|using\s+|on\s+|with\s+)?(?:the\s+)?(?:claude\s+)?$/i;
const STRONG_BEFORE = /(?:^|[\s(,;:.!?-])(?:use|using|switch(?:ing)?\s+to|change\s+(?:it\s+)?to|set\s+(?:it\s+|the\s+model\s+)?to|model\s*[:=]?|via|run(?:ning|s)?\s+(?:it\s+|this\s+|that\s+)?on|start(?:ing|ed)?\s+(?:it\s+|this\s+|that\s+)?on|open\s+(?:it\s+)?on|sessions?\s+on|chats?\s+on)\s+(?:the\s+)?(?:claude\s+)?(?:model\s+)?$/i;
// "an article about using Fable" talks about the model. "From now on using Fable" does not.
const TALKS_ABOUT_USING = /\b(?:about|of|for|(?<!now\s)on|by|than|explain|explains|explaining|cover|covers|covering|why|how|when)\s+using\s+(?:the\s+)?(?:claude\s+)?(?:model\s+)?$/i;
const WEAK_BEFORE = /(?:^|\s)(?:with|on|in|to|by|through)\s+(?:the\s+)?(?:claude\s+)?(?:model\s+)?$/i;

/**
 * Reads one message. Returns what it asks for, in the app's own names:
 *   model, effort, folder      null when the message names none
 *   folderKnown                false when the folder is a name the app has not shown (the helper still tries it)
 *   setDefault                 true when the message asks for these to become the default
 *   only                       true when the message holds nothing besides these words
 *   notes                      plain sentences about anything that could not be followed
 */
export function readPicks(text, vocab) {
  const out = { model: null, effort: null, folder: null, folderKnown: false, setDefault: false, only: false, notes: [], said: {} };
  const raw = String(text ?? "");
  if (!raw.trim()) return out;
  const spans = [];
  const defaultHit = raw.match(DEFAULT_RE);
  const inDefaultSentence = (index) => DEFAULT_RE.test(sentenceAt(raw, index));

  /* ---- model, and an effort right after it */
  const families = [...new Set(vocab.models.map((m) => String(m).split(/\s+/)[0].toLowerCase()))].filter(Boolean);
  if (families.length) {
    const modelRe = new RegExp(`(?<![A-Za-z0-9])(?:claude\\s+)?(${families.map(esc).join("|")})(?:[\\s-]*(\\d+(?:\\.\\d+)?))?(?![A-Za-z0-9])`, "gi");
    for (const m of raw.matchAll(modelRe)) {
      const before = raw.slice(0, m.index), after = raw.slice(m.index + m[0].length);
      if (NEGATED_RE.test(before)) continue;
      const sentence = sentenceAt(raw, m.index);
      const effortAfter = after.match(new RegExp(`^\\s*(?:[,(:-]\\s*|at\\s+|on\\s+|with\\s+|and\\s+)?(${LEVEL_WORDS})(?![A-Za-z0-9])${NOT_EFFORT}(?:\\s+(?:effort|thinking|reasoning))?\\)?`, "i"));
      const strong = STRONG_BEFORE.test(before) && !TALKS_ABOUT_USING.test(before);
      const weak = WEAK_BEFORE.test(before);
      const leading = /^\s*(?:(?:please|pls|hey|hi|ok|okay)[\s,]+)*$/i.test(before);
      const modelWordAfter = /^\s*model\b/i.test(after);
      const endsSentence = /^\s*(?:model)?\s*(?:[.!?,;]|$)/.test(effortAfter ? after.slice(effortAfter[0].length) : after);
      const topic = TOPIC_RE.test(sentence);
      // In a sentence that sets the default: "make fable 5.2 high the default", "set the default model to opus".
      const named = /\b(?:make|set|keep|switch|change)\s+(?:the\s+)?(?:claude\s+)?$/i.test(before) || /\bdefaults?\s+(?:model\s+)?(?:is\s+|to\s+|[:=]\s*)?$/i.test(before);
      const ok = (inDefaultSentence(m.index) && !topic && (strong || weak || leading || named))
        || strong
        || modelWordAfter
        || (effortAfter && (weak || leading))
        || (weak && LAUNCH_RE.test(sentence) && !topic)
        || (weak && endsSentence && !topic && /(?:^|\s)(?:with|on)\s+(?:the\s+)?(?:claude\s+)?(?:model\s+)?$/i.test(before))
        || (leading && /^\s*[:,-]/.test(after));
      if (!ok) continue;
      const family = m[1].toLowerCase(), version = m[2] || "";
      const ofFamily = vocab.models.filter((name) => String(name).toLowerCase().startsWith(`${family} `) || String(name).toLowerCase() === family);
      const saidName = `${cap(family)}${version ? ` ${version}` : ""}`;
      out.said.model = saidName;
      if (!ofFamily.length) { out.notes.push(`${saidName} is not in the app's model list.`); }
      else if (version) {
        const exact = ofFamily.find((name) => String(name).toLowerCase() === `${family} ${version}`);
        if (exact) out.model = exact;
        else { out.model = ofFamily[0]; out.notes.push(`${saidName} is not in the app's model list, so I used ${ofFamily[0]}.`); }
      } else out.model = ofFamily[0];
      // The words to leave out when deciding whether the message holds anything else.
      const lead = before.match(/(?:^|\s)((?:use|using|with|on|in|to|by|via|through|switch(?:ing)?\s+to|change\s+(?:it\s+)?to|set\s+(?:it\s+|the\s+model\s+)?to|model\s*[:=]?|run(?:ning|s)?\s+(?:it\s+|this\s+|that\s+)?on|start(?:ing|ed)?\s+(?:it\s+|this\s+|that\s+)?on)\s+(?:the\s+)?(?:claude\s+)?(?:model\s+)?)$/i);
      let end = m.index + m[0].length;
      if (effortAfter) { out.effort = levelOf(effortAfter[1]); out.said.effort = effortAfter[1].toLowerCase(); end += effortAfter[0].length; }
      spans.push([m.index - (lead ? lead[1].length : 0), end]);
      break;
    }
  }

  /* ---- effort on its own: "high effort", "effort: high", "at medium effort" */
  if (!out.effort) {
    const e1 = raw.match(new RegExp(`(?<![A-Za-z0-9])(?:(?:at|on|with|use|using)\\s+)?(${LEVEL_WORDS})\\s+(?:effort|thinking|reasoning)(?![A-Za-z0-9])`, "i"));
    const e2 = e1 ? null : raw.match(new RegExp(`(?<![A-Za-z0-9])effort\\s*(?:[:=]|at|of|to|on|level)?\\s*(${LEVEL_WORDS})(?![A-Za-z0-9])${NOT_EFFORT}`, "i"));
    const e = e1 || e2;
    if (e) { out.effort = levelOf(e[1]); out.said.effort = e[1].toLowerCase(); spans.push([e.index, e.index + e[0].length]); }
  }
  if (out.effort) {
    const offered = out.model && Array.isArray(vocab.efforts?.[out.model]) && vocab.efforts[out.model].length ? vocab.efforts[out.model].map(String) : LEVELS;
    const hit = offered.find((lvl) => lvl.toLowerCase() === out.effort.toLowerCase());
    if (hit) out.effort = hit;
    else { out.notes.push(`${out.effort} effort is not offered${out.model ? ` for ${out.model}` : ""}.`); out.effort = null; }
  }

  /* ---- folder */
  // A name the app has never shown is tried only when the sentence is about starting work ("start a session in
  // the zebra folder"). "Save the report in the reports folder" names a folder for a file, not for the session.
  const takePlace = (said, start, end, tryUnknown) => {
    const r = resolvePlace(said, vocab);
    if (!r.name && !r.many && !tryUnknown) return false;
    out.said.folder = said;
    if (r.name) { out.folder = r.name; out.folderKnown = true; }
    else if (r.many) out.notes.push(`More than one place matches "${said}" (${r.many.join(", ")}), so I used your usual folder.`);
    else { out.folder = said; out.folderKnown = false; }
    spans.push([start, end]);
    return true;
  };
  // "in the shop folder", "open my Newsletter project"
  const explicit = new RegExp(`(?<![A-Za-z0-9])(?:in|inside|within|from|open|on|under)\\s+(?:the\\s+|my\\s+|our\\s+)?["']?([A-Za-z0-9][A-Za-z0-9 .:&_-]{0,40}?)["']?\\s+(?:folder|project|repo|repository|environment|workspace|directory)(?![A-Za-z0-9])`, "gi");
  for (const m of raw.matchAll(explicit)) {
    const said = m[1].trim().replace(/^(?:the|my|our)\s+/i, "");
    const words = said.split(/\s+/);
    if (!said || words.length > 5 || STOP_PLACE.has(words[words.length - 1].toLowerCase()) || (words.length === 1 && STOP_PLACE.has(words[0].toLowerCase()))) continue;
    // "Open the shop project in Chrome" names a web project, so "open" alone does not count, and a run of
    // ordinary words ("on my phone and clicked open project") is never taken for a name.
    const launching = /\b(?:session|sessions|chat|chats|start|starting|run|running|launch|spin\s+up|kick\s+off)\b/i.test(sentenceAt(raw, m.index));
    const nameLike = words.length <= 3 && !words.some((w) => /^(?:and|or|of|to|is|was|then|with|for|i|we|it|on|in|at|clicked|checked|opened|when)$/i.test(w));
    if (takePlace(said, m.index, m.index + m[0].length, launching && nameLike)) break;
  }
  // "folder: Newsletter", "project = shop"
  if (!out.said.folder) {
    const labelled = raw.match(/(?<![A-Za-z0-9])(?:folder|project|repo|environment|workspace)\s*[:=]\s*["']?([A-Za-z0-9][A-Za-z0-9 .:&_-]{0,40}?)["']?(?=\s*(?:[.,;!?\n]|$))/i);
    if (labelled) takePlace(labelled[1].trim(), labelled.index, labelled.index + labelled[0].length, true);
  }
  // "in Client Sites": a name the app has shown, after "in". Only "in", "inside" and "within" count.
  // "Run the checks on clientsites.com" names a website to test, and the work may belong in another folder,
  // so "on" and "from" do not move a session.
  if (!out.said.folder) {
    const known = [...vocab.aliases.map(([alias, target]) => ({ said: alias, target })), ...vocab.places.map((p) => ({ said: p, target: p }))]
      .filter((k) => norm(k.said).length >= 3)
      .sort((a, b) => norm(b.said).length - norm(a.said).length);
    let best = null;
    for (const k of known) {
      const re = new RegExp(`(?<![A-Za-z0-9])(in|inside|within)\\s+(?:the\\s+|my\\s+|our\\s+)?(?:folder\\s+|project\\s+|repo\\s+|environment\\s+)?${placePattern(k.said)}(?![A-Za-z0-9])`, "i");
      const m = raw.match(re);
      if (m && (!best || m.index < best.index)) best = { index: m.index, length: m[0].length, target: k.target, said: k.said };
      // In a sentence that sets the default, the name alone is enough: "make Client Sites the default folder".
      if (!m && defaultHit) {
        const bare = raw.match(new RegExp(`(?<![A-Za-z0-9])${placePattern(k.said)}(?![A-Za-z0-9])`, "i"));
        if (bare && DEFAULT_RE.test(sentenceAt(raw, bare.index)) && /\b(?:folder|project|environment|workspace)\b/i.test(sentenceAt(raw, bare.index)) && (!best || bare.index < best.index)) best = { index: bare.index, length: bare[0].length, target: k.target, said: k.said };
      }
    }
    if (best) { out.folder = best.target; out.folderKnown = true; out.said.folder = best.said; spans.push([best.index, best.index + best.length]); }
  }

  /* ---- default, and whether anything else is in the message */
  const any = Boolean(out.model || out.effort || out.folder);
  out.setDefault = Boolean(defaultHit && (any || out.said.model || out.said.folder));
  let rest = raw;
  for (const [s, e] of spans.sort((a, b) => b[0] - a[0])) rest = `${rest.slice(0, Math.max(0, s))} ${rest.slice(e)}`;
  rest = rest.replace(new RegExp(DEFAULT_RE.source, "gi"), " ");
  const FILLER = new Set("please pls hey hi ok okay heartbeat claude start starting open launch create begin spin up kick off a an the new fresh session sessions chat chats for me my all future request requests message messages and also to it this that with on in at use using set make change switch update model models effort folder project default defaults level thanks thank you now from going forward by as is be should always i want would like can could we lets let s go ahead run running thinking reasoning of one another".split(" "));
  const left = rest.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w && !FILLER.has(w));
  out.only = (any || out.setDefault) && left.length === 0;
  return out;
}

/** The sentence sent to the phone after a start that followed, or could not follow, what the message named. */
export function receipt({ model, effort, folder, notes = [] }) {
  // With no model known, a level reads "Started at High effort", not "Started on at High effort".
  const on = model ? ` on ${[model, effort ? `at ${effort} effort` : ""].filter(Boolean).join(" ")}` : effort ? ` at ${effort} effort` : "";
  const first = `Started${on}${folder ? `${on ? "," : ""} in ${folder}` : ""}.`;
  return [first, ...notes].join(" ").replace(/[\u2013\u2014]/g, ",").replace(/https?:\/\/\S+|www\.\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 600);
}

/**
 * Writes the named values into direct in state\config.json. Only a model from the app's list, a known level and
 * a place the app has shown are written. Returns { direct, changed: [...], notes: [...] }.
 */
export function applyDefault(stateDir, picks, vocab) {
  const file = path.join(stateDir, "config.json");
  const cfg = readJson(file) ?? {};
  const direct = { ...(cfg.direct ?? {}) };
  const changed = [], notes = [];
  if (picks.model && vocab.models.includes(picks.model) && direct.model !== picks.model) { direct.model = picks.model; changed.push("model"); }
  if (picks.effort && LEVELS.some((l) => l.toLowerCase() === String(picks.effort).toLowerCase()) && direct.effort !== picks.effort) { direct.effort = picks.effort; changed.push("effort"); }
  if (picks.folder) {
    if (!picks.folderKnown) notes.push(`The app has not shown a folder or saved environment named "${picks.folder}", so the default folder is unchanged.`);
    else if (direct.folder !== picks.folder) { direct.folder = picks.folder; changed.push("folder"); }
  }
  if (changed.length) { cfg.direct = direct; fs.writeFileSync(file, JSON.stringify(cfg, null, 2)); }
  return { direct, changed, notes };
}

/** What later requests start with, as one sentence for the phone. */
export function defaultLine(direct) {
  const on = direct.model ? ` on ${[direct.model, direct.effort ? `at ${direct.effort} effort` : ""].filter(Boolean).join(" ")}` : direct.effort ? ` at ${direct.effort} effort` : "";
  return `Your requests now start${on}${direct.folder ? `${on ? "," : ""} in ${direct.folder}` : ""}.`;
}
