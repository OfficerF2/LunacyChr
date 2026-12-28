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
 if(stage!=='restart'){
  await waitFor(()=>js("return !!q('#customize')"),"studio");
  await click('#customize');
  const actual="return getComputedStyle(q('.hero h1 span')).color";
  const auto={sea:"rgb(255, 181, 132)",shrine:"rgb(114, 222, 208)",cosmos:"rgb(161, 186, 255)"};
  for(const name of ["sea","shrine","cosmos","kyoto","aurora"]){
   await click('.wallpaper.'+name);
   await waitFor(()=>js("return q('html').dataset.theme==='"+name+"'"),name);
   await click('[data-option=auto]');
   if(auto[name])assert.equal(await js(actual),auto[name]);
   const colors=[];
   for(const color of ['rose','jade','sky','lilac','amber']){
    await click('[data-option='+color+']');
    colors.push(await js(actual));
   }
   assert.equal(new Set(colors).size,5);
   assert.equal(colors[0],"rgb(255, 171, 201)");
   await js("q('#hz-color').value='#1268a0';q('#hz-color').dispatchEvent(new Event('input'))");
   assert.ok(!(colors.includes(await js(actual))));
   assert.equal(await js("return q('html').dataset.palette"),'custom');
   assert.ok(await js("return (q('.hero-art')?getComputedStyle(q('.hero-art')):getComputedStyle(q('.hero'),'::before')).backgroundImage.includes('"+name+".jpg')"));
  }
  await click('.wallpaper.sea');await click('[data-option=rose]');
  await waitFor(()=>js("return q('html').dataset.theme==='sea'"),"sea");
  assert.equal(await js(actual),"rgb(255, 171, 201)");
  await click('#hz-done');await snap('palette');
  console.log('5 wallpapers, auto and manual palettes OK');
 }
 if(mode==='file'){
  await cdp('Page.reload');await delay(600);
  assert.equal(await js("return q('html').dataset.palette"),'rose');
  assert.equal(await js("return getComputedStyle(q('.hero h1 span')).color"),"rgb(255, 171, 201)");
 }else if(stage==='first'){
  await go('/jump','/sketch');await go('/calendar');await go('/music');await go('/ignore?token=sample');await go('/sky');
  await click('#history-button');await count(4);
  await snap('history');
  await click('#history-button');
  await waitFor(()=>evaluate("state.web && !state.dialog"),"return to site");
  const target=(await lookup('Sites')).find(t=>t.url===here+'/sky');
  const ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
  await new Promise((ok,no)=>{
   ws.onmessage=e=>{if(JSON.parse(e.data).id===1)ok()};
   ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:"history.pushState({},'', '/new-route');document.title='Новая страница'"}}));
  });
  ws.close();
  await waitFor(()=>evaluate("state.address.endsWith('/new-route')"),"change SPA address");
  await click('#history-button');await count(5);
  await waitFor(()=>evaluate("cachedVisits[0].Title==='Новая страница'"),"SPA title");
  await click(".visit-row .button-icon");await count(4);
  console.log('SPA navigation and title OK');
  assert.equal(await js("return cachedVisits.some(v=>v.Url.includes('token='))"),false);
  await js("q('#history-query').value='МУЗЫКА';q('#history-query').dispatchEvent(new Event('input'))");
  assert.equal(await js("return document.querySelectorAll('.visit-row').length"),1);
  await click(".visit-row .button-icon");await count(3);
  await click('#keep-history');await waitFor(()=>evaluate("!state.history.recording"),'pause');
  await go("/paused");
  await click('#history-button');await count(3);await click('#keep-history');
  await waitFor(()=>evaluate("state.history.recording"),'record');
  await click('.visit-open');await waitFor(()=>evaluate("state.web&&!state.loading&&state.address.endsWith('/sky')"),'reopen');
  await evaluate("send('home')");await delay(400);
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyH',ctrlKey:true,bubbles:true}))");
  await count(3);
  console.log('search, delete, pause, reopen, Ctrl+H OK');
 }else{
   await waitFor(()=>evaluate("!!state?.home"),'restart');
   await click('#history-button');await count(3);
   await click('#history-clear');await click('#history-cancel');await count(3);
   await click('#history-clear');await click('#history-erase');await count(0);
   assert.equal(await js("return q('#history-empty').hidden"),false);
   console.log('restart, confirmation and clear OK');
 }
 assert.deepEqual(errors,[]);
}finally{
 if(mode==='file')await cdp('Browser.close').catch(()=>{});
 fixture.closeAllConnections();fixture.close();socket.close();
}
