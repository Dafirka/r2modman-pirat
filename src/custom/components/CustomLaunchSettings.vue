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
import { parseShortcutAppId } from '../launch/CustomLaunch';

interface SteamShortcutEntry {
    shortcutId: string;
    appId: string;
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
        t('shortcutLabel'),
        'No Steam',
        'shortcuts.vdf',
        'steam://rungameid',
        'BepInEx',
        'MelonLoader',
        'wine',
        'proton',
        'AppImage',
        gameDirectory.value,
        executablePath.value,
        steamShortcutAppId.value,
    ].join(' ').toLowerCase();
    return term.split(/\s+/).some(part => haystack.includes(part));
});

const selectedShortcutAppId = computed(() => {
    return shortcuts.value.find(entry => entry.appId === steamShortcutAppId.value.trim())?.appId ?? '';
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

const shortcutValidationMessage = computed(() => {
    if (mode.value !== 'third-party-steam') {
        return '';
    }
    const parsed = parseShortcutAppId(steamShortcutAppId.value);
    if (parsed.empty) {
        return t('shortcutMissing');
    }
    if (parsed.appId === null) {
        return t('shortcutInvalid', { value: steamShortcutAppId.value });
    }
    return '';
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

onMounted(loadSettings);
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
                            placeholder="wine / proton / /path/to/script.sh"
                            @change="saveProfileSettings"
                        />
                    </div>
                    <p class="setting-hint">{{ t('wrapperCommandHint') }}</p>
                </template>

                <p v-if="directValidationMessage" class="setting-hint custom-warning">{{ directValidationMessage }}</p>
            </template>

            <template v-if="mode === 'third-party-steam'">
                <div class="setting-row">
                    <label class="setting-label">{{ t('shortcutLabel') }}</label>
                    <select class="select setting-input" :value="selectedShortcutAppId" @change="onShortcutSelected">
                        <option value="">{{ t('shortcutPlaceholder') }}</option>
                        <option v-for="entry in shortcuts" :key="`${entry.shortcutId}-${entry.appId}`" :value="entry.appId">
                            {{ entry.name }} ({{ entry.appId }})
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
