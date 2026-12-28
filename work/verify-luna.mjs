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
   for(const color of ['rose','jade','sky','lilac','amber','ruby','lime','silver']){
    await click('[data-option='+color+']');
    colors.push(await js(actual));
   }
   assert.equal(new Set(colors).size,8);
   assert.equal(colors[0],"rgb(255, 171, 201)");
   await js("q('#hz-color').value='#1268a0';q('#hz-color').dispatchEvent(new Event('input'))");
   assert.ok(!(colors.includes(await js(actual))));
   assert.equal(await js("return q('html').dataset.palette"),'custom');
   assert.ok(await js("return (q('.hero-art')?getComputedStyle(q('.hero-art')):getComputedStyle(q('.hero'),'::before')).backgroundImage.includes('"+name+".jpg')"));
  }

  await click('#hz-done');await snap('luna-default');
  await click('.wallpaper.cosmos');
  await waitFor(()=>js("return q('html').dataset.theme==='cosmos'"),"cosmos");
  await click('#customize');
  for(const name of ['lilac','glass','wide','panorama','center'])await click('[data-option='+name+']');
  await click('[data-pref=searchWidth][data-option=wide]');
  await click('[data-pref=heroSize][data-option=short]');
  await click('[data-pref=align][data-option=center]');
  await click('#looks summary');
  await js("q('#look-name').value='Звёздный вечер'");
  await click('#look-save');await click('[data-option=lime]');
  await click('#look-list button');
  assert.equal(await js("return q('html').dataset.palette"),"lilac");
  await snap("luna-style");
  await click('[data-pane=view]');await snap('luna-view');
  assert.ok(await js("return q('#hz-done').getBoundingClientRect().bottom<=innerHeight"));
  await click('#hz-done');
  await click('#zen');
  assert.equal(await js("return getComputedStyle(q('#widgets')).display"),'none');
  await snap('luna-zen');await click('#zen');
  assert.notEqual(await js("return getComputedStyle(q('#widgets')).display"),'none');
  await snap('luna');
  assert.ok(await js("return getComputedStyle(q('main:not([hidden])'),'::before').backgroundImage.includes('cosmos.jpg')"));
  console.log('5 wallpapers, 8 palettes, custom, zen, panorama OK');
 }
 const ready=expr=>waitFor(()=>evaluate(expr),expr);
 if(mode==='file'){
  await cdp('Page.reload');await delay(600);
  assert.equal(await js("return q('html').dataset.scene"),'panorama');
 }else if(stage==='first'){
   const newTab=async()=>{await evaluate("send('new')");await ready('state.home')};
   const close=async()=>{const id=await evaluate('state.active');await evaluate("send('close',state.active)");await ready('state.active!=='+id)};
   const shortcut=async(code,shift=true)=>evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{code:'"+code+"',ctrlKey:true,shiftKey:"+shift+",bubbles:true}))");
   const finder=async()=>{await click('#find-tabs');await ready("state.dialog==='finder'")};
   await go('/jump','/sketch');await newTab();await go('/music');await newTab();await go('/sky');
   await newTab();await go('/calendar');await close();
   await newTab();await go('/skip?token=sample');await close();
   await finder();
   assert.equal(await evaluate("state.recent.length"),1);
   assert.equal(await evaluate("document.activeElement.id"),"find-query");
   await snap('luna-finder');
   await js("q('#find-query').value='МУЗЫКА';q('#find-query').dispatchEvent(new Event('input'))");
   assert.equal(await js("return q('#find-list').querySelectorAll('button').length"),1);
   await js("q('#find-query').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))");
   await ready("!state.dialog&&state.address.endsWith('/music')");
   await shortcut("Tab",false);await ready("state.address.endsWith('/sky')");
   await shortcut("Tab");await ready("state.address.endsWith('/music')");
   await shortcut("KeyA");await ready("state.dialog==='finder'");
   await click('#find-list [data-action=reopen]');await ready("!state.loading&&state.address.endsWith('/calendar')");
   await close();await shortcut("KeyT");await ready("!state.loading&&state.address.endsWith('/calendar')");
   await close();await click('#history-button');await ready("state.dialog==='history'&&cachedVisits.length>0");
   await click('#keep-history');await ready("!state.history.recording");
   await close();await finder();assert.equal(await evaluate("state.recent.length"),0);
   await click('#history-button');await ready("state.dialog==='history'");await click('#keep-history');await ready("state.history.recording");
   await evaluate("send('home')");await delay(500);
   console.log('finder, filter, enter, cycle, restore, sensitive URL, pause OK');
 }else{
   await ready("!!state");
   assert.equal(await js("return q('html').dataset.scene"),'panorama');
   await click('#customize');await click('#looks summary');
   assert.equal(await js("return q('#look-list button').textContent"),"Звёздный вечер");
   await click("#look-list button:last-child");await click("#look-list button:last-child");
   assert.equal(await js("return q('#look-list').children.length"),0);
   await click('#hz-done');
   await click('#find-tabs');await ready("state.dialog==='finder'");assert.equal(await evaluate("state.recent.length"),0);
   await click('#history-button');await ready("state.dialog==='history'&&cachedVisits.length>0");
   await click('#history-clear');await click('#history-erase');await count(0);
   console.log('restart, settings, clear OK');
 }
 assert.deepEqual(errors,[]);
}finally{
 if(mode==='file')await cdp('Browser.close').catch(()=>{});
 fixture.closeAllConnections();fixture.close();socket.close();
}
