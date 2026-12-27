<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import SettingsViewWrapper from '../../components/settings-components/SettingsViewWrapper.vue';
import { getStore } from '../../providers/generic/store/StoreProvider';
import { State } from '../../store';
import ManagerSettings from '../../r2mm/manager/ManagerSettings';
import Game from '../../model/game/Game';
import appWindow from '../../providers/node/app/app_window';
import InteractionProvider from '../../providers/ror2/system/InteractionProvider';
import FsProvider from '../../providers/generic/file/FsProvider';
import path from '../../providers/node/path/path';
import R2Error from '../../model/errors/R2Error';
import Profile from '../../model/Profile';
import { useCustomI18n } from './useCustomI18n';
import {
    CUSTOM_LAUNCH_MODES,
    CustomLaunchMode,
} from '../settings/CustomLaunchSettings';
import {
    customSettingsRevision,
    getEffectiveCustomSettings,
    getGlobalCustomSettings,
    saveGlobalCustomSettings,
    saveProfileCustomSettings,
} from '../settings/CustomSettingsService';
import { parseSteamShortcutId } from '../steam/steamIds';
import { SteamLaunchOptionsMode } from '../steam/steamLaunchOptions';
import { buildThirdPartyLaunchOptionsPreview } from '../steam/thirdPartyLaunchOptions';

interface SteamShortcutEntry {
    shortcutId: string;
    appId: string;
    gameId?: string;
    name: string;
    exe: string;
    startDir: string;
    launchOptions: string;
    hidden: boolean;
}

interface ShortcutsResult {
    ok: boolean;
    shortcuts: SteamShortcutEntry[];
    sourcePath?: string;
    reason?: string;
}

interface DetectedRunner {
    id: string;
    type: 'wine' | 'umu-run' | 'proton' | 'custom';
    name: string;
    executablePath: string;
    steamRoot?: string;
    isFlatpakSteam?: boolean;
}

const props = defineProps<{
    searchTerm?: string;
}>();

const store = getStore<State>();
const { t } = useCustomI18n();

const activeGame = computed<Game>(() => store.state.activeGame);
const profileName = computed<string>(() => {
    try {
        return store.getters['profile/activeProfile'].getProfileName();
    } catch {
        return 'Default';
    }
});
const isLinux = computed(() => appWindow.getPlatform().toLowerCase() === 'linux');

const settings = ref<ManagerSettings | null>(null);
const mode = ref<CustomLaunchMode>('steam');
const executablePath = ref('');
const wrapperCommand = ref('');
const steamShortcutAppId = ref('');
const globalDefaultMode = ref<CustomLaunchMode>('steam');
const gameDirectory = ref('');

const shortcuts = ref<SteamShortcutEntry[]>([]);
const shortcutsSource = ref('');
const shortcutsMessage = ref('');
const shortcutsLoading = ref(false);
const shortcutsLoadedFor = ref('');

const detectedRunners = ref<DetectedRunner[]>([]);
const runnersLoading = ref(false);
const runnersMessage = ref('');

const launchOptionsMode = ref<SteamLaunchOptionsMode>('modded');
const launchOptionsPreview = ref('');
const launchOptionsPreviewError = ref('');
const launchOptionsPreviewLoading = ref(false);
const launchOptionsCopied = ref(false);
const launchOptionsApplying = ref(false);
const launchOptionsApplyMessage = ref('');
const launchOptionsApplyWarning = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const selectedDetectedRunnerPath = computed(() => {
    const current = wrapperCommand.value.trim();
    if (current.length === 0) {
        return '';
    }
    return detectedRunners.value.find(runner => runner.executablePath === current)?.executablePath ?? '';
});

