import { createServer } from "node:http";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import { readFile,writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
const profile=process.env.WINTER_TEST_DIR;
const mode=process.argv[2]||"app";
const file=mode==="file";
async function wait(fn,label){
  for(let i=0;i<130;i++){
    const result=await fn().catch(()=>false);
    if(result)return result;
    await delay(120);
  }
  throw Error("Timeout "+label);
}
const page=await wait(async()=>{
  const port=(await readFile(profile+(file?"":"/Interface/EBWebView")+"/DevToolsActivePort","utf8")).split(/\r?\n/)[0];
  const pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
  return pages.find(t=>t.type==="page"&&t.title.startsWith("LunacyChr"));
},"window");
async function connect(page){
  const ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
  let id=0;
  const pending=new Map();
  ws.onmessage=({data})=>{
    const msg=JSON.parse(data);
    if(msg.method==='Log.entryAdded')console.log(msg.params.entry.text.slice(0,170));
    pending.get(msg.id)?.(msg);
  };
  function cmd(method,params={}){
    return new Promise((ok,no)=>{
      const seq=++id;
      const timeout=setTimeout(()=>no(Error("Timeout "+method)),5500);
      pending.set(seq,msg=>{clearTimeout(timeout);pending.delete(seq);msg.error?no(Error(msg.error.message)):ok(msg.result)});
      ws.send(JSON.stringify({id:seq,method,params}));
    });
  }
  async function run(expr){
    const res=await cmd("Runtime.evaluate",{expression:"(q=>("+expr+"))(s=>document.querySelector(s))",returnByValue:true});
    if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description||res.exceptionDetails.text);
    return res.result.value;
  }
  const click=s=>run("q("+JSON.stringify(s)+").click()");
  const ready=expr=>wait(()=>run(expr),expr);
  async function snap(name){
    await delay(300);
    const shot=await cmd("Page.captureScreenshot",{format:"png"});
    await writeFile("outputs/"+name+".png",Buffer.from(shot.data,"base64"));
  }
  return {cmd,run,click,ready,snap,ws};
}
const {cmd,run,click,ready,snap,ws}=await connect(page);
async function verifySites(){
  assert.equal(await run("q('[data-toggle=webSnow]').checked"),false);
  const server=createServer((req,res)=>{
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'none'; img-src data:"});
    res.end("<!doctype html><title>Winter test</title><body bgcolor='#142237'><input><button>Fullscreen</button>"+"<p> </p>".repeat(100)+"</body>");
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  let site;
  try{
    const url="http://127.0.0.1:"+server.address().port+"/";
    const home=await run("state.active");
    await run("send('new')");
    await ready("state.active!=="+home);
    const id=await run("state.active");
    await run("send('go','"+url+"')");
    await ready("state.web && !state.loading && state.address==='"+url+"' && q('.winter-snow').hidden");
    const page=await wait(async()=>{
      const port=(await readFile(profile+"/Sites/EBWebView/DevToolsActivePort","utf8")).split(/\r?\n/)[0];
      return (await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(p=>p.url===url);
    },"site");
    site=await connect(page);
    const host="html>div[inert][aria-hidden=true]";
    const count="document.querySelectorAll('"+host+"').length";
    await site.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
    await delay(250);
    assert.equal(await site.run(count),0);
    const liveFx="!!q('html>div[aria-hidden=true]:not([inert])')";
    const move=()=>site.cmd("Input.dispatchMouseEvent",{type:"mouseMoved",x:376,y:145});
    await move();
    await site.ready(liveFx);
    await delay(970);
    assert.equal(await site.run(liveFx),false);
    for(const type of ["mousePressed","mouseReleased"])await site.cmd("Input.dispatchMouseEvent",{type,x:380,y:140,button:"left",clickCount:1});
    await site.ready(liveFx);
    await site.snap("web-confetti");
    await delay(1400);
    assert.equal(await site.run(liveFx),false);
    console.log("Site trail, click and cleanup OK");
    async function toggle(){
      await run("send('select',"+home+")");
      await ready("state.home");
      await click("#customize");
      await click("[data-pane=effects]");
      if(await run("q('[data-toggle=webMotion]').checked"))await click("[data-toggle=webMotion]");
      await click("[data-pane=holiday]");
      await click("[data-toggle=webSnow]");
      await click("#hz-close");
      await run("send('select',"+id+")");
      await ready("state.web && !state.home");
    }
    await toggle();
    await site.ready(count+"===1");
    await move();assert.equal(await site.run(liveFx),false);
    await site.ready("getComputedStyle(document.body).cursor.includes('data:image/svg+xml')");
    assert.equal(await site.run("getComputedStyle(q('input')).cursor"),"text");
    assert.equal(await site.run("getComputedStyle(q('"+host+"')).pointerEvents"),"none");
    await site.cmd('Log.enable');
    await site.cmd('Runtime.enable');
    await site.run("window.events=[],document.addEventListener('fullscreenchange',()=>events.push(!!document.fullscreenElement)),q('button').onclick=()=>{events.push('click');events.push(document.fullscreenEnabled,document.hasFocus(),navigator.userActivation.isActive);q('video').requestFullscreen().catch(e=>events.push(e.message))},true");
    async function press(selector){
      const [x,y]=await site.run("((r)=>[r.x+r.width/2,r.y+r.height/2])(q('"+selector+"').getBoundingClientRect())");
      for(const type of ["mouseMoved","mousePressed","mouseReleased"])await site.cmd("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:1});
    }
    await site.cmd("Page.bringToFront");
    await press("input");
    await site.cmd("Input.insertText",{text:"test"});
    assert.equal(await site.run("q('input').value"),"test");
    await site.cmd("Input.dispatchMouseEvent",{type:"mouseWheel",x:200,y:120,deltaX:0,deltaY:240});
    await site.ready("scrollY>0");
    await site.run("scrollTo(0,0)");
    await site.ready("scrollY===0");
    await site.snap("web-snow");
    await site.run("(()=>{const v=document.createElement('video');v.muted=true;v.autoplay=true;const c=document.createElement('canvas');v.srcObject=c.captureStream(10);setInterval(()=>c.getContext('2d').fillRect(0,0,300,150),100);q('button').after(v);v.play().catch(e=>events.push(e.message))})()");
    await delay(600);
    console.log("Player", await site.run("[events,q('video').currentTime,document.visibilityState,document.fullscreenEnabled]"));
    await delay(1500);
    await site.cmd("Page.bringToFront");
    await press("button");
    await delay(500);
    console.log("fullscreen status",await site.run("[window.events,!!document.fullscreenElement,"+count+",document.activeElement.tagName,document.hasFocus()]"));
    if(!await site.run("!!document.fullscreenElement"))throw Error("Video fullscreen request rejected");
    await site.ready("document.fullscreenElement && "+count+"===0");
    await ready("state.fullscreen");
    await site.run("document.exitFullscreen(),true");
    await ready("!state.fullscreen");
    await site.ready("!document.fullscreenElement && "+count+"===1");
    if(process.env.WINTER_TEST_PID)for(const fullscreen of [true,false]){
      // CDP key events only reach web content. F11 is handled by WinForms.
      execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",`
        $ErrorActionPreference='Stop'
        $p=Get-Process -Id ([int]$env:WINTER_TEST_PID)
        if($p.Name -ne 'LunacyChr' -or $p.MainWindowHandle -eq 0){throw 'Expected test window'}
        Add-Type -Namespace WinterCheck -Name Keys -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")]public static extern bool PostMessage(System.IntPtr hWnd, uint msg, int key, int flags);'
        if(![WinterCheck.Keys]::PostMessage($p.MainWindowHandle,256,122,1)){throw 'F11 failed'}
        [WinterCheck.Keys]::PostMessage($p.MainWindowHandle,257,122,1)
      `],{windowsHide:true});
      await ready("state.fullscreen==="+fullscreen);
      await site.ready(count+"==="+(fullscreen?0:1));
    }
    await run("send('eco',true)");
    await site.ready(count+"===0");
    await run("send('eco',false)");
    await site.ready(count+"===1");
    await toggle();
    await site.ready(count+"===0");
    await run("send('close',"+id+")");
    await ready("state.home");
    console.log("Site snow, independent cursor option, input, scroll, fullscreen, eco and cleanup OK");
  }finally{site?.ws.close();server.closeAllConnections();server.close()}
}
try{
  await ready("q('.winter-scene') && q('html').dataset.theme");
  await cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
  if(mode==="restart"){
    await ready("q('html').dataset.theme==='winter'&&!q('.winter-scene').hidden");
    assert.equal(await run("q('.winter-lights').hidden"),true);
    assert.equal(await run("q('html').dataset.pointer"),"gift");
    assert.equal(await run("q('[data-option=flakes]').getAttribute('aria-pressed')"),"true");
    assert.equal(await run("q('[data-option=confetti]').getAttribute('aria-pressed')"),"true");
    console.log("Restored winter theme and light preference");
  } else {
    const decorated="!q('.winter-scene').hidden&&!q('.winter-countdown').hidden&&!q('.winter-lights').hidden&&q('.winter-snow').getAnimations({subtree:true}).length===2";
    await ready(decorated);
    const [top,left,dy,dx]=await run("((r)=>[r.top,r.left,r.bottom-innerHeight,r.right-document.documentElement.clientWidth])(q('.winter-snow').getBoundingClientRect())");
    console.log("Snow edges relative to viewport",top,left,dy,dx);
    assert.ok([top,left,dy,dx].every(n=>Math.abs(n)<1));
    assert.equal(await run("getComputedStyle(q('.winter-snow')).pointerEvents"),"none");
    await snap("all-themes-"+mode);
    for(const theme of ["kyoto","aurora","sea","shrine","cosmos","winter"]){
      await click(".wallpaper."+theme);
      await ready("q('html').dataset.theme==='"+theme+"'&&"+decorated);
    }
    await run("localStorage.setItem('hz-studio-1',JSON.stringify({winter:'auto',palette:'sky'})),window.dispatchEvent(new StorageEvent('storage',{key:'hz-studio-1'}))");
    await ready("q('[data-pref=winter][data-option=always]').getAttribute('aria-pressed')==='true'&&q('html').dataset.palette==='sky'");
    await run("localStorage.setItem('hz-studio-1-photo',JSON.stringify(document.createElement('canvas').toDataURL('image/jpeg'))),window.dispatchEvent(new StorageEvent('storage',{key:'hz-studio-1-photo'}))");
    await ready("q('html').hasAttribute('data-photo')&&"+decorated);
    await click(".wallpaper.winter");
    console.log("Decorations on all six themes and custom photo OK, migration OK");
    await ready("q('html').dataset.theme==='winter'&&!q('.winter-scene').hidden");
    assert.ok(await run("q('.winter-countdown').textContent.length>0"));
    const moving="q('.winter-snow').getAnimations({subtree:true}).length";
    await ready(moving+"===2");
    console.log(await run("[innerWidth,innerHeight,q('.winter-countdown').textContent]"));
    await run("window.scrollTo(0,0)");
    await cmd("Emulation.setDeviceMetricsOverride",{width:1440,height:1010,deviceScaleFactor:1,mobile:false});
    await snap("winter-"+mode);
    await cmd("Emulation.setDeviceMetricsOverride",{width:950,height:660,deviceScaleFactor:1,mobile:false});
    await ready("!q('.winter-lights').hidden");
    await run("q('#customize').click()");
    await click("[data-pane=main]");
    await click("[data-pref=heroSize][data-option=short]");
    await click("#hz-close");
    await snap("short-"+mode);
    await click("#customize");
    await click("[data-pref=heroSize][data-option=normal]");
    await click("#hz-close");
    await cmd("Emulation.clearDeviceMetricsOverride");
    await run("window.realDate=Date, window.Date=class extends window.realDate{constructor(...a){super(...(a.length?a:[2027,0,1,0,0,0]))}},document.dispatchEvent(new Event('visibilitychange'))");
    assert.equal(await run("q('.winter-countdown').textContent"),"С Новым 2027 годом!");
    await run("window.Date=window.realDate,document.dispatchEvent(new Event('visibilitychange'))");
    await click("#customize");
    await click('[data-pane="effects"]');
    for(const shape of ["kitty","pixel","flake","candy","pine","gift","snowman","mitten"]){
      if(shape==="flake")await click("[data-pane=holiday]");
      await click("[data-pref=pointer][data-option="+shape+"]");
      assert.ok(await run("getComputedStyle(document.body).cursor.includes('"+shape+".svg')"));
      assert.ok(await run("q('[data-option="+shape+"] img').naturalWidth===32"));
    }
    await click("[data-option=flake]");
    await click("[data-option=frost]");
    await click("[data-toggle=twinkle]");
    await click("[data-pref=snowSpeed][data-option=fast]");
    await click("[data-pref=snowfall][data-option=light]");
    await ready(moving+"===1");
    assert.equal(await run("getComputedStyle(q('.winter-snow'),'::before').animationDuration"),"7s");
    await click("[data-option=heavy]");
    await ready(moving+"===2");
    await ready("getComputedStyle(q('.winter-lights')).filter!=='none' && q('.winter-lights').getAnimations().length===1");
    await run("q('#hz-greeting').value='С Новым годом!',q('#hz-greeting').dispatchEvent(new Event('input'))");
    assert.equal(await run("q('.winter-countdown').textContent"),"С Новым годом!");
    await cmd("Emulation.setDeviceMetricsOverride",{width:1440,height:1010,deviceScaleFactor:1,mobile:false});
    await click("#holiday-color");
    await ready("q('html').dataset.palette==='holly'");
    await click("#hz-close");
    await snap("holly-"+mode);
    await click("#customize");
    await click("[data-pane=view]");
    await click("[data-option=panorama]");
    await click("#hz-close");
    await ready("q('.wide-lights') && !q('.wide-lights').hidden");
    assert.ok(await run("Math.abs(q('.wide-lights').getBoundingClientRect().width-document.documentElement.clientWidth)<1"));
    await snap("panorama-"+mode);
    await run("localStorage.setItem('hz-studio-1-photo',JSON.stringify(document.createElement('canvas').toDataURL('image/jpeg'))),window.dispatchEvent(new StorageEvent('storage',{key:'hz-studio-1-photo'}))");
    await ready("q('html').hasAttribute('data-photo') && !!q('.wide-lights')");
    await run("localStorage.removeItem('hz-studio-1-photo'),window.dispatchEvent(new StorageEvent('storage',{key:'hz-studio-1-photo'}))");
    await click("#customize");
    await click("[data-pane=holiday]");
    const chooseFx=(type,name)=>click("#hz-holiday [data-pref="+type+"][data-option="+name+"]");
    for(const shape of ["flakes","fairy","tinsel","firework","blizzard","confetti"]){
      await chooseFx(["flakes","fairy","tinsel"].includes(shape)?"trail":"click",shape);
      assert.equal(await run("!!q('.hz-"+shape+"')"),true);
      assert.equal(await run("getComputedStyle(q('.hz-"+shape+"')).pointerEvents"),"none");
    }
    await chooseFx("trail","none");await chooseFx("click","none");
    await run("q('#winter-fx-preview').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
    assert.equal(await run("!!q('.hz-fleck')"),false);
    await chooseFx("trail","flakes");
    await chooseFx("click","firework");
    await delay(800);
    const [px,py]=await run("((r)=>[r.x+30,r.y+25])(q('#winter-fx-preview').getBoundingClientRect())");
    for(let i=0;i<8;i++){
      await cmd("Input.dispatchMouseEvent",{type:"mouseMoved",x:px+20*i,y:py+8*Math.sin(i)});
      await delay(40);
    }
    await cmd("Input.dispatchMouseEvent",{type:"mousePressed",x:px+235,y:py+20,button:"left",clickCount:1});
    await cmd("Input.dispatchMouseEvent",{type:"mouseReleased",x:px+235,y:py+20,button:"left",clickCount:1});
    assert.ok(await run("!!q('.hz-flakes') && !!q('.hz-firework')"));
    await delay(135);
    const shot=await cmd("Page.captureScreenshot",{format:"png"});
    await writeFile("outputs/holiday-fx-"+mode+".png",Buffer.from(shot.data,"base64"));
    await ready("!q('.hz-fleck')");
    console.log("Winter trails, clicks, preview, cleanup OK");
    await snap("holiday-"+mode);
    await click("#holiday-color");
    assert.equal(await run("q('html').dataset.palette"),"sky");
    await click("#holiday-color");
    await click("[data-pane=view]");
    await click("[data-pref=scene][data-option=classic]");
    await ready("!q('.wide-lights') && !!q('.winter-scene .winter-lights')");
    await click("[data-pane=holiday]");
    console.log("Holly palette, restore, wide garland, photo OK");
    await run("q('#hz-holiday').scrollTop=q('#hz-holiday').scrollHeight");
    await snap("decor-"+mode);
    await cmd("Emulation.clearDeviceMetricsOverride");
    await click("#holiday-reset");
    assert.equal(await run("q('html').dataset.pointer"),"auto");
    assert.equal(await run("q('html').dataset.palette"),"sky");
    assert.equal(await run("q('#hz-greeting').value"),"");
    console.log("8 pointer assets, density, lights, speed, greeting and scoped reset OK");
    for(const [key,item] of [["snow","snow"],["lights","lights"],["countdown","countdown"]]){
      await click("[data-toggle="+key+"]");
      assert.equal(await run("q('.winter-"+item+"').hidden"),true);
      await click("[data-toggle="+key+"]");
      assert.equal(await run("q('.winter-"+item+"').hidden"),false);
    }
    await click("[data-pref=winter][data-option=off]");
    assert.equal(await run("q('.winter-scene').hidden"),true);
    await click("[data-pref=winter][data-option=always]");
    await click("[data-pane=design]");
    await click("[data-option=jade]");
    assert.equal(await run("getComputedStyle(q('html')).getPropertyValue('--accent').trim()"),"#81e7c2");
    await click("[data-pref=palette][data-option=auto]");
    await click("#hz-close");
    await click(".wallpaper.aurora");
    await ready("q('html').dataset.theme==='aurora'&&!q('.winter-scene').hidden");
    await click("#customize");
    await click("[data-pane=holiday]");
    await click("[data-pref=winter][data-option=winterOnly]");
    await click("#hz-close");
    assert.equal(await run("q('.winter-scene').hidden"),true);
    await click(".wallpaper.winter");
    await ready(moving+"===2");
    await cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await ready(moving+"===0");
    await cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
    await ready(moving+"===2");
    if(file)await click("#motion");
    else await run("q('#eco').click()");
    await ready(moving+"===0");
    if(file)await click("#motion");
    else await run("q('[data-action=performance][data-value=sleep]').click()");
    await ready(moving+"===2");
    await click("#customize");
    await click("[data-pane=holiday]");
    await click("[data-option=gift]");
    await click("[data-option=flakes]");
    await click("[data-option=confetti]");
    await click("[data-toggle=lights]");
    await click("#hz-close");
    if(!file)await verifySites();
    console.log("OK",mode);
    await delay(500);
  }
}finally{
  if(file)await cmd("Browser.close").catch(()=>{});
  ws.close();
}
