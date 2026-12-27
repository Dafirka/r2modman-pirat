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

export type BinaryVdfNode =
    | { type: 'map'; entries: Array<[string, BinaryVdfNode]> }
    | { type: 'string'; value: string }
    | { type: 'int32'; value: number }
    | { type: 'float32'; value: number }
    | { type: 'pointer'; value: number }
    | { type: 'wide'; value: string }
    | { type: 'color'; value: number }
    | { type: 'uint64'; value: bigint }
    | { type: 'int64'; value: bigint };

export interface BinaryVdfDocument {
    entries: Array<[string, BinaryVdfNode]>;
    trailingEndMarkers: number;
}

export interface ShortcutSelector {
    shortcutId?: string;
    gameId?: string;
    appId?: string;
}

function readTypedMap(reader: VdfReader): Array<[string, BinaryVdfNode]> {
    const entries: Array<[string, BinaryVdfNode]> = [];
    while (reader.offset < reader.bytes.length) {
        const type = readByte(reader);
        if (type === 0x08) {
            break;
        }
        const key = readNullTerminatedString(reader);
        entries.push([key, readTypedValue(reader, type)]);
    }
    return entries;
}

function readTypedValue(reader: VdfReader, type: number): BinaryVdfNode {
    switch (type) {
        case 0x00:
            return { type: 'map', entries: readTypedMap(reader) };
        case 0x01:
            return { type: 'string', value: readNullTerminatedString(reader) };
        case 0x02:
            return { type: 'int32', value: readInt32(reader) };
        case 0x03:
            return { type: 'float32', value: readFloat32(reader) };
        case 0x04:
            return { type: 'pointer', value: readUInt32(reader) };
        case 0x05:
            return { type: 'wide', value: readWideString(reader) };
        case 0x06:
            return { type: 'color', value: readUInt32(reader) };
        case 0x07:
            return { type: 'uint64', value: readUInt64(reader) };
        case 0x0A:
            return { type: 'int64', value: readInt64(reader) };
        default:
            throw new Error(`Unsupported binary VDF type 0x${type.toString(16)}`);
    }
}

export function parseBinaryVdfDocument(input: Uint8Array | ArrayBuffer): BinaryVdfDocument {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const reader: VdfReader = {
        offset: 0,
        view: new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength),
        bytes,
    };
    const entries: Array<[string, BinaryVdfNode]> = [];
    let trailingEndMarkers = 0;
    while (reader.offset < bytes.length) {
        const type = readByte(reader);
        if (type === 0x08) {
            trailingEndMarkers++;
            continue;
        }
        const key = readNullTerminatedString(reader);
        entries.push([key, readTypedValue(reader, type)]);
    }
    return { entries, trailingEndMarkers };
}

const textEncoder = new TextEncoder();

function encodeVdfString(value: string): Uint8Array {
    const encoded = textEncoder.encode(value);
    const result = new Uint8Array(encoded.length + 1);
    result.set(encoded);
    return result;
}

function encodeWideString(value: string): Uint8Array {
    const result = new Uint8Array(value.length * 2 + 2);
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        result[index * 2] = code & 0xFF;
        result[index * 2 + 1] = (code >> 8) & 0xFF;
    }
    return result;
}

function encodeNumberBytes(size: number, writer: (view: DataView) => void): Uint8Array {
    const buffer = new ArrayBuffer(size);
    writer(new DataView(buffer));
    return new Uint8Array(buffer);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
    const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
}

function nodeTypeByte(node: BinaryVdfNode): number {
    switch (node.type) {
        case 'map': return 0x00;
        case 'string': return 0x01;
        case 'int32': return 0x02;
        case 'float32': return 0x03;
        case 'pointer': return 0x04;
        case 'wide': return 0x05;
        case 'color': return 0x06;
        case 'uint64': return 0x07;
        case 'int64': return 0x0A;
    }
}

