"use strict";
window.createDashboard = function createDashboard({widgets,native,read,store,update,warning,key,changeTimer,tick,setPhoto}){
  const $=s=>document.querySelector(s),root=document.documentElement;
  const titles={clock:"Часы",focus:"Фокус",notes:"Заметка",tasks:"Задачи",calendar:"Календарь",sites:"Мои сайты"};
  const keys=Object.keys(titles),valid=k=>keys.includes(k);
  let prefs,drag,editing=false;
  function getLayout(){
    const saved=read("-layout",{});
    return {order:[...new Set([...(Array.isArray(saved.order)?saved.order.filter(valid):[]),...keys])],span:saved.span||{},color:saved.color||{}};
  }
  let layout=getLayout();
  function commit(){store("-layout",layout);redraw()}
  const header=document.createElement("div"),bar=document.createElement("section");
  header.className="desk-head";
  header.innerHTML=`<h2>Виджеты</h2><button class="desk-action" id="desk-edit" aria-expanded="false"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><path d="M17.5 14v7M14 17.5h7"/></svg><span>Настроить</span></button>`;
  bar.id="desk-bar";bar.hidden=true;
  bar.innerHTML=`<div>${keys.map(k=>`<button data-add="${k}">${titles[k]}</button>`).join("")}<button id="desk-reset">Сбросить сетку</button></div><small>Потяни за шесть точек или используй стрелки на клавиатуре. На карточке можно сменить цвет и ширину.</small>`;
  widgets.before(header,bar);
  if(native){
    header.insertBefore($(".performance-card"),$("#desk-edit"));
    $(".performance").hidden=true;
  }
  const daily=document.createElement("button");
  daily.className="desk-action";daily.id="daily";daily.innerHTML="<span>↻</span> Обои дня";
  const label=$(".wallpapers h2"),row=header.cloneNode(false);
  label.before(row);row.append(label,daily);
  const themes=["kyoto","aurora","sea","shrine","cosmos"];
  let dayKey;
  function setDay(){
    clearTimeout(setDay.timeout);
    const now=new Date(),day=Math.floor(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000);
    if(!prefs.daily)dayKey=null;
    if(prefs.daily&&day!==dayKey){
      dayKey=day;
      const festive=now.getMonth()===11||(now.getMonth()===0&&now.getDate()<=7);
      const pool=festive?[...themes,"winter"]:themes;
      const theme=pool[day%pool.length];
      if(native)send("theme",theme);else save({theme});
    }
    if(prefs.daily||prefs.calendar)setDay.timeout=setTimeout(()=>{setDay();drawMonth()},new Date(now.getFullYear(),now.getMonth(),now.getDate()+1)-now+500);
  }
  daily.onclick=()=>update({daily:!prefs.daily});
  $("#hz-heading").oninput=e=>update({heading:e.target.value});
  widgets.insertAdjacentHTML("beforeend",`
    <div class="hz-card desk-extra" data-widget="tasks">
      <div class="desk-line"><strong>Задачи</strong><small id="task-count"></small></div>
      <form class="desk-input" id="task-form"><input aria-label="Новая задача" placeholder="Новая задача" maxlength="160" required><button aria-label="Добавить задачу">+</button></form>
      <div id="task-list" class="desk-list"></div>
    </div>
    <div class="hz-card desk-extra" data-widget="calendar">
      <div class="desk-line"><button id="month-prev" aria-label="Предыдущий месяц">‹</button><button id="month-title" title="К текущему месяцу"></button><button id="month-next" aria-label="Следующий месяц">›</button></div>
      <div class="desk-month"></div>
    </div>
    <div class="hz-card desk-extra" data-widget="sites">
      <div class="desk-line"><strong>Мои сайты</strong><small id="site-count"></small></div>
      <form class="desk-input" id="site-form"><input aria-label="Адрес сайта" placeholder="Адрес сайта" maxlength="1024" spellcheck="false" autocomplete="off" required><button aria-label="Добавить сайт">+</button></form>
      <div id="site-list" class="desk-list"></div>
    </div>`);
  const grip=`<svg viewBox="0 0 24 24" aria-hidden="true">${[5,12,19].flatMap(y=>[9,15].map(x=>`<circle cx="${x}" cy="${y}" r="1" fill="currentColor"/>`)).join("")}</svg>`;
  const cards={},levels=["auto","rose","mint","gold","blue"];
  for(const card of widgets.children){
    const k=card.dataset.widget;
    cards[k]=card;
    const tools=document.createElement("div");
    tools.className="desk-tools";
    tools.innerHTML=`<button class="desk-grip" title="Перетащить или переместить стрелками" aria-label="Переместить виджет «${titles[k]}»">${grip}</button><span>${titles[k]}</span><button class="desk-paint" title="Следующий цвет" aria-label="Следующий цвет">◉</button><button class="desk-width" title="Ширина карточки"></button><button class="desk-hide" title="Скрыть" aria-label="Скрыть">×</button>`;
    card.prepend(tools);
    tools.querySelector(".desk-hide").onclick=()=>update({[k]:false});
    tools.querySelector(".desk-width").onclick=()=>{layout.span[k]=width(k)%3+1;commit()};
    tools.querySelector(".desk-paint").onclick=()=>{layout.color[k]=levels[(levels.indexOf(layout.color[k]||"auto")+1)%levels.length];commit()};
  }
  const durationValues=[5,10,15,25,30,45,60],picker=document.createElement("select");
  picker.id="focus-length";
  picker.setAttribute("aria-label","Минуты фокуса");
  picker.title="Смена времени сбросит таймер";
  for(const m of durationValues)picker.add(new Option(m+" мин",m));
  function loadDuration(){const n=read("-minutes",25);picker.value=durationValues.includes(n)?n:25}
  loadDuration();
  cards.focus.querySelector("small").append(" ",picker);
  function duration(){return Number(picker.value)*60}
  picker.onchange=()=>{store("-minutes",Number(picker.value));changeTimer(duration(),0)};
  const list=k=>{const data=read("-"+k,[]);return Array.isArray(data)?data:[]};
  let tasks=list("tasks"),sites=list("sites");
  function safeLink(text){
    try{
      if(typeof text!=="string"||!text.trim()||/\s|vless:|sigmavpn\.online\/access/i.test(text))return;
      const url=new URL(/^[a-z][\w+.-]*:/i.test(text)?text:"https://"+text);
      if(!/^https?:$/.test(url.protocol)||url.username||url.password||url.hostname==="accounts.google.com"||/[?&#](token|code|access_token|id_token)=/i.test(url.href))return;
      return url;
    }catch{}
  }
  function drawList(task){
    const box=$(task?"#task-list":"#site-list"),data=task?tasks:sites,name=task?"-tasks":"-sites";
    box.replaceChildren();
    $(task?"#task-count":"#site-count").textContent=task?`${tasks.filter(t=>t.done).length} / ${tasks.length}`:`${sites.length} / 12`;
    for(const [idx,item] of data.entries()){
      const line=document.createElement("div"),del=document.createElement("button");
      if(task){
        const label=document.createElement("label"),cb=document.createElement("input"),txt=document.createElement("span");
        cb.type="checkbox";cb.checked=!!item.done;txt.textContent=item.text;
        cb.onchange=()=>{item.done=cb.checked;store(name,data);drawList(true)};
        label.append(cb,txt);line.append(label);
      }else{
        const url=safeLink(item);if(!url)continue;
        const link=document.createElement(native?"button":"a");
        link.textContent=url.host+((url.pathname==="/")?"":url.pathname);
        link.title=url.href;
        if(native)link.onclick=()=>send("go",url.href);
        else{link.href=url.href;link.rel="noopener noreferrer";link.target=prefs.open==="new"?"_blank":"_self"}
        line.append(link);
      }
      del.textContent="×";del.title="Удалить";del.setAttribute("aria-label","Удалить "+(task?"задачу":"сайт"));
      del.onclick=()=>{data.splice(idx,1);store(name,data);drawList(task)};
      line.append(del);box.append(line);
    }
  }
  for(const task of [true,false]){
    const form=$(task?"#task-form":"#site-form"),input=form.querySelector("input");
    form.onsubmit=e=>{
      e.preventDefault();
      const value=input.value.trim();
      if(!value)return;
      if(task){
        if(tasks.length>=50)return warning("В списке уже 50 задач.");
        tasks.unshift({text:value,done:false});store("-tasks",tasks);
      }else{
        const url=safeLink(value);
        if(!url)return warning("Укажи адрес HTTP или HTTPS без паролей и кодов входа.");
        if(sites.includes(url.href))return warning("Этот адрес уже добавлен.");
        if(sites.length>=12)return warning("В списке уже 12 сайтов.");
        sites.unshift(url.href);store("-sites",sites);
      }
      input.value="";drawList(task);
    };
  }
  let monthOffset=0;
  function drawMonth(){
    const now=new Date(),date=new Date(now.getFullYear(),now.getMonth()+monthOffset,1);
    const count=new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
    $("#month-title").textContent=date.toLocaleDateString("ru",{month:"long",year:"numeric"}).replace(" г.","");
    const box=$(".desk-month");
    box.innerHTML="Пн Вт Ср Чт Пт Сб Вс".split(" ").map(w=>`<small>${w}</small>`).join("");
    for(let d=1;d<=count;d++){
      const n=document.createElement("span");
      if(d===1)n.style.gridColumnStart=String((date.getDay()+6)%7+1);
      if(!monthOffset&&now.getDate()===d)n.className="desk-today";
      n.textContent=d;box.append(n);
    }
  }
  $("#month-prev").onclick=()=>{monthOffset--;drawMonth()};
  $("#month-next").onclick=()=>{monthOffset++;drawMonth()};
  $("#month-title").onclick=()=>{monthOffset=0;drawMonth()};
  function width(k){return [2,3].includes(layout.span[k])?layout.span[k]:1}
  function redraw(){
    const enabled=layout.order.filter(k=>prefs[k]);
    widgets.hidden=!enabled.length;
    widgets.dataset.count=String(enabled.length);
    for(const [i,k] of layout.order.entries()){
      const card=cards[k];
      if(widgets.children[i]!==card)widgets.insertBefore(card,widgets.children[i]);
      card.hidden=!prefs[k];
      card.dataset.span=String(width(k));
      card.dataset.color=layout.color[k]||"auto";
      card.querySelector(".desk-width").textContent=["","1×","2×","3×"][width(k)];
      bar.querySelector('[data-add="'+k+'"]').setAttribute("aria-pressed",!!prefs[k]);
    }
    tick();
  }
  function edit(value){
    editing=value;
    bar.hidden=!editing;
    widgets.classList.toggle("editing",editing);
    $("#desk-edit span").textContent=editing?"Готово":"Настроить";
    $("#desk-edit").setAttribute("aria-expanded",editing);
    redraw();
  }
  $("#desk-edit").onclick=()=>edit(!editing);
  bar.onclick=e=>{
    const k=e.target.dataset.add;
    if(valid(k))update({[k]:!prefs[k]});
  };
  $("#desk-reset").onclick=()=>{
    layout={order:[...keys],span:{},color:{}};
    store("-layout",layout);
    update({clock:true,focus:true,notes:true,tasks:false,sites:false,calendar:false});
  };
  function move(a,b){
    if(!valid(a)||!valid(b)||a===b)return;
    const from=layout.order.indexOf(a),to=layout.order.indexOf(b);
    layout.order.splice(from,1);layout.order.splice(to,0,a);
    commit();
  }
  widgets.addEventListener("keydown",e=>{
    if(!e.target.matches(".desk-grip")||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();
    const k=e.target.closest(".hz-card").dataset.widget, order=layout.order.filter(i=>prefs[i]);
    move(k,order[order.indexOf(k)+(["ArrowLeft","ArrowUp"].includes(e.key)?-1:1)]);
    e.target.focus();
  });
  widgets.addEventListener("pointerdown",e=>{
    const g=e.target.closest(".desk-grip");
    if(!g||e.button!==0||drag)return;
    e.preventDefault();
    const card=g.closest(".hz-card");
    g.setPointerCapture(e.pointerId);
    drag={card,pointer:e.pointerId,x:e.clientX,y:e.clientY};
  });
  widgets.addEventListener("pointermove",e=>{
    if(!drag||drag.pointer!==e.pointerId)return;
    if(!drag.tag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;
    if(!drag.tag){
      drag.tag=document.createElement("div");drag.tag.id="desk-drag";
      drag.tag.textContent=titles[drag.card.dataset.widget];
      document.body.append(drag.tag);drag.card.classList.add("desk-moving");
    }
    drag.tag.style.transform=`translate(${e.clientX+10}px,${e.clientY+10}px)`;
    if(e.clientY<65||e.clientY>innerHeight-35)window.scrollBy(0,e.clientY<65?-22:22);
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-widget]");
    if(drag.target!==target){
      drag.target?.classList.remove("desk-over");
      drag.target=target;
      if(target!==drag.card)target?.classList.add("desk-over");
    }
  });
  function drop(e){
    if(!drag||e.pointerId!==undefined&&e.pointerId!==drag.pointer)return;
    const {card,tag,target}=drag;drag=null;
    tag?.remove();card.classList.remove("desk-moving");target?.classList.remove("desk-over");
    if(e.type==="pointerup")move(card.dataset.widget,target?.dataset.widget);
  }
  for(const event of ["pointerup","pointercancel","lostpointercapture","blur"])window.addEventListener(event,drop);
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!$("#studio").open){
      if(drag)drop(e);else if(editing)edit(false);
    }
  });
  window.addEventListener("storage",e=>{
    if(e.key===key+"-layout"){layout=getLayout();redraw()}
    if(e.key===key+"-minutes")loadDuration();
    if(e.key===key+"-tasks"){tasks=list("tasks");drawList(true)}
    if(e.key===key+"-sites"){sites=list("sites");drawList(false)}
  });
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){drawMonth();setDay()}});
  new MutationObserver(tick).observe(root,{attributes:true,attributeFilter:["data-eco"]});
  drawMonth();drawList(true);
  function render(next){
    prefs=next;
    const title=prefs.heading.trim().slice(0,20)||"LunacyChr";
    $(".hero h1").firstChild.textContent=title;
    $(".hero h1").classList.toggle("long-name",title.length>10);
    if(document.activeElement!==$("#hz-heading"))$("#hz-heading").value=prefs.heading;
    root.toggleAttribute("data-compact",prefs.compact);
    daily.setAttribute("aria-pressed",prefs.daily);
    drawList(false);setDay();redraw();
  }
  return {render,duration};
};
