type Params = Record<string, string | number>;

const en = {
    noSteam: 'No Steam',
    noSteamTooltip: 'Launch this game/profile without launching Steam',
    update: 'Update',
    updateTo: 'Update v{version}',
    downloading: 'Downloading {percent}%',
    downloadingUnknown: 'Downloading…',
    restartToUpdate: 'Restart to update',
    updateTooltip: 'Current version: v{current}. New version: v{latest}.',
    updateFailed: 'Could not update the app. Open the releases page to download it manually.',
    updateUnsupported: 'Automatic update is not available for this installation. Opening the latest release page.',
    releasePageOpened: 'Opening the latest release page in your browser.',
    launchModeTitle: 'Launch mode',
    launchModeDescription: 'Choose how the game is started. "Direct launch (no Steam)" skips Steam completely and starts the game executable directly with all mod loader arguments and environment variables. "Third-party Steam game" opens a shortcut via steam://rungameid/<id>.',
    launchModeLabel: 'Launch mode',
    modeSteam: 'Normal Steam',
    modeDirect: 'Direct launch (no Steam)',
    modeThirdPartySteam: 'Third-party Steam game',
    globalDefaults: 'Default launch mode for new games/profiles',
    gameFolder: 'Game folder',
    gameFolderHint: 'Required for installing mods and launching directly. Autodetection via Steam manifests is skipped in No Steam mode.',
    executablePath: 'Game executable (optional)',
    executablePathHint: 'Leave empty to find the executable automatically in the game folder. On Windows this is usually the .exe file; on Linux it can be a native binary or a Windows .exe used with a wrapper.',
    wrapperCommand: 'Launch wrapper command (Linux, optional)',
    wrapperCommandHint: 'For example: wine, proton run, or a path to your own script. Spaces and arguments are supported.',
    shortcutLabel: 'Steam shortcut',
    shortcutPlaceholder: 'Select a shortcut from shortcuts.vdf',
    shortcutManualLabel: 'or Shortcut AppID / steam://rungameid/<id>',
    shortcutManualPlaceholder: 'e.g. 1234567890 or steam://rungameid/1234567890',
    refreshShortcuts: 'Refresh shortcuts',
    shortcutsLoading: 'Reading Steam shortcuts…',
    shortcutsEmpty: 'shortcuts.vdf was not found or contains no shortcuts. Enter the Shortcut AppID manually or switch to direct launch.',
    shortcutsError: 'Could not read shortcuts.vdf ({reason}). Enter the Shortcut AppID manually or switch to direct launch.',
    shortcutsLoaded: 'Loaded shortcuts: {count}',
    shortcutsSource: 'Source: {path}',
    browse: 'Browse',
    clear: 'Clear',
    invalidMode: 'Invalid launch mode.',
    gameDirMissing: 'Game folder is not set. Set it in Settings → Launch mode before launching without Steam.',
    gameDirNotFound: 'Game folder does not exist: {path}',
    exeMissing: 'Game executable is not set or was not found in the game folder. Set the executable path in Settings → Launch mode.',
    exeNotFound: 'Game executable does not exist: {path}',
    shortcutMissing: 'Steam shortcut AppID is not set. Select a shortcut from shortcuts.vdf or enter the AppID manually in Settings → Launch mode.',
    shortcutInvalid: 'Invalid shortcut AppID: {value}. Use a number or steam://rungameid/<id>.',
    wrapperInvalid: 'Launch wrapper command is invalid: {value}',
    directLaunchStarted: 'Launching {game} directly without Steam',
    thirdPartyLaunchStarted: 'Launching Steam shortcut {appId}',
    launchFailed: 'Failed to start the game: {message}',
    targetNotWritable: 'The application file or folder is not writable. Automatic update is not available for this installation.',
    unsupportedInstall: 'This installation type does not support automatic updates (for example: .deb, Flatpak, or development mode).',
    updateAssetMissing: 'The latest release does not contain a suitable update package.',
} as const;

type TranslationKey = keyof typeof en;

