<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import ModalCard from '../../components/ModalCard.vue';
import InteractionProvider from '../../providers/ror2/system/InteractionProvider';
import FsProvider from '../../providers/generic/file/FsProvider';
import { getStore } from '../../providers/generic/store/StoreProvider';
import { State } from '../../store';
import { useCustomI18n } from './useCustomI18n';
import {
    linuxRunnerPromptState,
    resolveLinuxRunnerPrompt,
} from '../launch/LinuxRunnerPrompt';
import { LinuxRunnerInfo } from '../launch/LinuxRunners';

const store = getStore<State>();
const { t, locale } = useCustomI18n();

const selectedRunnerId = ref<string>('');
const manualPath = ref<string>('');
const remember = ref<boolean>(true);

const request = computed(() => linuxRunnerPromptState.request);
const runners = computed<LinuxRunnerInfo[]>(() => request.value?.runners ?? []);
const selectedRunner = computed<LinuxRunnerInfo | null>(() => {
    return runners.value.find(runner => runner.id === selectedRunnerId.value) ?? null;
});
const effectiveWrapperPath = computed(() => {
    const manual = manualPath.value.trim();
    if (manual.length > 0) {
        return manual;
    }
    return selectedRunner.value?.executablePath ?? '';
});
const selectedIsProton = computed(() => {
    if (manualPath.value.trim().length > 0) {
        return false;
    }
    return selectedRunner.value?.type === 'proton';
});

watch(
    () => [linuxRunnerPromptState.open, request.value],
    () => {
        if (linuxRunnerPromptState.open) {
            selectedRunnerId.value = runners.value[0]?.id ?? '';
            manualPath.value = '';
            remember.value = true;
        }
    },
    { immediate: true },
);

function selectRunner(id: string) {
    selectedRunnerId.value = id;
    manualPath.value = '';
}

async function browseManualRunner() {
    try {
        const result = await InteractionProvider.instance.selectFile({
            title: t('wrapperCommand'),
            defaultPath: effectiveWrapperPath.value || '',
            buttonLabel: t('browse'),
            filters: [{ name: 'All files' }],
        });
        if (Array.isArray(result) && result.length === 1 && result[0]) {
            let path = result[0];
            try {
                path = await FsProvider.instance.realpath(path);
            } catch {
                // Keep the selected path as-is.
            }
            manualPath.value = path;
        }
    } catch {
        // Dialog cancellation is not an error.
    }
}

function cancel() {
    store.commit('closeGameRunningModal');
    resolveLinuxRunnerPrompt(null);
}

function confirm() {
    const wrapperCommand = effectiveWrapperPath.value.trim();
    if (wrapperCommand.length === 0) {
        return;
    }
    const runner = manualPath.value.trim().length > 0 ? null : selectedRunner.value;
    resolveLinuxRunnerPrompt({
        wrapperCommand,
        runner,
        remember: remember.value,
    });
}
</script>

<template>
    <ModalCard
        id="linux-runner-modal"
        :is-active="linuxRunnerPromptState.open"
        :can-close="true"
        class="z-max"
        @close-modal="cancel"
    >
        <template #header>
            <h2 class="modal-title">{{ t('runnerModalTitle') }}</h2>
        </template>
        <template #body>
            <div v-if="request" class="runner-modal">
                <p>{{ t('runnerModalDescription', { gameName: request.gameName }) }}</p>
                <p class="runner-modal__path">
                    <code>{{ request.executablePath }}</code>
                </p>

                <div v-if="runners.length > 0" class="runner-modal__list">
                    <p class="runner-modal__label">{{ t('runnerModalDetected') }}</p>
                    <label
                        v-for="runner in runners"
                        :key="runner.id"
                        class="runner-modal__option"
                        :class="{ 'runner-modal__option--selected': !manualPath && selectedRunnerId === runner.id }"
                    >
                        <input
                            type="radio"
                            name="linux-runner-choice"
                            :checked="!manualPath && selectedRunnerId === runner.id"
                            @change="selectRunner(runner.id)"
                        />
                        <span class="runner-modal__option-body">
                            <strong>{{ runner.name }}</strong>
                            <span class="tag is-light">{{ runner.type }}</span>
                            <span v-if="runner.isFlatpakSteam" class="tag is-info is-light">Flatpak</span>
                            <code>{{ runner.executablePath }}</code>
                        </span>
                    </label>
                </div>
                <p v-else class="runner-modal__warning">{{ t('noRunnersDetected') }}</p>

                <div class="runner-modal__manual">
                    <label class="runner-modal__label" for="linux-runner-manual">{{ t('runnerModalManualLabel') }}</label>
                    <div class="runner-modal__manual-row">
                        <input
                            id="linux-runner-manual"
                            v-model="manualPath"
                            class="input"
                            type="text"
                            :placeholder="t('runnerModalManualPlaceholder')"
                        />
                        <button type="button" class="button" @click="browseManualRunner">
                            {{ t('browse') }}
                        </button>
                    </div>
                </div>

                <p v-if="selectedIsProton" class="runner-modal__hint">{{ t('runnerModalProtonHint') }}</p>

                <label class="runner-modal__remember">
                    <input v-model="remember" type="checkbox" />
                    <span>{{ t('runnerModalRemember') }}</span>
                </label>
            </div>
        </template>
        <template #footer>
            <button type="button" class="button" @click="cancel">{{ t('runnerModalCancel') }}</button>
            <button
                type="button"
                class="button is-info"
                :disabled="effectiveWrapperPath.length === 0"
                @click="confirm"
            >
                {{ t('runnerModalLaunch') }}
            </button>
        </template>
    </ModalCard>
</template>

<style lang="scss" scoped>
.runner-modal {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    color: var(--text, #4a4a4a);
}

.runner-modal__path code {
    word-break: break-all;
    white-space: pre-wrap;
}

.runner-modal__label {
    font-size: 0.9rem;
    font-weight: 600;
    margin-bottom: 0.35rem;
}

.runner-modal__list {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    max-height: 16rem;
    overflow-y: auto;
}

.runner-modal__option {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    padding: 0.5rem;
    border: 1px solid var(--border, #e1e1e1);
    border-radius: 4px;
    cursor: pointer;

    &--selected {
        border-color: var(--scheme-primary, #3273dc);
        background-color: var(--menu-item-active-background-color, rgba(50, 115, 220, 0.12));
    }
}

.runner-modal__option-body {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;

    code {
        flex-basis: 100%;
        word-break: break-all;
        white-space: pre-wrap;
    }
}

.runner-modal__manual-row {
    display: flex;
    gap: 0.5rem;
}

.runner-modal__warning {
    color: var(--ecosystem-update-error-text, #a3162f);
}

.runner-modal__hint {
    font-size: 0.85rem;
    color: var(--text-secondary, #6b6464);
}

.runner-modal__remember {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.9rem;
}
</style>
