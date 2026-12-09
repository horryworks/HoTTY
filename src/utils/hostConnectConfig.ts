import { isEncrypted } from '../services/tauriService';
import { decryptBatch, findStoredHostNode, getCachedCredential } from '../hooks/useHostManager';
import { findCredentialSet, getCredentialSets, resolveCredentialSet, resolveCredentialSetUsernames } from '../hooks/useCredentialSets';
import { useSettingsStore } from '../stores/settingsStore';
import type { CredentialSet, HostEntry, HostTreeNode, SshConnectionConfig, TelnetConnectionConfig } from '../types/appTypes';

/**
 * The saved login name of a Host Tree entry, as plaintext — for the AI connect
 * card, which must show who the AI will log in as before the user approves.
 * The name is usually stored DPAPI-encrypted, so this takes the same ladder as
 * a connect: the in-memory cache first, else a decrypt. Undefined when the
 * entry has no name or cannot be decrypted (the card then just omits the line).
 */
export async function resolveHostLoginName(nodeId: string): Promise<string | undefined> {
    const entry = findStoredHostNode(nodeId)?.entry;
    if (entry?.credentialId) {
        // Only the name: the set's passwords stay encrypted.
        const set = findCredentialSet(entry.credentialId);
        if (!set) return undefined;
        const names = await resolveCredentialSetUsernames([set]);
        return names[set.id] || undefined;
    }
    const stored = entry?.username;
    if (!stored) return undefined;
    if (!isEncrypted(stored)) return stored;
    const cached = getCachedCredential(nodeId)?.username;
    if (cached !== undefined) return cached || undefined;
    try {
        const [plain] = await decryptBatch([stored]);
        return plain || undefined;
    } catch {
        return undefined;
    }
}

/**
 * A Host Tree entry's privileged-mode password (`enable` / `super`) as
 * plaintext — decrypted only at the moment the user sends it to a terminal.
 *
 * `stored` is the entry's `enablePassword` as the live tree holds it: plaintext
 * right after an edit in this window, ciphertext after a load or an edit in
 * another window. Ciphertext is always decrypted afresh rather than read from
 * the credential cache: one IPC per deliberate key press is cheap, and it keeps
 * this path independent of when the cache is filled or cleared.
 */
export type EnablePasswordResult =
    | { kind: 'none' }
    | { kind: 'failed' }
    | { kind: 'ok'; value: string };

/**
 * The entry's stored enable password if it is one the terminal may send, else
 * undefined. A gcloud-iap host is a cloud VM reached through IAP, not a network
 * device, so it never offers one. The header button and Ctrl+Shift+E both ask
 * here, so they cannot disagree.
 */
export function sendableEnablePassword(
    entry: HostEntry | undefined,
    sets: CredentialSet[] = getCredentialSets(),
): string | undefined {
    if (!entry || entry.protocol === 'gcloud-iap') return undefined;
    // A host that uses a credential set has its enable password in the set
    // (ADR-027). A set that is gone offers none.
    if (entry.credentialId) {
        return sets.find((s) => s.id === entry.credentialId)?.enablePassword || undefined;
    }
    return entry.enablePassword || undefined;
}

export async function resolveEnablePassword(stored: string | undefined): Promise<EnablePasswordResult> {
    if (!stored) return { kind: 'none' };
    if (!isEncrypted(stored)) return { kind: 'ok', value: stored };
    try {
        const [plain] = await decryptBatch([stored]);
        // decryptBatch fails open: when the IPC call itself is rejected it hands
        // the input back unchanged. Ciphertext must never be typed into a device.
        return plain && !isEncrypted(plain) ? { kind: 'ok', value: plain } : { kind: 'failed' };
    } catch {
        return { kind: 'failed' };
    }
}

/** A host's login, all plaintext. Empty string = not set. */
export interface HostCredentials {
    username: string;
    password: string;
    privateKeyPassphrase: string;
    enablePassword: string;
}

export type HostCredentialResult =
    | ({ kind: 'ok' } & HostCredentials)
    /** The host points at a credential set that no longer exists. */
    | { kind: 'missingSet' }
    /** The host's credential set could not be decrypted. */
    | { kind: 'setFailed' };

const OWN_FIELDS = ['username', 'password', 'privateKeyPassphrase', 'enablePassword'] as const;

