export type CustomLaunchMode = 'steam' | 'direct' | 'third-party-steam';
export type NonSteamLaunchMode = Exclude<CustomLaunchMode, 'steam'>;

export const CUSTOM_LAUNCH_MODES: CustomLaunchMode[] = ['steam', 'direct', 'third-party-steam'];

export interface CustomProfileLaunchSettings {
    mode?: CustomLaunchMode | null;
    lastNonSteamMode?: NonSteamLaunchMode | null;
    executablePath?: string;
    wrapperCommand?: string;
    steamShortcutAppId?: string;
}

export interface CustomGameLaunchSettings {
    mode?: CustomLaunchMode | null;
    lastNonSteamMode?: NonSteamLaunchMode | null;
    executablePath?: string;
    wrapperCommand?: string;
    steamShortcutAppId?: string;
    profiles: Record<string, CustomProfileLaunchSettings>;
}

export interface CustomGlobalLaunchSettings {
    defaultMode: CustomLaunchMode;
    defaultWrapperCommand?: string;
}

export interface CustomSettingsHolderLike {
    global: any;
    gameSpecific: any;
}

export interface EffectiveCustomLaunchSettings {
    mode: CustomLaunchMode;
    lastNonSteamMode: NonSteamLaunchMode;
    executablePath: string;
    wrapperCommand: string;
    steamShortcutAppId: string;
}

export function isValidLaunchMode(value: unknown): value is CustomLaunchMode {
    return typeof value === 'string' && (CUSTOM_LAUNCH_MODES as string[]).includes(value);
}

function isValidNonSteamMode(value: unknown): value is NonSteamLaunchMode {
    return value === 'direct' || value === 'third-party-steam';
}

export function createDefaultGlobalCustomSettings(): CustomGlobalLaunchSettings {
    return {
        defaultMode: 'steam',
        defaultWrapperCommand: '',
    };
}

export function createDefaultGameCustomSettings(): CustomGameLaunchSettings {
    return {
        mode: null,
        lastNonSteamMode: null,
        executablePath: '',
        wrapperCommand: '',
        steamShortcutAppId: '',
        profiles: {},
    };
}

export function ensureGlobalCustomSettings(globalSettings: Record<string, any>): CustomGlobalLaunchSettings {
    if (typeof globalSettings.customLaunch !== 'object' || globalSettings.customLaunch === null) {
        globalSettings.customLaunch = createDefaultGlobalCustomSettings();
    }
    const custom = globalSettings.customLaunch as CustomGlobalLaunchSettings & Record<string, any>;
    if (!isValidLaunchMode(custom.defaultMode)) {
        custom.defaultMode = 'steam';
    }
    if (typeof custom.defaultWrapperCommand !== 'string') {
        custom.defaultWrapperCommand = '';
    }
    return custom;
}

export function ensureGameCustomSettings(gameSpecific: Record<string, any>): CustomGameLaunchSettings {
    if (typeof gameSpecific.customLaunch !== 'object' || gameSpecific.customLaunch === null) {
        gameSpecific.customLaunch = createDefaultGameCustomSettings();
    }
    const custom = gameSpecific.customLaunch as CustomGameLaunchSettings & Record<string, any>;
    if (custom.mode !== null && custom.mode !== undefined && !isValidLaunchMode(custom.mode)) {
        custom.mode = null;
    }
    if (custom.mode === undefined) {
        custom.mode = null;
    }
    if (custom.lastNonSteamMode !== null && custom.lastNonSteamMode !== undefined && !isValidNonSteamMode(custom.lastNonSteamMode)) {
        custom.lastNonSteamMode = null;
    }
    if (typeof custom.executablePath !== 'string') {
        custom.executablePath = '';
    }
    if (typeof custom.wrapperCommand !== 'string') {
        custom.wrapperCommand = '';
    }
    if (typeof custom.steamShortcutAppId !== 'string') {
        custom.steamShortcutAppId = '';
    }
    if (typeof custom.profiles !== 'object' || custom.profiles === null || Array.isArray(custom.profiles)) {
        custom.profiles = {};
    }
    for (const [profileName, profileSettings] of Object.entries(custom.profiles)) {
        if (typeof profileSettings !== 'object' || profileSettings === null) {
            delete custom.profiles[profileName];
            continue;
        }
        const profile = profileSettings as CustomProfileLaunchSettings & Record<string, any>;
        if (profile.mode !== null && profile.mode !== undefined && !isValidLaunchMode(profile.mode)) {
            profile.mode = null;
        }
        if (profile.lastNonSteamMode !== null && profile.lastNonSteamMode !== undefined && !isValidNonSteamMode(profile.lastNonSteamMode)) {
            profile.lastNonSteamMode = null;
        }
    }
    return custom;
}

/**
 * Idempotent migration/default initializer for custom launch settings.
 * Called after Dexie loads settings, so existing users receive the new fields without resetting settings.
 */
export function applyCustomSettingsDefaults(holder: CustomSettingsHolderLike): void {
    ensureGlobalCustomSettings(holder.global);
    ensureGameCustomSettings(holder.gameSpecific);
}

function firstNonEmpty(...values: Array<string | undefined | null>): string {
    for (const value of values) {
        if (typeof value === 'string' && value.length > 0) {
            return value;
        }
    }
    return '';
}

export function resolveEffectiveCustomLaunchSettings(
    holder: CustomSettingsHolderLike,
    profileName: string | null | undefined,
): EffectiveCustomLaunchSettings {
    const globalCustom = ensureGlobalCustomSettings(holder.global);
    const gameCustom = ensureGameCustomSettings(holder.gameSpecific);
    const profileKey = profileName && profileName.length > 0 ? profileName : 'Default';
    const profileCustom = gameCustom.profiles[profileKey] ?? {};

    const mode = isValidLaunchMode(profileCustom.mode)
        ? profileCustom.mode
        : isValidLaunchMode(gameCustom.mode)
            ? gameCustom.mode
            : globalCustom.defaultMode;

    const fallbackNonSteam: NonSteamLaunchMode = globalCustom.defaultMode !== 'steam'
        ? globalCustom.defaultMode
        : 'direct';
    const lastNonSteamMode: NonSteamLaunchMode = isValidNonSteamMode(profileCustom.lastNonSteamMode)
        ? profileCustom.lastNonSteamMode
        : isValidNonSteamMode(gameCustom.lastNonSteamMode)
            ? gameCustom.lastNonSteamMode
            : fallbackNonSteam;

    return {
        mode,
        lastNonSteamMode,
        executablePath: firstNonEmpty(profileCustom.executablePath, gameCustom.executablePath),
        wrapperCommand: firstNonEmpty(profileCustom.wrapperCommand, gameCustom.wrapperCommand, globalCustom.defaultWrapperCommand),
        steamShortcutAppId: firstNonEmpty(profileCustom.steamShortcutAppId, gameCustom.steamShortcutAppId),
    };
}

export function getGlobalCustomLaunchSettings(holder: CustomSettingsHolderLike): CustomGlobalLaunchSettings {
    return ensureGlobalCustomSettings(holder.global);
}

export function getGameCustomLaunchSettings(holder: CustomSettingsHolderLike): CustomGameLaunchSettings {
    return ensureGameCustomSettings(holder.gameSpecific);
}

export function getStoredProfileCustomSettings(
    holder: CustomSettingsHolderLike,
    profileName: string,
): CustomProfileLaunchSettings {
    const gameCustom = ensureGameCustomSettings(holder.gameSpecific);
    return gameCustom.profiles[profileName] ?? {};
}
