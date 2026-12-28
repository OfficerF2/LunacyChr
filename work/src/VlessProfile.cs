using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace LunacyChr;

internal sealed class VlessProfile
{
    private readonly JObject outbound;
    public string Label { get; }
    public string Transport { get; }
    public string Name { get; }

    public VlessProfile(string link)
    {
        if (string.IsNullOrWhiteSpace(link) || link.Length > 16384 ||
            !Uri.TryCreate(link.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != "vless" ||
            uri.Port < 1 || string.IsNullOrEmpty(uri.Host) || uri.AbsolutePath is not ("" or "/") ||
            !Guid.TryParseExact(Uri.UnescapeDataString(uri.UserInfo), "D", out Guid id) || id == Guid.Empty)
            throw new FormatException("Нужна полная ссылка vless:// с UUID, адресом и портом сервера.");

        var parameters = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in uri.Query.TrimStart('?').Split('&'))
        {
            if (item.Length == 0) continue;
            var pair = item.Split(new[] { '=' }, 2);
            string key = Uri.UnescapeDataString(pair[0]);
            if (parameters.ContainsKey(key)) throw new FormatException("Параметры ссылки повторяются. Проверь ссылку.");
            string value = pair.Length == 2 ? Uri.UnescapeDataString(pair[1]) : "";
            if (value.Any(char.IsControl)) throw new FormatException("В ссылке есть недопустимые символы.");
            parameters.Add(key, value);
        }

        string Get(string name, string fallback = "") =>
            parameters.TryGetValue(name, out string value) && value.Length != 0 ? value : fallback;
        string host = uri.IdnHost.Trim('[', ']');
        string network = Get("type", "tcp").ToLowerInvariant();
        if (network == "tcp") network = "raw";
        string security = Get("security", "none").ToLowerInvariant();
        string flow = Get("flow");
        if (security is not ("tls" or "reality") && !(security == "none" && uri.IsLoopback))
            throw new FormatException("Для удалённого сервера нужна ссылка с TLS или REALITY.");
        if (Get("allowInsecure", "0") is not ("0" or "false") || Get("insecure", "0") is not ("0" or "false"))
            throw new FormatException("Нужен профиль с включённой проверкой сертификата.");
        if (Get("encryption", "none") != "none" || Get("headerType", "none") != "none" || Get("extra") != "")
            throw new FormatException("Эта ссылка использует неподдерживаемые параметры транспорта или шифрования.");
        if (flow != "" && (network != "raw" || flow is not ("xtls-rprx-vision" or "xtls-rprx-vision-udp443")))
            throw new FormatException("Поддерживается режим Vision для TCP.");

        var stream = new JObject { ["network"] = network, ["security"] = security };
        switch (network)
        {
            case "raw": break;
            case "ws":
                stream["wsSettings"] = new JObject { ["host"] = Get("host"), ["path"] = Get("path", "/") };
                break;
            case "grpc":
                stream["grpcSettings"] = new JObject
                {
                    ["serviceName"] = Get("serviceName"), ["authority"] = Get("authority"),
                    ["multiMode"] = Get("mode") == "multi"
                };
                break;
            case "xhttp":
                stream["xhttpSettings"] = new JObject
                {
                    ["host"] = Get("host"), ["path"] = Get("path", "/"), ["mode"] = Get("mode", "auto")
                };
                break;
            default: throw new FormatException("Поддерживаются TCP, WebSocket, gRPC и XHTTP.");
        }

        if (security == "reality")
        {
            string key = Get("pbk").TrimEnd('=');
            if (!Regex.IsMatch(key, @"^[A-Za-z0-9_-]{43}$") || Get("sni") == "" ||
                !Regex.IsMatch(Get("sid"), @"^(?:[0-9a-fA-F]{2}){0,8}$"))
                throw new FormatException("Проверь параметры REALITY в ссылке — sni, pbk и sid.");
            stream["realitySettings"] = new JObject
            {
                ["serverName"] = Get("sni"), ["password"] = key, ["shortId"] = Get("sid"),
                ["fingerprint"] = Get("fp", "chrome"), ["spiderX"] = Get("spx", "/")
            };
            if (Get("pqv") != "") stream["realitySettings"]["mldsa65Verify"] = Get("pqv");
        }
        else if (security == "tls")
        {
            var tls = new JObject { ["serverName"] = Get("sni", Get("host", host)) };
            if (Get("fp") != "") tls["fingerprint"] = Get("fp");
            if (Get("alpn") != "") tls["alpn"] = new JArray(Get("alpn").Split(',').Select(token => token.Trim()));
            stream["tlsSettings"] = tls;
        }

        Transport = $"{(network == "raw" ? "TCP" : network.ToUpperInvariant())} · {security.ToUpperInvariant()}";
        Label = $"{uri.Host}:{uri.Port} · {Transport}";
        Name = uri.Fragment.Length > 1 ? Uri.UnescapeDataString(uri.Fragment.Substring(1)).Trim() : "";
        outbound = new JObject
        {
            ["protocol"] = "vless",
            ["settings"] = new JObject
            {
                ["address"] = host, ["port"] = uri.Port, ["id"] = id.ToString("D"),
                ["encryption"] = "none", ["flow"] = flow
            },
            ["streamSettings"] = stream
        };
    }

    public string Configuration(int port)
    {
        return JsonConvert.SerializeObject(new
        {
            log = new { loglevel = "none" },
            inbounds = new[] { new { listen = "127.0.0.1", port, protocol = "http", settings = new { } } },
            outbounds = new[] { outbound }
        });
    }
}
