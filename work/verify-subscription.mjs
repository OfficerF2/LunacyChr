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

import { createServer as tcpServer } from "node:net";
const id = "721cf934-a113-45ab-88dd-3428f71c6aa3";
const link = "vless://" + id + "@127.0.0.1:29318?security=none&type=tcp#demo";
const urls = [];
const local = createServer((req,res)=>{
  urls.push([req.headers.host,req.url]);
  if(req.url === "/connecttest.txt") {
    res.writeHead(200, {"Content-Type":"text/plain", "Connection":"close"});
    res.end("Microsoft Connect Test");
  } else {
    res.writeHead(200, {"Content-Type":"text/html","Cache-Control":"no-store"});
    res.end("<title>VLESS delivered</title>OK");
  }
});
const clients = new Set();
const server = tcpServer(socket=>{
  clients.add(socket);
  socket.on("close",()=>clients.delete(socket));
  socket.on("error",()=>{});
  let packet = Buffer.alloc(0);
  function header(chunk) {
    packet = Buffer.concat([packet,chunk]);
    if(packet.length<23) return;
    const offset=18+packet[17];
    if(packet.length<offset+5) return;
    if(packet[0]!==0 || !packet.subarray(1,17).equals(Buffer.from(id.replaceAll("-",""),"hex")) ||
       packet[offset]!==1 || packet.readUInt16BE(offset+1)!==80 || packet[offset+3]!==2) return socket.destroy();
    const end=offset+5+packet[offset+4];
    if(packet.length<end) return;
    socket.off("data",header);
    socket.write(Buffer.from([0,0]));
    local.emit("connection",socket);
    socket.unshift(packet.subarray(end));
  }
  socket.on("data",header);
});
await new Promise(resolve=>server.listen(29318,"127.0.0.1",resolve));
function stopServer() {
  for(const client of clients) client.destroy();
  if(server.listening) server.close();
}
const wait = (exp,sec=8)=>waitFor(()=>evaluate(exp),exp,sec*1000);
try {
  await cdp("Runtime.enable");
  await wait("typeof state !== 'undefined' && state?.home");
  await evaluate("element('vpn-button').click()");
  await wait("state.dialog === 'vpn'");
  await wait("state.vpn.subscription?.servers.length === 9 && element('server-list').children.length === 9");
  await evaluate("element('home-search').value='https://connect.sigmavpn.online/access?token=sample'; element('home-form').requestSubmit()");
  await wait("element('vpn-link').value.includes('token=sample') && element('vpn-connect').textContent === 'Заменить подписку' && state.home");
  await evaluate("element('server-search').value='поль'; element('server-search').dispatchEvent(new Event('input'))");
  await wait("element('server-count').textContent === '1'");
  await evaluate("element('server-search').value=''; element('server-search').dispatchEvent(new Event('input'))");
  await evaluate("element('vpn-link').value='https://127.0.0.1/invalid';element('vpn-connect').click()");
  await wait("!!state.vpn.importError && state.vpn.subscription.servers.length === 9");
  await evaluate("element('server-list').children[0].click()");
  await wait("state.vpn.verified && state.vpn.subscription.active === 0 && !state.vpn.checking",14);
  await evaluate("element('server-list').children[1].click()");
  await wait("state.vpn.subscription.active === 1 && state.vpn.verified && !state.vpn.checking",14);
  assert.equal(await evaluate("JSON.stringify(state).includes('token=sample')"),false);
  const screenshot = await cdp("Page.captureScreenshot",{format:"png"});
  await writeFile("work/screens/subscription.png",Buffer.from(screenshot.data,"base64"));
  await evaluate("element('vpn-stop').click()");
  await wait("!state.vpn.enabled");
  await evaluate("element('subscription-delete').click(); document.querySelector('[data-action=subForget]').click()");
  await wait("!state.vpn.subscription && element('subscription').hidden");
  console.log("Subscription loaded from DPAPI, filtering, retained list after failed import, switching and deletion verified.");
  await evaluate("element('vpn-link').value='vless://invalid'; element('vpn-connect').click()");
  await wait("!!state.vpn.error && !state.vpn.enabled");
  await evaluate("element('vpn-link').value=" + JSON.stringify(link) + "; element('vpn-remember').checked = true; element('vpn-connect').click()");
  await wait("state.vpn.verified && state.vpn.running && !state.vpn.checking",14);
  assert.equal(await evaluate("element('vpn-link').value"),"");
  assert.equal(await evaluate("state.vpn.saved"),true);
  assert.equal(await evaluate("JSON.stringify(state).includes('" + id + "')"),false);
  console.log("VLESS connection OK, link hidden, Windows profile saved");
  const snap = await cdp("Page.captureScreenshot",{format:"png"});
  await writeFile("work/screens/vpn.png",Buffer.from(snap.data,"base64"));
  await evaluate("send('go','http://vless-hoshizora.test/test-page')");
  await wait("state.web && !state.loading && state.tabs[0].name === 'VLESS delivered'");
  assert(urls.some(([host,path])=>host==="vless-hoshizora.test" && path==="/test-page"));
  console.log("Built-in WebView request reached the local Xray VLESS server");
  await evaluate("send('panel','vpn')");
  await wait("state.dialog === 'vpn'");
  await evaluate("element('vpn-stop').click()");
  await wait("!state.vpn.enabled && !state.vpn.running && !element('vpn-connect').disabled");
  await evaluate("element('vpn-connect').click()");
  await wait("state.vpn.verified && !state.vpn.checking",14);
  await wait("state.web && !state.loading && state.tabs[0].name === 'VLESS delivered'");
  await evaluate("element('vpn-forget').click()");
  await wait("!state.vpn.saved");
  console.log("Disconnect, reconnect from saved link and delete OK.");
  stopServer();
  await delay(500);
  await evaluate("element('vpn-check').click()");
  await wait("state.vpn.enabled && !state.vpn.verified && !state.vpn.checking && !!state.vpn.error",14);
  console.log("Server failure detected; browser still in proxy mode.");
  assert.deepEqual(errors,[]);
} catch(err) {
  console.error(await evaluate("JSON.stringify({vpn:state.vpn,tab:state.tabs[0],error:state.error,dialog:state.dialog})"),urls,errors);
  throw err;
} finally {
  stopServer();
  socket.close();
  local.closeAllConnections();
  local.close();
}

