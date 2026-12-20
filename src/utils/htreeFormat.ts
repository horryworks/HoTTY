import { flattenHosts } from '../hooks/useHostManager';
import type { CredentialSet, HostTreeNode } from '../types/appTypes';

/**
 * The JSON inside an `.htree` export.
 *
 * Version 1 is a bare array of nodes. Version 2 (ADR-027) wraps the nodes so
 * the credential sets they point at travel with them. A tree that uses no set
 * is still written as version 1, so a file that does not need the new shape
 * stays readable by older HoTTY builds.
 */
export interface HtreeV2 {
    format: 'hotty-htree';
    version: 2;
    nodes: HostTreeNode[];
    credentialSets: CredentialSet[];
}

/**
 * Shortest export password when the file carries logins — the file is then
 * the only thing protecting them. Must match `MIN_SECRET_EXPORT_PASSWORD_CHARS`
 * in `src-tauri/src/commands/host_tree.rs`, which enforces it too.
 */
export const EXPORT_SECRETS_MIN_PASSWORD = 8;

/** True when the password is too short for an export that carries logins. Counts code points, as Rust's `chars()` does. */
export function exportPasswordTooShort(password: string, includeSecrets: boolean): boolean {
    return includeSecrets && [...password].length < EXPORT_SECRETS_MIN_PASSWORD;
}

export function buildHtreeExport(nodes: HostTreeNode[], sets: CredentialSet[]): HostTreeNode[] | HtreeV2 {
    const used = new Set(
        flattenHosts(nodes)
            .flatMap((n) => [n.entry?.credentialId, n.entry?.snmp?.credentialId])
            .filter((id): id is string => !!id),
    );
    if (used.size === 0) return nodes;
    return {
        format: 'hotty-htree',
        version: 2,
        nodes,
        credentialSets: sets.filter((s) => used.has(s.id)),
    };
}

/** Read either version. Throws on anything that is neither. */
export function parseHtreeImport(json: string): { nodes: HostTreeNode[]; credentialSets: CredentialSet[] } {
    const data: unknown = JSON.parse(json);
    if (Array.isArray(data)) return { nodes: data as HostTreeNode[], credentialSets: [] };
    if (data && typeof data === 'object' && Array.isArray((data as HtreeV2).nodes)) {
        const sets = (data as HtreeV2).credentialSets;
        return {
            nodes: (data as HtreeV2).nodes,
            credentialSets: Array.isArray(sets)
                ? sets.filter((s) => !!s && typeof s.id === 'string' && typeof s.name === 'string')
                : [],
        };
    }
    throw new Error('invalid host tree data');
}

/**
 * Give every credential set from an imported file a new id, and point the
 * imported hosts at those new ids — for their login and for SNMP. A host
 * whose `credentialId` (or `snmp.credentialId`) names a set that is not in
 * the file loses it.
 *
 * Without this, an imported host could name the id of a set already on this
 * PC and be connected with its secrets. Set ids travel in every export, so a
 * crafted file could aim a familiar-looking host at another server and
 * collect the local login. After this, an imported host can only ever use a
 * set that came in the same file. The price: re-importing a file exported
 * from this PC adds copies of its sets instead of reusing them.
 */
export function rebindImportedSets(
    nodes: HostTreeNode[],
    sets: CredentialSet[],
    newId: () => string = () => self.crypto.randomUUID(),
): { nodes: HostTreeNode[]; credentialSets: CredentialSet[] } {
    const map = new Map<string, string>();
    const credentialSets = sets.map((s) => {
        const id = newId();
        map.set(s.id, id);
        return { ...s, id };
    });
    const rebind = (list: HostTreeNode[]): HostTreeNode[] =>
        list.map((n) => {
            const out: HostTreeNode = { ...n };
            if (n.entry?.credentialId !== undefined) {
                out.entry = { ...n.entry, credentialId: map.get(n.entry.credentialId) };
            }
            const snmpSet = n.entry?.snmp?.credentialId;
            if (out.entry?.snmp && snmpSet !== undefined) {
                out.entry = { ...out.entry, snmp: { ...out.entry.snmp, credentialId: map.get(snmpSet) } };
            }
            if (n.children) out.children = rebind(n.children);
            return out;
        });
    return { nodes: rebind(nodes), credentialSets };
}