const isVisible = computed(() => {
    const term = (props.searchTerm ?? '').trim().toLowerCase();
    if (term.length === 0) {
        return true;
    }
    const haystack = [
        t('launchModeTitle'),
        t('launchModeDescription'),
        t('modeSteam'),
        t('modeDirect'),
        t('modeThirdPartySteam'),
        t('globalDefaults'),
        t('gameFolder'),
        t('executablePath'),
        t('wrapperCommand'),
        t('detectRunners'),
        t('detectedRunnersLabel'),
        t('noRunnersDetected'),
        t('shortcutLabel'),
        'No Steam',
        'shortcuts.vdf',
        'steam://rungameid',
        'GameID',
        'AppID',
        t('shortcutGameIdPreview'),
        t('thirdPartyArgsHint'),
        t('thirdPartyLaunchOptionsMode'),
        t('copySteamLaunchOptions'),
        t('applyLaunchOptionsToShortcut'),
        'LaunchOptions',
        'WINEDLLOVERRIDES',
        'BepInEx',
        'MelonLoader',
        'wine',
        'umu-run',
        'proton',
        'GE-Proton',
        'AppImage',
        gameDirectory.value,
        executablePath.value,
        wrapperCommand.value,
        steamShortcutAppId.value,
    ].join(' ').toLowerCase();
    return term.split(/\s+/).some(part => haystack.includes(part));
});

const selectedShortcutEntry = computed(() => {
    const current = steamShortcutAppId.value.trim();
    if (current.length === 0) {
        return undefined;
    }
    const parsedCurrent = parseSteamShortcutId(current);
    return shortcuts.value.find(entry => {
        const entryGameId = entry.gameId ?? entry.appId;
        if (entryGameId === current || entry.gameId === current) {
            return true;
        }
        if (parsedCurrent.gameId !== null && entryGameId === parsedCurrent.gameId) {
            return true;
        }
        return parsedCurrent.kind === 'raw-shortcut-appid'
            && parsedCurrent.rawAppId !== null
            && entry.appId === parsedCurrent.rawAppId;
    });
});

const selectedShortcutAppId = computed(() => {
    const matched = selectedShortcutEntry.value;
    return matched ? (matched.gameId ?? matched.appId) : '';
});

const directValidationMessage = computed(() => {
    if (mode.value !== 'direct') {
        return '';
    }
    if (gameDirectory.value.trim().length === 0 && executablePath.value.trim().length === 0) {
        return t('gameDirMissing');
    }
    return '';
});

const windowsExeRunnerWarning = computed(() => {
    if (mode.value !== 'direct' || !isLinux.value) {
        return '';
    }
    if (!executablePath.value.trim().toLowerCase().endsWith('.exe')) {
        return '';
    }
    if (wrapperCommand.value.trim().length > 0) {
        return '';
    }
    return t('windowsExeRunnerRequiredSolution');
});

const shortcutParsed = computed(() => parseSteamShortcutId(steamShortcutAppId.value));

const shortcutValidationMessage = computed(() => {
    if (mode.value !== 'third-party-steam') {
        return '';
    }
    const parsed = shortcutParsed.value;
    if (parsed.kind === 'empty') {
        return t('shortcutMissing');
    }
    if (parsed.kind === 'invalid' || parsed.gameId === null) {
        return t('shortcutInvalid', { value: steamShortcutAppId.value });
    }
    return '';
});

const shortcutGameIdPreview = computed(() => {
    if (mode.value !== 'third-party-steam') {
        return '';
    }
    const parsed = shortcutParsed.value;
    if (parsed.kind !== 'raw-shortcut-appid' || parsed.gameId === null) {
        return '';
    }
    return t('shortcutGameIdPreview', { gameId: parsed.gameId });
});

async function loadSettings() {
    settings.value = await ManagerSettings.getSingleton(activeGame.value);
    const effective = getEffectiveCustomSettings(settings.value, profileName.value);
    mode.value = effective.mode;
    executablePath.value = effective.executablePath;
    wrapperCommand.value = effective.wrapperCommand;
    steamShortcutAppId.value = effective.steamShortcutAppId;
    globalDefaultMode.value = getGlobalCustomSettings(settings.value).defaultMode;
    gameDirectory.value = settings.value.getContext().gameSpecific.gameDirectory ?? '';
}

