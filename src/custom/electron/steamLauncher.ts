import { shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { isValidSteamRunUrl } from '../steam/steamIds';
import {
    APPIMAGE_ENV_KEYS,
    buildSteamLaunchStrategies,
    describeSteamLaunchStrategy,
    formatSteamLaunchFailures,
    sanitizeExternalEnv,
    SteamLaunchAttemptFailure,
    SteamLaunchStrategy,
} from '../steam/steamLaunch';

export interface OpenSteamLaunchResult {
    ok: boolean;
    strategy?: string;
    error?: string;
    attempts?: string[];
}

const STRATEGY_TIMEOUT_MS = 2000;
const MAX_CAPTURED_OUTPUT = 8192;

function getSanitizedEnv(): Record<string, string> {
    return sanitizeExternalEnv(process.env as Record<string, string | undefined>);
}

function isExecutableFile(candidate: string): boolean {
    try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) {
            return false;
        }
        fs.accessSync(candidate, fs.constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

function findExecutableInPath(name: string, env: Record<string, string>): string | null {
    for (const dir of (env.PATH ?? '').split(':')) {
        const trimmed = dir.trim();
        if (trimmed.length === 0) {
            continue;
        }
        const candidate = path.join(trimmed, name);
        if (isExecutableFile(candidate)) {
            return candidate;
        }
    }
    return null;
}

function uniqueExistingExecutables(candidates: string[]): string[] {
    const result: string[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
        if (!candidate || !isExecutableFile(candidate)) {
            continue;
        }
        let normalized = candidate;
        try {
            normalized = fs.realpathSync(candidate);
        } catch {
            // Keep the original path.
        }
        if (seen.has(normalized)) {
            continue;
        }
        seen.add(normalized);
        result.push(candidate);
    }
    return result;
}

function findSteamExecutables(env: Record<string, string>): string[] {
    const home = os.homedir();
    const pathSteam = findExecutableInPath('steam', env);
    return uniqueExistingExecutables([
        ...(pathSteam ? [pathSteam] : []),
        '/usr/bin/steam',
        '/usr/games/steam',
        '/usr/local/bin/steam',
        path.join(home, '.local', 'share', 'Steam', 'steam.sh'),
        path.join(home, '.steam', 'steam', 'steam.sh'),
        path.join(home, '.steam', 'root', 'steam.sh'),
    ]);
}

function findFlatpak(env: Record<string, string>): { executable: string | null; steamInstalled: boolean } {
    const executable = findExecutableInPath('flatpak', env)
        ?? ['/usr/bin/flatpak', '/usr/local/bin/flatpak', '/var/lib/flatpak/exports/bin/flatpak']
            .find(candidate => isExecutableFile(candidate))
        ?? null;
    if (executable === null) {
        return { executable: null, steamInstalled: false };
    }

    const home = os.homedir();
    const appDirs = [
        path.join(home, '.local', 'share', 'flatpak', 'app', 'com.valvesoftware.Steam'),
        '/var/lib/flatpak/app/com.valvesoftware.Steam',
    ];
    if (appDirs.some(dir => fs.existsSync(dir))) {
        return { executable, steamInstalled: true };
    }

    try {
        const info = spawnSync(executable, ['info', 'com.valvesoftware.Steam'], {
            env: env as NodeJS.ProcessEnv,
            encoding: 'utf8',
            timeout: 1500,
        });
        return { executable, steamInstalled: info.status === 0 };
    } catch {
        return { executable, steamInstalled: false };
    }
}

function hasSteamSchemeHandler(env: Record<string, string>): boolean {
    const xdgMime = findExecutableInPath('xdg-mime', env) ?? (isExecutableFile('/usr/bin/xdg-mime') ? '/usr/bin/xdg-mime' : null);
    if (xdgMime !== null) {
        try {
            const result = spawnSync(xdgMime, ['query', 'default', 'x-scheme-handler/steam'], {
                env: env as NodeJS.ProcessEnv,
                encoding: 'utf8',
                timeout: 1500,
            });
            if (result.status === 0 && typeof result.stdout === 'string' && result.stdout.trim().length > 0) {
                return true;
            }
        } catch {
            // Try gio below.
        }
    }

    const gio = findExecutableInPath('gio', env) ?? (isExecutableFile('/usr/bin/gio') ? '/usr/bin/gio' : null);
    if (gio !== null) {
        try {
            const result = spawnSync(gio, ['mime', 'x-scheme-handler/steam'], {
                env: env as NodeJS.ProcessEnv,
                encoding: 'utf8',
                timeout: 1500,
            });
            const output = typeof result.stdout === 'string' ? result.stdout : '';
            if (result.status === 0 && /Default application/i.test(output) && !/No default/i.test(output)) {
                return true;
            }
        } catch {
            // No registered Steam URL handler was detected.
        }
    }
    return false;
}

function truncateOutput(value: string): string {
    const trimmed = value.trim();
    if (trimmed.length <= 500) {
        return trimmed;
    }
    return `${trimmed.slice(0, 500)}…`;
}

function runCommandStrategy(
    strategy: Exclude<SteamLaunchStrategy, { kind: 'shell' }>,
    env: Record<string, string>,
): Promise<{ ok: boolean; reason?: string }> {
    return new Promise((resolve) => {
        let settled = false;
        let stderr = '';
        let stdout = '';
        let timer: NodeJS.Timeout | null = null;

        const finish = (result: { ok: boolean; reason?: string }) => {
            if (settled) {
                return;
            }
            settled = true;
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            resolve(result);
        };

        let child: ChildProcess;
        try {
            child = spawn(strategy.command, strategy.args, {
                env: env as NodeJS.ProcessEnv,
                detached: true,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: false,
            });
        } catch (error: any) {
            finish({ ok: false, reason: typeof error?.message === 'string' ? error.message : String(error) });
            return;
        }

        child.stderr?.on('data', (chunk: Buffer) => {
            if (stderr.length < MAX_CAPTURED_OUTPUT) {
                stderr += chunk.toString();
            }
        });
        child.stdout?.on('data', (chunk: Buffer) => {
            if (stdout.length < MAX_CAPTURED_OUTPUT) {
                stdout += chunk.toString();
            }
        });
        child.once('error', (error: Error) => {
            finish({ ok: false, reason: error.message });
        });
        child.once('exit', (code: number | null, signal: NodeJS.Signals | null) => {
            if (code === 0) {
                finish({ ok: true });
                return;
            }
            const details = truncateOutput(stderr || stdout);
            const reason = signal !== null
                ? `terminated by signal ${signal}${details ? `: ${details}` : ''}`
                : `exit code ${code ?? 'unknown'}${details ? `: ${details}` : ''}`;
            finish({ ok: false, reason });
        });

        timer = setTimeout(() => {
            if (settled) {
                return;
            }
            // The client is still running after the hand-off, which is a success.
            child.unref();
            child.stdout?.destroy();
            child.stderr?.destroy();
            finish({ ok: true });
        }, STRATEGY_TIMEOUT_MS);
    });
}

async function runShellFallback(url: string, sanitizedEnv: Record<string, string>): Promise<{ ok: boolean; reason?: string }> {
    const savedKeys = new Map<string, { present: boolean; value: string | undefined }>();
    const appImageKeys = new Set<string>(APPIMAGE_ENV_KEYS);
    const originalPath = process.env.PATH;

    for (const key of appImageKeys) {
        savedKeys.set(key, {
            present: Object.prototype.hasOwnProperty.call(process.env, key),
            value: process.env[key],
        });
        delete process.env[key];
    }
    if (typeof sanitizedEnv.PATH === 'string' && sanitizedEnv.PATH !== originalPath) {
        savedKeys.set('PATH', { present: true, value: originalPath });
        process.env.PATH = sanitizedEnv.PATH;
    }

    try {
        await shell.openExternal(url);
        return { ok: true };
    } catch (error: any) {
        return {
            ok: false,
            reason: typeof error?.message === 'string' ? error.message : String(error),
        };
    } finally {
        for (const [key, saved] of savedKeys.entries()) {
            if (saved.present && saved.value !== undefined) {
                process.env[key] = saved.value;
            } else {
                delete process.env[key];
            }
        }
    }
}

export async function launchSteamViaUrl(url: string): Promise<OpenSteamLaunchResult> {
    if (!isValidSteamRunUrl(url)) {
        return { ok: false, error: `Invalid Steam URL: ${url}`, attempts: [] };
    }

    const env = getSanitizedEnv();
    const steamPaths = findSteamExecutables(env);
    const flatpak = findFlatpak(env);
    const xdgOpen = findExecutableInPath('xdg-open', env)
        ?? (isExecutableFile('/usr/bin/xdg-open') ? '/usr/bin/xdg-open' : null);
    const hasHandler = hasSteamSchemeHandler(env);

    const strategies = buildSteamLaunchStrategies({
        url,
        steamExecutablePaths: steamPaths,
        flatpakExecutablePath: flatpak.executable,
        flatpakSteamInstalled: flatpak.steamInstalled,
        xdgOpenPath: xdgOpen,
        hasSteamSchemeHandler: hasHandler,
    });

    console.info(
        `[custom-steam-launch] Opening ${url}; steam=${steamPaths.join(',') || 'none'}; `
        + `flatpak=${flatpak.executable && flatpak.steamInstalled ? flatpak.executable : 'none'}; `
        + `xdg-open=${xdgOpen && hasHandler ? xdgOpen : 'unavailable'}`,
    );

    const failures: SteamLaunchAttemptFailure[] = [];
    for (const strategy of strategies) {
        const label = describeSteamLaunchStrategy(strategy);
        const result = strategy.kind === 'shell'
            ? await runShellFallback(url, env)
            : await runCommandStrategy(strategy, env);
        if (result.ok) {
            console.info(`[custom-steam-launch] Opened ${url} via ${label}`);
            return { ok: true, strategy: label };
        }
        const reason = result.reason ?? 'unknown error';
        failures.push({ strategy: label, reason });
        console.warn(`[custom-steam-launch] ${label} failed for ${url}: ${reason}`);
    }

    const error = formatSteamLaunchFailures(url, failures);
    console.error(`[custom-steam-launch] ${error}`);
    return {
        ok: false,
        error,
        attempts: failures.map(failure => `${failure.strategy}: ${failure.reason}`),
    };
}
