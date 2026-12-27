import { app, BrowserWindow, ipcMain, net } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import electronUpdater from 'electron-updater';
import {
    FORK_OWNER,
    FORK_RELEASES_API_URL,
    FORK_RELEASES_URL,
    FORK_REPO,
    LINUX_LOCAL_APPIMAGE_NAME,
    UPDATE_CACHE_TTL_MS,
    UPDATE_FAILURE_BACKOFF_MS,
    UPDATE_STARTUP_DEBOUNCE_MS,
} from '../constants';
import { isVersionNewer, parseVersion } from '../version';

export interface GithubReleaseAsset {
    name: string;
    url: string;
    size: number;
}

export interface GithubReleaseInfo {
    tagName: string;
    version: string;
    htmlUrl: string;
    publishedAt: string;
    assets: GithubReleaseAsset[];
}

interface UpdateCacheFile {
    checkedAt: number;
    failedAt?: number | undefined;
    release?: GithubReleaseInfo | undefined;
}

export interface UpdateCheckResult {
    currentVersion: string;
    latestVersion: string | null;
    tagName: string | null;
    available: boolean;
    releaseUrl: string;
    assetName: string | null;
    latestPublishedAt: string | null;
}

export interface UpdateDownloadResult {
    status: 'ready' | 'up-to-date' | 'unsupported' | 'error';
    version?: string;
    releaseUrl?: string;
    reason?: string;
    message?: string;
}

export interface UpdateProgressPayload {
    stage: 'downloading' | 'ready';
    version: string;
    percent: number | null;
}

interface PreparedUpdate {
    version: string;
    releaseUrl: string;
    assetName: string;
    targetPath: string;
    partialPath: string;
    extractAndRun: boolean;
}

let browserWindow: BrowserWindow | null = null;
let cacheLoaded = false;
let cache: UpdateCacheFile = { checkedAt: 0 };
let cacheFile: string | null = null;
let checkInFlight: Promise<GithubReleaseInfo | null> | null = null;
let downloadInFlight: Promise<UpdateDownloadResult> | null = null;
let preparedUpdate: PreparedUpdate | null = null;
let ipcHooked = false;
let forkAutoUpdaterConfigured = false;

function getCacheFilePath(): string {
    if (cacheFile === null) {
        cacheFile = path.join(app.getPath('userData'), 'r2modman-pirat-update-cache.json');
    }
    return cacheFile;
}

async function loadCache(): Promise<void> {
    if (cacheLoaded) {
        return;
    }
    cacheLoaded = true;
    try {
        const raw = await fsp.readFile(getCacheFilePath(), 'utf8');
        const parsed = JSON.parse(raw) as UpdateCacheFile;
        if (parsed && typeof parsed === 'object') {
            const parsedRelease = parsed.release;
            const validRelease = parsedRelease
                && typeof parsedRelease.tagName === 'string'
                && typeof parsedRelease.version === 'string'
                && Array.isArray(parsedRelease.assets)
                ? parsedRelease
                : undefined;
            cache = {
                checkedAt: typeof parsed.checkedAt === 'number' ? parsed.checkedAt : 0,
                failedAt: typeof parsed.failedAt === 'number' ? parsed.failedAt : undefined,
                release: validRelease,
            };
        }
    } catch {
        // Missing or corrupt cache is fine; we simply check again.
    }
}

async function persistCache(): Promise<void> {
    try {
        await fsp.mkdir(path.dirname(getCacheFilePath()), { recursive: true });
        await fsp.writeFile(getCacheFilePath(), JSON.stringify(cache), 'utf8');
    } catch {
        // Cache failures must never break startup or updates.
    }
}

async function fetchLatestReleaseFromGitHub(): Promise<GithubReleaseInfo> {
    const response = await net.fetch(FORK_RELEASES_API_URL, {
        headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'r2modman-pirat-updater',
            'X-GitHub-Api-Version': '2022-11-28',
        },
    });
    if (!response.ok) {
        throw new Error(`GitHub API returned ${response.status}`);
    }
    const data: any = await response.json();
    const tagName = typeof data?.tag_name === 'string' ? data.tag_name : '';
    if (!tagName) {
        throw new Error('Latest release has no tag_name');
    }
    const normalizedVersion = tagName.replace(/^v/i, '');
    const assets: GithubReleaseAsset[] = Array.isArray(data.assets)
        ? data.assets
            .filter((asset: any) => asset && typeof asset.name === 'string' && typeof asset.browser_download_url === 'string')
            .map((asset: any) => ({
                name: asset.name as string,
                url: asset.browser_download_url as string,
                size: typeof asset.size === 'number' ? asset.size : 0,
            }))
        : [];

    return {
        tagName,
        version: normalizedVersion,
        htmlUrl: typeof data.html_url === 'string' && data.html_url.length > 0 ? data.html_url : FORK_RELEASES_URL,
        publishedAt: typeof data.published_at === 'string' ? data.published_at : '',
        assets,
    };
}

