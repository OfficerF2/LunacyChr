using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private static readonly List<BrowserWindow> windows = new();
    private static bool NoWindows => windows.Count == 0;
    private static BrowserWindow FrontWindow => windows.FirstOrDefault(w => w.ContainsFocus && w.ready)
        ?? windows.FirstOrDefault(w => w.ready);
    private static int nextWindowId;
    private readonly int windowId = ++nextWindowId;
    private readonly bool startupWindow;
    private BrowserTab incoming;
    private BrowserWindow origin;
    private Uri initialLink;
    private static readonly Queue<Uri> pendingLinks = new();

    internal static void OpenExternal(Uri link)
    {
        var window = FrontWindow;
        if (window == null)
        {
            if (link != null && pendingLinks.Count < TabLimit) pendingLinks.Enqueue(link);
            return;
        }
        if (window.WindowState == FormWindowState.Minimized) window.WindowState = FormWindowState.Normal;
        window.Activate();
        if (link == null) return;
        if (data.ExternalWindow || window.tabs.Count >= TabLimit) window.OpenWindow(address: link);
        else window.AddTab(link, true);
    }

    private static void Broadcast()
    {
        foreach (var window in windows) window.SendState();
    }

    private void RefreshOtherPanels()
    {
        foreach (var window in windows)
            if (window != this && window.dialog is "history" or "finder") window.SendState();
    }

    private void WindowReady()
    {
        if (ready) return;
        ready = true;
        UpdateWindowNames();
        UpdateDisplay();
        while (pendingLinks.Count != 0) OpenExternal(pendingLinks.Dequeue());
        if (incoming != null)
        {
            // Leave the original tab intact until the destination interface is ready.
            BeginInvoke(new Action(() =>
            {
                var source = origin;
                var tab = incoming;
                origin = null;
                incoming = null;
                if (closing) return;
                if (!source.Transfer(tab, this, true)) Close();
            }));
        }
        else if (!startupWindow && active.AtHome && dialog == null) FocusAddress();
    }

    private static void UpdateWindowNames()
    {
        foreach (var window in windows)
            window.Text = windows.Count == 1 ? "LunacyChr" : $"LunacyChr · Окно {window.windowId}";
    }

    private void OpenWindow(BrowserTab tab = null, Point? at = null, bool beside = false, Uri address = null)
    {
        if (closing || !ready || (tab != null && !tabs.Contains(tab))) return;
        if (tab != null && windows.Any(w => w.incoming == tab)) return;
        var area = at.HasValue ? Screen.FromPoint(at.Value).WorkingArea : Screen.FromControl(this).WorkingArea;
        var child = new BrowserWindow(dataPath)
        {
            StartPosition = FormStartPosition.Manual,
            incoming = tab,
            initialLink = address,
            origin = tab == null ? null : this
        };
        if (beside && area.Width >= MinimumSize.Width * 2)
        {
            WindowState = FormWindowState.Normal;
            int half = area.Width / 2;
            Bounds = new Rectangle(area.Left, area.Top, half, area.Height);
            child.Bounds = new Rectangle(area.Left + half, area.Top, area.Width - half, area.Height);
        }
        else
        {
            int width = Math.Min(Width, area.Width - 48);
            int height = Math.Min(Height, area.Height - 56);
            int x = at?.X - 125 ?? Left + 48;
            int y = at?.Y - 55 ?? Top + 48;
            if (!at.HasValue && x + width > area.Right) x = Left - 48;
            if (!at.HasValue && y + height > area.Bottom) y = Top - 48;
            child.Bounds = new Rectangle(Math.Max(area.Left, Math.Min(area.Right - width, x)),
                Math.Max(area.Top, Math.Min(area.Bottom - height, y)), width, height);
        }
        child.Show();
        child.Activate();
    }

    private bool Transfer(BrowserTab tab, BrowserWindow other, bool fresh)
    {
        if (closing || !tabs.Contains(tab) || other == this || other.closing || !other.ready) return false;
        if (tab.Popup != null || tab.Download != null)
        {
            Notify("Сначала ответь на запрос под адресной строкой.");
            return false;
        }
        if (tab.Initializing || tab.SleepingInProgress || switching)
        {
            Notify("Вкладка ещё запускается. Попробуй перенести её через пару секунд.");
            return false;
        }
        if (!fresh && other.tabs.Count >= TabLimit)
        {
            Notify("В выбранном окне уже 32 вкладки.");
            return false;
        }

        int index = tabs.IndexOf(tab);
        if (fullscreenTab == tab) RestoreSite();
        if (tab.View != null)
        {
            tab.View.Visible = false;
            try { other.viewport.Controls.Add(tab.View); }
            catch (Exception ex) when (ex is InvalidOperationException or ArgumentException or COMException)
            {
                viewport.Controls.Add(tab.View);
                UpdateDisplay();
                Notify("Не удалось перенести вкладку.");
                return false;
            }
        }
        if (fresh && other.tabs.Count == 1 && other.active.AtHome && other.active.View == null)
            other.tabs.Clear();
        tabs.RemoveAt(index);
        tab.Window = other;
        tab.EffectRevision = -1;
        other.tabs.Insert(tab.Pinned ? other.tabs.Count(t => t.Pinned) : other.tabs.Count, tab);
        other.SelectTab(tab);
        if (tabs.Count == 0)
        {
            active = null;
            if (fresh) AddTab(null, true);
            else Close();
        }
        else if (active == tab) SelectTab(AfterClose(index));
        else UpdateDisplay();

        if (other.WindowState == FormWindowState.Minimized) other.WindowState = FormWindowState.Normal;
        other.Activate();
        if (other.viewport.Visible) tab.View?.Focus();
        return true;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(Point point);

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr handle, uint flags);

    private void DropTab(BrowserTab tab, Point point)
    {
        if (closing || !tabs.Contains(tab)) return;
        var handle = GetAncestor(WindowFromPoint(point), 2); // GA_ROOT
        var other = windows.FirstOrDefault(w => w != this && w.ready && w.IsHandleCreated && w.Handle == handle);
        // A floating overlay can intercept WindowFromPoint. Only use an unambiguous
        // toolbar hit outside the source window as a fallback.
        if (other == null && !Bounds.Contains(point))
        {
            var matches = windows.Where(w => w != this && w.ready && w.Visible &&
                w.WindowState != FormWindowState.Minimized &&
                w.RectangleToScreen(new Rectangle(0, 0, w.ClientSize.Width, w.chromeHeight)).Contains(point))
                .Take(2).ToArray();
            if (matches.Length == 1) other = matches[0];
        }
        if (other != null) Transfer(tab, other, false);
        else OpenWindow(tab, point);
    }

    private void TabMenu(BrowserTab tab)
    {
        if (closing || !tabs.Contains(tab)) return;
        var menu = new ContextMenuStrip { ShowImageMargin = false, RenderMode = ToolStripRenderMode.System };
        void Item(string text, Action action)
        {
            var item = menu.Items.Add(text);
            item.Click += (_, _) => BeginInvoke(action);
        }
        Item((tab.Pinned ? "Открепить вкладку" : "Закрепить вкладку") + "    Ctrl+Shift+P", () => TogglePin(tab));
        if (!tab.AtHome) Item(tab.Muted ? "Вернуть звук вкладки" : "Выключить звук вкладки", () => ToggleMute(tab));
        if (CanDuplicate(tab)) Item("Дублировать вкладку    Ctrl+Shift+K", () => DuplicateTab(tab));
        menu.Items.Add(new ToolStripSeparator());
        Item("Перенести в новое окно    Ctrl+Shift+M", () => OpenWindow(tab));
        if (Screen.FromControl(this).WorkingArea.Width >= MinimumSize.Width * 2)
            Item("Разместить два окна рядом", () => OpenWindow(tab, beside: true));
        foreach (var other in windows.Where(w => w != this && w.ready && w.active != null))
        {
            string label = Shorten(other.active.Label, 34).Replace("&", "&&");
            Item($"В окно {other.windowId} · {label}", () => Transfer(tab, other, false));
        }
        menu.Items.Add(new ToolStripSeparator());
        Item("Новое пустое окно    Ctrl+N", () => OpenWindow());
        if (!tab.Pinned || !data.LockPins) Item("Закрыть вкладку", () => CloseTab(tab));
        menu.Closed += (_, _) => BeginInvoke(new Action(menu.Dispose));
        menu.Show(Cursor.Position);
    }
}
