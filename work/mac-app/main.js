"use strict";
const {app,protocol,session,BrowserWindow,BrowserView,WebContentsView,ipcMain,Menu,dialog,safeStorage,screen}=require("electron");
const fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {parse,allowed,persist,resolve,downloadOK,engines}=require("./policy");
const network=require("./network");
app.setName("LunacyChr");
const root=path.join(app.getPath("appData"),"LunacyChr");
fs.mkdirSync(root,{recursive:true});
app.setPath("userData",root);
app.setPath("sessionData",root);
if(!app.requestSingleInstanceLock()){app.quit();return}
app.enableSandbox();
app.commandLine.appendSwitch("disable-quic");
app.commandLine.appendSwitch("force-webrtc-ip-handling-policy","disable_non_proxied_udp");
protocol.registerSchemesAsPrivileged([{scheme:"lunacy",privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const UI="lunacy://app/index.html",asset=name=>path.join(__dirname,"ui",name);
const windows=new Set(),owners=new Map();
const prefs={Theme:"kyoto",SleepSeconds:0,LowMemory:true,AwakeLimit:0,Eco:false,BlockImages:false,BlockFonts:false,BlockSensors:true,Animations:true,RestoreTabs:true,SearchEngine:"google"};
prefs.LastSleepSeconds=120;
let serial=0,historyRev=0,history=[],marks=[],recent=[],restore=[],strict=false,recording=true;
let direct,tunnel,shellSession,quitting=false,locked=false,diskIssue="",timer,dirty=false;
let vpnRequired=false,processVPN,savedLink="",sub=null,connectedLink="",subRev=0,busy=false,importing=false,checking=false,checkMs=null,vpnIssue="",importError="",nextRefresh=0;
const storage=path.join(root,"profile.bin");
function readProfile(){
  try{
    if(!safeStorage.isEncryptionAvailable())throw Error();
    if(!fs.existsSync(storage))return;
    const d=JSON.parse(safeStorage.decryptString(fs.readFileSync(storage)));
    for(const k of Object.keys(prefs))if(typeof d.prefs?.[k]===typeof prefs[k])prefs[k]=d.prefs[k];
    if(prefs.SleepSeconds)prefs.LastSleepSeconds=prefs.SleepSeconds;
    strict=!!d.strict;recording=d.recording!==false;
    marks=d.marks.filter(m=>persist(m.url)).slice(0,100);
    history=d.history.filter(v=>persist(v.Url)).slice(0,1000);
    restore=prefs.RestoreTabs?d.restore.slice(0,32):[];
    savedLink=d.link||"";sub=d.sub||null;
    vpnRequired=!!d.vpnRequired && restore.some(Boolean);
    if(vpnRequired)vpnIssue="Восстановленные вкладки ждут подключения. Выбери сервер или отключи VPN.";
  }catch{locked=true;diskIssue="Нет доступа к защищённому профилю. Изменения доступны только до закрытия."}
}
function save(){
  clearTimeout(timer);
  if(locked)return;
  const tabs=[...windows].flatMap(w=>w.tabs);
  if(tabs.length)restore=tabs.slice(0,32).map(t=>!t.home&&persist(t.url)?t.url:null);
  try{
    const data={prefs,strict,recording,history,marks,restore:prefs.RestoreTabs?restore:[],link:savedLink,sub:sub?.saved?sub:null,vpnRequired};
    fs.writeFileSync(storage+".tmp",safeStorage.encryptString(JSON.stringify(data)),{mode:0o600});
    fs.renameSync(storage+".tmp",storage);dirty=false;diskIssue="";
  }catch{diskIssue="Не удалось сохранить защищённый профиль."}
}
function schedule(){dirty=true;clearTimeout(timer);timer=setTimeout(save,650)}
function broadcast(){for(const w of windows)w.render()}
function changed(){schedule();broadcast()}
function notice(t,msg){if(t){t.notice=msg;t.owner.render()}}
function record(t){
  if(!recording||t.home||!persist(t.url)||t.error||t.restoring)return;
  if(history[0]?.Url===t.url&&Date.now()-history[0].Time<30000)history.shift();
  t.visit=randomUUID();
  history.unshift({Id:t.visit,Title:t.label(),Url:t.url,Time:Date.now()});history.length=Math.min(1000,history.length);historyRev++;
  changed();
}
function verifyRequest(url){
  if(allowed(url))return true;
  return /^(data:|blob:|about:blank$|wss:)/i.test(url);
}
const webPrefs={nodeIntegration:false,nodeIntegrationInSubFrames:false,contextIsolation:true,sandbox:true,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,plugins:false,devTools:false,dragDropNavigation:false,disableDialogs:true,navigateOnDragDrop:false};
function canExpand(wc){
  const t=owners.get(wc?.id),w=t?.owner;
  return !!(w&&w.active===t&&!w.panel&&!t.home&&!t.error&&w.display===t.view&&
    !w.win.isDestroyed()&&w.win.isFocused()&&isReady()&&allowed(wc.getURL()));
}
function protect(s){
  const can=(wc,p,origin)=>!strict&&!prefs.BlockSensors&&["media","geolocation"].includes(p)&&owners.has(wc?.id)&&allowed(origin);
  s.setPermissionCheckHandler((wc,p)=>p==="fullscreen"&&canExpand(wc));
  s.setPermissionRequestHandler((wc,p,answer,details)=>{
    if(p==="fullscreen")return answer(canExpand(wc));
    const t=owners.get(wc?.id),url=details.requestingUrl||wc?.getURL();
    if(!can(wc,p,url)||!t||t.owner.active!==t||!details.isMainFrame||parse(url)?.origin!==parse(t.url)?.origin){
      if(t&&p!=="fullscreen")notice(t,"Запрос разрешения отклонён.");
      return answer(false);
    }
    const kind=p==="media"?"камеру или микрофон":"геолокацию";
    dialog.showMessageBox(t.owner.win,{type:"question",message:`Разрешить ${parse(url).hostname} использовать ${kind}?`,buttons:["Отмена","Разрешить"],defaultId:0,cancelId:0})
    .then(({response})=>answer(response===1&&!wc.isDestroyed()&&wc.getURL()===url&&can(wc,p,url))).catch(()=>answer(false));
  });
  s.setDevicePermissionHandler(()=>false);
  s.setDisplayMediaRequestHandler((request,done)=>done({}));
  s.webRequest.onBeforeRequest((d,cb)=>{
    let block=!verifyRequest(d.url)||(s===tunnel&&!processVPN?.alive())||
      (prefs.BlockImages&&d.resourceType==="image")||(prefs.BlockFonts&&d.resourceType==="font");
    if(block&&d.resourceType==="mainFrame"){
      const t=owners.get(d.webContentsId);if(t){t.error="Переход остановлен правилами защиты.";t.owner.render()}
    }
    cb({cancel:block});
  });
  s.on("will-download",(event,item,wc)=>{
    const t=owners.get(wc?.id),name=item.getFilename(),url=item.getURL().replace(/^blob:/,"");
    if(!t||t.owner.active!==t||t.owner.panel||strict||!allowed(url)||!downloadOK(name,item.getMimeType())){
      event.preventDefault();notice(t,"Сохранение файла заблокировано.");return;
    }
    const answer=dialog.showMessageBoxSync(t.owner.win,{type:"warning",message:"Сохранить файл?",detail:`${name}\nИсточник — ${parse(url).hostname}\nСодержимое не проверено.`,buttons:["Отмена","Сохранить"],defaultId:0,cancelId:0});
    if(answer!==1||strict||t.owner.active!==t){event.preventDefault();return}
    item.setSaveDialogOptions({title:"Сохранить в папку",defaultPath:path.join(app.getPath("downloads"),name)});
    item.once("done",(_,status)=>notice(t,status==="completed"?"Файл сохранён.":"Загрузка отменена или прервана."));
  });
}
function sessionUI(){
  shellSession=session.fromPartition("persist:interface");
  shellSession.setPermissionRequestHandler((wc,p,cb)=>cb(false));
  shellSession.setPermissionCheckHandler(()=>false);
  shellSession.on("will-download",e=>e.preventDefault());
  const files=new Set(fs.readdirSync(asset("")));
  shellSession.protocol.handle("lunacy",request=>{
    const u=new URL(request.url),file=u.pathname.slice(1);
    if(u.host!=="app"||!files.has(file))return new Response("",{status:404});
    const type={html:"text/html",js:"text/javascript",jpg:"image/jpeg",svg:"image/svg+xml",css:"text/css"}[file.split(".").pop()];
    return new Response(fs.readFileSync(asset(file)),{headers:{"Content-Type":type,"X-Content-Type-Options":"nosniff"}});
  });
}
const winterFx=fs.readFileSync(asset("winter-fx.js"),"utf8");
const effects=fs.readFileSync(asset("site-effects.js"),"utf8");
let fx=null;
function applyEffects(t,visible=t?.view===t?.owner?.display){
  const wc=t?.view?.webContents;
  if(!fx||!wc||wc.isDestroyed()||!allowed(wc.getURL())||parse(wc.getURL()).hostname==="accounts.google.com")return;
  const settings={...fx,snow:visible&&fx.snow&&prefs.Animations&&!prefs.Eco};
  const icon=["comet","star","sakura","flake","candy","pine","gift","snowman","mitten","kitty","pixel"].includes(fx.pointer)?fs.readFileSync(asset(fx.pointer+".svg"),"base64"):"";
  wc.executeJavaScriptInIsolatedWorld(1002,[{code:`(${effects})(${JSON.stringify(settings)},${JSON.stringify(icon)},${winterFx})`}]).catch(()=>{});
}
function isReady(){return !busy&&(!vpnRequired||processVPN?.alive())}
function dispose(t){
  const v=t.view;if(!v)return;
  if(t.owner.display===v)t.owner.hideSite();
  t.view=null;owners.delete(v.webContents.id);
  if(!v.webContents.isDestroyed())v.webContents.close({waitForBeforeUnload:false});
}
function attach(t,popup){
  if(t.view)return t.view.webContents;
  const webPreferences={...webPrefs,session:vpnRequired?tunnel:direct,backgroundThrottling:true,disableHtmlFullscreenWindowResize:true};
  // Electron passes an existing guest for window.open. Preserve its opener and POST data.
  const view=t.view=popup?new BrowserView({webContents:popup.webContents,webPreferences}):new WebContentsView({webPreferences});
  const wc=view.webContents;owners.set(wc.id,t);t.asleep=false;
  wc.setBackgroundThrottling(prefs.Eco||prefs.LowMemory||prefs.SleepSeconds>0);
  const live=()=>t.view===view&&!wc.isDestroyed();
  wc.on("enter-html-full-screen",()=>{
    if(live()&&canExpand(wc))t.owner.expand(view);
    else if(live())exitPlayer(wc);
  });
  wc.on("leave-html-full-screen",()=>{if(t.owner.player===view)t.owner.collapse(false)});
  wc.on("before-input-event",(event,key)=>{
    if(key.type==="keyDown"&&key.key==="Escape"&&t.owner.player===view){
      event.preventDefault();t.owner.collapse(true);
    }
  });
  wc.on("did-start-navigation",(_,details)=>{
    if(details.isMainFrame&&!details.isSameDocument&&t.owner.player===view)t.owner.collapse(true);
  });
  const nav=(e,url)=>{
    url=e.url||url;
    if(!live()||!isReady()||(!allowed(url)&&url!=="about:blank")){
      e.preventDefault();
      if(live())notice(t,"Переход остановлен. Нужен безопасный адрес HTTPS.");
    }
  };
  wc.on("will-navigate",nav);wc.on("will-redirect",nav);
  wc.on("will-attach-webview",e=>e.preventDefault());
  wc.on("did-start-loading",()=>{if(live()){t.loading=true;t.owner.render()}});
  wc.on("did-stop-loading",()=>{if(live()){t.loading=false;t.owner.render()}});
  wc.on("did-navigate",(_,url,status)=>{
    if(!live())return;
    if(url==="about:blank"){t.url=url;t.owner.render();return}
    if(!allowed(url))return;
    t.url=url;t.title=wc.getTitle();t.error="";t.visit=null;t.notice="";
    if(status<400)record(t);
    t.restoring=false;t.owner.render();schedule();
  });
  wc.on("did-navigate-in-page",(_,url,main)=>{
    if(live()&&main&&allowed(url)&&url!==t.url){t.url=url;t.title=wc.getTitle();record(t);t.owner.render();schedule()}
  });
  wc.on("page-title-updated",(_,title)=>{
    if(!live())return;
    t.title=title.slice(0,180);
    const v=history.find(v=>v.Id===t.visit);
    if(v&&v.Url===t.url&&Date.now()-v.Time<15000){v.Title=t.label();historyRev++;schedule()}
    t.owner.render();
  });
  wc.on("dom-ready",()=>{if(live())applyEffects(t)});
  wc.on("did-fail-load",(_,code,description,url,main)=>{
    if(!live()||!main)return;
    if(code===-3){
      if(allowed(wc.getURL()))t.url=wc.getURL();
      else if(!t.error)t.home=true;
    }else{
      t.error=code<=-200&&code>=-299?"Сертификат не прошёл проверку.":"Страница недоступна. Проверь адрес и подключение.";
    }
    t.loading=false;t.owner.render();
  });
  wc.on("render-process-gone",()=>{if(live()){t.error="Процесс страницы остановлен. Попробуй загрузить её заново.";t.owner.render()}});
  wc.on("destroyed",()=>{if(t.view===view){t.view=null;owners.delete(wc.id);t.owner.closeTab(t,false)}});
  wc.on("context-menu",(_,p)=>{
    const items=[];
    if(allowed(p.linkURL))items.push({label:"Открыть в новой вкладке",click:()=>t.owner.add(p.linkURL)},{label:"Скопировать адрес",click:()=>require("electron").clipboard.writeText(p.linkURL)});
    if(p.selectionText)items.push({label:"Скопировать",click:()=>wc.copy()});
    if(p.isEditable)items.push({label:"Вставить",click:()=>wc.paste()});
    if(items.length)Menu.buildFromTemplate(items).popup({window:t.owner.win});
  });
  wc.setWindowOpenHandler(({url})=>{
    const w=t.owner;
    if(!live()||strict||w.active!==t||w.panel||w.tabs.length>=32||!isReady()||(!allowed(url)&&url!=="about:blank")){
      notice(t,"Всплывающее окно заблокировано.");return {action:"deny"};
    }
    if(dialog.showMessageBoxSync(w.win,{type:"question",message:"Открыть новую вкладку?",detail:parse(url)?.hostname||"Пустая вкладка. Домен пока неизвестен.",buttons:["Отмена","Открыть"],defaultId:0,cancelId:0})!==1)return {action:"deny"};
    return {action:"allow",overrideBrowserWindowOptions:{webPreferences},createWindow:options=>{
      const child=w.blank();child.home=false;child.url=url;
      const contents=attach(child,options);w.select(child);return contents;
    }};
  });
  return wc;
}
function navigate(t,url){
  const w=t.owner;
  if(!isReady()){w.show("vpn");return}
  if(!parse(url)){notice(t,"Неверный адрес.");return}
  w.panel=null;t.home=false;t.url=url;t.title="";t.error="";t.notice="";t.visit=null;t.asleep=false;
  if(!allowed(url)){
    t.loading=false;t.error="Переход по HTTP остановлен. Для внешних сайтов требуется HTTPS.";w.render();return;
  }
  t.loading=true;
  const wc=attach(t);w.render();
  wc.loadURL(url).catch(()=>{});schedule();
}
function transfer(tab,to){
  const from=tab.owner;
  if(!to||to===from||!windows.has(to)||!from.tabs.includes(tab)||to.tabs.length>=32)return;
  const index=from.tabs.indexOf(tab);
  if(from.active===tab)from.hideSite();
  from.tabs.splice(index,1);
  tab.owner=to;to.tabs.push(tab);to.select(tab);
  if(!from.tabs.length)from.win.close();
  else if(from.active===tab)from.select(from.tabs[Math.min(index,from.tabs.length-1)]);
  else from.render();
  to.win.show();to.win.focus();schedule();
}
function detach(tab,beside=false,point=null){
  const w=tab.owner;
  const area=(point?screen.getDisplayNearestPoint(point):screen.getDisplayMatching(w.win.getBounds())).workArea;
  const dest=new Browser();
  if(beside&&area.width>=1200&&!w.win.isFullScreen()){
    const width=Math.floor(area.width/2);
    w.win.setBounds({...area,width});dest.win.setBounds({...area,width:area.width-width,x:area.x+width});
  }else if(point){
    const size=dest.win.getBounds();
    dest.win.setPosition(Math.max(area.x,Math.min(area.x+area.width-size.width,point.x-120)),Math.max(area.y,Math.min(area.y+area.height-size.height,point.y-40)));
  }else dest.win.center();
  if(w.tabs.length===1)w.blank();
  transfer(tab,dest);
}
function suspend(w,now=false){
  if(!prefs.SleepSeconds&&!prefs.Eco)return;
  let kept=0;
  for(const t of [...w.tabs].sort((a,b)=>b.last-a.last)){
    if(t===w.active||!t.view||t.loading||t.home||!persist(t.url)||t.view.webContents.isCurrentlyAudible())continue;
    const limit=prefs.Eco?1:prefs.AwakeLimit;
    if(!now&&(!limit||kept<limit)&&Date.now()-t.last<(prefs.Eco?45:prefs.SleepSeconds)*1000){kept++;continue}
    dispose(t);t.asleep=true;t.restoring=true;
  }
  w.render();
}
function exitPlayer(wc){
  if(!wc.isDestroyed())wc.executeJavaScriptInIsolatedWorld(1002,[{code:"if(document.fullscreenElement) document.exitFullscreen().catch(()=>{});"}]).catch(()=>{});
}
class Browser{
  constructor(){
    this.tabs=[];this.id=++serial;this.height=99;this.panel=null;this.display=null;this.ready=false;
    this.win=new BrowserWindow({width:1240,height:840,minWidth:600,minHeight:500,show:false,backgroundColor:"#100e17",
      title:"LunacyChr",webPreferences:{...webPrefs,preload:path.join(__dirname,"preload.js"),session:shellSession}});
    windows.add(this);
    const win=this.win,ui=win.webContents;
    ui.setWindowOpenHandler(()=>({action:"deny"}));
    ui.on("will-navigate",e=>e.preventDefault());
    ui.on("will-attach-webview",e=>e.preventDefault());
    win.on("resize",()=>this.fit());
    win.on("leave-full-screen",()=>{if(this.player)this.collapse(true)});
    win.on("close",()=>{if(!quitting&&windows.size===1)save()});
    win.on("closed",()=>{
      this.ready=false;this.display=null;windows.delete(this);
      for(const t of this.tabs)dispose(t);
      if(!quitting&&windows.size)schedule();
    });
    win.once("ready-to-show",()=>{if(!win.isDestroyed())win.show()});
    win.loadURL(UI).catch(()=>{if(!win.isDestroyed())dialog.showErrorBox("LunacyChr","Не удалось загрузить интерфейс.")});
  }
  blank(){
    const t={id:++serial,owner:this,url:"",home:true,loading:false,title:"",error:"",notice:"",view:null,last:Date.now(),
      label(){return this.home?"Новая вкладка":this.title||parse(this.url)?.hostname||"Вкладка"}};
    this.tabs.push(t);return t;
  }
  add(url){
    if(this.tabs.length>=32)return this.toast("Лимит окна — 32 вкладки.");
    const t=this.blank();this.select(t);
    if(url)navigate(t,url);
    else this.focusAddress();
    return t;
  }
  select(t){
    if(!t||!this.tabs.includes(t))return;
    if(this.active)this.active.last=Date.now();
    this.active=t;this.panel=null;
    if(!t.home&&!isReady()){this.show("vpn");return}
    if(!t.home&&!t.view&&!t.error&&parse(t.url))navigate(t,t.url);
    this.render();schedule();
  }
  closeTab(t,manual=true){
    if(!t||!this.tabs.includes(t))return;
    if(manual&&recording&&!t.home&&persist(t.url)){
      recent.unshift({id:t.id,name:t.label(),host:parse(t.url).hostname,url:t.url});
      recent.length=Math.min(12,recent.length);
    }
    const idx=this.tabs.indexOf(t);
    this.tabs.splice(idx,1);dispose(t);
    if(!this.tabs.length){
      if(windows.size>1){this.win.close();return}
      this.add();
    }else if(t===this.active)this.select(this.tabs[Math.min(this.tabs.length-1,idx)]);
    changed();
  }
  show(panel){this.panel=panel||null;this.render();this.win.webContents.focus()}
  focusAddress(){this.show();this.send({focusAddress:true})}
  toast(msg){this.message=msg;this.render()}
  send(data){if(this.ready&&!this.win.isDestroyed())this.win.webContents.send("model",data)}
  expand(view){
    if(this.player||this.display!==view)return;
    this.player=view;
    this.restoreWindow=!this.win.isFullScreen()&&!(process.platform==="darwin"&&this.win.isSimpleFullScreen());
    if(this.restoreWindow){
      if(process.platform==="darwin")this.win.setSimpleFullScreen(true);
      else this.win.setFullScreen(true);
    }
    this.fit();
  }
  collapse(exit){
    const view=this.player;if(!view)return;
    this.player=null;
    if(exit)exitPlayer(view.webContents);
    if(this.restoreWindow&&!this.win.isDestroyed()){
      if(process.platform==="darwin")this.win.setSimpleFullScreen(false);
      else this.win.setFullScreen(false);
    }
    this.fit();
  }
  fit(){
    if(!this.display||this.win.isDestroyed())return;
    const [width,height]=this.win.getContentSize();
    const y=this.player?0:this.height;
    this.display.setBounds({x:0,y,width,height:Math.max(1,height-y)});
  }
  hideSite(){
    if(this.player)this.collapse(true);
    if(this.display&&!this.win.isDestroyed()){
      if(fx?.snow)applyEffects(owners.get(this.display.webContents.id),false);
      if(this.display instanceof BrowserView)this.win.removeBrowserView(this.display);
      else this.win.contentView.removeChildView(this.display);
    }
    this.display=null;
  }
  render(){
    const t=this.active;
    if(!t||!this.ready||this.win.isDestroyed())return;
    const show=!t.home&&!this.panel&&!t.error&&isReady()?t.view:null;
    if(this.display!==show){
      this.hideSite();
      if(show){
        if(show instanceof BrowserView)this.win.addBrowserView(show);
        else this.win.contentView.addChildView(show);
        this.display=show;this.fit();show.webContents.focus();
        applyEffects(t);
      }
    }
    const wc=t.view?.webContents,nav=wc?.navigationHistory,u=parse(t.url);
    this.win.setTitle(windows.size>1?"LunacyChr · Окно "+this.id:"LunacyChr");
    this.send({
      windowId:this.id,active:t.id,dialog:this.panel,address:t.home?"":t.url,home:t.home,web:!!wc&&!t.home&&!t.error,
      tabs:this.tabs.map(x=>({id:x.id,name:x.label(),home:x.home,loaded:!!x.view,asleep:!!x.asleep,loading:x.loading&&!x.home,host:x.home?"":parse(x.url)?.hostname})),
      recent:recent.map(({id,name,host})=>({id,name,host})),error:t.home?null:t.error,loading:t.loading&&!t.home,
      canBack:t.home?!!wc:!!t.error||!!nav?.canGoBack(),canForward:!t.home&&!!nav?.canGoForward(),
      canBookmark:!t.home&&persist(t.url),bookmarked:!t.home&&marks.some(x=>x.url===t.url),
      history:{recording,locked:false,revision:historyRev,error:diskIssue},prefs,bookmarks:marks,vpn:vpnModel(),
      protection:{strict,runtimeVersion:process.versions.chrome,host:t.home?"":u?.hostname||"",notice:t.notice,
        httpsOffer:!!t.error&&u?.protocol==="http:"&&!allowed(t.url),file:null,popup:null},
      message:this.message||null
    });
    this.message="";
  }
  command(c){
    const a=c.action,v=c.value,t=this.active,wc=t?.view?.webContents,target=this.tabs.find(x=>x.id===v);
    if(a==="ready"){this.ready=true;this.render();if(diskIssue)this.toast(diskIssue);return}
    if(a==="layout"){if(Number.isFinite(v)){this.height=Math.max(65,Math.min(450,Math.round(v)));this.fit()}return}
    if(a==="siteEffects"){
      fx={snow:c.snow===true,snowfall:c.snowfall,snowSpeed:c.snowSpeed,pointer:c.pointer,trail:c.trail,click:c.click,quality:c.quality,color:c.color};
      for(const w of windows)applyEffects(w.active);return;
    }
    if(!t)return;
    switch(a){
      case "new":this.add();return;
      case "newWindow":new Browser().add();return;
      case "detach":if(target)detach(target,c.beside);return;
      case "dropTab":{
        if(!target||!Number.isFinite(c.x)||!Number.isFinite(c.y))return;
        const b=this.win.getContentBounds(),point={x:b.x+c.x,y:b.y+c.y};
        const other=[...windows].find(w=>{
          if(w===this||!w.win.isVisible()||w.win.isMinimized())return false;
          const r=w.win.getBounds();return point.x>=r.x&&point.y>=r.y&&point.x<r.x+r.width&&point.y<r.y+r.height;
        });
        if(other)transfer(target,other);else detach(target,false,point);return;
      }
      case "tabMenu":{
        if(!target)return;
        Menu.buildFromTemplate([{label:"Перенести в новое окно",click:()=>detach(target)},
          {label:"Разместить рядом",click:()=>detach(target,true)},
          ...[...windows].filter(w=>w!==this).map(w=>({label:`В окно ${w.id} · ${w.active?.label().slice(0,36)}`,click:()=>transfer(target,w)})),
          {type:"separator"},{label:"Закрыть вкладку",click:()=>this.closeTab(target)}]).popup({window:this.win});return;
      }
      case "moveTab":{
        const pos=this.tabs.findIndex(x=>x.id===c.target);
        if(target&&pos>=0){this.tabs.splice(this.tabs.indexOf(target),1);this.tabs.splice(pos,0,target)}break;
      }
      case "nextTab":case "previousTab":this.select(this.tabs[(this.tabs.indexOf(t)+(a==="nextTab"?1:-1)+this.tabs.length)%this.tabs.length]);return;
      case "close":this.closeTab(target);return;
      case "select":this.select(target);return;
      case "focus":this.focusAddress();return;
      case "go":{const url=resolve(v,prefs.SearchEngine);if(url)navigate(t,url);else this.toast("Проверь адрес сайта.");return}
      case "tryHttps":{const u=parse(t.url);if(u){u.protocol="https:";u.port="";navigate(t,u.href)}return}
      case "home":t.home=true;this.panel=null;this.win.webContents.focus();break;
      case "back":
        if(t.home&&wc){t.home=false;this.panel=null}
        else if(wc?.navigationHistory.canGoBack()){t.error="";wc.navigationHistory.goBack()}
        else if(t.error)t.home=true;
        break;
      case "forward":if(wc?.navigationHistory.canGoForward())wc.navigationHistory.goForward();return;
      case "reload":if(t.home)return;if(t.error||!wc)navigate(t,t.url);else if(t.loading)wc.stop();else wc.reload();return;
      case "panel":if(!v||["profile","settings","security","bookmarks","vpn","finder","history"].includes(v))this.show(v);return;
      case "reopen":{
        const i=v?recent.findIndex(x=>x.id===v):0;
        if(!recent[i]||this.tabs.length>=32)return this.toast("Нет доступной вкладки для восстановления.");
        this.add(recent.splice(i,1)[0].url);break;
      }
      case "bookmark":{
        if(t.home||!persist(t.url))return;
        const idx=marks.findIndex(x=>x.url===t.url);
        if(idx!==-1)marks.splice(idx,1);
        else if(marks.length<100)marks.unshift({title:t.label(),url:t.url});
        break;
      }
      case "deleteBookmark":marks=marks.filter(x=>x.url!==v);break;
      case "dismissNotice":t.notice="";this.render();return;
      case "visits":if(this.panel==="history")this.send({visitList:history,revision:historyRev});return;
      case "deleteVisit":case "clearVisits":{
        if(this.panel!=="history")return;
        const url=history.find(x=>x.Id===v)?.Url;
        history=a==="clearVisits"?[]:history.filter(x=>x.Id!==v);
        recent=a==="clearVisits"?[]:recent.filter(x=>x.url!==url);
        historyRev++;save();break;
      }
      case "keepHistory":recording=!!v;if(!recording)recent=[];break;
      case "strict":strict=!!v;break;
      case "theme":if(["kyoto","aurora","cosmos","shrine","sea","winter"].includes(v))prefs.Theme=v;break;
      case "search":if(Object.hasOwn(engines,v))prefs.SearchEngine=v;break;
      case "performance":
        if(!["sleep","memory","full"].includes(v))return;
        prefs.Eco=false;prefs.LowMemory=v==="memory";prefs.SleepSeconds=v==="sleep"?prefs.LastSleepSeconds:0;break;
      case "awakeLimit":if([0,1,3,5,10].includes(+v))prefs.AwakeLimit=+v;break;
      case "sleep":
        if(Number.isInteger(v)&&v>=15&&v<=3600){
          prefs.LastSleepSeconds=prefs.SleepSeconds=v;
          this.message="Задержка сна сохранена — "+v+" сек.";
        }
        break;
      case "sleepNow":suspend(this,true);return;
      case "downloads":require("electron").shell.openPath(app.getPath("downloads"));return;
      case "sensors":case "eco":case "animations":case "fonts":case "images":case "restore":
        if(a==="animations"&&v&&prefs.Eco){prefs.Eco=false;this.message="Анимации включены. Экорежим выключен."}
        prefs[({sensors:"BlockSensors",eco:"Eco",animations:"Animations",fonts:"BlockFonts",images:"BlockImages",restore:"RestoreTabs"})[a]]=!!v;break;
      default:if(/^(vpn|sub)/.test(a))vpnCommand(c);return;
    }
    if(a==="performance"||a==="eco"||a==="animations"){
      for(const win of windows)for(const tab of win.tabs)
        tab.view?.webContents.setBackgroundThrottling(prefs.Eco||prefs.LowMemory||prefs.SleepSeconds>0);
    }
    changed();
  }
}
function vpnModel(){
  let subscription=null;
  if(sub){
    const {title,used,total,updated,hours,expires,saved,selected,skipped}=sub;
    subscription={title,used,total,updated,hours,expires,saved,selected,skipped,revision:subRev,
      active:processVPN?.alive()?sub.links.indexOf(connectedLink):-1,
      servers:sub.links.map(link=>{const {name,transport}=network.profile(link);return {name,transport}})};
  }
  return {enabled:vpnRequired,running:!!processVPN?.alive(),switching:busy,importing,checking,checkMs,verified:checkMs!=null,server:connectedLink?network.profile(connectedLink).name:"",
    error:vpnIssue,saved:!!savedLink,subscription,importError};
}
function resetPages(){
  recent=[];
  for(const w of windows)for(const t of w.tabs){dispose(t);t.loading=false;t.asleep=false;t.error="";t.notice=""}
}
function lost(){
  processVPN=null;connectedLink="";checkMs=null;vpnIssue="Прокси остановлен. Вкладки ждут подключения.";
  resetPages();for(const w of windows)w.show("vpn");
}
async function checkVPN(){
  const proc=processVPN;
  if(!proc?.alive()||checking)return;
  checking=true;checkMs=null;vpnIssue="";broadcast();
  const start=Date.now();
  try{
    const r=await tunnel.fetch("https://www.msftconnecttest.com/connecttest.txt",{signal:AbortSignal.timeout(10000),cache:"no-store",credentials:"omit",redirect:"error"});
    if(!r.ok||!(await r.text()).includes("Microsoft Connect Test"))throw Error();
    if(proc===processVPN)checkMs=Date.now()-start;
  }catch{if(proc===processVPN)vpnIssue="Проверка соединения не удалась. Прямое подключение не включено."}
  finally{checking=false;broadcast()}
}
async function vpnCommand(c){
  if(busy||importing||checking)return;
  const a=c.action;
  if(a==="vpnCheck")return checkVPN();
  if(a==="vpnForget"){savedLink="";save();broadcast();return}
  if(a==="subForget"){
    if(!sub||sub.links.includes(connectedLink))return;
    sub=null;importError="";subRev++;save();broadcast();return;
  }
  if(!["subRefresh","subConnect","vpnConnect","vpnStop"].includes(a))return;
  let link=typeof c.value==="string"?c.value.trim():"";
  if(a==="subRefresh"||a==="vpnConnect"&&/^https:\/\//i.test(link)){
    if(a==="subRefresh"&&!sub)return;
    importing=true;importError="";broadcast();
    try{
      const data=await network.subscription(a==="subRefresh"?sub.url:link);
      data.saved=!locked&&(a==="subRefresh"?sub.saved:!!c.remember);
      if(sub?.url===data.url)data.selected=Math.max(0,data.links.indexOf(sub.links[sub.selected]));
      sub=data;subRev++;nextRefresh=0;save();
    }catch{nextRefresh=Date.now()+3600000;importError="Не удалось загрузить подписку. Нужна HTTPS-ссылка с серверами VLESS (TLS или REALITY)."}
    finally{importing=false;broadcast()}
    return;
  }
  if(a==="subConnect"){
    if(!sub||subRev!==c.revision||!Number.isInteger(c.value)||!sub.links[c.value])return;
    sub.selected=c.value;link=sub.links[c.value];
  }
  if(a==="vpnConnect"&&!link)link=savedLink;
  const on=a!=="vpnStop";
  if(on)try{network.profile(link)}catch{vpnIssue="Проверь ссылку VLESS и параметры TLS или REALITY.";broadcast();return}
  busy=true;vpnRequired=on;checkMs=null;vpnIssue="";connectedLink="";
  resetPages();processVPN?.stop();processVPN=null;save();broadcast();
  try{
    await tunnel.closeAllConnections();
    if(on){
      processVPN=await network.start(link,lost);
      await tunnel.setProxy({mode:"fixed_servers",proxyRules:"http://127.0.0.1:"+processVPN.port});
      if(!processVPN?.alive())throw Error();
      connectedLink=link;
      if(a==="vpnConnect"&&c.remember&&!locked)savedLink=link;
    }
  }catch{processVPN?.stop();processVPN=null;vpnIssue="Не удалось запустить прокси. Прямое соединение не включено."}
  finally{
    busy=false;save();
    for(const w of windows){
      if(!isReady())w.show("vpn");
      else if(!w.active.home&&parse(w.active.url)){
        const panel=w.panel;navigate(w.active,w.active.url);w.show(panel);
      }else w.render();
    }
  }
  if(on)await checkVPN();
}
function menu(){
  const cmd=(label,accelerator,action,value)=>({label,accelerator,click:()=>{
    const w=[...windows].find(b=>b.win.isFocused());
    if(action==="newWindow"&&!w){new Browser().add();return}
    if(w)w.command({action,value:value==="active"?w.active.id:value});
  }});
  const m=[
    {label:"LunacyChr",submenu:[{role:"about",label:"О LunacyChr"},cmd("Настройки…","CmdOrCtrl+,","panel","settings"),{type:"separator"},{role:"hide",label:"Скрыть LunacyChr"},{role:"quit",label:"Завершить LunacyChr"}]},
    {label:"Файл",submenu:[cmd("Новая вкладка","CmdOrCtrl+T","new"),cmd("Новое окно","CmdOrCtrl+N","newWindow"),cmd("Восстановить вкладку","CmdOrCtrl+Shift+T","reopen"),cmd("Отделить вкладку","CmdOrCtrl+Shift+M","detach","active"),cmd("Закрыть вкладку","CmdOrCtrl+W","close","active"),{role:"close",label:"Закрыть окно",accelerator:"CmdOrCtrl+Shift+W"}]},
    {label:"Правка",submenu:[{role:"undo"},{role:"redo"},{type:"separator"},{role:"cut"},{role:"copy"},{role:"paste"},{role:"selectAll"}]},
    {label:"Переход",submenu:[cmd("Адресная строка","CmdOrCtrl+L","focus"),cmd("Назад","CmdOrCtrl+[","back"),cmd("Вперёд","CmdOrCtrl+]","forward"),cmd("Обновить","CmdOrCtrl+R","reload"),cmd("Закладка","CmdOrCtrl+D","bookmark"),cmd("История","CmdOrCtrl+Y","panel","history"),cmd("Поиск по вкладкам","CmdOrCtrl+Shift+A","panel","finder"),cmd("Загрузки","CmdOrCtrl+Shift+J","downloads")]},
    {role:"windowMenu",label:"Окно",submenu:[{role:"minimize"},{role:"zoom"},{role:"togglefullscreen"},cmd("Следующая вкладка","Ctrl+Tab","nextTab"),cmd("Предыдущая вкладка","Ctrl+Shift+Tab","previousTab"),{role:"front"}]}
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(m));
}
function launch(){
  const w=new Browser();
  for(const url of restore){
    const t=w.blank();
    if(persist(url)){t.url=url;t.home=false;t.restoring=true}
  }
  w.select(w.tabs[0]||w.blank());
  if(vpnRequired&&!isReady())w.show("vpn");
}
app.on("certificate-error",(event,wc,url,error,cert,cb)=>{event.preventDefault();cb(false)});
app.on("second-instance",()=>{const w=[...windows][0];if(w){w.win.show();w.win.focus()}else if(app.isReady())launch()});
app.on("window-all-closed",()=>{if(process.platform!=="darwin")app.quit()});
app.on("before-quit",()=>{quitting=true;if(app.isReady())save();processVPN?.stop()});
app.whenReady().then(async()=>{
  fs.mkdirSync(root,{recursive:true});
  readProfile();
  direct=session.fromPartition("persist:sites");tunnel=session.fromPartition("persist:tunnel");
  protect(direct);protect(tunnel);sessionUI();
  ipcMain.on("control",(event,c)=>{
    const w=[...windows].find(w=>w.win.webContents===event.sender);
    if(!w||event.senderFrame!==event.sender.mainFrame||event.senderFrame.url!==UI||!c||typeof c.action!=="string")return;
    w.command(c);
  });
  menu();launch();
  app.on("activate",()=>{if(!windows.size)launch()});
  setInterval(()=>{if(prefs.SleepSeconds||prefs.Eco)for(const w of windows)suspend(w)},5000);
  setInterval(()=>{if(sub&&Date.now()>Math.max(nextRefresh,sub.updated*1000+sub.hours*3600000))vpnCommand({action:"subRefresh"})},60000);
}).catch(err=>{console.error(err.message);dialog.showErrorBox("LunacyChr","Не удалось подготовить профиль браузера.");app.quit()});
