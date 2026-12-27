import { describe, expect, test } from 'vitest';
import { parseShortcutsVdfBuffer } from '../../../../../src/custom/steam/shortcutsVdf';

function cstr(value: string): Buffer {
    return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])]);
}

function int32(value: number): Buffer {
    const buffer = Buffer.alloc(4);
    buffer.writeInt32LE(value, 0);
    return buffer;
}

function buildShortcutsVdf(): Buffer {
    // root: 0x00 "shortcuts" { 0x00 "0" { ... } 0x08 } 0x08
    return Buffer.concat([
        Buffer.from([0x00]), cstr('shortcuts'),
        Buffer.from([0x00]), cstr('0'),
        Buffer.from([0x01]), cstr('AppName'), cstr('My Third Party Game'),
        Buffer.from([0x01]), cstr('Exe'), cstr('"C:\\Games\\My Game\\game.exe"'),
        Buffer.from([0x01]), cstr('StartDir'), cstr('"C:\\Games\\My Game"'),
        Buffer.from([0x02]), cstr('appid'), int32(-123456789),
        Buffer.from([0x02]), cstr('IsHidden'), int32(0),
        Buffer.from([0x08]),
        Buffer.from([0x08]),
        Buffer.from([0x08]),
    ]);
}

describe('shortcuts.vdf binary parser', () => {
    test('extracts non-Steam shortcut and converts signed appid to uint32', () => {
        const shortcuts = parseShortcutsVdfBuffer(buildShortcutsVdf());
        expect(shortcuts).toHaveLength(1);
        expect(shortcuts[0]!.name).toBe('My Third Party Game');
        expect(shortcuts[0]!.exe).toBe('C:\\Games\\My Game\\game.exe');
        expect(shortcuts[0]!.startDir).toBe('C:\\Games\\My Game');
        expect(shortcuts[0]!.appId).toBe('4171510507');
        expect(shortcuts[0]!.gameId).toBe('17916501202518933504');
        expect(shortcuts[0]!.hidden).toBe(false);
    });

    test('empty buffer throws cleanly', () => {
        expect(() => parseShortcutsVdfBuffer(Buffer.from([]))).not.toThrow();
    });
});
