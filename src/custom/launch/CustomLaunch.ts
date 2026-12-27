import R2Error from '../../model/errors/R2Error';
import Game from '../../model/game/Game';
import Profile from '../../model/Profile';
import ManagerSettings from '../../r2mm/manager/ManagerSettings';
import FsProvider from '../../providers/generic/file/FsProvider';
import path from '../../providers/node/path/path';
import appWindow from '../../providers/node/app/app_window';
import InteractionProvider from '../../providers/ror2/system/InteractionProvider';
import LoggerProvider, { LogSeverity } from '../../providers/ror2/logging/LoggerProvider';
import GameInstructions from '../../r2mm/launching/instructions/GameInstructions';
import { LaunchType } from '../../model/real_enums/launch/LaunchType';
import { PackageLoader } from '../../model/schema/ThunderstoreSchema';
import { parse as parseShell } from 'shell-quote';
import { customT } from '../i18n';
import { getEffectiveCustomSettings } from '../settings/CustomSettingsService';
import { EffectiveCustomLaunchSettings } from '../settings/CustomLaunchSettings';
import { CustomInstructionParser } from './CustomInstructionParser';

export interface CustomLaunchOutcome {
    handled: boolean;
    error?: R2Error;
}

export interface CustomDirectoryOutcome {
    handled: boolean;
    directory?: string;
    error?: R2Error;
}

function getSafeActiveProfileName(): string {
    try {
        const activeProfile = Profile.getActiveProfile();
        if (activeProfile !== undefined && typeof activeProfile.getProfileName === 'function') {
            return activeProfile.getProfileName();
        }
    } catch {
        // Ignore and fall back below.
    }
    return 'Default';
}

function getLocale(settings: ManagerSettings): string {
    try {
        return settings.getContext().global.locale ?? 'en';
    } catch {
        return 'en';
    }
}

function parseShellTokens(command: string): string[] {
    const parsed = parseShell(command);
    const tokens: string[] = [];
    for (const entry of parsed as any[]) {
        if (typeof entry === 'string') {
            tokens.push(entry);
        } else if (entry && typeof entry === 'object' && typeof entry.pattern === 'string') {
            tokens.push(entry.pattern);
        }
    }
    return tokens;
}

export function parseShortcutAppId(value: string): { appId: string | null; empty: boolean } {
    const trimmed = (value ?? '').trim();
    if (trimmed.length === 0) {
        return { appId: null, empty: true };
    }
    const urlMatch = trimmed.match(/^steam:\/\/(?:rungameid|run)\/(\d+)\/?$/i);
    if (urlMatch) {
        return { appId: urlMatch[1]!, empty: false };
    }
    if (/^\d+$/.test(trimmed)) {
        return { appId: trimmed, empty: false };
    }
    return { appId: null, empty: false };
}

export function buildSteamRunUrl(appId: string): string {
    return `steam://rungameid/${appId}`;
}

async function resolveConfiguredGameDirectory(
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
): Promise<string> {
    const stored = settings.getContext().gameSpecific.gameDirectory;
    const normalizedStored = typeof stored === 'string' && stored.trim().length > 0
        ? path.resolve(stored)
        : '';
    if (normalizedStored.length > 0 && await FsProvider.instance.exists(normalizedStored)) {
        return normalizedStored;
    }
    if (effective.executablePath.trim().length > 0) {
        const executable = path.resolve(effective.executablePath.trim());
        return path.dirname(executable);
    }
    return normalizedStored;
}

async function resolveGameExecutable(
    game: Game,
    gameDirectory: string,
    effective: EffectiveCustomLaunchSettings,
    locale: string,
): Promise<string | R2Error> {
    if (effective.executablePath.trim().length > 0) {
        const explicitPath = path.resolve(gameDirectory, effective.executablePath.trim());
        if (!(await FsProvider.instance.exists(explicitPath))) {
            return new R2Error(
                customT(locale, 'exeMissing'),
                customT(locale, 'exeNotFound', { path: explicitPath }),
                null,
            );
        }
        return explicitPath;
    }

    let entries: string[] = [];
    try {
        entries = await FsProvider.instance.readdir(gameDirectory);
    } catch (e) {
        const err = e as Error;
        return new R2Error(
            customT(locale, 'exeMissing'),
            `${customT(locale, 'gameDirNotFound', { path: gameDirectory })} (${err.message})`,
            null,
        );
    }

    const executableNames = game.exeName.map(name => name.toLowerCase());
    const matched = entries.find(entry => executableNames.includes(entry.toLowerCase()));
    if (!matched) {
        return new R2Error(
            customT(locale, 'exeMissing'),
            `${customT(locale, 'exeMissing')} (${gameDirectory})`,
            null,
        );
    }
    const candidate = path.join(gameDirectory, matched);
    if (!(await FsProvider.instance.exists(candidate))) {
        return new R2Error(customT(locale, 'exeMissing'), customT(locale, 'exeNotFound', { path: candidate }), null);
    }
    return candidate;
}

