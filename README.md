# r2modman-pirat

Форк [r2modman](https://github.com/ebkr/r2modmanPlus) для управления модами Thunderstore с расширенной поддержкой запуска игр без Steam, работы с Windows-играми на Linux и сторонними ярлыками Steam.

> **Важно:** репозиторий не связан с авторами оригинального r2modmanPlus. По всем вопросам, относящимся к добавленным режимам запуска и автообновлению форка, обращайтесь в Issues этого репозитория.

## Основные отличия от оригинала

- **Direct launch (no Steam):** прямой запуск исполняемого файла игры без клиента Steam.
- **Поиск и выбор раннеров на Linux:** автоматическое определение `wine`, `umu-run`, `Proton` и `GE-Proton` в `PATH`, стандартных папках Steam, Flatpak Steam и `compatibilitytools.d`, а также ручной выбор файла или скрипта-обёртки. При запуске Windows `.exe` без заданной обёртки открывается окно выбора раннера с возможностью запомнить выбор для игры и профиля.
- **Корректный запуск через Wine / Proton / umu-run:**
  - безопасная передача аргументов без shell-склейки (поддерживаются пути с пробелами, скобками и спецсимволами);
  - автоматический `WINEDLLOVERRIDES="winhttp=n,b"`, если переменная не переопределена пользователем;
  - отдельный префикс Proton на каждую игру, профиль и путь раннера с переменными `STEAM_COMPAT_CLIENT_INSTALL_PATH` и `STEAM_COMPAT_DATA_PATH`.
- **Third-party Steam game (сторонние ярлыки Steam):**
  - корректный пересчёт 64-битного `GameID` из `shortcuts.vdf` (с учётом signed `int32` формата `appid`);
  - устойчивый запуск `steam://rungameid/<gameId>` на Linux с очисткой переменных окружения AppImage (`LD_LIBRARY_PATH`, `APPDIR`, `APPIMAGE`, `LD_PRELOAD` и др.) и цепочкой fallback: нативный `steam` → Flatpak `com.valvesoftware.Steam` → `xdg-open` → `shell.openExternal`;
  - генерация готовой строки Steam `LaunchOptions` (пресеты **Modded** и **Vanilla**) с безопасным экранированием путей загрузчика (BepInEx/Doorstop, MelonLoader), сохранением пользовательских флагов и без дублирования `%command%`;
  - копирование строки или безопасная запись в `shortcuts.vdf` (типизированный бинарный VDF-writer, резервная копия `shortcuts.vdf.bak`, атомарная замена и блокировка перезаписи, пока Steam запущен);
  - проверка `LaunchOptions` перед запуском **Start modded** и диалог предупреждения, если в ярлыке не хватает `WINEDLLOVERRIDES` или аргументов загрузчика.
- **Локализация и автообновление:** добавленные настройки и диалоги переведены на русский и английский языки. Автообновление работает из релизов этого форка для установок AppImage с правом записи (`.deb`, Flatpak и режим разработки автообновление не поддерживают).

## Установка (Linux)

Актуальные сборки публикуются в разделе [Releases](https://github.com/Dafirka/r2modman-pirat/releases):

- **AppImage** (`r2modman-pirat-<version>-x86_64.AppImage`) — скачайте файл, сделайте его исполняемым и запустите:
  ```bash
  chmod +x r2modman-pirat-*.AppImage
  ./r2modman-pirat-*.AppImage
  ```
- **`.deb`** — пакет для систем на базе Debian/Ubuntu (без встроенного автообновления).

## Использование

### 1. Direct launch (no Steam)

1. Откройте профиль игры → **Settings** → раздел режима запуска и выберите **Direct launch (no Steam)**.
2. Укажите папку игры и исполняемый файл.
3. На Linux для `.exe`-файлов выберите раннер через кнопку **«Найти раннеры»** (либо укажите путь к `wine`, `umu-run`, `Proton` или своему скрипту вручную). Если поле обёртки оставить пустым, при нажатии **Start modded** появится окно выбора раннера.

### 2. Third-party Steam game

1. Добавьте игру в Steam как стороннюю игру (если ещё не добавлена) и перезапустите Steam, чтобы запись сохранилась в `shortcuts.vdf`.
2. В настройках профиля `r2modman-pirat` выберите **Third-party Steam game** и нужный ярлык из списка (подставится 64-битный `Steam GameID`).
3. В блоке **Steam LaunchOptions** выберите пресет (**Modded** или **Vanilla**) и примените параметры одним из двух способов:
   - **Скопировать параметры запуска Steam** и вставить строку в свойства ярлыка в Steam (**Свойства → Общие → Параметры запуска**).
   - Полностью закрыть Steam и нажать **«Записать в shortcuts.vdf»** — программа создаст `shortcuts.vdf.bak` и атомарно обновит поле `LaunchOptions` нужного ярлыка.
4. Запустите игру кнопкой **Start modded**. Программа открывает `steam://rungameid/<gameId>` без конфликтующего суффикса `//args`; если в `shortcuts.vdf` не хватает нужных параметров, появится окно с предложением скопировать строку, открыть настройки, запустить всё равно или отменить запуск.

> **Совет для Linux / Flatpak Steam:**
> - Если система не знает, чем открывать `steam://`, проверьте `xdg-mime query default x-scheme-handler/steam` и при пустом выводе привяжите обработчик (`steam.desktop` или `com.valvesoftware.Steam.desktop`).
> - Если Steam установлен как Flatpak, убедитесь, что у него есть доступ к папке профиля `r2modman-pirat` и директории с игрой.

## Разработка и сборка

```bash
pnpm run typecheck
pnpm run test
pnpm run build-linux
```

Релизные сборки Linux (`.AppImage`, `.deb`, `latest-linux.yml`) собираются через GitHub Actions workflow `.github/workflows/build-release.yml` (**Build and release fork**) при отправке тега вида `v3.2.22-custom.X`.

Подробный список изменений по версиям доступен в [`CHANGELOG.md`](CHANGELOG.md).

## Благодарности и лицензия

Основано на оригинальном проекте [ebkr/r2modmanPlus](https://github.com/ebkr/r2modmanPlus). Условия использования и лицензия соответствуют файлу `LICENSE` в этом репозитории.
