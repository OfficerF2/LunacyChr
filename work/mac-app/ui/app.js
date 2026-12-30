"use strict";

const bridge = window.lunacy;
const element = id => document.getElementById(id);
const address = element("address");
const homeSearch = element("home-search");
const tablist = element("tablist");
const root = document.documentElement;
const svgNs = "http://www.w3.org/2000/svg";
let state;
let previousTabMarkup;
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
  const markup = JSON.stringify([next.active, next.tabs]);
  if (markup === previousTabMarkup) return;
  previousTabMarkup = markup;
  const inFocus = tablist.contains(document.activeElement) ? document.activeElement : null;
  const fragment = document.createDocumentFragment();
  let selected;

  for (const tab of next.tabs) {
    const active = tab.id === next.active;
    const wrapper = document.createElement("div");
    wrapper.className = active ? "tab-item current" : "tab-item";
    const tabButton = button("tab", "select", tab.id);
    tabButton.setAttribute("role", "tab");
    tabButton.setAttribute("aria-selected", active);
    tabButton.title = (tab.asleep ? `${tab.name} · Спит` : tab.name) + "\nПотяни вниз для нового окна или нажми правой кнопкой";

    let glyph = icon(tab.home ? "mark" : (tab.asleep ? "sleep" : "globe"));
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
    wrapper.append(tabButton, close);
    fragment.append(wrapper);
    if (active) selected = wrapper;
  }

  tablist.replaceChildren(fragment);
  if (state?.active !== next.active) selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
  drag = { id: Number(tab.dataset.value), pointer: event.pointerId, x: event.clientX, y:event.clientY };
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
  drag.target = Number(target?.querySelector(".tab").dataset.value);
  for (const item of tablist.children) {
    item.classList.toggle("drop-here", item === target && drag.id !== drag.target);
    item.classList.toggle("moving-out",out && Number(item.querySelector(".tab").dataset.value)===drag.id);
  }
});
function finishDrag(event) {
  if (!drag) return;
  if (drag.moving && event?.type === "pointerup" && drag.pointer === event.pointerId) {
    if (outsideStrip(event)) {
      bridge.postMessage({action:"dropTab",value:drag.id,
        x:Math.round(event.clientX),y:Math.round(event.clientY)});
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
  const modeText = { sleep: "Сон вкладок", memory: "Тихий фон", full: "Без ограничений" };
  const duration = prefs.SleepSeconds % 60 === 0 ? `${prefs.SleepSeconds / 60} мин` : `${prefs.SleepSeconds} сек`;
  element("performance-mode").textContent = modeText[mode];
  element("performance-detail").textContent = mode === "sleep" ? `Через ${duration} в фоне` :
    (mode === "memory" ? "Фоновые таймеры ограничены" : "Обычная работа вкладок");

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
  element("guard-runtime").textContent = "Chromium · " + (runtimeVersion || "версия неизвестна");
  element("guard-update").classList.toggle("available",restartSuggested);
  element("guard-update").textContent = restartSuggested ? "Установлена новая версия движка. Закрой все окна и заново открой браузер." :
    "Движок обновляется вместе с приложением. Устанавливай новые версии LunacyChr.";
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

function render(next) {
  renderTabs(next);
  renderBookmarks(next.bookmarks);
  renderSettings(next.prefs);
  const asleep = next.tabs.filter(t => t.asleep).length;
  const awake = next.tabs.filter(t => t.loaded && !t.asleep).length;
  element("tab-count").textContent = `Вкладки · ${next.tabs.length}    Работающие страницы · ${awake}    Спят · ${asleep}`;
  const candidates = next.tabs.filter(t => t.loaded && !t.asleep && t.id !== next.active);
  const canSleep = candidates.some(t => !t.loading && !t.audible && !(t.pinned && next.prefs.KeepPinsAwake) && !t.home);
  element("sleep-now").disabled = !canSleep;
  const help = element("sleep-hint");
  help.hidden = canSleep || element("sleep-now").hidden;
  help.textContent = !candidates.length ? "Для сна нужна открытая в фоне страница сайта." :
    candidates.every(t => t.pinned && next.prefs.KeepPinsAwake) ? "Закреплённые вкладки исключены из сна в настройках." :
    "Сейчас нет подходящих вкладок. Звучащие и загружаемые страницы остаются активными.";
  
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
  element("downloads").hidden = !next.web;

  element("home").hidden = !next.home || Boolean(next.dialog);
  element("page-status").hidden = Boolean(next.dialog) || next.home || (next.web && !next.error);
  element("status-title").textContent = next.error ? "Страница не открылась" : "Открываем страницу";
  element("status-text").textContent = next.error || next.address;
  element("status-buttons").hidden = !next.error;
  element("panel").hidden = !next.dialog;
  for (const panel of ["settings", "profile", "bookmarks", "vpn", "history", "finder","security"]) element(panel).hidden = next.dialog !== panel;
  renderProtection(next);
  updateFinder(next, state);
  updateHistoryPanel(next, state);
  if (next.dialog !== "vpn") {
    element("vpn-link").value = "";
    element("subscription-confirm").hidden = true;
  }
  if (state?.dialog !== next.dialog || changedTab) window.scrollTo(0, 0);
  state = next;

  if (next.message) {
    clearTimeout(toastTimeout);
    element("toast").textContent = next.message;
    element("toast").hidden = false;
    toastTimeout = setTimeout(() => { element("toast").hidden = true; }, 5000);
  }
}

function measureChrome() {
  const height = Math.round(element("chrome").getBoundingClientRect().height);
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

document.addEventListener("click", event => {
  const control = event.target.closest("button[data-action]");
  if (!control || control.disabled) return;
  let value = control.dataset.value;
  if (["close", "select", "reopen"].includes(control.dataset.action)) value = Number(value);
  if (control.dataset.action === "panel" && state?.dialog === value) value = undefined;
  send(control.dataset.action, value);
});

document.addEventListener("change", event => {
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
      send("go", query);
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
  let action;
  if (event.code === "Escape" && drag) { finishDrag(); return; }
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
