import { describe, expect, test } from 'vitest';
import {
    buildSteamRunUrl,
    encodeSteamLaunchArguments,
    isValidSteamRunUrl,
    parseSteamShortcutId,
    shortcutAppIdToGameId,
    uint32FromShortcutAppId,
} from '../../../../../src/custom/steam/steamIds';

const NEGATIVE_SIGNED_APP_ID = -123456789;
const UNSIGNED_APP_ID = '4171510507';
const SHORTCUT_GAME_ID = '17916501202518933504';

describe('Steam shortcut GameID conversion', () => {
    test('converts signed int32 and unsigned appid from shortcuts.vdf without losing high bits', () => {
        expect(uint32FromShortcutAppId(NEGATIVE_SIGNED_APP_ID)?.toString()).toBe(UNSIGNED_APP_ID);
        expect(uint32FromShortcutAppId(UNSIGNED_APP_ID)?.toString()).toBe(UNSIGNED_APP_ID);
        expect(shortcutAppIdToGameId(NEGATIVE_SIGNED_APP_ID)).toBe(SHORTCUT_GAME_ID);
        expect(shortcutAppIdToGameId(UNSIGNED_APP_ID)).toBe(SHORTCUT_GAME_ID);
        expect(shortcutAppIdToGameId(-2147483648)).toBe('9223372036888330240');
        expect(shortcutAppIdToGameId(4294967295)).toBe('18446744069448138752');
    });

    test('parses raw shortcut appids, signed int32, full GameIDs and steam urls', () => {
        expect(parseSteamShortcutId(String(NEGATIVE_SIGNED_APP_ID))).toMatchObject({
            kind: 'raw-shortcut-appid',
            rawAppId: UNSIGNED_APP_ID,
            gameId: SHORTCUT_GAME_ID,
        });
        expect(parseSteamShortcutId(UNSIGNED_APP_ID)).toMatchObject({
            kind: 'raw-shortcut-appid',
            rawAppId: UNSIGNED_APP_ID,
            gameId: SHORTCUT_GAME_ID,
        });
        expect(parseSteamShortcutId(SHORTCUT_GAME_ID)).toMatchObject({
            kind: 'game-id',
            rawAppId: null,
            gameId: SHORTCUT_GAME_ID,
        });
        expect(parseSteamShortcutId(`steam://rungameid/${UNSIGNED_APP_ID}`)).toMatchObject({
            kind: 'raw-shortcut-appid',
            gameId: SHORTCUT_GAME_ID,
        });
        expect(parseSteamShortcutId(`steam://run/${SHORTCUT_GAME_ID}/`)).toMatchObject({
            kind: 'game-id',
            gameId: SHORTCUT_GAME_ID,
        });
    });

    test('rejects invalid and out-of-range IDs', () => {
        expect(parseSteamShortcutId('').kind).toBe('empty');
        expect(parseSteamShortcutId('not-a-number').kind).toBe('invalid');
        expect(parseSteamShortcutId('-2147483649').kind).toBe('invalid');
        expect(parseSteamShortcutId('18446744073709551616').kind).toBe('invalid');
        expect(parseSteamShortcutId('18446744073709551615').kind).toBe('invalid');
        expect(parseSteamShortcutId('12345678901234567890').kind).toBe('invalid');
    });

    test('builds steam://rungameid URL with 64-bit GameID, never raw 32-bit appid', () => {
        const url = buildSteamRunUrl(SHORTCUT_GAME_ID);
        expect(url).toBe(`steam://rungameid/${SHORTCUT_GAME_ID}`);
        expect(url).not.toBe(`steam://rungameid/${UNSIGNED_APP_ID}`);
        expect(isValidSteamRunUrl(url)).toBe(true);
        expect(isValidSteamRunUrl(`steam://rungameid/${UNSIGNED_APP_ID}`)).toBe(true);
        expect(isValidSteamRunUrl(`steam://rungameid/${SHORTCUT_GAME_ID}//arg`)).toBe(true);
        expect(isValidSteamRunUrl('steam://rungameid/not-a-number')).toBe(false);
        expect(() => buildSteamRunUrl('abc')).toThrow();
        expect(() => buildSteamRunUrl('0')).toThrow();
    });

    test('encodes optional //args once with spaces and parentheses quoted', () => {
        const args = ['--doorstop-enabled', 'true', '--doorstop-target-assembly', 'Z:/profiles/My Profile (Test)/BepInEx.dll'];
        const encoded = encodeSteamLaunchArguments(args);
        expect(encoded).not.toContain(' ');
        expect(decodeURIComponent(encoded)).toBe(
            '--doorstop-enabled true --doorstop-target-assembly "Z:/profiles/My Profile (Test)/BepInEx.dll"',
        );
    });
});
