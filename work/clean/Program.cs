using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace LunacyChr;

internal static class Program
{
    internal const bool CleanEdition = true;

    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string dataPath = Environment.GetEnvironmentVariable("LUNACYCHR_CLEAN_DATA_DIR");
        if (string.IsNullOrWhiteSpace(dataPath))
            dataPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LunacyChr", "Clean");
        if (Path.GetFileNameWithoutExtension(Application.ExecutablePath).Equals("LunacyChr-Google", StringComparison.OrdinalIgnoreCase))
        {
            var data = BrowserData.Load(Path.Combine(dataPath, "settings.json"));
            if (!new SiteBrowser().TryOpenHome(data.GoogleBrowser, dataPath))
                MessageBox.Show("Проверь, что установлен Chrome или Edge и рядом с программой есть папка Chrome-Edge. Выбрать браузер можно в настройках LunacyChr.exe.", "LunacyChr", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        // Use a separate profile and lock for the shared edition.
        string normalPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LunacyChr", "Clean");
        string mutexName = @"Local\LunacyChr-Clean-1";
        string absolute = Path.GetFullPath(dataPath).TrimEnd('\\').ToUpperInvariant();
        if (!string.Equals(absolute, normalPath, StringComparison.OrdinalIgnoreCase))
        {
            using var hash = System.Security.Cryptography.SHA256.Create();
            mutexName += "-" + BitConverter.ToString(hash.ComputeHash(System.Text.Encoding.UTF8.GetBytes(absolute)));
        }
        var link = args.Length == 1 ? DefaultBrowser.Link(args[0]) : null;
        if (args.Length != 0 && link == null) return;
        using var instance = new Mutex(true, mutexName, out bool isFirst);
        if (!isFirst)
        {
            if (LinkChannel.Forward(mutexName, link)) return;
            MessageBox.Show("Этот профиль уже открыт. Сначала закрой предыдущее окно браузера.", "LunacyChr", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        try
        {
            if (link != null) BrowserWindow.OpenExternal(link);
            new BrowserWindow(dataPath).Show();
            _ = LinkChannel.ListenAsync(mutexName);
            Application.Run();
        }
        catch (Exception ex)
        {
            MessageBox.Show("Не удалось запустить LunacyChr.\n\n" + ex.Message, "LunacyChr", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally { instance.ReleaseMutex(); }
    }
}
