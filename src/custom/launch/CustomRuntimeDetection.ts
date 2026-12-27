import Game from '../../model/game/Game';
import ManagerSettings from '../../r2mm/manager/ManagerSettings';
import { EffectiveCustomLaunchSettings } from '../settings/CustomLaunchSettings';
import { LaunchType } from '../../model/real_enums/launch/LaunchType';
import appWindow from '../../providers/node/app/app_window';
import FsProvider from '../../providers/generic/file/FsProvider';
import { classifyRunnerExecutable } from './LinuxRunners';
import path from '../../providers/node/path/path';

export async function isWindowsRuntimeForCustomLaunch(
    game: Game,
    settings: ManagerSettings,
    effective: EffectiveCustomLaunchSettings,
): Promise<boolean> {
    if (appWindow.getPlatform().toLowerCase() !== 'linux') {
        return false;
    }
    const wrapperLower = effective.wrapperCommand.toLowerCase();
    const wrapperType = effective.wrapperCommand.trim().length > 0
        ? classifyRunnerExecutable(effective.wrapperCommand.trim().split(/\s+/)[0]!)
        : 'custom';
    if (wrapperType === 'wine' || wrapperType === 'umu-run' || wrapperType === 'proton') {
        return true;
    }
    if (wrapperLower.includes('wine') || wrapperLower.includes('proton') || wrapperLower.includes('umu-run')) {
        return true;
    }
    if (effective.executablePath.toLowerCase().endsWith('.exe')) {
        return true;
    }

    let directory = '';
    const stored = settings.getContext().gameSpecific.gameDirectory;
    if (typeof stored === 'string' && stored.trim().length > 0) {
        directory = path.resolve(stored);
    } else if (effective.executablePath.trim().length > 0) {
        directory = path.dirname(path.resolve(effective.executablePath.trim()));
    }
    if (directory.length > 0 && await FsProvider.instance.exists(directory)) {
        try {
            const entries = await FsProvider.instance.readdir(directory);
            if (entries.some(entry => entry.toLowerCase().endsWith('.exe'))) {
                return true;
            }
        } catch {
            // Ignore read errors and fall back to explicit launch type below.
        }
    }
    const explicitLaunchType = settings.getLaunchType();
    if (explicitLaunchType === LaunchType.PROTON) {
        return true;
    }
    if (explicitLaunchType === LaunchType.NATIVE) {
        return false;
    }
    return false;
}
