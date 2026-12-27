<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import { getStore } from '../../providers/generic/store/StoreProvider';
import { State } from '../../store';
import ManagerSettings from '../../r2mm/manager/ManagerSettings';
import Game from '../../model/game/Game';
import {
    customSettingsRevision,
    getEffectiveCustomSettings,
    setNoSteamEnabled,
} from '../settings/CustomSettingsService';
import { useCustomI18n } from './useCustomI18n';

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

const enabled = ref(false);
const loading = ref(true);

async function refresh() {
    loading.value = true;
    try {
        const settings = await ManagerSettings.getSingleton(activeGame.value);
        const effective = getEffectiveCustomSettings(settings, profileName.value);
        enabled.value = effective.mode !== 'steam';
    } catch {
        enabled.value = false;
    } finally {
        loading.value = false;
    }
}

async function onToggle(event: Event) {
    const target = event.target as HTMLInputElement;
    const nextValue = target.checked;
    enabled.value = nextValue;
    try {
        const settings = await ManagerSettings.getSingleton(activeGame.value);
        await setNoSteamEnabled(settings, profileName.value, nextValue);
        const effective = getEffectiveCustomSettings(settings, profileName.value);
        enabled.value = effective.mode !== 'steam';
    } catch {
        enabled.value = !nextValue;
    }
}

onMounted(refresh);
watch(
    [() => activeGame.value?.settingsIdentifier, profileName, customSettingsRevision],
    refresh,
);
</script>

<template>
    <div class="vertical-break"></div>
    <label class="custom-no-steam non-selectable" :title="t('noSteamTooltip')">
        <input
            class="custom-no-steam__input"
            type="checkbox"
            :checked="enabled"
            :disabled="loading"
            :aria-label="t('noSteam')"
            @change="onToggle"
        />
        <span class="custom-no-steam__box" aria-hidden="true">
            <i class="fas fa-check"></i>
        </span>
        <span class="custom-no-steam__label">{{ t('noSteam') }}</span>
    </label>
</template>

<style lang="scss" scoped>
.custom-no-steam {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.3rem 0.4rem;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--text, #4a4a4a);
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    user-select: none;

    &__input {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        padding: 0;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
        opacity: 0;
    }

    &__box {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 1rem;
        height: 1rem;
        min-width: 1rem;
        border: 1.5px solid var(--border-active, #4a4a4a);
        border-radius: 2px;
        background: transparent;
        color: #fff;
        transition: background-color 0.15s ease, border-color 0.15s ease;

        i {
            font-size: 0.65rem;
            line-height: 1;
            opacity: 0;
            transition: opacity 0.15s ease;
        }
    }

    &__input:checked + &__box {
        background-color: var(--scheme-primary, #3273dc);
        border-color: var(--scheme-primary, #3273dc);

        i {
            opacity: 1;
        }
    }

    &__input:focus-visible + &__box {
        outline: 2px solid var(--link, var(--scheme-primary, #3273dc));
        outline-offset: 2px;
    }

    &__input:disabled + &__box {
        opacity: 0.6;
    }

    &__label {
        font-family: inherit;
    }
}
</style>
