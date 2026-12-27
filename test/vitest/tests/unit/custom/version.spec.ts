import { describe, expect, test } from 'vitest';
import { compareVersions, isVersionNewer, parseVersion } from '../../../../../src/custom/version';

describe('custom fork version comparison', () => {
    test('parses upstream and custom versions', () => {
        expect(parseVersion('v3.2.22-custom.1')).toEqual({ core: [3, 2, 22], suffix: 'custom.1' });
        expect(parseVersion('3.2.22')).toEqual({ core: [3, 2, 22], suffix: null });
    });

    test('custom suffix increments correctly', () => {
        expect(compareVersions('3.2.15-custom.2', '3.2.15-custom.1')).toBeGreaterThan(0);
        expect(compareVersions('3.2.15-custom.1', '3.2.15-custom.2')).toBeLessThan(0);
        expect(compareVersions('3.2.15-custom.2', '3.2.15-custom.2')).toBe(0);
    });

    test('custom build of same upstream version is newer than bare upstream version', () => {
        expect(compareVersions('3.2.22-custom.1', '3.2.22')).toBeGreaterThan(0);
        expect(isVersionNewer('3.2.22-custom.1', '3.2.22')).toBe(true);
    });

    test('newer upstream core wins over older custom suffix', () => {
        expect(compareVersions('3.2.23', '3.2.22-custom.99')).toBeGreaterThan(0);
        expect(compareVersions('3.2.23-custom.1', '3.2.22-custom.99')).toBeGreaterThan(0);
        expect(isVersionNewer('3.2.22-custom.2', '3.2.22-custom.1')).toBe(true);
        expect(isVersionNewer('3.2.22-custom.1', '3.2.22-custom.2')).toBe(false);
    });
});
