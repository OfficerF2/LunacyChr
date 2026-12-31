(function studio(){
"use strict";
const $ = s => document.querySelector(s);
const html = document.documentElement;
const native = !!$("#home");
const key = "hz-studio-1";
const defaults = {webPointer:true,webMotion:true,webSnow:false,tasks:false,calendar:false,sites:false,seconds:false,compact:false,daily:false,heading:"",trail:"stars",click:"wave",quality:"regular",typography:"book",align:"left",heroSize:"normal",tint:20,customColor:"#c9a6ff",palette:"auto",pointer:"auto",tabs:"classic",open:native?"same":"new",shape:"soft",clock:true,focus:true,notes:true,links:true};
const holidayDefaults={winter:"always",snow:true,lights:true,countdown:true,twinkle:false,bulbs:"gold",snowfall:"normal",snowSpeed:"normal",greeting:""};
Object.assign(defaults,holidayDefaults,{scene:"classic", material:"solid", searchWidth:"normal", framing:"center", showName:true, gallery:true, zen:false});
const read = (suffix, fallback) => {
  try { return JSON.parse(localStorage.getItem(key+suffix)) ?? fallback; } catch { return fallback; }
};
function loadPrefs(){
  const prefs=read("",{});
  return Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k, typeof prefs[k]===typeof v ? prefs[k] : v]));
}
let prefs=loadPrefs();
let photo=read("-photo","");
let timer=read("-timer",{left:1500,end:0});
const palettes={auto:"По обоям",lilac:"Ирис",rose:"Сакура",jade:"Мята",sky:"Лёд",amber:"Мёд",ruby:"Рубин",lime:"Лайм",silver:"Луна",holly:"Праздник"};
const pointers={auto:"Системный",star:"Звезда",sakura:"Сакура",comet:"Комета",kitty:"Кот",pixel:"Пиксель"};
const holidayTrails={flakes:"Снежинки",fairy:"Огоньки",tinsel:"Мишура"};
const holidayClicks={firework:"Салют",blizzard:"Метель",confetti:"Конфетти"};
const holidayPointers={flake:"Снежинка",candy:"Леденец",pine:"Ёлка",gift:"Подарок",snowman:"Снеговик",mitten:"Варежка"};
const tabs={classic:"Обычные",pill:"Капсулы",line:"Линия",mini:"Компакт"};
const group=(key,label,values)=>`<section class="hz-group">${label?`<h3>${label}</h3>`:""}<div class="hz-options">${Object.entries(values).map(([v,name])=>`<button data-pref="${key}" data-option="${v}">${key==="pointer"&&v!=="auto"?`<img width="23" height="23" src="${v}.svg" alt="">`:""}<span>${name}</span></button>`).join("")}</div></section>`;
const launcher=document.createElement("button");
launcher.id="customize";
launcher.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21c4-5 0-7 6-7l2 2c0 4-3 5-8 5Zm6-7 9-11a2 2 0 0 1 3 3L11 16m1-5 2 2"/></svg>Оформление';
(native?$(".hero"):$(".top-actions")).prepend(launcher);
const zen=document.createElement("button");
zen.id="zen";
zen.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/><circle cx="12" cy="12" r="3"/></svg>';
zen.onclick=()=>update({zen:!prefs.zen});
const controls=document.createElement("div");
controls.id="hero-tools";
launcher.before(controls);
controls.append(zen,launcher);
const widgets=document.createElement("section");
widgets.id="widgets";
widgets.setAttribute("aria-label","Виджеты");
widgets.innerHTML=`
  <div class="hz-card" data-widget="clock"><div class="hz-sun" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/></svg></div><div><time id="hz-time"></time><small id="hz-date"></small></div></div>
  <div class="hz-card" data-widget="focus"><div><small>Фокус</small><span id="hz-remaining"></span></div><button id="hz-play">Старт</button><button id="hz-stop" aria-label="Сбросить таймер" title="Сбросить таймер">↺</button></div>
  <div class="hz-card" data-widget="notes"><small>Заметка</small><textarea rows="2" maxlength="1600" aria-label="Заметка" placeholder="Что важно сегодня?"></textarea></div>`;
