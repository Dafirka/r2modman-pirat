import { shortcutAppIdToGameId, uint32FromShortcutAppId } from './steamIds';

export interface SteamShortcutEntry {
    shortcutId: string;
    /** Unsigned 32-bit appid stored in shortcuts.vdf. */
    appId: string;
    /** 64-bit GameID required by steam://rungameid/<id>. */
    gameId: string;
    name: string;
    exe: string;
    startDir: string;
    launchOptions: string;
    hidden: boolean;
}

interface VdfReader {
    offset: number;
    view: DataView;
    bytes: Uint8Array;
}

function ensureAvailable(reader: VdfReader, count: number): void {
    if (reader.offset + count > reader.bytes.length) {
        throw new Error('Unexpected end of shortcuts.vdf');
    }
}

function readByte(reader: VdfReader): number {
    ensureAvailable(reader, 1);
    return reader.bytes[reader.offset++]!;
}

function readInt32(reader: VdfReader): number {
    ensureAvailable(reader, 4);
    const value = reader.view.getInt32(reader.offset, true);
    reader.offset += 4;
    return value;
}

function readUInt32(reader: VdfReader): number {
    ensureAvailable(reader, 4);
    const value = reader.view.getUint32(reader.offset, true);
    reader.offset += 4;
    return value;
}

function readFloat32(reader: VdfReader): number {
    ensureAvailable(reader, 4);
    const value = reader.view.getFloat32(reader.offset, true);
    reader.offset += 4;
    return value;
}

function readUInt64(reader: VdfReader): bigint {
    ensureAvailable(reader, 8);
    const value = reader.view.getBigUint64(reader.offset, true);
    reader.offset += 8;
    return value;
}

function readInt64(reader: VdfReader): bigint {
    ensureAvailable(reader, 8);
    const value = reader.view.getBigInt64(reader.offset, true);
    reader.offset += 8;
    return value;
}

function readNullTerminatedString(reader: VdfReader): string {
    const start = reader.offset;
    while (reader.offset < reader.bytes.length && reader.bytes[reader.offset] !== 0) {
        reader.offset++;
    }
    if (reader.offset >= reader.bytes.length) {
        throw new Error('Unterminated string in shortcuts.vdf');
    }
    const slice = reader.bytes.subarray(start, reader.offset);
    reader.offset++;
    return new TextDecoder('utf-8').decode(slice);
}

function readWideString(reader: VdfReader): string {
    let result = '';
    while (reader.offset + 1 < reader.bytes.length) {
        const low = reader.bytes[reader.offset]!;
        const high = reader.bytes[reader.offset + 1]!;
        reader.offset += 2;
        if (low === 0 && high === 0) {
            break;
        }
        result += String.fromCharCode(low | (high << 8));
    }
    return result;
}

function readMap(reader: VdfReader): Record<string, any> {
    const result: Record<string, any> = {};
    while (reader.offset < reader.bytes.length) {
        const type = readByte(reader);
        if (type === 0x08) {
            break;
        }
        const key = readNullTerminatedString(reader);
        result[key] = readValue(reader, type);
    }
    return result;
}

function readValue(reader: VdfReader, type: number): any {
    switch (type) {
        case 0x00:
            return readMap(reader);
        case 0x01:
            return readNullTerminatedString(reader);
        case 0x02:
            return readInt32(reader);
        case 0x03:
            return readFloat32(reader);
        case 0x04:
            return readUInt32(reader);
        case 0x05:
            return readWideString(reader);
        case 0x06:
            return readUInt32(reader);
        case 0x07:
            return readUInt64(reader);
        case 0x0A:
            return readInt64(reader);
        default:
            throw new Error(`Unsupported binary VDF type 0x${type.toString(16)}`);
    }
}

export function parseBinaryVdf(input: Uint8Array | ArrayBuffer): Record<string, any> {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const reader: VdfReader = {
        offset: 0,
        view: new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength),
        bytes,
    };
    const result: Record<string, any> = {};
    while (reader.offset < bytes.length) {
        const type = readByte(reader);
        if (type === 0x08) {
            continue;
        }
        const key = readNullTerminatedString(reader);
        result[key] = readValue(reader, type);
    }
    return result;
}

function stripOuterQuotes(value: string): string {
    const trimmed = value.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1);
    }
    return trimmed;
}

function asString(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'bigint') {
        return Number(value);
    }
    if (typeof value === 'string' && value.trim() !== '' && /^-?\d+$/.test(value.trim())) {
        return Number(value.trim());
    }
    return null;
}

export function extractShortcutsFromParsedVdf(parsed: Record<string, any>): SteamShortcutEntry[] {
    const shortcutsContainer = parsed.shortcuts ?? parsed.Shortcuts ?? parsed;
    if (!shortcutsContainer || typeof shortcutsContainer !== 'object') {
        return [];
    }

    const entries: SteamShortcutEntry[] = [];
    for (const [shortcutId, rawEntry] of Object.entries(shortcutsContainer)) {
        if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
            continue;
        }
        const entry = rawEntry as Record<string, any>;
        const name = asString(entry.AppName ?? entry.appname ?? entry.name).trim();
        if (!name) {
            continue;
        }
        const signedAppId = asNumber(entry.appid ?? entry.AppId ?? entry.appId);
        if (signedAppId === null) {
            continue;
        }
        const unsignedAppId = uint32FromShortcutAppId(signedAppId);
        const gameId = shortcutAppIdToGameId(signedAppId);
        if (unsignedAppId === null || gameId === null) {
            continue;
        }
        entries.push({
            shortcutId,
            appId: unsignedAppId.toString(),
            gameId,
            name,
            exe: stripOuterQuotes(asString(entry.Exe ?? entry.exe)),
            startDir: stripOuterQuotes(asString(entry.StartDir ?? entry.startdir)),
            launchOptions: asString(entry.LaunchOptions ?? entry.launchoptions),
            hidden: asNumber(entry.IsHidden ?? entry.ishidden) === 1,
        });
    }

    return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export function parseShortcutsVdfBuffer(buffer: Uint8Array | ArrayBuffer): SteamShortcutEntry[] {
    return extractShortcutsFromParsedVdf(parseBinaryVdf(buffer));
}
