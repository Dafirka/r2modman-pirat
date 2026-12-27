import R2Error from '../../model/errors/R2Error';
import Game from '../../model/game/Game';
import Profile from '../../model/Profile';
import ManagerSettings from '../../r2mm/manager/ManagerSettings';
import appWindow from '../../providers/node/app/app_window';
import GameInstructions from '../../r2mm/launching/instructions/GameInstructions';
import { CustomInstructionParser } from '../launch/CustomInstructionParser';
import { parseShellTokens } from '../launch/LinuxRunnerCommand';
import { isWindowsRuntimeForCustomLaunch } from '../launch/CustomRuntimeDetection';
import { getEffectiveCustomSettings } from '../settings/CustomSettingsService';
import {
    buildSteamLaunchOptions,
    SteamLaunchOptionsMode,
} from './steamLaunchOptions';

export interface ThirdPartyLaunchOptionsPreview {
    launchOptions: string;
    modLoaderArgs: string[];
    userArgs: string[];
    includeWineDllOverride: boolean;
    isWindowsRuntime: boolean;
    mode: SteamLaunchOptionsMode;
}

export async function buildThirdPartyLaunchOptionsPreview(
    game: Game,
    profile: Profile,
    settings: ManagerSettings,
    profileName: string,
    mode: SteamLaunchOptionsMode,
    existingLaunchOptions: string,
): Promise<ThirdPartyLaunchOptionsPreview | R2Error> {
    let runtime = false;
    try {
        const effective = getEffectiveCustomSettings(settings, profileName);
        runtime = await isWindowsRuntimeForCustomLaunch(game, settings, effective);
    } catch {
        runtime = false;
    }

    let modLoaderArgs: string[] = [];
    if (mode === 'modded') {
        try {
            const instructions = await GameInstructions.getInstructionsForGame(game, profile);
            const parsed = await CustomInstructionParser.parseList(
                instructions.moddedParameterList,
                game,
                profile,
                runtime,
            );
            if (parsed instanceof R2Error) {
                return parsed;
            }
            modLoaderArgs = parsed;
        } catch (error) {
            return R2Error.fromThrownValue(error, 'Failed to build mod loader arguments for Steam Launch Options');
        }
    }

    const userArgs = parseShellTokens(settings.getContext().gameSpecific.launchParameters ?? '');
    const includeWineDllOverride = mode === 'modded'
        && appWindow.getPlatform().toLowerCase() === 'linux'
        && runtime;
    const launchOptions = buildSteamLaunchOptions({
        existingLaunchOptions,
        mode,
        loaderArgs: modLoaderArgs,
        userArgs,
        includeWineDllOverride,
    });

    return {
        launchOptions,
        modLoaderArgs,
        userArgs,
        includeWineDllOverride,
        isWindowsRuntime: runtime,
        mode,
    };
}
