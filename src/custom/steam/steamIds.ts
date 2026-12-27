export const SHORTCUT_GAME_ID_LOW_BITS = 0x02000000n;
const UINT32_MAX = 0xFFFFFFFFn;
const UINT64_MAX = 0xFFFFFFFFFFFFFFFFn;
const INT32_MIN = -0x80000000n;

export type SteamShortcutIdKind = 'empty' | 'invalid' | 'raw-shortcut-appid' | 'game-id';

export interface ParsedSteamShortcutId {
    kind: SteamShortcutIdKind;
    input: string;
    rawAppId: string | null;
    gameId: string | null;
}

function toBigIntDecimal(value: number | bigint | string): bigint | null {
    if (typeof value === 'bigint') {
        return value;
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || !Number.isInteger(value)) {
            return null;
        }
        return BigInt(value);
    }
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
        return null;
    }
    try {
        return BigInt(trimmed);
    } catch {
        return null;
    }
}

/**
 * Converts a signed int32 appid from shortcuts.vdf (or an unsigned 32-bit
 * decimal string) to its unsigned 32-bit representation. BigInt is required
 * because JavaScript bitwise operators truncate to 32-bit signed integers.
 */
export function uint32FromShortcutAppId(value: number | bigint | string): bigint | null {
    const parsed = toBigIntDecimal(value);
    if (parsed === null) {
        return null;
    }
    if (parsed < 0n) {
        if (parsed < INT32_MIN) {
            return null;
        }
        return parsed & UINT32_MAX;
    }
    if (parsed > UINT32_MAX) {
        return null;
    }
    return parsed;
}

/**
 * Steam non-Steam shortcuts use a 64-bit GameID:
 *   (BigInt(unsignedAppId) << 32n) | 0x02000000n
 */
export function shortcutAppIdToGameId(value: number | bigint | string): string | null {
    const unsignedAppId = uint32FromShortcutAppId(value);
    if (unsignedAppId === null) {
        return null;
    }
    return ((unsignedAppId << 32n) | SHORTCUT_GAME_ID_LOW_BITS).toString();
}

export function parseSteamShortcutId(input: string): ParsedSteamShortcutId {
    const trimmed = (input ?? '').trim();
    if (trimmed.length === 0) {
        return { kind: 'empty', input: trimmed, rawAppId: null, gameId: null };
    }

    let candidate = trimmed;
    const urlMatch = trimmed.match(/^steam:\/\/(?:rungameid|run)\/([^/?#\s]+)(?:[/?#].*)?$/i);
    if (urlMatch) {
        candidate = urlMatch[1]!;
    }

    if (!/^-?\d+$/.test(candidate)) {
        return { kind: 'invalid', input: trimmed, rawAppId: null, gameId: null };
    }

    let numeric: bigint;
    try {
        numeric = BigInt(candidate);
    } catch {
        return { kind: 'invalid', input: trimmed, rawAppId: null, gameId: null };
    }

    if (numeric < 0n) {
        const rawUnsigned = uint32FromShortcutAppId(numeric);
        if (rawUnsigned === null) {
            return { kind: 'invalid', input: trimmed, rawAppId: null, gameId: null };
        }
        return {
            kind: 'raw-shortcut-appid',
            input: trimmed,
            rawAppId: rawUnsigned.toString(),
            gameId: shortcutAppIdToGameId(rawUnsigned),
        };
    }

    if (numeric <= UINT32_MAX) {
        return {
            kind: 'raw-shortcut-appid',
            input: trimmed,
            rawAppId: numeric.toString(),
            gameId: shortcutAppIdToGameId(numeric),
        };
    }

    if (numeric <= UINT64_MAX) {
        const lowBits = numeric & UINT32_MAX;
        if (lowBits !== SHORTCUT_GAME_ID_LOW_BITS) {
            return { kind: 'invalid', input: trimmed, rawAppId: null, gameId: null };
        }
        return {
            kind: 'game-id',
            input: trimmed,
            rawAppId: null,
            gameId: numeric.toString(),
        };
    }

    return { kind: 'invalid', input: trimmed, rawAppId: null, gameId: null };
}

export function resolveSteamShortcutGameId(input: string): string | null {
    return parseSteamShortcutId(input).gameId;
}

export function isValidSteamRunUrl(url: string): boolean {
    if (typeof url !== 'string') {
        return false;
    }
    const match = url.match(/^steam:\/\/(?:rungameid|run)\/(\d+)(?:\/\/[^\s#]*)?\/?$/i);
    if (!match) {
        return false;
    }
    try {
        const id = BigInt(match[1]!);
        return id > 0n && id <= UINT64_MAX;
    } catch {
        return false;
    }
}

export function buildSteamRunUrl(gameId: string): string {
    const normalized = gameId.trim();
    if (!/^\d+$/.test(normalized)) {
        throw new Error(`Invalid Steam GameID: ${gameId}`);
    }
    const value = BigInt(normalized);
    if (value <= 0n || value > UINT64_MAX) {
        throw new Error(`Steam GameID is out of range: ${gameId}`);
    }
    return `steam://rungameid/${normalized}`;
}

export function quoteWindowsCommandArgument(argument: string): string {
    if (argument.length > 0 && !/[\s"]/.test(argument)) {
        return argument;
    }
    const escaped = argument
        .replace(/(\\*)"/g, '$1$1\\"')
        .replace(/(\\+)$/, '$1$1');
    return `"${escaped}"`;
}

/**
 * Encodes an argument list for the optional `steam://rungameid/<id>//<args>`
 * suffix. Encoding is done exactly once; callers must not encode again.
 */
export function encodeSteamLaunchArguments(args: string[]): string {
    if (args.length === 0) {
        return '';
    }
    const commandLine = args.map(quoteWindowsCommandArgument).join(' ');
    return encodeURIComponent(commandLine);
}
