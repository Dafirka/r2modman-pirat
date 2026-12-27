import { ipcRenderer } from 'electron/renderer';

let updateProgressListener: ((payload: any) => void) | null = null;

ipcRenderer.on('custom:updater:progress', (_event, payload) => {
    if (updateProgressListener) {
        updateProgressListener(payload);
    }
});

export const customBridge = {
    updater: {
        check: (force = false) => ipcRenderer.invoke('custom:updater:check', force),
        download: () => ipcRenderer.invoke('custom:updater:download'),
        restartAndInstall: () => ipcRenderer.invoke('custom:updater:restartAndInstall'),
        preparedState: () => ipcRenderer.invoke('custom:updater:preparedState'),
        setProgressListener: (listener: (payload: any) => void) => {
            updateProgressListener = listener;
        },
        clearProgressListener: () => {
            updateProgressListener = null;
        },
    },
    launch: {
        spawn: (request: any) => ipcRenderer.invoke('custom:launch:spawn', request),
        openSteamUrl: (url: string) => ipcRenderer.invoke('custom:launch:openSteamUrl', url),
    },
    steam: {
        listShortcuts: (steamDirectory?: string | null) =>
            ipcRenderer.invoke('custom:steam:listShortcuts', steamDirectory ?? null),
        applyLaunchOptions: (request: any) =>
            ipcRenderer.invoke('custom:steam:applyLaunchOptions', request),
    },
    runners: {
        detect: (options?: { steamDirectory?: string | null }) =>
            ipcRenderer.invoke('custom:runners:detect', options ?? {}),
    },
    app: {
        getVersion: () => ipcRenderer.invoke('custom:app:getVersion'),
    },
};