/**
 * The one place a saved host's login is turned into plaintext (ADR-027).
 *
 * Without a credential set: the entry's own fields, by the ladder every connect
 * path used to repeat — the in-memory cache when it has the value, else one
 * DPAPI batch. That ladder fails open (an undecryptable value is left as it
 * was), which is unchanged here.
 *
 * With a credential set: username, password and enable password come from the
 * set; the host's own copies are ignored. The private-key passphrase stays the
 * host's. A missing or undecryptable set is reported rather than resolved to
 * blanks, so a caller never logs in with an empty password by accident.
 *
 * `nodeId` keys the cache; pass null for an entry that is not in the tree.
 */
export async function resolveHostCredentials(
    nodeId: string | null,
    entry: HostEntry,
): Promise<HostCredentialResult> {
    const useSet = !!entry.credentialId;
    const fields = useSet ? (['privateKeyPassphrase'] as const) : OWN_FIELDS;
    const own: HostCredentials = { username: '', password: '', privateKeyPassphrase: '', enablePassword: '' };
    const cached = nodeId ? getCachedCredential(nodeId) : undefined;
    const needs: (string | undefined)[] = [];
    for (const f of fields) {
        const v = entry[f] ?? '';
        own[f] = v;
        if (isEncrypted(v)) {
            if (cached?.[f] !== undefined) {
                own[f] = cached[f]!;
                needs.push(undefined);
            } else {
                needs.push(v);
            }
        } else {
            needs.push(undefined);
        }
    }
    if (needs.some((v) => v !== undefined)) {
        const dec = await decryptBatch(needs);
        fields.forEach((f, i) => {
            if (dec[i] !== undefined) own[f] = dec[i]!;
        });
    }
    if (!useSet) return { kind: 'ok', ...own };

    const set = await resolveCredentialSet(entry.credentialId);
    if (set.kind === 'missing') return { kind: 'missingSet' };
    if (set.kind === 'failed') return { kind: 'setFailed' };
    return {
        kind: 'ok',
        username: set.username,
        password: set.password,
        enablePassword: set.enablePassword,
        privateKeyPassphrase: own.privateKeyPassphrase,
    };
}

/**
 * Build a ready-to-connect SSH / Telnet config from a Host Tree node, with the
 * login from `resolveHostCredentials`. Keepalive / timeout come from the global
 * settings exactly as for a user-opened session.
 *
 * Used by the AI connect flow (ADR-AI-007) so an AI-requested login to a saved
 * host reuses the saved credentials WITHOUT the credentials ever passing through
 * the AI, the chat state, or the request card. Returns null for entries that
 * cannot be connected this way (GCP IAP, a node without an entry, or a host
 * whose credential set is gone or unreadable).
 *
 * `usernameOverride` lets the AI's explicit `user:` win over the saved one.
 */
export async function buildConfigFromHostNode(
    node: HostTreeNode,
    usernameOverride?: string,
): Promise<{ protocol: 'ssh' | 'telnet'; config: SshConnectionConfig | TelnetConnectionConfig } | null> {
    const e = node.entry;
    if (!e || e.protocol === 'gcloud-iap') return null;
    const creds = await resolveHostCredentials(node.id, e);
    if (creds.kind !== 'ok') return null;
    return { protocol: e.protocol, config: buildNetworkConfig(e, creds, usernameOverride) };
}

/** The SSH / Telnet connection config for a saved host and its resolved login. */
export function buildNetworkConfig(
    e: HostEntry,
    creds: HostCredentials,
    usernameOverride?: string,
): SshConnectionConfig | TelnetConnectionConfig {
    const u = usernameOverride || creds.username;
    const s = useSettingsStore.getState();
    if (e.protocol === 'ssh') {
        const config: SshConnectionConfig = {
            host: e.host,
            port: e.port,
            username: u,
            password: creds.password || undefined,
            privateKeyPath: e.privateKeyPath || undefined,
            privateKeyPassphrase: creds.privateKeyPassphrase || undefined,
            encoding: s.globalEncoding,
            keepaliveIntervalSecs: s.sshKeepAliveEnabled ? s.sshKeepAliveInterval : 0,
            connectTimeoutSecs: s.sshConnectTimeoutSecs,
            fixedTerminalSize: e.fixedTerminalSize,
        };
        return config;
    }
    const config: TelnetConnectionConfig = {
        host: e.host,
        port: e.port,
        username: u || undefined,
        password: creds.password || undefined,
        encoding: s.globalEncoding,
        keepaliveIntervalSecs: s.telnetKeepAliveEnabled ? s.telnetKeepAliveInterval : 0,
        connectTimeoutSecs: s.telnetConnectTimeoutSecs,
        fixedTerminalSize: e.fixedTerminalSize,
    };
    return config;
}
