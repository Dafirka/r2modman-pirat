import { BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as vdf from '@node-steam/vdf';
import { parseShortcutsVdfBuffer, SteamShortcutEntry } from '../steam/shortcutsVdf';

export interface ListShortcutsResult {
    ok: boolean;
    shortcuts: SteamShortcutEntry[];
    sourcePath?: string;
    steamDirectory?: string;
    reason?: string;
}

let browserWindow: BrowserWindow | null = null;
let hooked = false;

function candidateSteamDirectories(providedDirectory?: string | null): string[] {
    const candidates: string[] = [];
    if (typeof providedDirectory === 'string' && providedDirectory.trim().length > 0) {
        candidates.push(path.resolve(providedDirectory.trim()));
    }

    const home = os.homedir();
    if (process.platform === 'win32') {
        const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
        const programFiles = process.env.PROGRAMFILES ?? 'C:\\Program Files';
        candidates.push(path.join(programFilesX86, 'Steam'));
        candidates.push(path.join(programFiles, 'Steam'));
        if (process.env.LOCALAPPDATA) {
            candidates.push(path.join(process.env.LOCALAPPDATA, 'Steam'));
        }
    } else if (process.platform === 'linux') {
        candidates.push(
            path.join(home, '.local', 'share', 'Steam'),
            path.join(home, '.steam', 'steam'),
            path.join(home, '.steam', 'root'),
            path.join(home, '.steam'),
            path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
            path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'steam'),
            path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'root'),
        );
    } else if (process.platform === 'darwin') {
        candidates.push(path.join(home, 'Library', 'Application Support', 'Steam'));
    }

    return candidates;
}

function looksLikeSteamBase(directory: string): boolean {
    try {
        if (!fs.existsSync(directory)) {
            return false;
        }
        return fs.existsSync(path.join(directory, 'config'))
            || fs.existsSync(path.join(directory, 'userdata'))
            || fs.existsSync(path.join(directory, 'steamapps'));
    } catch {
        return false;
    }
}

function findSteamBase(providedDirectory?: string | null): string | null {
    for (const candidate of candidateSteamDirectories(providedDirectory)) {
        const normalized = candidate.length > 0 ? candidate : null;
        if (normalized === null) {
            continue;
        }
        const real = fs.existsSync(normalized) ? fs.realpathSync(normalized) : normalized;
        if (looksLikeSteamBase(real)) {
            return real;
        }
        for (const nested of ['steam', 'root']) {
            const nestedPath = path.join(real, nested);
            if (looksLikeSteamBase(nestedPath)) {
                return fs.realpathSync(nestedPath);
            }
        }
    }
    return null;
}

function findAccountIdFromLoginUsers(steamBase: string): string | null {
    try {
        const loginUsersPath = path.join(steamBase, 'config', 'loginusers.vdf');
        if (!fs.existsSync(loginUsersPath)) {
            return null;
        }
        const content = fs.readFileSync(loginUsersPath, 'utf8');
        const parsed: any = vdf.parse(content);
        const users = parsed?.users;
        if (!users || typeof users !== 'object') {
            return null;
        }
        let fallbackId: string | null = null;
        for (const [steamId64, rawUser] of Object.entries(users)) {
            if (!rawUser || typeof rawUser !== 'object') {
                continue;
            }
            const user = rawUser as Record<string, any>;
            const mostRecent = Number(user.MostRecent ?? user.mostrecent ?? 0);
            if (fallbackId === null) {
                fallbackId = steamId64;
            }
            if (mostRecent === 1) {
                return (BigInt(steamId64) & BigInt(0xFFFFFFFF)).toString();
            }
        }
        if (fallbackId !== null && /^\d+$/.test(fallbackId)) {
            return (BigInt(fallbackId) & BigInt(0xFFFFFFFF)).toString();
        }
    } catch {
        // Fall through to scanning userdata directories.
    }
    return null;
}

async function findShortcutsPath(steamBase: string): Promise<string | null> {
    const accountId = findAccountIdFromLoginUsers(steamBase);
    if (accountId !== null) {
        const preferred = path.join(steamBase, 'userdata', accountId, 'config', 'shortcuts.vdf');
        if (fs.existsSync(preferred)) {
            return preferred;
        }
    }

    const userdataRoot = path.join(steamBase, 'userdata');
    let entries: string[] = [];
    try {
        entries = await fsp.readdir(userdataRoot);
    } catch {
        return null;
    }

    let newest: { path: string; mtime: number } | null = null;
    for (const entry of entries) {
        if (!/^\d+$/.test(entry)) {
            continue;
        }
        const candidate = path.join(userdataRoot, entry, 'config', 'shortcuts.vdf');
        try {
            const stat = await fsp.stat(candidate);
            if (stat.isFile() && (newest === null || stat.mtimeMs > newest.mtime)) {
                newest = { path: candidate, mtime: stat.mtimeMs };
            }
        } catch {
            // Missing shortcuts for this account; ignore.
        }
    }
    return newest?.path ?? null;
}

async function listShortcuts(providedDirectory?: string | null): Promise<ListShortcutsResult> {
    const steamBase = findSteamBase(providedDirectory);
    if (steamBase === null) {
        return {
            ok: false,
            shortcuts: [],
            reason: 'Steam directory not found',
        };
    }

    const shortcutsPath = await findShortcutsPath(steamBase);
    if (shortcutsPath === null) {
        return {
            ok: false,
            shortcuts: [],
            steamDirectory: steamBase,
            reason: 'shortcuts.vdf not found',
        };
    }

    try {
        const buffer = await fsp.readFile(shortcutsPath);
        if (buffer.length === 0) {
            return {
                ok: false,
                shortcuts: [],
                sourcePath: shortcutsPath,
                steamDirectory: steamBase,
                reason: 'shortcuts.vdf is empty',
            };
        }
        const shortcuts = parseShortcutsVdfBuffer(buffer);
        return {
            ok: true,
            shortcuts,
            sourcePath: shortcutsPath,
            steamDirectory: steamBase,
        };
    } catch (error: any) {
        return {
            ok: false,
            shortcuts: [],
            sourcePath: shortcutsPath,
            steamDirectory: steamBase,
            reason: typeof error?.message === 'string' ? error.message : String(error),
        };
    }
}

export function hookCustomSteamIpc(window: BrowserWindow): void {
    browserWindow = window;
    if (hooked) {
        return;
    }
    hooked = true;

    ipcMain.handle('custom:steam:listShortcuts', async (_event, steamDirectory?: string | null) => {
        return await listShortcuts(steamDirectory);
    });
}
