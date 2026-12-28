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


const fixture=createServer((req,res)=>{
 res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'none'; img-src data:"});
 res.end('<html><head><title>Pointer test</title></head><body><main><h1>Test</h1><a href="/two">Next</a> <input type="text"><div>Content</div></main></body></html>');
});
const here="http://127.0.0.1:29215";
let tab,idx=0;
async function connect(path){
 await waitFor(()=>evaluate("state.web&&!state.loading&&state.address.endsWith('"+path+"')"),'page '+path);
 const target=(await lookup("Sites")).find(t=>t.url===here+path);
 assert(target);tab?.close();tab=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((ok,no)=>{tab.onopen=ok;tab.onerror=no});
 await delay(350);
}
function command(method,params={}){
 return new Promise((ok,no)=>{
 const id=++idx,t=setTimeout(()=>no(Error("timeout")),6000);
 tab.onmessage=e=>{const r=JSON.parse(e.data);if(r.id===id){clearTimeout(t);ok(r.result)}};
 tab.send(JSON.stringify({id,method,params}));
 });
}
async function web(expression){const r=await command("Runtime.evaluate",{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
const click=selector=>evaluate("document.querySelector("+JSON.stringify(selector)+").click()");
const layer="!!document.querySelector('html>div[aria-hidden=true]')";
const cursor="getComputedStyle(document.querySelector('a')).cursor";
const move=(x,y)=>command('Input.dispatchMouseEvent',{type:"mouseMoved",x,y});
async function press(x,y){
 await command("Input.dispatchMouseEvent",{type:"mousePressed",x,y,button:"left",buttons:1,clickCount:1});
 await command("Input.dispatchMouseEvent",{type:"mouseReleased",x,y,button:"left",buttons:0,clickCount:1});
}
try{
 await new Promise(ok=>fixture.listen(29215,'127.0.0.1',ok));
 await cdp("Runtime.enable");await waitFor(()=>evaluate("typeof state!=='undefined'&&state?.home&&!!element('customize')"),"home");
 await click("#customize");await click("[data-pane=effects]");await click("[data-option=comet]");await click("[data-option=petals]");await click("[data-option=burst]");
 await delay(420);
 const ui=await cdp("Page.captureScreenshot",{format:"png"});
 await writeFile("work/screens/site-pointer.png",Buffer.from(ui.data,"base64"));
 await click("#hz-done");await evaluate("send('go','"+here+"/one')");await connect('/one');
 const first=await web(cursor);
 console.log('Cursor',first.slice(0,40),'layers',await web('document.adoptedStyleSheets.length'));
 assert.match(first,/data:image/);
 assert.equal(await web("getComputedStyle(document.querySelector('input')).cursor"),"text");
 await move(260,145);await move(270,150);
 assert.equal(await web(layer),true);
 assert.equal(await web("document.elementFromPoint(270,150).tagName!=='DIV'"),true);
 await waitFor(async()=>!await web(layer),'trail disappears');
 await press(255,200);
 assert.equal(await web(layer),true);
 const coords=await web("['a','input'].map(t=>{const r=document.querySelector(t).getBoundingClientRect();return [r.x+8,r.y+5]})");
 await waitFor(async()=>!await web(layer),'burst disappears');
 await move(...coords[1]);await press(...coords[1]);
 assert.equal(await web("document.activeElement.tagName"),'INPUT');
 assert.equal(await web(layer),false);
 await move(...coords[0]);await press(...coords[0]);await connect('/two');
 assert.equal(await web(cursor),first);
 console.log("trail + click + input + link + navigation passed");
 await evaluate("send('eco',true)");await delay(400);await move(310,180);await press(315,185);
 assert.equal(await web(layer),false);
 assert.equal(await web(cursor),first);
 await evaluate("send('eco',false);send('new')");
 await waitFor(()=>evaluate("state.home&&state.tabs.length===2"),"new");
 await click('#customize');await click('[data-option=star]');await click('[data-toggle=webMotion]');await click('#hz-done');
 await evaluate("send('select',state.tabs[0].id)");await delay(450);
 assert.notEqual(await web(cursor),first);
 assert.match(await web(cursor),/12 12/);
 await move(350,150);assert.equal(await web(layer),false);
 await evaluate("send('select',state.tabs[1].id)");await delay(280);
 await click('#customize');await click('[data-toggle=webPointer]');await click('[data-toggle=webMotion]');await click('#hz-done');
 await evaluate("send('select',state.tabs[0].id)");await delay(500);
 assert.doesNotMatch(await web(cursor),/data:image/);
 await move(390,190);assert.equal(await web(layer),true);
 assert.equal(await web('document.adoptedStyleSheets.length'),0);
 assert.deepEqual(errors,[]);console.log("Eco, live tab sync, independent switches passed");
}finally{tab?.close();fixture.close();socket.close()}
