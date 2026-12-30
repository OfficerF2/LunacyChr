using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private static string runtimeVersion;
    private static bool restartSuggested;
    private static int nextDownload;

    // A runtime user-gesture flag alone is insufficient for creating a new tab.
    private sealed class PopupPrompt
    {
        private readonly TaskCompletionSource<bool> result = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Id { get; } = ++nextDownload;
        public string Host { get; }
        public PopupPrompt(Uri uri) { Host = Domain(uri); }
        public void Answer(bool allow) => result.TrySetResult(allow);
        public async Task<bool> WaitAsync()
        {
            var completed = await Task.WhenAny(result.Task, Task.Delay(25000));
            return completed == result.Task && await result.Task;
        }
    }

    private static async Task<bool> ConfirmPopupAsync(BrowserTab tab, Uri uri)
    {
        if (tab.Popup != null || tab.Download != null || Insecure(uri)) return false;
        var prompt = tab.Popup = new PopupPrompt(uri);
        tab.Window.SendState();
        bool accepted = await prompt.WaitAsync();
        tab.Popup = null;
        tab.Window.SendState();
        return accepted && !data.StrictProtection && !data.BlockPopups;
    }

    private static bool Insecure(Uri uri)
    {
        if (uri?.Scheme != Uri.UriSchemeHttp) return false;
        string host = uri.Host.Trim('[', ']').TrimEnd('.');
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase)) return false;
        return !IPAddress.TryParse(host, out var address) || !IPAddress.IsLoopback(address);
    }

    private static string Domain(Uri uri)
    {
        if (uri == null) return "";
        try { return uri.IdnHost; }
        catch (UriFormatException) { return ""; }
    }

    private static void BlockNotice(BrowserTab tab, string text)
    {
        if (tab.Window.closing || tab.Notice == text) return;
        tab.Notice = text;
        tab.Window.SendState();
    }

    private static void ProtectSite(BrowserTab tab, CoreWebView2 core)
    {
        // This requests SmartScreen. A Windows policy can still override the request.
        core.Settings.IsReputationCheckingRequired = true;
        ConfigurePrivacy(core);
        core.IsMuted = tab.Window.ShouldMute(tab);
        core.ServerCertificateErrorDetected += (_, e) =>
        {
            e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
            if (tab.Loading && WebAddress.Parse(e.RequestUri) is Uri failed && failed == tab.Address)
                tab.Error = "Сертификат сайта не прошёл проверку. Соединение заблокировано.";
            BlockNotice(tab, "Соединение с ошибкой сертификата заблокировано.");
        };
        core.FrameNavigationStarting += (_, e) =>
        {
            if (Insecure(WebAddress.Parse(e.Uri))) e.Cancel = true;
        };
        core.PermissionRequested += (_, e) =>
        {
            var kind = e.PermissionKind;
            bool sensor = kind is CoreWebView2PermissionKind.Camera or CoreWebView2PermissionKind.Microphone
                or CoreWebView2PermissionKind.Geolocation or CoreWebView2PermissionKind.OtherSensors;
            bool deny = data.StrictProtection || (sensor && data.BlockSensors) || kind is
                CoreWebView2PermissionKind.Notifications or CoreWebView2PermissionKind.ClipboardRead
                or CoreWebView2PermissionKind.MultipleAutomaticDownloads or CoreWebView2PermissionKind.FileReadWrite
                or CoreWebView2PermissionKind.LocalNetwork or CoreWebView2PermissionKind.LoopbackNetwork
                or CoreWebView2PermissionKind.MidiSystemExclusiveMessages or CoreWebView2PermissionKind.WindowManagement
                or CoreWebView2PermissionKind.UnknownPermission;
            if (!deny) return;
            e.SavesInProfile = false;
            e.State = CoreWebView2PermissionState.Deny;
            BlockNotice(tab, kind switch
            {
                CoreWebView2PermissionKind.Notifications => "Запрос уведомлений заблокирован.",
                CoreWebView2PermissionKind.ClipboardRead => "Запрос чтения буфера обмена заблокирован.",
                CoreWebView2PermissionKind.FileReadWrite => "Запрос доступа к файлам заблокирован.",
                CoreWebView2PermissionKind.LocalNetwork or CoreWebView2PermissionKind.LoopbackNetwork => "Запрос доступа к локальной сети заблокирован.",
                _ when sensor => "Запрос доступа к устройству или геолокации заблокирован.",
                _ => "Запрос разрешения отклонён."
            });
        };
        core.NotificationReceived += (_, e) => e.Handled = true;
        core.DownloadStarting += (_, e) => RequestDownload(tab, core, e);
    }

    private static bool ValidDownloadName(string name)
    {
        return !string.IsNullOrWhiteSpace(name) && name.Length <= 255 &&
            name == name.Trim().TrimEnd('.') &&
            !name.Any(c => char.IsControl(c) || char.GetUnicodeCategory(c) == UnicodeCategory.Format) &&
            name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0;
    }

    private static void RequestDownload(BrowserTab tab, CoreWebView2 core, CoreWebView2DownloadStartingEventArgs e)
    {
        e.Cancel = true;
        var owner = tab.Window;
        // A Content-Disposition response is reported as a failed navigation by some runtimes.
        // Keep displaying the committed document, never the download URL over that document.
        if (!owner.closing && tab.View?.CoreWebView2 == core &&
            WebAddress.Parse(e.DownloadOperation.Uri) is Uri download && download == tab.Address)
        {
            tab.FileNavigation = tab.NavigationId;
            tab.Error = null;
            tab.Loading = false;
            var previous = WebAddress.Parse(core.Source);
            if (previous != null) tab.Address = previous;
            else tab.AtHome = true;
            owner.UpdateDisplay();
            owner.ScheduleSave();
        }
        if (owner.closing || owner.active != tab || tab.View?.CoreWebView2 != core || tab.Download != null || tab.Popup != null ||
            owner.dialog != null || switching || WaitingForVpn)
        {
            BlockNotice(tab, "Загрузка файла заблокирована.");
            return;
        }
        try
        {
            string file = Path.GetFileName(e.ResultFilePath);
            string url = e.DownloadOperation.Uri ?? "";
            if (url.StartsWith("blob:", StringComparison.OrdinalIgnoreCase)) url = url.Substring(5);
            // A data URL has no host. Attribute it to the document that initiated it.
            var source = WebAddress.Parse(url.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ? core.Source : url);
            if (source == null || Insecure(source) || Domain(source).Length == 0 || !ValidDownloadName(file))
            {
                BlockNotice(tab, "Загрузка заблокирована. Проверь имя и источник файла.");
                return;
            }
            tab.Download = new PendingDownload(tab, e, file, Domain(source));
            owner.SendState();
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or COMException)
        {
            tab.Download?.Finish(false);
            BlockNotice(tab, "Не удалось проверить загрузку. Сохранение отменено.");
        }
    }

    private sealed class PendingDownload
    {
        private readonly BrowserTab tab;
        private readonly CoreWebView2DownloadStartingEventArgs request;
        private readonly CoreWebView2Deferral deferral;
        private readonly Timer timer = new() { Interval = 45000 };
        public int Id { get; } = ++nextDownload;
        public string Name { get; }
        public string Host { get; }

        public PendingDownload(BrowserTab tab, CoreWebView2DownloadStartingEventArgs request, string file, string host)
        {
            this.tab = tab;
            this.request = request;
            Name = file;
            Host = host;
            deferral = request.GetDeferral();
            timer.Tick += (_, _) => { Finish(false); tab.Window.SendState(); };
            timer.Start();
        }

        public void Finish(bool allow)
        {
            if (tab.Download != this) return;
            tab.Download = null;
            timer.Dispose();
            try
            {
                request.Cancel = !allow || switching || WaitingForVpn || tab.Window.closing || tab.Window.active != tab;
                if (!request.Cancel) TrackDownload(request.DownloadOperation, Name, Host);
            }
            catch (Exception ex) when (ex is InvalidOperationException or COMException) { }
            finally
            {
                try { deferral.Complete(); }
                catch (Exception ex) when (ex is InvalidOperationException or COMException) { }
            }
        }
    }

    private void ChangeProtection(bool strict)
    {
        data.StrictProtection = strict;
        if (strict)
            foreach (var tab in windows.SelectMany(w => w.tabs))
                tab.Popup?.Answer(false);
        Save();
        Broadcast();
    }
}
