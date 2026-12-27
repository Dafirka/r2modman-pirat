<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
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

const selectedShortcutAppId = computed(() => {
    const current = steamShortcutAppId.value.trim();
    if (current.length === 0) {
        return '';
    }
    const parsedCurrent = parseSteamShortcutId(current);
    const matched = shortcuts.value.find(entry => {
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

onMounted(async () => {
    await loadSettings();
    if (isLinux.value) {
        await detectRunners();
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
</style>
