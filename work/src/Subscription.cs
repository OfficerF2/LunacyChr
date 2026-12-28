using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace LunacyChr;

// Only the metadata and display names are sent to the browser interface.
internal sealed class Subscription
{
    private const int SizeLimit = 2 * 1024 * 1024;
    public string Url { get; set; }
    public string Title { get; set; }
    public DateTime Updated { get; set; }
    public int IntervalHours { get; set; } = 1;
    public long? UsedBytes { get; set; }
    public long? TotalBytes { get; set; }
    public long? Expires { get; set; }
    public int Selected { get; set; }
    public int Skipped { get; set; }
    public List<string> Links { get; set; } = new();
    [JsonIgnore] public List<VlessProfile> Servers { get; } = new();

    private static readonly HttpClient Http = new(new HttpClientHandler
    {
        AllowAutoRedirect = false,
        SslProtocols = System.Security.Authentication.SslProtocols.Tls12,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
    }) { MaxResponseContentBufferSize = SizeLimit, Timeout = TimeSpan.FromSeconds(18) };

    public static bool IsSubscription(string text) =>
        text?.StartsWith("https://", StringComparison.OrdinalIgnoreCase) == true;

    public static async Task<Subscription> FetchAsync(string url, CancellationToken token)
    {
        if (string.IsNullOrWhiteSpace(url) || url.Length > 8192 || !IsSubscription(url) ||
            WebAddress.Parse(url) is not Uri uri || uri.IsLoopback || url.Any(char.IsWhiteSpace))
            throw new InvalidDataException("Проверь HTTPS-ссылку на подписку.");

        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        request.Headers.UserAgent.ParseAdd("LunacyChr/2.0 (Windows; Xray)");
        request.Headers.Accept.ParseAdd("application/json, text/plain, */*");
        using var response = await Http.SendAsync(request, token).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw new InvalidDataException($"Провайдер вернул HTTP {(int)response.StatusCode}. Проверь ссылку и срок подписки.");
        string body = Encoding.UTF8.GetString(await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false));
        string Header(string name) => response.Headers.TryGetValues(name, out var values) ? values.FirstOrDefault() : null;
        return Parse(url, body, Header("profile-title"), Header("subscription-userinfo"), Header("profile-update-interval"));
    }

    public static Subscription Parse(string url, string body, string title, string usage, string interval)
    {
        var sub = new Subscription { Url = url, Updated = DateTime.UtcNow };
        if (int.TryParse(interval, out int hours) && hours > 0) sub.IntervalHours = Math.Min(168, hours);
        if (title?.StartsWith("base64:", StringComparison.OrdinalIgnoreCase) == true)
            title = Decode(title.Substring(7));
        sub.Title = DisplayName(title, new Uri(url).Host);
        sub.ParseUsage(usage);

        string text = body.Trim().TrimStart('\uFEFF').Trim();
        if (!text.StartsWith("[") && !text.StartsWith("{") && text.IndexOf("vless://", StringComparison.OrdinalIgnoreCase) < 0)
            text = Decode(text)?.Trim().TrimStart('\uFEFF').Trim() ?? "";
        if (text.StartsWith("[") || text.StartsWith("{"))
        {
            using var reader = new JsonTextReader(new StringReader(text)) { MaxDepth = 40, DateParseHandling = DateParseHandling.None };
            JToken root = JToken.ReadFrom(reader);
            var configs = root as JArray ?? new JArray(root);
            foreach (var config in configs.OfType<JObject>())
            {
                if (config["outbounds"] is not JArray nodes) continue;
                foreach (var node in nodes.OfType<JObject>().Where(item => (string)item["protocol"] == "vless"))
                {
                    try { sub.Add(FromJson(config, node)); }
                    catch (Exception ex) when (ex is ArgumentException or FormatException or InvalidOperationException or InvalidCastException)
                    {
                        sub.Skipped++;
                    }
                }
            }
        }
        else
        {
            foreach (string row in text.Split('\n'))
            {
                string line = row.Trim();
                if (line.StartsWith("vless://", StringComparison.OrdinalIgnoreCase)) sub.Add(line);
                else if (line.Contains("://") && !line.StartsWith("#")) sub.Skipped++;
            }
        }
        if (sub.Servers.Count == 0)
            throw new InvalidDataException("В ответе нет подходящих VLESS-серверов. Проверь ссылку на подписку и поддержку TLS или REALITY.");
        return sub;
    }

    public void Restore()
    {
        if (!IsSubscription(Url) || Links == null || Links.Count == 0 || Links.Count > 500)
            throw new InvalidDataException();
        foreach (string link in Links) Servers.Add(new VlessProfile(link));
        if (Selected < 0 || Selected >= Servers.Count) Selected = 0;
    }

    public string ServerName(int index) => DisplayName(Servers[index].Name, "Сервер " + (index + 1));

    private void Add(string link)
    {
        if (Servers.Count >= 500) throw new InvalidDataException("Список превышает 500 серверов.");
        try
        {
            var profile = new VlessProfile(link);
            Servers.Add(profile);
            Links.Add(link);
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException) { Skipped++; }
    }

    private static string DisplayName(string value, string fallback)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Contains("://") || value.IndexOf("token=", StringComparison.OrdinalIgnoreCase) >= 0)
            return fallback;
        return new string(value.Where(c => !char.IsControl(c)).Take(128).ToArray()).Trim();
    }

    private static string Decode(string encoded)
    {
        string clean = string.Concat(encoded.Where(c => !char.IsWhiteSpace(c))).Replace('-', '+').Replace('_', '/');
        try { return Encoding.UTF8.GetString(Convert.FromBase64String(clean.PadRight((clean.Length + 3) / 4 * 4, '='))); }
        catch (FormatException) { return null; }
    }

    private void ParseUsage(string value)
    {
        if (string.IsNullOrWhiteSpace(value)) return;
        long? up = null, down = null;
        foreach (string part in value.Split(';'))
        {
            string[] pair = part.Split('=');
            if (pair.Length != 2 || !long.TryParse(pair[1].Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out long number)) continue;
            switch (pair[0].Trim().ToLowerInvariant())
            {
                case "upload": up = number; break;
                case "download": down = number; break;
                case "total" when number > 0: TotalBytes = number; break;
                case "expire" when number > 0 && number <= 253402300799: Expires = number; break;
            }
        }
        if (up.HasValue || down.HasValue) UsedBytes = (long)Math.Min(long.MaxValue, (decimal)(up ?? 0) + (down ?? 0));
    }

    // Rebuild a single supported outbound. Remote routing rules and listeners are never applied.
    private static string FromJson(JObject config, JObject node)
    {
        var settings = node["settings"] as JObject;
        var endpoint = (settings?["vnext"] as JArray)?.First as JObject ?? settings;
        var user = (endpoint?["users"] as JArray)?.First as JObject ?? endpoint;
        var stream = node["streamSettings"] as JObject;
        string host = (string)endpoint?["address"];
        if (string.IsNullOrWhiteSpace(host) || Uri.CheckHostName(host) == UriHostNameType.Unknown ||
            !Guid.TryParse((string)user?["id"], out var id) || !ushort.TryParse((string)endpoint["port"], out var port))
            throw new FormatException();
        if (host.Contains(":") && !host.StartsWith("[")) host = "[" + host + "]";
        string network = (string)stream?["network"] ?? "tcp";
        string security = (string)stream?["security"] ?? "none";
        var transport = stream?[network + "Settings"] as JObject;
        var secure = stream?[security + "Settings"] as JObject;
        var parameters = new Dictionary<string, string>
        {
            ["type"] = network, ["security"] = security, ["flow"] = (string)user["flow"],
            ["encryption"] = (string)user["encryption"], ["sni"] = (string)secure?["serverName"],
            ["pbk"] = (string)(secure?["password"] ?? secure?["publicKey"]), ["sid"] = (string)secure?["shortId"],
            ["spx"] = (string)secure?["spiderX"], ["fp"] = (string)secure?["fingerprint"],
            ["pqv"] = (string)secure?["mldsa65Verify"], ["path"] = (string)transport?["path"],
            ["host"] = (string)(transport?["host"] ?? transport?["headers"]?["Host"]),
            ["serviceName"] = (string)transport?["serviceName"], ["authority"] = (string)transport?["authority"],
            ["mode"] = (bool?)transport?["multiMode"] == true ? "multi" : (string)transport?["mode"],
            ["allowInsecure"] = (bool?)secure?["allowInsecure"] == true ? "1" : null
        };
        if (secure?["alpn"] is JArray alpn) parameters["alpn"] = string.Join(",", alpn.Values<string>());
        string query = string.Join("&", parameters.Where(p => !string.IsNullOrEmpty(p.Value))
            .Select(p => p.Key + "=" + Uri.EscapeDataString(p.Value)));
        string name = (string)(config["remarks"] ?? config["remark"] ?? node["tag"]) ?? "";
        return $"vless://{id:D}@{host}:{port}?{query}#{Uri.EscapeDataString(name)}";
    }
}
