"use strict";

let cachedVisits = [];
let requestedRevision = -1;
let visibleVisits = 80;
const queryBox = element("history-query");
const visitRows = element("history-list");
const confirmBox = element("history-confirm");
const dateFormatter = new Intl.DateTimeFormat("ru-RU", {day:"numeric",month:"long",year:"numeric"});
const timeFormatter = new Intl.DateTimeFormat("ru-RU", {hour:"2-digit",minute:"2-digit"});

function updateHistoryPanel(next, previous) {
  const open = next.dialog === "history";
  element("history-button").setAttribute("aria-pressed",open);
  if (!open) {
    if (previous?.dialog === "history") {
      cachedVisits = [];
      requestedRevision = -1;
      queryBox.value = "";
      visitRows.replaceChildren();
      confirmBox.hidden = true;
    }
    return;
  }
  element("keep-history").checked = next.history.recording;
  element("keep-history").disabled = next.history.locked;
  element("history-error").hidden = !next.history.error;
  element("history-error").textContent = next.history.error || "";
  if (previous?.dialog !== "history") {
    visibleVisits = 80;
    queryBox.focus({preventScroll:true});
  }
  if (requestedRevision !== next.history.revision) {
    requestedRevision = next.history.revision;
    send("visits");
  } else if (previous.history.recording !== next.history.recording) drawHistory();
}

function receiveVisits(payload) {
  if (state?.dialog !== "history" || payload.revision !== requestedRevision) return;
  cachedVisits = payload.visitList;
  confirmBox.hidden = true;
  drawHistory();
}

function drawHistory() {
  const search = queryBox.value.trim().toLowerCase();
  const results = search ? cachedVisits.filter(v => {
    if ((v.Title || "").toLowerCase().includes(search) || v.Url.toLowerCase().includes(search)) return true;
    try { return decodeURI(v.Url).toLowerCase().includes(search); } catch { return false; }
  }) : cachedVisits;
  const today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate()-1);
  const items = document.createDocumentFragment();
  let section, lastDay;
  for (const visit of results.slice(0,visibleVisits)) {
    const date = new Date(visit.Time), day = date.toDateString();
    if (lastDay !== day) {
      const heading = document.createElement("h2");
      heading.textContent = day === today.toDateString() ? "Сегодня" :
        day === yesterday.toDateString() ? "Вчера" : dateFormatter.format(date);
      section = document.createElement("div");
      section.className = "visit-group";
      items.append(heading, section);
      lastDay = day;
    }
    const row = document.createElement("div");
    row.className = "visit-row";
    const open = button("visit-open","go",visit.Url);
    const time = document.createElement("time");
    time.dateTime = date.toISOString();
    time.textContent = timeFormatter.format(date);
    const info = document.createElement("span");
    const title = document.createElement("strong"), address = document.createElement("small");
    title.textContent = visit.Title || visit.Url;
    address.textContent = visit.Url;
    title.dir = address.dir = "auto";
    info.append(title,address);
    open.append(time,icon("globe"),info);
    open.title = visit.Url;
    const del = button("button-icon","deleteVisit",visit.Id);
    del.title = "Удалить запись";
    del.setAttribute("aria-label","Удалить из истории — " + title.textContent);
    del.append(icon("close"));
    row.append(open,del);
    section.append(row);
  }
  visitRows.replaceChildren(items);
  element("history-count").textContent = (search ? "Найдено " : "Записей ") + results.length;
  element("history-more").hidden = results.length <= visibleVisits;
  element("history-clear").disabled = !cachedVisits.length;
  element("history-empty").hidden = !!results.length;
  element("history-empty").textContent = search ? "Совпадений нет. Попробуй другое название или адрес." :
    element("keep-history").checked ? "Здесь появятся страницы, которые ты откроешь в LunacyChr." : "Запись истории приостановлена.";
}
queryBox.addEventListener("input",()=>{ visibleVisits=80;drawHistory(); });
element("history-more").onclick=()=>{visibleVisits+=80;drawHistory()};
element("history-clear").onclick=()=>{confirmBox.hidden=false;element("history-cancel").focus()};
element("history-cancel").onclick=()=>{confirmBox.hidden=true;element("history-clear").focus()};
element("history-erase").onclick=()=>{confirmBox.hidden=true;queryBox.value=""};
