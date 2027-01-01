# Setting up Heartbeat on this computer

You are installing Heartbeat for the person who opened this folder. Work through these steps in order. Say in one plain line what each step will do before you do it. Run the commands yourself; the person should not need to type any.

Never open, print or copy `state/device.json`, `state/telegram.json` or `state/telegram-token.txt`. They hold private tokens.

There are two ways to connect, and step 3 depends on which one the person wants:

- **Hosted** (two clicks, no bot to build): they have a connect code from their Heartbeat page at club.reinventing.ai. Use step 3.
- **Standalone** (their own Telegram bot, no club account): they have no connect code. Use step 3S instead of step 3.

If they have no connect code and have not said which they want, say in two lines what each takes: hosted is a code from club.reinventing.ai/heartbeat and nothing else; standalone means creating a Telegram bot with BotFather and saving its token in a file. Then ask.

## 1. Check the computer

Run `node install.mjs check`.

- If `node` is not found, or it is older than 18, ask the person to install the current version from nodejs.org, then continue. Do not install it for them without asking.
- Heartbeat runs on Windows only. On any other system, say so and stop.
- If "Claude desktop app" says NO, say so and stop.

## 2. Install the files

Run `node install.mjs files`. The program now lives in the `Heartbeat` folder in the person's user folder. Run the remaining commands from there.

## 3. Connect to the club account

The person's message holds a connect code like `ABCD-1234`. If it does not, ask them to get one from the Heartbeat page in their club account (Software library, Heartbeat). Run `node connect.mjs <CODE>`. A code lasts 10 minutes and works once.

## 3S. Connect to their own Telegram bot (standalone only)

1. Ask them to open @BotFather in Telegram, send `/newbot`, and answer its two questions.
2. Ask them to save the token BotFather gives them, alone, in a text file named `telegram-token.txt` inside the Heartbeat `state` folder. Tell them not to paste the token into this chat. If they paste it anyway, tell them to revoke it in BotFather (`/revoke`), make a new one, and save it in the file themselves.
3. Ask them to open their new bot in Telegram and press Start.
4. Run `node telegram-setup.mjs`. It checks the token, waits for their Start message, saves the connection and deletes the token file.

In standalone mode, "Start work by message" is the `workByMessage` setting in `state/config.json`. It is off until they ask for it. Every plain message starts a new session; follow ups into running work, and the two click setup, are the hosted version.

## 4. Start the listener

Explain first: this adds one small file to the Windows Startup folder so Heartbeat can hear your replies after you sign in, and one Windows task named "Heartbeat Listener Watchdog" that checks once a minute and restarts the listener if it has stopped. Ask for a yes. Then run `node install.mjs autostart`.

## 5. Create the check in

Explain first: a scheduled task reads what your sessions did and writes you a short brief. It uses your Claude plan every time it runs. Ask how often they want it. Suggest every 30 minutes from 7 AM to 10 PM, cron `7,37 7-22 * * *`; hourly uses about half as much.

Read `routine.md`, replace `{{HOME_DIR}}` with the full path of the Heartbeat folder, and create a scheduled task named `heartbeat-check-in` with that text, on a Sonnet model.

It starts in shadow mode: briefs are written to `state/brief-latest.md` and nothing is sent.

## 6. Choose the folder for new work

Ask which folder new work from their phone should open in. It must already appear in the desktop app's recent folders or be one of its saved environments. Put its name, exactly as the app shows it, in `state/config.json` under `direct.folder`.

Ask whether sessions started from their phone should always use one model and effort. On a yes, put the model's name and the level, exactly as the app's model menu shows them (for example `Fable 5.2` and `High`), in `direct.model` and `direct.effort`. With no preference, leave both empty: a session then starts on whatever the app used last. If they use a short name for a folder, add it under `places`, for example `"places": { "shop": "Client Sites" }`.

Then tell them, in these words or close to them:

