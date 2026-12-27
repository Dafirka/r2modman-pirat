import { reactive } from 'vue';

export interface SteamLaunchOptionsPromptRequest {
    gameName: string;
    shortcutName: string;
    expectedOptions: string;
    missingWineDllOverride: boolean;
    missingLoaderArgs: string[];
    locale: string;
}

export type SteamLaunchOptionsPromptResult = 'launch' | 'cancel' | 'open-settings';

export interface SteamLaunchOptionsPromptState {
    open: boolean;
    request: SteamLaunchOptionsPromptRequest | null;
}

export const steamLaunchOptionsPromptState = reactive<SteamLaunchOptionsPromptState>({
    open: false,
    request: null,
});

let resolver: ((result: SteamLaunchOptionsPromptResult) => void) | null = null;

export function promptForSteamLaunchOptions(
    request: SteamLaunchOptionsPromptRequest,
): Promise<SteamLaunchOptionsPromptResult> {
    if (resolver !== null) {
        const previous = resolver;
        resolver = null;
        previous('cancel');
    }
    steamLaunchOptionsPromptState.request = request;
    steamLaunchOptionsPromptState.open = true;
    return new Promise<SteamLaunchOptionsPromptResult>((resolve) => {
        resolver = resolve;
    });
}

export function resolveSteamLaunchOptionsPrompt(result: SteamLaunchOptionsPromptResult): void {
    const pending = resolver;
    resolver = null;
    steamLaunchOptionsPromptState.open = false;
    steamLaunchOptionsPromptState.request = null;
    if (pending !== null) {
        pending(result);
    }
}
