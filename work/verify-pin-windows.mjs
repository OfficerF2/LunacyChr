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

const server=createServer((req,res)=>{
 if(req.url==='/a')requests++;
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
 res.end('<title>Страница '+req.url+'</title><input id="edit"><a href="/b" id="link">Link</a><script>window.marker=Math.random()</script>');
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
async function drag(win,where){
 const [x,y]=await win.run("(()=>{const r=document.querySelector('.current .tab').getBoundingClientRect();return [Math.round(r.left+25),Math.round(r.top+10)]})()");
 for(const [type,px,py] of [['mousePressed',x,y],['mouseMoved',x,y+9],['mouseMoved',...where],['mouseReleased',...where]]){
   await win.cmd('Input.dispatchMouseEvent',{type,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,x:px,y:py});
   await delay(80);
 }
}
try{
 await new Promise(ok=>server.listen(29215,'127.0.0.1',ok));
 const a=await newShell();
 await a.run("send('new')");await a.ready("state.tabs.length===2");
 await a.run("send('go','http://127.0.0.1:29215/a')");await a.ready("state.web&&!state.loading");
 const tab=await a.run('state.active');
 await a.run("send('pin',state.active)");await a.ready("state.tabs[0].pinned && state.tabs[0].id===state.active");
 const b=await connect(await wait(async()=> (await lookup("Sites")).find(t=>t.url.endsWith('/a')),'fixture'));
 const marker=await b.run("document.querySelector('#edit').value='Пример';window.marker");
 assert.equal(typeof marker,'number');
 const check=async(win)=>{
  await win.ready("state.web && !state.loading && state.active==="+tab);
  assert.equal(await b.run("document.querySelector('#edit').value"),'Пример');
  assert.equal(await b.run('window.marker'),marker);
  assert.equal(requests,1);
  assert(await win.run('state.tabs[0].pinned && state.tabs[0].id===state.active'));
 };
 await drag(a,[450,190]);
 const two=await newShell(a);
 await check(two);await a.ready('state.tabs.length===1 && state.home');
 console.log('Drag out OK: original document, form field, no reload');
 await two.run("send('bookmark')");await a.ready("state.bookmarks.length===1");
 await a.run("send('theme','sea')");await two.ready("state.prefs.Theme==='sea'");
 await a.run("send('panel','history')");await a.ready("cachedVisits.length===1");await a.run("send('panel')");
 console.log("Shared history, bookmarks and settings OK");
 const geo="({x:screenX,y:screenY,d:devicePixelRatio,w:innerWidth,h:innerHeight})";
 const geo1=await a.run(geo),geo2=await two.run(geo);
 console.log('window metrics',geo1,geo2);
 await a.ready("!state.dialog");
 const dx=geo1.x<geo2.x?125:geo1.w-125;
 await two.run("window.trace=[];for(const name of ['pointerdown','pointermove','pointerup','pointercancel','blur'])window.addEventListener(name,e=>window.trace.push([name,e.clientX,e.clientY]));");
 await drag(two,[Math.round(geo1.x-geo2.x+dx),Math.round(geo1.y-geo2.y+35)]);
 try {await wait(async()=> (await shells()).length===1,"merge",3600)}
 catch(e){console.log((await shells()).length,await a.run('state.tabs'),await two.run('[window.trace,state.tabs,state.protection]'));throw e}
 await check(a);
 console.log('Drag back OK');
 await a.run("document.querySelector('#detach').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))");
 const three=await newShell(a);
 await check(three);
 const left=await a.run(geo),right=await three.run(geo);
 assert.ok(left.x+left.w<=right.x+1 && left.y===right.y && left.w===right.w);
 console.log("Side by side OK",left,right);
 await a.run("send('close',state.active)");
 await wait(async()=> (await shells()).length===1,'source closes');
 await check(three);
 await b.run("document.querySelector('#link').click()");
 await three.ready("state.web && !state.loading && state.address.endsWith('/b') && state.canBack");
 await three.run("send('back')");await three.ready("state.web&&!state.loading&&state.address.endsWith('/a')");
 console.log('Button detach, source closed, navigation and back OK');
 await three.run("document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyN',ctrlKey:true,bubbles:true}))");
 const four=await newShell(three);
 await four.ready('state.home && state.tabs.length===1 && state.bookmarks.length===1');
 await four.run("send('close',state.active)");
 await wait(async()=> (await shells()).length===1,'close blank');
 console.log('Ctrl+N OK');
 await three.run("document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyM',ctrlKey:true,shiftKey:true,bubbles:true}))");
 const five=await newShell(three);
 await five.ready("state.web && !state.loading && state.address.endsWith('/a')");
 await three.ready("state.home && state.tabs.length===1");
 await three.run("send('close',state.active)");
 await wait(async()=> (await shells()).length===1,'last transfer');
 console.log("Ctrl+Shift+M and detach single tab OK");
}finally{
 for(const ws of sockets)ws.close();server.closeAllConnections();server.close();
}