async function saveProfileSettings() {
    if (!settings.value) {
        return;
    }
    await saveProfileCustomSettings(settings.value, profileName.value, {
        mode: mode.value,
        executablePath: executablePath.value.trim(),
        wrapperCommand: wrapperCommand.value.trim(),
        steamShortcutAppId: steamShortcutAppId.value.trim(),
    });
    if (executablePath.value.trim().length > 0 && gameDirectory.value.trim().length === 0) {
        const resolvedExecutable = path.resolve(executablePath.value.trim());
        const directory = path.dirname(resolvedExecutable);
        await settings.value.setGameDirectory(directory);
        gameDirectory.value = directory;
    }
}

async function saveGlobalDefaults() {
    if (!settings.value) {
        return;
    }
    await saveGlobalCustomSettings(settings.value, { defaultMode: globalDefaultMode.value });
}

async function onModeChange(event: Event) {
    mode.value = (event.target as HTMLSelectElement).value as CustomLaunchMode;
    await saveProfileSettings();
}

async function onGlobalModeChange(event: Event) {
    globalDefaultMode.value = (event.target as HTMLSelectElement).value as CustomLaunchMode;
    await saveGlobalDefaults();
}

async function onShortcutSelected(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (!value) {
        return;
    }
    steamShortcutAppId.value = value;
    await saveProfileSettings();
}

async function onGameDirectoryChanged() {
    if (!settings.value) {
        return;
    }
    const directory = gameDirectory.value.trim();
    if (directory.length === 0) {
        settings.value.getContext().gameSpecific.gameDirectory = null;
        await settings.value.save();
    } else {
        await settings.value.setGameDirectory(directory);
    }
}

async function browseGameDirectory() {
    if (!settings.value) {
        return;
    }
    try {
        const result = await InteractionProvider.instance.selectFolder({
            title: t('gameFolder'),
            defaultPath: gameDirectory.value || '',
            buttonLabel: t('browse'),
        });
        if (Array.isArray(result) && result.length === 1 && result[0]) {
            const directory = await realpathSafe(result[0]);
            gameDirectory.value = directory;
            await onGameDirectoryChanged();
        }
    } catch (e) {
        store.commit('error/handleError', R2Error.fromThrownValue(e));
    }
}

async function realpathSafe(value: string): Promise<string> {
    try {
        return await FsProvider.instance.realpath(value);
    } catch {
        return value;
    }
}

async function browseExecutable() {
    if (!settings.value) {
        return;
    }
    try {
        const result = await InteractionProvider.instance.selectFile({
            title: t('executablePath'),
            defaultPath: executablePath.value || gameDirectory.value || '',
            buttonLabel: t('browse'),
            filters: [{ name: 'Executable', extensions: ['exe', 'x86_64', 'sh', 'bin', '*'] }],
        });
        if (Array.isArray(result) && result.length === 1 && result[0]) {
            executablePath.value = await realpathSafe(result[0]);
            await saveProfileSettings();
        }
    } catch (e) {
        store.commit('error/handleError', R2Error.fromThrownValue(e));
    }
}

async function clearExecutable() {
    executablePath.value = '';
    await saveProfileSettings();
}

async function detectRunners() {
    if (!isLinux.value) {
        return;
    }
    runnersLoading.value = true;
    runnersMessage.value = '';
    try {
        const steamDirectory = settings.value?.getContext().global.steamDirectory ?? null;
        const result = await window.custom.runners.detect({ steamDirectory });
        if (!result || result.ok === false) {
            detectedRunners.value = [];
            runnersMessage.value = t('runnerDetectionFailed', { reason: result?.reason ?? 'unknown' });
        } else {
            detectedRunners.value = result.runners ?? [];
            runnersMessage.value = detectedRunners.value.length === 0 ? t('noRunnersDetected') : '';
        }
    } catch (e) {
        detectedRunners.value = [];
        runnersMessage.value = t('runnerDetectionFailed', {
            reason: e instanceof Error ? e.message : String(e),
        });
    } finally {
        runnersLoading.value = false;
    }
}

