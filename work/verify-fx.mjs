import assert from "node:assert/strict";
import {resolve} from "node:path";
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
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, userGesture:true });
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


const js = body=>evaluate("(()=>{const q=s=>document.querySelector(s);"+body+"})()");
async function shot(name){
  await delay(320);
  const snap=await cdp('Page.captureScreenshot',{format:"png"});
  await writeFile('work/screens/'+name+'-'+mode+'.png',Buffer.from(snap.data,'base64'));
}
let fonts=0;
const fixture=createServer((req,res)=>{
 if(req.url.startsWith('/font')){fonts++;res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':'text/html'});
 res.end('<title>Test</title><style>@font-face{font-family:stub;src:url(/font'+req.url+')} body{font-family:stub}</style>Test');
});
try{
 await cdp("Runtime.enable");
 await waitFor(()=>js("return !!q('#customize') && !q('.hero').closest('[hidden]')"),"studio");
 await delay(600);
 await js("q('#customize').click();q('[data-option=rose]').click();q('[data-option=comet]').click();q('[data-toggle=clock]').click()");
 assert.equal(await js("return q('[data-widget=clock]').hidden"),true);
 await js("q('[data-toggle=clock]').click()");
 if(mode==='app')await js("q('[data-option=pill]').click()");
 else await js("q('[data-option=new]').click()");
 await js("q('[data-pane=effects]').click();q('[data-option=petals]').click();q('[data-option=burst]').click();q('[data-option=lush]').click()");
 await js("q('#hz-preview').dispatchEvent(new PointerEvent('pointermove',{clientX:160,clientY:220,bubbles:true}))");
 assert.equal(await js("return !!q('.hz-petals')"),true);
 await js("q('#hz-preview').dispatchEvent(new PointerEvent('pointerdown',{clientX:310,clientY:220,bubbles:true}))");
 assert.equal(await js("return !!q('.hz-stars') && !!q('.hz-neon')"),true);
 await waitFor(()=>js("return !q('.hz-fleck')"),"particle cleanup",4000);
 await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
 await delay(250);
 assert.equal(await js("q('#hz-preview').dispatchEvent(new PointerEvent('pointerdown',{clientX:310,clientY:220,bubbles:true}));return !!q('.hz-fleck')"),false);
 await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
 await delay(250);
 await js("q('[data-option=stars]').click();q('#studio').scrollTop=0");
 for(let i=0;i<15;i++){
   await js("q('#hz-preview').dispatchEvent(new PointerEvent('pointermove',{clientX:"+(110+i*21)+",clientY:"+(160+Math.sin(i*.27)*60)+",bubbles:true}))");
   await delay(24);
 }
 await js("q('#hz-preview').dispatchEvent(new PointerEvent('pointerdown',{clientX:420,clientY:115,bubbles:true}))");
 const fx=await cdp('Page.captureScreenshot',{format:"png"});
 await writeFile('work/screens/effects-'+mode+'.png',Buffer.from(fx.data,'base64'));
 await js("q('[data-pane=main]').click();q('[data-option=center]').click();q('[data-option=short]').click();q('[data-option=mono]').click()");
 assert.equal(await js("return q('html').dataset.align"),'center');
 console.log('FX, reduced motion, cleanup and style OK');
 const {root}=await cdp('DOM.getDocument');
 const {nodeId}=await cdp('DOM.querySelector',{nodeId:root.nodeId,selector:'#hz-file'});
 await cdp('DOM.setFileInputFiles',{nodeId,files:[resolve('work/src/ui/aurora.jpg')]});
 await waitFor(()=>js("return q('html').hasAttribute('data-photo')"),"wallpaper");
 assert.equal(await js("return (q('.hero-art')?getComputedStyle(q('.hero-art')):getComputedStyle(q('.hero'),'::before')).backgroundImage.includes('data:image/jpeg')"),true);
 await js("q('#hz-clear').click()");
 await js("q('#hz-done').click();q('#hz-play').click();const n=q('textarea');n.value='Собрать плейлист на вечер';n.dispatchEvent(new Event('input'))");
 await delay(1100);
 assert.equal(await js("return q('#hz-play').textContent"),"Пауза");
 assert.match(await js("return getComputedStyle(q('#customize')).cursor"),/comet/);
 await js("q('#hz-stop').click()");
 await shot('home');
 await cdp("Emulation.setDeviceMetricsOverride",{width:650,height:536,deviceScaleFactor:1,mobile:false});
 await js("q('#customize').click()");
 assert.equal(await js("return q('#studio').scrollWidth<=q('#studio').clientWidth && document.documentElement.scrollWidth <= innerWidth"),true);
 await js("q('#hz-done').click()");
 await cdp("Emulation.clearDeviceMetricsOverride");
 if(mode==='app'){
   await js("send('new')");
   await waitFor(()=>js("return state.tabs.length===2"),"new tab");
   assert.equal(await js("return getComputedStyle(q('.tab-item')).borderTopLeftRadius"),"20px");
   const initial=await js("return state.tabs[0].id");
   const [a,b]=await js("return [...document.querySelectorAll('.tab')].map(t=>{const r=t.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})");
   await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...a,buttons:1,button:"left",clickCount:1});
   await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",...b,buttons:1,button:"left"});
   await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...b,buttons:0,button:"left",clickCount:1});
   await waitFor(()=>js("return state.tabs[1].id==="+initial),"drag tabs");
   await js("send('panel','profile')");
   await waitFor(()=>js("return state.dialog==='profile'"),"profile");
   await shot('google');
   await js("send('panel')");
   await waitFor(()=>js("return !state.dialog"),"closed profile");
   await new Promise(resolve=>fixture.listen(29215,'127.0.0.1',resolve));
   await js("send('go','http://127.0.0.1:29215/one')");
   await waitFor(()=>js("return state.web && !state.loading && state.address.endsWith('one')"),"first site");
   await waitFor(()=>fonts>0,"web font request");
   await js("send('panel','settings')");
   await waitFor(()=>js("return state.dialog==='settings'"),'settings');
   await js("q('#block-fonts').click();q('#block-sensors').click();q('#awake-limit').value='1';q('#awake-limit').dispatchEvent(new Event('change',{bubbles:true}))");
   await waitFor(()=>js("return state.prefs.BlockSensors && state.prefs.BlockFonts && state.prefs.AwakeLimit===1"),'prefs');
   const originalFonts=fonts;
   await js("send('new');send('go','http://127.0.0.1:29215/two')");
   await waitFor(()=>js("return state.web && !state.loading && state.address.endsWith('two')"),"second site");
   assert.equal(originalFonts,fonts);
   await js("send('new')");
   await waitFor(()=>js("return state.tabs.filter(t=>t.asleep).length===1"),"automatic sleep");
   await js("send('panel','settings')");
   await waitFor(()=>js("return state.dialog==='settings'"),"settings");
   await shot('perf');
   await js("q('#sleep-now').click()");
   await waitFor(()=>js("return state.tabs.filter(t=>t.asleep).length===2"),"manual sleep");
   await js("send('select',state.tabs.find(t=>t.asleep).id)");
   await waitFor(()=>js("return state.web && state.tabs.filter(t=>t.asleep).length===1"),'resume');
   console.log('Limit, sleep, resume and font blocker OK');
 }else{
   await cdp("Page.reload");
   await delay(600);
   assert.equal(await js("return q('textarea').value"),'Собрать плейлист на вечер');
   assert.equal(await js("return q('html').dataset.palette"),'rose');
   assert.equal(await js("return q('.shortcuts a').target"),'_blank');
   assert.equal(await js("return new URL(q('#google-account').href).hostname"),'accounts.google.com');
   /*
   await delay(1900);
   console.log((await lookup()).map(t=>[new URL(t.url).origin,t.title.slice(0,40)]));
   await waitFor(async()=>(await lookup()).some(t=>t.url.startsWith('https://accounts.google.com/')),"login tab",10000);
   console.log("Account tab reached Google in the dedicated test profile");
   await js("q('#query').value='example.org';q('#search').requestSubmit()");
   await waitFor(async()=>(await lookup()).some(t=>t.url.startsWith('https://example.org/')),"site tab");*/
 }
 assert.deepEqual(errors,[]);
 console.log('passed',mode);
}finally{
 if(mode==="file")await cdp("Browser.close").catch(()=>{});
 fixture.close(); socket.close();
}
