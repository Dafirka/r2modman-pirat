import { reactive } from 'vue';
import { LinuxRunnerInfo } from './LinuxRunners';

export interface LinuxRunnerPromptRequest {
    runners: LinuxRunnerInfo[];
    gameName: string;
    executablePath: string;
    locale: string;
}

export interface LinuxRunnerPromptResult {
    wrapperCommand: string;
    runner: LinuxRunnerInfo | null;
    remember: boolean;
}

export interface LinuxRunnerPromptState {
    open: boolean;
    request: LinuxRunnerPromptRequest | null;
}

export const linuxRunnerPromptState = reactive<LinuxRunnerPromptState>({
    open: false,
    request: null,
});

let resolver: ((result: LinuxRunnerPromptResult | null) => void) | null = null;

export function promptForLinuxRunner(request: LinuxRunnerPromptRequest): Promise<LinuxRunnerPromptResult | null> {
    if (resolver !== null) {
        const previous = resolver;
        resolver = null;
        previous(null);
    }
    linuxRunnerPromptState.request = request;
    linuxRunnerPromptState.open = true;
    return new Promise<LinuxRunnerPromptResult | null>((resolve) => {
        resolver = resolve;
    });
}

export function resolveLinuxRunnerPrompt(result: LinuxRunnerPromptResult | null): void {
    const pending = resolver;
    resolver = null;
    linuxRunnerPromptState.open = false;
    linuxRunnerPromptState.request = null;
    if (pending !== null) {
        pending(result);
    }
}