async function getLatestRelease(force: boolean): Promise<GithubReleaseInfo | null> {
    await loadCache();
    const now = Date.now();

    if (checkInFlight !== null) {
        return await checkInFlight;
    }

    if (force) {
        if (cache.release && now - cache.checkedAt < UPDATE_STARTUP_DEBOUNCE_MS) {
            return cache.release;
        }
        if (!cache.release && cache.failedAt && now - cache.failedAt < UPDATE_STARTUP_DEBOUNCE_MS) {
            return null;
        }
    } else {
        if (cache.release && now - cache.checkedAt < UPDATE_CACHE_TTL_MS) {
            return cache.release;
        }
        if (cache.failedAt && now - cache.failedAt < UPDATE_FAILURE_BACKOFF_MS) {
            return cache.release ?? null;
        }
    }

    const pendingCheck = (async () => {
        try {
            const release = await fetchLatestReleaseFromGitHub();
            cache = { checkedAt: Date.now(), release };
            await persistCache();
            return release;
        } catch {
            cache.failedAt = Date.now();
            await persistCache();
            return cache.release ?? null;
        } finally {
            checkInFlight = null;
        }
    })();

    checkInFlight = pendingCheck;
    return await pendingCheck;
}

function getCurrentVersion(): string {
    try {
        return app.getVersion();
    } catch {
        return '0.0.0';
    }
}

function selectReleaseAsset(release: GithubReleaseInfo): GithubReleaseAsset | null {
    const assets = release.assets;
    if (process.platform === 'win32') {
        return assets.find(asset => /setup.*\.exe$/i.test(asset.name))
            ?? assets.find(asset => /\.exe$/i.test(asset.name))
            ?? null;
    }
    if (process.platform === 'linux') {
        return assets.find(asset => /\.appimage$/i.test(asset.name) && /(x86_64|amd64|x64)/i.test(asset.name))
            ?? assets.find(asset => /\.appimage$/i.test(asset.name))
            ?? null;
    }
    return assets.find(asset => /\.(dmg|zip)$/i.test(asset.name)) ?? null;
}

export async function checkForCustomUpdates(force = false): Promise<UpdateCheckResult> {
    const currentVersion = getCurrentVersion();
    const release = await getLatestRelease(force);
    if (release === null) {
        return {
            currentVersion,
            latestVersion: null,
            tagName: null,
            available: false,
            releaseUrl: FORK_RELEASES_URL,
            assetName: null,
            latestPublishedAt: null,
        };
    }
    const latestVersion = release.version;
    const available = parseVersion(latestVersion) !== null
        && parseVersion(currentVersion) !== null
        && isVersionNewer(latestVersion, currentVersion);
    const asset = selectReleaseAsset(release);
    return {
        currentVersion,
        latestVersion,
        tagName: release.tagName,
        available,
        releaseUrl: release.htmlUrl || FORK_RELEASES_URL,
        assetName: asset?.name ?? null,
        latestPublishedAt: release.publishedAt || null,
    };
}

function sendProgress(payload: UpdateProgressPayload): void {
    if (browserWindow && !browserWindow.isDestroyed()) {
        browserWindow.webContents.send('custom:updater:progress', payload);
    }
}

async function canWritePath(targetPath: string): Promise<boolean> {
    try {
        const parent = path.dirname(targetPath);
        await fsp.mkdir(parent, { recursive: true });
        await fsp.access(parent, fs.constants.W_OK);
        try {
            await fsp.access(targetPath, fs.constants.W_OK);
        } catch (error: any) {
            if (error?.code !== 'ENOENT') {
                return false;
            }
        }
        return true;
    } catch {
        return false;
    }
}

async function resolveLinuxTarget(): Promise<string | null> {
    const candidates: string[] = [];
    if (process.env.APPIMAGE) {
        candidates.push(process.env.APPIMAGE);
    }
    const localBinTarget = path.join(os.homedir(), '.local', 'bin', LINUX_LOCAL_APPIMAGE_NAME);
    if (!candidates.includes(localBinTarget)) {
        candidates.push(localBinTarget);
    }

    for (const candidate of candidates) {
        try {
            await fsp.access(candidate, fs.constants.F_OK);
        } catch {
            continue;
        }
        if (await canWritePath(candidate)) {
            return candidate;
        }
    }
    return null;
}

