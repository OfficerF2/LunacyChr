using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private BrowserTab fullscreenTab;
    private FormWindowState previousState;
    private FormBorderStyle previousBorder;
    private Rectangle previousBounds;
    private readonly Timer fullscreenTimer = new() { Interval = 2800 };
    private readonly Label fullscreenHint = new()
    {
        AutoEllipsis = true, TextAlign = ContentAlignment.MiddleCenter,
        BackColor = Color.FromArgb(36, 31, 49), ForeColor = Color.White, Visible = false
    };

    private bool CanExpand(BrowserTab tab) => !closing && tab != null && tab == active && dialog == null &&
        !tab.AtHome && tab.Error == null && tab.Popup == null && tab.Download == null &&
        tab.View?.CoreWebView2 != null && WindowState != FormWindowState.Minimized;

    private void ExpandSite(BrowserTab tab)
    {
        if (!CanExpand(tab) || fullscreenTab != null) return;
        var screen = Screen.FromControl(this).Bounds;
        previousState = WindowState;
        previousBorder = FormBorderStyle;
        previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        fullscreenTab = tab;
        RefreshFullscreenEffects(tab);
        SuspendLayout();
        WindowState = FormWindowState.Normal;
        FormBorderStyle = FormBorderStyle.None;
        Bounds = screen;
        PlaceViewport();
        ResumeLayout(true);
        tab.View.Focus();
        fullscreenHint.Text = "Esc — выйти из полноэкранного режима    ·    " + Domain(tab.Address);
        fullscreenHint.Visible = true;
        fullscreenHint.BringToFront();
        fullscreenTimer.Start();
        SendState();
    }

    private static async void ExitPlayer(CoreWebView2 site)
    {
        try
        {
            if (site?.ContainsFullScreenElement == true)
                await site.ExecuteScriptAsync("if(document.fullscreenElement) document.exitFullscreen().catch(()=>{});");
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or System.Threading.Tasks.TaskCanceledException) { }
    }

    private void RestoreSite(bool exitPlayer = true)
    {
        if (fullscreenTab == null) return;
        var tab = fullscreenTab;
        fullscreenTab = null;
        RefreshFullscreenEffects(tab);
        fullscreenTimer.Stop();
        fullscreenHint.Visible = false;
        if (exitPlayer) ExitPlayer(tab.View?.CoreWebView2);
        SuspendLayout();
        FormBorderStyle = previousBorder;
        Bounds = previousBounds;
        WindowState = previousState;
        PlaceViewport();
        ResumeLayout(true);
        SendState();
    }

    private void PlayerChanged(BrowserTab tab, CoreWebView2 site)
    {
        if (closing || tab.View?.CoreWebView2 != site) return;
        if (!site.ContainsFullScreenElement)
        {
            if (fullscreenTab == tab) RestoreSite(false);
        }
        else if (CanExpand(tab)) ExpandSite(tab);
        else ExitPlayer(site);
    }
}
