"use strict";

let selectedServer = 0;
let displayedRevision;

function updateImportButton(importing = false) {
  const subscriptionLink = /^https:\/\//i.test(element("vpn-link").value.trim());
  const action = displayedRevision === undefined ? "Загрузить серверы" : "Заменить подписку";
  element("vpn-connect").textContent = importing ? "Загрузка…" : subscriptionLink ? action : "Подключить";
}

function traffic(bytes) {
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return bytes.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + " " + units[unit];
}

function filterServers() {
  const query = element("server-search").value.trim().toLocaleLowerCase("ru");
  let visible = 0;
  for (const row of element("server-list").children) {
    row.hidden = !row.dataset.filter.includes(query);
    if (!row.hidden) visible++;
  }
  element("server-count").textContent = visible ? String(visible) : "Нет совпадений";
}

function renderSubscription(vpn, busy) {
  const sub = vpn.subscription;
  if (!sub) displayedRevision = undefined;
  updateImportButton(vpn.importing);
  element("subscription-error").textContent = vpn.importError || "";
  element("subscription-error").hidden = !vpn.importError;
  element("subscription").hidden = !sub;
  element("vpn-info").hidden = !!sub;
  element("vpn").classList.toggle("has-subscription", !!sub);
  if (!sub) {
    element("server-list").replaceChildren();
    return;
  }

  element("subscription-refresh").disabled = busy;
  element("subscription-delete").disabled = busy || sub.active >= 0;
  element("subscription-delete").title = sub.active >= 0 ? "Сначала отключи VPN" : "";
  if (busy) element("subscription-confirm").hidden = true;
  if (displayedRevision !== sub.revision) {
    displayedRevision = sub.revision;
    selectedServer = sub.selected;
    element("subscription-title").textContent = sub.title;
    const updated = new Date(sub.updated * 1000).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
    const interval = sub.hours === 1 ? "Раз в час" : "Интервал " + sub.hours + " ч";
    element("subscription-time").textContent = "Обновлено " + updated + " · " + interval;
    const usage = [];
    if (sub.used != null) usage.push("Использовано " + traffic(sub.used));
    if (sub.total != null) usage.push((usage.length ? "из " : "Лимит ") + traffic(sub.total));
    element("subscription-usage").textContent = usage.join(" ");
    element("subscription-remaining").textContent = sub.total && sub.used != null
      ? "Осталось " + traffic(Math.max(0, sub.total - sub.used)) : "";
    element("subscription-expiry").textContent = sub.expires
      ? "До " + new Date(sub.expires * 1000).toLocaleDateString("ru-RU") : "";
    const meter = element("subscription-meter");
    meter.hidden = !sub.total || sub.used == null;
    meter.max = sub.total || 1;
    meter.value = sub.used || 0;
    element("subscription-save-status").textContent = sub.saved ? "Сохранено в Windows" : "До закрытия браузера";
    element("subscription-skipped").textContent = "Пропущено несовместимых серверов — " + sub.skipped;
    element("subscription-skipped").hidden = !sub.skipped;
    element("subscription-confirm").hidden = true;
    element("server-search").value = "";
    const rows = document.createDocumentFragment();
    for (const [index, server] of sub.servers.entries()) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "server-row";
      row.dataset.filter = (server.name + " " + server.transport).toLocaleLowerCase("ru");
      const labels = document.createElement("span");
      const name = document.createElement("strong");
      const transport = document.createElement("small");
      const action = document.createElement("span");
      name.textContent = server.name;
      transport.textContent = "VLESS · " + server.transport;
      labels.append(name, transport);
      action.className = "server-action";
      row.append(labels, action);
      row.addEventListener("click", () => {
        selectedServer = index;
        bridge.postMessage({ action: "subConnect", value: index, revision: sub.revision });
      });
      rows.append(row);
    }
    element("server-list").replaceChildren(rows);
    filterServers();
  }
  for (const [index, row] of [...element("server-list").children].entries()) {
    const current = sub.active === index;
    row.classList.toggle("selected-server", selectedServer === index);
    row.classList.toggle("active-server", current);
    row.disabled = busy || (current && vpn.verified);
    row.lastElementChild.textContent = current
      ? (vpn.verified ? "Подключён" : busy ? "Проверка…" : "Повторить")
      : sub.active >= 0 ? "Переключить" : "Подключить";
  }
}

element("vpn-link").addEventListener("input", () => updateImportButton());
element("server-search").addEventListener("input", filterServers);
element("subscription-delete").addEventListener("click", () => { element("subscription-confirm").hidden = false; });
element("subscription-cancel").addEventListener("click", () => { element("subscription-confirm").hidden = true; });
