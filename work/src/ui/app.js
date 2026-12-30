"use strict";

const bridge = window.chrome.webview;
const element = id => document.getElementById(id);
const address = element("address");
const homeSearch = element("home-search");
const tablist = element("tablist");
const root = document.documentElement;
const svgNs = "http://www.w3.org/2000/svg";
let state;
let previousTabMarkup;
let revealAudio = false;
let previousBookmarkMarkup;
let toastTimeout;
let reportedHeight = 0;

function send(action, value) {
  bridge.postMessage({ action, value });
}

function icon(name) {
  const svg = document.createElementNS(svgNs, "svg");
  const use = document.createElementNS(svgNs, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

function button(className, action, value) {
  const control = document.createElement("button");
  control.className = className;
  control.type = "button";
  control.dataset.action = action;
  control.dataset.value = value;
  return control;
}

function renderTabs(next) {
  const markup = JSON.stringify([next.active, next.tabs, next.prefs.MuteSites]);
  if (markup === previousTabMarkup) return;
  previousTabMarkup = markup;
  const inFocus = tablist.contains(document.activeElement) ? document.activeElement : null;
  const fragment = document.createDocumentFragment();
  let selected;

  for (const tab of next.tabs) {
    const active = tab.id === next.active;
    const wrapper = document.createElement("div");
    wrapper.className = active ? "tab-item current" : "tab-item";
    wrapper.classList.toggle("pinned", tab.pinned);
    const tabButton = button("tab", "select", tab.id);
    tabButton.setAttribute("role", "tab");
    tabButton.setAttribute("aria-selected", active);
    tabButton.title = (tab.pinned ? "Закреплена · " : "") + (tab.asleep ? `${tab.name} · Спит` : tab.name) + "\nПотяни вниз для нового окна или нажми правой кнопкой";

    let glyph = icon(tab.pinned ? "pin" : tab.home ? "mark" : tab.asleep ? "sleep" : "globe");
    if (tab.loading) {
      glyph = document.createElement("span");
      glyph.className = "loading-icon";
      glyph.setAttribute("aria-hidden", "true");
    }
    const label = document.createElement("span");
    label.className = "tab-label";
    label.textContent = tab.name;
    tabButton.append(glyph, label);

    const close = button("button-icon close-tab", "close", tab.id);
    close.setAttribute("aria-label", `Закрыть вкладку «${tab.name}»`);
    close.title = "Закрыть вкладку";
    close.append(icon("close"));
    wrapper.append(tabButton);
    if (!tab.home && (tab.audible || tab.muted || active)) {
      const sound = button("button-icon tab-sound", "muteTab", tab.id);
      sound.append(icon(tab.silent ? "muted" : "speaker"));
      const soundLabel = next.prefs.MuteSites ? "Настроить общий звук" :
        tab.muted ? "Включить звук вкладки" : tab.silent ? "Перейти к вкладке, чтобы услышать звук" : "Выключить звук вкладки";
      sound.title = soundLabel;
      sound.setAttribute("aria-label", soundLabel);
      sound.classList.toggle("playing", tab.audible && !tab.silent);
      wrapper.append(sound);
    }
    if (!tab.pinned) wrapper.append(close);
    else tabButton.setAttribute("aria-label", "Закреплена · " + tab.name);
    fragment.append(wrapper);
    if (active) selected = wrapper;
  }

  tablist.replaceChildren(fragment);
  if (state?.active !== next.active || state?.tabs.findIndex(t => t.id === next.active) !== next.tabs.findIndex(t => t.id === next.active))
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (inFocus) {
    const replacement = [...tablist.querySelectorAll("button")].find(control =>
      control.dataset.action === inFocus.dataset.action && control.dataset.value === inFocus.dataset.value);
    replacement?.focus({ preventScroll: true });
  }
}

let drag = null;
const detachButton = element("detach");
detachButton.onclick = event => {
  if (state) bridge.postMessage({action:"detach",value:state.active,beside:event.shiftKey});
};
tablist.addEventListener("contextmenu", event => {
  const tab = event.target.closest(".tab-item")?.querySelector(".tab");
  if (!tab) return;
  event.preventDefault();
  finishDrag();
  send("tabMenu", Number(tab.dataset.value));
});
function outsideStrip(event) {
  const bar = tablist.parentElement.getBoundingClientRect();
  return event.clientY > bar.bottom + 18 || event.clientY < -12 ||
    event.clientX < -12 || event.clientX > innerWidth + 12;
}
tablist.addEventListener("pointerdown", event => {
  const tab = event.target.closest(".tab");
  if (!tab || event.button !== 0) return;
  drag = { pinned: tab.parentElement.classList.contains("pinned"), id: Number(tab.dataset.value), pointer: event.pointerId, x: event.clientX, y:event.clientY };
});
window.addEventListener("pointermove", event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  if (!(event.buttons & 1)) return finishDrag();
  if (!drag.moving && Math.hypot(event.clientX - drag.x,event.clientY - drag.y) < 6) return;
  if (!drag.moving) tablist.setPointerCapture(event.pointerId);
  drag.moving = true;
  const area = tablist.getBoundingClientRect();
  const out = outsideStrip(event);
  detachButton.classList.toggle("moving-out",out);
  if (!out && event.clientX < area.left + 18) tablist.scrollLeft -= 16;
  if (!out && event.clientX > area.right - 18) tablist.scrollLeft += 16;
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".tab-item");
  drag.target = target?.classList.contains("pinned") === drag.pinned ? Number(target.querySelector(".tab").dataset.value) : null;
  for (const item of tablist.children) {
    item.classList.toggle("drop-here", item === target && !!drag.target && drag.id !== drag.target);
    item.classList.toggle("moving-out",out && Number(item.querySelector(".tab").dataset.value)===drag.id);
  }
});
function finishDrag(event) {
  if (!drag) return;
  if (drag.moving && event?.type === "pointerup" && drag.pointer === event.pointerId) {
    if (outsideStrip(event)) {
      bridge.postMessage({action:"dropTab",value:drag.id,
        x:Math.round(event.clientX*devicePixelRatio),y:Math.round(event.clientY*devicePixelRatio)});
    } else if (drag.target && drag.id !== drag.target) {
      bridge.postMessage({ action:"moveTab", value:drag.id, target:drag.target });
    }
  }
  if (tablist.hasPointerCapture(drag.pointer)) tablist.releasePointerCapture(drag.pointer);
  drag = null;
  detachButton.classList.remove("moving-out");
  tablist.querySelector(".moving-out")?.classList.remove("moving-out");
  tablist.querySelector(".drop-here")?.classList.remove("drop-here");
}
window.addEventListener("pointerup", finishDrag);
window.addEventListener("pointercancel", finishDrag);
window.addEventListener("blur", finishDrag);
tablist.addEventListener("auxclick", event => {
  const tab = event.target.closest(".tab");
  if (tab && event.button === 1) send("close", Number(tab.dataset.value));
});

