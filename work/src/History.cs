using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private const int VisitLimit = 1000;
    private static readonly List<Visit> visits = new();
    private string HistoryFile => Path.Combine(dataPath, "history.dat");
    private static bool historyDirty, historyUnreadable;
    private static int historyRevision;
    private static string historyError;

    private sealed class Visit
    {
        public string Id { get; set; }
        public string Url { get; set; }
        public string Title { get; set; }
        public long Time { get; set; }
    }

    private static bool CanLog(Uri uri) => WebAddress.CanPersist(uri)
        && uri.AbsoluteUri.Length <= 8192
        && uri.AbsoluteUri.IndexOf("vless:", StringComparison.OrdinalIgnoreCase) < 0
        && !uri.Host.TrimEnd('.').Equals("connect.sigmavpn.online", StringComparison.OrdinalIgnoreCase);

    private void LoadVisits()
    {
        if (!File.Exists(HistoryFile)) return;
        try
        {
            var bytes = ProtectedData.Unprotect(File.ReadAllBytes(HistoryFile), null, DataProtectionScope.CurrentUser);
            var items = JsonConvert.DeserializeObject<List<Visit>>(Encoding.UTF8.GetString(bytes));
            if (items == null) throw new InvalidDataException();
            visits.AddRange(items.Where(item => item != null && item.Id != null &&
                item.Time > 0 && item.Time <= 253402300799999 && CanLog(WebAddress.Parse(item.Url))).Take(VisitLimit));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException or JsonException or InvalidDataException)
        {
            historyUnreadable = true;
            historyError = "Не удалось прочитать историю. Запись приостановлена, исходный файл сохранён.";
        }
    }

    private void VisitChanged()
    {
        historyRevision++;
        RefreshOtherPanels();
        historyDirty = true;
        ScheduleSave();
    }

    private void SaveVisits()
    {
        if (!historyDirty || historyUnreadable) return;
        string temp = HistoryFile + ".tmp";
        try
        {
            if (visits.Count == 0)
            {
                if (File.Exists(temp)) File.Delete(temp);
                if (File.Exists(HistoryFile)) File.Delete(HistoryFile);
            }
            else
            {
                var bytes = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(visits));
                File.WriteAllBytes(temp, ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser));
                if (File.Exists(HistoryFile)) File.Replace(temp, HistoryFile, null);
                else File.Move(temp, HistoryFile);
            }
            historyDirty = false;
            historyError = null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
        {
            historyError = "Изменения истории не сохранены. Проверь доступ к папке профиля.";
        }
    }

    private void RecordVisit(BrowserTab tab, string source, string title)
    {
        tab.VisitId = null;
        var uri = WebAddress.Parse(source);
        if (!data.KeepHistory || historyUnreadable || closing || !CanLog(uri)) return;
        string url = uri.AbsoluteUri;
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (visits.Count > 0 && visits[0].Url == url && now - visits[0].Time < 30000)
            visits.RemoveAt(0);
        var item = new Visit
        {
            Id = Guid.NewGuid().ToString("N"), Url = url, Time = now,
            Title = string.IsNullOrWhiteSpace(title) ? uri.Host : Shorten(title, 200)
        };
        visits.Insert(0, item);
        tab.VisitId = item.Id;
        if (visits.Count > VisitLimit) visits.RemoveRange(VisitLimit, visits.Count - VisitLimit);
        VisitChanged();
    }

    private void UpdateVisitTitle(BrowserTab tab)
    {
        if (closing || !data.KeepHistory || tab.VisitId == null || tab.Loading || string.IsNullOrWhiteSpace(tab.Title)) return;
        var item = visits.Find(v => v.Id == tab.VisitId);
        if (item == null || item.Url != tab.Address?.AbsoluteUri ||
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - item.Time > 15000) return;
        string title = Shorten(tab.Title, 200);
        if (title == item.Title) return;
        item.Title = title;
        VisitChanged();
    }

    private void DeleteVisits(string id, bool all)
    {
        if (dialog != "history" || historyUnreadable) return;
        if (all)
        {
            visits.Clear();
            recentlyClosed.Clear();
        }
        else
        {
            var visit = visits.Find(v => v.Id == id);
            if (visit == null) return;
            recentlyClosed.RemoveAll(t => t.Address.AbsoluteUri == visit.Url);
            visits.Remove(visit);
        }
        VisitChanged();
        SaveVisits();
        Broadcast();
    }

    private void SendVisits()
    {
        if (!ready || closing || dialog != "history") return;
        var payload = new { visitList = visits, revision = historyRevision };
        shell.CoreWebView2.PostWebMessageAsJson(JsonConvert.SerializeObject(payload));
    }
}
