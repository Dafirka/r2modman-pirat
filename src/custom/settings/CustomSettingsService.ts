import { ref } from 'vue';
import ManagerSettings from '../../r2mm/manager/ManagerSettings';
import {
    CustomGlobalLaunchSettings,
    CustomProfileLaunchSettings,
    EffectiveCustomLaunchSettings,
    NonSteamLaunchMode,
    ensureGameCustomSettings,
    ensureGlobalCustomSettings,
    getGlobalCustomLaunchSettings,
    getStoredProfileCustomSettings,
    resolveEffectiveCustomLaunchSettings,
} from './CustomLaunchSettings';

export const customSettingsRevision = ref(0);

function bumpRevision() {
    customSettingsRevision.value++;
}

export function getEffectiveCustomSettings(settings: ManagerSettings, profileName: string): EffectiveCustomLaunchSettings {
    return resolveEffectiveCustomLaunchSettings(settings.getContext(), profileName);
}

export function getProfileCustomSettings(settings: ManagerSettings, profileName: string): CustomProfileLaunchSettings {
    return getStoredProfileCustomSettings(settings.getContext(), profileName);
}

export function getGlobalCustomSettings(settings: ManagerSettings): CustomGlobalLaunchSettings {
    return getGlobalCustomLaunchSettings(settings.getContext());
}

export async function saveProfileCustomSettings(
    settings: ManagerSettings,
    profileName: string,
    patch: Partial<CustomProfileLaunchSettings>,
): Promise<void> {
    const gameCustom = ensureGameCustomSettings(settings.getContext().gameSpecific);
    const current = gameCustom.profiles[profileName] ?? {};
    const next: CustomProfileLaunchSettings = { ...current, ...patch };

    if (patch.mode !== undefined && patch.mode !== null) {
        if (patch.mode === 'direct' || patch.mode === 'third-party-steam') {
            next.lastNonSteamMode = patch.mode;
        }
    }

    gameCustom.profiles[profileName] = next;
    await settings.save();
    bumpRevision();
}

export async function setNoSteamEnabled(
    settings: ManagerSettings,
    profileName: string,
    enabled: boolean,
): Promise<void> {
    const effective = getEffectiveCustomSettings(settings, profileName);
    if (enabled) {
        if (effective.mode === 'steam') {
            const target = effective.lastNonSteamMode;
            await saveProfileCustomSettings(settings, profileName, { mode: target });
        } else if (effective.lastNonSteamMode !== effective.mode) {
            await saveProfileCustomSettings(settings, profileName, { mode: effective.mode, lastNonSteamMode: effective.mode });
        }
    } else if (effective.mode !== 'steam') {
        await saveProfileCustomSettings(settings, profileName, { mode: 'steam' });
    }
}

export async function setNonSteamMode(
    settings: ManagerSettings,
    profileName: string,
    mode: NonSteamLaunchMode,
): Promise<void> {
    await saveProfileCustomSettings(settings, profileName, { mode, lastNonSteamMode: mode });
}

export async function saveGlobalCustomSettings(
    settings: ManagerSettings,
    patch: Partial<CustomGlobalLaunchSettings>,
): Promise<void> {
    const globalCustom = ensureGlobalCustomSettings(settings.getContext().global);
    Object.assign(globalCustom, patch);
    await settings.save();
    bumpRevision();
}
