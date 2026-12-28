using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;

namespace LunacyChr;

internal sealed class SiteBrowser
{
    private readonly string chrome = Find("Google\\Chrome\\Application\\chrome.exe");
    private readonly string edge = Find("Microsoft\\Edge\\Application\\msedge.exe");

    public bool ChromeAvailable => chrome != null;
    public bool EdgeAvailable => edge != null;

    public bool IsAvailable(string browser) => browser switch
    {
        "chrome" => ChromeAvailable,
        "edge" => EdgeAvailable,
        _ => true
    };

    public static Uri Home => new Uri(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Chrome-Edge", "index.html"));

    public bool TryOpenHome(string browser, string dataPath)
    {
        if (!IsAvailable(browser) || !File.Exists(Home.LocalPath)) return false;
        string executable = browser switch { "chrome" => chrome, "edge" => edge, _ => chrome ?? edge };
        if (executable == null) return false;
        var profile = Path.Combine(dataPath, executable == chrome ? "AccountChrome" : "AccountEdge");
        if (!Path.IsPathRooted(profile) || profile.Contains("\"")) return false;
        string url = Home.GetComponents(UriComponents.AbsoluteUri, UriFormat.UriEscaped);
        var startInfo = new ProcessStartInfo { FileName = executable, UseShellExecute = false,
            Arguments = $"--user-data-dir=\"{profile}\" --no-first-run --no-default-browser-check \"{url}\"" };
        try
        {
            Process.Start(startInfo)?.Dispose();
            return true;
        }
        catch (Win32Exception) { return false; }
    }

    private static string Find(string relativePath)
    {
        return new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData }
            .Select(folder => Environment.GetFolderPath(folder))
            .Where(folder => !string.IsNullOrEmpty(folder))
            .Select(folder => Path.Combine(folder, relativePath))
            .FirstOrDefault(File.Exists);
    }
}
