import { BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { detectLinuxRunners, LinuxRunnerInfo, RunnerDetectionFs } from '../launch/LinuxRunners';

export interface RunnerDetectionResult {
    ok: boolean;
    runners: LinuxRunnerInfo[];
    reason?: string;
}

let browserWindow: BrowserWindow | null = null;
let hooked = false;

const nodeRunnerFs: RunnerDetectionFs = {
    exists: async (filePath: string) => {
        try {
            await fsp.access(filePath, fs.constants.F_OK);
            return true;
        } catch {
            return false;
        }
    },
    isExecutable: async (filePath: string) => {
        try {
            const stat = await fsp.stat(filePath);
            if (!stat.isFile()) {
                return false;
            }
            await fsp.access(filePath, fs.constants.X_OK);
            return true;
        } catch {
            return false;
        }
    },
    readdir: async (directory: string) => {
        return await fsp.readdir(directory);
    },
    realpath: async (filePath: string) => {
        return await fsp.realpath(filePath);
    },
};

export async function detectLinuxRunnersForRenderer(steamDirectory?: string | null): Promise<RunnerDetectionResult> {
    if (process.platform !== 'linux') {
        return { ok: true, runners: [] };
    }
    try {
        const runners = await detectLinuxRunners(nodeRunnerFs, {
            homeDir: os.homedir(),
            pathEnv: process.env.PATH ?? '',
            steamDirectory: typeof steamDirectory === 'string' ? steamDirectory : null,
            flatpakId: process.env.FLATPAK_ID ?? null,
        });
        return { ok: true, runners };
    } catch (error: any) {
        return {
            ok: false,
            runners: [],
            reason: typeof error?.message === 'string' ? error.message : String(error),
        };
    }
}

export function hookCustomRunnersIpc(window: BrowserWindow): void {
    browserWindow = window;
    if (hooked) {
        return;
    }
    hooked = true;

    ipcMain.handle('custom:runners:detect', async (_event, options?: { steamDirectory?: string | null }) => {
        return await detectLinuxRunnersForRenderer(options?.steamDirectory ?? null);
    });
}
