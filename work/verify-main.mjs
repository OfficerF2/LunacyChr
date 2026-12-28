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
 await click('protection');await a.ready("state.dialog==='security'");
 console.log("WebView2",await ui('state.protection.runtimeVersion'));
 if(process.argv[3]==='restart'){
  assert.equal(await ui('state.protection.strict'),true);
  assert.equal(await ui("state.tabs.length===2 && state.tabs[0].pinned && !state.tabs[1].pinned && state.home"),true);
  await ui("send('select',state.tabs[0].id)"); await a.ready("state.address.endsWith('/a') && state.web && !state.loading");
  console.log("strict mode, pinned site, selected home persisted"); 
 }else{
 assert.equal(await ui('state.prefs.BlockSensors'),true);
 await snap("protection");await click("protection");
 await nav('http://example.invalid/test');await a.ready("state.protection.httpsOffer && !state.web && !state.loading");
 await snap("blocked");console.log("HTTP blocked");
 await nav(base+'/go');await a.ready("state.address.endsWith('/blocked') && state.protection.httpsOffer && !state.web && !state.loading");
 console.log("HTTP redirect blocked");
 await nav('https://127.0.0.1:29216/');await a.ready("state.address.includes('29216')&&!state.loading&&!!state.error");
 assert.equal(gotTLS,0);console.log('untrusted certificate stopped',await ui('state.error'));
 await nav(base+'/a');await a.ready("state.web && !state.loading && state.address.endsWith('/a')");
 const page=await connect(await wait(async()=> (await lookup("Sites")).find(t=>t.url.endsWith('/a')),'fixture'));
 await delay(950);assert.equal(await ui('state.tabs.length'),1);
 assert.ok(await ui("state.protection.notice?.includes('окно') || state.protection.popup"));
 await click('guard-stop');await a.ready("!state.protection.popup");
 console.log('automatic popup not opened');
 const pos=await page.run("(()=>{const r=document.getElementById('link').getBoundingClientRect();return {x:r.x+6,y:r.y+6}})()");
 const clickNew=async()=>{for(const type of ['mousePressed','mouseReleased'])await page.cmd("Input.dispatchMouseEvent",{type,button:"left",...pos,clickCount:1})};
 const clicked=clickNew();
 await a.ready("state.protection.popup?.host==='127.0.0.1'&&!document.querySelector('#guard-save').disabled");
 await click("guard-save");await clicked;await a.ready("state.tabs.length===2 && state.address.endsWith('/b') && !state.loading");
 await ui("send('close',state.active)");await a.ready("state.tabs.length===1 && state.address.endsWith('/a')");
 console.log("confirmed popup OK");
 await page.run("navigator.geolocation.getCurrentPosition(()=>window.geo='ok',e=>window.geo=e.code);void 0");
 await page.ready('window.geo===1');console.log("location denied");
 const download=async filename=>{
  await ui("send('dismissNotice')");await delay(170);
  await page.run("Object.assign(document.getElementById('link'),{target:'_self',href:'/file/"+filename+"'});void 0");
  await clickNew();
 };
 await download('LunacyChr-test.exe');
 await a.ready("state.protection.file?.name==='LunacyChr-test.exe'");
 await click("guard-stop");await a.ready("!state.protection.file");
 console.log("exe prompt+cancel OK");
 console.log(await ui("JSON.stringify([state.error,state.address,state.web])"));
 await a.ready("state.web && state.address.endsWith('/a')");
 await download("LunacyChr-confirm.apk");
 await a.ready("state.protection.file?.name==='LunacyChr-confirm.apk'");
 await snap('file-guard');
 await click('guard-stop');await a.ready("!state.protection.file");
 console.log('download confirmation and cancel OK');
 if(process.env.VERIFY_SAVE){
   await download('LunacyChr-save.apk');
   await a.ready("state.protection.file&&!document.querySelector('#guard-save').disabled");
   await click('guard-save');
   await wait(async()=>await readFile(process.env.LOGIN_TEST_DIR+'/LunacyChr-save.apk','utf8')==='Harmless text fixture only','positive save');
   console.log("positive save OK");
 }
 await click('protection');await a.ready("state.dialog==='security'");
 await click('guard-strict');await a.ready("state.protection.strict");await click('protection');await a.ready("!state.dialog");
 await page.run("Object.assign(document.getElementById('link'),{target:'_blank',href:'/b'});void 0");
 await clickNew();await a.ready("state.protection.notice?.includes('окно')&&!state.protection.popup&&state.tabs.length===1");
 console.log("strict popup denied");
 await download("LunacyChr-strict.txt");await a.ready("state.protection.file?.name==='LunacyChr-strict.txt'");
 await click("guard-stop");await a.ready("!state.protection.file");
 console.log('strict download prompt+cancel');
 const tap=async id=>{const pos=await ui("(()=>{const b=document.getElementById('"+id+"').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()");
 for(const type of ['mouseMoved','mousePressed','mouseReleased'])await a.cmd("Input.dispatchMouseEvent",{type,button:"left",...pos,clickCount:1})};
 await tap('vpn-button');await a.ready("state.dialog==='vpn'");await tap('vpn-button');await a.ready("!state.dialog");
 console.log("VPN toggle OK");
 if(await ui('state.downloadsOpen')){await tap('downloads');await a.ready('!state.downloadsOpen')}
 await tap('downloads');await a.ready('state.downloadsOpen');await delay(450);await tap('downloads');await a.ready('!state.downloadsOpen');await delay(250);
 assert(!(await ui('state.downloadsOpen')));console.log("Downloads toggle OK");
 await page.run("document.getElementById('edit').value='preserved'");
 const orig=await ui("state.active");
 await ui("document.querySelector('.mark').click()");await a.ready("state.home && state.tabs.length===2");
 await ui("send('pin',state.active)");await a.ready("state.tabs[0].pinned && state.tabs[0].id===state.active && !document.querySelector('.pinned .close-tab')");
 await ui("send('moveTab',state.active)");await ui("bridge.postMessage({action:'moveTab', value:state.active, target:state.tabs[1].id})");await delay(150);assert(await ui("state.tabs[0].pinned"));
 await ui("send('pin')");await a.ready("!state.tabs[0].pinned");
 await ui("send('select',"+orig+")");await a.ready("state.web && state.address.endsWith('/a')");
 assert.equal(await page.run("document.getElementById('edit').value"),'preserved');
 await ui("document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP',ctrlKey:true,shiftKey:true}))");await a.ready("state.tabs[0].pinned && state.tabs[0].id===state.active");
 await ui("send('select',state.tabs[1].id)");await a.ready("state.home");await snap('new-main');
 assert(await ui("!element('downloads').hidden && !!element('home-downloads').offsetWidth"));
 await click('home-downloads');await a.ready("state.dialog==='transfers'");
 if(process.env.VERIFY_SAVE){
   await a.ready("state.downloads.length===1 && state.downloads[0].Status==='Completed' && element('transfer-list').textContent.includes('LunacyChr-save.apk')");
   await snap('transfers');
   await click('clear-transfers');await a.ready("!state.downloads.length");
   assert.equal(await readFile(process.env.LOGIN_TEST_DIR+'/LunacyChr-save.apk','utf8'),'Harmless text fixture only');
 }else assert(await ui("!state.downloads.length && !element('transfers-empty').hidden"));
 await click('downloads');await a.ready('!state.dialog');
 console.log('Home downloads and clear OK');
 await delay(700);
 console.log("Logo preserves DOM, pin, unpin, drag boundary, shortcut OK");
 }
}catch(e){
 if(a)console.log(await a.run("JSON.stringify([state.error,state.address,state.loading,state.protection,state.dialog,state.downloadsOpen,state.tabs])"));
 throw e;
}finally{for(const ws of sockets)ws.close();server.closeAllConnections();server.close();secure.closeAllConnections();secure.close()}
