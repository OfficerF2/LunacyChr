import { execFileSync } from 'node:child_process';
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

import {createServer as httpsServer} from 'node:https';
const cert=await readFile('work/protection-local.pfx');
let gotTLS=0;
const secure=httpsServer({pfx:cert},(req,res)=>{gotTLS++;res.end("Unexpected")});
const server=createServer((req,res)=>{
 if(req.url==='/go'){res.writeHead(302,{Location:"http://example.invalid/blocked"});res.end();return}
 if(req.url.startsWith('/file/')){
   const name=req.url.split('/').pop();
   res.writeHead(200,{'Content-Disposition':'attachment; filename="'+name+'"','Content-Type':name.endsWith('.apk')?'application/vnd.android.package-archive':'application/octet-stream'});
   res.end('Harmless text fixture only');return;
 }
 if(req.url==='/a')requests++;
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
 res.end('<title>Страница '+req.url+'</title><input id="edit"><a target="_blank" href="/b" id="link">Link</a><script>if(location.pathname==="/a") setTimeout(()=>window.open("/popup"),300)</script>');
});
let requests=0;
const sockets=[];
async function wait(fn,desc,ms=8500){
 const until=Date.now()+ms;let err;
 do{try{let val=await fn();if(val)return val}catch(e){err=e}await delay(100)}while(Date.now()<until)
 throw Error("not observed "+desc+" "+(err||""));
}
async function connect(target){
 const ws=new WebSocket(target.webSocketDebuggerUrl);sockets.push(ws);
 await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
 let id=0;const waiting=new Map();
 ws.onmessage=e=>{const data=JSON.parse(e.data);if(data.id)waiting.get(data.id)?.(data)};
 const cmd=(method,params={})=>new Promise((ok,no)=>{
   const n=++id,t=setTimeout(()=>no(Error("timeout "+method)),3000);
   waiting.set(n,data=>{clearTimeout(t);waiting.delete(n);if(data.error)no(Error(JSON.stringify(data.error)));else ok(data.result)});
   ws.send(JSON.stringify({id:n,method,params}));
 });
 const run=async expression=>{const out=await cmd('Runtime.evaluate',{expression,returnByValue:true});if(out.exceptionDetails)throw Error(out.exceptionDetails.exception?.description||out.exceptionDetails.text);return out.result.value};
 const ready=expr=>wait(()=>run(expr),expr);
 return {cmd,run,ready,id:target.id};
}
const shells=async()=> (await lookup()).filter(p=>p.title==='LunacyChr');
async function newShell(...others){
 const found=await wait(async()=> (await shells()).find(p=>!others.some(t=>t.id===p.id)),'new shell',16000);
 const obj=await connect(found);
 await obj.ready("typeof state==='object'&&!!state.windowId");
 return obj;
}

let a;
try{
 await new Promise(ok=>server.listen(29215,'127.0.0.1',ok));
 await new Promise(ok=>secure.listen(29216,'127.0.0.1',ok));
 a=await newShell();
 const ui=expr=>a.run(expr);
 const click=id=>ui("document.getElementById('"+id+"').click()");
 const nav=url=>ui("send('go',"+JSON.stringify(url)+")");
 const base='http://127.0.0.1:29215';
 const snap=async name=>{
   await delay(250);
   const img=await a.cmd('Page.captureScreenshot',{format:"png"});
   await writeFile('work/screens/'+name+'-app.png',Buffer.from(img.data,'base64'));
 };
 const option=async (name,enabled=true)=>{
  await ui("document.querySelector('[data-option="+name+"]').click()");
  await a.ready("state.prefs."+name+"==="+enabled);
 };
 const settings=async()=>{await ui("send('panel','settings')");await a.ready("state.dialog==='settings'")};
 if(process.argv[3]==="first"){
  await a.ready("state.tabs.length===1 && state.address.endsWith('/cold')");
  const exe=process.env.TEST_APP;
  const forward=(...args)=>execFileSync(exe,args,{env:{...process.env,HOSHIZORA_DATA_DIR:process.env.LOGIN_TEST_DIR,LUNACYCHR_CLEAN_DATA_DIR:process.env.LOGIN_TEST_DIR},timeout:7500});
  forward('file:///C:/test');forward('javascript:void(0)');forward('http://127.0.0.1:29215/x','--extra');
  assert.equal(await ui("state.tabs.length"),1);
  forward(base+'/b?x=3&y=4');
  await a.ready("state.tabs.length===2 && state.address.endsWith('/b?x=3&y=4') && state.web && !state.loading && !state.error");
  console.log("URL on startup + IPC + refused invalid schemes/arguments");
  await settings(); await snap('main-settings');
  assert(await ui("element('default-browser').offsetWidth>0 && typeof state.browserDefault.https==='boolean'"));
  for (const opt of ['HomeNewTab','SearchNewTab','KeepPinsAwake','MuteSites']) await option(opt);
  await option('ConfirmClose');await option('ConfirmClose',false);
  await click('protection');await a.ready("state.dialog==='security'");
  for (const opt of ['StrictTracking','BlockPopups','BlockExternal','DisableAutofill']) await option(opt);
  await snap('main-security');
  await click('guard-strict');await a.ready("state.protection.strict&&document.querySelector('[data-option=BlockPopups]').disabled");
  await click('guard-strict');await a.ready("!state.protection.strict && state.prefs.BlockPopups");
  await click('protection');await a.ready("!state.dialog");
  const page=await connect(await wait(async()=> (await lookup("Sites")).find(t=>t.url.endsWith('/b?x=3&y=4')),'fixture'));
  const pos=await page.run("(()=>{const r=document.getElementById('link').getBoundingClientRect();return {x:r.x+6,y:r.y+6}})()");
  for(const type of ['mousePressed','mouseReleased']) await page.cmd("Input.dispatchMouseEvent",{type,button:"left",...pos,clickCount:1});
  await a.ready("state.protection.notice?.includes('окно')&&!state.protection.popup&&state.tabs.length===2");
  await ui("document.querySelector('.toolbar-home').click()");await a.ready("state.home && state.tabs.length===3");
  await ui("element('home-search').value='http://127.0.0.1:29215/test';element('home-form').requestSubmit()");
  await a.ready("state.web && state.tabs.length===4 && state.address.endsWith('/test')&&!state.loading");
  console.log('Options, popup rejection, new home and search tabs OK');
  await delay(800);
 } else {
  assert(await ui("['StrictTracking','BlockPopups','BlockExternal','DisableAutofill','MuteSites','HomeNewTab','SearchNewTab','KeepPinsAwake'].every(k=>state.prefs[k])"));
  console.log('Options persisted OK');
 }
}catch(e){
 if(a)console.log(await a.run("JSON.stringify([state.error,state.address,state.loading,state.protection,state.dialog,state.downloadsOpen,state.tabs])"));
 throw e;
}finally{for(const ws of sockets)ws.close();server.closeAllConnections();server.close();secure.closeAllConnections();secure.close()}
