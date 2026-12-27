export type LinuxRunnerType = 'wine' | 'umu-run' | 'proton' | 'custom';

export interface LinuxRunnerInfo {
    id: string;
    type: LinuxRunnerType;
    name: string;
    executablePath: string;
    steamRoot?: string;
    isFlatpakSteam?: boolean;
}

export interface RunnerDetectionFs {
    exists(path: string): Promise<boolean>;
    isExecutable(path: string): Promise<boolean>;
    readdir(path: string): Promise<string[]>;
    realpath(path: string): Promise<string>;
}

export interface RunnerDetectionOptions {
    homeDir: string;
    pathEnv: string;
    steamDirectory?: string | null;
    flatpakId?: string | null;
}

export function normalizePosixPath(value: string): string {
    const normalized = value.replace(/\\/g, '/').replace(/\/+/g, '/');
    if (normalized.length > 1 && normalized.endsWith('/')) {
        return normalized.slice(0, -1);
    }
    return normalized;
}

export function joinPosixPath(...parts: Array<string | null | undefined>): string {
    const filtered = parts
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .map(part => part.replace(/\\/g, '/'));
    if (filtered.length === 0) {
        return '';
    }
    const joined = normalizePosixPath(filtered.join('/'));
    return joined.length > 1 && joined.endsWith('/') ? joined.slice(0, -1) : joined;
}

export function basenamePosixPath(value: string): string {
    const normalized = normalizePosixPath(value);
    if (normalized === '/') {
        return '/';
    }
    const index = normalized.lastIndexOf('/');
    return index >= 0 ? normalized.slice(index + 1) : normalized;
}

export function dirnamePosixPath(value: string): string {
    const normalized = normalizePosixPath(value);
    const index = normalized.lastIndexOf('/');
    if (index < 0) {
        return '.';
    }
    if (index === 0) {
        return '/';
    }
    return normalized.slice(0, index);
}

export function isWindowsExecutablePath(executablePath: string): boolean {
    return executablePath.toLowerCase().endsWith('.exe');
}

export function classifyRunnerExecutable(executablePathOrName: string): LinuxRunnerType {
    const base = basenamePosixPath(executablePathOrName.trim()).toLowerCase();
    if (base === 'umu-run' || base.startsWith('umu-run')) {
        return 'umu-run';
    }
    if (base === 'proton' || base.includes('proton')) {
        return 'proton';
    }
    if (base === 'wine' || base.startsWith('wine')) {
        return 'wine';
    }
    return 'custom';
}

export function deriveProtonSteamRoot(protonPath: string): string | null {
    const normalized = normalizePosixPath(protonPath.trim());
    if (!normalized) {
        return null;
    }
    const markers = [
        '/steamapps/common/',
        '/steamapps/compatibilitytools.d/',
        '/compatibilitytools.d/',
    ];
    for (const marker of markers) {
        const index = normalized.indexOf(marker);
        if (index >= 0) {
            const root = normalized.slice(0, index);
            return root.length > 0 ? root : '/';
        }
    }
    return null;
}

export function getProtonRunnerLabel(protonPath: string): string {
    const parent = dirnamePosixPath(protonPath);
    const label = basenamePosixPath(parent);
    return label && label !== '.' && label !== '/' ? label : 'proton';
}

