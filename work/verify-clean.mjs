import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const mode = process.argv[2];
const ports = { app: 29212, extension: 29213, file: 29214 };
const endpoint = `http://127.0.0.1:${ports[mode]}/json/list`;
const lookup = async (profile="Interface") => {
  if(mode==="file")return (await fetch(endpoint)).json();
  const dir=process.env.LOGIN_TEST_DIR;
  const port=(await readFile(dir+"/"+profile+"/EBWebView/DevToolsActivePort","utf8")).split(/\r?\n/)[0];
  assert(/^\d+$/.test(port));
  return (await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).filter(t=>t.type==="page");
};
const deadline = Date.now() + 18000;
let page;
do {
  try { page = (await lookup()).find(item => item.title.includes("LunacyChr")); } catch {}
  if (!page) await delay(240);
} while (!page && Date.now() < deadline);
assert(page, `LunacyChr did not start in ${mode} mode`);

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let nextId = 0;
const pending = new Map();
const errors = [];
const requested = [];
socket.addEventListener("message", event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  } else if (message.method === "Runtime.exceptionThrown") {
    errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
  } else if (message.method === "Network.requestWillBeSent") {
    requested.push(message.params.request.url);
  }
});

function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 7000);
    pending.set(id, response => {
      clearTimeout(timer);
      if (response.error) reject(new Error(JSON.stringify(response.error)));
      else resolve(response.result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result?.value;
}

async function waitFor(check, description, ms = 7500) {
  const deadline = Date.now() + ms;
  do {
    if (await check()) return;
    await delay(220);
  } while (Date.now() < deadline);
  throw new Error(`Not observed: ${description}`);
}



try {
 await waitFor(()=>evaluate("typeof state!=='undefined' && state.home && !!document.querySelector('#customize')"),"new tab");
 assert.ok(await evaluate("state.tabs.length===1 && state.bookmarks.length===0 && state.prefs.Theme==='kyoto' && !state.vpn.enabled && !state.vpn.saved && !state.vpn.subscription && !state.vpn.running && !state.history.error"));
 assert.ok(await evaluate("!document.querySelector('textarea').value && !document.documentElement.hasAttribute('data-photo') && !localStorage.getItem('hz-studio-1-looks')"));
 await evaluate("send('panel','history')");
 await waitFor(()=>evaluate("state.dialog==='history' && cachedVisits.length===0 && !document.querySelector('#history-empty').hidden"),'empty history');
 await evaluate("send('panel','finder')");
 await waitFor(()=>evaluate("state.dialog==='finder' && state.recent.length===0"),'empty closed');
 console.log('Clean startup confirmed: 1 home tab, no bookmarks, history, recent tabs, notes, custom photo, styles, VPN profiles or subscription.');
}finally{socket.close()}