$(".shortcuts").after(widgets);
const panel=document.createElement("dialog");
panel.id="studio";
panel.setAttribute("aria-labelledby","hz-title");
panel.innerHTML=`
  <header><h2 id="hz-title">Оформление</h2><button id="hz-close" aria-label="Закрыть">✕</button></header>
  <nav class="hz-nav" aria-label="Раздел оформления"><button data-pane="design" aria-pressed="true">Стиль</button><button data-pane="view" aria-pressed="false">Вид</button><button data-pane="effects" aria-pressed="false">Эффекты</button><button data-pane="main" aria-pressed="false">Главная</button><button data-pane="holiday" aria-pressed="false">Новый год</button></nav>
  <div id="hz-view" class="hz-pane" hidden>
  ${group("scene","Фон страницы",{classic:"Обычный",glow:"Сияние",panorama:"Во весь экран"})}
  ${group("framing","Кадрирование обоев",{top:"Верх",center:"Центр",bottom:"Низ"})}
  ${group("material","Карточки и ссылки",{solid:"Плотные",glass:"Стекло",outline:"Контур"})}
  ${group("searchWidth","Ширина поиска",{short:"Узкий",normal:"Обычный",wide:"Широкий"})}
  <section class="hz-group"><h3>Видимость</h3><div class="hz-switches">
    <label><input type="checkbox" data-toggle="showName">Название</label>
    <label><input type="checkbox" data-toggle="gallery">Галерея обоев</label>
    <label><input type="checkbox" data-toggle="zen">Только поиск</label>
  </div></section>
  <small>Кнопка рядом с «Оформлением» скрывает и возвращает панели главной страницы. Положение виджетов сохраняется.</small>
  </div>
  <div id="hz-design" class="hz-pane">
  <details id="looks">
    <summary>Мои стили <span id="look-count"></span></summary>
    <small>Сохрани цвета, шрифты, эффекты и вид главной. Обои и расположение виджетов выбираются отдельно.</small>
    <div id="look-list"></div>
    <div class="look-row" id="look-add">
      <input id="look-name" placeholder="Название стиля" aria-label="Название стиля" maxlength="24" autocomplete="off">
      <button id="look-save">Сохранить</button>
    </div>
    <small id="look-feedback" role="status"></small>
  </details>
  ${group("palette","Цвета",palettes)}
  <label class="hz-color">Свой цвет <input id="hz-color" type="color" aria-label="Свой цвет"></label>
  ${native?group("tabs","Вкладки",tabs):group("open","Поиск и быстрые ссылки",{same:"В этой вкладке",new:"В новой вкладке"})}
  ${group("shape","Стиль карточек",{soft:"Мягкие",square:"Строгие",round:"Круглые"})}
  ${group("typography","Шрифт названия",{book:"Классика",bold:"Плакат",mono:"Моно"})}
  </div>
  <div id="hz-holiday" class="hz-pane" hidden>
    <div id="winter-preview" aria-hidden="true">
      <div class="winter-lights"></div><div class="snow-sample"></div>
      <strong>Новогодняя ночь</strong><span></span>
    </div>
    <button id="holiday-color" aria-pressed="false">Красно-белая тема</button>
    <div class="holiday-head"><h3>Зимние курсоры</h3><button id="pointer-default">Вернуть системный</button></div>
    ${group("pointer","",holidayPointers)}
    ${native?'<div class="hz-switches"><label><input type="checkbox" data-toggle="webPointer">Курсор на сайтах</label><label><input type="checkbox" data-toggle="webMotion">След и клики на сайтах</label></div>':""}
    ${group("trail","След курсора",{none:"Нет",...holidayTrails})}
    ${group("click","При нажатии",{none:"Нет",...holidayClicks})}
    <div id="winter-fx-preview">
      <strong>Проведи мышью и нажми здесь</strong>
      <span></span>
    </div>
    ${group("quality","Интенсивность эффектов",{eco:"Экономно",regular:"Обычно",lush:"Ярко"})}
    ${group("winter","Украшения главной",{always:"Все темы",winterOnly:"Только зимняя",off:"Выкл."})}
    <div class="hz-switches">
      <label><input type="checkbox" data-toggle="snow">Снег на главной</label>
      ${native?'<label><input type="checkbox" data-toggle="webSnow">Снег на сайтах</label>':""}
      <label><input type="checkbox" data-toggle="lights">Гирлянда</label>
      <label><input type="checkbox" data-toggle="countdown">Подпись под поиском</label>
    </div>
    <small>«Все темы» включает и свои фото. ${native?"Снег на сайтах включается отдельно и скрывается в полноэкранном режиме.":"«Только зимняя» оставляет украшения на обоях «Новогодняя ночь»."}</small>
    ${group("snowfall","Густота снега",{light:"Редкий",normal:"Обычный",heavy:"Густой"})}
    ${group("snowSpeed","Скорость падения",{slow:"Медленно",normal:"Обычно",fast:"Быстро"})}
    ${group("bulbs","Цвет гирлянды",{gold:"Золото",frost:"Лёд",berry:"Ягоды",mint:"Мята"})}
    <div class="hz-switches"><label><input type="checkbox" data-toggle="twinkle">Мерцание огней</label></div>
    <label class="holiday-greeting">Своё поздравление
      <input id="hz-greeting" type="text" maxlength="36" placeholder="Отсчёт до Нового года" autocomplete="off">
    </label>
    <small>Оставь поле пустым для отсчёта. С 1 по 7 января появится поздравление.</small>
    <button id="holiday-reset">Сбросить новогодние настройки</button>
  </div>
  <div id="hz-effects" class="hz-pane" hidden>
  ${group("pointer","Курсор LunacyChr",pointers)}
  ${native?'<div class="hz-switches web-switches"><label><input type="checkbox" data-toggle="webPointer">Курсор на сайтах</label><label><input type="checkbox" data-toggle="webMotion">След и клики на сайтах</label></div>':""}
  ${group("trail","След курсора",{none:"Нет",stars:"Звёзды",petals:"Лепестки",neon:"Неон"})}
  ${group("click","При нажатии",{none:"Нет",wave:"Волна",burst:"Искры"})}
  ${group("quality","Интенсивность",{eco:"Экономно",regular:"Обычно",lush:"Ярко"})}
  <div id="hz-preview"><span>✦</span>Проведи мышью и нажми здесь</div>
  <small id="hz-fx-status"></small>
  </div>
  <div id="hz-main" class="hz-pane" hidden>
  <label class="hz-heading">Название на обоях<input id="hz-heading" type="text" maxlength="20" placeholder="LunacyChr" autocomplete="off"></label>
  ${group("align","Положение поиска",{left:"Слева",center:"По центру"})}
  ${group("heroSize","Высота обоев",{short:"Компакт",normal:"Обычно",wide:"Панорама"})}
  <label class="hz-slider">Затемнение <input id="hz-tint" type="range" min="0" max="75" step="5"><output id="hz-percent" for="hz-tint"></output></label>
  <section class="hz-group"><h3>На главной</h3><div class="hz-switches">${Object.entries({clock:"Часы и дата",focus:"Фокус",notes:"Заметка",calendar:"Календарь",tasks:"Задачи",sites:"Мои сайты",links:"Быстрые ссылки",seconds:"Секунды",compact:"Меньше отступов",daily:"Обои дня"}).map(([k,v])=>`<label><input type="checkbox" data-toggle="${k}">${v}</label>`).join("")}</div></section>
  <section class="hz-group"><h3>Свои обои</h3><input type="file" id="hz-file" hidden accept="image/jpeg,image/png,image/webp"><div class="hz-row"><button id="hz-browse">Загрузить фото</button><button id="hz-clear">Убрать фото</button></div><small>JPG, PNG или WebP до 12 МБ. Хранится на этом устройстве.</small></section>
  </div>
  <footer><button id="hz-reset">Сбросить стиль</button><button id="hz-done">Готово</button></footer>`;
