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
 if(process.argv[3]==='restart'){
  await a.ready("state.prefs.SleepSeconds===37 && state.prefs.AwakeLimit===3 && state.prefs.KeepPinsAwake && state.prefs.HomeNewTab && !state.prefs.Eco");
  console.log('Restored settings OK');
 }else{
 await nav(base+'/movie');await a.ready("state.web && !state.loading && state.address.endsWith('/movie')");
 const video=await connect(await wait(async()=> (await lookup("Sites")).find(t=>t.url.endsWith('/movie')),'movie'));
 await video.ready("document.querySelector('video').currentTime>0");
 const size="({width:innerWidth,height:innerHeight,w:screen.width,h:screen.height})";
 const original=await video.run(size);
 await delay(400);
 const full=async()=>{await a.ready("state.fullscreen"); await video.ready("document.fullscreenElement && Math.abs(innerWidth-screen.width)<2 && Math.abs(innerHeight-screen.height)<2");console.log('Full',await video.run(size))};
 const normal=async()=>{await a.ready("!state.fullscreen");await video.ready("!document.fullscreenElement && innerHeight==="+original.height+" && innerWidth==="+original.width);};
 console.log('Before',original);
 await tap(video,"#expand");await full();await video.run("void document.exitFullscreen()");await normal();
 await tap(video,"#expand");await full();
 await ui("send('new')");await a.ready("state.home&&!state.fullscreen");await ui("send('close',state.active)");await normal();
 await delay(1450);
 await tap(video,"#embedded");await full();await video.run("void document.exitFullscreen()");await normal();
 console.log("Video, tab switch, embedded player, bounds OK");
 await ui("send('pin',state.active)");await a.ready("state.tabs[0].pinned");
 await press('.mark');await a.ready("state.home && state.tabs.length===2");
 const settings='[data-action=panel][data-value=settings]';
 await press(settings);await a.ready("state.dialog==='settings'");
 await pref('KeepPinsAwake',true);await pref('MuteSites',true);await pref('MuteSites',false);
 await pref('SearchNewTab',true);await pref('HomeNewTab',true);await pref('ConfirmClose',true);await pref('ConfirmClose',false);
 await press('#eco');await a.ready("state.prefs.Eco");
 await press('[data-value=memory]');await a.ready("!state.prefs.Eco && !state.prefs.SleepSeconds && state.prefs.LowMemory");
 await press('[data-value=full]');await a.ready("!state.prefs.LowMemory && !state.prefs.SleepSeconds");
 await press('#eco');await a.ready("state.prefs.Eco");await press('#animations');await a.ready("!state.prefs.Eco&&state.prefs.Animations");
 await press('[data-value=sleep]');await a.ready("state.prefs.SleepSeconds===120");
 await ui("element('sleep-seconds').value=37");await press('#sleep-form button');await a.ready("state.prefs.SleepSeconds===37");
 await ui("element('awake-limit').value='3';element('awake-limit').dispatchEvent(new Event('change',{bubbles:true}))");await a.ready("state.prefs.AwakeLimit===3");
 await press('[data-value=full]');await a.ready("!state.prefs.SleepSeconds");await press('[data-value=sleep]');await a.ready("state.prefs.SleepSeconds===37");
 await a.ready("element('sleep-now').disabled && !element('sleep-hint').hidden");
 await pref('KeepPinsAwake',false);
 await a.ready("!element('sleep-now').disabled");await press('#sleep-now');await a.ready("state.tabs[0].asleep");
 await pref('KeepPinsAwake',true);await a.ready("!state.tabs[0].asleep");
 for(const [id,key] of [['block-images','BlockImages'],['block-fonts','BlockFonts'],['animations','Animations'],['restore-tabs','RestoreTabs']]){
  const before=await ui("state.prefs."+key);await press('#'+id);await a.ready('state.prefs.'+key+'!=='+before);await press('#'+id);await a.ready('state.prefs.'+key+'==='+before)
 }
 await ui("element('eco').scrollIntoView({block:'center'})");await snap('fixed-settings');
 console.log('Pin wake, sleep, all modes, timers, tabs, visual settings OK');await delay(600);
 }
}catch(e){
 if(a)console.log(await a.run("JSON.stringify([state.error,state.address,state.loading,state.protection,state.dialog,state.fullscreen,state.prefs,state.tabs])"));
 throw e;
}finally{for(const ws of sockets)ws.close();server.closeAllConnections();server.close();secure.closeAllConnections();secure.close()}