function encodeTypedNode(key: string, node: BinaryVdfNode): Uint8Array {
    const typeAndKey = concatBytes([new Uint8Array([nodeTypeByte(node)]), encodeVdfString(key)]);
    switch (node.type) {
        case 'map': {
            const children = node.entries.map(([childKey, childNode]) => encodeTypedNode(childKey, childNode));
            return concatBytes([typeAndKey, ...children, new Uint8Array([0x08])]);
        }
        case 'string':
            return concatBytes([typeAndKey, encodeVdfString(node.value)]);
        case 'int32':
            return concatBytes([typeAndKey, encodeNumberBytes(4, view => view.setInt32(0, node.value, true))]);
        case 'float32':
            return concatBytes([typeAndKey, encodeNumberBytes(4, view => view.setFloat32(0, node.value, true))]);
        case 'pointer':
            return concatBytes([typeAndKey, encodeNumberBytes(4, view => view.setUint32(0, node.value, true))]);
        case 'wide':
            return concatBytes([typeAndKey, encodeWideString(node.value)]);
        case 'color':
            return concatBytes([typeAndKey, encodeNumberBytes(4, view => view.setUint32(0, node.value, true))]);
        case 'uint64':
            return concatBytes([typeAndKey, encodeNumberBytes(8, view => view.setBigUint64(0, node.value, true))]);
        case 'int64':
            return concatBytes([typeAndKey, encodeNumberBytes(8, view => view.setBigInt64(0, node.value, true))]);
    }
}

export function serializeBinaryVdfDocument(document: BinaryVdfDocument): Uint8Array {
    const parts: Uint8Array[] = document.entries.map(([key, node]) => encodeTypedNode(key, node));
    for (let index = 0; index < document.trailingEndMarkers; index++) {
        parts.push(new Uint8Array([0x08]));
    }
    return concatBytes(parts);
}

function findMapEntry(entries: Array<[string, BinaryVdfNode]>, key: string): [string, BinaryVdfNode] | undefined {
    return entries.find(([entryKey]) => entryKey.toLowerCase() === key.toLowerCase());
}

function typedNodeToString(node: BinaryVdfNode | undefined): string | null {
    if (!node) {
        return null;
    }
    switch (node.type) {
        case 'int32':
        case 'float32':
        case 'pointer':
        case 'color':
            return String(node.value);
        case 'uint64':
        case 'int64':
            return node.value.toString();
        case 'string':
        case 'wide':
            return node.value;
        default:
            return null;
    }
}

export function updateShortcutLaunchOptionsInBuffer(
    buffer: Uint8Array | ArrayBuffer,
    selector: ShortcutSelector,
    launchOptions: string,
): Uint8Array {
    const document = parseBinaryVdfDocument(buffer);
    const shortcutsEntry = findMapEntry(document.entries, 'shortcuts');
    if (!shortcutsEntry || shortcutsEntry[1].type !== 'map') {
        throw new Error('shortcuts map was not found in shortcuts.vdf');
    }
    const shortcutsMap = shortcutsEntry[1];
    let targetByGameId: [string, BinaryVdfNode] | undefined;
    let targetByShortcutId: [string, BinaryVdfNode] | undefined;

    for (const entry of shortcutsMap.entries) {
        if (entry[1].type !== 'map') {
            continue;
        }
        const appIdString = typedNodeToString(findMapEntry(entry[1].entries, 'appid')?.[1]);
        const gameId = appIdString !== null ? shortcutAppIdToGameId(appIdString) : null;
        const rawAppId = uint32FromShortcutAppId(appIdString ?? '')?.toString() ?? null;
        const matchesShortcutId = typeof selector.shortcutId === 'string'
            && selector.shortcutId.length > 0
            && entry[0] === selector.shortcutId;
        const matchesGameId = typeof selector.gameId === 'string'
            && selector.gameId.length > 0
            && (gameId === selector.gameId || rawAppId === selector.gameId);
        const matchesAppId = typeof selector.appId === 'string'
            && selector.appId.length > 0
            && (rawAppId === selector.appId || gameId === selector.appId);
        if (matchesGameId || matchesAppId) {
            targetByGameId = entry;
            break;
        }
        if (matchesShortcutId && !targetByShortcutId) {
            targetByShortcutId = entry;
        }
    }

    const targetEntry = targetByGameId ?? targetByShortcutId;
    if (!targetEntry || targetEntry[1].type !== 'map') {
        throw new Error('Requested shortcut entry was not found in shortcuts.vdf');
    }

    const targetMap = targetEntry[1];
    const existingLaunchOptions = findMapEntry(targetMap.entries, 'LaunchOptions');
    if (existingLaunchOptions) {
        existingLaunchOptions[1] = { type: 'string', value: launchOptions };
    } else {
        targetMap.entries.push(['LaunchOptions', { type: 'string', value: launchOptions }]);
    }

    return serializeBinaryVdfDocument(document);
}