function renderBookmarks(bookmarks) {
  const key = JSON.stringify(bookmarks);
  if (key === previousBookmarkMarkup) return;
  previousBookmarkMarkup = key;
  element("bookmarks-empty").hidden = bookmarks.length > 0;
  const rows = document.createDocumentFragment();
  for (const bookmark of bookmarks) {
    const row = document.createElement("div");
    row.className = "bookmark-row";
    const link = button("bookmark-link", "go", bookmark.url);
    const labels = document.createElement("span");
    const title = document.createElement("strong");
    const url = document.createElement("small");
    title.textContent = bookmark.title || bookmark.url;
    url.textContent = bookmark.url;
    labels.append(title, url);
    link.append(icon("bookmarks"), labels);

    const remove = button("button-icon", "deleteBookmark", bookmark.url);
    remove.title = "Удалить закладку";
    remove.setAttribute("aria-label", `Удалить закладку «${title.textContent}»`);
    remove.append(icon("close"));
    row.append(link, remove);
    rows.append(row);
  }
  element("bookmark-list").replaceChildren(rows);
}

function renderSettings(prefs) {
  if (root.dataset.theme !== prefs.Theme) root.dataset.theme = prefs.Theme;
  const animations = prefs.Animations && !prefs.Eco ? "on" : "off";
  if (root.dataset.animations !== animations) root.dataset.animations = animations;
  root.toggleAttribute("data-eco", prefs.Eco);
  element("eco").checked = prefs.Eco;
  for (const control of document.querySelectorAll(".mode, #animations")) control.disabled = false;
  const mode = prefs.SleepSeconds ? "sleep" : (prefs.LowMemory ? "memory" : "full");
  const modeText = { sleep: "Сон вкладок", memory: "Экономия памяти", full: "Без ограничений" };
  const duration = prefs.SleepSeconds % 60 === 0 ? `${prefs.SleepSeconds / 60} мин` : `${prefs.SleepSeconds} сек`;
  element("performance-mode").textContent = modeText[mode];
  element("performance-detail").textContent = mode === "sleep" ? `Через ${duration} в фоне` :
    (mode === "memory" ? "Меньше памяти в фоне" : "Обычная работа вкладок");

  for (const control of document.querySelectorAll(".wallpaper, .mode")) {
    const current = control.classList.contains("wallpaper") ? prefs.Theme : prefs.Eco ? "eco" : mode;
    control.setAttribute("aria-pressed", control.dataset.value === current);
  }
  if (prefs.Eco) {
    element("performance-mode").textContent = "Экорежим";
    element("performance-detail").textContent = "Сон через 45 сек";
  }
  element("mode-status").textContent = prefs.Eco ? "Экорежим" : modeText[mode];
  element("sleep-setting").hidden = element("limit-setting").hidden = prefs.Eco || !prefs.SleepSeconds;
  element("sleep-now").hidden = !prefs.Eco && !prefs.SleepSeconds;
  element("awake-limit").value = String(prefs.AwakeLimit);
  element("block-fonts").checked = prefs.BlockFonts;
  element("block-sensors").checked = prefs.BlockSensors;
  if (document.activeElement !== element("sleep-seconds") || prefs.SleepSeconds !== state?.prefs.SleepSeconds)
    element("sleep-seconds").value = prefs.SleepSeconds || 120;
  element("block-images").checked = prefs.BlockImages;
  element("animations").checked = prefs.Animations && !prefs.Eco;
  element("restore-tabs").checked = prefs.RestoreTabs;
  element("search-engine").value = prefs.SearchEngine;
}

