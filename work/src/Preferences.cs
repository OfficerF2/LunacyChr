using System;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private bool httpDefault, httpsDefault;

    private BrowserTab AfterClose(int index)
    {
        if (data.ReturnPrevious)
        {
            var last = tabs.Where(t => t.LastSelected > 0).OrderByDescending(t => t.LastSelected).FirstOrDefault();
            if (last != null) return last;
        }
        return tabs[Math.Min(index, tabs.Count - 1)];
    }

    private bool ShouldMute(BrowserTab tab) => data.MuteSites || tab.Muted || (data.MuteBackground && (tab != active || tab.AtHome));

    private void ApplyAudio()
    {
        foreach (var tab in tabs)
        {
            if (tab.View?.CoreWebView2 is not CoreWebView2 site) continue;
            try
            {
                bool mute = ShouldMute(tab);
                if (site.IsMuted != mute) site.IsMuted = mute;
            }
            catch (Exception ex) when (ex is COMException or InvalidOperationException)
            {
                message = "Не удалось изменить звук в одной из вкладок. Обнови страницу.";
            }
        }
    }

    private void ToggleMute(BrowserTab tab)
    {
        if (tab == null || !tabs.Contains(tab) || tab.AtHome) return;
        if (data.MuteSites) { Notify("Общий звук отключён. Включи его в разделе «Вкладки и звук»."); return; }
        if (!tab.Muted && data.MuteBackground && tab != active) { SelectTab(tab); return; }
        tab.Muted = !tab.Muted;
        ApplyAudio();
        if (!tab.Muted && ShouldMute(tab))
            message = data.MuteSites ? "Общий звук выключен в настройках." : "Звук вернётся, когда выберешь эту вкладку.";
        SendState();
    }

    private static bool CanDuplicate(BrowserTab tab) => tab != null &&
        (tab.AtHome || (WebAddress.CanPersist(tab.Address) && !Insecure(tab.Address)));

    private void DuplicateTab(BrowserTab tab)
    {
        if (!CanDuplicate(tab) || !tabs.Contains(tab)) return;
        var copy = AddTab(tab.AtHome ? null : tab.Address, false);
        if (copy == null) return;
        copy.Muted = tab.Muted;
        SelectTab(copy);
    }

    private void CheckDefaultBrowser()
    {
        httpDefault = DefaultBrowser.Handles("http");
        httpsDefault = DefaultBrowser.Handles("https");
        httpName = httpDefault ? DefaultBrowser.Name : DefaultBrowser.Owner("http");
        httpsName = httpsDefault ? DefaultBrowser.Name : DefaultBrowser.Owner("https");
    }

    private string httpName, httpsName;

    private static void ConfigurePrivacy(CoreWebView2 site)
    {
        site.Settings.IsGeneralAutofillEnabled = !data.DisableAutofill;
        site.Settings.IsPasswordAutosaveEnabled = !data.DisableAutofill;
        var level = data.StrictTracking ? CoreWebView2TrackingPreventionLevel.Strict : CoreWebView2TrackingPreventionLevel.Balanced;
        if (site.Profile.PreferredTrackingPreventionLevel != level)
            site.Profile.PreferredTrackingPreventionLevel = level;
    }

    private void ChangeOption(string name, bool enabled)
    {
        switch (name)
        {
            case "StrictTracking": data.StrictTracking = enabled; break;
            case "DisableAutofill": data.DisableAutofill = enabled; break;
            case "BlockPopups": data.BlockPopups = enabled; break;
            case "BlockExternal": data.BlockExternal = enabled; break;
            case "MuteSites": data.MuteSites = enabled; break;
            case "MuteBackground": data.MuteBackground = enabled; break;
            case "OpenAdjacent": data.OpenAdjacent = enabled; break;
            case "ReturnPrevious": data.ReturnPrevious = enabled; break;
            case "LockPins": data.LockPins = enabled; break;
            case "ExternalWindow": data.ExternalWindow = enabled; break;
            case "ConfirmClose": data.ConfirmClose = enabled; break;
            case "HomeNewTab": data.HomeNewTab = enabled; break;
            case "SearchNewTab": data.SearchNewTab = enabled; break;
            case "KeepPinsAwake": data.KeepPinsAwake = enabled; break;
            default: return;
        }
        foreach (var tab in windows.SelectMany(w => w.tabs))
        {
            if (name == "BlockPopups" && enabled) tab.Popup?.Answer(false);
            if (tab.View?.CoreWebView2 is not CoreWebView2 site) continue;
            try
            {
                if (name is "StrictTracking" or "DisableAutofill") ConfigurePrivacy(site);
                if (name == "KeepPinsAwake" && enabled && tab.Pinned && site.IsSuspended) site.Resume();
            }
            catch (Exception ex) when (ex is COMException or InvalidOperationException)
            {
                message = "Для части вкладок понадобится перезапустить браузер.";
            }
        }
        if (name is "MuteSites" or "MuteBackground")
            foreach (var window in windows) window.ApplyAudio();
        if (name == "KeepPinsAwake")
            foreach (var window in windows) window.ApplyMemoryPolicy();
        Save();
        Broadcast();
    }
}
