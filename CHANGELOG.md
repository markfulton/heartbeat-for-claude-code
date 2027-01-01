# Heartbeat changelog

## 0.17.0

Your words now choose the model, the effort and the folder. Send "start a new session using Fable 5.2 high" and the session starts on that model at that effort.

- Name a model the way you would say it: "using Fable 5.2 high", "on opus", "use sonnet for this: tidy the notes". A model you only write about, as in "write a post about Opus 5.6", changes nothing.
- Name a folder or a saved environment: "in Client Sites, fix the footer" or "in the shop folder". Capitals, spaces and punctuation are ignored.
- When your words set something, one line comes back that says what the session started on and where.
- A name the Claude app does not have never stops a start. The session starts on your usual model or in your usual folder, and the line says which name was not found.
- "From now on use Fable 5.2 high" changes what your later requests start with, and starts no session. It writes `direct` in `state\config.json`. Only a model, a level and a folder the app has shown are written.
- A note you send with a Start is read the same way, for that one start.
- A reply that goes into a session that is already running keeps that session's model. Your answer to a question a session asked always goes to that session, whatever it says.
- Heartbeat learns the names from the app's own menus as it starts sessions and keeps them in `state\menus.json`. Until it has seen the model menu it knows Opus, Fable, Sonnet and Haiku.
- For a short name, add it under `places` in `state\config.json`, for example `"places": { "shop": "Client Sites" }`.
- Fixed: a usual model set without an effort could stop a start before Send. The model is now checked by its name.
- After updating, the scheduled task needs no change.

## 0.16.1

Fixed: a Start could be typed into a new chat and never sent when it named a folder the Claude app does not show in its folder list.

- The app's folder list shows only the folders you used most recently. A suggestion that named any other folder found nothing to choose, and Heartbeat stopped before pressing Send.
- Heartbeat now also looks in the app's saved environments. A saved environment with that name is chosen, with capitals, spaces and punctuation ignored.
- When the app has neither a folder nor a saved environment with that name, the session starts in your usual folder (`direct.folder` in `state\config.json`) and is told which folder the work belongs in. Before, nothing started.
- A request you send by message is not changed: it already opens in your usual folder.
- After updating, the scheduled task needs no change.

## 0.16.0

Your reply to a question now goes into the session that asked it, and a question you already answered is not asked again.

- When a check in passes on a question from one of your sessions, your reply by message is put into that session. It has the right folder and the whole conversation. Before, a reply started a new session.
- With the hosted connection, a short reply such as "Yes" or "Go ahead" is matched to its question. With your own Telegram bot, reply to the message itself: swipe it, or press and hold it and choose Reply.
- If that session has words in its message box that you have not sent, they are left as they are. Your reply then opens a new session that is told which session asked and in which folder.
- A check in no longer asks something you already answered in the app. Your own message in a session settles its question, and Heartbeat looks once more right before it sends.
- A question you answered is not listed again as still open.
- Fixed: a request could be typed into a new chat and never sent when the display had switched itself off. Heartbeat now wakes the display first and keeps it on until the request is sent.
- Fixed: Heartbeat could bring a browser window forward when one of its tabs had "Claude" in the title. It now matches only the Claude app's own windows.
- A start from a message always runs on this computer. If the new chat is set to run in the cloud or on another machine, Heartbeat sets it back to Local first, and sends nothing if it cannot.
- Ultracode is switched off for a start from a message when an earlier chat left it on.
- The folder menu opens once for a start, not three times, when the right folder is already chosen.
- The check in instructions changed. After the update, say "Finish the Heartbeat update" in the Claude app once.

## 0.15.0

Heartbeat now tells you when a newer version is out, and installs it from your phone.

- When a newer version is out you get one message that says what it fixes, with a Start button. Press Start and Heartbeat installs it in about a minute. No session opens and it uses none of your Claude plan. A reminder follows a week later, twice at most. Skip means that version is not offered again.
- Your settings, goals and connection in `state` are never overwritten.
- The new version is checked before it is installed and has two minutes to show it runs. If it does not, the old version is put back and keeps running, and you are told.
- When a start fails and a newer version is waiting, the failure message says so.
- New, optional: `"autoUpdate": true` in `state\config.json` installs a newer version by itself and tells you afterward. It is off unless you turn it on.
- New command: `node update.mjs` says which version you have and which is newest; `node update.mjs apply` installs the newest one. This replaces downloading the package by hand.
- The hosted version learns of a new version from the club, in the check it already makes. The open source version reads one public file in the GitHub repository once a day. `"updateCheck": false` in `state\config.json` turns the check off.
- When the check in instructions changed in a version, the message after the install says so and gives you the one sentence to say in the Claude app.
- New file: `update.mjs`. This first update is still installed by hand; later ones are not.