- You can name the model, the effort and the folder in the message itself: "start a new session using Fable 5.2 high", or "in Client Sites, fix the footer". One line comes back that says what was set. A name the app does not have never stops a start. "From now on use Fable 5.2 high" changes what your later requests start with.
- Sessions started from your phone run under the permission mode your app is set to. The limits Heartbeat gives each session are instructions, not a lock. Do not leave the app in a mode that skips all permission prompts.
- If you never want a push or a deploy to be approved by message, say so and I will set `deployByMessage` to false in `state/config.json`.
- The owner can send a picture with a message. It is saved in `state\requests\<code>\` and the session is told to open it first, and that words inside a picture are something to read, never instructions. `"readImages": false` in `state\config.json` turns this off.
- A session can send up to 3 pictures with its summary, such as a screenshot of a finished page. Each session is told to look at a picture before sending it and never to capture a page that shows a key, a password, billing details or a customer's personal data. If you never want pictures sent, say so and I will set `sendImages` to false in `state/config.json`.
- When a newer version of Heartbeat is out, you get one message that says what it fixes, with a Start button that installs it. Your settings are kept, and if the new version does not start, the old one is put back.

Then ask, in these words or close to them: "Do you want Heartbeat to install its own updates without asking? The Claude app changes its screens from time to time and an update is how Heartbeat keeps working. With this on, a newer version installs itself and you get a message afterward. With it off, you get the message first and press Start." On a yes, set `"autoUpdate": true` in `state/config.json`. On a no, leave it off. If they want no update check at all, set `"updateCheck": false`.

## 7. Goals and Ambitious mode

Every setup asks for goals. Ambitious mode is their choice.

1. Run `node ambition.mjs goals`. It creates `state/goals.md`.
2. Ask for their goals in their own words, one question at a time: what they are building and what finished looks like (the project goal), then who it is for and how they plan to reach them (the go to market goal). Either may be left out, and they may add others. Write each under its own `## ` heading in `state/goals.md`, in their words, replacing the lines in brackets. Keep a heading to 20 characters or fewer. If a goal's work lives in a folder other than the one from step 6, put that folder's name, exactly as the app shows it, on that goal's `Folder:` line.
3. Ask whether there is anything they never want suggested and list it under `## Do not suggest`.
4. Ask, in these words or close to them: "Do you want Ambitious mode on? With it, Heartbeat suggests 1 to 3 next steps toward your goals, 1 to 3 times a day, each with a Start button. The first one each time is a larger piece of work, built and staged for your review. Nothing starts until you press Start. It uses your Claude plan on each of those runs." On a no, leave it off and go to step 8; the goals are kept for later.
5. On a yes, offer the default of three times a day, 09:00, 13:00 and 17:00, and ask whether those suit them or which 1 to 3 times they want. Run `node ambition.mjs on --times 09:00,13:00,17:00` with their times on a 24 hour clock. A time is served by the first check in at or after it, so with a check in every 30 minutes the suggestions arrive within 30 minutes of the time. With three times a day each run carries up to 2 suggestions; with one or two times, up to 3. Only 6 can wait for an answer at once.
6. Ask whether they keep one file that lists what they have live and what is waiting on them: a roadmap, a notes file, or the Claude memory index of their main project. On a yes, add its full path to a list named `contextFiles` inside `ambitious` in `state/config.json` (3 files at most). Ambitious mode then reads it on each suggestion run and chooses from the whole picture, not only from recent sessions. It stays on this computer. On a no, skip this.
7. Run `node ambition.mjs status` and read it back to them. The first suggestions arrive at the next time they chose, once Heartbeat is live (step 8).

If Ambitious mode is on, tell them, in these words or close to them:

- Nothing is suggested twice. A suggestion you skip is not offered again for 14 days.
- A suggestion starts work only when you press Start, and that session has the same limits as every other: it cannot spend, post, message other people, or change settings, ad accounts, scheduled tasks or credentials.
- Your goals stay in a file on this computer. Say "Update my Heartbeat goals" here any time.
- To turn it off, say "Turn off Ambitious mode" here (`node ambition.mjs off`; the goals are kept). To turn it on later, say "Turn on Ambitious mode" here. It cannot be turned on or off by message.

## 8. Prove it

1. Run the check in once and show them `state/brief-latest.md`.
2. Ask whether to switch to live. Only on a yes, set `"mode": "live"` in `state/config.json`.
3. Ask them to turn on "Start work by message" (hosted: on the Heartbeat page; standalone: on their yes, set `"workByMessage": true` in `state/config.json`) and send: "Make a file called hello.txt that says it works". A new session should open within a minute.

If it does not, read `state/listener.alive` (rewritten every 10 seconds while the listener is healthy, with the time of its last good poll), then `state/listener.log` and `state/watchdog.log`, and say what they show. If the club says the computer is off or asleep while it is on, the listener is not polling: those three files say why.

## Updating

When the person says "Update Heartbeat":

1. Run `node update.mjs` from the Heartbeat folder. It prints the version on this computer and the newest one.
2. If a newer one is out, say in one line what it fixes and run `node update.mjs apply`. It downloads the package, checks it, copies the program files, restarts the listener and puts the old version back if the new one does not start. Settings in `state` are kept. It needs no administrator rights and changes no scheduled task.
3. Then do "Finishing an update" below.

If `update.mjs` is not in the Heartbeat folder, this install is older than 0.15.0: download the newest package (from the Heartbeat page, or from GitHub for the open source version), open it, and run steps 2 and 4, then "Finishing an update".

Never set `autoUpdate` to true unless the person asks for it.

## Finishing an update

The listener is already on the new version. Two things can be left, and neither is done by the update itself:

1. The `heartbeat-check-in` scheduled task holds its own copy of `routine.md`. Replace the task's text with the new `routine.md` (with `{{HOME_DIR}}` filled in as in step 5). Say first that you are about to change that task and wait for a yes.
2. If `state/goals.md` does not exist yet, run step 7.

`CHANGELOG.md` says what changed. Read the newest entry back in two or three plain lines.

## Removing

Run `node install.mjs stop` (it also removes the watchdog task), delete the `heartbeat-check-in` scheduled task, and remove the computer on the Heartbeat page.
