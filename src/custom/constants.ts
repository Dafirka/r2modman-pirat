export const FORK_OWNER = 'Dafirka';
export const FORK_REPO = 'r2modman-pirat';
export const FORK_REPOSITORY = `${FORK_OWNER}/${FORK_REPO}`;
export const FORK_RELEASES_URL = `https://github.com/${FORK_REPOSITORY}/releases/latest`;
export const FORK_RELEASES_API_URL = `https://api.github.com/repos/${FORK_REPOSITORY}/releases/latest`;
export const FORK_RELEASES_LIST_API_URL = `https://api.github.com/repos/${FORK_REPOSITORY}/releases?per_page=10`;

/**
 * How often the renderer is allowed to ask the main process to hit the GitHub API.
 * The main process keeps an additional persisted cache so restarts don't spam the API.
 */
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
export const UPDATE_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
export const UPDATE_FAILURE_BACKOFF_MS = 15 * 60 * 1000;
export const UPDATE_STARTUP_DEBOUNCE_MS = 2 * 60 * 1000;

export const LINUX_LOCAL_APPIMAGE_NAME = 'r2modman-pirat.AppImage';
export const LINUX_UPDATE_COMMAND_NAME = 'r2modman-pirat-update';