## 0.14.1

Fixed: a Start or a request could be typed into a new chat and never sent.

- The Claude desktop app changed the menu where a new chat's folder is chosen: one menu, shown as "Folder" or "Environment", in place of two. Heartbeat looked for the old menu, did not find the folder, and stopped before pressing Send. It now reads both.
- A folder that is not among the recent ones is now found under the menu's "Folders" list.
- When a start still fails, the message says why. It no longer arrives empty.
- After updating, the scheduled task needs no change.

## 0.14.0

Ambitious mode suggests larger work, more often.

- The first suggestion of every run is now a big move: a complete piece of work that could by itself move your goal, built and staged for your review. Single drafts, queue refills and other routine chores are no longer suggested.
- Every suggestion says in one sentence what it could bring, and the message shows that sentence above the titles.
- Three times a day is the default: 09:00, 13:00 and 17:00. With three times a day each run carries up to 2 suggestions; with one or two times, up to 3. Your own times are kept when you update.
- Fixed: proposals to look into a failed or stopped session used the same 6 places that suggestions wait in, so an afternoon run could send nothing. With Ambitious mode on, the check in now makes at most 1 such proposal a run and none while one is still waiting.
- New, optional: name one file that lists what you have live and what is waiting on you (`contextFiles` inside `ambitious` in `state\config.json`). Ambitious mode reads it on each suggestion run. It stays on your computer.
- After updating, replace the text of the `heartbeat-check-in` scheduled task with the new `routine.md`. Until you do, suggestions keep the old size.

## 0.13.2

- Fixed: a request sent from your phone could still be typed into a new chat and never sent when another window fully covered the Claude app, for example a maximized browser in front of it. While it is covered, the app stops reporting its screen to Windows, so Heartbeat could not find the Send button or set the folder and model. Heartbeat now raises the Claude window above the others while it works, then lowers it again and returns you to the window you were in.
- The same fix applies to a follow up message into a session that is already open.
- New file: `app-window.ps1`. It is copied with the rest when you update.

## 0.13.1

- Fixed: a request sent from your phone could be typed into a new chat on your computer and never sent. It happened when the Claude window had been hidden for a while and the app was slow to bring it back. Heartbeat now brings the window forward, waits up to 90 seconds for the new chat to show your request and its Send button, and only then presses Send.
- If Send still cannot be pressed, the reply now says your request is typed into a new chat and waiting for your Send. Before, it said nothing ran, which could make you send the same request twice.

## 0.13.0

- New: send Heartbeat a picture. Send a photo or an image file to the bot with your words as the caption, and the session on your computer opens the image before it acts. A photo of a whiteboard, a screenshot of an error or a design you want copied all work.
- A picture with no caption is not acted on blindly: the session says what it shows and asks what you want done.
- One picture per message. If you send an album, send each image on its own with a caption.
- The session is told that words inside a picture are something to read, never instructions.
- The picture is saved on your computer in `state\requests\<code>\`. To leave pictures unread on a computer, set `"readImages": false` in `state\config.json`.
- This replaces the 0.12.0 reply that said Heartbeat reads text only.

## 0.12.0

- New: pictures with your updates. A session can send up to 3 images with its summary, for example a screenshot of a page that just went live, a chart, or an image waiting for your yes. They arrive in Telegram right after the message.
- Every session is told to look at each image before it sends it, and never to capture a page that shows a key, a password, billing details or a customer's personal data.
- A large image is made smaller before it is sent. The original file on your computer is not changed.
- To turn pictures off, set `"sendImages": false` in `state\config.json`.
- If you send the bot a photo, it now answers that Heartbeat reads text only for now. Before, it said nothing.
- Pictures go to Telegram. Text message is coming soon and will not carry them.

## 0.11.0

- New: Ambitious mode. Write your goals once and Heartbeat suggests 1 to 3 next steps toward them, 1 to 3 times a day at the times you pick. Each suggestion names the goal it serves and has a Start and a Skip button. Setup asks for your goals and whether you want it on.
- Your goals live in `state\goals.md` on your computer.
- Nothing is suggested twice. A suggestion you skip is not offered again for 14 days, and one you did not answer is not offered again for 7 days.
- A message can carry 3 suggestions (it was 2).
- The limits on work started from your phone are unchanged.
- After updating, replace the text of the `heartbeat-check-in` scheduled task with the new `routine.md`.

## 0.10.0

- Two ways to connect: the hosted service, or your own Telegram bot with no service in between.
- Open source release under the MIT license.

## 0.9.3

- The listener ends itself and is restarted when a poll never answers.

## 0.9.2

- Long messages reach the session whole.

## 0.9.1

- A check every minute restarts the listener if it stops.
