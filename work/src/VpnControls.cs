using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private static readonly VlessClient vpn = new();
    private static readonly Timer vpnMonitor = new() { Interval = 1400 };
    private static Task<CoreWebView2Environment> vpnEnvironment;
    private static bool vpnRequired;
    private static bool switching;
    private static bool checking;
    private static bool verified;
    private static string serverLabel;
    private static long? checkMs;
    private static string vpnIssue;
    private static string ProfilePath => Path.Combine(dataPath, "vless.dat");
    private static bool WaitingForVpn => vpnRequired && !vpn.Running;
    private static bool PreparingTabs => windows.Any(w => w.tabs.Any(tab => tab.Initializing || tab.SleepingInProgress));

    private static object VpnState() => new
    {
        enabled = vpnRequired, running = vpn.Running, switching, checking, verified, preparingTabs = PreparingTabs,
        server = serverLabel, error = vpnIssue, saved = File.Exists(ProfilePath), checkMs,
        subscription = SubscriptionState(), importing, importError
    };

    private static void InitializeVpn()
    {
        InitializeSubscription();
        vpnRequired = data.SessionNeedsVpn && data.RestoreTabs && data.Session.Any(address => address != null);
        if (vpnRequired) vpnIssue = "Прошлая сессия использовала VPN. Подключись или выбери прямое соединение.";
        vpnMonitor.Tick += (_, _) =>
        {
            if (NoWindows || switching || !vpnRequired || vpn.Running) return;
            vpnMonitor.Stop();
            verified = false;
            vpnIssue = "Xray остановился. Вкладки приостановлены до выбора подключения.";
            ResetWebViews();
            vpn.Dispose();
            foreach (var window in windows.Where(w => w.ready)) window.ShowPanel("vpn");
        };
    }

    private static void ResetWebViews()
    {
        foreach (var window in windows)
        {
            window.RestoreSite();
            window.viewport.Visible = false;
        }
        foreach (var tab in windows.SelectMany(w => w.tabs))
        {
            tab.Popup?.Answer(false);
            tab.Download?.Finish(false);
            tab.View?.Dispose();
            tab.View = null;
            tab.NavigationId = 0;
            tab.Loading = false;
            tab.Error = null;
        }
    }

    private static bool CanSwitch()
    {
        if (switching || checking || NoWindows) return false;
        if (!PreparingTabs) return true;
        vpnIssue = "Вкладка ещё запускается. Повтори попытку через пару секунд.";
        Broadcast();
        return false;
    }

    private static void FinishSwitch()
    {
        switching = false;
        if (NoWindows) return;
        FrontWindow?.Save();
        foreach (var window in windows.Where(w => w.ready))
        {
            if (!WaitingForVpn && !window.active.AtHome) _ = window.LoadTabAsync(window.active);
            window.UpdateDisplay();
        }
    }

    private static async Task ConnectVpnAsync(string link, bool remember, VlessProfile selected = null)
    {
        if (importing || (vpn.Running && selected == null) || !CanSwitch()) return;
        if (Subscription.IsSubscription(link))
        {
            await ImportSubscriptionAsync(link, remember);
            return;
        }
        vpnIssue = null;
        VlessProfile profile;
        try
        {
            if (selected == null && string.IsNullOrWhiteSpace(link) && File.Exists(ProfilePath))
            {
                byte[] encrypted = File.ReadAllBytes(ProfilePath);
                link = Encoding.UTF8.GetString(ProtectedData.Unprotect(encrypted, null, DataProtectionScope.CurrentUser));
            }
            profile = selected ?? new VlessProfile(link);
        }
        catch (Exception ex) when (ex is FormatException or IOException or CryptographicException or UnauthorizedAccessException)
        {
            vpnIssue = ex is FormatException ? ex.Message : "Не удалось прочитать профиль. Вставь ссылку заново.";
            Broadcast();
            return;
        }

        switching = true;
        vpnMonitor.Stop();
        recentlyClosed.Clear();
        vpnRequired = true;
        verified = false;
        checkMs = null;
        activeSubscriptionLink = selected == null ? null : subscription.Links[subscription.Selected];
        serverLabel = selected == null ? profile.Label : subscription.ServerName(subscription.Selected) + " · " + profile.Transport;
        ResetWebViews();
        vpn.Dispose();
        FrontWindow?.Save();
        Broadcast();
        try
        {
            await vpn.StartAsync(profile);
            if (NoWindows) return;
            if (remember)
            {
                try
                {
                    SaveProtected(ProfilePath, link);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
                {
                    FrontWindow?.Notify("Не удалось сохранить профиль в Windows. Подключение доступно до закрытия.");
                }
            }
            vpnMonitor.Start();
        }
        catch (Exception ex)
        {
            vpn.Dispose();
            if (NoWindows) return;
            vpnIssue = ex is InvalidDataException ? ex.Message :
                "Не удалось запустить Xray. Проверь, что папка core распакована рядом с LunacyChr.exe.";
        }
        finally { FinishSwitch(); }

        if (!NoWindows && vpn.Running) await CheckVpnAsync();
    }

    private static async Task CheckVpnAsync()
    {
        if (checking || switching || !vpn.Running) return;
        checking = true;
        checkMs = null;
        verified = false;
        vpnIssue = null;
        Broadcast();
        try
        {
            var elapsed = Stopwatch.StartNew();
            verified = await vpn.CheckAsync();
            if (verified) checkMs = elapsed.ElapsedMilliseconds;
            if (!verified && vpn.Running)
                vpnIssue = "Сервер не подтвердил доступ в интернет. Проверь ссылку и сеть. Прямое соединение отключено.";
        }
        finally
        {
            checking = false;
            if (!NoWindows) Broadcast();
        }
    }

    private static void DisconnectVpn()
    {
        if (!vpnRequired || !CanSwitch()) return;
        switching = true;
        vpnMonitor.Stop();
        ResetWebViews();
        vpn.Dispose();
        recentlyClosed.Clear();
        vpnRequired = false;
        serverLabel = null;
        activeSubscriptionLink = null;
        checkMs = null;
        vpnIssue = null;
        verified = false;
        FinishSwitch();
    }

    private static void ForgetVpn()
    {
        try { File.Delete(ProfilePath); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            vpnIssue = "Не удалось удалить сохранённый профиль.";
        }
        Broadcast();
    }
}