function renderGoogle(google) {
  const browser = element("google-browser");
  browser.querySelector('[value="chrome"]').disabled = !google.chrome;
  browser.querySelector('[value="edge"]').disabled = !google.edge;
  browser.value = google.browser;
}

function renderVpn(vpn) {
  const busy = vpn.checking || vpn.switching || vpn.preparingTabs || vpn.importing;
  let mode = "off";
  let status = "Выключен";
  if (vpn.switching || vpn.checking) {
    mode = "pending";
    status = vpn.switching ? "Запуск Xray…" : "Проверка соединения…";
  } else if (vpn.running && vpn.verified) {
    mode = "online";
    status = "Подключён";
  } else if (vpn.enabled) {
    mode = "warning";
    status = vpn.running ? "Связь не подтверждена" : "Ожидает подключения";
  }
  root.dataset.vpn = mode;
  element("vpn-button").title = "VPN · " + status;
  element("vpn-state").textContent = vpn.verified && vpn.checkMs != null ? status + " · " + vpn.checkMs + " мс" : status;
  element("vpn-server").textContent = vpn.server || "";
  element("vpn-server").hidden = !vpn.server;
  element("vpn-form").hidden = vpn.running || vpn.switching;
  element("vpn-error").textContent = vpn.error || "";
  element("vpn-error").hidden = !vpn.error;
  element("vpn-stop").hidden = !vpn.enabled;
  element("vpn-stop").disabled = busy;
  element("vpn-stop").textContent = vpn.running ? "Отключить" : "Продолжить напрямую";
  element("vpn-check").hidden = !vpn.running;
  element("vpn-check").disabled = busy;
  element("vpn-connect").hidden = vpn.running || vpn.switching;
  element("vpn-connect").disabled = busy;
  element("vpn-forget").hidden = !vpn.saved;
  element("vpn-forget").disabled = busy;
  const link = element("vpn-link");
  link.required = !vpn.saved;
  link.placeholder = vpn.saved ? "Сохранённый профиль · вставь ссылку для замены" : "https://… или vless://…";
  if (vpn.running || vpn.switching || vpn.importing) link.value = "";
  if (state?.vpn?.saved !== vpn.saved) element("vpn-remember").checked = vpn.saved;
  link.disabled = vpn.importing;
  element("vpn-remember").disabled = vpn.importing;
  renderSubscription(vpn, busy);
}

