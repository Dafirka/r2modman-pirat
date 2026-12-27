import { describe, expect, test } from 'vitest';
import {
    buildSteamLaunchStrategies,
    describeSteamLaunchStrategy,
    formatSteamLaunchFailures,
    isSteamProcessName,
    sanitizeExternalEnv,
} from '../../../../../src/custom/steam/steamLaunch';

describe('external Steam launch environment cleanup', () => {
    test('removes AppImage and Electron wrapper variables and APPDIR from PATH', () => {
        const sanitized = sanitizeExternalEnv({
            HOME: '/home/tester',
            PATH: '/tmp/.mount_r2mod/usr/bin:/usr/local/bin:/usr/bin',
            LD_LIBRARY_PATH: '/tmp/.mount_r2mod/usr/lib',
            LD_PRELOAD: '/tmp/.mount_r2mod/usr/lib/preload.so',
            LD_AUDIT: '/tmp/.mount_r2mod/usr/lib/audit.so',
            APPDIR: '/tmp/.mount_r2mod',
            APPIMAGE: '/home/tester/r2modman-pirat.AppImage',
            APPIMAGE_EXTRACT_AND_RUN: '1',
            OWD: '/home/tester',
            ARGV0: './r2modman-pirat.AppImage',
            CHROME_WRAPPER: '/home/tester/r2modman-pirat.AppImage',
            ELECTRON_RUN_AS_NODE: '1',
            WAYLAND_DISPLAY: 'wayland-0',
        });

        expect(sanitized.HOME).toBe('/home/tester');
        expect(sanitized.PATH).toBe('/usr/local/bin:/usr/bin');
        expect(sanitized.WAYLAND_DISPLAY).toBe('wayland-0');
        for (const key of [
            'LD_LIBRARY_PATH',
            'LD_PRELOAD',
            'LD_AUDIT',
            'APPDIR',
            'APPIMAGE',
            'APPIMAGE_EXTRACT_AND_RUN',
            'OWD',
            'ARGV0',
            'CHROME_WRAPPER',
            'ELECTRON_RUN_AS_NODE',
        ]) {
            expect(sanitized[key]).toBeUndefined();
        }
    });

    test('does not mutate the input environment', () => {
        const input: Record<string, string | undefined> = {
            PATH: '/app/usr/bin:/usr/bin',
            APPDIR: '/app',
            APPIMAGE: '/tmp/app.AppImage',
            HOME: '/home/tester',
        };
        sanitizeExternalEnv(input);
        expect(input.APPDIR).toBe('/app');
        expect(input.APPIMAGE).toBe('/tmp/app.AppImage');
        expect(input.PATH).toBe('/app/usr/bin:/usr/bin');
    });
});

describe('Steam launch strategy selection', () => {
    test('prefers native steam, then flatpak, then xdg-open with handler, then shell fallback', () => {
        const strategies = buildSteamLaunchStrategies({
            url: 'steam://rungameid/17916501202518933504',
            steamExecutablePaths: ['/usr/bin/steam', '/usr/bin/steam', '/home/tester/.local/share/Steam/steam.sh'],
            flatpakExecutablePath: '/usr/bin/flatpak',
            flatpakSteamInstalled: true,
            xdgOpenPath: '/usr/bin/xdg-open',
            hasSteamSchemeHandler: true,
        });

        expect(strategies.map(strategy => strategy.kind)).toEqual(['steam', 'steam', 'flatpak', 'xdg-open', 'shell']);
        expect(strategies[0]).toEqual({
            kind: 'steam',
            command: '/usr/bin/steam',
            args: ['steam://rungameid/17916501202518933504'],
        });
        expect(strategies[2]).toEqual({
            kind: 'flatpak',
            command: '/usr/bin/flatpak',
            args: ['run', 'com.valvesoftware.Steam', 'steam://rungameid/17916501202518933504'],
        });
        expect(strategies[3]).toEqual({
            kind: 'xdg-open',
            command: '/usr/bin/xdg-open',
            args: ['steam://rungameid/17916501202518933504'],
        });
        expect(strategies[4]).toEqual({
            kind: 'shell',
            command: null,
            args: ['steam://rungameid/17916501202518933504'],
        });
    });

    test('skips flatpak when Steam flatpak app is missing and xdg-open when no steam:// handler is registered', () => {
        const strategies = buildSteamLaunchStrategies({
            url: 'steam://rungameid/17916501202518933504',
            steamExecutablePaths: [],
            flatpakExecutablePath: '/usr/bin/flatpak',
            flatpakSteamInstalled: false,
            xdgOpenPath: '/usr/bin/xdg-open',
            hasSteamSchemeHandler: false,
        });
        expect(strategies.map(strategy => strategy.kind)).toEqual(['shell']);
    });

    test('detects Steam process names', () => {
        expect(isSteamProcessName('steam')).toBe(true);
        expect(isSteamProcessName('steamwebhelper')).toBe(true);
        expect(isSteamProcessName('steam.sh')).toBe(true);
        expect(isSteamProcessName('r2modman')).toBe(false);
        expect(isSteamProcessName('wine')).toBe(false);
    });

    test('formats diagnostics with every failed strategy', () => {
        const text = formatSteamLaunchFailures('steam://rungameid/1', [
            { strategy: 'steam (/usr/bin/steam)', reason: 'exit code 1: failed' },
            { strategy: 'shell.openExternal', reason: 'no handler' },
        ]);
        expect(text).toContain('steam (/usr/bin/steam): exit code 1: failed');
        expect(text).toContain('shell.openExternal: no handler');
        expect(describeSteamLaunchStrategy({ kind: 'flatpak', command: '/usr/bin/flatpak', args: [] }))
            .toContain('com.valvesoftware.Steam');
    });
});