export function getStandardSteamRoots(homeDir: string): string[] {
    const home = normalizePosixPath(homeDir);
    return [
        joinPosixPath(home, '.local', 'share', 'Steam'),
        joinPosixPath(home, '.steam', 'steam'),
        joinPosixPath(home, '.steam', 'root'),
        joinPosixPath(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
        joinPosixPath(home, '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'steam'),
        joinPosixPath(home, '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'root'),
        '/usr/share/steam',
        '/usr/local/share/Steam',
    ];
}

function getStandardPathDirs(pathEnv: string): string[] {
    return pathEnv
        .split(':')
        .map(dir => dir.trim())
        .filter(dir => dir.length > 0);
}

async function safeExists(fs: RunnerDetectionFs, path: string): Promise<boolean> {
    try {
        return await fs.exists(path);
    } catch {
        return false;
    }
}

async function safeIsExecutable(fs: RunnerDetectionFs, path: string): Promise<boolean> {
    try {
        return await fs.isExecutable(path);
    } catch {
        return false;
    }
}

async function safeReaddir(fs: RunnerDetectionFs, path: string): Promise<string[]> {
    try {
        return await fs.readdir(path);
    } catch {
        return [];
    }
}

async function safeRealpath(fs: RunnerDetectionFs, path: string): Promise<string> {
    try {
        return normalizePosixPath(await fs.realpath(path));
    } catch {
        return normalizePosixPath(path);
    }
}

async function findFirstExecutable(fs: RunnerDetectionFs, candidates: string[]): Promise<string | null> {
    for (const candidate of candidates) {
        if (await safeIsExecutable(fs, candidate)) {
            return await safeRealpath(fs, candidate);
        }
    }
    return null;
}

export async function detectLinuxRunners(
    fs: RunnerDetectionFs,
    options: RunnerDetectionOptions,
): Promise<LinuxRunnerInfo[]> {
    const home = normalizePosixPath(options.homeDir);
    const pathDirs = getStandardPathDirs(options.pathEnv);
    const runners: LinuxRunnerInfo[] = [];
    const seenExecutables = new Set<string>();

    const addRunner = (info: LinuxRunnerInfo) => {
        const normalized = normalizePosixPath(info.executablePath);
        if (seenExecutables.has(normalized)) {
            return;
        }
        seenExecutables.add(normalized);
        runners.push({ ...info, executablePath: normalized });
    };

    const pathCandidates = (names: string[]): string[] => {
        const result: string[] = [];
        for (const name of names) {
            for (const dir of pathDirs) {
                result.push(joinPosixPath(dir, name));
            }
        }
        return result;
    };

    const winePath = await findFirstExecutable(fs, [
        ...pathCandidates(['wine', 'wine64']),
        joinPosixPath(home, '.local', 'bin', 'wine'),
        '/usr/local/bin/wine',
        '/usr/bin/wine',
        '/usr/local/bin/wine64',
        '/usr/bin/wine64',
    ]);
    if (winePath !== null) {
        addRunner({
            id: `wine:${winePath}`,
            type: 'wine',
            name: 'Wine',
            executablePath: winePath,
        });
    }

    const umuRunPath = await findFirstExecutable(fs, [
        ...pathCandidates(['umu-run']),
        joinPosixPath(home, '.local', 'bin', 'umu-run'),
        joinPosixPath(home, '.local', 'share', 'umu', 'umu-run'),
        '/usr/local/bin/umu-run',
        '/usr/bin/umu-run',
    ]);
    if (umuRunPath !== null) {
        addRunner({
            id: `umu-run:${umuRunPath}`,
            type: 'umu-run',
            name: 'umu-run',
            executablePath: umuRunPath,
        });
    }

    const steamRootCandidates: string[] = [];
    if (typeof options.steamDirectory === 'string' && options.steamDirectory.trim().length > 0) {
        steamRootCandidates.push(normalizePosixPath(options.steamDirectory.trim()));
    }
    steamRootCandidates.push(...getStandardSteamRoots(home));

    const seenSteamRoots = new Set<string>();
    const isFlatpakHint = !!options.flatpakId || !!options.flatpakId?.includes('com.valvesoftware.Steam');
    for (const steamRootCandidate of steamRootCandidates) {
        if (!(await safeExists(fs, steamRootCandidate))) {
            continue;
        }
        const steamRoot = await safeRealpath(fs, steamRootCandidate);
        if (seenSteamRoots.has(steamRoot)) {
            continue;
        }
        seenSteamRoots.add(steamRoot);
        const isFlatpakSteam = isFlatpakHint || steamRoot.includes('/.var/app/com.valvesoftware.Steam/');

        const commonRoot = joinPosixPath(steamRoot, 'steamapps', 'common');
        for (const entry of await safeReaddir(fs, commonRoot)) {
            const protonPath = joinPosixPath(commonRoot, entry, 'proton');
            if (await safeIsExecutable(fs, protonPath)) {
                const resolvedProtonPath = await safeRealpath(fs, protonPath);
                addRunner({
                    id: `proton:${resolvedProtonPath}`,
                    type: 'proton',
                    name: entry,
                    executablePath: resolvedProtonPath,
                    steamRoot,
                    isFlatpakSteam,
                });
            }
        }

        const compatibilityRoots = [
            joinPosixPath(steamRoot, 'compatibilitytools.d'),
            joinPosixPath(steamRoot, 'steamapps', 'compatibilitytools.d'),
        ];
        for (const compatibilityRoot of compatibilityRoots) {
            for (const entry of await safeReaddir(fs, compatibilityRoot)) {
                const protonPath = joinPosixPath(compatibilityRoot, entry, 'proton');
                if (await safeIsExecutable(fs, protonPath)) {
                    const resolvedProtonPath = await safeRealpath(fs, protonPath);
                    addRunner({
                        id: `proton:${resolvedProtonPath}`,
                        type: 'proton',
                        name: entry,
                        executablePath: resolvedProtonPath,
                        steamRoot,
                        isFlatpakSteam,
                    });
                }
            }
        }
    }

    const priority: Record<LinuxRunnerType, number> = {
        wine: 0,
        'umu-run': 1,
        proton: 2,
        custom: 3,
    };
    return runners.sort((a, b) => {
        const byType = priority[a.type] - priority[b.type];
        return byType !== 0 ? byType : a.name.localeCompare(b.name);
    });
}
