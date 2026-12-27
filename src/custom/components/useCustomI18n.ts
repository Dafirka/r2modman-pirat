import { useI18n } from 'vue-i18n';
import { customT, TranslationKey } from '../i18n';

export function useCustomI18n() {
    const { locale } = useI18n();
    const t = (key: TranslationKey, params?: Record<string, string | number>): string => {
        return customT(locale.value, key, params);
    };
    return { t, locale };
}
