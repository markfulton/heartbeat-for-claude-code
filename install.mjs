// install.mjs : puts Heartbeat on this computer.
//
// Usage:
//   node install.mjs check                    what this computer has and is missing, changes nothing
//   node install.mjs files                    copy the program to the Heartbeat folder
//   node install.mjs autostart                start the listener now, at every sign in, and again if it ever stops
//   node install.mjs stop                     stop the listener and remove the sign in start and the watchdog task
//
// The Heartbeat folder is <your user folder>\Heartbeat. HEARTBEAT_HOME and HEARTBEAT_STARTUP_DIR
// override the two locations, which is how the package is tested.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SOURCE = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HEARTBEAT_HOME || path.join(os.homedir(), "Heartbeat");
const STARTUP = process.env.HEARTBEAT_STARTUP_DIR || path.join(process.env.APPDATA || "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
const VBS = path.join(STARTUP, "Heartbeat Listener.vbs");
const FILES = ["VERSION", "LICENSE", "listener.mjs", "transport.mjs", "images.mjs", "shrink-image.ps1", "telegram-setup.mjs", "beat.mjs", "ambition.mjs", "send-brief.mjs", "questions.mjs", "picks.mjs", "connect.mjs", "install.mjs", "update.mjs", "app-window.ps1", "start-session.ps1", "send-to-session.ps1", "routine.md", "CLAUDE.md", "README.md", "CHANGELOG.md"];

const TASK = "Heartbeat Listener Watchdog";
// The test setup points the Startup folder somewhere else; it must never touch real Windows tasks.
const useTask = process.platform === "win32" && !process.env.HEARTBEAT_STARTUP_DIR && !process.env.HEARTBEAT_NO_TASK;
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;
function powershell(script) {
  return spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, encoding: "utf8" });
}
/** A Windows task that runs the watchdog every minute, at sign in and on battery. Needs no administrator rights. */
function registerTask() {
  if (!useTask) return false;
  const r = powershell([
    `$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ([char]34 + ${psq(VBS)} + [char]34)`,
    "$t1 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)",
    "$t2 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME",
    "$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)",
    `Register-ScheduledTask -TaskName ${psq(TASK)} -Action $a -Trigger $t1,$t2 -Settings $s -Description 'Starts the Heartbeat listener if it stops reporting. Checks every minute.' -Force -ErrorAction Stop | Out-Null`,
  ].join("; "));
  return r.status === 0;
}
function removeTask() {
  if (!useTask) return;
  powershell(`Unregister-ScheduledTask -TaskName ${psq(TASK)} -Confirm:$false -ErrorAction SilentlyContinue`);
}

const command = process.argv[2] || "check";

function check() {
  const major = Number(process.versions.node.split(".")[0]);
  const protocol = process.platform === "win32" && spawnSync("reg", ["query", "HKCR\\claude"], { windowsHide: true }).status === 0;
  const rows = [
    ["Windows", process.platform === "win32"],
    ["Node.js 18 or newer", major >= 18],
    ["Claude desktop app", protocol],
    ["Connected (club account, or your own Telegram bot)", fs.existsSync(path.join(HOME, "state", "device.json"))],
  ];
  for (const [name, ok] of rows) console.log(`${ok ? "yes" : "NO "}  ${name}`);
  console.log(`Heartbeat folder: ${HOME}`);
}

function files() {
  fs.mkdirSync(path.join(HOME, "state"), { recursive: true });
  if (path.resolve(SOURCE) !== path.resolve(HOME)) {
    for (const name of FILES) fs.copyFileSync(path.join(SOURCE, name), path.join(HOME, name));
  }
  // An update never overwrites your settings.
  const config = path.join(HOME, "state", "config.json");
  if (!fs.existsSync(config)) {
    fs.writeFileSync(config, JSON.stringify({ mode: "shadow", deployByMessage: true, autoUpdate: false, direct: { folder: "", model: "", effort: "" } }, null, 2));
  }
  console.log(`installed in ${HOME}`);
}