document.body.append(panel);
const warn=document.createElement("div");
warn.setAttribute("role","status");
warn.id="hz-warning";
function warning(msg){
  (panel.open?panel:document.body).append(warn);
  warn.textContent=msg;
  clearTimeout(warning.timeout);
  warning.timeout=setTimeout(()=>warn.remove(),4500);
}
function store(suffix,value){
  try{
    if(value==="")localStorage.removeItem(key+suffix);
    else localStorage.setItem(key+suffix,JSON.stringify(value));
    return true;
  }catch{warning("Нет места для сохранения. Проверь настройки хранилища.");return false;}
}
// Seasonal decorations belong to the start page, never to site content.
const winter=document.createElement("div");
winter.className="winter-scene";
winter.setAttribute("aria-hidden","true");
winter.innerHTML='<div class="winter-lights"></div>';
const lamps=winter.querySelector(".winter-lights");
const dashboard=native?$("#home"):$(".page");
if(native){
  const chrome=$("#chrome");
  new ResizeObserver(()=>{
    dashboard.style.setProperty("--winter-top",chrome.getBoundingClientRect().height+"px");
  }).observe(chrome);
}
const homeSnow=document.createElement("div");
homeSnow.className="winter-snow";
homeSnow.setAttribute("aria-hidden","true");
homeSnow.inert=true;
document.body.append(homeSnow);
$(".hero-content").before(winter);
const countdown=document.createElement("div");
countdown.className="winter-countdown";
$(".hero-content").append(countdown);

