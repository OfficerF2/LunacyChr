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

const fixture = createServer((request, response) => {
  if (request.url === "/require-google") {
    response.writeHead(302, { Location: "https://accounts.google.com/" });
    response.end();
  } else {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>Internal test page</title>OK");
  }
});

try {
  await cdp("Runtime.enable");
  if (mode === "app") {
    await new Promise(resolve => fixture.listen(29215, "127.0.0.1", resolve));
    await waitFor(() => evaluate("typeof state !== 'undefined' && state?.home"), "application home");
    await evaluate("send('go', 'пример поиска')");
    await waitFor(() => evaluate("state.address.startsWith('https://www.google.com/search?q=') && !state.home"), "Google search routed inside the application despite legacy setting");
    await evaluate("send('go', 'http://127.0.0.1:29215/')");
    await waitFor(() => evaluate("state.web && !state.loading && state.tabs[0].name === 'Internal test page'"), "normal site opened in the application");
    await evaluate("send('go', 'http://127.0.0.1:29215/require-google')");
    await waitFor(() => evaluate("state.googleHandoff && !state.web && state.address.endsWith('/require-google') && !element('status-external').hidden"), "account redirect waits for explicit action");
    console.log("Windows app: internal search, internal navigation and explicit Google handoff verified with legacy settings.");
  } else {
    await cdp("Network.enable");
    await waitFor(() => evaluate("typeof resolveInput === 'function' && document.title.includes('Hoshizora')"), "new-tab scripts and layout");
    assert.equal(await evaluate("resolveInput('кот и луна', 'google')"), "https://www.google.com/search?q=" + encodeURIComponent("кот и луна"));
    assert.equal(await evaluate("resolveInput('example.com/abc', 'google')"), "https://example.com/abc");
    assert.equal(await evaluate("resolveInput('http://127.0.0.1:8080/a', 'google')"), "http://127.0.0.1:8080/a");
    assert.equal(await evaluate("resolveInput('javascript:alert(1)', 'google').startsWith('https://www.google.com/search?')"), true);
    assert.equal(await evaluate("resolveInput('https://foo:pass@example.com', 'google')"), null);
    assert.equal(await evaluate("[...document.querySelectorAll('a[href]')].every(link => !link.target && link.protocol === 'https:')"), true);
    if (mode === "extension") {
      assert.equal(await evaluate("chrome.runtime.getManifest().chrome_url_overrides.newtab"), "index.html");
      assert.equal(await evaluate("Boolean(chrome.runtime.getManifest().host_permissions || chrome.runtime.getManifest().permissions)"), false);
    }
    await evaluate("document.querySelector('[data-theme=aurora]').click()");
    assert.equal(await evaluate("document.documentElement.dataset.theme"), "aurora");
    await cdp("Page.reload");
    await waitFor(() => evaluate("document.documentElement.dataset.theme === 'aurora'"), "wallpaper persisted");
    await evaluate("document.querySelector('[data-theme=kyoto]').click(); document.getElementById('open-settings').click()");
    assert.equal(await evaluate("document.getElementById('settings').open"), true);
    await evaluate("document.getElementById('settings').close()");
    await mkdir("work/screens", { recursive: true });
    const snapshot = await cdp("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
    await writeFile(`work/screens/same-window-${mode}.png`, Buffer.from(snapshot.data, "base64"));
    const targets = (await lookup()).length;
    await evaluate("document.getElementById('google-account').click()");
    await waitFor(() => requested.some(url => url === "https://myaccount.google.com/?hl=ru"), "Google account requested in the original tab");
    assert.equal((await lookup()).length, targets);
    console.log(`${mode}: themes, local settings, search and Google account routing in the same tab verified.`);
  }
  assert.deepEqual(errors, []);
} finally {
  socket.close();
  if (fixture.listening) { fixture.closeAllConnections(); fixture.close(); }
}
