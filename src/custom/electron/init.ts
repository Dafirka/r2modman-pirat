import { BrowserWindow } from 'electron';
import { hookCustomUpdaterIpc } from './updater';
import { hookCustomLaunchIpc } from './launch';
import { hookCustomSteamIpc } from './steamShortcuts';
import { hookCustomRunnersIpc } from './linuxRunners';

export function hookCustomIpc(browserWindow: BrowserWindow): void {
    hookCustomUpdaterIpc(browserWindow);
    hookCustomLaunchIpc(browserWindow);
    hookCustomSteamIpc(browserWindow);
    hookCustomRunnersIpc(browserWindow);
}
