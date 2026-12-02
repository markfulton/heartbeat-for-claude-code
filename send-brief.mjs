// send-brief.mjs : sends one check in message to your phone.
//
// Usage: node send-brief.mjs "<message>" [P1 "<title of P1>"] [P2 "<title of P2>"]
// Uses whichever connection this computer has (hosted or your own Telegram bot) and never prints a token.
import { call } from "./transport.mjs";

const [body, ...pairs] = process.argv.slice(2);
if (!body) { console.log('usage: node send-brief.mjs "<message>" [P1 "<title>"]'); process.exit(2); }

const actions = [];
for (let i = 0; i + 1 < pairs.length; i += 2) actions.push({ code: pairs[i], title: pairs[i + 1] });

const res = await call({ op: "send", body, actions });
console.log(res.status, JSON.stringify(res.json));
