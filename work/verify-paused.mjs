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
 await a.ready("state.dialog==='vpn' && state.waitingForVpn && !state.web");
 await click('vpn-button');await a.ready("state.dialog===null && !document.getElementById('status-vpn').hidden");
 await delay(400);assert.equal(requests,0);
 await click('status-vpn');await a.ready("state.dialog==='vpn'");
 await click('vpn-button');await a.ready("!state.dialog");
 assert.equal(requests,0);assert(await ui('state.waitingForVpn && !state.web'));console.log("VPN pending: panel collapses and opens, no direct navigation");
}catch(e){
 if(a)console.log(await a.run("JSON.stringify([state.error,state.address,state.loading,state.protection,state.dialog,state.downloadsOpen,state.tabs])"));
 throw e;
}finally{for(const ws of sockets)ws.close();server.closeAllConnections();server.close();secure.closeAllConnections();secure.close()}
