import type { Encoding, LocalShellChoice } from '../types/appTypes';
import type { ConnectSubmitPayload } from '../components/SessionDialog/SessionDialog';

/** The tab name a local shell opens with (the same one the dialog used to give it). */
export function localShellName(choice: LocalShellChoice): string {
    switch (choice.protocol) {
        case 'wsl':
            return `WSL ${choice.distribution}`;
        case 'cmd':
            return 'Command Prompt';
        case 'powershell':
            return 'PowerShell';
        case 'git-bash':
            return 'Git Bash';
    }
}

/**
 * The connect payload for a local shell picked in the New Session menu (or
 * opened through MCP). These open without a dialog, so the shell gets the
 * global encoding.
 */
export function localShellPayload(choice: LocalShellChoice, encoding: Encoding): ConnectSubmitPayload {
    const displayName = localShellName(choice);
    switch (choice.protocol) {
        case 'wsl':
            return { displayName, protocol: 'wsl', config: { distribution: choice.distribution, encoding } };
        case 'cmd':
            return { displayName, protocol: 'cmd', config: { shellType: 'cmd', encoding } };
        case 'powershell':
            return { displayName, protocol: 'powershell', config: { shellType: 'powershell', encoding } };
        case 'git-bash':
            return {
                displayName,
                protocol: 'git-bash',
                config: { shellType: 'git-bash', shellPath: choice.shellPath, encoding },
            };
    }
}