async function isProtonLikeForCustomLaunch(
    game: Game,
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
): Promise<boolean> {
    if (appWindow.getPlatform().toLowerCase() !== 'linux') {
        return false;
    }
    const explicitLaunchType = settings.getLaunchType();
    if (explicitLaunchType === LaunchType.PROTON) {
        return true;
    }
    if (explicitLaunchType === LaunchType.NATIVE) {
        return false;
    }

    const wrapper = effective.wrapperCommand.toLowerCase();
    if (wrapper.includes('wine') || wrapper.includes('proton')) {
        return true;
    }
    if (effective.executablePath.toLowerCase().endsWith('.exe')) {
        return true;
    }
    const directory = await resolveConfiguredGameDirectory(settings, effective);
    if (directory.length > 0 && await FsProvider.instance.exists(directory)) {
        try {
            const entries = await FsProvider.instance.readdir(directory);
            return entries.some(entry => entry.toLowerCase().endsWith('.exe'));
        } catch {
            return false;
        }
    }
    return false;
}

function quoteForLog(value: string): string {
    return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function buildLaunchEnvironment(
    game: Game,
    effective: EffectiveCustomLaunchSettings,
    baseEnvironment: Record<string, string>,
): Record<string, string> {
    const env: Record<string, string> = { ...baseEnvironment };
    if (appWindow.getPlatform().toLowerCase() !== 'linux') {
        return env;
    }
    const wrapper = effective.wrapperCommand.toLowerCase();
    const isWineOrProtonWrapper = wrapper.includes('wine') || wrapper.includes('proton');
    if (!isWineOrProtonWrapper) {
        return env;
    }
    const proxyDll = [PackageLoader.GDWEAVE, PackageLoader.GDPATCH].includes(game.packageLoader)
        ? 'winmm'
        : [PackageLoader.BEPINEX, PackageLoader.BEPISLOADER].includes(game.packageLoader)
            ? 'winhttp'
            : null;
    if (proxyDll !== null && !env.WINEDLLOVERRIDES) {
        env.WINEDLLOVERRIDES = `${proxyDll}=n,b`;
    }
    return env;
}

async function launchDirect(
    game: Game,
    profile: Profile,
    modded: boolean,
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
): Promise<R2Error | void> {
    const locale = getLocale(settings);
    const gameDirectory = await resolveConfiguredGameDirectory(settings, effective);
    if (gameDirectory.length === 0) {
        return new R2Error(customT(locale, 'gameDirMissing'), customT(locale, 'gameDirMissing'), null);
    }
    if (!(await FsProvider.instance.exists(gameDirectory))) {
        return new R2Error(
            customT(locale, 'gameDirMissing'),
            customT(locale, 'gameDirNotFound', { path: gameDirectory }),
            null,
        );
    }

    const executableResult = await resolveGameExecutable(game, gameDirectory, effective, locale);
    if (executableResult instanceof R2Error) {
        return executableResult;
    }
    const executablePath = executableResult;

    const isProton = await isProtonLikeForCustomLaunch(game, settings, effective);
    const instructions = await GameInstructions.getInstructionsForGame(game, profile);
    const rawArguments = modded
        ? instructions.moddedParameterList
        : instructions.vanillaParameterList;
    const parsedArguments = await CustomInstructionParser.parseList(rawArguments, game, profile, isProton);
    if (parsedArguments instanceof R2Error) {
        return parsedArguments;
    }

    const userArguments = parseShellTokens(settings.getContext().gameSpecific.launchParameters ?? '');
    const allGameArguments = [...parsedArguments, ...userArguments];

    let command = executablePath;
    let spawnArguments = allGameArguments;
    if (appWindow.getPlatform().toLowerCase() === 'linux' && effective.wrapperCommand.trim().length > 0) {
        const wrapperTokens = parseShellTokens(effective.wrapperCommand);
        if (wrapperTokens.length === 0) {
            return new R2Error(
                customT(locale, 'wrapperInvalid', { value: effective.wrapperCommand }),
                customT(locale, 'wrapperInvalid', { value: effective.wrapperCommand }),
                null,
            );
        }
        command = wrapperTokens[0]!;
        spawnArguments = [...wrapperTokens.slice(1), executablePath, ...allGameArguments];
    }

    let baseEnvironment: Record<string, string> = {};
    try {
        const environment = await InteractionProvider.instance.getEnvironmentVariables();
        for (const [key, value] of Object.entries(environment)) {
            if (typeof value === 'string') {
                baseEnvironment[key] = value;
            }
        }
    } catch {
        baseEnvironment = {};
    }
    const environment = buildLaunchEnvironment(game, effective, baseEnvironment);

    const cwd = path.dirname(executablePath);
    LoggerProvider.instance.Log(
        LogSeverity.INFO,
        `${customT(locale, 'directLaunchStarted', { game: game.displayName })}: ${quoteForLog(command)} ${spawnArguments.map(quoteForLog).join(' ')} (cwd: ${cwd})`,
    );

    const result = await window.custom.launch.spawn({
        command,
        args: spawnArguments,
        cwd,
        env: environment,
    });
    if (!result || !result.ok) {
        const message = result?.error ?? 'Unknown error';
        LoggerProvider.instance.Log(LogSeverity.ERROR, customT(locale, 'launchFailed', { message }));
        return new R2Error(customT(locale, 'launchFailed', { message }), message, null);
    }
}

async function launchThirdPartySteam(
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
): Promise<R2Error | void> {
    const locale = getLocale(settings);
    const parsed = parseShortcutAppId(effective.steamShortcutAppId);
    if (parsed.appId === null) {
        const message = parsed.empty
            ? customT(locale, 'shortcutMissing')
            : customT(locale, 'shortcutInvalid', { value: effective.steamShortcutAppId });
        return new R2Error(message, message, null);
    }
    const url = buildSteamRunUrl(parsed.appId);
    LoggerProvider.instance.Log(LogSeverity.INFO, customT(locale, 'thirdPartyLaunchStarted', { appId: parsed.appId }));
    const result = await window.custom.launch.openSteamUrl(url);
    if (!result || !result.ok) {
        const message = result?.error ?? 'Unknown error';
        return new R2Error(customT(locale, 'launchFailed', { message }), message, null);
    }
}

/**
 * Hook called from LaunchUtils.launch. Returns handled=false for normal Steam launches.
 */
export async function tryCustomLaunch(
    game: Game,
    profile: Profile,
    mode: 'modded' | 'vanilla',
): Promise<CustomLaunchOutcome> {
    const settings = await ManagerSettings.getSingleton(game);
    const profileName = profile.getProfileName();
    const effective = getEffectiveCustomSettings(settings, profileName);
    if (effective.mode === 'steam') {
        return { handled: false };
    }

    if (effective.mode === 'third-party-steam') {
        const error = await launchThirdPartySteam(settings, effective);
        return error ? { handled: true, error } : { handled: true };
    }

    const error = await launchDirect(game, profile, mode === 'modded', settings, effective);
    return error ? { handled: true, error } : { handled: true };
}

export async function isCustomNonSteamLaunch(
    game: Game,
    profileName?: string,
): Promise<boolean> {
    const settings = await ManagerSettings.getSingleton(game);
    const name = profileName ?? getSafeActiveProfileName();
    return getEffectiveCustomSettings(settings, name).mode !== 'steam';
}

export async function getCustomGameDirectoryIfConfigured(
    game: Game,
    profileName?: string,
): Promise<string | null> {
    const settings = await ManagerSettings.getSingleton(game);
    const name = profileName ?? getSafeActiveProfileName();
    const effective = getEffectiveCustomSettings(settings, name);
    if (effective.mode === 'steam') {
        return null;
    }
    const directory = await resolveConfiguredGameDirectory(settings, effective);
    return directory.length > 0 ? directory : null;
}

export async function validateCustomGameDirectory(
    game: Game,
    profileName?: string,
): Promise<CustomDirectoryOutcome> {
    const settings = await ManagerSettings.getSingleton(game);
    const name = profileName ?? getSafeActiveProfileName();
    const effective = getEffectiveCustomSettings(settings, name);
    if (effective.mode === 'steam') {
        return { handled: false };
    }
    const locale = getLocale(settings);
    const directory = await resolveConfiguredGameDirectory(settings, effective);
    if (directory.length === 0) {
        const message = customT(locale, 'gameDirMissing');
        return { handled: true, error: new R2Error(message, message, null) };
    }
    if (!(await FsProvider.instance.exists(directory))) {
        const message = customT(locale, 'gameDirNotFound', { path: directory });
        return { handled: true, error: new R2Error(customT(locale, 'gameDirMissing'), message, null) };
    }
    return { handled: true, directory };
}

export async function getCustomDeterminedLaunchType(
    game: Game,
    launchType: LaunchType,
): Promise<LaunchType | null> {
    const settings = await ManagerSettings.getSingleton(game);
    const profileName = getSafeActiveProfileName();
    const effective = getEffectiveCustomSettings(settings, profileName);
    if (effective.mode === 'steam') {
        return null;
    }
    if (launchType !== LaunchType.AUTO) {
        return launchType;
    }
    if (appWindow.getPlatform().toLowerCase() !== 'linux') {
        return LaunchType.NATIVE;
    }
    return (await isProtonLikeForCustomLaunch(game, settings, effective))
        ? LaunchType.PROTON
        : LaunchType.NATIVE;
}