function listenerPid() {
  try { return Number(fs.readFileSync(path.join(HOME, "state", "listener.lock"), "utf8")) || 0; } catch { return 0; }
}

function stopListener() {
  const pid = listenerPid();
  if (!pid) return;
  try { process.kill(pid); console.log(`stopped the listener (process ${pid})`); } catch {}
  try { fs.unlinkSync(path.join(HOME, "state", "listener.lock")); } catch {}
}

/** True when a sign in start exists and it runs a Heartbeat from some other folder. */
function otherStart() {
  if (!fs.existsSync(VBS)) return false;
  const raw = fs.readFileSync(VBS);
  const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString("utf16le") : raw.toString("utf8");
  return !text.includes(`"${HOME.replace(/"/g, '""')}"`);
}

function autostart() {
  if (!fs.existsSync(path.join(HOME, "state", "device.json"))) {
    console.log("connect this computer first: node connect.mjs XXXX-XXXX");
    process.exit(1);
  }
  const quoted = HOME.replace(/"/g, '""');
  // Never replace a sign in start that belongs to another Heartbeat folder.
  if (otherStart()) {
    console.log(`another Heartbeat already starts at sign in. Nothing was changed. Look at: ${VBS}`);
    process.exit(1);
  }
  // The listener rewrites state\listener.alive every 10 seconds. This script starts the listener only when
  // that file is missing or older than 90 seconds, so it is safe to run at sign in and every minute.
  const script = [
    "' Heartbeat watchdog: starts the background listener, hidden, when it is not running.",
    "' It runs at sign in and once a minute. To stop it for good, run: node install.mjs stop",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set sh = CreateObject("WScript.Shell")',
    `sh.CurrentDirectory = "${quoted}"`,
    "stale = True",
    'If fso.FileExists("state\\listener.alive") Then',
    '  age = DateDiff("s", fso.GetFile("state\\listener.alive").DateLastModified, Now)',
    "  If age >= 0 And age < 90 Then stale = False",
    "End If",
    "If stale Then",
    '  Set logf = fso.OpenTextFile("state\\watchdog.log", 8, True, -1)',
    '  logf.WriteLine Year(Now) & "-" & Right("0" & Month(Now), 2) & "-" & Right("0" & Day(Now), 2) & " " & FormatDateTime(Now, 4) & " listener not reporting; starting it"',
    "  logf.Close",
    '  sh.Run "cmd /c node listener.mjs >> state\\listener-console.log 2>&1", 0, False',
    "End If",
    "",
  ].join("\r\n");
  fs.mkdirSync(STARTUP, { recursive: true });
  // wscript reads UTF-16 with a byte order mark, so a user name with accents still works.
  fs.writeFileSync(VBS, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(script, "utf16le")]));
  stopListener();
  try { fs.unlinkSync(path.join(HOME, "state", "listener.alive")); } catch {}
  spawn("wscript.exe", [VBS], { detached: true, stdio: "ignore" }).unref();
  const watched = registerTask();
  console.log(watched
    ? "the listener is running. It starts at every sign in, and a check every minute restarts it if it ever stops"
    : "the listener is running and will start at every sign in" + (useTask ? ". The every minute check could not be added on this computer, so if it stops, sign out and in again" : ""));
}

function stop() {
  // The watchdog goes first, so nothing restarts the listener after it is stopped.
  const mine = !otherStart();
  if (mine) { removeTask(); if (fs.existsSync(VBS)) fs.unlinkSync(VBS); }
  stopListener();
  try { fs.unlinkSync(path.join(HOME, "state", "listener.alive")); } catch {}
  if (!mine) {
    console.log(`left another Heartbeat's sign in start in place: ${VBS}`);
    return;
  }
  console.log(`removed the sign in start and the every minute check. Your files stay in ${HOME}.`);
}

const commands = { check, files, autostart, stop };
if (!commands[command]) { console.log("usage: node install.mjs check | files | autostart | stop"); process.exit(2); }
commands[command]();
