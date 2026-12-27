import { parse as parseShell } from 'shell-quote';
import { quoteWindowsCommandArgument } from './steamIds';

export type SteamLaunchOptionsMode = 'modded' | 'vanilla';

export interface BuildSteamLaunchOptionsInput {
    existingLaunchOptions: string;
    mode: SteamLaunchOptionsMode;
    loaderArgs: string[];
    userArgs?: string[];
    includeWineDllOverride: boolean;
    wineDllOverride?: string;
}

export interface SteamLaunchOptionsAudit {
    ok: boolean;
    hasWineDllOverride: boolean;
    missingWineDllOverride: boolean;
    missingLoaderArgs: string[];
}

export interface ShortcutEntryFields {
    shortcutId?: string;
    gameId?: string;
    appId?: string;
    name?: string;
}

const COMMAND_PLACEHOLDER = '%command%';
const COMMAND_PLACEHOLDER_REGEX = /%command%/i;
const ENV_ASSIGNMENT_TOKEN = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+))(?:\s+|$)/;
const WINEDLLOVERRIDES_ASSIGNMENT = /(?:^|\s)WINEDLLOVERRIDES\s*=/i;

export function tokenizeSteamLaunchOptions(value: string): string[] {
    if (!value || value.trim().length === 0) {
        return [];
    }
    const parsed = parseShell(value);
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

function splitLeadingEnvAssignments(value: string): { envPart: string; commandLine: string } {
    let rest = value.trim();
    const envTokens: string[] = [];
    while (rest.length > 0) {
        const match = rest.match(ENV_ASSIGNMENT_TOKEN);
        if (!match) {
            break;
        }
        envTokens.push(match[0].trim());
        rest = rest.slice(match[0].length).trim();
    }
    return {
        envPart: envTokens.join(' '),
        commandLine: rest,
    };
}

export function buildSteamLaunchOptions(input: BuildSteamLaunchOptionsInput): string {
    const existing = (input.existingLaunchOptions ?? '').trim();
    const desiredArgs = [
        ...(input.mode === 'modded' ? input.loaderArgs : []),
        ...(input.userArgs ?? []),
    ].filter(arg => arg.length > 0);
    const existingTokens = tokenizeSteamLaunchOptions(existing);
    const argsToAppend = desiredArgs
        .filter((arg, index) => !existingTokens.includes(arg) && desiredArgs.indexOf(arg) === index)
        .map(quoteWindowsCommandArgument);

    const hasUserOverride = WINEDLLOVERRIDES_ASSIGNMENT.test(existing);
    const wineOverrideValue = input.wineDllOverride ?? 'winhttp=n,b';
    const overrideAssignment = `WINEDLLOVERRIDES="${wineOverrideValue}"`;
    const shouldAddOverride = input.mode === 'modded'
        && input.includeWineDllOverride
        && !hasUserOverride;

    if (COMMAND_PLACEHOLDER_REGEX.test(existing)) {
        const [beforeRaw, ...afterPartsRaw] = existing.split(COMMAND_PLACEHOLDER_REGEX);
        const before = (beforeRaw ?? '').trim();
        const after = afterPartsRaw.join(' ').trim();
        const nextBefore = shouldAddOverride
            ? (before.length > 0 ? `${overrideAssignment} ${before}` : overrideAssignment)
            : before;
        const nextAfter = [after, ...argsToAppend].filter(part => part.length > 0).join(' ');
        return [nextBefore, COMMAND_PLACEHOLDER, nextAfter].filter(part => part.length > 0).join(' ');
    }

    const { envPart, commandLine } = splitLeadingEnvAssignments(existing);
    const nextEnvPart = shouldAddOverride
        ? (envPart.length > 0 ? `${overrideAssignment} ${envPart}` : overrideAssignment)
        : envPart;

    if (nextEnvPart.length === 0 && argsToAppend.length === 0) {
        return existing;
    }

    const nextCommandLine = [commandLine, ...argsToAppend].filter(part => part.length > 0).join(' ');
    if (nextEnvPart.length > 0) {
        return [nextEnvPart, COMMAND_PLACEHOLDER, nextCommandLine].filter(part => part.length > 0).join(' ');
    }
    return nextCommandLine;
}

export function auditSteamLaunchOptions(
    existingLaunchOptions: string,
    requiredLoaderArgs: string[],
    requireWineDllOverride: boolean,
): SteamLaunchOptionsAudit {
    const tokens = tokenizeSteamLaunchOptions(existingLaunchOptions);
    const hasWineDllOverride = tokens.some(token => {
        const match = token.match(/^WINEDLLOVERRIDES=(.*)$/i);
        return match !== null && /winhttp/i.test(match[1] ?? '');
    });
    const missingLoaderArgs = requiredLoaderArgs.filter(arg => arg.length > 0 && !tokens.includes(arg));
    const missingWineDllOverride = requireWineDllOverride && !hasWineDllOverride;
    return {
        ok: !missingWineDllOverride && missingLoaderArgs.length === 0,
        hasWineDllOverride,
        missingWineDllOverride,
        missingLoaderArgs,
    };
}

export function findShortcutEntry<T extends { shortcutId: string; appId: string; gameId?: string }>(
    entries: T[],
    selector: ShortcutEntryFields,
): T | undefined {
    if (typeof selector.shortcutId === 'string' && selector.shortcutId.length > 0) {
        const byId = entries.find(entry => entry.shortcutId === selector.shortcutId);
        if (byId) {
            return byId;
        }
    }
    return entries.find(entry => {
        const entryGameId = entry.gameId ?? entry.appId;
        if (selector.gameId && entryGameId === selector.gameId) {
            return true;
        }
        if (selector.gameId && entry.gameId === selector.gameId) {
            return true;
        }
        if (selector.appId && (entry.appId === selector.appId || entryGameId === selector.appId)) {
            return true;
        }
        return false;
    });
}