function isExtractAndRunNeeded(): boolean {
    if (process.env.APPIMAGE_EXTRACT_AND_RUN === '1') {
        return true;
    }
    if (process.argv.includes('--appimage-extract-and-run')) {
        return true;
    }
    try {
        return !fs.existsSync('/dev/fuse');
    } catch {
        return true;
    }
}

async function prepareUpdateTarget(version: string): Promise<{ targetPath: string; partialPath: string; extractAndRun: boolean } | { unsupported: string }> {
    if (!app.isPackaged || process.env.DEV) {
        return { unsupported: 'dev' };
    }

    if (process.platform === 'linux') {
        if (process.env.FLATPAK_ID) {
            return { unsupported: 'flatpak' };
        }
        const targetPath = await resolveLinuxTarget();
        if (targetPath === null) {
            return { unsupported: 'not-writable' };
        }
        const partialPath = path.join(path.dirname(targetPath), `.${path.basename(targetPath)}.update.partial`);
        await fsp.rm(partialPath, { force: true }).catch(() => undefined);
        return { targetPath, partialPath, extractAndRun: isExtractAndRunNeeded() };
    }

    if (process.platform === 'win32') {
        const safeVersion = version.replace(/[^a-zA-Z0-9._-]/g, '_');
        const targetPath = path.join(app.getPath('temp'), `r2modman-pirat-Setup-${safeVersion}.exe`);
        if (!(await canWritePath(targetPath))) {
            return { unsupported: 'not-writable' };
        }
        await fsp.rm(targetPath, { force: true }).catch(() => undefined);
        return { targetPath, partialPath: targetPath, extractAndRun: false };
    }

    return { unsupported: 'unsupported' };
}

async function downloadAssetToFile(
    asset: GithubReleaseAsset,
    destination: string,
    version: string,
): Promise<void> {
    const response = await net.fetch(asset.url);
    if (!response.ok) {
        throw new Error(`Download failed with status ${response.status}`);
    }
    if (!response.body) {
        throw new Error('Download response has no body');
    }

    const totalBytesHeader = Number(response.headers.get('content-length') || '0');
    const totalBytes = Number.isFinite(totalBytesHeader) && totalBytesHeader > 0 ? totalBytesHeader : asset.size;
    await fsp.mkdir(path.dirname(destination), { recursive: true });

    let downloadedBytes = 0;
    let lastProgressSent = 0;
    const sendCurrentProgress = (force = false) => {
        const now = Date.now();
        if (!force && now - lastProgressSent < 150) {
            return;
        }
        lastProgressSent = now;
        const percent = totalBytes > 0
            ? Math.max(0, Math.min(100, Math.floor((downloadedBytes / totalBytes) * 100)))
            : null;
        sendProgress({ stage: 'downloading', version, percent });
    };

    const tracker = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            downloadedBytes += chunk.length;
            sendCurrentProgress();
            callback(null, chunk);
        },
    });

    try {
        const nodeStream = Readable.fromWeb(response.body as any);
        await pipeline(nodeStream, tracker, fs.createWriteStream(destination));
        sendCurrentProgress(true);
    } catch (error) {
        await fsp.rm(destination, { force: true }).catch(() => undefined);
        throw error;
    }
}

async function performDownloadAndPrepare(): Promise<UpdateDownloadResult> {
    const release = await getLatestRelease(false);
    if (release === null) {
        return { status: 'error', message: 'Unable to check releases', releaseUrl: FORK_RELEASES_URL };
    }

    const currentVersion = getCurrentVersion();
    if (!(parseVersion(release.version) !== null && parseVersion(currentVersion) !== null && isVersionNewer(release.version, currentVersion))) {
        return { status: 'up-to-date', version: currentVersion, releaseUrl: release.htmlUrl || FORK_RELEASES_URL };
    }

    const asset = selectReleaseAsset(release);
    if (asset === null) {
        return { status: 'unsupported', reason: 'no-asset', releaseUrl: release.htmlUrl || FORK_RELEASES_URL };
    }

    const target = await prepareUpdateTarget(release.version);
    if ('unsupported' in target) {
        return { status: 'unsupported', reason: target.unsupported, releaseUrl: release.htmlUrl || FORK_RELEASES_URL };
    }

    try {
        await downloadAssetToFile(asset, target.partialPath, release.version);
        if (process.platform === 'linux') {
            await fsp.chmod(target.partialPath, 0o755);
        }
        preparedUpdate = {
            version: release.version,
            releaseUrl: release.htmlUrl || FORK_RELEASES_URL,
            assetName: asset.name,
            targetPath: target.targetPath,
            partialPath: target.partialPath,
            extractAndRun: target.extractAndRun,
        };
        sendProgress({ stage: 'ready', version: release.version, percent: 100 });
        return { status: 'ready', version: release.version, releaseUrl: preparedUpdate.releaseUrl };
    } catch (error: any) {
        await fsp.rm(target.partialPath, { force: true }).catch(() => undefined);
        return {
            status: 'error',
            message: typeof error?.message === 'string' ? error.message : String(error),
            releaseUrl: release.htmlUrl || FORK_RELEASES_URL,
        };
    }
}

