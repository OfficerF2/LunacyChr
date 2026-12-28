using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace LunacyChr;

internal sealed class VlessClient : IDisposable
{
    private const string CoreHash = "AE822A90C80378365C4656B6606B3F226D36AA7CD4C1255C37FB8F031FCAB3EB";
    private Process core;
    private SafeFileHandle job;
    public int Port { get; private set; }
    public bool Running => core != null && !core.HasExited;

    public async Task StartAsync(VlessProfile profile)
    {
        if (Port == 0)
        {
            var reservation = new TcpListener(IPAddress.Loopback, 0);
            reservation.Start();
            try { Port = ((IPEndPoint)reservation.LocalEndpoint).Port; }
            finally { reservation.Stop(); }
        }

        string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "core", "xray.exe");
        using var binary = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var digest = SHA256.Create();
        if (BitConverter.ToString(digest.ComputeHash(binary)).Replace("-", "") != CoreHash)
            throw new InvalidDataException("Проверка Xray не прошла. Распакуй программу заново.");

        job = CreateJobObject(IntPtr.Zero, null);
        // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE ensures the proxy exits if the parent crashes.
        var limits = new JobLimits { Flags = 0x2000 };
        if (job.IsInvalid || !SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)))
            throw new InvalidOperationException();

        core = Process.Start(new ProcessStartInfo
        {
            FileName = path, WorkingDirectory = Path.GetDirectoryName(path),
            Arguments = "run -config stdin:", UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        });
        if (core == null || !AssignProcessToJobObject(job, core.Handle)) throw new InvalidOperationException();
        core.BeginOutputReadLine();
        core.BeginErrorReadLine();
        // Keep the link and generated configuration out of files and process arguments.
        byte[] config = Encoding.UTF8.GetBytes(profile.Configuration(Port));
        using (var input = core.StandardInput.BaseStream) input.Write(config, 0, config.Length);

        for (int attempt = 0; attempt < 40 && Running; attempt++)
        {
            await Task.Delay(100);
            if (!Running) break;
            using var socket = new TcpClient();
            try
            {
                await socket.ConnectAsync(IPAddress.Loopback, Port);
                if (Running) return;
            }
            catch (SocketException) { }
        }
        throw new InvalidDataException("Xray не запустился. Проверь параметры сервера и повтори попытку.");
    }

    public async Task<bool> CheckAsync()
    {
        var request = WebRequest.CreateHttp("http://www.msftconnecttest.com/connecttest.txt");
        request.Proxy = new WebProxy("127.0.0.1", Port);
        request.AllowAutoRedirect = false;
        request.KeepAlive = false;
        request.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
        try
        {
            using var timeout = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(10));
            using var abort = timeout.Token.Register(request.Abort);
            using var response = (HttpWebResponse)await request.GetResponseAsync();
            if (response.StatusCode != HttpStatusCode.OK) return false;
            using var reader = new StreamReader(response.GetResponseStream());
            var buffer = new char[64];
            int count = await reader.ReadBlockAsync(buffer, 0, buffer.Length);
            return Running && new string(buffer, 0, count).Trim() == "Microsoft Connect Test";
        }
        catch (Exception ex) when (ex is WebException or IOException or OperationCanceledException or ObjectDisposedException)
        {
            return false;
        }
    }

    public void Dispose()
    {
        job?.Dispose();
        job = null;
        if (core == null) return;
        try
        {
            if (!core.WaitForExit(600)) core.Kill();
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
        core.Dispose();
        core = null;
    }

    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on the x64 Windows target.
    [StructLayout(LayoutKind.Explicit, Size = 144)]
    private struct JobLimits { [FieldOffset(16)] public uint Flags; }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll")]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int infoClass, ref JobLimits limits, int length);

    [DllImport("kernel32.dll")]
    private static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
}
