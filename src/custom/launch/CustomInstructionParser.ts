import Game from '../../model/game/Game';
import Profile from '../../model/Profile';
import R2Error from '../../model/errors/R2Error';
import FsProvider from '../../providers/generic/file/FsProvider';
import path from '../../providers/node/path/path';
import appWindow from '../../providers/node/app/app_window';
import { DynamicGameInstruction } from '../../r2mm/launching/instructions/DynamicGameInstruction';

/**
 * Custom copy of the dynamic game instruction resolution used by direct
 * (No Steam) launches. It intentionally never asks Steam for Proton status
 * or manifest paths.
 */
export class CustomInstructionParser {

    public static async parseList(
        launchStrings: string[],
        game: Game,
        profile: Profile,
        isProton: boolean,
    ): Promise<string[] | R2Error> {
        const result: string[] = [];
        for (const launchString of launchStrings) {
            let resolved = launchString;
            const matches = launchString.matchAll(/@[a-zA-Z0-9]+/g);
            for (const match of matches) {
                const token = match[0];
                const replacement = await this.resolveToken(token, game, profile, isProton);
                if (replacement instanceof R2Error) {
                    return replacement;
                }
                resolved = resolved.replaceAll(token, replacement);
            }
            result.push(resolved);
        }
        return result;
    }

    private static async resolveToken(
        token: string,
        game: Game,
        profile: Profile,
        isProton: boolean,
    ): Promise<string | R2Error> {
        switch (token) {
            case DynamicGameInstruction.PROFILE_DIRECTORY:
                return profile.getProfilePath();
            case DynamicGameInstruction.PROFILE_NAME:
                return profile.getProfileName();
            case DynamicGameInstruction.NORTHSTAR_DIRECTORY:
                return profile.joinToProfilePath('R2Northstar');
            case DynamicGameInstruction.GDWEAVE_FOLDER:
                return profile.joinToProfilePath('GDWeave');
            case DynamicGameInstruction.GDPATCH_FOLDER:
                return profile.joinToProfilePath('GDPatch');
            case DynamicGameInstruction.BEPINEX_PRELOADER_PATH:
                return await this.bepInExPreloaderPath(profile, false, isProton);
            case DynamicGameInstruction.BEPINEX_RENDERER_PRELOADER_PATH:
                return await this.bepInExPreloaderPath(profile, true, isProton);
            case DynamicGameInstruction.BEPINEX_CORLIBS:
                try {
                    return await FsProvider.instance.realpath(profile.joinToProfilePath('unstripped_corlib'));
                } catch (e) {
                    const err = e as Error;
                    return new R2Error(
                        'Unable to resolve Corelibs folder',
                        `"unstripped_corlib" folder failed. Reason: ${err.message}`,
                        null,
                    );
                }
            case DynamicGameInstruction.UMM_PRELOADER_PATH:
                return await this.ummPreloaderPath(profile, isProton);
            default:
                return token;
        }
    }

    private static async bepInExPreloaderPath(
        profile: Profile,
        renderer: boolean,
        isProton: boolean,
    ): Promise<string | R2Error> {
        try {
            const corePath = renderer
                ? profile.joinToProfilePath('Renderer', 'BepInEx', 'core')
                : profile.joinToProfilePath('BepInEx', 'core');

            const readPath = appWindow.getPlatform().toLowerCase() === 'linux'
                ? await FsProvider.instance.realpath(corePath)
                : corePath;
            const entries = await FsProvider.instance.readdir(readPath);
            const preloader = entries.find(entry => [
                'BepInEx.Unity.Mono.Preloader.dll',
                'BepInEx.Unity.IL2CPP.dll',
                'BepInEx.Preloader.dll',
                'BepInEx.IL2CPP.dll',
                'BepInEx.NET.CoreCLR.dll',
            ].includes(entry));
            if (!preloader) {
                throw new Error('Preloader dll was not found');
            }
            const fullPath = path.join(readPath, preloader);
            if (appWindow.getPlatform().toLowerCase() === 'linux' && isProton) {
                return `Z:${fullPath}`;
            }
            return fullPath;
        } catch (e) {
            if (renderer) {
                return '';
            }
            const err = e as Error;
            return new R2Error(
                'Failed to find preloader dll',
                err.message,
                'BepInEx may not be installed correctly. Further help may be required.',
            );
        }
    }

    private static async ummPreloaderPath(profile: Profile, isProton: boolean): Promise<string | R2Error> {
        try {
            if (appWindow.getPlatform().toLowerCase() === 'linux') {
                const ummPath = await FsProvider.instance.realpath(profile.joinToProfilePath('UMM', 'Core', 'UnityModManager.dll'));
                return isProton ? `Z:${ummPath}` : ummPath;
            }
            return profile.joinToProfilePath('UMM', 'Core', 'UnityModManager.dll');
        } catch (e) {
            const err = e as Error;
            return new R2Error('Failed to find UMM preloader dll', err.message, null);
        }
    }
}
