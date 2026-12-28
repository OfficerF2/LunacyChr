import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const profile = resolve("work/same-window-official-chrome-test");
const extensionPath = resolve("work/same-window-extracted/Hoshizora/Chrome-Edge");
const browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
  "--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging",
  `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank"
], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: true });
const incoming = browser.stdio[4];
const outgoing = browser.stdio[3];
const requests = [];
const responses = [];
const pending = new Map();
let buffer = "";
let id = 0;
let log = "";
browser.stderr.on("data", chunk => { if (log.length < 2000) log += chunk.toString(); });
incoming.setEncoding("utf8");
incoming.on("data", chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\0")) >= 0) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (message.id) {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    } else if (message.method === "Network.requestWillBeSent") requests.push(message.params.request.url);
    else if (message.method === "Network.responseReceived") responses.push(message.params.response);
  }
});

function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const messageId = ++id;
    const deadline = setTimeout(() => reject(new Error(`${method} timed out`)), 8000);
    pending.set(messageId, message => {
      clearTimeout(deadline);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
    });
    outgoing.write(JSON.stringify({ id: messageId, method, params, sessionId }) + "\0");
  });
}

try {
  const { id: extensionId } = await send("Extensions.loadUnpacked", { path: extensionPath });
  const { targetId } = await send("Target.createTarget", { url: "chrome://newtab/" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Network.enable", {}, sessionId);
  const evaluate = async expression => {
    const response = await send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result?.value;
  };

  let ready;
  for (let attempt = 0; attempt < 30 && !ready; attempt++) {
    ready = await evaluate("typeof resolveInput === 'function' && chrome.runtime?.id");
    if (!ready) await delay(180);
  }
  assert.equal(ready, extensionId);
  assert.equal(await evaluate("chrome.runtime.getManifest().chrome_url_overrides.newtab"), "index.html");
  assert.equal(await evaluate("!!(chrome.runtime.getManifest().permissions || chrome.runtime.getManifest().host_permissions)"), false);
  const initialTabs = (await send("Target.getTargets")).targetInfos.filter(tab => tab.type === "page").length;
  await evaluate("document.getElementById('google-account').click()");
  for (let attempt = 0; attempt < 30 && !requests.includes("https://myaccount.google.com/?hl=ru"); attempt++) await delay(180);
  assert(requests.includes("https://myaccount.google.com/?hl=ru"));
  const finalTabs = (await send("Target.getTargets")).targetInfos.filter(tab => tab.type === "page");
  assert.equal(finalTabs.length, initialTabs);
  assert(finalTabs.some(tab => tab.targetId === targetId));
  console.log("Installed the packaged extension in an isolated Chrome profile. Ctrl+T page override and same-tab Google account navigation verified.");
  for (let attempt = 0; attempt < 28 && !requests.some(url => url.startsWith("https://accounts.google.com/")); attempt++) await delay(180);
  const accountPage = responses.find(response => response.url.startsWith("https://accounts.google.com/") || response.url.startsWith("https://myaccount.google.com/"));
  if (accountPage) console.log(`Google web endpoint responded with HTTP ${accountPage.status}.`);
} catch (error) {
  if (log) console.error(log);
  throw error;
} finally {
  try { await send("Browser.close"); } catch { browser.kill(); }
  incoming.destroy();
  outgoing.destroy();
}
