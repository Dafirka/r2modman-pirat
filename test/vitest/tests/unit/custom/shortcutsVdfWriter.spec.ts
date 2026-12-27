import { describe, expect, test } from 'vitest';
import {
    BinaryVdfNode,
    parseBinaryVdfDocument,
    parseShortcutsVdfBuffer,
    updateShortcutLaunchOptionsInBuffer,
} from '../../../../../src/custom/steam/shortcutsVdf';

function cstr(value: string): Buffer {
    return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])]);
}

function int32(value: number): Buffer {
    const buffer = Buffer.alloc(4);
    buffer.writeInt32LE(value, 0);
    return buffer;
}

function uint64(value: bigint): Buffer {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64LE(value, 0);
    return buffer;
}

function float32(value: number): Buffer {
    const buffer = Buffer.alloc(4);
    buffer.writeFloatLE(value, 0);
    return buffer;
}

function wideString(value: string): Buffer {
    const parts: Buffer[] = [];
    for (const char of value) {
        const code = char.charCodeAt(0);
        parts.push(Buffer.from([code & 0xFF, (code >> 8) & 0xFF]));
    }
    parts.push(Buffer.from([0, 0]));
    return Buffer.concat(parts);
}

function strField(key: string, value: string): Buffer {
    return Buffer.concat([Buffer.from([0x01]), cstr(key), cstr(value)]);
}

function intField(key: string, value: number): Buffer {
    return Buffer.concat([Buffer.from([0x02]), cstr(key), int32(value)]);
}

function floatField(key: string, value: number): Buffer {
    return Buffer.concat([Buffer.from([0x03]), cstr(key), float32(value)]);
}

function wideField(key: string, value: string): Buffer {
    return Buffer.concat([Buffer.from([0x05]), cstr(key), wideString(value)]);
}

function uint64Field(key: string, value: bigint): Buffer {
    return Buffer.concat([Buffer.from([0x07]), cstr(key), uint64(value)]);
}

function mapField(key: string, children: Buffer[]): Buffer {
    return Buffer.concat([Buffer.from([0x00]), cstr(key), ...children, Buffer.from([0x08])]);
}

function buildMultiShortcutVdf(): Buffer {
    const firstShortcut = mapField('0', [
        strField('AppName', 'First Game'),
        strField('Exe', '"C:\\Games\\First (Early Access)\\game.exe"'),
        strField('StartDir', '"C:\\Games\\First (Early Access)"'),
        intField('appid', -123456789),
        intField('IsHidden', 0),
        strField('LaunchOptions', 'WINEDLLOVERRIDES="winhttp=n,b" %command% --old'),
        floatField('CustomFloat', 1.5),
        uint64Field('CustomUint64', 1234567890123n),
        wideField('CustomWide', 'Wide Value'),
        mapField('tags', [
            strField('0', 'tag-one'),
            strField('1', 'tag-two'),
        ]),
    ]);
    const secondShortcut = mapField('1', [
        strField('AppName', 'Second Game'),
        strField('Exe', '"C:\\Games\\Second\\game.exe"'),
        intField('appid', 123456789),
        intField('IsHidden', 1),
        strField('LaunchOptions', 'user-option'),
    ]);
    const thirdWithoutLaunchOptions = mapField('2', [
        strField('AppName', 'Third Game'),
        intField('appid', 42),
        intField('IsHidden', 0),
    ]);

    return Buffer.concat([
        Buffer.from([0x00]), cstr('shortcuts'),
        firstShortcut,
        secondShortcut,
        thirdWithoutLaunchOptions,
        Buffer.from([0x08]),
        Buffer.from([0x08]),
    ]);
}

function findShortcutsMapEntries(buffer: Uint8Array): Array<[string, BinaryVdfNode]> {
    const doc = parseBinaryVdfDocument(buffer);
    const shortcuts = doc.entries.find(([key]) => key === 'shortcuts');
    if (!shortcuts || shortcuts[1].type !== 'map') {
        throw new Error('shortcuts map missing');
    }
    return shortcuts[1].entries;
}

describe('shortcuts.vdf safe writer', () => {
    test('updates LaunchOptions of selected shortcut, creates .bak-safe buffer and preserves all other fields/shortcuts/types', () => {
        const original = buildMultiShortcutVdf();
        const beforeDoc = parseBinaryVdfDocument(original);
        const updated = updateShortcutLaunchOptionsInBuffer(
            original,
            { shortcutId: '0', gameId: '17916501202518933504' },
            'NEW_OPTIONS %command% --doorstop-enabled true',
        );

        const entries = parseShortcutsVdfBuffer(updated);
        expect(entries).toHaveLength(3);
        const first = entries.find(entry => entry.name === 'First Game');
        expect(first?.launchOptions).toBe('NEW_OPTIONS %command% --doorstop-enabled true');
        expect(entries.find(entry => entry.name === 'Second Game')?.launchOptions).toBe('user-option');
        expect(entries.find(entry => entry.name === 'Third Game')?.launchOptions).toBe('');

        const afterDoc = parseBinaryVdfDocument(updated);
        expect(afterDoc.trailingEndMarkers).toBe(beforeDoc.trailingEndMarkers);
        const afterShortcuts = findShortcutsMapEntries(updated);
        const firstMap = afterShortcuts.find(([key]) => key === '0')?.[1];
        expect(firstMap?.type).toBe('map');
        if (firstMap?.type === 'map') {
            const byKey = Object.fromEntries(firstMap.entries);
            expect(byKey.CustomFloat).toEqual({ type: 'float32', value: 1.5 });
            expect(byKey.CustomUint64).toEqual({ type: 'uint64', value: 1234567890123n });
            expect(byKey.CustomWide).toEqual({ type: 'wide', value: 'Wide Value' });
            expect(byKey.appid).toEqual({ type: 'int32', value: -123456789 });
            expect(byKey.tags?.type).toBe('map');
            if (byKey.tags?.type === 'map') {
                expect(byKey.tags.entries).toEqual([
                    ['0', { type: 'string', value: 'tag-one' }],
                    ['1', { type: 'string', value: 'tag-two' }],
                ]);
            }
        }
    });

    test('adds LaunchOptions field when shortcut has none and matches by gameId/raw appid', () => {
        const original = buildMultiShortcutVdf();
        const updated = updateShortcutLaunchOptionsInBuffer(
            original,
            { gameId: '180422180864' }, // raw appid 42 -> GameID
            'WINEDLLOVERRIDES="winhttp=n,b" %command% --flag',
        );
        const entries = parseShortcutsVdfBuffer(updated);
        const third = entries.find(entry => entry.name === 'Third Game');
        expect(third?.launchOptions).toBe('WINEDLLOVERRIDES="winhttp=n,b" %command% --flag');
        expect(entries.find(entry => entry.name === 'First Game')?.launchOptions)
            .toBe('WINEDLLOVERRIDES="winhttp=n,b" %command% --old');
    });

    test('throws when shortcut is not found and leaves input buffer untouched', () => {
        const original = buildMultiShortcutVdf();
        const snapshot = Buffer.from(original);
        expect(() => updateShortcutLaunchOptionsInBuffer(original, { gameId: '999' }, 'x')).toThrow();
        expect(Buffer.compare(original, snapshot)).toBe(0);
    });
});
