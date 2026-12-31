using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private static string LoadEffectResource(string name)
    {
        using var stream = typeof(BrowserWindow).Assembly.GetManifestResourceStream(name);
        if (stream == null) return "";
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }

    private static readonly string EffectSource = LoadEffectResource("site-effects.js").Trim();
    private static readonly string WinterFx = LoadEffectResource("winter-fx.js").Trim();
    private int effectRevision;
    private string effectScript;
    private string fullscreenEffects;
    private string lastEffectSettings;

    private void SetSiteEffects(JObject command)
    {
        // Only allow the cosmetic settings from our trusted UI. Never pass the full preferences object.
        string Option(string key) => command[key]?.Type == JTokenType.String ? command.Value<string>(key) : "";
        string pointer = Option("pointer"), trail = Option("trail"), click = Option("click");
        string quality = Option("quality"), color = Option("color");
        if (pointer is not ("star" or "sakura" or "comet" or "flake" or "candy" or "pine" or "gift" or "snowman" or "mitten" or "kitty" or "pixel")) pointer = "auto";
        if (trail is not ("stars" or "petals" or "neon" or "flakes" or "fairy" or "tinsel")) trail = "none";
        if (click is not ("wave" or "burst" or "firework" or "blizzard" or "confetti")) click = "none";
        if (quality is not ("regular" or "eco" or "lush")) quality = "regular";
        if (!Regex.IsMatch(color, @"\A#[0-9a-fA-F]{6}\z")) color = "#d7adff";
        if (!data.Animations || data.Eco) trail = click = "none";
        bool snow = data.Animations && !data.Eco && command["snow"]?.Type == JTokenType.Boolean && command.Value<bool>("snow");
        string snowfall = Option("snowfall"), snowSpeed = Option("snowSpeed");
        if (snowfall is not ("light" or "heavy")) snowfall = "normal";
        if (snowSpeed is not ("slow" or "fast")) snowSpeed = "normal";
        var settings = JsonConvert.SerializeObject(new { pointer, trail, click, quality, color, snow, snowfall, snowSpeed });
        if (lastEffectSettings == settings) return;
        lastEffectSettings = settings;
        string asset = pointer == "auto" ? "" :
            Convert.ToBase64String(Encoding.UTF8.GetBytes(LoadEffectResource(pointer + ".svg")));
        string Script(string options) => "(" + EffectSource + ")(" + options + "," + JsonConvert.SerializeObject(asset) + "," + WinterFx + ");";
        effectScript = Script(settings);
        fullscreenEffects = snow ? Script(JsonConvert.SerializeObject(new { pointer, trail, click, quality, color, snow = false })) : null;
        effectRevision++;
        ApplySiteEffects(active);
    }

    private void ApplySiteEffects(BrowserTab tab)
    {
        if (closing || tab == null || tab != active || tab.AtHome || tab.Error != null ||
            tab.EffectRevision == effectRevision || effectScript == null || EffectSource.Length == 0) return;
        var core = tab.View?.CoreWebView2;
        if (core == null || core.IsSuspended || WebAddress.Parse(core.Source) is not Uri uri) return;
        if (uri.Host.TrimEnd('.').Equals("accounts.google.com", StringComparison.OrdinalIgnoreCase)) return;
        tab.EffectRevision = effectRevision;
        tab.EffectDocument = tab.NavigationId;
        _ = RunSiteEffectsAsync(tab, core, effectRevision, fullscreenTab == tab ? fullscreenEffects ?? effectScript : effectScript);
    }

    // F11 expands the native viewport without a DOM fullscreenchange event.
    private void RefreshFullscreenEffects(BrowserTab tab)
    {
        if (fullscreenEffects == null) return;
        tab.EffectRevision = -1;
        ApplySiteEffects(tab);
    }

    private async Task RunSiteEffectsAsync(BrowserTab tab, Microsoft.Web.WebView2.Core.CoreWebView2 core,
        int revision, string script)
    {
        try { await core.ExecuteScriptAsync(script); }
        catch (Exception ex) when (ex is InvalidOperationException or COMException or ArgumentException or TaskCanceledException)
        {
            if (!closing && tab.EffectRevision == revision) tab.EffectRevision = -1;
        }
    }
}
