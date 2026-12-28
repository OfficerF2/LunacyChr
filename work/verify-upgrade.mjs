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
  try { page = (await lookup()).find(item => item.title.includes(process.argv[3]==="first"?"Hoshizora":"LunacyChr")); } catch {}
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


const stage=process.argv[3];
const here="http://127.0.0.1:29215";
const fixture=createServer((req,res)=>{
 if(req.url==='/jump'){res.writeHead(302,{Location:'/sketch'});res.end();return}
 const titles={'/sketch':'Альбом иллюстраций','/calendar':'Календарь событий','/sky':'Наблюдения за звёздами','/music':'Музыка для учёбы'};
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
 res.end('<title>'+(titles[req.url]||'temporary')+'</title><h1>Local test</h1>');
});
const js=expr=>evaluate("(()=>{const q=s=>document.querySelector(s);"+expr+"})()");
const click=sel=>js("q("+JSON.stringify(sel)+").click()");
const snap=async name=>{
  await delay(350);
  const shot=await cdp('Page.captureScreenshot',{format:"png"});
  await writeFile('work/screens/'+name+'-'+mode+'.png',Buffer.from(shot.data,'base64'));
};
const count=n=>waitFor(()=>js("return state.dialog==='history'&&cachedVisits.length==="+n),'visits '+n);
async function go(path,final=path){
 await evaluate("send('go',"+JSON.stringify(here+path)+")");
 await waitFor(()=>evaluate("state.web&&!state.loading&&state.address==="+JSON.stringify(here+final)),"visit "+path);
}
try{
 await cdp("Runtime.enable");
 await delay(450);
 if(mode==='app')await new Promise(ok=>fixture.listen(29215,'127.0.0.1',ok));

 if (stage==='first'){
   await click('.wallpaper.shrine');await click('#customize');await click('[data-option=jade]');await click('#hz-done');
   await go('/music');
   await evaluate("send('bookmark')");
   await waitFor(()=>evaluate("state.bookmarked"),"bookmark");
   await evaluate("send('home')");await delay(850);
 }else{
   await waitFor(()=>evaluate("state?.prefs.Theme==='shrine'"),"old theme");
   assert.equal(await js("return q('html').dataset.palette"),"jade");
   assert.equal(await evaluate('state.bookmarks[0].url'),here+'/music');
   await click('#history-button');await count(1);
   console.log("Upgrade 1.10 to 2.0: old theme, palette, bookmark and encrypted history OK");
 }
 assert.deepEqual(errors,[]);
}finally{
 fixture.closeAllConnections();fixture.close();socket.close();
}
