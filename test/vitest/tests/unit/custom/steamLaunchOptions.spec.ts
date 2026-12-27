import { describe, expect, test } from 'vitest';
import {
    auditSteamLaunchOptions,
    buildSteamLaunchOptions,
    findShortcutEntry,
    tokenizeSteamLaunchOptions,
} from '../../../../../src/custom/steam/steamLaunchOptions';

const MOD_ARGS = [
    '--doorstop-enabled',
    'true',
    '--doorstop-target-assembly',
    'Z:/profiles/My Profile (Test)/BepInEx.dll',
];

describe('Steam LaunchOptions builder', () => {
    test('adds WINEDLLOVERRIDES and safely quoted Doorstop args without duplicate %command%', () => {
        const options = buildSteamLaunchOptions({
            existingLaunchOptions: '',
            mode: 'modded',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        });

        expect(options).toBe(
            'WINEDLLOVERRIDES="winhttp=n,b" %command% --doorstop-enabled true '
            + '--doorstop-target-assembly "Z:/profiles/My Profile (Test)/BepInEx.dll"',
        );
        expect(options.match(/%command%/g)).toHaveLength(1);
        expect(tokenizeSteamLaunchOptions(options)).toContain('Z:/profiles/My Profile (Test)/BepInEx.dll');
    });

    test('preserves user flags and their own WINEDLLOVERRIDES without duplicating command placeholder', () => {
        const options = buildSteamLaunchOptions({
            existingLaunchOptions: 'WINEDLLOVERRIDES="winhttp,version=n,b" %command% -windowed --foo=bar',
            mode: 'modded',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        });

        expect(options).toContain('WINEDLLOVERRIDES="winhttp,version=n,b"');
        expect(options).not.toContain('WINEDLLOVERRIDES="winhttp=n,b"');
        expect(options.match(/%command%/g)).toHaveLength(1);
        expect(options).toContain('-windowed --foo=bar');
        expect(options).toContain('"Z:/profiles/My Profile (Test)/BepInEx.dll"');
    });

    test('adds override before an existing %command% and keeps existing user arguments', () => {
        const options = buildSteamLaunchOptions({
            existingLaunchOptions: '%command% -windowed',
            mode: 'modded',
            loaderArgs: ['--melonloader.basedir', '/profiles/My Profile (Test)'],
            includeWineDllOverride: true,
        });

        expect(options).toBe(
            'WINEDLLOVERRIDES="winhttp=n,b" %command% -windowed '
            + '--melonloader.basedir "/profiles/My Profile (Test)"',
        );
        expect(options.match(/%command%/g)).toHaveLength(1);
    });

    test('adds %command% when existing user flags and env have none, and handles existing override without %command%', () => {
        expect(buildSteamLaunchOptions({
            existingLaunchOptions: '-windowed',
            mode: 'modded',
            loaderArgs: ['--doorstop-enabled', 'true'],
            includeWineDllOverride: true,
        })).toBe('WINEDLLOVERRIDES="winhttp=n,b" %command% -windowed --doorstop-enabled true');

        const options = buildSteamLaunchOptions({
            existingLaunchOptions: 'WINEDLLOVERRIDES="custom=n,b" -windowed',
            mode: 'modded',
            loaderArgs: ['--doorstop-enabled', 'true'],
            includeWineDllOverride: true,
        });
        expect(options).toContain('WINEDLLOVERRIDES="custom=n,b"');
        expect(options).toContain('%command% -windowed --doorstop-enabled true');
        expect(options.match(/%command%/g)).toHaveLength(1);
    });

    test('does not duplicate loader arguments already present in existing LaunchOptions', () => {
        const existing = `WINEDLLOVERRIDES="winhttp=n,b" %command% ${MOD_ARGS[0]} ${MOD_ARGS[1]} ${MOD_ARGS[2]} "${MOD_ARGS[3]}"`;
        const options = buildSteamLaunchOptions({
            existingLaunchOptions: existing,
            mode: 'modded',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        });
        expect(options).toBe(existing);
        expect(options.match(/--doorstop-enabled/g)).toHaveLength(1);
    });

    test('vanilla mode does not add mods, override or loader args but preserves existing user flags', () => {
        expect(buildSteamLaunchOptions({
            existingLaunchOptions: '',
            mode: 'vanilla',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        })).toBe('');

        expect(buildSteamLaunchOptions({
            existingLaunchOptions: '-windowed',
            mode: 'vanilla',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        })).toBe('-windowed');

        expect(buildSteamLaunchOptions({
            existingLaunchOptions: '%command% -windowed',
            mode: 'vanilla',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        })).toBe('%command% -windowed');
    });

    test('respects user r2modman launch args without duplicating them', () => {
        const first = buildSteamLaunchOptions({
            existingLaunchOptions: '',
            mode: 'modded',
            loaderArgs: ['--doorstop-enabled', 'true'],
            userArgs: ['-windowed'],
            includeWineDllOverride: true,
        });
        expect(first).toContain('%command% --doorstop-enabled true -windowed');

        const second = buildSteamLaunchOptions({
            existingLaunchOptions: '%command% -windowed',
            mode: 'modded',
            loaderArgs: ['--doorstop-enabled', 'true'],
            userArgs: ['-windowed'],
            includeWineDllOverride: true,
        });
        expect(second.match(/-windowed/g)).toHaveLength(1);
    });
});

