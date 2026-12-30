using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Timer = System.Windows.Forms.Timer;

namespace LunacyChr;

internal sealed partial class BrowserWindow : Form
{
    public const int TabLimit = 32;
    private const string ShellUrl = "https://" + WebAddress.ShellHost + "/index.html";
    private static readonly Color Ink = Color.FromArgb(17, 15, 25);

    // One profile per process. All windows and WebView callbacks run on the same UI thread.
    private static string dataPath;
    private static string settingsPath;
    private static BrowserData data;
    private readonly SiteBrowser siteBrowser = new();
    private readonly WebView2 shell = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Ink, AllowExternalDrop = false };
    private readonly Panel viewport = new() { Visible = false, BackColor = Ink };
    private readonly List<BrowserTab> tabs = new();
    private readonly Timer saveTimer = new() { Interval = 500 };
    private readonly Timer sleepTimer = new() { Interval = 2000 };

    private static Task<CoreWebView2Environment> browseEnvironment, shellEnvironment;
    private BrowserTab active;
    private string dialog;
    private string message;
    private static int nextTabId;
    private static long selectionOrder;
    private int chromeHeight = 99;
    private bool ready;
    private bool closing;

    public BrowserWindow(string profilePath)
    {
        startupWindow = data == null;
        if (startupWindow)
        {
            dataPath = profilePath;
            Directory.CreateDirectory(dataPath);
            settingsPath = Path.Combine(dataPath, "settings.json");
            data = BrowserData.Load(settingsPath);
            LoadVisits();
            InitializeVpn();
        }

        Text = "LunacyChr";
        BackColor = Ink;
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen.WorkingArea;
        MinimumSize = new Size(640, 500);
        Size = new Size(Math.Min(1304, area.Width - 24), Math.Min(846, area.Height - 24));
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Controls.Add(shell);
        Controls.Add(viewport);
        viewport.Controls.Add(fullscreenHint);
        fullscreenTimer.Tick += (_, _) => { fullscreenTimer.Stop(); fullscreenHint.Visible = false; };
        fullscreenHint.Click += (_, _) => RestoreSite();
        viewport.BringToFront();

        saveTimer.Tick += (_, _) => Save();
        sleepTimer.Tick += async (_, _) => await SleepBackgroundTabsAsync();
        Shown += async (_, _) => await StartAsync();
        Resize += (_, _) => PlaceViewport();
        windows.Add(this);
        Activated += (_, _) =>
        {
            if (ready && dialog == "settings") { CheckDefaultBrowser(); SendState(); }
        };
        FormClosed += (_, _) => { if (windows.Count == 0) Application.ExitThread(); };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int dark = 1;
        DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    private async Task StartAsync()
    {
        try
        {
            shellEnvironment ??= CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(dataPath, "Interface"));
            var environment = await shellEnvironment;
            if (closing) return;
            if (startupWindow)
            {
                runtimeVersion = environment.BrowserVersionString;
                environment.NewBrowserVersionAvailable += (_, _) => { restartSuggested = true; Broadcast(); };
            }
            await shell.EnsureCoreWebView2Async(environment);
            if (closing) return;
            var core = shell.CoreWebView2;
            string uiPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ui");
            if (!File.Exists(Path.Combine(uiPath, "index.html"))) throw new FileNotFoundException("Распакуйте архив целиком, вместе с папкой ui.");
            core.SetVirtualHostNameToFolderMapping(WebAddress.ShellHost, uiPath, CoreWebView2HostResourceAccessKind.Deny);
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.NavigationStarting += (_, args) => args.Cancel = args.Uri != ShellUrl;
            core.FrameNavigationStarting += (_, args) => args.Cancel = true;
            core.NewWindowRequested += (_, args) => args.Handled = true;
            core.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
            core.WebMessageReceived += ReceiveMessage;

            if (startupWindow && data.RestoreTabs)
            {
                foreach (string url in data.Session)
                {
                    var restored = AddTab(WebAddress.Parse(url), false);
                    if (restored == null) break;
                    restored.Pinned = tabs.Count <= data.PinnedCount;
                    restored.Restored = !restored.AtHome;
                }
            }
            if (startupWindow && pendingLinks.Count > 0 && tabs.Count < TabLimit && (!data.ExternalWindow || tabs.Count == 0))
                initialLink = pendingLinks.Dequeue();
            var launchTab = initialLink != null ? AddTab(initialLink, false) : null;
            initialLink = null;
            if (tabs.Count == 0) AddTab(null, false);
            SelectTab(launchTab ?? tabs[Math.Max(0, Math.Min(data.SelectedTab, tabs.Count - 1))]);
            if (WaitingForVpn) ShowPanel("vpn");
            sleepTimer.Start();
            core.Navigate(ShellUrl);
        }
        catch (Exception ex)
        {
            if (closing) return;
            string hint = ex is WebView2RuntimeNotFoundException
                ? "Установите Microsoft Edge WebView2 Runtime, затем откройте LunacyChr заново."
                : ex.Message;
            MessageBox.Show(this, hint, "LunacyChr", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private BrowserTab AddTab(Uri address, bool select)
    {
        if (tabs.Count >= TabLimit)
        {
            Notify("Открыто 32 вкладки. Закройте одну, чтобы открыть новую.");
            return null;
        }
        var tab = new BrowserTab(++nextTabId, address) { Window = this };
        // When restoring, active is null and the saved order must stay intact.
        int position = data.OpenAdjacent && active != null && tabs.Contains(active)
            ? Math.Max(tabs.Count(t => t.Pinned), tabs.IndexOf(active) + 1) : tabs.Count;
        tabs.Insert(position, tab);
        if (select) SelectTab(tab);
        else ScheduleSave();
        return tab;
    }

    private void SelectTab(BrowserTab tab)
    {
        if (tab == null) return;
        if (active != null && active != tab) active.LastHidden = DateTime.UtcNow;
        active = tab;
        tab.LastSelected = ++selectionOrder;
        dialog = null;
        if (tab.View?.CoreWebView2 is CoreWebView2 core && core.IsSuspended) core.Resume();
        ApplyMemoryPolicy();
        UpdateDisplay();
        if (!tab.AtHome && tab.Error == null) _ = LoadTabAsync(tab);
        ScheduleSave();
    }

    private void TogglePin(BrowserTab tab)
    {
        if (tab == null || !tabs.Remove(tab)) return;
        tab.Pinned = !tab.Pinned;
        if (tab.Pinned && data.KeepPinsAwake && tab.View?.CoreWebView2?.IsSuspended == true)
            tab.View.CoreWebView2.Resume();
        tabs.Insert(tabs.Count(t => t.Pinned), tab);
        ApplyMemoryPolicy();
        ScheduleSave();
        SendState();
    }

    private static readonly List<(int Id, string Name, Uri Address, bool Pinned)> recentlyClosed = new();

    private void ReopenTab(int id = 0)
    {
        int index = recentlyClosed.FindIndex(t => id == 0 || t.Id == id);
        if (index < 0) { Notify("Нет недавно закрытых страниц."); return; }
        if (switching || WaitingForVpn) { ShowPanel("vpn"); return; }
        var tab = AddTab(recentlyClosed[index].Address, false);
        if (tab == null) return;
        if (recentlyClosed[index].Pinned) TogglePin(tab);
        recentlyClosed.RemoveAt(index);
        SelectTab(tab);
        RefreshOtherPanels();
    }

    private void CloseTab(BrowserTab tab, bool manual = true)
    {
        int index = tabs.IndexOf(tab);
        if (index < 0) return;
        if (manual && data.LockPins && tab.Pinned)
        {
            Notify("Вкладка защищена. Для закрытия сначала открепи её.");
            return;
        }
        if (fullscreenTab == tab) RestoreSite();
        if (manual && data.KeepHistory && !historyUnreadable && !switching && !WaitingForVpn
            && !tab.AtHome && CanLog(tab.Address))
        {
            recentlyClosed.Insert(0, (tab.Id, Shorten(tab.Label, 180), tab.Address, tab.Pinned));
            if (recentlyClosed.Count > 12) recentlyClosed.RemoveAt(12);
            RefreshOtherPanels();
        }
        tabs.RemoveAt(index);
        tab.Popup?.Answer(false);
        tab.Download?.Finish(false);
        tab.View?.Dispose();
        if (tabs.Count == 0 && windows.Any(w => w != this && w.ready))
        {
            active = null;
            Close();
            return;
        }
        if (tabs.Count == 0) AddTab(null, true);
        else if (active == tab) SelectTab(AfterClose(index));
        else UpdateDisplay();
        ScheduleSave();
    }

    private static async Task<CoreWebView2Environment> BrowsingEnvironmentAsync()
    {
        if (vpnRequired)
        {
            if (!vpn.Running) throw new InvalidOperationException();
            try
            {
                var options = new CoreWebView2EnvironmentOptions
                {
                    AdditionalBrowserArguments = $"--proxy-server=http://127.0.0.1:{vpn.Port} --disable-quic --force-webrtc-ip-handling-policy=disable_non_proxied_udp"
                };
                vpnEnvironment ??= CoreWebView2Environment.CreateAsync(null, Path.Combine(dataPath, "VpnSites"), options);
                return await vpnEnvironment;
            }
            catch
            {
                vpnEnvironment = null;
                throw;
            }
        }
        try
        {
            browseEnvironment ??= CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(dataPath, "Sites"));
            return await browseEnvironment;
        }
        catch
        {
            browseEnvironment = null;
            throw;
        }
    }

    private async Task LoadTabAsync(BrowserTab tab, CoreWebView2NewWindowRequestedEventArgs popup = null)
    {
        if (tab.View != null || tab.Initializing || tab.Address == null) return;
        if (switching || WaitingForVpn)
        {
            tab.Loading = false;
            ShowPanel("vpn");
            return;
        }
        tab.Initializing = true;
        tab.Loading = true;
        UpdateDisplay();
        try
        {
            var environment = await BrowsingEnvironmentAsync();
            if (closing || !tabs.Contains(tab) || WaitingForVpn) return;
            var view = new WebView2 { Dock = DockStyle.Fill, Visible = false, DefaultBackgroundColor = Ink, AllowExternalDrop = false };
            tab.View = view;
            view.KeyDown += (_, e) => tab.Window.SiteKeyDown(tab, e);
            viewport.Controls.Add(view);
            await view.EnsureCoreWebView2Async(environment);
            if (closing || !tabs.Contains(tab) || WaitingForVpn || tab.View != view) return;
            BindSite(tab, view.CoreWebView2);
            if (tab != active) ApplyMemoryPolicy();
            if (popup != null) popup.NewWindow = view.CoreWebView2;
            else if (!tab.AtHome) view.CoreWebView2.Navigate(tab.Address.AbsoluteUri);
        }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException or COMException or WebView2RuntimeNotFoundException or NotImplementedException or NotSupportedException)
        {
            if (closing || !tabs.Contains(tab) || WaitingForVpn) return;
            tab.View?.Dispose();
            tab.View = null;
            tab.Loading = false;
            tab.Error = ex is NotImplementedException or NotSupportedException
                ? "Текущая версия WebView2 не поддерживает необходимые функции защиты. Обновите Microsoft Edge WebView2 Runtime."
                : "Не удалось открыть вкладку. Попробуйте загрузить страницу ещё раз.";
        }
        finally
        {
            tab.Initializing = false;
            if (!closing) UpdateDisplay();
        }
    }

    private void SiteKeyDown(BrowserTab tab, KeyEventArgs e)
    {
        // Defer WebView calls until the native accelerator callback has returned.
        if (active == tab && !closing && (e.KeyData == (Keys.Control | Keys.M) ||
            e.KeyData == (Keys.Control | Keys.Shift | Keys.K)))
        {
            var shortcut = e.KeyData;
            e.SuppressKeyPress = true;
            BeginInvoke(new Action(() => { if (!closing && active == tab) HandleTabShortcut(shortcut); }));
            return;
        }
        if (active == tab && !closing && (e.KeyData == Keys.F11 || (e.KeyData == Keys.Escape && fullscreenTab != null)))
        {
            bool exit = fullscreenTab != null;
            e.SuppressKeyPress = true;
            BeginInvoke(new Action(() =>
            {
                if (closing || active != tab) return;
                if (exit) RestoreSite();
                else ExpandSite(tab);
            }));
            return;
        }
        if (active == tab && !closing && HandleTabShortcut(e.KeyData))
            e.SuppressKeyPress = true;
    }

    // A live WebView can move. Resolve its current window at event time.
    private static void BindSite(BrowserTab tab, CoreWebView2 core)
    {
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = false;
        ProtectSite(tab, core);
        core.ContainsFullScreenElementChanged += (_, _) => tab.Window.PlayerChanged(tab, core);
        core.IsDefaultDownloadDialogOpenChanged += (_, _) =>
        {
            if (tab.Window.active == tab && tab.View?.CoreWebView2 == core) tab.Window.SendState();
        };
        core.Settings.IsStatusBarEnabled = true;
        core.IsDocumentPlayingAudioChanged += (_, _) =>
        {
            if (!tab.Window.closing && tab.View?.CoreWebView2 == core) tab.Window.SendState();
        };
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.Image, CoreWebView2WebResourceRequestSourceKinds.All);
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.Font, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, args) =>
        {
            if ((args.ResourceContext == CoreWebView2WebResourceContext.Image && data.BlockImages) ||
                (args.ResourceContext == CoreWebView2WebResourceContext.Font && data.BlockFonts))
                args.Response = core.Environment.CreateWebResourceResponse(null, 403, "Resource disabled", "Cache-Control: no-store");
        };
        core.NavigationStarting += (_, args) => tab.Window.StartingNavigation(tab, args);
        core.DOMContentLoaded += (_, args) =>
        {
            if (tab.Window.closing || tab.View?.CoreWebView2 != core || args.NavigationId != tab.NavigationId) return;
            tab.EffectRevision = -1;
            tab.Window.ApplySiteEffects(tab);
        };
        core.SourceChanged += (_, change) =>
        {
            string prior = tab.Address?.AbsoluteUri;
            if (tab.Error == null && WebAddress.Parse(core.Source) is Uri source) tab.Address = source;
            else if (core.Source == "about:blank") tab.Address = new Uri("about:blank");
            if (!change.IsNewDocument && !tab.Loading && tab.Error == null && tab.HasDocument &&
                prior != tab.Address?.AbsoluteUri && !tab.AtHome)
                tab.Window.RecordVisit(tab, core.Source, core.DocumentTitle);
            tab.Window.SendState();
            tab.Window.ScheduleSave();
        };
        core.HistoryChanged += (_, _) => tab.Window.SendState();
        core.DocumentTitleChanged += (_, _) =>
        {
            tab.Title = core.DocumentTitle;
            tab.Window.UpdateVisitTitle(tab);
            tab.Window.SendState();
        };
        core.NavigationCompleted += (_, args) =>
        {
            if (args.NavigationId != tab.NavigationId || tab.View?.CoreWebView2 != core) return;
            tab.Loading = false;
            tab.HasDocument = args.IsSuccess && args.HttpStatusCode < 400;
            if (tab.HasDocument && !tab.Restored && !tab.AtHome && tab.Error == null)
                tab.Window.RecordVisit(tab, core.Source, core.DocumentTitle);
            tab.Restored = false;
            if (args.IsSuccess && tab.EffectDocument != args.NavigationId)
            {
                tab.EffectRevision = -1;
                tab.Window.ApplySiteEffects(tab);
            }
            bool canceled = args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled || tab.FileNavigation == args.NavigationId;
            if (!args.IsSuccess && canceled && tab.Error == null)
            {
                // A download can cancel the navigation while the previous document remains visible.
                var previous = WebAddress.Parse(core.Source);
                if (previous != null) tab.Address = previous;
                else tab.AtHome = true;
            }
            if (!args.IsSuccess && !canceled && tab.Error == null)
            {
                tab.Error = args.WebErrorStatus switch
                {
                    CoreWebView2WebErrorStatus.HostNameNotResolved => "Не удалось найти адрес сайта. Проверь подключение и имя сайта.",
                    CoreWebView2WebErrorStatus.Timeout => "Сайт не ответил вовремя. Попробуй ещё раз через минуту.",
                    CoreWebView2WebErrorStatus.ConnectionReset or CoreWebView2WebErrorStatus.Disconnected =>
                        "Соединение с сайтом прервалось. Проверь подключение и повтори попытку.",
                    _ when args.WebErrorStatus.ToString().Contains("Certificate") => "Браузер не смог подтвердить сертификат сайта.",
                    _ => "Проверьте адрес и подключение к интернету, затем повторите попытку."
                };
            }
            tab.Window.UpdateDisplay();
            tab.Window.ScheduleSave();
        };
        core.WindowCloseRequested += (_, _) =>
        {
            if (tab.Window.closing || tab.OpenerId == null || tab.View?.CoreWebView2 != core) return;
            tab.Window.BeginInvoke(new Action(() =>
            {
                var owner = tab.Window;
                if (owner.closing || !owner.tabs.Contains(tab) || tab.View?.CoreWebView2 != core) return;
                if (tab == owner.active) owner.SelectTab(owner.tabs.Find(t => t.Id == tab.OpenerId));
                owner.CloseTab(tab, false);
            }));
        };
        core.NewWindowRequested += async (_, args) =>
        {
            args.Handled = true;
            var owner = tab.Window;
            if (owner.closing || switching || WaitingForVpn || tab.AtHome || owner.dialog != null ||
                owner.active != tab || tab.View?.CoreWebView2 != core) return;
            if (data.StrictProtection || data.BlockPopups || !args.IsUserInitiated)
            {
                BlockNotice(tab, "Всплывающее окно заблокировано.");
                return;
            }
            // Some sites open an empty child before navigating it to their sign-in page.
            var uri = WebAddress.Parse(args.Uri);
            if (uri == null && args.IsUserInitiated &&
                (string.IsNullOrEmpty(args.Uri) || string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase)))
                uri = new Uri("about:blank");
            if (uri == null) return;

            var deferral = args.GetDeferral();
            try
            {
                if (!await ConfirmPopupAsync(tab, uri) || owner.closing || owner.active != tab || tab.Window != owner ||
                    tab.AtHome || owner.dialog != null || switching || WaitingForVpn || tab.View?.CoreWebView2 != core) return;
                var newTab = owner.AddTab(uri, false);
                if (newTab == null) return;
                newTab.OpenerId = tab.Id;
                Task load = owner.LoadTabAsync(newTab, args);
                owner.SelectTab(newTab);
                await load;
            }
            finally
            {
                try { deferral.Complete(); }
                catch (Exception ex) when (ex is COMException or InvalidOperationException) { }
            }
        };
        core.LaunchingExternalUriScheme += (_, args) =>
        {
            args.Cancel = data.StrictProtection || data.BlockExternal || !args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out Uri link)
                || link.Scheme is not ("mailto" or "tel");
        };
    }

    private void StartingNavigation(BrowserTab tab, CoreWebView2NavigationStartingEventArgs args)
    {
        if (fullscreenTab == tab) RestoreSite();
        tab.Popup?.Answer(false);
        tab.Download?.Finish(false);
        var uri = WebAddress.Parse(args.Uri);
        if (uri == null && string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase))
            uri = new Uri("about:blank");
        if (uri == null)
        {
            args.Cancel = true;
            return;
        }

        tab.NavigationId = args.NavigationId;
        tab.FileNavigation = null;
        tab.VisitId = null;
        tab.HasDocument = false;
        tab.Address = uri;
        tab.Loading = true;
        tab.Error = null;
        tab.Notice = null;
        tab.HttpsOffer = null;
        if (Insecure(uri))
        {
            args.Cancel = true;
            tab.Loading = false;
            tab.Error = "Сайт запрашивает незашифрованное соединение HTTP. LunacyChr остановил переход. Не вводи здесь пароли или данные карты.";
            tab.HttpsOffer = new UriBuilder(uri) { Scheme = "https", Port = -1 }.Uri;
        }

        UpdateDisplay();
        ScheduleSave();
    }

    private void Navigate(BrowserTab tab, Uri uri)
    {
        if (tab == null || uri == null) return;
        dialog = null;
        tab.Address = uri;
        tab.Title = null;
        tab.HttpsOffer = null;
        tab.Restored = false;
        tab.Error = null;
        tab.AtHome = false;
        tab.Loading = true;
        if (tab.View?.CoreWebView2 is CoreWebView2 core)
        {
            if (core.IsSuspended) core.Resume();
            // A cancellation from the previous request may arrive before NavigationStarting.
            tab.NavigationId = 0;
            core.Navigate(uri.AbsoluteUri);
        }
        else _ = LoadTabAsync(tab);
        UpdateDisplay();
        ScheduleSave();
    }

    private void ShowHome()
    {
        if (active == null) return;
        dialog = null;
        active.AtHome = true;
        UpdateDisplay();
        ScheduleSave();
    }

    private void GoBack()
    {
        if (active?.View?.CoreWebView2 is not CoreWebView2 core) return;
        if (active.AtHome)
        {
            active.AtHome = false;
            if (active.NavigationId == 0 && active.Address != null) Navigate(active, active.Address);
            UpdateDisplay();
            ScheduleSave();
        }
        else if (core.CanGoBack) core.GoBack();
        else if (active.Error != null) ShowHome();
    }

    private void ReloadOrStop()
    {
        if (active == null || active.AtHome || switching) return;
        var core = active.View?.CoreWebView2;
        if (active.Initializing) return;
        if (active.Loading && core != null)
        {
            core.Stop();
            active.Loading = false;
            SendState();
        }
        else if (active.Error != null || core == null) Navigate(active, active.Address);
        else core.Reload();
    }

    private void PlaceViewport()
    {
        int top = fullscreenTab == null ? chromeHeight : 0;
        viewport.Bounds = new Rectangle(0, top, ClientSize.Width, Math.Max(0, ClientSize.Height - top));
        int width = Math.Max(1, Math.Min(ClientSize.Width - 32, 550 * DeviceDpi / 96));
        fullscreenHint.Bounds = new Rectangle((ClientSize.Width - width) / 2, 20, width, 40 * DeviceDpi / 96);
    }

    private void UpdateDisplay()
    {
        if (closing) return;
        if (data.MuteBackground) ApplyAudio();
        if (fullscreenTab != null && !CanExpand(fullscreenTab)) RestoreSite();
        PlaceViewport();
        bool showSite = active != null && !active.AtHome && active.Error == null && dialog == null && active.View?.CoreWebView2 != null;
        bool enteringSite = showSite && !active.View.Visible;
        foreach (var tab in tabs)
        {
            if (tab.View != null) tab.View.Visible = showSite && tab == active;
        }
        viewport.Visible = showSite;
        if (showSite)
        {
            viewport.BringToFront();
            if (enteringSite) active.View.Focus();
            if (!active.Loading) ApplySiteEffects(active);
        }
        SendState();
    }

    private bool checkingSleep;
    private async Task SleepBackgroundTabsAsync(bool immediate = false)
    {
        if (closing || checkingSleep || data.SleepDelay() <= 0 || switching) return;
        checkingSleep = true;
        int kept = 0, suspended = 0;
        try
        {
            foreach (var tab in tabs.OrderByDescending(t => t.LastHidden).ToArray())
            {
                if (closing || switching || data.SleepDelay() <= 0) break;
                if (tab == active || !tabs.Contains(tab) || tab.Loading || tab.Initializing || (tab.Pinned && data.KeepPinsAwake)) continue;
                var core = tab.View?.CoreWebView2;
                if (core == null) continue;
                try
                {
                    if (core.IsSuspended || core.IsDocumentPlayingAudio) continue;
                    bool withinLimit = data.BackgroundLimit() == 0 || kept < data.BackgroundLimit();
                    if (!immediate && withinLimit && DateTime.UtcNow - tab.LastHidden < TimeSpan.FromSeconds(data.SleepDelay()))
                    {
                        kept++;
                        continue;
                    }
                    var hiddenSince = tab.LastHidden;
                    tab.SleepingInProgress = true;
                    if (!await core.TrySuspendAsync() || closing || !tabs.Contains(tab) || tab.View?.CoreWebView2 != core) continue;
                    if (tab == active || (tab.Pinned && data.KeepPinsAwake) || data.SleepDelay() == 0 || hiddenSince != tab.LastHidden || core.IsDocumentPlayingAudio) core.Resume();
                    else suspended++;
                }
                catch (Exception ex) when (ex is InvalidOperationException or COMException) { }
                finally { tab.SleepingInProgress = false; }
            }
            if (immediate && !closing) Notify(suspended > 0 ? $"Переведено в сон вкладок — {suspended}" : "Нет доступных вкладок для сна.");
            else if ((suspended > 0 || dialog == "vpn") && !closing) SendState();
        }
        finally { checkingSleep = false; }
    }

    private void ApplyMemoryPolicy()
    {
        foreach (var tab in tabs)
        {
            if (tab.View?.CoreWebView2 is not CoreWebView2 core) continue;
            try
            {
                if (data.SleepDelay() == 0 && core.IsSuspended) core.Resume();
                if (!core.IsSuspended)
                    core.MemoryUsageTargetLevel = tab != active && !core.IsDocumentPlayingAudio && !(tab.Pinned && data.KeepPinsAwake) && (data.Eco || data.SleepDelay() == 0 && data.LowMemory)
                        ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
            }
            catch (Exception ex) when (ex is NotImplementedException or COMException) { }
        }
    }

    private void ScheduleSave()
    {
        saveTimer.Stop();
        if (!closing) saveTimer.Start();
    }

    private void Save()
    {
        saveTimer.Stop();
        var front = windows.FirstOrDefault(w => w.ContainsFocus && w.ready) ?? windows.FirstOrDefault(w => w.ready) ?? this;
        var ordered = windows.OrderByDescending(w => w == front).SelectMany(w => w.tabs)
            .OrderByDescending(tab => tab.Pinned).Take(TabLimit).ToList();
        data.PinnedCount = data.RestoreTabs ? ordered.Count(tab => tab.Pinned) : 0;
        data.Session = data.RestoreTabs ? ordered.Select(tab => tab.AtHome || !WebAddress.CanPersist(tab.Address) ? null : tab.Address.AbsoluteUri).ToList() : new();
        data.SelectedTab = Math.Max(0, ordered.IndexOf(front.active));
        data.SessionNeedsVpn = data.RestoreTabs && vpnRequired;
        SaveVisits();
        try { data.Save(settingsPath); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            if (!closing && message == null) Notify("Не удалось записать настройки на диск.");
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (e.Cancel) return;
        if (data.ConfirmClose && e.CloseReason == CloseReason.UserClosing && tabs.Count > 1 &&
            MessageBox.Show(this, $"Закрыть окно со всеми вкладками ({tabs.Count})?", "LunacyChr",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
        {
            e.Cancel = true;
            return;
        }
        closing = true;
        fullscreenTimer.Dispose();
        foreach (var tab in tabs)
        {
            tab.Popup?.Answer(false);
            tab.Download?.Finish(false);
        }
        sleepTimer.Dispose();
        saveTimer.Stop();
        if (windows.Count == 1 && active != null && ready) Save();
        windows.Remove(this);
        saveTimer.Dispose();
        if (windows.Count != 0)
        {
            UpdateWindowNames();
            windows.FirstOrDefault(w => w.ready)?.ScheduleSave();
            Broadcast();
            return;
        }
        subscriptionTimer.Dispose();
        subscriptionLifetime.Cancel();
        subscriptionLifetime.Dispose();
        vpnMonitor.Stop();
        vpnMonitor.Dispose();
        vpn.Dispose();
    }

    private sealed class BrowserTab
    {
        public BrowserTab(int id, Uri address)
        {
            Id = id;
            Address = address;
            AtHome = address == null;
        }

        public int Id { get; }
        public BrowserWindow Window { get; set; }
        public Uri Address { get; set; }
        public int? OpenerId { get; set; }
        public string Title { get; set; }
        public string VisitId { get; set; }
        public bool Pinned { get; set; }
        public bool Muted { get; set; }
        public long LastSelected { get; set; }
        public bool Restored { get; set; }
        public bool HasDocument { get; set; }
        public string Error { get; set; }
        public Uri HttpsOffer { get; set; }
        public string Notice { get; set; }
        public PendingDownload Download { get; set; }
        public PopupPrompt Popup { get; set; }
        public WebView2 View { get; set; }
        public bool AtHome { get; set; }
        public bool Loading { get; set; }
        public bool Initializing { get; set; }
        public bool SleepingInProgress { get; set; }
        public ulong NavigationId { get; set; }
        public ulong? FileNavigation { get; set; }
        public ulong EffectDocument { get; set; }
        public int EffectRevision { get; set; } = -1;
        public DateTime LastHidden { get; set; } = DateTime.UtcNow;
        public string Label => AtHome ? "Новая вкладка" : string.IsNullOrWhiteSpace(Title) ? Address?.Host ?? "Вкладка" : Title;
    }
}
