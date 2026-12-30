using System;
using System.Linq;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private void ReceiveMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (closing || args.Source != ShellUrl || shell.CoreWebView2.Source != ShellUrl || active == null) return;
        JObject command;
        try { command = JObject.Parse(args.WebMessageAsJson); }
        catch (JsonException) { return; }
        string value = command["value"]?.Type == JTokenType.String ? command.Value<string>("value") : null;
        int number = command["value"]?.Type == JTokenType.Integer ? command.Value<int>("value") : 0;
        bool enabled = command["value"]?.Type == JTokenType.Boolean && command.Value<bool>("value");

        var action = command.Value<string>("action");
        switch (action)
        {
            case "strict": ChangeProtection(enabled); break;
            case "defaultBrowser" when dialog == "settings":
                Notify(DefaultBrowser.Choose());
                break;
            case "windowsDefaults" when dialog == "settings":
                Notify(DefaultBrowser.OpenSettings(false));
                break;
            case "checkDefault" when dialog == "settings":
                CheckDefaultBrowser();
                Notify(httpDefault && httpsDefault ? "LunacyChr открывает оба типа ссылок." : "Проверено. Текущие приложения показаны рядом с HTTP и HTTPS.");
                break;
            case "muteTab": ToggleMute(number == 0 ? active : tabs.Find(t => t.Id == number)); break;
            case "duplicate": DuplicateTab(number == 0 ? active : tabs.Find(t => t.Id == number)); break;
            case "option" when dialog is "settings" or "security":
                if (command["value"]?.Type == JTokenType.Boolean) ChangeOption(command.Value<string>("name"), enabled);
                break;
            case "openDownloads" when dialog == "transfers": OpenDownloadsFolder(); break;
            case "clearTransfers" when dialog == "transfers":
                transfers.RemoveAll(t => t.Status != "InProgress");
                RefreshTransfers();
                break;
            case "toolbarHome": if (data.HomeNewTab) NewTabAndFocus(); else ShowHome(); break;
            case "homeSearch": GoToAddress(value, data.SearchNewTab); break;
            case "dismissNotice": active.Notice = null; SendState(); break;
            case "allowPopup":
            case "denyPopup":
                if (active.Popup?.Id == number && dialog == null)
                    active.Popup.Answer(action == "allowPopup");
                break;
            case "saveFile":
            case "cancelFile":
                if (active.Download?.Id == number && dialog == null)
                {
                    active.Download.Finish(action == "saveFile");
                    SendState();
                }
                break;
            case "tryHttps":
                if (active.HttpsOffer != null && active.Error != null) Navigate(active, active.HttpsOffer);
                break;
            case "siteEffects": SetSiteEffects(command); break;
            case "vpnConnect": _ = ConnectVpnAsync(value, command.Value<bool?>("remember") == true); break;
            case "vpnStop": DisconnectVpn(); break;
            case "vpnCheck": _ = CheckVpnAsync(); break;
            case "vpnForget": ForgetVpn(); break;
            case "subRefresh": RefreshSubscription(); break;
            case "subForget": ForgetSubscription(); break;
            case "subConnect": _ = SelectServerAsync(number, command.Value<long?>("revision")); break;
            case "ready": WindowReady(); break;
            case "newWindow": BeginInvoke(new Action(() => OpenWindow())); break;
            case "detach":
                var detached = tabs.Find(t => t.Id == number);
                bool beside = command.Value<bool?>("beside") == true;
                if (detached != null) BeginInvoke(new Action(() => OpenWindow(detached, beside: beside)));
                break;
            case "tabMenu":
                var clicked = tabs.Find(t => t.Id == number);
                if (clicked != null) BeginInvoke(new Action(() => TabMenu(clicked)));
                break;
            case "dropTab":
                var dropped = tabs.Find(t => t.Id == number);
                var dropPoint = PointToScreen(new System.Drawing.Point(command.Value<int>("x"), command.Value<int>("y")));
                if (dropped != null) BeginInvoke(new Action(() => DropTab(dropped, dropPoint)));
                break;
            case "layout": chromeHeight = Math.Max(74, Math.Min(number, 450)); PlaceViewport(); break;
            case "new": NewTabAndFocus(); break;
            case "reopen": ReopenTab(number); break;
            case "nextTab": CycleTab(1); break;
            case "previousTab": CycleTab(-1); break;
            case "moveTab":
                var moved = tabs.Find(t => t.Id == number);
                int position = tabs.FindIndex(t => t.Id == command.Value<int?>("target"));
                if (moved != null && position >= 0 && tabs[position] != moved && tabs[position].Pinned == moved.Pinned)
                {
                    tabs.Remove(moved);
                    tabs.Insert(position, moved);
                    ScheduleSave();
                    SendState();
                }
                break;
            case "pin": TogglePin(number == 0 ? active : tabs.Find(t => t.Id == number)); break;
            case "toggleVpn": ShowPanel(dialog == "vpn" ? null : "vpn"); break;
            case "select": SelectTab(tabs.Find(tab => tab.Id == number)); break;
            case "close": CloseTab(tabs.Find(tab => tab.Id == number)); break;
            case "home": ShowHome(); break;
            case "back": GoBack(); break;
            case "forward": if (!active.AtHome && active.View?.CoreWebView2?.CanGoForward == true) active.View.CoreWebView2.GoForward(); break;
            case "reload": ReloadOrStop(); break;
            case "go": GoToAddress(value); break;
            case "focus": FocusAddress(); break;
            case "downloads": ToggleDownloads(value == "close"); break;
            case "bookmark": ToggleBookmark(); break;
            case "visits": SendVisits(); break;
            case "deleteVisit": DeleteVisits(value, false); break;
            case "clearVisits": DeleteVisits(null, true); break;
            case "keepHistory":
                data.KeepHistory = enabled;
                if (!enabled) recentlyClosed.Clear();
                Save();
                SendState();
                break;
            case "deleteBookmark": data.Bookmarks.RemoveAll(item => item.Url == value); Save(); SendState(); break;
            case "panel": ShowPanel(value); break;
            case "theme": if (BrowserData.IsTheme(value)) { data.Theme = value; Save(); SendState(); } break;
            case "search": if (value is "google" or "bing" or "duckduckgo" or "yandex") { data.SearchEngine = value; Save(); SendState(); } break;
            case "performance": SetPerformance(value); break;
            case "sleep":
                if (number >= 15 && number <= 3600 && data.SleepSeconds != 0)
                {
                    data.SleepSeconds = data.LastSleepSeconds = number;
                    Save();
                    Notify($"Задержка сна сохранена — {number} сек.");
                }
                break;
            case "images": data.BlockImages = enabled; Save(); Notify("Настройка изображений применится при следующей загрузке страницы."); break;
            case "fonts": data.BlockFonts = enabled; Save(); Notify("Обнови открытую страницу для применения настройки шрифтов."); break;
            case "sensors": data.BlockSensors = enabled; Save(); Notify("Настройка применяется к новым запросам доступа."); break;
            case "awakeLimit":
                if (int.TryParse(value, out int limit) && limit is 0 or 1 or 3 or 5 or 10)
                {
                    data.AwakeLimit = limit;
                    Save();
                    SendState();
                }
                break;
            case "sleepNow": if (data.SleepDelay() > 0) _ = SleepBackgroundTabsAsync(true); break;
            case "eco":
                data.Eco = enabled;
                ApplyMemoryPolicy();
                Save();
                SendState();
                break;
            case "animations":
                data.Animations = enabled;
                if (enabled && data.Eco)
                {
                    data.Eco = false;
                    foreach (var window in windows) window.ApplyMemoryPolicy();
                    message = "Анимации включены. Экорежим выключен.";
                }
                Save();
                SendState();
                break;
            case "restore": data.RestoreTabs = enabled; Save(); SendState(); break;
            case "googleBrowser": SelectSiteBrowser(value); break;
        }
        if (action is "theme" or "performance" or "search" or "sleep" or "images" or "fonts" or "sensors"
            or "awakeLimit" or "eco" or "animations" or "restore" or "googleBrowser" or "keepHistory"
            or "bookmark" or "deleteBookmark")
        {
            foreach (var other in windows.Where(w => w != this && w.ready))
            {
                if (action is "performance" or "eco") other.ApplyMemoryPolicy();
                other.SendState();
            }
        }
    }

    private void ShowPanel(string name)
    {
        dialog = name is "settings" or "bookmarks" or "profile" or "vpn" or "history" or "finder" or "security" or "transfers" ? name : null;
        if (dialog == "settings") CheckDefaultBrowser();
        if (dialog != null && active.View?.CoreWebView2 is CoreWebView2 core && core.IsDefaultDownloadDialogOpen)
            core.CloseDefaultDownloadDialog();
        UpdateDisplay();
        if (dialog == "finder") shell.Focus();
    }

    private void GoToAddress(string input, bool newTab = false)
    {
        if (input?.IndexOf("vless:", StringComparison.OrdinalIgnoreCase) >= 0 ||
            input?.IndexOf("connect.sigmavpn.online/access", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            ShowPanel("vpn");
            return;
        }
        var uri = WebAddress.Resolve(input, data.SearchEngine);
        if (uri == null)
        {
            Notify("Введите корректный адрес или поисковый запрос.");
            return;
        }
        if (newTab) AddTab(uri, true);
        else Navigate(active, uri);
    }

    private void SelectSiteBrowser(string browser)
    {
        if (browser is not ("default" or "chrome" or "edge") || !siteBrowser.IsAvailable(browser)) return;
        data.GoogleBrowser = browser;
        Save();
        SendState();
    }

    private void SetPerformance(string value)
    {
        switch (value)
        {
            case "sleep": data.SleepSeconds = data.LastSleepSeconds; data.LowMemory = false; break;
            case "memory": data.SleepSeconds = 0; data.LowMemory = true; break;
            case "full": data.SleepSeconds = 0; data.LowMemory = false; break;
            default: return;
        }
        data.Eco = false;
        ApplyMemoryPolicy();
        Save();
        SendState();
    }

    private void ToggleBookmark()
    {
        if (active == null || active.AtHome || active.Address == null) return;
        if (!WebAddress.CanPersist(active.Address))
        {
            Notify("Временную ссылку входа нельзя добавить в закладки.");
            return;
        }
        string url = active.Address.AbsoluteUri;
        if (data.Bookmarks.RemoveAll(item => item.Url == url) > 0) Notify("Закладка удалена.");
        else if (data.Bookmarks.Count >= 100) Notify("Достигнут предел в 100 закладок.");
        else
        {
            data.Bookmarks.Insert(0, new Bookmark { Title = active.Label, Url = url });
            Notify("Страница добавлена в закладки.");
        }
        Save();
    }

    private void NewTabAndFocus()
    {
        if (AddTab(null, true) != null) FocusAddress();
    }

    private void FocusAddress()
    {
        RestoreSite();
        if (dialog != null) ShowPanel(null);
        shell.Focus();
        if (ready) shell.CoreWebView2.PostWebMessageAsJson("{\"focusAddress\":true}");
    }

    private void CycleTab(int step) => SelectTab(tabs[(tabs.IndexOf(active) + tabs.Count + step) % tabs.Count]);

    private bool HandleTabShortcut(Keys keyData)
    {
        switch (keyData)
        {
            case Keys.Escape when fullscreenTab != null:
            case Keys.F11 when fullscreenTab != null:
                RestoreSite();
                return true;
            case Keys.F11 when CanExpand(active):
                ExpandSite(active);
                return true;
            case Keys.Control | Keys.N: BeginInvoke(new Action(() => OpenWindow())); return true;
            case Keys.Control | Keys.Shift | Keys.M:
                var selected = active;
                BeginInvoke(new Action(() => OpenWindow(selected)));
                return true;
            case Keys.Control | Keys.J: ToggleDownloads(false); return true;
            case Keys.Control | Keys.H: ShowPanel(dialog == "history" ? null : "history"); return true;
            case Keys.Control | Keys.Shift | Keys.A: ShowPanel(dialog == "finder" ? null : "finder"); return true;
            case Keys.Control | Keys.Shift | Keys.P: TogglePin(active); return true;
            case Keys.Control | Keys.Shift | Keys.K: DuplicateTab(active); return true;
            case Keys.Control | Keys.M when !active.AtHome: ToggleMute(active); return true;
            case Keys.Control | Keys.Shift | Keys.T: ReopenTab(); return true;
            case Keys.Control | Keys.Tab: CycleTab(1); return true;
            case Keys.Control | Keys.Shift | Keys.Tab: CycleTab(-1); return true;
            default: return false;
        }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (active == null) return base.ProcessCmdKey(ref msg, keyData);
        if (HandleTabShortcut(keyData)) return true;
        switch (keyData)
        {
            case Keys.Control | Keys.L: FocusAddress(); return true;
            case Keys.Control | Keys.T: NewTabAndFocus(); return true;
            case Keys.Control | Keys.W: CloseTab(active); return true;
            case Keys.Control | Keys.D: ToggleBookmark(); Broadcast(); return true;
            case Keys.F5: ReloadOrStop(); return true;
            case Keys.Alt | Keys.Left: GoBack(); return true;
            case Keys.Escape when dialog != null: ShowPanel(null); return true;
            default: return base.ProcessCmdKey(ref msg, keyData);
        }
    }

    private void Notify(string text)
    {
        message = text;
        SendState();
    }

    private void SendState()
    {
        if (!ready || closing || active == null) return;
        if (fullscreenTab != null && !CanExpand(fullscreenTab)) RestoreSite();
        var core = active.View?.CoreWebView2;
        var state = new
        {
            windowId,
            fullscreen = fullscreenTab != null,
            protection = new {
                strict = data.StrictProtection, runtimeVersion, restartSuggested,
                host = active.AtHome ? "" : Domain(active.Address), notice = active.Notice,
                popup = active.Popup == null ? null : new { id = active.Popup.Id, host = active.Popup.Host },
                httpsOffer = active.HttpsOffer != null && active.Error != null,
                file = active.Download == null ? null : new { id = active.Download.Id, name = active.Download.Name, host = active.Download.Host }
            },
            tabs = tabs.Select(tab => new
            {
                id = tab.Id,
                pinned = tab.Pinned,
                name = Shorten(tab.Label, 180),
                host = dialog == "finder" && !tab.AtHome ? tab.Address?.Host : null,
                home = tab.AtHome,
                loaded = tab.View?.CoreWebView2 != null,
                audible = tab.View?.CoreWebView2?.IsDocumentPlayingAudio == true,
                muted = tab.Muted,
                silent = tab.View?.CoreWebView2?.IsMuted ?? ShouldMute(tab),
                canDuplicate = CanDuplicate(tab),
                asleep = tab.View?.CoreWebView2?.IsSuspended == true,
                loading = tab.Loading && !tab.AtHome
            }),
            recent = dialog == "finder" ? recentlyClosed.Select(t => new { id = t.Id, name = t.Name, host = t.Address.Host }) : null,
            active = active.Id,
            address = active.AtHome ? "" : active.Address?.AbsoluteUri ?? "",
            home = active.AtHome,
            web = !active.AtHome && active.Error == null && core != null,
            downloadsOpen = dialog == "transfers" || core?.IsDefaultDownloadDialogOpen == true,
            downloads = dialog == "transfers" ? transfers : null,
            browserDefault = new { name = DefaultBrowser.Name, http = httpDefault, https = httpsDefault, httpName, httpsName },
            waitingForVpn = WaitingForVpn || switching,
            error = active.AtHome ? null : active.Error,
            canBookmark = !active.AtHome && WebAddress.CanPersist(active.Address),
            loading = active.Loading && !active.AtHome,
            canBack = active.AtHome ? core != null : active.Error != null || core?.CanGoBack == true,
            canForward = !active.AtHome && core?.CanGoForward == true,
            bookmarked = !active.AtHome && data.Bookmarks.Any(item => item.Url == active.Address?.AbsoluteUri),
            dialog,
            history = new { revision = historyRevision, recording = data.KeepHistory && !historyUnreadable,
                locked = historyUnreadable, error = historyError },
            vpn = VpnState(),
            prefs = new { data.Theme, data.SleepSeconds, data.LowMemory, data.AwakeLimit, data.Eco, data.BlockImages, data.BlockFonts, data.BlockSensors, data.Animations, data.RestoreTabs, data.SearchEngine,
                data.DisableAutofill, data.BlockPopups, data.BlockExternal, data.StrictTracking,
                data.MuteSites, data.ConfirmClose, data.KeepPinsAwake, data.HomeNewTab, data.SearchNewTab,
                data.OpenAdjacent, data.ReturnPrevious, data.MuteBackground, data.LockPins, data.ExternalWindow },
            bookmarks = data.Bookmarks.Select(item => new { title = Shorten(item.Title, 180), url = item.Url }),
            google = new { browser = data.GoogleBrowser, chrome = siteBrowser.ChromeAvailable, edge = siteBrowser.EdgeAvailable },
            message
        };
        shell.CoreWebView2.PostWebMessageAsJson(JsonConvert.SerializeObject(state));
        message = null;
    }

    private static string Shorten(string text, int limit) => text != null && text.Length > limit ? text.Substring(0, limit) : text;
}
