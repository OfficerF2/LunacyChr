using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Timer = System.Windows.Forms.Timer;

namespace LunacyChr;

internal sealed partial class BrowserWindow
{
    private static readonly Timer subscriptionTimer = new() { Interval = 60000 };
    private static readonly CancellationTokenSource subscriptionLifetime = new();
    private static Subscription subscription;
    private static string activeSubscriptionLink;
    private static bool importing;
    private static string importError;
    private static int revision;
    private static DateTime nextRefresh;
    private static string SubscriptionPath => Path.Combine(dataPath, "subscription.dat");

    private static object SubscriptionState()
    {
        if (subscription == null) return null;
        return new
        {
            revision,
            title = subscription.Title,
            updated = new DateTimeOffset(subscription.Updated).ToUnixTimeSeconds(),
            hours = subscription.IntervalHours,
            used = subscription.UsedBytes,
            total = subscription.TotalBytes,
            expires = subscription.Expires,
            skipped = subscription.Skipped,
            saved = File.Exists(SubscriptionPath),
            selected = subscription.Selected,
            active = vpn.Running ? subscription.Links.IndexOf(activeSubscriptionLink) : -1,
            servers = subscription.Servers.Select((profile, index) => new
            {
                name = subscription.ServerName(index), transport = profile.Transport
            })
        };
    }

    private static void InitializeSubscription()
    {
        subscriptionTimer.Tick += (_, _) =>
        {
            if (subscription != null && DateTime.UtcNow >= nextRefresh) RefreshSubscription();
        };
        subscriptionTimer.Start();
        if (!File.Exists(SubscriptionPath)) return;
        try
        {
            byte[] plain = ProtectedData.Unprotect(File.ReadAllBytes(SubscriptionPath), null, DataProtectionScope.CurrentUser);
            var cached = JsonConvert.DeserializeObject<Subscription>(Encoding.UTF8.GetString(plain));
            if (cached == null) throw new InvalidDataException();
            cached.Restore();
            nextRefresh = cached.Updated.AddHours(cached.IntervalHours);
            subscription = cached;
        }
        catch (Exception)
        {
            importError = "Не удалось прочитать сохранённую подписку. Добавь ссылку заново.";
        }
    }

    private static void SaveProtected(string path, string value)
    {
        byte[] bytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(value), null, DataProtectionScope.CurrentUser);
        string temporary = path + ".tmp";
        File.WriteAllBytes(temporary, bytes);
        if (File.Exists(path)) File.Replace(temporary, path, null);
        else File.Move(temporary, path);
    }

    private static void PersistSubscription(Subscription value)
    {
        SaveProtected(SubscriptionPath, JsonConvert.SerializeObject(value));
    }

    private static async Task ImportSubscriptionAsync(string url, bool remember)
    {
        if (NoWindows || importing || switching || checking) return;
        importing = true;
        importError = null;
        Broadcast();
        try
        {
            var result = await Subscription.FetchAsync(url, subscriptionLifetime.Token);
            if (NoWindows) return;
            if (subscription?.Url == result.Url)
            {
                int index = result.Links.IndexOf(subscription.Links[subscription.Selected]);
                if (index < 0)
                {
                    string name = subscription.Servers[subscription.Selected].Name;
                    if (name.Length > 0) index = result.Servers.FindIndex(server => server.Name == name);
                }
                result.Selected = Math.Max(0, index);
            }

            if (remember) PersistSubscription(result);
            else if (File.Exists(SubscriptionPath)) File.Delete(SubscriptionPath);
            subscription = result;
            revision++;
            nextRefresh = result.Updated.AddHours(result.IntervalHours);
        }
        catch (Exception ex)
        {
            if (NoWindows) return;
            nextRefresh = DateTime.UtcNow.AddMinutes(15);
            importError = ex switch
            {
                InvalidDataException => ex.Message,
                JsonException => "Провайдер прислал некорректный JSON.",
                OperationCanceledException => "Истекло время ожидания. Повтори загрузку.",
                IOException or UnauthorizedAccessException or CryptographicException => "Не удалось сохранить подписку в Windows.",
                _ => "Не удалось загрузить подписку. Проверь интернет и адрес провайдера."
            };
        }
        finally
        {
            importing = false;
            if (!NoWindows) Broadcast();
        }
    }

    private static void RefreshSubscription()
    {
        if (subscription != null) _ = ImportSubscriptionAsync(subscription.Url, File.Exists(SubscriptionPath));
    }

    private static async Task SelectServerAsync(int index, long? displayedRevision)
    {
        if (subscription == null || importing || displayedRevision != revision || index < 0 ||
            index >= subscription.Servers.Count || !CanSwitch()) return;
        subscription.Selected = index;
        importError = null;
        if (File.Exists(SubscriptionPath))
        {
            try { PersistSubscription(subscription); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
            {
                importError = "Не удалось запомнить выбранный сервер.";
            }
        }
        await ConnectVpnAsync(null, false, subscription.Servers[index]);
    }

    private static void ForgetSubscription()
    {
        if (importing || switching || (vpn.Running && activeSubscriptionLink != null)) return;
        try
        {
            if (File.Exists(SubscriptionPath)) File.Delete(SubscriptionPath);
            subscription = null;
            activeSubscriptionLink = null;
            importError = null;
            revision++;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            importError = "Не удалось удалить подписку из Windows.";
        }
        Broadcast();
    }
}