async function onDetectedRunnerSelected(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    if (!value) {
        return;
    }
    wrapperCommand.value = value;
    await saveProfileSettings();
}

async function browseWrapper() {
    try {
        const result = await InteractionProvider.instance.selectFile({
            title: t('wrapperCommand'),
            defaultPath: wrapperCommand.value || gameDirectory.value || '',
            buttonLabel: t('browse'),
            filters: [{ name: 'All files' }],
        });
        if (Array.isArray(result) && result.length === 1 && result[0]) {
            wrapperCommand.value = await realpathSafe(result[0]);
            await saveProfileSettings();
        }
    } catch (e) {
        store.commit('error/handleError', R2Error.fromThrownValue(e));
    }
}

async function clearWrapper() {
    wrapperCommand.value = '';
    await saveProfileSettings();
}

async function loadShortcuts() {
    if (!settings.value) {
        return;
    }
    shortcutsLoading.value = true;
    try {
        const steamDirectory = settings.value.getContext().global.steamDirectory ?? null;
        const result = await window.custom.steam.listShortcuts(steamDirectory) as ShortcutsResult;
        shortcutsLoadedFor.value = `${activeGame.value.settingsIdentifier}:${profileName.value}`;
        shortcuts.value = Array.isArray(result.shortcuts) ? result.shortcuts : [];
        shortcutsSource.value = result.sourcePath ?? '';
        if (!result.ok) {
            shortcutsMessage.value = t('shortcutsError', { reason: result.reason ?? 'unknown' });
        } else if (shortcuts.value.length === 0) {
            shortcutsMessage.value = t('shortcutsEmpty');
        } else {
            shortcutsMessage.value = t('shortcutsLoaded', { count: shortcuts.value.length });
        }
    } catch (e) {
        shortcutsMessage.value = t('shortcutsError', { reason: e instanceof Error ? e.message : String(e) });
    } finally {
        shortcutsLoading.value = false;
    }
}

async function refreshLaunchOptionsPreview() {
    if (mode.value !== 'third-party-steam' || !settings.value) {
        launchOptionsPreview.value = '';
        launchOptionsPreviewError.value = '';
        launchOptionsApplyMessage.value = '';
        return;
    }
    const parsed = shortcutParsed.value;
    if (parsed.kind === 'empty' || parsed.gameId === null) {
        launchOptionsPreview.value = '';
        launchOptionsPreviewError.value = parsed.kind === 'invalid'
            ? t('shortcutInvalid', { value: steamShortcutAppId.value })
            : '';
        return;
    }

    launchOptionsPreviewLoading.value = true;
    launchOptionsPreviewError.value = '';
    try {
        const activeProfile = store.getters['profile/activeProfile'] as Profile;
        const result = await buildThirdPartyLaunchOptionsPreview(
            activeGame.value,
            activeProfile,
            settings.value,
            profileName.value,
            launchOptionsMode.value,
            selectedShortcutEntry.value?.launchOptions ?? '',
        );
        if (result instanceof R2Error) {
            launchOptionsPreview.value = '';
            launchOptionsPreviewError.value = result.message;
        } else {
            launchOptionsPreview.value = result.launchOptions;
        }
    } catch (e) {
        launchOptionsPreview.value = '';
        launchOptionsPreviewError.value = t('launchOptionsPreviewFailed', {
            reason: e instanceof Error ? e.message : String(e),
        });
    } finally {
        launchOptionsPreviewLoading.value = false;
    }
}

function copyLaunchOptions() {
    if (!launchOptionsPreview.value) {
        return;
    }
    InteractionProvider.instance.copyToClipboard(launchOptionsPreview.value);
    launchOptionsCopied.value = true;
    if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
    }
    copiedTimer = setTimeout(() => {
        launchOptionsCopied.value = false;
        copiedTimer = null;
    }, 2500);
}

