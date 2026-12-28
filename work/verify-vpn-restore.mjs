import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const mode = process.argv[2];
const ports = { app: 29212, extension: 29213, file: 29214 };
const endpoint = `http://127.0.0.1:${ports[mode]}/json/list`;
const lookup = async () => (await (await fetch(endpoint)).json()).filter(page => page.type === "page");
const deadline = Date.now() + 18000;
let page;
do {
  try { page = (await lookup()).find(item => item.title.includes("Hoshizora")); } catch {}
  if (!page) await delay(240);
} while (!page && Date.now() < deadline);
assert(page, `Hoshizora did not start in ${mode} mode`);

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
  await cdp("Runtime.enable");
  await waitFor(()=>evaluate("typeof state !== 'undefined' && state?.dialog === 'vpn' && state.vpn.enabled && !state.vpn.running && !state.web"),"previous VPN session paused on restart");
  assert.equal(await evaluate("state.address"),"http://vless-hoshizora.test/test-page");
  await evaluate("element('vpn-stop').click()");
  await waitFor(()=>evaluate("!state.vpn.enabled && !state.vpn.preparingTabs"),"explicit direct mode");
  await evaluate("send('home')");
  await waitFor(()=>evaluate("state.home"),"home");
  await evaluate("element('home-search').value='vless://invalid'; element('home-form').requestSubmit()");
  await waitFor(()=>evaluate("state.dialog === 'vpn' && state.home && element('vpn-link').value === 'vless://invalid' && !element('home-search').value"),"VLESS input redirected to protected field");
  assert.deepEqual(errors,[]);
  console.log("VPN session held at restart until explicit action. VLESS link intercepted before search.");
} finally { socket.close(); }
