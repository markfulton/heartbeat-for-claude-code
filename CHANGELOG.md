# Heartbeat changelog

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
