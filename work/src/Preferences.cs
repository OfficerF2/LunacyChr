using System;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private bool httpDefault, httpsDefault;

    private void CheckDefaultBrowser()
    {
        httpDefault = DefaultBrowser.Handles("http");
        httpsDefault = DefaultBrowser.Handles("https");
    }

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
                if (name == "MuteSites") site.IsMuted = enabled;
                if (name == "KeepPinsAwake" && enabled && tab.Pinned && site.IsSuspended) site.Resume();
            }
            catch (Exception ex) when (ex is COMException or InvalidOperationException)
            {
                message = "Для части вкладок понадобится перезапустить браузер.";
            }
        }
        if (name == "KeepPinsAwake")
            foreach (var window in windows) window.ApplyMemoryPolicy();
        Save();
        Broadcast();
    }
}