let saveUnlock;
function renderProtection(next) {
  const {strict,host,notice,file,popup,httpsOffer,runtimeVersion,restartSuggested} = next.protection;
  const shield = element("protection");
  const https = next.address.startsWith("https://") && next.web && !next.loading;
  const local = next.address.startsWith("http://") && next.web && !next.loading;
  shield.classList.toggle("warn",!!(local || next.error || notice || restartSuggested));
  shield.classList.toggle("strict",strict);
  shield.title = [host,strict ? "Строгий режим" : "Защита и адрес сайта",restartSuggested ? "Доступно обновление WebView2" : ""].filter(Boolean).join(" · ");
  element("guard-domain").textContent = host || (next.home ? "Главная страница" : "Нет адреса сайта");
  element("guard-connection").textContent = next.home ? "Здесь можно изменить правила для встроенных вкладок LunacyChr." :
    https ? "Соединение зашифровано по HTTPS. Перед входом проверь домен. Поддельные сайты тоже используют HTTPS." :
    local ? "Локальный адрес. Соединение по HTTP не зашифровано." :
    next.error ? "Страница не открыта." : "Соединение не подтверждено.";
  element("guard-strict").checked = strict;
  element("guard-sensors").checked = strict || next.prefs.BlockSensors;
  element("guard-sensors").disabled = strict;
  element("block-sensors").checked = strict || next.prefs.BlockSensors;
  element("block-sensors").disabled = strict;
  element("guard-runtime").textContent = "WebView2 · " + (runtimeVersion || "версия неизвестна");
  element("guard-update").classList.toggle("available",restartSuggested);
  element("guard-update").textContent = restartSuggested ? "Установлена новая версия движка. Закрой все окна и заново открой браузер." :
    "Для применения обновлений движка периодически закрывай все окна и запускай браузер заново.";
  element("status-https").hidden = !httpsOffer;
  element("status-retry").hidden = httpsOffer;
  if (httpsOffer) element("status-title").textContent = "Переход по HTTP остановлен";
  const prompt = file || popup;
  element("guard-bar").hidden = !!next.dialog || (!prompt && (!notice || next.home));
  element("guard-text").textContent = popup ? "Открыть новую вкладку по запросу сайта?" : file ? "Сохранить файл «" + file.name + "»?" : notice || "";
  element("guard-detail").textContent = popup ? (popup.host ? "Назначение — " + popup.host : "Пустая вкладка. Адрес пока неизвестен.") +
    " Открывай, только если сам нажал на ссылку." : file ? "Источник — " + file.host + ". Содержимое не проверено. Если ты не запрашивал файл, нажми «Отмена»." : "";
  element("guard-stop").textContent = prompt ? "Отмена" : "Понятно";
  element("guard-stop").onclick = () => popup ? send("denyPopup",popup.id) : file ? send("cancelFile",file.id) : send("dismissNotice");
  const save = element("guard-save");
  save.hidden = !prompt;
  save.textContent = popup ? "Открыть" : "Сохранить";
  if ((state?.protection.file || state?.protection.popup)?.id !== prompt?.id || (prompt && state?.dialog !== next.dialog)) {
    clearTimeout(saveUnlock);
    save.disabled = true;
    save.onclick = null;
    if (prompt && !next.dialog) saveUnlock = setTimeout(() => {
      save.onclick = () => send(popup ? "allowPopup" : "saveFile",prompt.id);
      save.disabled = false;
    },900);
  }
}

address.addEventListener("blur", () => {
  if (state) address.value = state.address;
  address.scrollLeft = 0;
});

