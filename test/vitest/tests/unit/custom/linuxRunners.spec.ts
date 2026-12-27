import { describe, expect, test } from 'vitest';
import {
    basenamePosixPath,
    classifyRunnerExecutable,
    deriveProtonSteamRoot,
    detectLinuxRunners,
    dirnamePosixPath,
    getProtonRunnerLabel,
    isWindowsExecutablePath,
    RunnerDetectionFs,
} from '../../../../../src/custom/launch/LinuxRunners';
import {
    buildProtonPrefixPath,
    buildRunnerInvocation,
    getDefaultWineDllOverrides,
    resolveWrapperTokens,
} from '../../../../../src/custom/launch/LinuxRunnerCommand';

class FakeRunnerFs implements RunnerDetectionFs {
    private files = new Set<string>();
    private executableFiles = new Set<string>();
    private dirs = new Map<string, Set<string>>();

    addFile(filePath: string, executable = true): this {
        const normalized = filePath.replace(/\/+/g, '/');
        this.files.add(normalized);
        if (executable) {
            this.executableFiles.add(normalized);
        }

        let childName = basenamePosixPath(normalized);
        let dir = dirnamePosixPath(normalized);
        while (dir && dir !== '.') {
            if (!this.dirs.has(dir)) {
                this.dirs.set(dir, new Set());
            }
            this.dirs.get(dir)!.add(childName);
            if (dir === '/') {
                break;
            }
            childName = basenamePosixPath(dir);
            dir = dirnamePosixPath(dir);
        }
        return this;
    }

    async exists(filePath: string): Promise<boolean> {
        const normalized = filePath.replace(/\/+/g, '/');
        return this.files.has(normalized) || this.dirs.has(normalized);
    }

    async isExecutable(filePath: string): Promise<boolean> {
        return this.executableFiles.has(filePath.replace(/\/+/g, '/'));
    }

    async readdir(directory: string): Promise<string[]> {
        return [...(this.dirs.get(directory.replace(/\/+/g, '/')) ?? [])];
    }

    async realpath(filePath: string): Promise<string> {
        return filePath.replace(/\/+/g, '/');
    }
}

describe('Linux runner detection', () => {
    test('detects wine, umu-run, Proton and GE-Proton including Flatpak Steam paths', async () => {
        const home = '/home/tester';
        const fs = new FakeRunnerFs()
            .addFile('/usr/local/bin/umu-run')
            .addFile('/usr/bin/wine')
            .addFile('/usr/bin/wine64')
            .addFile(`${home}/.local/share/Steam/steamapps/common/Proton - Experimental/proton`)
            .addFile(`${home}/.local/share/Steam/compatibilitytools.d/GE-Proton9-20/proton`)
            .addFile(`${home}/.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/common/Proton 9.0/proton`)
            .addFile(`${home}/.local/share/Steam/steamapps/common/NotProton/readme.txt`);

        const runners = await detectLinuxRunners(fs, {
            homeDir: home,
            pathEnv: '/usr/local/bin:/usr/bin',
            steamDirectory: null,
            flatpakId: null,
        });

        expect(runners.map(runner => runner.type)).toEqual(['wine', 'umu-run', 'proton', 'proton', 'proton']);
        expect(runners.find(runner => runner.type === 'wine')?.executablePath).toBe('/usr/bin/wine');
        expect(runners.find(runner => runner.type === 'umu-run')?.executablePath).toBe('/usr/local/bin/umu-run');

        const geProton = runners.find(runner => runner.name === 'GE-Proton9-20');
        expect(geProton).toBeDefined();
        expect(geProton?.steamRoot).toBe(`${home}/.local/share/Steam`);
        expect(geProton?.isFlatpakSteam).toBe(false);

        const flatpakProton = runners.find(runner => runner.name === 'Proton 9.0');
        expect(flatpakProton).toBeDefined();
        expect(flatpakProton?.steamRoot).toBe(`${home}/.var/app/com.valvesoftware.Steam/.local/share/Steam`);
        expect(flatpakProton?.isFlatpakSteam).toBe(true);
    });

    test('ignores non-executable files and missing runners', async () => {
        const fs = new FakeRunnerFs()
            .addFile('/usr/bin/wine', false)
            .addFile('/opt/Proton/proton', false);
        const runners = await detectLinuxRunners(fs, {
            homeDir: '/home/tester',
            pathEnv: '/usr/bin',
            steamDirectory: null,
            flatpakId: null,
        });
        expect(runners).toEqual([]);
    });

    test('classifies runner executables and derives Proton Steam roots', () => {
        expect(classifyRunnerExecutable('/usr/bin/wine')).toBe('wine');
        expect(classifyRunnerExecutable('/usr/bin/wine64')).toBe('wine');
        expect(classifyRunnerExecutable('/usr/local/bin/umu-run')).toBe('umu-run');
        expect(classifyRunnerExecutable('/opt/Proton - Experimental/proton')).toBe('proton');
        expect(classifyRunnerExecutable('/home/user/my-wrapper.sh')).toBe('custom');

        expect(deriveProtonSteamRoot('/home/user/.local/share/Steam/steamapps/common/Proton - Experimental/proton'))
            .toBe('/home/user/.local/share/Steam');
        expect(deriveProtonSteamRoot('/home/user/.local/share/Steam/compatibilitytools.d/GE-Proton9-20/proton'))
            .toBe('/home/user/.local/share/Steam');
        expect(deriveProtonSteamRoot('/home/user/.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/common/Proton 9.0/proton'))
            .toBe('/home/user/.var/app/com.valvesoftware.Steam/.local/share/Steam');
        expect(deriveProtonSteamRoot('/opt/custom/proton')).toBeNull();
        expect(getProtonRunnerLabel('/steam/compatibilitytools.d/GE-Proton9-20/proton')).toBe('GE-Proton9-20');
        expect(isWindowsExecutablePath('/games/Game (Early Access)/Game.exe')).toBe(true);
        expect(isWindowsExecutablePath('/games/Game/Game.x86_64')).toBe(false);
    });
});