function newYearText(now){
  const year=now.getFullYear();
  if(now.getMonth()===0&&now.getDate()<=7)return "С Новым "+year+" годом!";
  const remaining=new Date(year+1,0,1)-now;
  const minutes=Math.ceil(remaining/60000);
  const days=Math.floor(minutes/1440);
  const pad=n=>String(n).padStart(2,"0");
  if(remaining<60000)return "До Нового года меньше минуты";
  return "До Нового года  ·  "+(days?days+" дн. ":"")+pad(Math.floor(minutes/60)%24)+" ч "+pad(minutes%60)+" мин";
}
function syncWinter(){
  clearTimeout(syncWinter.timeout);
  const active=prefs.winter==="always"||(prefs.winter==="winterOnly"&&html.dataset.theme==="winter"&&!html.hasAttribute("data-photo"));
  const visible=active&&!document.hidden&&!$("#home")?.hidden;
  winter.hidden=!visible;
  const wide=prefs.scene==="panorama";
  const holder=wide?dashboard:winter;
  if(lamps.parentNode!==holder)holder.append(lamps);
  lamps.classList.toggle("wide-lights",wide);
  lamps.setAttribute("aria-hidden","true");
  lamps.hidden=!visible||!prefs.lights;
  homeSnow.hidden=!visible||!prefs.snow;
  countdown.hidden=!visible||!prefs.countdown||prefs.zen;
  const now=new Date();
  const greeting=prefs.greeting.trim().slice(0,36);
  const caption=greeting||newYearText(now);
  countdown.textContent=caption;
  const preview=$("#winter-preview");
  preview.querySelector(".winter-lights").hidden=!prefs.lights;
  preview.querySelector(".snow-sample").hidden=!prefs.snow;
  preview.querySelector("span").textContent=prefs.countdown?caption:"";
  if(!greeting&&!countdown.hidden)syncWinter.timeout=setTimeout(syncWinter,60025-now.getTime()%60000);
}
const winterObserver=new MutationObserver(syncWinter);
winterObserver.observe(html,{attributes:true,attributeFilter:["data-theme"]});
if(native)winterObserver.observe($("#home"),{attributes:true,attributeFilter:["hidden"]});
document.addEventListener("visibilitychange",syncWinter);
function apply(){
  // Migrate the 2.7 default in both profiles and saved styles.
  if(prefs.winter==="auto")prefs.winter="always";
  for(const name of ["palette","pointer","tabs","shape","open","typography","align","heroSize","scene","material","framing","searchWidth"])html.dataset[name]=prefs[name];
  $("#holiday-color").setAttribute("aria-pressed",prefs.palette==="holly");
  html.dataset.bulbs=prefs.bulbs;
  html.dataset.snowfall=prefs.snowfall;
  html.dataset.snowSpeed=prefs.snowSpeed;
  html.toggleAttribute("data-twinkle",prefs.twinkle);
  if(document.activeElement!==$("#hz-greeting"))$("#hz-greeting").value=prefs.greeting;
  html.toggleAttribute("data-zen",prefs.zen);
  html.toggleAttribute("data-no-name",!prefs.showName);
  html.toggleAttribute("data-no-gallery",!prefs.gallery);
  zen.setAttribute("aria-pressed",prefs.zen);
  zen.title=prefs.zen?"Вернуть панели":"Только поиск";
  zen.setAttribute("aria-label",zen.title);
  const color=/^#[0-9a-f]{6}$/i.test(prefs.customColor)?prefs.customColor:defaults.customColor;
  $("#hz-color").value=color;
  html.style.setProperty("--custom",color);
  $("#hz-tint").value=prefs.tint;
  $("#hz-percent").textContent=$("#hz-tint").value+"%";
  $(".hero").style.setProperty("--tint",String($("#hz-tint").valueAsNumber/100));
  html.style.setProperty("--page-tint",String($("#hz-tint").valueAsNumber/100));
  syncEffects();
  for(const btn of panel.querySelectorAll("[data-pref]"))btn.setAttribute("aria-pressed",prefs[btn.dataset.pref]===btn.dataset.option);
  for(const input of panel.querySelectorAll("[data-toggle]"))input.checked=prefs[input.dataset.toggle];
  desk.render(prefs);
  $(".shortcuts").hidden=!prefs.links;
  for(const link of document.querySelectorAll(".shortcuts a")){
    link.target=prefs.open==="new"?"_blank":"_self";
    link.rel="noopener noreferrer";
  }
  const valid=typeof photo==="string"&&/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(photo);
  html.toggleAttribute("data-photo",valid&&!prefs.daily);
  $("#hz-clear").hidden=!valid;
  if(valid&&!prefs.daily) html.style.setProperty("--photo",`url("${photo}")`);
  else html.style.removeProperty("--photo");
  syncWinter();
  tick();
}
function update(value){
  if(value.palette==="holly"&&prefs.palette!=="holly")store("-before-holly",prefs.palette);
  Object.assign(prefs,value);
  store("",prefs);
  apply();
}
const styleKeys=[...Object.keys(holidayDefaults),"palette","customColor","typography","tabs","shape","align","heroSize","tint","pointer","trail","click","quality","scene","framing","material","searchWidth","showName","gallery","zen","compact"];
const styleOf=source=>Object.fromEntries(styleKeys.filter(k=>typeof source[k]===typeof defaults[k]).map(k=>[k,source[k]]));
function getLooks(){
  const saved=read("-looks",[]);
  return Array.isArray(saved)?saved.filter(v=>typeof v?.name==="string"&&v.style&&typeof v.style==="object").slice(0,6):[];
}
function showLooks(feedback=""){
  const items=getLooks(),list=$("#look-list");
  list.replaceChildren();
  $("#look-count").textContent=items.length+" / 6";
  $("#look-add").hidden=items.length>=6;
  $("#look-feedback").textContent=feedback;
  for(const [index,item] of items.entries()){
    const row=document.createElement("div"),pick=document.createElement("button"),remove=document.createElement("button");
    row.className="look-row";
    pick.textContent=item.name;
    pick.title="Применить стиль «"+item.name+"»";
    pick.onclick=()=>{
      update(styleOf(item.style));
      $("#look-feedback").textContent="Применён стиль «"+item.name+"»";
    };
    remove.textContent="×";
    remove.title="Удалить стиль «"+item.name+"»";
    remove.setAttribute("aria-label",remove.title);
    remove.onclick=()=>{
      if(remove.textContent==="×"){
        remove.textContent="Удалить?";
        setTimeout(()=>remove.textContent="×",3500);
        return;
      }
      if(store("-looks",items.filter((_,i)=>i!==index)))showLooks("Стиль удалён");
    };
    row.append(pick,remove);list.append(row);
  }
}
$("#look-save").onclick=()=>{
  const items=getLooks(),field=$("#look-name"),name=field.value.trim();
  if(!name){field.focus();return;}
  if(items.length>=6)return;
  if(items.some(item=>item.name.toLowerCase()===name.toLowerCase())){
    $("#look-feedback").textContent="Такое имя уже есть. Выбери другое.";
    field.select();
    return;
  }
  if(store("-looks",[...items,{name,style:styleOf(prefs)}])){
    field.value="";
    showLooks("Стиль сохранён");
  }
};
$("#look-name").onkeydown=e=>{
  if(e.key==="Enter"&&!e.isComposing){e.preventDefault();$("#look-save").click();}
};
launcher.onclick=()=>{showLooks();panel.showModal();};
panel.onclick=e=>{
  const pane=e.target.closest("[data-pane]")?.dataset.pane;
  if(pane){
    for(const button of panel.querySelectorAll("[data-pane]"))button.setAttribute("aria-pressed",button.dataset.pane===pane);
    for(const page of panel.querySelectorAll(".hz-pane"))page.hidden=page.id!=="hz-"+pane;
    panel.scrollTop=0;
    $("#hz-"+pane).scrollTop=0;
  }
  const btn=e.target.closest("[data-pref]");
  if(btn){
    const {pref,option}=btn.dataset;
    update({[pref]:option});
    if(enabled&&(pref==="trail"||pref==="click")&&btn.closest("#hz-holiday")){
      const r=btn.getBoundingClientRect(),level=levels[prefs.quality]||levels.regular;
      winterFx(option,r.left+r.width/2,r.top+14,level.rays,level.life,fleck);
    }
  }
  if(e.target===panel){
    const r=panel.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)panel.close();
  }
};
panel.onchange=e=>{if(e.target.dataset.toggle)update({[e.target.dataset.toggle]:e.target.checked});};
function previousPalette(){
  const name=read("-before-holly","auto");
  return name==="custom"||Object.hasOwn(palettes,name)&&name!=="holly"?name:"auto";
}
$("#holiday-color").onclick=()=>update({palette:prefs.palette==="holly"?previousPalette():"holly"});
$("#pointer-default").onclick=()=>update({pointer:"auto"});
$("#hz-greeting").oninput=e=>update({greeting:e.target.value});
$("#holiday-reset").onclick=()=>{
  const pointer=Object.hasOwn(holidayPointers,prefs.pointer)?"auto":prefs.pointer;
  const trail=Object.hasOwn(holidayTrails,prefs.trail)?defaults.trail:prefs.trail;
  const click=Object.hasOwn(holidayClicks,prefs.click)?defaults.click:prefs.click;
  update({...holidayDefaults,pointer,trail,click,webSnow:false,palette:prefs.palette==="holly"?previousPalette():prefs.palette});
  warning("Новогодние настройки сброшены");
};
$("#hz-color").oninput=e=>update({palette:"custom",customColor:e.target.value});
$("#hz-tint").oninput=e=>update({tint:e.target.valueAsNumber});
$("#hz-close").onclick=$("#hz-done").onclick=()=>panel.close();
$("#hz-reset").onclick=()=>update(defaults);
$("#hz-browse").onclick=()=>$("#hz-file").click();
function setPhoto(data){
  if(store("-photo",data)){photo=data;if(data)update({daily:false});else apply();}
}
$("#hz-clear").onclick=()=>setPhoto("");
for(const button of document.querySelectorAll(".wallpaper"))button.addEventListener("click",()=>{if(prefs.daily)update({daily:false});if(photo)setPhoto("");});
$("#hz-file").onchange=async e=>{
  const file=e.target.files[0];
  e.target.value="";
  if(!file)return;
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>12*1024*1024)return warning("Выбери JPG, PNG или WebP до 12 МБ.");
  try{
    const img=await createImageBitmap(file);
    const canvas=document.createElement("canvas");
    const scale=Math.min(1,1920/img.width,1440/img.height);
    canvas.width=Math.max(1,Math.round(img.width*scale));
    canvas.height=Math.max(1,Math.round(img.height*scale));
    canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
    img.close();
    setPhoto(canvas.toDataURL("image/jpeg",.86));
  }catch{warning("Не удалось прочитать изображение.");}
};
const note=widgets.querySelector("textarea");
note.value=read("-note","");
note.oninput=()=>store("-note",note.value);
const fullClockFormat=new Intl.DateTimeFormat("ru",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
const clockFormat=new Intl.DateTimeFormat("ru",{hour:"2-digit",minute:"2-digit"});
const dateFormat=new Intl.DateTimeFormat("ru",{weekday:"long",day:"numeric",month:"long"});
function seconds(){
  return timer.end?Math.max(0,Math.ceil((timer.end-Date.now())/1000)):timer.left;
}
function tick(){
  clearTimeout(tick.timeout);
  if(document.hidden||widgets.hidden||widgets.closest("[hidden]"))return;
  const now=new Date();
  const left=seconds();
  const showSeconds=prefs.seconds&&!html.hasAttribute("data-eco")&&prefs.clock;
  $("#hz-time").textContent=(showSeconds?fullClockFormat:clockFormat).format(now);
  $("#hz-date").textContent=dateFormat.format(now);
  $("#hz-remaining").textContent=left?`${String(Math.floor(left/60)).padStart(2,"0")}:${String(left%60).padStart(2,"0")}`:"Готово!";
  $("#hz-play").textContent=left&&timer.end?"Пауза":"Старт";
  if(left&&timer.end&&prefs.focus)tick.timeout=setTimeout(tick,Math.min(1010-Date.now()%1000,(timer.end-Date.now())%1000+12));
  else if(showSeconds)tick.timeout=setTimeout(tick,1010-Date.now()%1000);
  else if(prefs.clock)tick.timeout=setTimeout(tick,60050-Date.now()%60000);
}
function changeTimer(left,end){
  timer={left,end};
  store("-timer",timer);
  tick();
}
$("#hz-play").onclick=()=>{
  const left=seconds();
  if(timer.end&&left)changeTimer(left,0);
  else changeTimer(left||desk.duration(),Date.now()+(left||desk.duration())*1000);
};
$("#hz-stop").onclick=()=>changeTimer(desk.duration(),0);
window.addEventListener("storage",e=>{
  if(e.key===key+"-looks")showLooks();
  if(e.key===key){prefs=loadPrefs();apply();}
  if(e.key===key+"-note")note.value=read("-note","");
  if(e.key===key+"-timer"){timer=read("-timer",{left:1500,end:0});tick();}
  if(e.key===key+"-photo"){photo=read("-photo","");apply();}
});
document.addEventListener("visibilitychange",tick);
if(native)new MutationObserver(()=>{
  if($("#home").hidden&&panel.open)panel.close();
  tick();
}).observe($("#home"),{attributes:true,attributeFilter:["hidden"]});
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
const particles=new Map();
const levels={
  eco:{interval:75,max:10,rays:5,life:350},
  regular:{interval:33,max:25,rays:9,life:550},
  lush:{interval:18,max:55,rays:14,life:780}
};
let lastX,lastY,lastTime=0,enabled=false;
let lastWebConfig="";
function syncWebEffects(){
  if(!native)return;
  // Resolve theme colors (including color-mix) to an opaque, six-digit RGB value.
  const swatch=document.createElement("canvas");
  swatch.width=swatch.height=1;
  const ctx=swatch.getContext("2d");
  let color="#d7adff";
  if(ctx){
    ctx.fillStyle=getComputedStyle($("#hz-preview span")).color;
    ctx.fillRect(0,0,1,1);
    color="#"+Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3),v=>v.toString(16).padStart(2,"0")).join("");
  }
  const animate=html.dataset.animations!=="off"&&!html.hasAttribute("data-eco");
  const motion=prefs.webMotion&&animate;
  const config={action:"siteEffects",snow:animate&&prefs.webSnow,snowfall:prefs.snowfall,snowSpeed:prefs.snowSpeed,pointer:prefs.webPointer?prefs.pointer:"auto",
    trail:motion?prefs.trail:"none",click:motion?prefs.click:"none",quality:prefs.quality,color};
  const json=JSON.stringify(config);
  if(lastWebConfig===json)return;
  lastWebConfig=json;
  window.chrome.webview.postMessage(config);
}
function syncEffects(){
  syncWebEffects();
  const blocked=html.dataset.motion==="off"||html.dataset.animations==="off";
  enabled=!blocked&&!reduced.matches&&!document.hidden;
  $("#hz-fx-status").textContent=html.hasAttribute("data-eco")?"В экорежиме анимации выключены.":blocked?"Включи анимации в настройках браузера.":reduced.matches?
    "Анимации отключены в настройках системы.":native?"На сайтах поля ввода сохраняют текстовый курсор. На странице входа Google эффекты выключены.":"Эффекты доступны на главной странице. Для эффектов на сайтах запусти LunacyChr.exe.";
  const trailName=holidayTrails[prefs.trail]||({none:"Без следа",stars:"Звёзды",petals:"Лепестки",neon:"Неон"})[prefs.trail];
  const clickName=holidayClicks[prefs.click]||({none:"Без вспышки",wave:"Волна",burst:"Искры"})[prefs.click];
  $("#winter-fx-preview span").textContent=blocked||reduced.matches?$("#hz-fx-status").textContent:trailName+"  ·  "+clickName;
  for(const [el,anim] of particles){anim.cancel();el.remove();}
  particles.clear();
  lastX=lastY=undefined;
}
if(native)new MutationObserver(syncWebEffects).observe(html,{attributes:true,attributeFilter:["data-theme"]});
new MutationObserver(syncEffects).observe(html,{attributes:true,attributeFilter:["data-motion","data-animations","data-eco"]});
reduced.addEventListener("change",syncEffects);
document.addEventListener("visibilitychange",syncEffects);
panel.addEventListener("close",syncEffects);
function fleck(kind,x,y,dx,dy,size,angle,life,design){
  const level=levels[prefs.quality]||levels.regular;
  if(particles.size>=level.max){
    const first=particles.keys().next().value;
    particles.get(first).cancel();
    first.remove();
    particles.delete(first);
  }
  const dot=document.createElement("i");
  dot.classList.add("hz-fleck","hz-"+kind);
  dot.setAttribute("aria-hidden","true");
  dot.style.left=x+"px";
  dot.style.top=y+"px";
  dot.style.width=dot.style.height=size+"px";
  if(design)dot.style.cssText+=";"+design.style;
  (panel.open?panel:document.body).append(dot);
  const wave=kind==="wave";
  const spin=kind==="petals"?215:kind==="stars"?105:0;
  const anim=dot.animate(design?.frames||[
    {transform:`translate(-50%,-50%) rotate(${angle}deg) scale(${wave ? .1 : 1})`,opacity:1},
    {transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) rotate(${angle+spin}deg) scale(${wave?1:.16})`,opacity:0}
  ],{duration:life,easing:design?"linear":"cubic-bezier(.15,.55,.55,1)"});
  particles.set(dot,anim);
  anim.onfinish=()=>{particles.delete(dot);dot.remove();};
}
document.addEventListener("pointermove",e=>{
  if(!enabled||e.pointerType==="touch"||e.buttons||prefs.trail==="none")return;
  const t=performance.now(),x=e.clientX,y=e.clientY;
  const level=levels[prefs.quality]||levels.regular;
  if(t-lastTime<level.interval||Math.hypot(x-lastX,y-lastY)<5)return;
  lastX=x;lastY=y;lastTime=t;
  const r=Math.random();
  if(winterFx(prefs.trail,x,y,level.rays,level.life,fleck))return;
  if(prefs.trail==="neon")fleck("neon",x,y,0,0,9,0,level.life*.72);
  else if(prefs.trail==="petals")fleck("petals",x,y,45*r-20,34+r*55,9+6*r,r*160,level.life*1.35);
  else fleck("stars",x,y,24*r-12,9+24*r,9+11*r,40*r,level.life);
},{passive:true});
document.addEventListener("pointerdown",e=>{
  if(!enabled||e.button!==0||prefs.click==="none")return;
  const level=levels[prefs.quality]||levels.regular;
  const x=e.clientX,y=e.clientY;
  if(winterFx(prefs.click,x,y,level.rays,level.life,fleck))return;
  if(prefs.click==="wave")fleck("wave",x,y,0,0,62,0,380);
  else for(let i=0;i<level.rays;i++){
    const a=2*Math.PI*i/level.rays,d=28+Math.random()*34;
    fleck(i%2?"neon":"stars",x,y,d*Math.cos(a),d*Math.sin(a),i%2?7:14,i*24,level.life);
  }
},{passive:true});
const desk=window.createDashboard({widgets,native,read,store,update,warning,key,changeTimer,tick,setPhoto});
if(!read("-timer",null))timer.left=desk.duration();
apply();
})();
