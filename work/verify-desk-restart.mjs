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


const fixture=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<title>Idle</title>OK')});
try{
 await cdp("Runtime.enable");
 await waitFor(()=>evaluate("!!document.querySelector('#task-count')&&state?.home"),'home');
 assert.equal(await evaluate("element('widgets').children[2].dataset.widget"),'clock');
 assert.equal(await evaluate("element('task-count').textContent"),'1 / 1');
 assert.equal(await evaluate("element('site-list').children.length"),1);
 assert.equal(await evaluate("element('widgets').children[0].dataset.span"),'2');
 assert.equal(await evaluate("state.prefs.Theme"),'shrine');
 console.log('Persisted after restart');
 await new Promise(resolve=>fixture.listen(29215,'127.0.0.1',resolve));
 await evaluate("send('performance','full');send('eco',true);send('go','http://127.0.0.1:29215/first')");
 await waitFor(()=>evaluate("state.web && !state.loading && state.address.endsWith('first')"),'first site');
 await evaluate("send('new');send('go','http://127.0.0.1:29215/second')");
 await waitFor(()=>evaluate("state.web && !state.loading && state.address.endsWith('second')"),'second site');
 await evaluate("send('new')");
 await waitFor(()=>evaluate("state.tabs.filter(t=>t.asleep).length===1"),'auto sleep');
 await evaluate("send('eco',false)");
 await waitFor(()=>evaluate("!state.prefs.Eco && !state.prefs.SleepSeconds && !state.tabs.some(t=>t.asleep)"),'restore');
 console.log('Eco override and auto-resume verified');
 assert.deepEqual(errors,[]);
}finally{fixture.close();socket.close()}