describe('Steam LaunchOptions audit', () => {
    test('reports missing WINEDLLOVERRIDES and loader arguments', () => {
        const emptyAudit = auditSteamLaunchOptions('', MOD_ARGS, true);
        expect(emptyAudit.ok).toBe(false);
        expect(emptyAudit.missingWineDllOverride).toBe(true);
        expect(emptyAudit.missingLoaderArgs).toEqual(MOD_ARGS);
    });

    test('accepts generated modded LaunchOptions and custom winhttp override', () => {
        const generated = buildSteamLaunchOptions({
            existingLaunchOptions: '',
            mode: 'modded',
            loaderArgs: MOD_ARGS,
            includeWineDllOverride: true,
        });
        const audit = auditSteamLaunchOptions(generated, MOD_ARGS, true);
        expect(audit).toEqual({
            ok: true,
            hasWineDllOverride: true,
            missingWineDllOverride: false,
            missingLoaderArgs: [],
        });

        const customOverride = auditSteamLaunchOptions(
            `WINEDLLOVERRIDES="winhttp,version=n,b" %command% ${MOD_ARGS.slice(0, 3).join(' ')} "${MOD_ARGS[3]}"`,
            MOD_ARGS,
            true,
        );
        expect(customOverride.ok).toBe(true);
        expect(customOverride.hasWineDllOverride).toBe(true);
    });

    test('rejects WINEDLLOVERRIDES without winhttp', () => {
        const audit = auditSteamLaunchOptions(
            `WINEDLLOVERRIDES="winmm=n,b" %command% ${MOD_ARGS.join(' ')}`,
            MOD_ARGS,
            true,
        );
        expect(audit.ok).toBe(false);
        expect(audit.missingWineDllOverride).toBe(true);
    });

    test('finds shortcuts by gameId, raw appId or shortcutId', () => {
        const entries = [
            { shortcutId: '0', appId: '111', gameId: '111000000000', name: 'A' },
            { shortcutId: '1', appId: '222', gameId: '222000000000', name: 'B' },
        ];
        expect(findShortcutEntry(entries, { gameId: '222000000000' })?.shortcutId).toBe('1');
        expect(findShortcutEntry(entries, { appId: '111' })?.shortcutId).toBe('0');
        expect(findShortcutEntry(entries, { shortcutId: '1' })?.shortcutId).toBe('1');
        expect(findShortcutEntry(entries, { gameId: 'unknown' })).toBeUndefined();
    });
});
