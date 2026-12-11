/**
 * The safety verdict shown beside a command in the MCP approval dialog.
 *
 * Advisory only: nothing is ever run because of it — every command an AI app
 * sends still waits for the user's Allow (ADR-028). It runs the free,
 * synchronous tiers in order:
 *
 *   1. Blacklist match (user list)  → caution. Checked first.
 *   2. Structural danger (floor)    → caution. Redirection, substitution,
 *                                      chaining, sudo.
 *   3. Network egress (floor)       → caution. curl/wget/nc/nmap/… — a
 *                                      read-shaped GET can still send data out.
 *   4. Whitelist match (user list)  → looks safe.
 *   5. None of the above            → caution.
 *
 * Both floors (2, 3) are code, not list entries, so emptying the user's lists
 * cannot switch them off. This was the static path of the built-in AI's
 * auto-execute decision; the AI path left with it in v2.2 (ADR-029).
 */

import { matchBlacklist } from './commandLists';
import { classifyCommand, networkEgressDanger, structuralDanger } from './commandClassifier';

export interface CommandSafety {
    /** Whether the command looks safe to run as-is. */
    safe: boolean;
    /** Human-readable justification, shown in the approval dialog. */
    reason: string;
    /** Which tier produced the verdict. */
    source: 'blacklist' | 'whitelist' | 'ask';
}

export interface CommandLists {
    whitelist: string[];
    blacklist: string[];
}

export function classifyCommandSafety(command: string, lists: CommandLists): CommandSafety {
    const blk = matchBlacklist(command, lists.blacklist);
    if (blk.matched) {
        return {
            safe: false,
            reason: blk.entry ? `matches blacklist entry "${blk.entry}"` : 'blacklisted',
            source: 'blacklist',
        };
    }
    const danger = structuralDanger(command);
    if (danger.danger) {
        return { safe: false, reason: danger.reason, source: 'ask' };
    }
    const egress = networkEgressDanger(command);
    if (egress.danger) {
        return { safe: false, reason: egress.reason, source: 'ask' };
    }
    const c = classifyCommand(command, lists.whitelist);
    if (c.safe) {
        return { safe: true, reason: c.reason || 'whitelisted', source: 'whitelist' };
    }
    return { safe: false, reason: c.reason, source: 'ask' };
}
