import { isEncrypted } from '../services/tauriService';
import { decryptBatch, SNMP_SECRET_FIELDS } from '../hooks/useHostManager';
import { findCredentialSet } from '../hooks/useCredentialSets';
import type { CredentialSet, HostEntry, HostSnmp, SnmpAuth, SnmpConfig } from '../types/appTypes';

/*
 * SNMP settings kept in the host tree and in credential sets. The secret
 * fields (`SNMP_SECRET_FIELDS`) are DPAPI-encrypted at rest, like a host's
 * login; the Rust side opens and seals them for `.htree` export and import.
 */
export { SNMP_SECRET_FIELDS };

export const DEFAULT_SNMP_PORT = 161;

/** The blank SNMP login a new form starts from. */
export const BLANK_SNMP_AUTH: SnmpAuth = {
    version: 'v2c',
    community: '',
    username: '',
    securityLevel: 'authPriv',
    authProtocol: 'sha256',
    authPassword: '',
    privProtocol: 'aes128',
    privPassword: '',
};

/**
 * Only the fields the chosen version and security level use, with blanks
 * dropped. A v3 login typed after a v2c one must not leave the old community
 * behind (and the other way round): a stale secret that nothing shows is one
 * nobody knows to remove.
 */
export function cleanSnmpAuth(a: SnmpAuth): SnmpAuth {
    const keep = (v: string | undefined) => (v ? v : undefined);
    if (a.version === 'v2c') return { version: 'v2c', community: keep(a.community) };
    const level = a.securityLevel ?? 'authPriv';
    const out: SnmpAuth = { version: 'v3', username: keep(a.username?.trim()), securityLevel: level };
    if (level === 'noAuthNoPriv') return out;
    out.authProtocol = a.authProtocol ?? 'sha256';
    out.authPassword = keep(a.authPassword);
    if (level === 'authNoPriv') return out;
    out.privProtocol = a.privProtocol ?? 'aes128';
    out.privPassword = keep(a.privPassword);
    return out;
}

/** The `SnmpAuth` part of a host's settings (empty when it uses a set). */
export function snmpAuthOf(s: HostSnmp | SnmpAuth | undefined): SnmpAuth | undefined {
    if (!s || !s.version) return undefined;
    const { version, community, username, securityLevel, authProtocol, authPassword, privProtocol, privPassword } = s;
    return { version, community, username, securityLevel, authProtocol, authPassword, privProtocol, privPassword };
}

/** True when a credential set holds an SNMP login. */
export function setHasSnmp(set: CredentialSet): boolean {
    return !!set.snmp?.version;
}

/** True when a credential set is an SSH / Telnet login. A set is one kind or the other: an SNMP set is never offered as a login. */
export function setHasLogin(set: CredentialSet): boolean {
    return !setHasSnmp(set);
}

/**
 * Decrypt an SNMP login's secrets. Fails closed: `null` when any stored secret
 * cannot be opened, because ciphertext sent as a community would be a wrong
 * login, and a v3 password with it would be leaked to the device.
 */
export async function decryptSnmpAuth(auth: SnmpAuth): Promise<SnmpAuth | null> {
    const stored = SNMP_SECRET_FIELDS.map((f) => auth[f] ?? '');
    const needs = stored.map((v) => (v && isEncrypted(v) ? v : undefined));
    if (needs.every((v) => v === undefined)) return { ...auth };
    let dec: (string | undefined)[];
    try {
        dec = await decryptBatch(needs);
    } catch {
        return null;
    }
    const out: SnmpAuth = { ...auth };
    for (let i = 0; i < SNMP_SECRET_FIELDS.length; i++) {
        if (needs[i] === undefined) continue;
        const v = dec[i];
        if (v === undefined || isEncrypted(v)) return null;
        out[SNMP_SECRET_FIELDS[i]] = v;
    }
    return out;
}

/**
 * True when a host can be asked over SNMP: it has a login of its own, or a set
 * that still holds one. A host whose set was deleted keeps its port only.
 */
export function hostHasSnmpLogin(entry: HostEntry | undefined): boolean {
    const snmp = entry?.snmp;
    if (!snmp) return false;
    return snmp.credentialId ? !!findCredentialSet(snmp.credentialId)?.snmp?.version : !!snmp.version;
}