function renderExtras(next) {
  for (const control of document.querySelectorAll("input.switch[data-option]")) {
    const name = control.dataset.option;
    control.disabled = next.protection.strict && ["BlockPopups", "BlockExternal"].includes(name);
    control.checked = control.disabled || next.prefs[name];
  }
  if (next.dialog === "settings") {
    const {name, http, https, httpName, httpsName} = next.browserDefault;
    const chosen = http && https;
    element("default-status").textContent = chosen ? name + " установлен по умолчанию" :
      (http || https) ? "Осталось выбрать " + name + " для " + (http ? "HTTPS" : "HTTP") : "Ссылки из других приложений";
    for (const [kind, enabled, owner] of [["https",https,httpsName],["http",http,httpName]]) {
      const chip = element("protocol-" + kind);
      chip.classList.toggle("assigned", enabled);
      chip.textContent = kind.toUpperCase() + " · " + owner;
      chip.title = chip.textContent;
    }
    element("default-info").textContent = chosen ? "Если переместишь папку браузера, повтори регистрацию." :
      "Запусти браузер из постоянной папки. Нажми «Сделать основным» и выбери " + name + " в Windows.";
    element("default-browser").textContent = chosen ? "Обновить регистрацию" : "Сделать основным";
    const current = next.tabs.find(t => t.id === next.active);
    const pin = element("pin-current"), sound = element("sound-current");
    pin.querySelector("span").textContent = current.pinned ? "Открепить" : "Закрепить";
    pin.setAttribute("aria-pressed",current.pinned);
    sound.hidden = current.home;
    const audioLabel = next.prefs.MuteSites ? "Включить общий звук" : current.muted ? "Включить звук" : "Заглушить";
    sound.querySelector("span").textContent = audioLabel;
    sound.querySelector("use").setAttribute("href",current.silent ? "#i-muted" : "#i-speaker");
    sound.setAttribute("aria-pressed",current.silent);
    sound.title = next.prefs.MuteSites ? "Вернуть общий звук для всех окон" : "Ctrl+M";
    element("copy-current").hidden = !current.canDuplicate || current.home;
    element("active-title").textContent = current.name;
    const summary = ["Текущая", current.pinned ? (next.prefs.LockPins ? "Защищена" : "Закреплена") : "",
      current.home ? "" : current.silent ? "Без звука" : current.audible ? "Играет звук" : "Звук включён"];
    element("active-meta").textContent = summary.filter(Boolean).join(" · ");
  }
  if (next.dialog !== "transfers") return;
  const list = element("transfer-list");
  list.hidden = !next.downloads.length;
  element("transfers-empty").hidden = !list.hidden;
  element("clear-transfers").disabled = !next.downloads.some(item => item.Status !== "InProgress");
  const size = n => n < 1024 ? n + " Б" : n < 1048576 ? Math.round(n / 1024) + " КБ" : (n / 1048576).toFixed(1) + " МБ";
  list.replaceChildren(...next.downloads.map(item => {
    const row = document.createElement("div");
    row.className = "setting";
    const text = document.createElement("span");
    const name = document.createElement("strong");
    name.dir = "auto";
    name.textContent = item.Name;
    const detail = document.createElement("small");
    const done = item.Status === "Completed";
    detail.textContent = item.Host + " · " + size(item.Bytes) + (!done && item.Total ? " из " + size(item.Total) : "");
    text.append(name,detail);
    const status = document.createElement("small");
    status.textContent = done ? "Завершено" : item.Status === "Interrupted" ? "Прервано" : "Загрузка…";
    row.append(icon(done ? "check" : "download"), text, status);
    return row;
  }));
}

