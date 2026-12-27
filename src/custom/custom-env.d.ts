export {};

export interface CustomUpdateCheckResult {
    currentVersion: string;
    latestVersion: string | null;
    tagName: string | null;
    available: boolean;
    releaseUrl: string;
    assetName: string | null;
    latestPublishedAt: string | null;
}

export interface CustomUpdateDownloadResult {
    status: 'ready' | 'up-to-date' | 'unsupported' | 'error';
    version?: string;
    releaseUrl?: string;
    reason?: string;
    message?: string;
}

export interface CustomUpdateProgress {
    stage: 'downloading' | 'ready';
    version: string;
    percent: number | null;
}

export interface CustomSpawnLaunchRequest {
    command: string;
    args: string[];
    cwd: string;
    env?: Record<string, string>;
}

export interface CustomLinuxRunnerInfo {
    id: string;
    type: 'wine' | 'umu-run' | 'proton' | 'custom';
    name: string;
    executablePath: string;
    steamRoot?: string;
    isFlatpakSteam?: boolean;
}

declare global {
    interface Window {
        custom: {
            updater: {
                check: (force?: boolean) => Promise<CustomUpdateCheckResult>;
                download: () => Promise<CustomUpdateDownloadResult>;
                restartAndInstall: () => Promise<{ ok: boolean; message?: string }>;
                preparedState: () => Promise<{ ready: boolean; version?: string; releaseUrl?: string }>;
                setProgressListener: (listener: (payload: CustomUpdateProgress) => void) => void;
                clearProgressListener: () => void;
            };
            launch: {
                spawn: (request: CustomSpawnLaunchRequest) => Promise<{ ok: boolean; pid?: number; error?: string }>;
                openSteamUrl: (url: string) => Promise<{
                    ok: boolean;
                    strategy?: string;
                    error?: string;
                    attempts?: string[];
                }>;
            };
            steam: {
                listShortcuts: (steamDirectory?: string | null) => Promise<{
                    ok: boolean;
                    shortcuts: Array<{
                        shortcutId: string;
                        appId: string;
                        gameId: string;
                        name: string;
                        exe: string;
                        startDir: string;
                        launchOptions: string;
                        hidden: boolean;
                    }>;
                    sourcePath?: string;
                    steamDirectory?: string;
                    reason?: string;
                }>;
                applyLaunchOptions: (request: {
                    steamDirectory?: string | null;
                    selector: {
                        shortcutId?: string;
                        gameId?: string;
                        appId?: string;
                    };
                    launchOptions: string;
                }) => Promise<{
                    ok: boolean;
                    sourcePath?: string;
                    backupPath?: string;
                    steamRunning?: boolean;
                    reason?: string;
                }>;
            };
            runners: {
                detect: (options?: { steamDirectory?: string | null }) => Promise<{
                    ok: boolean;
                    runners: CustomLinuxRunnerInfo[];
                    reason?: string;
                }>;
            };
            app: {
                getVersion: () => Promise<string>;
            };
        };
    }
}
