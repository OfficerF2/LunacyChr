using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;

namespace LunacyChr;

internal sealed class BrowserData
{
    public string Theme { get; set; } = "kyoto";
    public int SleepSeconds { get; set; } = 120;
    public int LastSleepSeconds { get; set; } = 120;
    public bool LowMemory { get; set; }
    public bool Eco { get; set; }
    public int SleepDelay() => Eco ? 45 : SleepSeconds;
    public int BackgroundLimit() => Eco ? 1 : AwakeLimit;
    public static bool IsTheme(string name) => name is "kyoto" or "aurora" or "sea" or "shrine" or "cosmos" or "winter";
    public bool BlockImages { get; set; }
    public bool BlockFonts { get; set; }
    public bool BlockSensors { get; set; } = true;
    public bool StrictProtection { get; set; }
    public bool StrictTracking { get; set; }
    public bool DisableAutofill { get; set; }
    public bool BlockPopups { get; set; }
    public bool BlockExternal { get; set; }
    public bool MuteSites { get; set; }
    public bool ConfirmClose { get; set; }
    public bool HomeNewTab { get; set; }
    public bool SearchNewTab { get; set; }
    public bool KeepPinsAwake { get; set; }
    public bool MuteBackground { get; set; }
    public bool OpenAdjacent { get; set; }
    public bool ReturnPrevious { get; set; }
    public bool LockPins { get; set; }
    public bool ExternalWindow { get; set; }
    public int AwakeLimit { get; set; }
    public bool Animations { get; set; } = true;
    public bool RestoreTabs { get; set; } = true;
    public bool KeepHistory { get; set; } = true;
    public int PinnedCount { get; set; }
    public bool SessionNeedsVpn { get; set; }
    public string SearchEngine { get; set; } = "google";
    public string GoogleBrowser { get; set; } = "default";
    public List<Bookmark> Bookmarks { get; set; } = new();
    public List<string> Session { get; set; } = new();
    public int SelectedTab { get; set; }

    public static BrowserData Load(string path)
    {
        BrowserData data;
        try
        {
            data = File.Exists(path) ? JsonConvert.DeserializeObject<BrowserData>(File.ReadAllText(path)) : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            data = null;
        }

        data ??= new BrowserData();
        if (data.AwakeLimit is not (0 or 1 or 3 or 5 or 10)) data.AwakeLimit = 0;
        if (!IsTheme(data.Theme)) data.Theme = "kyoto";
        if (data.SleepSeconds != 0 && (data.SleepSeconds < 15 || data.SleepSeconds > 3600)) data.SleepSeconds = 120;
        if (data.LastSleepSeconds < 15 || data.LastSleepSeconds > 3600) data.LastSleepSeconds = 120;
        if (data.SleepSeconds > 0) data.LastSleepSeconds = data.SleepSeconds;
        if (data.SearchEngine is not ("google" or "bing" or "duckduckgo" or "yandex")) data.SearchEngine = "google";
        if (data.GoogleBrowser is not ("default" or "chrome" or "edge")) data.GoogleBrowser = "default";
        data.Session = (data.Session ?? new List<string>()).Select(url => WebAddress.Parse(url)?.AbsoluteUri).Take(BrowserWindow.TabLimit).ToList();
        data.Bookmarks = (data.Bookmarks ?? new List<Bookmark>()).Where(item => item != null && WebAddress.Parse(item.Url) != null).Take(100).ToList();
        return data;
    }

    public void Save(string path)
    {
        string temporary = path + ".tmp";
        File.WriteAllText(temporary, JsonConvert.SerializeObject(this, Formatting.Indented));
        if (File.Exists(path)) File.Replace(temporary, path, null);
        else File.Move(temporary, path);
    }
}

internal sealed class Bookmark
{
    public string Title { get; set; }
    public string Url { get; set; }
}

internal static class WebAddress
{
    public const string ShellHost = "hoshizora-shell.internal";

    // Never add temporary Google sign-in URLs or common authorization responses to settings.json.
    public static bool CanPersist(Uri uri)
    {
        if (uri == null || uri.Scheme is not ("https" or "http") ||
            uri.Host.TrimEnd('.').Equals("accounts.google.com", StringComparison.OrdinalIgnoreCase)) return false;
        var fields = Uri.UnescapeDataString(uri.Query + uri.Fragment).Split('?', '&', '#');
        return !fields.Any(field => field.Split('=')[0].ToLowerInvariant() is
            "code" or "id_token" or "access_token" or "refresh_token" or "token" or "samlresponse" or "oauth_token");
    }

    public static Uri Parse(string input)
    {
        if (!Uri.TryCreate(input, UriKind.Absolute, out Uri uri) ||
            (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp) ||
            string.IsNullOrEmpty(uri.Host) || !string.IsNullOrEmpty(uri.UserInfo) ||
            string.Equals(uri.Host.TrimEnd('.'), ShellHost, StringComparison.OrdinalIgnoreCase)) return null;
        return uri;
    }

    public static Uri Resolve(string input, string engine)
    {
        string value = input?.Trim();
        if (string.IsNullOrEmpty(value) || value.Length > 8192) return null;
        Uri fullAddress = Parse(value);
        if (fullAddress != null) return fullAddress;
        if (value.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || value.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return null;
        if (System.Text.RegularExpressions.Regex.IsMatch(value, @"^(?:file|javascript|data|blob|vbscript|about|edge|chrome|ms-settings|shell|mailto|tel):", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return null;

        if (!value.Any(char.IsWhiteSpace))
        {
            Uri bareAddress = Parse("https://" + value);
            if (bareAddress != null && (bareAddress.Host.Contains(".") || bareAddress.IsLoopback || bareAddress.HostNameType == UriHostNameType.IPv6))
            {
                return bareAddress.IsLoopback ? Parse("http://" + value) : bareAddress;
            }
        }

        string search = engine switch
        {
            "bing" => "https://www.bing.com/search?q=",
            "duckduckgo" => "https://duckduckgo.com/?q=",
            "yandex" => "https://yandex.ru/search/?text=",
            _ => "https://www.google.com/search?q="
        };
        return new Uri(search + Uri.EscapeDataString(value));
    }
}
