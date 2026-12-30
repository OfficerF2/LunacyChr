using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace LunacyChr;

internal static class DefaultBrowser
{
    internal const string Name = Program.CleanEdition ? "LunacyChr Clean" : "LunacyChr";
    internal const string Id = Program.CleanEdition ? "LunacyChrClean" : "LunacyChr";
    private const string Handler = Id + ".URL";
    private const string Client = @"Software\Clients\StartMenuInternet\" + Id;
    private const string Capabilities = Client + @"\Capabilities";

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    private static extern int AssocQueryString(uint flags, uint kind, string protocol, string verb, StringBuilder value, ref uint length);
    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int change, uint flags, IntPtr item1, IntPtr item2);

    internal static bool Handles(string protocol)
    {
        var path = new StringBuilder(32768);
        uint size = (uint)path.Capacity;
        // ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE
        return AssocQueryString(0x1000, 2, protocol, "open", path, ref size) == 0 &&
            Application.ExecutablePath.Equals(path.ToString(), StringComparison.OrdinalIgnoreCase);
    }

    internal static string Owner(string protocol)
    {
        var value = new StringBuilder(512);
        uint size = (uint)value.Capacity;
        // ASSOCSTR_FRIENDLYAPPNAME for the effective per-user protocol association.
        if (AssocQueryString(0x1000, 4, protocol, "open", value, ref size) != 0 || value.Length == 0)
            return "Не определено";
        string title = value.ToString();
        return title.IndexOfAny(new[] { '\\', '/' }) >= 0 ? "Другое приложение" : title;
    }

    internal static void Registration(string path, Action<string,string,string> set)
    {
        string exe = "\"" + path + "\"";
        string icon = exe + ",0";
        string handler = @"Software\Classes\" + Handler;
        set(handler, "", "URL:" + Name);
        set(handler, "URL Protocol", "");
        set(handler + @"\DefaultIcon", "", icon);
        set(handler + @"\shell\open\command", "", exe + " \"%1\"");
        set(Client, "", Name);
        set(Client + @"\DefaultIcon", "", icon);
        set(Client + @"\shell\open\command", "", exe);
        set(Capabilities, "ApplicationName", Name);
        set(Capabilities, "ApplicationIcon", icon);
        set(Capabilities, "ApplicationDescription", "Открывать веб-ссылки в " + Name);
        set(Capabilities + @"\Startmenu", "StartMenuInternet", Id);
        set(Capabilities + @"\URLAssociations", "http", Handler);
        set(Capabilities + @"\URLAssociations", "https", Handler);
        set(@"Software\RegisteredApplications", Name, Capabilities);
    }

    internal static string Choose()
    {
        try
        {
            Registration(Application.ExecutablePath, (key, name, value) =>
            {
                using var entry = Registry.CurrentUser.CreateSubKey(key);
                entry.SetValue(name, value, RegistryValueKind.String);
            });
            SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            return "Windows не разрешила зарегистрировать браузер для этого пользователя.";
        }
        return OpenSettings(true);
    }

    internal static string OpenSettings(bool direct)
    {
        try
        {
            string link = "ms-settings:defaultapps";
            if (direct) link += "?registeredAppUser=" + Uri.EscapeDataString(Name);
            Process.Start(new ProcessStartInfo(link) { UseShellExecute = true })?.Dispose();
            return "В параметрах Windows выбери " + Name + " для HTTP и HTTPS.";
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException)
        {
            if (direct) return OpenSettings(false);
            return "Открой «Приложения по умолчанию» в Windows и выбери " + Name + " для HTTP и HTTPS.";
        }
    }

    internal static Uri Link(string value) =>
        string.IsNullOrEmpty(value) || value.Length > 16384 || value.Any(char.IsControl) ||
        value.Contains("\"") || value.Contains("\\") || value.StartsWith("https://connect.sigmavpn.online/access", StringComparison.OrdinalIgnoreCase)
        ? null : WebAddress.Parse(value);
}

// One local, user-only message channel per session and profile. Only absolute web URLs are accepted.
internal static class LinkChannel
{
    private static readonly SecurityIdentifier User = WindowsIdentity.GetCurrent().User;
    private static string Pipe(string mutex) => "Lunacy-" + User.Value + "-" +
        Process.GetCurrentProcess().SessionId + "-" + mutex.Substring(6);

    internal static bool Forward(string mutex, Uri link)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", Pipe(mutex), PipeDirection.Out, PipeOptions.None, TokenImpersonationLevel.Identification);
            client.Connect(3500);
            byte[] bytes = Encoding.UTF8.GetBytes(link?.OriginalString ?? "");
            using var writer = new BinaryWriter(client);
            writer.Write(bytes.Length);
            writer.Write(bytes);
            return true;
        }
        catch (Exception ex) when (ex is IOException or TimeoutException or UnauthorizedAccessException) { return false; }
    }

    private static async Task<byte[]> ReadAsync(Stream pipe, int size)
    {
        byte[] bytes = new byte[size];
        int offset = 0;
        while (offset < size)
        {
            int read = await pipe.ReadAsync(bytes, offset, size - offset);
            if (read == 0) throw new EndOfStreamException();
            offset += read;
        }
        return bytes;
    }

    private static async Task<string> ReadLinkAsync(Stream pipe)
    {
        int count = BitConverter.ToInt32(await ReadAsync(pipe, 4), 0);
        if (count < 0 || count > 65536) throw new InvalidDataException();
        return new UTF8Encoding(false, true).GetString(await ReadAsync(pipe, count));
    }

    internal static async Task ListenAsync(string mutex)
    {
        var acl = new PipeSecurity();
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
        acl.AddAccessRule(new PipeAccessRule(User, PipeAccessRights.FullControl, AccessControlType.Allow));
        string name = Pipe(mutex);
        while (true)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(name, PipeDirection.In, 1, PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous, 65536, 0, acl);
                await pipe.WaitForConnectionAsync();
                var read = ReadLinkAsync(pipe);
                if (await Task.WhenAny(read, Task.Delay(3000)) != read) { pipe.Dispose(); }
                string text = await read;
                var url = DefaultBrowser.Link(text);
                if (url != null || text.Length == 0) BrowserWindow.OpenExternal(url);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ObjectDisposedException or
                InvalidDataException or DecoderFallbackException or OperationCanceledException)
            {
                await Task.Delay(250);
            }
        }
    }
}