async function applyLaunchOptionsToShortcut() {
    if (!settings.value) {
        return;
    }
    const entry = selectedShortcutEntry.value;
    const parsed = shortcutParsed.value;
    if (!entry || parsed.gameId === null) {
        launchOptionsApplyWarning.value = true;
        launchOptionsApplyMessage.value = t('launchOptionsApplyNoShortcut');
        return;
    }

    launchOptionsApplying.value = true;
    launchOptionsApplyMessage.value = '';
    try {
        const steamDirectory = settings.value.getContext().global.steamDirectory ?? null;
        const result = await window.custom.steam.applyLaunchOptions({
            steamDirectory,
            selector: {
                shortcutId: entry.shortcutId,
                gameId: parsed.gameId,
                appId: entry.appId,
            },
            launchOptions: launchOptionsPreview.value,
        });
        if (result?.ok) {
            launchOptionsApplyWarning.value = false;
            launchOptionsApplyMessage.value = t('launchOptionsApplied', {
                backup: result.backupPath ?? 'shortcuts.vdf.bak',
            });
            await loadShortcuts();
            await refreshLaunchOptionsPreview();
        } else if (result?.steamRunning) {
            launchOptionsApplyWarning.value = true;
            launchOptionsApplyMessage.value = t('launchOptionsApplySteamRunning');
        } else {
            launchOptionsApplyWarning.value = true;
            launchOptionsApplyMessage.value = t('launchOptionsApplyFailed', {
                reason: result?.reason ?? 'unknown error',
            });
        }
    } catch (e) {
        launchOptionsApplyWarning.value = true;
        launchOptionsApplyMessage.value = t('launchOptionsApplyFailed', {
            reason: e instanceof Error ? e.message : String(e),
        });
    } finally {
        launchOptionsApplying.value = false;
    }
}

onMounted(async () => {
    await loadSettings();
    if (isLinux.value) {
        await detectRunners();
    }
});
onUnmounted(() => {
    if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
        copiedTimer = null;
    }
});
watch(
    [() => activeGame.value?.settingsIdentifier, profileName, customSettingsRevision],
    loadSettings,
);
watch(mode, (value) => {
    if (value === 'third-party-steam' && !shortcutsLoading.value) {
        const key = `${activeGame.value.settingsIdentifier}:${profileName.value}`;
        if (shortcutsLoadedFor.value !== key) {
            void loadShortcuts();
        }
    }
});
watch(
    [
        mode,
        launchOptionsMode,
        () => steamShortcutAppId.value,
        () => selectedShortcutEntry.value?.launchOptions ?? '',
        () => settings.value,
        profileName,
        customSettingsRevision,
        () => gameDirectory.value,
        () => executablePath.value,
        () => wrapperCommand.value,
        () => shortcuts.value.length,
    ],
    () => {
        void refreshLaunchOptionsPreview();
    },
    { immediate: true },
);
</script>

