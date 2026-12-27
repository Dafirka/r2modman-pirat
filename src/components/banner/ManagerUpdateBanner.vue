<script setup lang="ts">
import { ExternalLink } from '../all';
import { useI18n } from 'vue-i18n';
import { computed, onMounted, ref } from 'vue';
import ManagerInformation from '../../_managerinf/ManagerInformation';
import { FORK_RELEASES_URL } from '../../custom/constants';

const { t } = useI18n();

const appName = computed<string>(() => ManagerInformation.APP_NAME);
const portableUpdateAvailable = ref<boolean>(false);
const releaseUrl = ref<string>(FORK_RELEASES_URL);

async function isManagerUpdateAvailable() {
    if (!ManagerInformation.IS_PORTABLE) {
        return;
    }
    try {
        const result = await window.custom.updater.check(false);
        portableUpdateAvailable.value = result?.available === true;
        releaseUrl.value = result?.releaseUrl || FORK_RELEASES_URL;
    } catch (err) {
        // Do nothing, potentially offline. Try next launch.
    }
}

onMounted(async () => {
    isManagerUpdateAvailable();
})
</script>

<template>
    <div class='notification margin-top margin-right' v-show="portableUpdateAvailable">
        <div class='container'>
            <p>
                {{ t('translations.banners.managerUpdate.title', { appName }) }}
                <ExternalLink :url="releaseUrl">
                    {{ t('translations.banners.managerUpdate.linkText') }}
                </ExternalLink>
            </p>
        </div>
    </div>
</template>

<style scoped lang="scss">
.notification {
    margin-bottom: 0.5rem;
}
</style>
