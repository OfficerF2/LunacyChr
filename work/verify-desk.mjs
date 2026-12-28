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



const js=expr=>evaluate("(()=>{const q=s=>document.querySelector(s);"+expr+"})()");
const click=sel=>js("q("+JSON.stringify(sel)+").click()");
const snap=async name=>{
  await delay(350);
  const shot=await cdp('Page.captureScreenshot',{format:'png'});
  await writeFile('work/screens/desk-'+name+'-'+mode+'.png',Buffer.from(shot.data,'base64'));
};
const view=(width,height)=>cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
try{
 await cdp("Runtime.enable");await delay(600);
 console.log('Init',errors);
 await waitFor(()=>js("return !!q('#desk-edit') && !!q('#month-title')?.textContent"),"init");
 await view(1366,990);
 for(const theme of ['shrine','cosmos','sea']){
   await click('.wallpaper.'+theme);
   await waitFor(()=>js("return q('html').dataset.theme==='"+theme+"'"),theme);
   await delay(200);
   assert.ok(await js("return (q('.hero-art')?getComputedStyle(q('.hero-art')):getComputedStyle(q('.hero'),'::before')).backgroundImage.includes('"+theme+".jpg')"));
 }
 await click('#daily');assert.equal(await js("return q('#daily').getAttribute('aria-pressed')"),"true");
 await click('.wallpaper.shrine');
 await waitFor(()=>js("return q('html').dataset.theme==='shrine'"),'manual');
 await snap('home');
 const [a,b]=await js("return ['[data-widget=clock] .desk-grip','[data-widget=notes]'].map(s=>{const r=q(s).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})");
 await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...a,buttons:1,button:"left",clickCount:1});
 await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",...b,buttons:1,button:"left"});
 await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...b,buttons:0,button:"left",clickCount:1});
 assert.equal(await js("return q('#widgets').children[2].dataset.widget"),'clock');
 await click('#desk-edit');
 for(const k of ['tasks','calendar','sites'])await click('[data-add='+k+']');
 await js("q('#task-form input').value='Закончить рисунок';q('#task-form').requestSubmit();q('#task-list input').click();q('#site-form input').value='example.org';q('#site-form').requestSubmit()");
 assert.equal(await js("return q('#task-count').textContent"),'1 / 1');
 assert.equal(await js("return q('#site-list').children.length"),1);
 await click('#month-next');await click('#month-title');assert.ok(await js("return q('.desk-today')?.textContent"));
 await click('[data-widget=focus] .desk-width');await click('[data-widget=clock] .desk-paint');
 assert.equal(await js("return q('[data-widget=focus]').dataset.span"),'2');
 await js("q('#focus-length').value='10';q('#focus-length').dispatchEvent(new Event('change'))");
 assert.equal(await js("return q('#hz-remaining').textContent"),'10:00');
 await view(1024,840);await js("q('#desk-edit').scrollIntoView({block:'start'})");await snap('edit');
 await click('#desk-edit');
 await click('#customize');await click('[data-pane=main]');
 await js("q('#hz-heading').value='Акира';q('#hz-heading').dispatchEvent(new Event('input'));q('[data-toggle=compact]').click();q('[data-toggle=seconds]').click();q('#hz-done').click()");
 assert.equal(await js("return q('.hero h1').firstChild.textContent"),'Акира');
 for(const w of [640,920,1280]){
  await view(w,760);
  console.log(w,await js("return [...document.querySelectorAll('.hz-card')].map(c=>c.scrollWidth-c.clientWidth)"));
  assert.ok(await js("return document.documentElement.scrollWidth<=innerWidth"));
 }
 if(mode==='app'){
   await js("send('panel','settings')");
   await waitFor(()=>js("return state.dialog==='settings'"),'settings');
   await click('#eco');await waitFor(()=>js("return state.prefs.Eco&&q('html').dataset.animations==='off' && q('#limit-setting').hidden"),'eco');
   await click('#eco');await waitFor(()=>js("return !state.prefs.Eco&&state.prefs.SleepSeconds===120 && q('html').dataset.animations==='on'"),'restore');
 }else{
   await cdp('Page.reload'); await delay(700);
   assert.equal(await js("return q('#widgets').children[2].dataset.widget"),'clock');
   assert.equal(await js("return q('#task-count').textContent"),'1 / 1');
   assert.equal(await js("return q('#site-list').children.length"),1);
   assert.equal(await js("return q('.hero h1').firstChild.textContent"),'Акира');
   assert.equal(await js("return q('[data-widget=focus]').dataset.span"),'2');
 }
 assert.deepEqual(errors,[]);console.log('PASS',mode);
}finally{if(mode==="file")await cdp("Browser.close").catch(()=>{});socket.close()}
