import { app, BrowserWindow, ipcMain, shell } from 'electron';
import path from 'node:path';
import { spawn } from 'node:child_process';

export interface SpawnLaunchRequest {
    command: string;
    args: string[];
    cwd: string;
    env?: Record<string, string>;
}

export interface SpawnLaunchResult {
    ok: boolean;
    pid?: number;
    error?: string;
}

let browserWindow: BrowserWindow | null = null;
let hooked = false;

async function spawnGameProcess(request: SpawnLaunchRequest): Promise<SpawnLaunchResult> {
    if (!request || typeof request.command !== 'string' || request.command.trim().length === 0) {
        return { ok: false, error: 'Executable path is empty' };
    }
    if (!Array.isArray(request.args) || request.args.some(arg => typeof arg !== 'string')) {
        return { ok: false, error: 'Invalid launch arguments' };
    }
    if (typeof request.cwd !== 'string' || request.cwd.length === 0) {
        return { ok: false, error: 'Working directory is empty' };
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    if (request.env && typeof request.env === 'object') {
        for (const [key, value] of Object.entries(request.env)) {
            if (typeof value === 'string') {
                env[key] = value;
            }
        }
    }

    try {
        return await new Promise<SpawnLaunchResult>((resolve) => {
            const child = spawn(request.command, request.args, {
                cwd: path.resolve(request.cwd),
                env,
                detached: true,
                stdio: 'ignore',
                windowsHide: false,
            });
            let settled = false;
            child.once('error', (error) => {
                if (!settled) {
                    settled = true;
                    resolve({ ok: false, error: error.message });
                }
            });
            child.once('spawn', () => {
                if (!settled) {
                    settled = true;
                    const pid = child.pid;
                    child.unref();
                    resolve(pid !== undefined ? { ok: true, pid } : { ok: true });
                }
            });
        });
    } catch (error: any) {
        return { ok: false, error: typeof error?.message === 'string' ? error.message : String(error) };
    }
}

export function hookCustomLaunchIpc(window: BrowserWindow): void {
    browserWindow = window;
    if (hooked) {
        return;
    }
    hooked = true;

    ipcMain.handle('custom:launch:spawn', async (_event, request: SpawnLaunchRequest) => {
        return await spawnGameProcess(request);
    });

    ipcMain.handle('custom:launch:openSteamUrl', async (_event, url: string) => {
        if (typeof url !== 'string' || !/^steam:\/\/(rungameid|run)\//i.test(url)) {
            return { ok: false, error: 'Invalid Steam URL' };
        }
        try {
            await shell.openExternal(url);
            return { ok: true };
        } catch (error: any) {
            return { ok: false, error: typeof error?.message === 'string' ? error.message : String(error) };
        }
    });

    ipcMain.handle('custom:app:getVersion', async () => {
        try {
            return app.getVersion();
        } catch {
            return '0.0.0';
        }
    });
}
