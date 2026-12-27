export const APPIMAGE_ENV_KEYS = [
    'LD_LIBRARY_PATH',
    'LD_PRELOAD',
    'LD_AUDIT',
    'APPDIR',
    'APPIMAGE',
    'APPIMAGE_EXTRACT_AND_RUN',
    'OWD',
    'ARGV0',
    'CHROME_WRAPPER',
    'ELECTRON_RUN_AS_NODE',
] as const;

export interface SteamLaunchProbe {
    url: string;
    steamExecutablePaths: string[];
    flatpakExecutablePath?: string | null;
    flatpakSteamInstalled: boolean;
    xdgOpenPath?: string | null;
    hasSteamSchemeHandler: boolean;
}

export type SteamLaunchStrategy =
    | { kind: 'steam'; command: string; args: string[] }
    | { kind: 'flatpak'; command: string; args: string[] }
    | { kind: 'xdg-open'; command: string; args: string[] }
    | { kind: 'shell'; command: null; args: [string] };

export interface SteamLaunchAttemptFailure {
    strategy: string;
    reason: string;
}

const APPIMAGE_ENV_KEY_SET = new Set<string>(APPIMAGE_ENV_KEYS);

/**
 * Removes AppImage/Electron wrapper variables that often break xdg-open and
 * external Steam clients when a manager started from AppImage spawns them.
 * The returned object is a copy; the caller's environment is not mutated.
 */
export function sanitizeExternalEnv(env: Record<string, string | undefined>): Record<string, string> {
    const sanitized: Record<string, string> = {};
    const appDir = typeof env.APPDIR === 'string' ? env.APPDIR.replace(/\/+$/, '') : '';
    for (const [key, value] of Object.entries(env)) {
        if (typeof value !== 'string') {
            continue;
        }
        if (APPIMAGE_ENV_KEY_SET.has(key)) {
            continue;
        }
        if (key === 'PATH' && appDir.length > 0) {
            const filtered = value
                .split(':')
                .filter(entry => entry.length > 0 && entry !== appDir && !entry.startsWith(`${appDir}/`));
            sanitized[key] = filtered.join(':');
            continue;
        }
        sanitized[key] = value;
    }
    return sanitized;
}

export function buildSteamLaunchStrategies(probe: SteamLaunchProbe): SteamLaunchStrategy[] {
    const strategies: SteamLaunchStrategy[] = [];

    const seenSteamPaths = new Set<string>();
    for (const steamPath of probe.steamExecutablePaths) {
        if (!steamPath || seenSteamPaths.has(steamPath)) {
            continue;
        }
        seenSteamPaths.add(steamPath);
        strategies.push({
            kind: 'steam',
            command: steamPath,
            args: [probe.url],
        });
    }

    if (probe.flatpakExecutablePath && probe.flatpakSteamInstalled) {
        strategies.push({
            kind: 'flatpak',
            command: probe.flatpakExecutablePath,
            args: ['run', 'com.valvesoftware.Steam', probe.url],
        });
    }

    if (probe.xdgOpenPath && probe.hasSteamSchemeHandler) {
        strategies.push({
            kind: 'xdg-open',
            command: probe.xdgOpenPath,
            args: [probe.url],
        });
    }

    strategies.push({
        kind: 'shell',
        command: null,
        args: [probe.url],
    });

    return strategies;
}

export function describeSteamLaunchStrategy(strategy: SteamLaunchStrategy): string {
    switch (strategy.kind) {
        case 'steam':
            return `steam (${strategy.command})`;
        case 'flatpak':
            return `flatpak (${strategy.command} run com.valvesoftware.Steam)`;
        case 'xdg-open':
            return `xdg-open (${strategy.command})`;
        case 'shell':
            return 'shell.openExternal';
    }
}

export function formatSteamLaunchFailures(url: string, failures: SteamLaunchAttemptFailure[]): string {
    if (failures.length === 0) {
        return `No Steam launch method was available for ${url}`;
    }
    return failures
        .map(failure => `${failure.strategy}: ${failure.reason}`)
        .join('; ');
}

export function isSteamProcessName(processName: string): boolean {
    const normalized = processName.trim().toLowerCase();
    return normalized === 'steam'
        || normalized === 'steam.sh'
        || normalized === 'steam.exe'
        || normalized.startsWith('steamwebhelper');
}