function render(next) {
  renderTabs(next);
  renderBookmarks(next.bookmarks);
  renderSettings(next.prefs);
  const asleep = next.tabs.filter(t => t.asleep).length;
  const awake = next.tabs.filter(t => t.loaded && !t.asleep).length;
  element("tab-count").textContent = `Вкладки · ${next.tabs.length}    Работающие страницы · ${awake}    Спят · ${asleep}`;
  const candidates = next.tabs.filter(t => t.loaded && !t.asleep && t.id !== next.active);
  const canSleep = candidates.some(t => !t.loading && !t.audible && !(t.pinned && next.prefs.KeepPinsAwake));
  element("sleep-now").disabled = !canSleep;
  const help = element("sleep-hint");
  help.hidden = canSleep || element("sleep-now").hidden;
  help.textContent = !candidates.length ? "Для сна нужна открытая в фоне страница сайта." :
    candidates.every(t => t.pinned && next.prefs.KeepPinsAwake) ? "Закреплённые вкладки исключены из сна в настройках." :
    "Сейчас нет подходящих вкладок. Звучащие и загружаемые страницы остаются активными.";
  renderGoogle(next.google);
  renderVpn(next.vpn);
  const changedTab = state?.active !== next.active;
  if (changedTab || document.activeElement !== address) address.value = next.address;
  if (changedTab) homeSearch.value = "";

  element("back").disabled = !next.canBack;
  element("forward").disabled = !next.canForward;
  const reload = element("reload");
  const reloadLabel = next.loading ? "Остановить загрузку" : "Обновить";
  reload.disabled = next.home;
  reload.title = reloadLabel;
  reload.setAttribute("aria-label", reloadLabel);
  reload.querySelector("use").setAttribute("href", `#i-${next.loading ? "close" : "reload"}`);
  const star = element("star");
  star.disabled = !next.canBookmark;
  star.setAttribute("aria-pressed", next.bookmarked);
  star.title = next.bookmarked ? "Убрать из закладок" : "Добавить в закладки";
  star.setAttribute("aria-label", star.title);
  renderExtras(next);
  element("downloads").setAttribute("aria-expanded", String(next.downloadsOpen));
  element("vpn-button").setAttribute("aria-expanded", String(next.dialog === "vpn"));

  element("home").hidden = !next.home || Boolean(next.dialog);
  element("page-status").hidden = Boolean(next.dialog) || next.home || (next.web && !next.error);
  element("status-title").textContent = next.error ? "Страница не открылась" : "Открываем страницу";
  element("status-text").textContent = next.error || next.address;
  element("status-buttons").hidden = !next.error;
  element("panel").hidden = !next.dialog;
  for (const panel of ["settings", "profile", "bookmarks", "vpn", "history", "finder","security","transfers"]) element(panel).hidden = next.dialog !== panel;
  renderProtection(next);
  element("status-vpn").hidden = !next.waitingForVpn;
  if (next.waitingForVpn) {
    element("status-title").textContent = "Загрузка приостановлена";
    element("status-text").textContent = "Дождись подключения или выбери режим соединения в панели VPN.";
    element("status-buttons").hidden = true;
  }
  updateFinder(next, state);
  updateHistoryPanel(next, state);
  if (next.dialog !== "vpn") {
    element("vpn-link").value = "";
    element("subscription-confirm").hidden = true;
  }
  if (state?.dialog !== next.dialog || changedTab) window.scrollTo(0, 0);
  if (revealAudio && next.dialog === "settings") {
    revealAudio = false;
    const toggle = document.querySelector("input[data-option=MuteSites]");
    toggle.scrollIntoView({block:"center"});
    toggle.focus({preventScroll:true});
  }
  state = next;

  if (next.message) {
    clearTimeout(toastTimeout);
    element("toast").textContent = next.message;
    element("toast").hidden = false;
    toastTimeout = setTimeout(() => { element("toast").hidden = true; }, 5000);
  }
}

function measureChrome() {
  const height = Math.round(element("chrome").getBoundingClientRect().height * window.devicePixelRatio);
  if (reportedHeight !== height) {
    reportedHeight = height;
    send("layout", height);
  }
}

bridge.addEventListener("message", event => {
  if (event.data.visitList) { receiveVisits(event.data); return; }
  if (event.data.focusAddress) {
    address.focus();
    address.select();
  } else render(event.data);
});

// The native flyout can lose focus before the toolbar receives the click.
let closeDownloads = false;
element("downloads").addEventListener("pointerdown", () => { closeDownloads = state?.downloadsOpen; });
document.addEventListener("click", event => {
  const control = event.target.closest("button[data-action]");
  if (!control || control.disabled) return;
  let value = control.dataset.value;
  if (control.id === "downloads" && event.detail && closeDownloads) value = "close";
  if (control.id === "sound-current" && state?.prefs.MuteSites) {
    bridge.postMessage({ action:"option",name:"MuteSites",value:false });
    return;
  }
  if (control.classList.contains("tab-sound") && state?.prefs.MuteSites) {
    revealAudio = true;
    send("panel", "settings");
    return;
  }
  if (control.dataset.action === "go" && control.closest(".shortcuts")) {
    send("homeSearch",value);
    return;
  }
  if (["close", "select", "reopen", "muteTab"].includes(control.dataset.action) && value) value = Number(value);
  if (control.dataset.action === "panel" && state?.dialog === value) value = undefined;
  send(control.dataset.action, value);
});

