import { useSyncExternalStore } from 'react';
import { STORAGE_KEYS } from '../constants/storage';
import { tauriService, isEncrypted } from '../services/tauriService';
import { logError } from '../utils/logger';
import i18n from '../i18n';
import { WINDOW_LABEL, IS_TAURI } from '../utils/windowLabel';
import { decryptBatch, encryptBatch, flattenHosts, SNMP_SECRET_FIELDS } from './useHostManager';
import type { CredentialSet, HostTreeNode, SnmpAuth } from '../types/appTypes';

/**
 * Saved credential sets (ADR-027): named logins that many hosts point at by id.
 *
 * Kept apart from the host tree and shaped like it: secrets are DPAPI-encrypted
 * before they reach localStorage, the encrypted blob is what crosses to other
 * windows, and the in-memory list may hold plaintext right after an edit here.
 *
 * Deliberately a module + `useSyncExternalStore`, not a Zustand store: a store
 * that imports `tauriService` poisons the mocks in `tauriService.test.ts`.
 */

const STORAGE_KEY = STORAGE_KEYS.CREDENTIAL_SETS;

/** The secret fields of a set — everything `encryptSets` encrypts. */
const SECRET_FIELDS = ['username', 'password', 'enablePassword'] as const;

function loadRaw(): CredentialSet[] {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        const parsed: unknown = saved ? JSON.parse(saved) : [];
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (s): s is CredentialSet =>
                !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.name === 'string',
        );
    } catch {
        return [];
    }
}

let current: CredentialSet[] = loadRaw();
const listeners = new Set<() => void>();
// Same lost-update guard as the host tree: an encrypt only persists if it is
// still the newest write when it resolves, and a remote change bumps this.
let writeSeq = 0;