function shellQuote(value: string): string {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function restartWithPreparedUpdate(): Promise<{ ok: boolean; message?: string }> {
    if (preparedUpdate === null) {
        return { ok: false, message: 'No downloaded update is ready' };
    }

    const update = preparedUpdate;

    if (process.platform === 'win32') {
        try {
            await new Promise<void>((resolve, reject) => {
                const child = spawn(update.targetPath, [], {
                    detached: true,
                    stdio: 'ignore',
                    windowsHide: false,
                });
                child.once('error', reject);
                child.once('spawn', () => {
                    child.unref();
                    resolve();
                });
            });
            setTimeout(() => app.quit(), 500);
            return { ok: true };
        } catch (error: any) {
            return { ok: false, message: typeof error?.message === 'string' ? error.message : String(error) };
        }
    }

    if (process.platform === 'linux') {
        try {
            const scriptPath = path.join(os.tmpdir(), `r2modman-pirat-update-${Date.now()}.sh`);
            const extract = update.extractAndRun ? '1' : '0';
            const script = [
                '#!/bin/sh',
                'set -e',
                `PID=${process.pid}`,
                'while kill -0 "$PID" 2>/dev/null; do sleep 0.2; done',
                `mv -f ${shellQuote(update.partialPath)} ${shellQuote(update.targetPath)}`,
                `chmod +x ${shellQuote(update.targetPath)}`,
                `if [ ${shellQuote(extract)} = "1" ]; then`,
                `  nohup ${shellQuote(update.targetPath)} --appimage-extract-and-run >/dev/null 2>&1 &`,
                'else',
                `  nohup ${shellQuote(update.targetPath)} >/dev/null 2>&1 &`,
                'fi',
                'rm -f "$0"',
            ].join('\n') + '\n';
            await fsp.writeFile(scriptPath, script, { mode: 0o700 });
            const child = spawn('/bin/sh', [scriptPath], {
                detached: true,
                stdio: 'ignore',
            });
            await new Promise<void>((resolve, reject) => {
                child.once('error', reject);
                child.once('spawn', () => {
                    child.unref();
                    resolve();
                });
            });
            setTimeout(() => app.quit(), 300);
            return { ok: true };
        } catch (error: any) {
            return { ok: false, message: typeof error?.message === 'string' ? error.message : String(error) };
        }
    }

    return { ok: false, message: 'Unsupported platform for automatic restart' };
}

export function configureForkAutoUpdater(): void {
    if (forkAutoUpdaterConfigured) {
        return;
    }
    forkAutoUpdaterConfigured = true;
    try {
        electronUpdater.autoUpdater.autoDownload = false;
        electronUpdater.autoUpdater.autoInstallOnAppQuit = false;
        electronUpdater.autoUpdater.setFeedURL({
            provider: 'github',
            owner: FORK_OWNER,
            repo: FORK_REPO,
        } as any);
    } catch {
        // electron-updater may not be available in development or unpacked runs.
    }
}

export function requestForkUpdateCheckFromNotification(): void {
    void checkForCustomUpdates(false);
}

export function hookCustomUpdaterIpc(window: BrowserWindow): void {
    browserWindow = window;
    configureForkAutoUpdater();
    if (ipcHooked) {
        return;
    }
    ipcHooked = true;

    ipcMain.handle('custom:updater:check', async (_event, force: boolean) => {
        return await checkForCustomUpdates(force === true);
    });

    ipcMain.handle('custom:updater:download', async () => {
        if (downloadInFlight !== null) {
            return await downloadInFlight;
        }
        downloadInFlight = performDownloadAndPrepare();
        try {
            return await downloadInFlight;
        } finally {
            downloadInFlight = null;
        }
    });

    ipcMain.handle('custom:updater:restartAndInstall', async () => {
        return await restartWithPreparedUpdate();
    });

    ipcMain.handle('custom:updater:preparedState', async () => {
        if (preparedUpdate === null) {
            return { ready: false };
        }
        return { ready: true, version: preparedUpdate.version, releaseUrl: preparedUpdate.releaseUrl };
    });
}
