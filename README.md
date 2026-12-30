# LunacyChr

Браузер с настраиваемой стартовой страницей, виджетами, аниме-обоями, историей и вкладками в нескольких окнах.

[Windows 2.6](https://github.com/OfficerF2/LunacyChr/releases/tag/v2.6) · [macOS 2.2.2](https://github.com/OfficerF2/LunacyChr/releases/tag/macos-v2.2.2) · [Все выпуски](https://github.com/OfficerF2/LunacyChr/releases) · [SHA-256 архивов](SHA256SUMS.txt)

![Стартовая страница LunacyChr](docs/home.png)

## Версии

| Сборка | Где найти описание |
| --- | --- |
| Windows 2.6, x64, WebView2 | [Установка и настройки](docs/Windows.md) |
| Windows 2.6 Clean | Отдельный профиль и отдельная регистрация в Windows |
| macOS 2.2.2, Apple Silicon и Intel | [Предварительная версия для Mac](work/mac-tools/mac-guide.txt) |

В Windows настройки показывают, какие приложения открывают HTTP и HTTPS. В разделе «Вкладки и звук» можно управлять открытой страницей, возвращаться к предыдущей вкладке, отключать фоновый звук и защищать закреплённые вкладки от случайного закрытия. Ctrl+M переключает звук вкладки, Ctrl+Shift+K дублирует страницу.

Для полноэкранного видео используйте кнопку плеера. Нажмите Esc для выхода. В Windows клавиша F11 разворачивает текущий сайт. Выбор профиля производительности отключает экорежим, сохраняя заданную задержку сна вкладок.

Распакуйте ZIP целиком. В Windows запустите `LunacyChr.exe`. Для открытия ссылок из других приложений выберите «Настройки» → «Сделать основным» и подтвердите выбор в Windows. Для Mac распакуйте архив на самом Mac. Версии для Windows и macOS развиваются отдельно.

## Сборка Windows

Нужны Windows x64, .NET SDK, доступ к NuGet и WebView2 Runtime для запуска. Выполните в PowerShell из корня проекта одну из команд.

```powershell
./build-windows.ps1
./build-windows.ps1 -Clean
```

Результат находится в `outputs/Windows` или `outputs/Windows-Clean`. Исходники находятся в [work/src](work/src). Для чистой сборки скрипт заменяет точку входа файлом [work/clean/Program.cs](work/clean/Program.cs). В каталоге [licenses](licenses) хранятся лицензии зависимостей. В комплект входит [Xray-core 26.12.22](https://github.com/XTLS/Xray-core/releases/tag/v26.12.22).

## Сборка macOS

Код находится в [work/mac-app](work/mac-app). Для упаковки нужен Node.js 24. Поместите в `work/mac-tools` архивы Darwin arm64 и x64 из [Electron 45.8.2](https://github.com/electron/electron/releases/tag/v45.8.2) и обе версии Xray для macOS. Имена и контрольные суммы записаны в [списке зависимостей](work/mac-tools/SHA256SUMS.txt).

```sh
node -e "require('fs').mkdirSync('outputs',{recursive:true})"
node work/mac-tools/package.cjs arm64
node work/mac-tools/package.cjs x64
```

Упаковка проверяет структуру ZIP, архитектуру и символьные ссылки. Для проверки запуска нужен настоящий Mac.

## Проверки и личные данные

Сценарии `work/verify-*.mjs` относятся к разным этапам разработки. Полноэкранный режим и настройки сна проверяет `verify-fullscreen.mjs`, а управление вкладками и звуком — `verify-tabs26.mjs`. Они требуют изолированного профиля WebView2, каталога `work/screens` и локального тестового окружения. Для тестов TLS создайте свой временный самоподписанный сертификат `work/protection-local.pfx` без пароля. Не добавляйте его в доверенные.

В репозитории нет рабочих профилей, сеансов входа, персональных подписок или ключей тестового сертификата. Старые ZIP-файлы сохранены для истории. Для повседневной работы выбирайте последнюю версию своей платформы.
