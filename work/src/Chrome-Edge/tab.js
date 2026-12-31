"use strict";

const engines = {
  google: "https://www.google.com/search?q=",
  bing: "https://www.bing.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  yandex: "https://yandex.ru/search/?text="
};

function webAddress(text) {
  try {
    const url = new URL(text);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function resolveInput(input, engine) {
  const value = input.trim();
  if (!value || /vless:|connect\.sigmavpn\.online\/access/i.test(value)) return null;
  if (/^https?:\/\//i.test(value)) return webAddress(value)?.href ?? null;

  if (!/\s/.test(value)) {
    const tentative = webAddress(`https://${value}`);
    if (tentative?.hostname === "localhost" || tentative?.hostname === "127.0.0.1" || tentative?.hostname === "[::1]")
      return webAddress(`http://${value}`)?.href ?? null;
    if (tentative?.hostname.includes(".") || tentative?.hostname.startsWith("[")) return tentative.href;
  }

  const search = Object.hasOwn(engines, engine) ? engines[engine] : engines.google;
  return search + encodeURIComponent(value);
}

const id = name => document.getElementById(name);
const themeButtons = [...document.querySelectorAll("button[data-theme]")];
const storageKey = "hoshizora-start-v1";
const defaults = { theme: "kyoto", engine: "google", motion: true };

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return {
      theme: ["kyoto","aurora","sea","shrine","cosmos","winter"].includes(saved?.theme) ? saved.theme : defaults.theme,
      engine: Object.hasOwn(engines, saved?.engine) ? saved.engine : defaults.engine,
      motion: saved?.motion !== false
    };
  } catch {
    return { ...defaults };
  }
}

let settings = restore();

function render() {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.dataset.motion = settings.motion ? "on" : "off";
  id("engine").value = settings.engine;
  id("motion").checked = settings.motion;
  for (const button of themeButtons) button.setAttribute("aria-pressed", button.dataset.theme === settings.theme);
}

function save(changes) {
  settings = { ...settings, ...changes };
  try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* The page can still be used with transient settings. */ }
  render();
}

for (const button of themeButtons) button.addEventListener("click", () => save({ theme: button.dataset.theme }));
id("engine").addEventListener("change", event => save({ engine: event.target.value }));
id("motion").addEventListener("change", event => save({ motion: event.target.checked }));
id("open-settings").addEventListener("click", () => id("settings").showModal());

id("query").addEventListener("input", () => { id("search-error").hidden = true; });
id("search").addEventListener("submit", event => {
  event.preventDefault();
  const destination = resolveInput(id("query").value, settings.engine);
  if (destination && document.documentElement.dataset.open === "new") window.open(destination, "_blank", "noopener,noreferrer");
  else if (destination) location.assign(destination);
  else id("search-error").hidden = false;
});

id("browser-performance").addEventListener("click", async () => {
  const address = /\bEdg\//.test(navigator.userAgent) ? "edge://settings/system/managePerformance" : "chrome://settings/performance";
  if (globalThis.chrome?.tabs?.create) {
    try { await chrome.tabs.create({ url: address }); return; } catch { /* Offer the browser's internal address. */ }
  }
  id("performance-help").hidden = false;
  id("performance-address").value = address;
  id("performance-address").select();
});

window.addEventListener("storage", event => {
  if (event.key === storageKey || event.key === null) {
    settings = restore();
    render();
  }
});
render();
