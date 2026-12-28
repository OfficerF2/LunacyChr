using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    // Do not store download URLs, local paths or filenames in the settings file.
    private sealed class TransferInfo
    {
        public string Name { get; set; }
        public string Host { get; set; }
        public string Status { get; set; } = "InProgress";
        public long Bytes { get; set; }
        public ulong? Total { get; set; }
    }

    private static readonly List<TransferInfo> transfers = new();

    private static void RefreshTransfers()
    {
        foreach (var window in windows.Where(w => w.dialog == "transfers")) window.SendState();
    }

    private static void TrackDownload(CoreWebView2DownloadOperation operation, string file, string host)
    {
        var item = new TransferInfo { Name = file, Host = host };
        transfers.Insert(0, item);
        if (transfers.Count > 100) transfers.RemoveAt(100);
        DateTime updated = DateTime.MinValue;
        void Progress(object sender, object args)
        {
            if ((DateTime.UtcNow - updated).TotalMilliseconds >= 350) Update(sender, args);
        }
        void Update(object sender, object args)
        {
            updated = DateTime.UtcNow;
            try
            {
                item.Status = operation.State.ToString();
                item.Bytes = operation.BytesReceived;
                item.Total = operation.TotalBytesToReceive;
                if (item.Status != "InProgress")
                {
                    operation.StateChanged -= Update;
                    operation.BytesReceivedChanged -= Progress;
                }
            }
            catch (Exception ex) when (ex is COMException or InvalidOperationException) { item.Status = "Interrupted"; }
            RefreshTransfers();
        }
        operation.StateChanged += Update;
        operation.BytesReceivedChanged += Progress;
        Update(null, null);
    }

    private void ToggleDownloads(bool close)
    {
        if (dialog == "transfers") { ShowPanel(null); return; }
        if (active.AtHome || active.Error != null || active.View?.CoreWebView2 == null)
        {
            if (!close) ShowPanel("transfers");
            return;
        }
        var site = active.View.CoreWebView2;
        if (site.IsDefaultDownloadDialogOpen) site.CloseDefaultDownloadDialog();
        else if (!close)
        {
            if (dialog != null) ShowPanel(null);
            site.OpenDefaultDownloadDialog();
        }
    }

    [DllImport("shell32.dll")]
    private static extern int SHGetKnownFolderPath(ref Guid folder, uint flags, IntPtr token, out IntPtr path);

    private void OpenDownloadsFolder()
    {
        var folder = new Guid("374DE290-123F-4565-9164-39C4925E467B");
        int result = SHGetKnownFolderPath(ref folder, 0, IntPtr.Zero, out IntPtr path);
        try
        {
            string target = result == 0 ? Marshal.PtrToStringUni(path) : null;
            if (System.IO.Directory.Exists(target))
            {
                Process.Start(new ProcessStartInfo(target) { UseShellExecute = true })?.Dispose();
                return;
            }
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException) { }
        finally { Marshal.FreeCoTaskMem(path); }
        Notify("Не удалось открыть папку «Загрузки» Windows.");
    }
}