function publish(next: CredentialSet[]): void {
    current = next;
    for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function getSnapshot(): CredentialSet[] {
    return current;
}

/** Every saved set, as held in memory (secrets may be plaintext or ciphertext). */
export function getCredentialSets(): CredentialSet[] {
    return current;
}

export function findCredentialSet(id: string | undefined): CredentialSet | undefined {
    if (!id) return undefined;
    return current.find((s) => s.id === id);
}

/** Encrypt every plaintext secret. Fails closed, like `encryptTree`. */
async function encryptSets(sets: CredentialSet[]): Promise<CredentialSet[]> {
    const out = sets.map((s) => ({ ...s }));
    const secrets: string[] = [];
    const setters: ((v: string) => void)[] = [];
    for (const s of out) {
        for (const f of SECRET_FIELDS) {
            const v = s[f];
            if (v && !isEncrypted(v)) {
                secrets.push(v);
                setters.push((enc) => { s[f] = enc; });
            }
        }
        if (s.snmp) {
            const snmp = { ...s.snmp };
            s.snmp = snmp;
            for (const f of SNMP_SECRET_FIELDS) {
                const v = snmp[f];
                if (v && !isEncrypted(v)) {
                    secrets.push(v);
                    setters.push((enc) => { snmp[f] = enc; });
                }
            }
        }
    }
    const encrypted = await encryptBatch(secrets);
    encrypted.forEach((val, i) => {
        if (val === undefined || !isEncrypted(val)) {
            throw new Error(`encryptSets: credential ${i} did not come back encrypted`);
        }
        setters[i](val);
    });
    return out;
}

function saveRaw(sets: CredentialSet[]): void {
    const json = JSON.stringify(sets);
    localStorage.setItem(STORAGE_KEY, json);
    // The encrypted blob only — no plaintext crosses the event bus.
    if (IS_TAURI) void tauriService.broadcastSharedChange(STORAGE_KEY, json);
}

/** Show `next` at once, then encrypt and persist it in the background. */
function persist(next: CredentialSet[]): Promise<void> {
    publish(next);
    const myId = ++writeSeq;
    return encryptSets(next)
        .then((encrypted) => {
            if (writeSeq === myId) saveRaw(encrypted);
        })
        .catch((err) => {
            logError('CredentialSets', i18n.t('notifications.errors.credentialSetEncrypt'), err);
        });
}

if (IS_TAURI) {
    void tauriService
        .onSharedStoreChanged(({ channel, payload, origin }) => {
            if (origin === WINDOW_LABEL || channel !== STORAGE_KEY) return;
            // localStorage is shared by every window of the process and usually
            // holds `payload` already; the in-memory list still has to follow
            // (same fix as the host tree's listener).
            if (localStorage.getItem(STORAGE_KEY) !== payload) localStorage.setItem(STORAGE_KEY, payload);
            writeSeq++;
            publish(loadRaw());
        })
        .catch(() => {
            /* listen() unavailable — cross-window sync stays a no-op */
        });
}

/** What the user types for a set. Empty strings are stored as "not set". */
export interface CredentialSetInput {
    name: string;
    username?: string;
    password?: string;
    enablePassword?: string;
    /** Already cleaned to the chosen version's fields; undefined = no SNMP login. */
    snmp?: SnmpAuth;
}

function normalise(input: CredentialSetInput): Omit<CredentialSet, 'id'> {
    return {
        name: input.name.trim(),
        username: input.username || undefined,
        password: input.password || undefined,
        enablePassword: input.enablePassword || undefined,
        snmp: input.snmp,
    };
}

export function addCredentialSet(input: CredentialSetInput): string {
    const id = self.crypto.randomUUID();
    void persist([...current, { id, ...normalise(input) }]);
    return id;
}

export function updateCredentialSet(id: string, input: CredentialSetInput): void {
    void persist(current.map((s) => (s.id === id ? { id, ...normalise(input) } : s)));
}

export function deleteCredentialSet(id: string): void {
    void persist(current.filter((s) => s.id !== id));
}

/**
 * Add sets that came in with an imported `.htree` file, ciphertext and all.
 * The caller gives them fresh ids first (`rebindImportedSets`), so an
 * imported set never replaces or aliases one already here. An id that is
 * somehow already here is skipped, never overwritten.
 */
export function importCredentialSets(sets: CredentialSet[]): void {
    const have = new Set(current.map((s) => s.id));
    const incoming = sets.filter((s) => s && typeof s.id === 'string' && !have.has(s.id));
    if (incoming.length === 0) return;
    void persist([...current, ...incoming]);
}

export type ResolvedCredentialSet =
    | { kind: 'ok'; username: string; password: string; enablePassword: string }
    | { kind: 'missing' }
    | { kind: 'failed' };

/**
 * A set's secrets as plaintext — at the moment a connection or a key press
 * needs them. Ciphertext is decrypted afresh each time; nothing is cached.
 *
 * `failed` when any stored secret cannot be decrypted. `decryptBatch` fails
 * open (hands ciphertext back), and ciphertext must never be typed into a
 * device or sent as a password, so anything still encrypted counts as failed.
 */
export async function resolveCredentialSet(id: string | undefined): Promise<ResolvedCredentialSet> {
    const set = findCredentialSet(id);
    if (!set) return { kind: 'missing' };
    const stored = SECRET_FIELDS.map((f) => set[f] ?? '');
    const needs = stored.map((v) => (v && isEncrypted(v) ? v : undefined));
    let values = stored;
    if (needs.some((v) => v !== undefined)) {
        try {
            const dec = await decryptBatch(needs);
            values = stored.map((v, i) => (needs[i] === undefined ? v : (dec[i] ?? v)));
        } catch {
            return { kind: 'failed' };
        }
        if (values.some((v) => v && isEncrypted(v))) return { kind: 'failed' };
    }
    const [username, password, enablePassword] = values;
    return { kind: 'ok', username, password, enablePassword };
}

/**
 * Each set's username as plaintext, in one DPAPI batch — for showing which
 * login a set is. A username that cannot be decrypted maps to ''.
 */
export async function resolveCredentialSetUsernames(sets: CredentialSet[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const needs = sets.map((s) => (s.username && isEncrypted(s.username) ? s.username : undefined));
    let dec: (string | undefined)[] = needs;
    if (needs.some((v) => v !== undefined)) {
        try {
            dec = await decryptBatch(needs);
        } catch {
            dec = needs.map(() => undefined);
        }
    }
    sets.forEach((s, i) => {
        if (needs[i] === undefined) out[s.id] = s.username ?? '';
        else out[s.id] = dec[i] && !isEncrypted(dec[i]!) ? dec[i]! : '';
    });
    return out;
}

/** How many hosts in `tree` use set `id`, for their login or for SNMP. */
export function countCredentialSetUsers(tree: HostTreeNode[], id: string): number {
    return flattenHosts(tree).filter((n) => n.entry?.credentialId === id || n.entry?.snmp?.credentialId === id).length;
}

/**
 * `tree` with every host that points at set `id` detached from it. Those hosts
 * keep no login of their own (ADR-027 stores none while a set is chosen), so
 * they come out with no credentials. Returns `tree` itself when none pointed.
 */
export function detachCredentialSet(tree: HostTreeNode[], id: string): HostTreeNode[] {
    let changed = false;
    const walk = (nodes: HostTreeNode[]): HostTreeNode[] =>
        nodes.map((n) => {
            const children = n.children ? walk(n.children) : undefined;
            const login = n.entry?.credentialId === id;
            const snmp = n.entry?.snmp?.credentialId === id;
            if (n.type === 'host' && n.entry && (login || snmp)) {
                changed = true;
                const entry = { ...n.entry };
                if (login) entry.credentialId = undefined;
                // The host keeps its SNMP port, but has no SNMP login until one is chosen.
                if (snmp && entry.snmp) entry.snmp = { ...entry.snmp, credentialId: undefined };
                return { ...n, entry, ...(children ? { children } : {}) };
            }
            return children ? { ...n, children } : n;
        });
    const next = walk(tree);
    return changed ? next : tree;
}

/** The saved sets; re-renders whenever any window changes them. */
export function useCredentialSets(): CredentialSet[] {
    return useSyncExternalStore(subscribe, getSnapshot);
}

/** Tests only: re-read storage and forget pending writes. */
export function __reloadCredentialSetsForTests(): void {
    writeSeq++;
    publish(loadRaw());
}