const ru: Record<TranslationKey, string> = {
    noSteam: 'Без Steam',
    noSteamTooltip: 'Запускать эту игру/профиль без запуска Steam',
    update: 'Обновиться',
    updateTo: 'Обновиться до v{version}',
    downloading: 'Загрузка {percent}%',
    downloadingUnknown: 'Загрузка…',
    restartToUpdate: 'Перезапустить',
    updateTooltip: 'Текущая версия: v{current}. Новая версия: v{latest}.',
    updateFailed: 'Не удалось обновить приложение. Откройте страницу релизов и скачайте обновление вручную.',
    updateUnsupported: 'Автообновление недоступно для этого типа установки. Открываю страницу последнего релиза.',
    releasePageOpened: 'Открываю страницу последнего релиза в браузере.',
    launchModeTitle: 'Режим запуска',
    launchModeDescription: 'Выберите способ запуска игры. «Прямой запуск (без Steam)» полностью пропускает Steam и запускает исполняемый файл игры напрямую со всеми аргументами и переменными окружения загрузчиков модов. «Сторонняя игра Steam» открывает ярлык через steam://rungameid/<id>.',
    launchModeLabel: 'Режим запуска',
    modeSteam: 'Обычный Steam',
    modeDirect: 'Прямой запуск (без Steam)',
    modeThirdPartySteam: 'Сторонняя игра Steam',
    globalDefaults: 'Режим запуска по умолчанию для новых игр/профилей',
    gameFolder: 'Папка игры',
    gameFolderHint: 'Нужна для установки модов и прямого запуска. Автопоиск через манифесты Steam в режиме «Без Steam» пропускается.',
    executablePath: 'Исполняемый файл игры (необязательно)',
    executablePathHint: 'Оставьте пустым, чтобы найти исполняемый файл автоматически в папке игры. Обычно это .exe на Windows; на Linux это может быть нативный бинарник или Windows .exe для запуска через обёртку.',
    wrapperCommand: 'Команда-обёртка запуска (Linux, необязательно)',
    wrapperCommandHint: 'Например: wine, proton run или путь к своему скрипту. Пробелы и аргументы поддерживаются.',
    shortcutLabel: 'Ярлык Steam',
    shortcutPlaceholder: 'Выберите ярлык из shortcuts.vdf',
    shortcutManualLabel: 'или Shortcut AppID / steam://rungameid/<id>',
    shortcutManualPlaceholder: 'например 1234567890 или steam://rungameid/1234567890',
    refreshShortcuts: 'Обновить ярлыки',
    shortcutsLoading: 'Чтение ярлыков Steam…',
    shortcutsEmpty: 'shortcuts.vdf не найден или не содержит ярлыков. Введите Shortcut AppID вручную или выберите прямой запуск.',
    shortcutsError: 'Не удалось прочитать shortcuts.vdf ({reason}). Введите Shortcut AppID вручную или выберите прямой запуск.',
    shortcutsLoaded: 'Загружено ярлыков: {count}',
    shortcutsSource: 'Источник: {path}',
    browse: 'Обзор',
    clear: 'Очистить',
    invalidMode: 'Недопустимый режим запуска.',
    gameDirMissing: 'Не задана папка игры. Укажите её в Настройках → Режим запуска перед запуском без Steam.',
    gameDirNotFound: 'Папка игры не существует: {path}',
    exeMissing: 'Не задан или не найден исполняемый файл игры. Укажите путь к исполняемому файлу в Настройках → Режим запуска.',
    exeNotFound: 'Исполняемый файл игры не существует: {path}',
    shortcutMissing: 'Не задан Shortcut AppID ярлыка Steam. Выберите ярлык из shortcuts.vdf или введите AppID вручную в Настройках → Режим запуска.',
    shortcutInvalid: 'Недопустимый Shortcut AppID: {value}. Используйте число или steam://rungameid/<id>.',
    wrapperInvalid: 'Недопустимая команда-обёртка запуска: {value}',
    directLaunchStarted: 'Запуск {game} напрямую без Steam',
    thirdPartyLaunchStarted: 'Запуск ярлыка Steam {appId}',
    launchFailed: 'Не удалось запустить игру: {message}',
    targetNotWritable: 'Файл или папка приложения недоступны для записи. Автообновление невозможно для этой установки.',
    unsupportedInstall: 'Этот тип установки не поддерживает автообновление (например: .deb, Flatpak или режим разработки).',
    updateAssetMissing: 'В последнем релизе нет подходящего пакета для обновления.',
};

export function resolveCustomLocale(locale: string | null | undefined): 'en' | 'ru' {
    if (locale && locale.toLowerCase().startsWith('ru')) {
        return 'ru';
    }
    return 'en';
}

export function customT(locale: string | null | undefined, key: TranslationKey, params?: Params): string {
    const dictionary = resolveCustomLocale(locale) === 'ru' ? ru : en;
    let value: string = dictionary[key];
    if (params) {
        for (const [name, replacement] of Object.entries(params)) {
            value = value.replaceAll(`{${name}}`, String(replacement));
        }
    }
    return value;
}

export type { TranslationKey };
