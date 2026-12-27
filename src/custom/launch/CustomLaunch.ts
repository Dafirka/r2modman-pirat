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
import PathResolver from '../../r2mm/manager/PathResolver';
import os from '../../providers/node/os/os';
import { LaunchType } from '../../model/real_enums/launch/LaunchType';
import { customT } from '../i18n';
import {
    getEffectiveCustomSettings,
    saveProfileCustomSettings,
} from '../settings/CustomSettingsService';
import { EffectiveCustomLaunchSettings } from '../settings/CustomLaunchSettings';
import { CustomInstructionParser } from './CustomInstructionParser';
import {
    deriveProtonSteamRoot,
    getStandardSteamRoots,
    isWindowsExecutablePath,
    LinuxRunnerInfo,
    LinuxRunnerType,
} from './LinuxRunners';
import { isWindowsRuntimeForCustomLaunch } from './CustomRuntimeDetection';
import {
    buildProtonPrefixPath,
    buildRunnerInvocation,
    getDefaultWineDllOverrides,
    getRunnerTypeForWrapperTokens,
    parseShellTokens,
    resolveWrapperTokens,
} from './LinuxRunnerCommand';
import { promptForLinuxRunner } from './LinuxRunnerPrompt';
import {
    buildSteamRunUrl,
    parseSteamShortcutId,
} from '../steam/steamIds';
import { auditSteamLaunchOptions, findShortcutEntry } from '../steam/steamLaunchOptions';
import { buildThirdPartyLaunchOptionsPreview } from '../steam/thirdPartyLaunchOptions';
import { promptForSteamLaunchOptions } from '../steam/SteamLaunchOptionsPrompt';

export { buildSteamRunUrl } from '../steam/steamIds';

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

