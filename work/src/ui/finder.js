"use strict";

const updateFinder = (() => {
  const input = element("find-query");
  const list = element("find-list");
  let signature, rows = [], selected;
  function choose(row) {
    selected?.classList.remove("chosen");
    selected = row;
    selected?.classList.add("chosen");
  }

  function draw(model, reset) {
    const query = input.value.toLocaleLowerCase().trim().split(/\s+/);
    const previous = !reset && selected?.dataset.value;
    const groups = document.createDocumentFragment();
    rows = [];
    for (const [title, tabs, action] of [
      ["Открытые", model.tabs, "select"], ["Недавно закрытые", model.recent, "reopen"]
    ]) {
      const group = document.createElement("div");
      group.className = "visit-group";
      for (const tab of tabs) {
        const text = (tab.name + " " + (tab.host || "")).toLocaleLowerCase();
        if (!query.every(word => text.includes(word))) continue;
        const row = button("visit-open", action, tab.id);
        const info = document.createElement("span");
        const name = document.createElement("strong");
        name.textContent = (tab.pinned ? "Закреплена · " : "") + tab.name;
        info.append(name);
        if (tab.host) {
          const host = document.createElement("small");
          host.textContent = tab.host;
          info.append(host);
        }
        const badge = document.createElement("em");
        badge.textContent = action === "reopen" ? "Восстановить" :
          tab.id === model.active ? "Текущая" : tab.asleep ? "Спит" : "Перейти";
        row.append(icon(action === "reopen" ? "history" : tab.home ? "mark" : "globe"), info, badge);
        group.append(row);
        rows.push(row);
      }
      if (!group.childElementCount) continue;
      const label = document.createElement("h2");
      label.textContent = title + " · " + group.childElementCount;
      groups.append(label, group);
    }
    list.replaceChildren(groups);
    choose(rows.find(row => row.dataset.value === previous) || rows[0]);
    element("find-count").textContent = rows.length ? "Найдено · " + rows.length : "Совпадений нет";
    element("find-hint").textContent = model.history.recording ?
      "Ctrl+Shift+T откроет последнюю закрытую страницу. В этом окне запоминаются до 12 адресов." :
      "Запись истории отключена. Закрытые страницы не запоминаются.";
  }

  input.addEventListener("input", () => draw(state, true));
  input.addEventListener("keydown", event => {
    if (event.isComposing || !rows.length) return;
    if (event.key === "Enter") {
      event.preventDefault();
      selected.click();
    } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      choose(rows[(rows.indexOf(selected) + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]);
      selected.scrollIntoView({block:"nearest"});
    }
  });

  return (next, old) => {
    const open = next.dialog === "finder";
    element("find-tabs").setAttribute("aria-expanded", open);
    if (!open) {
      if (old?.dialog === "finder") {
        input.value = "";
        list.replaceChildren();
        rows = [];
        selected = signature = null;
      }
      return;
    }
    const key = JSON.stringify([next.tabs, next.recent, next.active, next.history.recording]);
    if (key !== signature) draw(next, false);
    signature = key;
    if (old?.dialog !== "finder") input.focus({preventScroll:true});
  };
})();
