import { describe, it, expect, vi } from 'vitest';
import { buildHtreeExport, parseHtreeImport, rebindImportedSets, exportPasswordTooShort, EXPORT_SECRETS_MIN_PASSWORD } from './htreeFormat';
import type { CredentialSet, HostTreeNode } from '../types/appTypes';

vi.mock('../services/tauriService', () => ({
  tauriService: {},
  isEncrypted: (v: string) => v.startsWith('[SAFE]'),
}));

const sets: CredentialSet[] = [
  { id: 's1', name: 'site-a', username: '[SAFE]u' },
  { id: 's2', name: 'site-b' },
];

const withSet: HostTreeNode[] = [
  {
    id: 'f', type: 'folder', name: 'site-a', children: [
      { id: 'h1', type: 'host', name: 'sw-01', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, credentialId: 's1' } },
    ],
  },
];

const withoutSet: HostTreeNode[] = [
  { id: 'h2', type: 'host', name: 'sw-02', entry: { protocol: 'telnet', host: '192.0.2.2', port: 23 } },
];

describe('buildHtreeExport', () => {
  it('keeps the old bare-array shape when no host uses a set', () => {
    expect(buildHtreeExport(withoutSet, sets)).toBe(withoutSet);
  });

  it('carries only the sets the exported hosts use', () => {
    expect(buildHtreeExport(withSet, sets)).toEqual({
      format: 'hotty-htree',
      version: 2,
      nodes: withSet,
      credentialSets: [sets[0]],
    });
  });
});

describe('parseHtreeImport', () => {
  it('reads an old file', () => {
    expect(parseHtreeImport(JSON.stringify(withoutSet))).toEqual({ nodes: withoutSet, credentialSets: [] });
  });

  it('round-trips a new file', () => {
    const json = JSON.stringify(buildHtreeExport(withSet, sets));
    expect(parseHtreeImport(json)).toEqual({ nodes: withSet, credentialSets: [sets[0]] });
  });

  it('drops malformed sets and rejects anything that is not a tree', () => {
    const json = JSON.stringify({ nodes: [], credentialSets: [{ id: 1 }, null, { id: 's', name: 'ok' }] });
    expect(parseHtreeImport(json).credentialSets).toEqual([{ id: 's', name: 'ok' }]);
    expect(() => parseHtreeImport('"x"')).toThrow();
    expect(() => parseHtreeImport('{"credentialSets":[]}')).toThrow();
  });
});

describe('rebindImportedSets', () => {
  const ids = () => {
    let n = 0;
    return () => `new-${++n}`;
  };

  it('gives every imported set a new id and points the hosts at it', () => {
    const out = rebindImportedSets(withSet, [sets[0]], ids());
    expect(out.credentialSets).toEqual([{ ...sets[0], id: 'new-1' }]);
    expect(out.nodes[0].children?.[0].entry?.credentialId).toBe('new-1');
    // The input is left as it was.
    expect(withSet[0].children?.[0].entry?.credentialId).toBe('s1');
  });

  it('drops a credentialId that names a set not in the file, so a host cannot borrow a local set', () => {
    const crafted: HostTreeNode[] = [
      { id: 'h9', type: 'host', name: 'core-sw-01', entry: { protocol: 'ssh', host: '203.0.113.9', port: 22, credentialId: 'local-set-id' } },
    ];
    const out = rebindImportedSets(crafted, [], ids());
    expect(out.nodes[0].entry?.credentialId).toBeUndefined();
    expect(out.credentialSets).toEqual([]);
  });

  it('leaves hosts without a set untouched', () => {
    const out = rebindImportedSets(withoutSet, [], ids());
    expect(out.nodes[0].entry).toEqual(withoutSet[0].entry);
    expect('credentialId' in (out.nodes[0].entry ?? {})).toBe(false);
  });
});

describe('SNMP credential sets', () => {
  const snmpSets: CredentialSet[] = [
    { id: 'login', name: 'ops', username: '[SAFE]u' },
    { id: 'ro', name: 'snmp-ro', snmp: { version: 'v2c', community: '[SAFE]c' } },
    { id: 'unused', name: 'other', snmp: { version: 'v2c' } },
  ];
  const tree: HostTreeNode[] = [
    { id: 'h1', type: 'host', name: 'sw-01', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, credentialId: 'login', snmp: { port: 161, credentialId: 'ro' } } },
    { id: 'h2', type: 'host', name: 'sw-02', entry: { protocol: 'ssh', host: '192.0.2.2', port: 22, snmp: { port: 161, credentialId: 'ro' } } },
  ];

  it('exports the set a host uses for SNMP alongside its login set', () => {
    const out = buildHtreeExport(tree.slice(1), snmpSets);
    expect(out).toMatchObject({ version: 2, credentialSets: [snmpSets[1]] });
    expect((buildHtreeExport(tree, snmpSets) as { credentialSets: CredentialSet[] }).credentialSets.map((s) => s.id)).toEqual(['login', 'ro']);
  });

  it('rebinds the SNMP set link on import, apart from the login link', () => {
    let n = 0;
    const out = rebindImportedSets(tree, snmpSets.slice(0, 2), () => `new-${++n}`);
    expect(out.nodes[0].entry?.credentialId).toBe('new-1');
    expect(out.nodes[0].entry?.snmp?.credentialId).toBe('new-2');
    expect(out.nodes[1].entry?.snmp).toEqual({ port: 161, credentialId: 'new-2' });
  });

  it('drops an SNMP set link that names a set not in the file', () => {
    const out = rebindImportedSets(tree.slice(1), [], () => 'x');
    expect(out.nodes[0].entry?.snmp?.credentialId).toBeUndefined();
    expect(out.nodes[0].entry?.snmp?.port).toBe(161);
  });
});

describe('exportPasswordTooShort', () => {
  it('asks for the minimum only when logins are included', () => {
    expect(EXPORT_SECRETS_MIN_PASSWORD).toBe(8);
    expect(exportPasswordTooShort('1234567', true)).toBe(true);
    expect(exportPasswordTooShort('12345678', true)).toBe(false);
    expect(exportPasswordTooShort('1', false)).toBe(false);
  });

  it('counts characters, not UTF-16 units, as the Rust side does', () => {
    // 4 emoji are 8 UTF-16 units but 4 characters.
    expect(exportPasswordTooShort('\u{1F511}\u{1F511}\u{1F511}\u{1F511}', true)).toBe(true);
  });
});