export type HostSnmpResult =
    | { kind: 'ok'; config: SnmpConfig }
    /** The host has no SNMP settings. */
    | { kind: 'none' }
    /** The host's SNMP credential set was deleted. */
    | { kind: 'missingSet' }
    /** A stored secret could not be decrypted. */
    | { kind: 'failed' };

/**
 * The one place a saved host's SNMP settings become a connection config, with
 * the secrets as plaintext — at the moment a watcher starts. Nothing is cached.
 */
export async function resolveHostSnmp(entry: HostEntry | undefined): Promise<HostSnmpResult> {
    const snmp = entry?.snmp;
    if (!entry || !snmp) return { kind: 'none' };
    let auth: SnmpAuth | undefined;
    if (snmp.credentialId) {
        const set = findCredentialSet(snmp.credentialId);
        if (!set?.snmp?.version) return { kind: 'missingSet' };
        auth = set.snmp;
    } else {
        auth = snmpAuthOf(snmp);
    }
    if (!auth) return { kind: 'none' };
    const plain = await decryptSnmpAuth(cleanSnmpAuth(auth));
    if (!plain) return { kind: 'failed' };
    return { kind: 'ok', config: snmpConfigFor(entry.host.trim(), snmp.port || DEFAULT_SNMP_PORT, plain, snmp.contextName) };
}

/** A backend config from a plaintext SNMP login. */
export function snmpConfigFor(host: string, port: number, auth: SnmpAuth, contextName?: string): SnmpConfig {
    const base: SnmpConfig = { host, port, version: auth.version };
    if (auth.version === 'v2c') return { ...base, community: auth.community ?? '' };
    const level = auth.securityLevel ?? 'authPriv';
    const v3: SnmpConfig = {
        ...base,
        username: (auth.username ?? '').trim(),
        securityLevel: level,
        contextName: contextName?.trim() || undefined,
    };
    if (level === 'noAuthNoPriv') return v3;
    v3.authProtocol = auth.authProtocol ?? 'sha256';
    v3.authPassword = auth.authPassword ?? '';
    if (level === 'authNoPriv') return v3;
    v3.privProtocol = auth.privProtocol ?? 'aes128';
    v3.privPassword = auth.privPassword ?? '';
    return v3;
}

/**
 * A host's SNMP settings as the host form edits them: plaintext, ports as
 * typed. `enabled` off means the host has no SNMP settings at all.
 */
export interface SnmpForm {
    enabled: boolean;
    /** '' = the host's own login below; else a credential set's SNMP login. */
    credentialId: string;
    auth: SnmpAuth;
    port: string;
    contextName: string;
}

export const NO_SNMP_FORM: SnmpForm = {
    enabled: false,
    credentialId: '',
    auth: BLANK_SNMP_AUTH,
    port: String(DEFAULT_SNMP_PORT),
    contextName: '',
};

/** The form for a host's stored settings; `plainAuth` is its own login, already decrypted. */
export function snmpFormFrom(s: HostSnmp | undefined, plainAuth: SnmpAuth | undefined): SnmpForm {
    if (!s) return NO_SNMP_FORM;
    return {
        enabled: true,
        credentialId: s.credentialId ?? '',
        auth: { ...BLANK_SNMP_AUTH, ...(plainAuth ?? {}) },
        port: String(s.port || DEFAULT_SNMP_PORT),
        contextName: s.contextName ?? '',
    };
}

/** What the host entry stores for a form; undefined = no SNMP. Secrets stay plaintext here — saving encrypts them. */
export function snmpFromForm(f: SnmpForm): HostSnmp | undefined {
    if (!f.enabled) return undefined;
    const n = Number.parseInt(f.port, 10);
    const port = Number.isInteger(n) && n >= 1 && n <= 65535 ? n : DEFAULT_SNMP_PORT;
    const out: HostSnmp = { port };
    if (f.credentialId) out.credentialId = f.credentialId;
    else Object.assign(out, cleanSnmpAuth(f.auth));
    const v3 = f.credentialId ? findCredentialSet(f.credentialId)?.snmp?.version === 'v3' : f.auth.version === 'v3';
    if (v3 && f.contextName.trim()) out.contextName = f.contextName.trim();
    return out;
}

/** True when a typed SNMP port is not 1–65535. */
export function snmpPortInvalid(f: SnmpForm): boolean {
    if (!f.enabled) return false;
    const n = Number(f.port);
    return !Number.isInteger(n) || n < 1 || n > 65535;
}
