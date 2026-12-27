<script lang="ts" setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import ModalCard from '../../components/ModalCard.vue';
import InteractionProvider from '../../providers/ror2/system/InteractionProvider';
import { getStore } from '../../providers/generic/store/StoreProvider';
import { State } from '../../store';
import { useCustomI18n } from './useCustomI18n';
import {
    resolveSteamLaunchOptionsPrompt,
    steamLaunchOptionsPromptState,
} from '../steam/SteamLaunchOptionsPrompt';

const store = getStore<State>();
const { t } = useCustomI18n();

const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const request = computed(() => steamLaunchOptionsPromptState.request);

function closeGameRunningModal() {
    store.commit('closeGameRunningModal');
}

function copyOptions() {
    const options = request.value?.expectedOptions ?? '';
    if (!options) {
        return;
    }
    InteractionProvider.instance.copyToClipboard(options);
    copied.value = true;
    if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
    }
    copiedTimer = setTimeout(() => {
        copied.value = false;
        copiedTimer = null;
    }, 2500);
}

function cancel() {
    closeGameRunningModal();
    resolveSteamLaunchOptionsPrompt('cancel');
}

function openSettings() {
    closeGameRunningModal();
    resolveSteamLaunchOptionsPrompt('open-settings');
}

function launchAnyway() {
    resolveSteamLaunchOptionsPrompt('launch');
}

watch(
    () => steamLaunchOptionsPromptState.open,
    () => {
        copied.value = false;
    },
);

onUnmounted(() => {
    if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
        copiedTimer = null;
    }
});
</script>

<template>
    <ModalCard
        id="steam-launch-options-modal"
        :is-active="steamLaunchOptionsPromptState.open"
        :can-close="true"
        class="z-max"
        @close-modal="cancel"
    >
        <template #header>
            <h2 class="modal-title">{{ t('steamLaunchOptionsWarningTitle') }}</h2>
        </template>
        <template #body>
            <div v-if="request" class="steam-options-modal">
                <p>{{ t('steamLaunchOptionsWarningDescription', { gameName: request.gameName }) }}</p>
                <p class="steam-options-modal__shortcut">
                    <strong>{{ request.shortcutName }}</strong>
                </p>

                <ul class="steam-options-modal__missing">
                    <li v-if="request.missingWineDllOverride">
                        {{ t('steamLaunchOptionsMissingOverride') }}
                    </li>
                    <li v-if="request.missingLoaderArgs.length > 0">
                        {{ t('steamLaunchOptionsMissingArgs', { args: request.missingLoaderArgs.join(' ') }) }}
                    </li>
                </ul>

                <p class="steam-options-modal__label">{{ t('steamLaunchOptionsExpected') }}</p>
                <textarea
                    class="textarea steam-options-modal__options"
                    readonly
                    rows="4"
                    :value="request.expectedOptions"
                ></textarea>

                <p v-if="copied" class="steam-options-modal__copied">{{ t('copiedToClipboard') }}</p>
                <p class="steam-options-modal__hint">{{ t('steamLaunchOptionsWarningHint') }}</p>
            </div>
        </template>
        <template #footer>
            <div class="steam-options-modal__footer">
                <button type="button" class="button" @click="copyOptions">
                    {{ copied ? t('copiedToClipboard') : t('steamLaunchOptionsWarningCopy') }}
                </button>
                <button type="button" class="button" @click="openSettings">
                    {{ t('steamLaunchOptionsWarningSettings') }}
                </button>
                <button type="button" class="button is-info" @click="launchAnyway">
                    {{ t('steamLaunchOptionsWarningLaunchAnyway') }}
                </button>
                <button type="button" class="button" @click="cancel">
                    {{ t('steamLaunchOptionsWarningCancel') }}
                </button>
            </div>
        </template>
    </ModalCard>
</template>

<style lang="scss" scoped>
.steam-options-modal {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    color: var(--text, #4a4a4a);
}

.steam-options-modal__shortcut {
    margin: 0;
}

.steam-options-modal__missing {
    margin: 0;
    padding-left: 1.25rem;
    color: var(--ecosystem-update-error-text, #a3162f);
}

.steam-options-modal__label {
    margin: 0;
    font-weight: 600;
    font-size: 0.9rem;
}

.steam-options-modal__options {
    width: 100%;
    min-height: 5.5rem;
    font-family: monospace;
    font-size: 0.82rem;
    resize: vertical;
    word-break: break-all;
    white-space: pre-wrap;
}

.steam-options-modal__copied {
    margin: 0;
    color: var(--scheme-primary, #3273dc);
    font-weight: 600;
}

.steam-options-modal__hint {
    margin: 0;
    font-size: 0.85rem;
    color: var(--text-secondary, #6b6464);
}

.steam-options-modal__footer {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    justify-content: flex-end;
    width: 100%;
}
</style>
