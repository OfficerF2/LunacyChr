import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const mode = process.argv[2];
const ports = { app: 29212, extension: 29213, file: 29214 };
const endpoint = `http://127.0.0.1:${ports[mode]}/json/list`;
const lookup = async (profile="Interface") => {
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
  if(req.url==='/go'){res.writeHead(302,{Location:'https://accounts.google.com/'});res.end();return}
  res.setHeader("Content-Type","text/html; charset=utf-8");
  if(req.url==='/child'){
    res.setHeader('Set-Cookie','demo=123; HttpOnly; SameSite=Lax; Path=/');
    res.end("<title>Child</title><script>window.opener.postMessage('done',location.origin);setTimeout(()=>window.close(),400)</script>");
  }else if(req.url==='/check'){
    res.end('<title>'+(req.headers.cookie?.includes('demo=123')?'Shared':'Failed')+'</title>');
  }else res.end(`<title>Local login</title><button onclick="window.open('/child')">Login</button><button id="blank" onclick="const win=window.open('');setTimeout(()=>win.location='/child',200)">Blank</button><script>onmessage=e=>{if(e.origin===location.origin)location.replace('/check')}</script>`);
});
async function site(url,expr){
  const pages=await lookup("Sites");
  const dest=pages.find(item=>item.url.startsWith(url))||pages.find(item=>item.title.includes('Google Аккаунты')||item.title==='Local login'||item.title==='YouTube');
  if(!dest)return null;
  const ws=new WebSocket(dest.webSocketDebuggerUrl);
  await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
  try{
    return await new Promise((ok,no)=>{
      const timer=setTimeout(()=>no(Error('timeout')),5000);
      ws.onmessage=e=>{
        const reply=JSON.parse(e.data);
        if(reply.id!==1)return;
        clearTimeout(timer);ok(reply.result?.result?.value);
      };
      ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:"location.href.startsWith("+JSON.stringify(url)+")?("+expr+"):null",returnByValue:true,userGesture:true}}));
    })
  }finally{ws.close()}
}
const here='http://127.0.0.1:29215';
const go=url=>evaluate("send('go',"+JSON.stringify(url)+")");
const meta=()=>evaluate("({origin:state.address?.split('/')[2],tabs:state.tabs.length,title:state.tabs.find(t=>t.id===state.active)?.name.slice(0,65),loading:state.loading,web:state.web,error:state.error})");
try{
 await cdp('Runtime.enable');
 await waitFor(()=>evaluate("typeof state!=='undefined'&&state?.home"),'shell');
 if(process.argv[3]==='youtube'){
    await evaluate("document.querySelector('.quick[data-value*=youtube]').click()");
    await waitFor(()=>evaluate("!!state.error || (state.web && state.address.startsWith('https://www.youtube.com/'))"),'YouTube opened',20000);
    let result;
    for(let i=0;i<25;i++){
      await delay(600);
      if(await evaluate("!!state.error"))break;
      result=await site("https://www.youtube.com/",`(()=>{
        const links=[...document.querySelectorAll('a[href]')];
        const a=links.find(n=>n.offsetWidth&&n.offsetHeight&&n.hostname==='accounts.google.com'&&/login|signin/i.test(n.href));
        if(!a)return false;
        a.click();return true;
      })()`).catch(()=>false);
      if(result)break;
    }
    console.log('YouTube sign-in link clicked',result,await meta());
    if(result){
      await waitFor(()=>evaluate("state.web&&state.address.startsWith('https://accounts.google.com/')"),'Google loaded',15000);
      await delay(3200);console.log('YouTube login in app',await meta());
      assert.equal(await evaluate("state.web&&state.tabs.length===1 && !state.canBookmark"),true);
    }
 }else{
    await new Promise(resolve=>fixture.listen(29215,'127.0.0.1',resolve));
    await evaluate("element('google-button').click()");
    await waitFor(()=>evaluate("state.dialog==='profile'"),'panel');
    await delay(400);
    const snap=await cdp('Page.captureScreenshot',{format:'png'});
    await writeFile('work/screens/login17.png',Buffer.from(snap.data,'base64'));
    await evaluate("element('account-signin').click()");
    await waitFor(()=>evaluate("state.web&&state.address.startsWith('https://accounts.google.com/')&&!state.loading"),'direct Google login',18000);
    await delay(1200);
    console.log("Direct Google",await meta());
    assert.equal(await evaluate("state.tabs.length===1 && !state.canBookmark && !state.dialog"),true);
    console.log("Sign up option",await site("https://accounts.google.com/","/Создать аккаунт|Create account/i.test(document.body.innerText)"));
    for(const selector of ['button','#blank']){
      await go(here+'/');
      await waitFor(()=>evaluate("state.web&&state.tabs[0].name==='Local login'&&!state.loading"),'local page');
      await waitFor(()=>site(here,"(document.querySelector('"+selector+"').click(),true)"),'click');
      await waitFor(()=>evaluate("state.tabs.length===1&&state.web&&state.tabs[0].name==='Shared'"),'popup, return, shared session '+selector);
      console.log('child with opener and shared profile',selector,'ok');
    }
    await go(here+'/go');
    await waitFor(()=>evaluate("state.web&&state.address.startsWith('https://accounts.google.com/')&&!state.loading"),'Google redirect',15000);
    await delay(1200);
    assert.equal(await evaluate("state.tabs.length===1&&!state.canBookmark"),true);
    console.log('redirect',await meta());
 }
 assert.deepEqual(errors,[]);
}finally{
 console.log(await meta().catch(()=>null));
 fixture.close();socket.close();
}
