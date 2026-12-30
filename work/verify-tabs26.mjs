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
 if(req.url==='/movie'){
  res.writeHead(200,{'Content-Type':'text/html'});
  res.end(`<style>button,iframe{width:160px;height:64px}video{display:block;width:300px}</style>
   <video autoplay muted playsinline></video><button id="expand">Play fullscreen</button><iframe id="embedded" allowfullscreen srcdoc="<body style='margin:0'><button style='position:fixed;inset:0;width:100vw;height:100vh' onclick='parent.changes.push([1,document.fullscreenEnabled,document.hasFocus()]);document.body.requestFullscreen().catch(e=>parent.changes.push(e.message))'>Embedded</button>"></iframe>
   <script>const v=document.querySelector('video'),c=document.createElement('canvas'),x=c.getContext('2d');v.srcObject=c.captureStream(25);setInterval(()=>{x.fillStyle='teal';x.fillRect(0,0,300,150);x.fillStyle='white';x.fillRect((Date.now()/10)%220,50,40,40)},40);
   window.changes=[];document.addEventListener("fullscreenchange",()=>changes.push(!!document.fullscreenElement));
   document.querySelector('#expand').onclick=()=>{changes.push(['click',document.fullscreenEnabled,document.hasFocus(),navigator.userActivation.isActive]);v.requestFullscreen().catch(e=>changes.push(e.message))}</script>`);return;
 }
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
 const tap=async (view,selector)=>{
  const pt=await view.run("(()=>{const n=document.querySelector("+JSON.stringify(selector)+");n.scrollIntoView({block:'center',behavior:'instant'});const r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  await delay(110);
  for(const type of ['mouseMoved','mousePressed','mouseReleased'])await view.cmd("Input.dispatchMouseEvent",{type,button:"left",...pt,clickCount:1});
 };
 const press=sel=>tap(a,sel);
 const pref=async(name,value)=>{await press('[data-option="'+name+'"]');await a.ready('state.prefs.'+name+'==='+value)};
 const settings='[data-action=panel][data-value=settings]';
 const open=async()=>{await press(settings);await a.ready("state.dialog==='settings'")};
 const tab=async id=>{await ui("send('select',"+id+")");await a.ready('state.active==='+id+'&&!state.dialog')};
 if(process.argv[3]==='restart'){
  await a.ready("state.prefs.OpenAdjacent&&state.prefs.ExternalWindow&&state.prefs.ReturnPrevious&&state.prefs.LockPins&&state.prefs.MuteBackground&&state.prefs.HomeNewTab&&state.prefs.SearchNewTab");
  console.log('Saved preferences after restart OK');
 }else{
  await nav(base+'/one');await a.ready("state.web && !state.loading && state.address.endsWith('/one')");
  const one=await ui("state.active");
  await open();await a.ready("!!element('protocol-http').textContent && !!element('protocol-https').textContent");
  await ui("document.querySelector('.default-card').scrollIntoView({block:'center'})");await snap('tab-audio');
  await a.cmd("Emulation.setDeviceMetricsOverride",{width:508,height:660,mobile:false,deviceScaleFactor:1});
  await a.ready("innerWidth===508 && document.querySelector('.toolbar-home').offsetWidth>0");
  assert(await ui("['.default-card','#tab-controls','.toolbar-home','#default-browser'].every(s=>{const el=document.querySelector(s);return el.offsetWidth>0 && el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth})"));
  await snap("compact26");
  await a.cmd("Emulation.clearDeviceMetricsOverride");await a.ready("innerWidth>508");
  await press('#check-default');await a.ready("!element('toast').hidden && state.dialog==='settings'");
  await press('#pin-current');await a.ready("state.tabs[0].pinned");
  await pref('LockPins',true);await ui("send('close',state.active)");await delay(250);
  assert(await ui("state.tabs[0].pinned && state.dialog==='settings'"));
  await press('#sound-current');await a.ready("state.tabs[0].muted&&state.tabs[0].silent");
  await press('#sound-current');await a.ready("!state.tabs[0].muted&&!state.tabs[0].silent");
  await pref('MuteBackground',true);await pref('OpenAdjacent',true);await pref('ReturnPrevious',true);
  await pref('HomeNewTab',true);await pref('SearchNewTab',true);await pref('ExternalWindow',true);
  await press('#copy-current');await a.ready("state.tabs.length===2 && !state.dialog && state.web && !state.loading && state.tabs[0].silent&&!state.tabs[1].silent&&state.address.endsWith('/one')");
  const two=await ui("state.active");
  await press(".current .tab-sound");await a.ready("state.tabs[1].muted&&state.tabs[1].silent");
  await press(".current .tab-sound");await a.ready("!state.tabs[1].muted&&!state.tabs[1].silent");
  console.log('Pin protection, duplicate, global and per-tab mute OK');
  await press(".toolbar-home");await a.ready("state.home&&state.tabs.length===3");
  const third=await ui("state.active");
  await ui("document.querySelector('.shortcuts button[data-action=go]').dataset.value='"+base+"/quick'");
  await press(".shortcuts button[data-action=go]");await a.ready("state.tabs.length===4 && state.web && !state.loading && state.address.endsWith('/quick')");
  const fourth=await ui("state.active");
  await tab(one);await a.ready("!state.tabs[0].silent && state.tabs[3].silent");
  await press('.add-tab');await a.ready('state.tabs.length===5&&state.tabs[1].id===state.active');
  await tab(fourth);await tab(two);await ui("send('close',state.active)");await a.ready('state.active==='+fourth);
  console.log("Home, quick links, adjacent and most recent tabs OK");
  await open();await pref("MuteSites",true);
  await a.ready("state.tabs.every(t=>!t.loaded||t.silent)");
  await press(".current .tab-sound");await a.ready("document.activeElement?.dataset.option==='MuteSites'");
  await press("#sound-current");await a.ready("!state.prefs.MuteSites&&state.tabs.find(t=>t.id===state.active).silent===false");
  await ui("document.querySelector('#tab-controls').scrollIntoView({block:'center'})");await snap("tab-controls");
  if(process.env.TEST_APP){
    execFileSync(process.env.TEST_APP,[base+'/outside'],{env:{...process.env,HOSHIZORA_DATA_DIR:process.env.LOGIN_TEST_DIR,LUNACYCHR_CLEAN_DATA_DIR:process.env.LOGIN_TEST_DIR},timeout:8000});
    const second=await newShell(a);await second.ready("state.web&&state.address.endsWith('/outside')&&!state.loading");
    assert.equal(await ui('state.tabs.length'),4);
    await second.run("send('close',state.active)");await wait(async()=> (await shells()).length===1,"window closed");
    console.log("External links routed to separate window OK");
  }
  await delay(800);
 }
}catch(e){
 if(a)console.log(await a.run("JSON.stringify([state.error,state.address,state.loading,state.protection,state.dialog,state.fullscreen,state.prefs,state.tabs])"));
 throw e;
}finally{for(const ws of sockets)ws.close();server.closeAllConnections();server.close();secure.closeAllConnections();secure.close()}
