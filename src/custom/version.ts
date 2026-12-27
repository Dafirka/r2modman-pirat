export interface ParsedVersion {
    core: [number, number, number];
    suffix: string | null;
}

function parseCore(part: string): [number, number, number] | null {
    const match = part.match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!match) {
        return null;
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function parseVersion(input: string): ParsedVersion | null {
    const normalized = input.trim().replace(/^v/i, '').split('+')[0]!;
    const dashIndex = normalized.indexOf('-');
    const corePart = dashIndex >= 0 ? normalized.slice(0, dashIndex) : normalized;
    const suffix = dashIndex >= 0 ? normalized.slice(dashIndex + 1) : null;
    const core = parseCore(corePart);
    if (core === null) {
        return null;
    }
    return { core, suffix: suffix && suffix.length > 0 ? suffix : null };
}

function compareSuffixIdentifier(a: string, b: string): number {
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
        return Math.sign(Number(a) - Number(b));
    }
    if (aNumeric) {
        return -1;
    }
    if (bNumeric) {
        return 1;
    }
    return a.localeCompare(b);
}

function compareSuffix(a: string | null, b: string | null): number {
    if (a === null && b === null) {
        return 0;
    }
    // Fork builds use upstream version plus a `-custom.N` suffix.
    // Treat a custom build of the same upstream version as newer than the bare upstream version.
    if (a !== null && b === null) {
        return 1;
    }
    if (a === null && b !== null) {
        return -1;
    }

    const aParts = a!.split('.');
    const bParts = b!.split('.');
    const maxLength = Math.max(aParts.length, bParts.length);
    for (let index = 0; index < maxLength; index++) {
        const aPart = aParts[index];
        const bPart = bParts[index];
        if (aPart === undefined) {
            return -1;
        }
        if (bPart === undefined) {
            return 1;
        }
        const result = compareSuffixIdentifier(aPart, bPart);
        if (result !== 0) {
            return result;
        }
    }
    return 0;
}

/**
 * Compare versions including custom fork suffixes, e.g.:
 *   3.2.22-custom.2 > 3.2.22-custom.1 > 3.2.22
 *   3.2.23-custom.1 > 3.2.22-custom.99
 * Returns a positive number when `a` is newer than `b`, negative when older, 0 when equal.
 */
export function compareVersions(a: string, b: string): number {
    const parsedA = parseVersion(a);
    const parsedB = parseVersion(b);
    if (parsedA === null || parsedB === null) {
        if (parsedA === null && parsedB === null) {
            return a.localeCompare(b);
        }
        return parsedA === null ? -1 : 1;
    }

    for (let index = 0; index < 3; index++) {
        const diff = parsedA.core[index]! - parsedB.core[index]!;
        if (diff !== 0) {
            return Math.sign(diff);
        }
    }

    return compareSuffix(parsedA.suffix, parsedB.suffix);
}

export function isVersionNewer(latest: string, current: string): boolean {
    return compareVersions(latest, current) > 0;
}
