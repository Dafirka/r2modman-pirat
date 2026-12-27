import { parse as parseShell } from 'shell-quote';
import {
    basenamePosixPath,
    classifyRunnerExecutable,
    deriveProtonSteamRoot,
    dirnamePosixPath,
    getProtonRunnerLabel,
    joinPosixPath,
    LinuxRunnerType,
} from './LinuxRunners';

export interface RunnerInvocationInput {
    runnerType: LinuxRunnerType;
    wrapperTokens: string[];
    executablePath: string;
    gameArgs: string[];
    baseEnv: Record<string, string>;
    protonSteamRoot?: string | null;
    protonPrefixPath?: string | null;
    defaultWineDllOverrides: string;
}

export interface RunnerInvocationResult {
    runnerType: LinuxRunnerType;
    command: string;
    args: string[];
    env: Record<string, string>;
}

export function parseShellTokens(command: string): string[] {
    const parsed = parseShell(command);
    const tokens: string[] = [];
    for (const entry of parsed as any[]) {
        if (typeof entry === 'string') {
            tokens.push(entry);
        } else if (entry && typeof entry === 'object' && typeof entry.pattern === 'string') {
            tokens.push(entry.pattern);
        }
    }
    return tokens;
}

/**
 * Resolves a wrapper setting to an argv prefix.
 * A raw path containing spaces/parentheses is kept as a single argv element
 * when it points to an existing file, so manual file picker results never
 * need shell quoting. Explicit quoted paths with extra arguments are parsed.
 */
export async function resolveWrapperTokens(
    wrapperCommand: string,
    pathExists: (path: string) => Promise<boolean>,
): Promise<string[]> {
    const trimmed = wrapperCommand.trim();
    if (trimmed.length === 0) {
        return [];
    }
    try {
        if (await pathExists(trimmed)) {
            return [trimmed];
        }
    } catch {
        // Fall through to shell-style token parsing.
    }
    return parseShellTokens(trimmed);
}

export function getDefaultWineDllOverrides(packageLoader: string | null | undefined): string {
    const loader = (packageLoader ?? '').toLowerCase();
    if (loader === 'gdweave' || loader === 'gdpatch') {
        return 'winhttp=n,b;winmm=n,b';
    }
    return 'winhttp=n,b';
}

export function buildRunnerInvocation(input: RunnerInvocationInput): RunnerInvocationResult {
    if (input.wrapperTokens.length === 0) {
        throw new Error('Wrapper executable is empty');
    }
    const command = input.wrapperTokens[0]!;
    let prefixArgs = input.wrapperTokens.slice(1);

    if (input.runnerType === 'proton' && prefixArgs[0] !== 'run') {
        prefixArgs = ['run', ...prefixArgs];
    }

    const args = [...prefixArgs, input.executablePath, ...input.gameArgs];
    const env: Record<string, string> = { ...input.baseEnv };

    if (input.runnerType === 'wine' || input.runnerType === 'umu-run' || input.runnerType === 'proton') {
        if (!Object.prototype.hasOwnProperty.call(input.baseEnv, 'WINEDLLOVERRIDES')) {
            env.WINEDLLOVERRIDES = input.defaultWineDllOverrides;
        }
    }

    if (input.runnerType === 'proton') {
        const steamRoot = input.protonSteamRoot
            || deriveProtonSteamRoot(command)
            || env.STEAM_COMPAT_CLIENT_INSTALL_PATH
            || '';
        if (steamRoot.length === 0) {
            throw new Error('PROTON_STEAM_ROOT_MISSING');
        }
        if (!input.protonPrefixPath || input.protonPrefixPath.trim().length === 0) {
            throw new Error('PROTON_PREFIX_MISSING');
        }
        env.STEAM_COMPAT_CLIENT_INSTALL_PATH = steamRoot;
        env.STEAM_COMPAT_DATA_PATH = input.protonPrefixPath;
    }

    return {
        runnerType: input.runnerType,
        command,
        args,
        env,
    };
}

export function getRunnerTypeForWrapperTokens(tokens: string[]): LinuxRunnerType {
    if (tokens.length === 0) {
        return 'custom';
    }
    return classifyRunnerExecutable(tokens[0]!);
}

export function getRunnerDisplayName(wrapperTokens: string[]): string {
    if (wrapperTokens.length === 0) {
        return 'runner';
    }
    const command = wrapperTokens[0]!;
    const base = basenamePosixPath(command);
    if (base === 'proton') {
        return getProtonRunnerLabel(command);
    }
    return base || dirnamePosixPath(command);
}

export function sanitizePathSegment(value: string): string {
    const sanitized = value
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60);
    return sanitized.length > 0 ? sanitized : 'default';
}

export function stableShortHash(value: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index++) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/**
 * Builds a dedicated Proton prefix path per game, profile and runner version.
 * Different Proton/GE-Proton executables never share a prefix by default.
 */
export function buildProtonPrefixPath(
    modRoot: string,
    gameIdentifier: string,
    profileName: string,
    protonPath: string,
    runnerLabel?: string,
): string {
    const label = runnerLabel && runnerLabel.length > 0 ? runnerLabel : getProtonRunnerLabel(protonPath);
    const runnerKey = `${label}::${protonPath}`;
    const runnerDir = `${sanitizePathSegment(label)}-${stableShortHash(runnerKey)}`;
    return joinPosixPath(
        modRoot,
        'custom-launch',
        'proton-prefixes',
        sanitizePathSegment(gameIdentifier),
        sanitizePathSegment(profileName),
        runnerDir,
    );
}