describe('Linux runner command construction', () => {
    test('keeps paths with spaces and parentheses as exact argv elements', async () => {
        const gameExe = '/games/Game Name (Early Access)/Game.exe';
        const script = '/games/Game Name (Early Access)/run game.sh';
        const tokens = await resolveWrapperTokens(script, async candidate => candidate === script);
        expect(tokens).toEqual([script]);

        const invocation = buildRunnerInvocation({
            runnerType: 'wine',
            wrapperTokens: tokens,
            executablePath: gameExe,
            gameArgs: ['--doorstop-enabled', 'true', '--doorstop-target-assembly', 'Z:/profiles/My Profile/BepInEx.dll'],
            baseEnv: {},
            defaultWineDllOverrides: getDefaultWineDllOverrides('bepinex'),
        });

        expect(invocation.command).toBe(script);
        expect(invocation.args).toEqual([
            gameExe,
            '--doorstop-enabled',
            'true',
            '--doorstop-target-assembly',
            'Z:/profiles/My Profile/BepInEx.dll',
        ]);
        expect(invocation.env.WINEDLLOVERRIDES).toBe('winhttp=n,b');
        expect(invocation.env.STEAM_COMPAT_CLIENT_INSTALL_PATH).toBeUndefined();
    });

    test('parses quoted wrapper commands and arguments', async () => {
        const tokens = await resolveWrapperTokens('"/opt/My Runners/wine custom" --version', async () => false);
        expect(tokens).toEqual(['/opt/My Runners/wine custom', '--version']);
    });

    test('sets WINEDLLOVERRIDES only when the user did not override it', () => {
        const base = {
            runnerType: 'wine' as const,
            wrapperTokens: ['/usr/bin/wine'],
            executablePath: '/games/Game/Game.exe',
            gameArgs: [],
            protonSteamRoot: null,
            protonPrefixPath: null,
            defaultWineDllOverrides: 'winhttp=n,b',
        };
        expect(buildRunnerInvocation({ ...base, baseEnv: {} }).env.WINEDLLOVERRIDES).toBe('winhttp=n,b');
        expect(buildRunnerInvocation({ ...base, baseEnv: { WINEDLLOVERRIDES: 'winmm=n,b' } }).env.WINEDLLOVERRIDES)
            .toBe('winmm=n,b');
        expect(getDefaultWineDllOverrides('gdweave')).toBe('winhttp=n,b;winmm=n,b');
    });

    test('configures Proton run arguments and Steam compatibility environment', () => {
        const protonPath = '/home/user/.local/share/Steam/steamapps/common/Proton - Experimental/proton';
        const prefixPath = '/data/custom-launch/proton-prefixes/game/Default/Proton_-_Experimental-12345678';
        const gameExe = '/games/Game Name (Early Access)/Game.exe';
        const invocation = buildRunnerInvocation({
            runnerType: 'proton',
            wrapperTokens: [protonPath],
            executablePath: gameExe,
            gameArgs: ['--doorstop-enabled', 'true'],
            baseEnv: {},
            protonSteamRoot: '/home/user/.local/share/Steam',
            protonPrefixPath: prefixPath,
            defaultWineDllOverrides: getDefaultWineDllOverrides('bepinex'),
        });

        expect(invocation.command).toBe(protonPath);
        expect(invocation.args).toEqual(['run', gameExe, '--doorstop-enabled', 'true']);
        expect(invocation.env.STEAM_COMPAT_CLIENT_INSTALL_PATH).toBe('/home/user/.local/share/Steam');
        expect(invocation.env.STEAM_COMPAT_DATA_PATH).toBe(prefixPath);
        expect(invocation.env.WINEDLLOVERRIDES).toBe('winhttp=n,b');

        const withExplicitRun = buildRunnerInvocation({
            runnerType: 'proton',
            wrapperTokens: [protonPath, 'run'],
            executablePath: gameExe,
            gameArgs: [],
            baseEnv: {},
            protonSteamRoot: '/home/user/.local/share/Steam',
            protonPrefixPath: prefixPath,
            defaultWineDllOverrides: 'winhttp=n,b',
        });
        expect(withExplicitRun.args).toEqual(['run', gameExe]);
    });

    test('uses separate Proton prefixes for different runner versions', () => {
        const first = buildProtonPrefixPath(
            '/data',
            'riskofrain2',
            'Default',
            '/home/user/.local/share/Steam/steamapps/common/Proton - Experimental/proton',
        );
        const second = buildProtonPrefixPath(
            '/data',
            'riskofrain2',
            'Default',
            '/home/user/.local/share/Steam/compatibilitytools.d/GE-Proton9-20/proton',
        );
        expect(first).not.toBe(second);
        expect(first).toContain('/custom-launch/proton-prefixes/riskofrain2/Default/');
        expect(second).toContain('GE-Proton9-20');
    });
});