document.addEventListener("change", event => {
  if (event.target.dataset.option) {
    bridge.postMessage({ action:"option", name:event.target.dataset.option, value:event.target.checked });
    return;
  }
  const control = event.target.closest("[data-change]");
  if (control) send(control.dataset.change, control.type === "checkbox" ? control.checked : control.value);
});

for (const [form, input] of [["address-form", address], ["home-form", homeSearch]]) {
  element(form).addEventListener("submit", event => {
    event.preventDefault();
    const query = input.value.trim();
    if (query) {
      input.blur();
      if (/vless:|connect\.sigmavpn\.online\/access/i.test(query)) {
        input.value = input === address ? state.address : "";
        element("vpn-link").value = query;
        updateImportButton();
        send("panel", "vpn");
        return;
      }
      send(input === homeSearch ? "homeSearch" : "go", query);
    }
  });
}

element("vpn-form").addEventListener("submit", event => {
  event.preventDefault();
  bridge.postMessage({
    action: "vpnConnect",
    value: element("vpn-link").value.trim(),
    remember: element("vpn-remember").checked
  });
});

element("sleep-form").addEventListener("submit", event => {
  event.preventDefault();
  send("sleep", element("sleep-seconds").valueAsNumber);
});

document.addEventListener("keydown", event => {
  if (document.querySelector("#studio[open]")) return;
  if (event.ctrlKey && !event.altKey && event.shiftKey && event.code === "KeyA") {
    event.preventDefault();
    if (!event.repeat) send("panel", state?.dialog === "finder" ? undefined : "finder");
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyJ") {
    event.preventDefault();
    if (!event.repeat) send("downloads");
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyH") {
    event.preventDefault();
    if (!event.repeat) send("panel", state?.dialog === "history" ? undefined : "history");
    return;
  }
  let action;
  if (event.code === "Escape" && drag) { finishDrag(); return; }
  if (event.ctrlKey && !event.altKey && event.shiftKey && event.code === "KeyM") {
    event.preventDefault();
    if (!event.repeat && state) send("detach",state.active);
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === "KeyN") {
    event.preventDefault();
    if (!event.repeat) send("newWindow");
    return;
  }
  if (event.ctrlKey && !event.altKey && ((event.shiftKey && event.code === "KeyK") || (!event.shiftKey && event.code === "KeyM"))) {
    event.preventDefault();
    if (!event.repeat) send(event.shiftKey ? "duplicate" : "muteTab");
    return;
  }
  if (event.ctrlKey && !event.altKey && event.shiftKey && event.code === "KeyP") {
    event.preventDefault();
    if (!event.repeat) send("pin");
    return;
  }
  if (event.ctrlKey && !event.altKey && event.shiftKey && event.code === "KeyT") action = "reopen";
  if (event.ctrlKey && !event.altKey && event.code === "Tab") action = event.shiftKey ? "previousTab" : "nextTab";
  if (!action && event.ctrlKey && !event.altKey && !event.shiftKey) action = { KeyT: "new", KeyL: "focus", KeyW: "close", KeyD: "bookmark" }[event.code];
  if (event.code === "F5") action = "reload";
  if (event.altKey && event.code === "ArrowLeft") action = "back";
  if (event.altKey && event.code === "ArrowRight") action = "forward";
  if (event.code === "Escape" && state?.dialog) action = "panel";
  if (action) {
    event.preventDefault();
    send(action, action === "close" ? state?.active : undefined);
  }
});

new ResizeObserver(measureChrome).observe(element("chrome"));
window.addEventListener("resize", measureChrome);
window.addEventListener("DOMContentLoaded", () => {
  measureChrome();
  send("ready");
});
