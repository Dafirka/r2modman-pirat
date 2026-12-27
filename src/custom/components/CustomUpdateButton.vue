<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useCustomI18n } from './useCustomI18n';
import {
    FORK_RELEASES_URL,
    UPDATE_CHECK_INTERVAL_MS,
} from '../constants';

const { t, locale } = useCustomI18n();

const available = ref(false);
const latestVersion = ref<string | null>(null);
const currentVersion = ref<string>('');
const releaseUrl = ref<string>(FORK_RELEASES_URL);
const stage = ref<'idle' | 'downloading' | 'ready'>('idle');
const downloadPercent = ref<number | null>(null);
const toastMessage = ref<string>('');
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let checkInterval: ReturnType<typeof setInterval> | null = null;
let disposed = false;

function showToast(message: string) {
    toastMessage.value = message;
    if (toastTimer !== null) {
        clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
        toastMessage.value = '';
        toastTimer = null;
    }, 7000);
}

function handleProgress(payload: any) {
    if (!payload || typeof payload !== 'object') {
        return;
    }
    if (available.value && latestVersion.value && payload.version && payload.version !== latestVersion.value) {
        return;
    }
    if (payload.stage === 'downloading') {
        stage.value = 'downloading';
        downloadPercent.value = typeof payload.percent === 'number' ? payload.percent : null;
    } else if (payload.stage === 'ready') {
        stage.value = 'ready';
        downloadPercent.value = 100;
    }
}

async function refreshCheck(force: boolean) {
    try {
        const result = await window.custom.updater.check(force);
        if (disposed || !result) {
            return;
        }
        currentVersion.value = result.currentVersion ?? '';
        latestVersion.value = result.latestVersion ?? null;
        releaseUrl.value = result.releaseUrl || FORK_RELEASES_URL;
        available.value = result.available === true;
        if (!available.value && stage.value !== 'downloading') {
            stage.value = 'idle';
        }
    } catch {
        // Update checks must never break app startup or the UI.
    }
}

async function checkPreparedState() {
    try {
        const state = await window.custom.updater.preparedState();
        if (!disposed && state && state.ready === true) {
            available.value = true;
            latestVersion.value = state.version ?? latestVersion.value;
            releaseUrl.value = state.releaseUrl || releaseUrl.value;
            stage.value = 'ready';
        }
    } catch {
        // Ignore state restore errors.
    }
}

async function handleClick() {
    if (stage.value === 'downloading') {
        return;
    }

    if (stage.value === 'ready') {
        try {
            const result = await window.custom.updater.restartAndInstall();
            if (result && !result.ok) {
                stage.value = 'idle';
                showToast(t('updateFailed'));
            }
        } catch {
            stage.value = 'idle';
            showToast(t('updateFailed'));
        }
        return;
    }

    stage.value = 'downloading';
    downloadPercent.value = null;
    try {
        const result = await window.custom.updater.download();
        if (disposed) {
            return;
        }
        if (result?.status === 'ready') {
            stage.value = 'ready';
            downloadPercent.value = 100;
            return;
        }
        if (result?.status === 'up-to-date') {
            available.value = false;
            stage.value = 'idle';
            return;
        }
        if (result?.status === 'unsupported') {
            stage.value = 'idle';
            const message = result.reason === 'no-asset'
                ? t('updateAssetMissing')
                : t('updateUnsupported');
            showToast(message);
            await window.electron.openExternal(result.releaseUrl || releaseUrl.value || FORK_RELEASES_URL);
            return;
        }
        stage.value = 'idle';
        showToast(t('updateFailed'));
    } catch {
        stage.value = 'idle';
        showToast(t('updateFailed'));
    }
}

const buttonLabel = computed(() => {
    if (stage.value === 'downloading') {
        if (downloadPercent.value !== null) {
            return t('downloading', { percent: downloadPercent.value });
        }
        return t('downloadingUnknown');
    }
    if (stage.value === 'ready') {
        return t('restartToUpdate');
    }
    if (locale.value.toLowerCase().startsWith('ru')) {
        return t('update');
    }
    return latestVersion.value ? t('updateTo', { version: latestVersion.value }) : t('update');
});

const buttonTooltip = computed(() => {
    return t('updateTooltip', {
        current: currentVersion.value || '?',
        latest: latestVersion.value || '?',
    });
});

onMounted(async () => {
    window.custom.updater.setProgressListener(handleProgress);
    await checkPreparedState();
    await refreshCheck(true);
    checkInterval = setInterval(() => {
        void refreshCheck(false);
    }, UPDATE_CHECK_INTERVAL_MS);
});

onUnmounted(() => {
    disposed = true;
    window.custom.updater.clearProgressListener();
    if (checkInterval !== null) {
        clearInterval(checkInterval);
        checkInterval = null;
    }
    if (toastTimer !== null) {
        clearTimeout(toastTimer);
        toastTimer = null;
    }
});
</script>

<template>
    <button
        v-if="available"
        type="button"
        class="activity-bar__action custom-update-button"
        :class="{ 'custom-update-button--ready': stage === 'ready' }"
        :title="buttonTooltip"
        :aria-label="buttonTooltip"
        @click.stop.prevent="handleClick"
    >
        <i
            :class="stage === 'downloading'
                ? 'fas fa-circle-notch fa-spin'
                : stage === 'ready'
                    ? 'fas fa-redo'
                    : 'fas fa-cloud-download-alt'"
        ></i>
        <span>{{ buttonLabel }}</span>
    </button>
    <Teleport to="body">
        <div v-if="toastMessage" class="custom-update-toast" role="status">
            {{ toastMessage }}
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
.custom-update-button {
    flex-shrink: 0;
    border-color: var(--scheme-primary, #3273dc);
    color: var(--scheme-primary, #3273dc);
    font-weight: 600;

    &:hover {
        border-color: var(--scheme-primary, #3273dc);
        color: var(--scheme-primary, #3273dc);
        background-color: var(--menu-item-active-background-color, rgba(50, 115, 220, 0.12));
    }
}

.custom-update-button--ready {
    background-color: var(--scheme-primary, #3273dc);
    color: #fff;

    &:hover {
        color: #fff;
        background-color: var(--scheme-primary, #3273dc);
        filter: brightness(1.08);
    }
}

.custom-update-toast {
    position: fixed;
    right: 1rem;
    bottom: 3.25rem;
    z-index: 9000;
    max-width: 28rem;
    padding: 0.65rem 0.85rem;
    border-radius: 4px;
    border: 1px solid var(--border, #e1e1e1);
    background-color: var(--background, #fff);
    color: var(--text, #4a4a4a);
    box-shadow: 0 2px 10px var(--shadow, rgba(0, 0, 0, 0.25));
    font-size: 0.85rem;
    line-height: 1.4;
}
</style>
