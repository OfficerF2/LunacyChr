function hoshizoraPointer(config,asset,winterFx){
  "use strict";
  if(window!==window.top||!/^https?:$/.test(location.protocol)||
     location.hostname.replace(/\.$/,"")==="accounts.google.com"||!document.documentElement)return;
  // Replacing a setting removes the old handlers and their styles in this document.
  const key=Symbol.for("hoshizora.pointer.v1");
  if(typeof window[key]==="function")window[key]();
  const motion=config.click!=="none"||config.trail!=="none";
  if(!asset&&!motion&&!config.snow)return;
  let sheet,layer,shadow,previous=0,x0,y0;
  const abort=new AbortController(),dots=new Map();
  const options={passive:true,capture:true,signal:abort.signal};
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const clear=()=>{
    for(const [dot,animation] of dots){animation.cancel();dot.remove()}
    dots.clear();
    layer?.remove();layer=shadow=null;
  };
  window[key]=()=>{
    abort.abort();clear();
    if(sheet)document.adoptedStyleSheets=document.adoptedStyleSheets.filter(item=>item!==sheet);
    delete window[key];
  };
  if(asset){
    try{
      const cursor=`url("data:image/svg+xml;base64,${asset}") ${config.pointer==="star"?"12 12":"2 2"}`;
      sheet=new CSSStyleSheet();
      sheet.replaceSync(`
        html,body,body :where(div,main,aside,span,article,section,header,footer,nav,ul,li,img,p,svg,video,h1,h2,h3,h4,h5,h6,table,td,figure){cursor:${cursor},auto}
        :is(a[href],button,label,summary,select,[role="button"],[role="link"],input[type="submit"],input[type="button"],input[type="checkbox"],input[type="radio"]),
        :is(a[href],button,label,summary,[role="button"],[role="link"]) * {cursor:${cursor},pointer!important}
        textarea,input:where(:not([type]),[type="text"],[type="search"],[type="url"],[type="email"],[type="tel"],[type="number"],[type="password"]),
        [contenteditable]:not([contenteditable="false"]),[contenteditable]:not([contenteditable="false"]) *,[role="textbox"],[role="textbox"] * {cursor:text!important}
        :disabled,:disabled * {cursor:not-allowed!important}
      `);
      document.adoptedStyleSheets=[...document.adoptedStyleSheets,sheet];
    }catch{sheet=null}
  }
  // Snow has its own layer. Finishing a pointer animation must not remove it.
  if(config.snow){
    let snow;
    const screen=matchMedia("screen");
    function removeSnow(){
      snow?.remove();
      snow=null;
    }
    function syncSnow(){
      if(document.hidden||document.fullscreenElement||document.pointerLockElement||reduce.matches||!screen.matches){
        removeSnow();
        return;
      }
      if(snow?.isConnected)return;
      snow=document.createElement("div");
      snow.setAttribute("aria-hidden","true");
      snow.setAttribute("inert","");
      snow.style.cssText="all:initial!important;pointer-events:none!important;position:fixed!important;inset:0!important;z-index:2147483646!important;overflow:hidden!important;display:block!important;contain:strict!important;user-select:none!important;";
      const root=snow.attachShadow({mode:"closed"});
      // Two repeating textures, no network requests or per-frame JS.
      const pattern=[[6,21,1.5],[21,64,1],[39,8,1],[52,47,2],[73,22,1],[84,80,1.5],[41,92,1],[96,50,1.4],[27,34,2],[62,75,1.4],[4,87,1.8],[93,4,1.2]];
      const dots=pattern.map(([x,y,r])=>
        `radial-gradient(circle at ${x}% ${y}%,#f4fcff ${r-0.4}px,#a3c6ec88 ${r}px,transparent ${r+1}px)`
      ).join(",");
      function flakes(width,height,duration,drift,opacity){
        const pane=document.createElement("div");
        pane.style.cssText=`pointer-events:none;position:absolute;inset:-${height}px -32px 0;opacity:${opacity};background-image:${dots};background-size:${width}px ${height}px;`;
        root.append(pane);
        pane.animate([{transform:"translate(0,0)"},{transform:`translate(${drift}px,${height/2}px)`},{transform:`translate(0,${height}px)`}],{duration,iterations:Infinity});
      }
      const pace=config.snowSpeed==="fast" ? 0.5 : config.snowSpeed==="slow" ? 1.6 : 1;
      const dense=config.snowfall==="heavy";
      flakes(dense?265:390,dense?190:260,15000*pace,24,.68);
      if(config.quality!=="eco"&&config.snowfall!=="light")flakes(dense?360:480,340,11000*pace,-28,.5);
      document.documentElement.append(snow);
    }
    for(const name of ["visibilitychange","fullscreenchange","pointerlockchange"])document.addEventListener(name,syncSnow,options);
    for(const query of [reduce,screen])query.addEventListener("change",syncSnow,options);
    window.addEventListener("pagehide",removeSnow,options);
    window.addEventListener("pageshow",syncSnow,options);
    abort.signal.addEventListener("abort",removeSnow,{once:true});
    syncSnow();
  }
  if(!motion)return;
  const [interval,limit,rays,life]=config.quality==="eco"?[75,10,5,350]:config.quality==="lush"?[18,55,14,780]:[33,25,9,550];
  const color=config.color;
  const paint={
    stars:`background:linear-gradient(145deg,#fff 10%,${color} 80%);clip-path:polygon(50% 0,62% 36%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 36%)`,
    petals:"border-radius:90% 12% 90% 22%;background:linear-gradient(135deg,#fff0ef,#ff88b2 74%)",
    neon:`border-radius:50%;background:white;box-shadow:0 0 3px 1px ${color},0 0 11px 3px ${color}`,
    wave:`border-radius:50%;border:2px solid ${color};box-shadow:inset 0 0 9px ${color}`
  };
  function fleck(kind,x,y,dx,dy,size,angle,ms,design){
    if(!layer?.isConnected){
      clear();
      layer=document.createElement("div");
      layer.setAttribute("aria-hidden","true");
      layer.style.cssText="all:initial!important;pointer-events:none!important;position:fixed!important;inset:0!important;z-index:2147483647!important;overflow:hidden!important;display:block!important;contain:strict!important;user-select:none!important;";
      shadow=layer.attachShadow({mode:"closed"});
      (document.fullscreenElement||document.documentElement).append(layer);
    }
    if(dots.size>=limit){
      const first=dots.keys().next().value;
      dots.get(first).cancel();first.remove();dots.delete(first);
    }
    const dot=document.createElement("i");
    dot.style.cssText=`pointer-events:none;position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${size}px;height:${size}px;${design?.style||paint[kind]}`;
    shadow.append(dot);
    const wave=kind==="wave",spin=kind==="stars"?105:kind==="petals"?215:0;
    const animation=dot.animate(design?.frames||[
      {transform:`translate(-50%,-50%) rotate(${angle}deg) scale(${wave ? .1 : 1})`,opacity:1},
      {transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) rotate(${angle+spin}deg) scale(${wave ? 1 : .16})`,opacity:0}
    ],{duration:ms,easing:design?"linear":"cubic-bezier(.15,.55,.55,1)"});
    dots.set(dot,animation);
    animation.onfinish=()=>{
      dot.remove();dots.delete(dot);
      if(!dots.size)clear();
    };
  }
  function quiet(e){
    return document.hidden||document.pointerLockElement||reduce.matches||e.pointerType==="touch"||
      e.target?.closest?.('textarea,input,[contenteditable]:not([contenteditable="false"]),[role="textbox"]');
  }
  if(config.trail!=="none")window.addEventListener("pointermove",e=>{
    const now=performance.now(),x=e.clientX,y=e.clientY;
    if(e.buttons||now-previous<interval||Math.hypot(x-x0,y-y0)<5||quiet(e))return;
    x0=x;y0=y;previous=now;
    const r=Math.random();
    if(winterFx(config.trail,x,y,rays,life,fleck))return;
    if(config.trail==="neon")fleck("neon",x,y,0,0,9,0,life*.72);
    else if(config.trail==="petals")fleck("petals",x,y,45*r-20,34+r*55,9+6*r,r*160,life*1.35);
    else fleck("stars",x,y,24*r-12,9+24*r,9+11*r,40*r,life);
  },options);
  if(config.click!=="none")window.addEventListener("pointerdown",e=>{
    if(e.button!==0||quiet(e))return;
    const x=e.clientX,y=e.clientY;
    if(winterFx(config.click,x,y,rays,life,fleck))return;
    if(config.click==="wave")fleck("wave",x,y,0,0,62,0,380);
    else for(let i=0;i<rays;i++){
      const a=i*2*Math.PI/rays,d=28+Math.random()*34;
      fleck(i%2?"neon":"stars",x,y,d*Math.cos(a),d*Math.sin(a),i%2?7:14,i*24,life);
    }
  },options);
  for(const name of ["visibilitychange","fullscreenchange","pointerlockchange"])document.addEventListener(name,clear,options);
  reduce.addEventListener("change",clear,options);
  window.addEventListener("pagehide",clear,options);
}