export function parseShortcutAppId(value: string): { appId: string | null; empty: boolean } {
    const parsed = parseSteamShortcutId(value);
    return {
        appId: parsed.gameId,
        empty: parsed.kind === 'empty',
    };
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

function quoteForLog(value: string): string {
    return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

async function navigateToLaunchSettings(): Promise<void> {
    try {
        const routerModule = await import('../../router');
        await routerModule.default.push({ name: 'manager.settings' });
    } catch {
        // Navigation is best-effort.
    }
}

function setOpenLaunchSettingsAction(error: R2Error, locale: string): void {
    error.setAction({
        label: customT(locale, 'openLaunchSettingsAction'),
        function: navigateToLaunchSettings,
    });
}

async function getBaseEnvironment(): Promise<Record<string, string>> {
    const environment: Record<string, string> = {};
    try {
        const environmentVariables = await InteractionProvider.instance.getEnvironmentVariables();
        for (const [key, value] of Object.entries(environmentVariables)) {
            if (typeof value === 'string') {
                environment[key] = value;
            }
        }
    } catch {
        // Use an empty environment overlay; the main process merges process.env.
    }
    return environment;
}

async function detectAvailableRunners(settings: ManagerSettings): Promise<LinuxRunnerInfo[] | R2Error> {
    const locale = getLocale(settings);
    try {
        const steamDirectory = settings.getContext().global.steamDirectory ?? null;
        const result = await window.custom.runners.detect({ steamDirectory });
        if (!result || result.ok === false) {
            const reason = result?.reason ?? 'unknown error';
            return new R2Error(
                customT(locale, 'windowsExeRunnerRequiredTitle'),
                customT(locale, 'runnerDetectionFailed', { reason }),
                customT(locale, 'windowsExeRunnerRequiredSolution'),
            );
        }
        return Array.isArray(result.runners) ? result.runners : [];
    } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        return new R2Error(
            customT(locale, 'windowsExeRunnerRequiredTitle'),
            customT(locale, 'runnerDetectionFailed', { reason }),
            customT(locale, 'windowsExeRunnerRequiredSolution'),
        );
    }
}

async function resolveProtonSteamRoot(
    settings: ManagerSettings,
    runnerHint: LinuxRunnerInfo | null,
    wrapperExecutable: string,
): Promise<string | null> {
    if (runnerHint?.steamRoot && runnerHint.steamRoot.length > 0) {
        return runnerHint.steamRoot;
    }
    const derived = deriveProtonSteamRoot(wrapperExecutable);
    if (derived !== null && await FsProvider.instance.exists(derived)) {
        return derived;
    }
    const configured = settings.getContext().global.steamDirectory;
    if (typeof configured === 'string' && configured.trim().length > 0 && await FsProvider.instance.exists(configured)) {
        try {
            return await FsProvider.instance.realpath(configured);
        } catch {
            return configured;
        }
    }
    for (const root of getStandardSteamRoots(os.homedir())) {
        if (await FsProvider.instance.exists(root)) {
            try {
                return await FsProvider.instance.realpath(root);
            } catch {
                return root;
            }
        }
    }
    return derived;
}

async function launchDirect(
    game: Game,
    profile: Profile,
    modded: boolean,
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
): Promise<R2Error | 'cancelled' | void> {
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

    const platform = appWindow.getPlatform().toLowerCase();
    const isLinux = platform === 'linux';
    const isWindowsExe = isWindowsExecutablePath(executablePath);
    let launchEffective: EffectiveCustomLaunchSettings = { ...effective };
    let selectedRunner: LinuxRunnerInfo | null = null;
    let wrapperTokens: string[] = [];

    if (isLinux && isWindowsExe && launchEffective.wrapperCommand.trim().length === 0) {
        const detectedRunners = await detectAvailableRunners(settings);
        if (detectedRunners instanceof R2Error) {
            return detectedRunners;
        }
        if (detectedRunners.length === 0) {
            const error = new R2Error(
                customT(locale, 'windowsExeRunnerRequiredTitle'),
                customT(locale, 'windowsExeRunnerRequiredMessage', { executable: executablePath }),
                customT(locale, 'windowsExeRunnerRequiredSolution'),
            );
            setOpenLaunchSettingsAction(error, locale);
            return error;
        }

        const selection = await promptForLinuxRunner({
            runners: detectedRunners,
            gameName: game.displayName,
            executablePath,
            locale,
        });
        if (selection === null) {
            return 'cancelled';
        }
        launchEffective = { ...launchEffective, wrapperCommand: selection.wrapperCommand };
        selectedRunner = selection.runner;
        if (selection.remember) {
            await saveProfileCustomSettings(settings, profile.getProfileName(), {
                wrapperCommand: selection.wrapperCommand,
            });
        }
    }

    if (isLinux && launchEffective.wrapperCommand.trim().length > 0) {
        const wrapperTokensResult = await resolveWrapperTokens(
            launchEffective.wrapperCommand.trim(),
            candidatePath => FsProvider.instance.exists(candidatePath),
        );
        if (wrapperTokensResult.length === 0) {
            return new R2Error(
                customT(locale, 'wrapperInvalid', { value: launchEffective.wrapperCommand }),
                customT(locale, 'wrapperInvalid', { value: launchEffective.wrapperCommand }),
                null,
            );
        }
        const wrapperExecutable = wrapperTokensResult[0]!;
        if (wrapperExecutable.includes('/') && !(await FsProvider.instance.exists(wrapperExecutable))) {
            const message = customT(locale, 'wrapperInvalid', { value: launchEffective.wrapperCommand });
            const error = new R2Error(message, message, customT(locale, 'windowsExeRunnerRequiredSolution'));
            setOpenLaunchSettingsAction(error, locale);
            return error;
        }
        wrapperTokens = wrapperTokensResult;
    }

    const runnerType: LinuxRunnerType = selectedRunner?.type ?? getRunnerTypeForWrapperTokens(wrapperTokens);
    let protonSteamRoot: string | null = null;
    let protonPrefixPath: string | null = null;
    if (isLinux && runnerType === 'proton' && wrapperTokens.length > 0) {
        protonSteamRoot = await resolveProtonSteamRoot(settings, selectedRunner, wrapperTokens[0]!);
        if (protonSteamRoot === null) {
            const error = new R2Error(
                customT(locale, 'windowsExeRunnerRequiredTitle'),
                customT(locale, 'protonSteamRootMissing'),
                customT(locale, 'windowsExeRunnerRequiredSolution'),
            );
            setOpenLaunchSettingsAction(error, locale);
            return error;
        }
        const modRoot = PathResolver.MOD_ROOT || PathResolver.ROOT || path.join(
            os.homedir(),
            '.local',
            'share',
            'r2modmanPlus-local',
        );
        protonPrefixPath = buildProtonPrefixPath(
            modRoot,
            game.settingsIdentifier,
            profile.getProfileName(),
            wrapperTokens[0]!,
            selectedRunner?.name,
        );
        try {
            await FsProvider.instance.mkdirs(protonPrefixPath);
        } catch (e) {
            const reason = e instanceof Error ? e.message : String(e);
            return new R2Error(
                customT(locale, 'windowsExeRunnerRequiredTitle'),
                `${customT(locale, 'protonPrefixMissing')} (${reason})`,
                null,
            );
        }
    }

    const isProton = await isWindowsRuntimeForCustomLaunch(game, settings, launchEffective);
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

    const baseEnvironment = await getBaseEnvironment();
    let command = executablePath;
    let spawnArguments = allGameArguments;
    let environment = baseEnvironment;

    if (isLinux && wrapperTokens.length > 0) {
        try {
            const invocation = buildRunnerInvocation({
                runnerType,
                wrapperTokens,
                executablePath,
                gameArgs: allGameArguments,
                baseEnv: baseEnvironment,
                protonSteamRoot,
                protonPrefixPath,
                defaultWineDllOverrides: getDefaultWineDllOverrides(game.packageLoader),
            });
            command = invocation.command;
            spawnArguments = invocation.args;
            environment = invocation.env;
        } catch (e) {
            const reason = e instanceof Error ? e.message : String(e);
            if (reason === 'PROTON_STEAM_ROOT_MISSING') {
                return new R2Error(
                    customT(locale, 'windowsExeRunnerRequiredTitle'),
                    customT(locale, 'protonSteamRootMissing'),
                    customT(locale, 'windowsExeRunnerRequiredSolution'),
                );
            }
            if (reason === 'PROTON_PREFIX_MISSING') {
                return new R2Error(
                    customT(locale, 'windowsExeRunnerRequiredTitle'),
                    customT(locale, 'protonPrefixMissing'),
                    null,
                );
            }
            return new R2Error(
                customT(locale, 'wrapperInvalid', { value: launchEffective.wrapperCommand }),
                reason,
                null,
            );
        }
    }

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
    game: Game,
    profile: Profile,
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
    modded: boolean,
): Promise<R2Error | 'cancelled' | void> {
    const locale = getLocale(settings);
    const parsed = parseSteamShortcutId(effective.steamShortcutAppId);
    if (parsed.gameId === null) {
        const message = parsed.kind === 'empty'
            ? customT(locale, 'shortcutMissing')
            : customT(locale, 'shortcutInvalid', { value: effective.steamShortcutAppId });
        return new R2Error(message, message, null);
    }
    let url: string;
    try {
        url = buildSteamRunUrl(parsed.gameId);
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return new R2Error(customT(locale, 'shortcutInvalid', { value: effective.steamShortcutAppId }), message, null);
    }

    const steamDirectory = settings.getContext().global.steamDirectory ?? null;
    let shortcutEntry: {
        shortcutId: string;
        appId: string;
        gameId?: string;
        name: string;
        launchOptions: string;
    } | undefined;
    try {
        const shortcutsResult = await window.custom.steam.listShortcuts(steamDirectory);
        if (shortcutsResult?.ok && Array.isArray(shortcutsResult.shortcuts)) {
            shortcutEntry = findShortcutEntry(shortcutsResult.shortcuts, {
                gameId: parsed.gameId,
                appId: parsed.rawAppId ?? parsed.gameId,
            });
        }
    } catch (error) {
        LoggerProvider.instance.Log(
            LogSeverity.INFO,
            `Could not read shortcuts.vdf to verify LaunchOptions for ${parsed.gameId}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    if (shortcutEntry) {
        const preview = await buildThirdPartyLaunchOptionsPreview(
            game,
            profile,
            settings,
            profile.getProfileName(),
            modded ? 'modded' : 'vanilla',
            shortcutEntry.launchOptions ?? '',
        );
        if (preview instanceof R2Error) {
            LoggerProvider.instance.Log(LogSeverity.ERROR, `Failed to build Steam Launch Options for ${shortcutEntry.name}: ${preview.message}`);
            return preview;
        }

        if (modded) {
            const audit = auditSteamLaunchOptions(
                shortcutEntry.launchOptions ?? '',
                preview.modLoaderArgs,
                preview.includeWineDllOverride,
            );
            if (!audit.ok) {
                const missingParts: string[] = [];
                if (audit.missingWineDllOverride) {
                    missingParts.push('WINEDLLOVERRIDES=winhttp=n,b');
                }
                if (audit.missingLoaderArgs.length > 0) {
                    missingParts.push(`mod loader args: ${audit.missingLoaderArgs.join(' ')}`);
                }
                LoggerProvider.instance.Log(
                    LogSeverity.INFO,
                    `Third-party Steam shortcut "${shortcutEntry.name}" LaunchOptions are missing: ${missingParts.join('; ')}. `
                    + `Expected LaunchOptions: ${preview.launchOptions}`,
                );

                const choice = await promptForSteamLaunchOptions({
                    gameName: game.displayName,
                    shortcutName: shortcutEntry.name,
                    expectedOptions: preview.launchOptions,
                    missingWineDllOverride: audit.missingWineDllOverride,
                    missingLoaderArgs: audit.missingLoaderArgs,
                    locale,
                });
                if (choice === 'cancel') {
                    return 'cancelled';
                }
                if (choice === 'open-settings') {
                    await navigateToLaunchSettings();
                    return 'cancelled';
                }
            }
        }
    } else {
        LoggerProvider.instance.Log(
            LogSeverity.INFO,
            `Third-party Steam shortcut for GameID ${parsed.gameId} was not found in shortcuts.vdf; LaunchOptions could not be verified.`,
        );
    }

    LoggerProvider.instance.Log(
        LogSeverity.INFO,
        `${customT(locale, 'thirdPartyLaunchStarted', { appId: parsed.gameId })} (${url}; `
        + `rawAppId=${parsed.rawAppId ?? 'n/a'}, resolvedGameId=${parsed.gameId})`,
    );
    LoggerProvider.instance.Log(LogSeverity.INFO, customT(locale, 'thirdPartyLaunchUsesLaunchOptions'));

    const result = await window.custom.launch.openSteamUrl(url);
    if (!result || !result.ok) {
        const details = result?.error ?? 'Unknown error';
        LoggerProvider.instance.Log(
            LogSeverity.ERROR,
            `Third-party Steam launch failed for ${url}: ${details}`,
        );
        const error = new R2Error(
            customT(locale, 'thirdPartySteamLaunchFailedTitle'),
            customT(locale, 'thirdPartySteamLaunchFailedMessage', { details }),
            customT(locale, 'thirdPartySteamLaunchFailedSolution'),
        );
        setOpenLaunchSettingsAction(error, locale);
        return error;
    }

    LoggerProvider.instance.Log(
        LogSeverity.INFO,
        customT(locale, 'thirdPartyLaunchSucceeded', { strategy: result.strategy ?? 'unknown' }),
    );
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
        const result = await launchThirdPartySteam(game, profile, settings, effective, mode === 'modded');
        if (result === 'cancelled') {
            return { handled: true };
        }
        return result ? { handled: true, error: result } : { handled: true };
    }

    const error = await launchDirect(game, profile, mode === 'modded', settings, effective);
    if (error === 'cancelled') {
        return { handled: true };
    }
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
    return (await isWindowsRuntimeForCustomLaunch(game, settings, effective))
        ? LaunchType.PROTON
        : LaunchType.NATIVE;
}