<template>
    <SettingsViewWrapper v-show="isVisible">
        <template #title>{{ t('launchModeTitle') }}</template>
        <template #description>
            {{ t('launchModeDescription') }}
        </template>
        <div class="setting-column custom-launch-settings">
            <div class="setting-row">
                <label class="setting-label">{{ t('launchModeLabel') }}</label>
                <select class="select" :value="mode" @change="onModeChange">
                    <option v-for="value in CUSTOM_LAUNCH_MODES" :key="value" :value="value">
                        {{ value === 'steam' ? t('modeSteam') : value === 'direct' ? t('modeDirect') : t('modeThirdPartySteam') }}
                    </option>
                </select>
            </div>

            <div class="setting-row">
                <label class="setting-label">{{ t('globalDefaults') }}</label>
                <select class="select" :value="globalDefaultMode" @change="onGlobalModeChange">
                    <option v-for="value in CUSTOM_LAUNCH_MODES" :key="`global-${value}`" :value="value">
                        {{ value === 'steam' ? t('modeSteam') : value === 'direct' ? t('modeDirect') : t('modeThirdPartySteam') }}
                    </option>
                </select>
            </div>

            <template v-if="mode !== 'steam'">
                <div class="setting-row">
                    <label class="setting-label">{{ t('gameFolder') }}</label>
                    <input
                        class="input setting-input"
                        type="text"
                        v-model="gameDirectory"
                        :placeholder="t('gameFolder')"
                        @change="onGameDirectoryChanged"
                    />
                    <button type="button" class="button" @click="browseGameDirectory">{{ t('browse') }}</button>
                </div>
                <p class="setting-hint">{{ t('gameFolderHint') }}</p>
            </template>

            <template v-if="mode === 'direct'">
                <div class="setting-row">
                    <label class="setting-label">{{ t('executablePath') }}</label>
                    <input
                        class="input setting-input"
                        type="text"
                        v-model="executablePath"
                        @change="saveProfileSettings"
                    />
                    <button type="button" class="button" @click="browseExecutable">{{ t('browse') }}</button>
                    <button v-if="executablePath" type="button" class="button" @click="clearExecutable">{{ t('clear') }}</button>
                </div>
                <p class="setting-hint">{{ t('executablePathHint') }}</p>

                <template v-if="isLinux">
                    <div class="setting-row">
                        <label class="setting-label">{{ t('wrapperCommand') }}</label>
                        <input
                            class="input setting-input"
                            type="text"
                            v-model="wrapperCommand"
                            placeholder="wine / umu-run / Proton / /path/to/script.sh"
                            @change="saveProfileSettings"
                        />
                        <button type="button" class="button" :disabled="runnersLoading" @click="detectRunners">
                            {{ t('detectRunners') }}
                        </button>
                        <button type="button" class="button" @click="browseWrapper">{{ t('browse') }}</button>
                        <button v-if="wrapperCommand" type="button" class="button" @click="clearWrapper">{{ t('clear') }}</button>
                    </div>
                    <p class="setting-hint">{{ t('wrapperCommandHint') }}</p>

                    <div class="setting-row">
                        <label class="setting-label">{{ t('detectedRunnersLabel') }}</label>
                        <select
                            class="select setting-input"
                            :value="selectedDetectedRunnerPath"
                            :disabled="runnersLoading || detectedRunners.length === 0"
                            @change="onDetectedRunnerSelected"
                        >
                            <option value="">{{ t('detectedRunnerPlaceholder') }}</option>
                            <option
                                v-for="runner in detectedRunners"
                                :key="runner.id"
                                :value="runner.executablePath"
                            >
                                {{ runner.name }} ({{ runner.type }}{{ runner.isFlatpakSteam ? ', Flatpak' : '' }}) — {{ runner.executablePath }}
                            </option>
                        </select>
                    </div>
                    <p v-if="runnersMessage" class="setting-hint">{{ runnersMessage }}</p>
                    <p class="setting-hint">{{ t('runnerEnvironmentHint') }}</p>
                </template>

                <p v-if="directValidationMessage" class="setting-hint custom-warning">{{ directValidationMessage }}</p>
                <p v-if="windowsExeRunnerWarning" class="setting-hint custom-warning">{{ windowsExeRunnerWarning }}</p>
            </template>

            <template v-if="mode === 'third-party-steam'">
                <div class="setting-row">
                    <label class="setting-label">{{ t('shortcutLabel') }}</label>
                    <select class="select setting-input" :value="selectedShortcutAppId" @change="onShortcutSelected">
                        <option value="">{{ t('shortcutPlaceholder') }}</option>
                        <option
                            v-for="entry in shortcuts"
                            :key="`${entry.shortcutId}-${entry.appId}`"
                            :value="entry.gameId ?? entry.appId"
                        >
                            {{ entry.name }} (AppID {{ entry.appId }})
                        </option>
                    </select>
                    <button type="button" class="button" :disabled="shortcutsLoading" @click="loadShortcuts">
                        {{ t('refreshShortcuts') }}
                    </button>
                </div>
                <p v-if="shortcutsLoading" class="setting-hint">{{ t('shortcutsLoading') }}</p>
                <p v-else-if="shortcutsMessage" class="setting-hint">{{ shortcutsMessage }}</p>
                <p v-if="shortcutsSource" class="setting-hint">{{ t('shortcutsSource', { path: shortcutsSource }) }}</p>

                <div class="setting-row">
                    <label class="setting-label">{{ t('shortcutManualLabel') }}</label>
                    <input
                        class="input setting-input"
                        type="text"
                        v-model="steamShortcutAppId"
                        :placeholder="t('shortcutManualPlaceholder')"
                        @change="saveProfileSettings"
                    />
                </div>
                <p v-if="shortcutValidationMessage" class="setting-hint custom-warning">{{ shortcutValidationMessage }}</p>
                <p v-else-if="shortcutGameIdPreview" class="setting-hint">{{ shortcutGameIdPreview }}</p>
                <p class="setting-hint">{{ t('thirdPartyArgsHint') }}</p>

                <div class="launch-options-block">
                    <div class="setting-row">
                        <label class="setting-label">{{ t('thirdPartyLaunchOptionsMode') }}</label>
                        <select class="select" v-model="launchOptionsMode">
                            <option value="modded">{{ t('thirdPartyLaunchOptionsModded') }}</option>
                            <option value="vanilla">{{ t('thirdPartyLaunchOptionsVanilla') }}</option>
                        </select>
                    </div>
                    <p class="setting-hint">{{ t('thirdPartyLaunchOptionsHint') }}</p>

                    <p class="setting-label">{{ t('thirdPartyLaunchOptionsPreview') }}</p>
                    <p v-if="launchOptionsPreviewLoading" class="setting-hint">{{ t('thirdPartyLaunchOptionsLoading') }}</p>
                    <textarea
                        class="textarea launch-options-block__preview"
                        readonly
                        rows="3"
                        :value="launchOptionsPreview"
                        :placeholder="t('thirdPartyLaunchOptionsPreview')"
                    ></textarea>
                    <p v-if="launchOptionsPreviewError" class="setting-hint custom-warning">{{ launchOptionsPreviewError }}</p>
                    <p
                        v-if="!selectedShortcutEntry && !shortcutValidationMessage"
                        class="setting-hint"
                    >{{ t('launchOptionsApplyNoShortcut') }}</p>

                    <div class="setting-row">
                        <button
                            type="button"
                            class="button"
                            :disabled="!launchOptionsPreview || launchOptionsPreviewLoading"
                            @click="copyLaunchOptions"
                        >
                            {{ launchOptionsCopied ? t('copiedToClipboard') : t('copySteamLaunchOptions') }}
                        </button>
                        <button
                            type="button"
                            class="button"
                            :disabled="launchOptionsApplying || !selectedShortcutEntry || launchOptionsPreviewLoading"
                            @click="applyLaunchOptionsToShortcut"
                        >
                            {{ launchOptionsApplying ? t('applyingLaunchOptions') : t('applyLaunchOptionsToShortcut') }}
                        </button>
                    </div>
                    <p
                        v-if="launchOptionsApplyMessage"
                        :class="['setting-hint', { 'custom-warning': launchOptionsApplyWarning }]"
                    >{{ launchOptionsApplyMessage }}</p>
                </div>
            </template>
        </div>
    </SettingsViewWrapper>
</template>

<style lang="scss" scoped>
.custom-launch-settings {
    width: 100%;
}

.custom-warning {
    color: var(--ecosystem-update-error-text, #a3162f);
}

.launch-options-block {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.75rem;
    border: 1px solid var(--border, #e1e1e1);
    border-radius: 4px;
    margin-top: 0.25rem;
}

.launch-options-block__preview {
    width: 100%;
    min-height: 4.5rem;
    font-family: monospace;
    font-size: 0.82rem;
    resize: vertical;
    word-break: break-all;
    white-space: pre-wrap;
}
</style>
