import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NO_SNMP_FORM, cleanSnmpAuth, hostHasSnmpLogin, resolveHostSnmp, setHasLogin, setHasSnmp, snmpConfigFor, snmpFormFrom, snmpFromForm, snmpPortInvalid } from './hostSnmp';
import { findCredentialSet } from '../hooks/useCredentialSets';
import type { CredentialSet, HostEntry } from '../types/appTypes';

const decrypt = vi.fn(async (values: (string | undefined)[]) => values.map((v) => (v === undefined ? undefined : v.replace(/^\[SAFE\]/, ''))));

vi.mock('../services/tauriService', () => ({
  tauriService: {},
  isEncrypted: (v: string) => v.startsWith('[SAFE]'),
}));
vi.mock('../hooks/useHostManager', () => ({
  decryptBatch: (values: (string | undefined)[]) => decrypt(values),
  SNMP_SECRET_FIELDS: ['community', 'authPassword', 'privPassword'],
}));
vi.mock('../hooks/useCredentialSets', () => ({
  findCredentialSet: vi.fn(),
}));

const host = (snmp: HostEntry['snmp']): HostEntry => ({ protocol: 'ssh', host: ' 192.0.2.20 ', port: 22, snmp });

beforeEach(() => {
  decrypt.mockClear();
  vi.mocked(findCredentialSet).mockReset();
});

describe('cleanSnmpAuth', () => {
  it('keeps only the community for v2c', () => {
    expect(cleanSnmpAuth({ version: 'v2c', community: 'c', username: 'u', authPassword: 'a' })).toEqual({ version: 'v2c', community: 'c' });
  });

  it('keeps only what the v3 level uses, and drops blanks', () => {
    expect(cleanSnmpAuth({ version: 'v3', community: 'c', username: ' mon ', securityLevel: 'authNoPriv', authProtocol: 'sha1', authPassword: 'a', privPassword: 'p' }))
      .toEqual({ version: 'v3', username: 'mon', securityLevel: 'authNoPriv', authProtocol: 'sha1', authPassword: 'a' });
    expect(cleanSnmpAuth({ version: 'v3', username: '', securityLevel: 'noAuthNoPriv', authPassword: 'a' }))
      .toEqual({ version: 'v3', username: undefined, securityLevel: 'noAuthNoPriv' });
  });
});

describe('hostHasSnmpLogin', () => {
  it('needs a login of the host\'s own, or a set that still holds one', () => {
    expect(hostHasSnmpLogin(undefined)).toBe(false);
    expect(hostHasSnmpLogin(host(undefined))).toBe(false);
    expect(hostHasSnmpLogin(host({ port: 161, version: 'v2c' }))).toBe(true);
    // Deleting a set leaves the port behind.
    expect(hostHasSnmpLogin(host({ port: 161, credentialId: undefined }))).toBe(false);
    expect(hostHasSnmpLogin(host({ port: 161, credentialId: 'gone' }))).toBe(false);
    vi.mocked(findCredentialSet).mockReturnValue({ id: 'c1', name: 'corp', snmp: { version: 'v2c' } });
    expect(hostHasSnmpLogin(host({ port: 161, credentialId: 'c1' }))).toBe(true);
  });
});

describe('snmpConfigFor', () => {
  it('builds the v3 config the backend expects', () => {
    expect(snmpConfigFor('192.0.2.1', 161, { version: 'v3', username: 'mon', securityLevel: 'authPriv', authProtocol: 'sha256', authPassword: 'a', privProtocol: 'aes256', privPassword: 'p' }, ' ctx '))
      .toEqual({ host: '192.0.2.1', port: 161, version: 'v3', username: 'mon', securityLevel: 'authPriv', contextName: 'ctx', authProtocol: 'sha256', authPassword: 'a', privProtocol: 'aes256', privPassword: 'p' });
  });
});

describe('resolveHostSnmp', () => {
  it('is none for a host without SNMP settings', async () => {
    expect(await resolveHostSnmp(host(undefined))).toEqual({ kind: 'none' });
    expect(await resolveHostSnmp(undefined)).toEqual({ kind: 'none' });
  });

  it('decrypts the host\'s own community', async () => {
    const r = await resolveHostSnmp(host({ port: 1161, version: 'v2c', community: '[SAFE]ro' }));
    expect(r).toEqual({ kind: 'ok', config: { host: '192.0.2.20', port: 1161, version: 'v2c', community: 'ro' } });
  });

  it('takes the login from the SNMP set, not from anything left on the host', async () => {
    vi.mocked(findCredentialSet).mockReturnValue({ id: 's', name: 'ro', snmp: { version: 'v2c', community: '[SAFE]from-set' } });
    const r = await resolveHostSnmp(host({ port: 161, credentialId: 's', version: 'v2c', community: 'stale' }));
    expect(r).toEqual({ kind: 'ok', config: { host: '192.0.2.20', port: 161, version: 'v2c', community: 'from-set' } });
  });

  it('reports a deleted set, and a set without SNMP, as missing', async () => {
    expect(await resolveHostSnmp(host({ port: 161, credentialId: 'gone' }))).toEqual({ kind: 'missingSet' });
    vi.mocked(findCredentialSet).mockReturnValue({ id: 's', name: 'login only', username: 'u' });
    expect(await resolveHostSnmp(host({ port: 161, credentialId: 's' }))).toEqual({ kind: 'missingSet' });
  });

  it('fails closed when a secret cannot be decrypted', async () => {
    decrypt.mockResolvedValueOnce([undefined, undefined, undefined]);
    expect(await resolveHostSnmp(host({ port: 161, version: 'v2c', community: '[SAFE]x' }))).toEqual({ kind: 'failed' });
    decrypt.mockRejectedValueOnce(new Error('dpapi'));
    expect(await resolveHostSnmp(host({ port: 161, version: 'v2c', community: '[SAFE]x' }))).toEqual({ kind: 'failed' });
  });
});

describe('which sets are offered where', () => {
  const login: CredentialSet = { id: 'a', name: 'ops', username: '[SAFE]u' };
  const snmpOnly: CredentialSet = { id: 'b', name: 'ro', snmp: { version: 'v2c' } };
  // Left by an earlier build that let one set hold both; it counts as an SNMP set.
  const both: CredentialSet = { id: 'c', name: 'all', password: '[SAFE]p', snmp: { version: 'v2c' } };
  const empty: CredentialSet = { id: 'd', name: 'new' };

  it('offers each set for one kind of login only', () => {
    expect([login, snmpOnly, both, empty].filter(setHasLogin).map((s) => s.id)).toEqual(['a', 'd']);
    expect([login, snmpOnly, both, empty].filter(setHasSnmp).map((s) => s.id)).toEqual(['b', 'c']);
  });
});

describe('the host form\'s SNMP fields', () => {
  it('round-trips a host\'s own login', () => {
    const form = snmpFormFrom({ port: 1161, version: 'v2c', community: '[SAFE]x' }, { version: 'v2c', community: 'ro' });
    expect(form).toMatchObject({ enabled: true, credentialId: '', port: '1161', auth: { version: 'v2c', community: 'ro' } });
    expect(snmpFromForm(form)).toEqual({ port: 1161, version: 'v2c', community: 'ro' });
  });

  it('is off for a host without SNMP, and stores nothing then', () => {
    expect(snmpFormFrom(undefined, undefined)).toEqual(NO_SNMP_FORM);
    expect(snmpFromForm({ ...NO_SNMP_FORM, auth: { version: 'v2c', community: 'typed' } })).toBeUndefined();
  });

  it('stores only the link when a set is chosen, whatever was typed', () => {
    vi.mocked(findCredentialSet).mockReturnValue({ id: 's', name: 'ro', snmp: { version: 'v3' } });
    const form = { ...NO_SNMP_FORM, enabled: true, credentialId: 's', auth: { version: 'v2c' as const, community: 'stale' }, contextName: ' ctx ' };
    expect(snmpFromForm(form)).toEqual({ port: 161, credentialId: 's', contextName: 'ctx' });
  });

  it('keeps the v3 context only for v3, and falls back to 161 for a bad port', () => {
    const v2 = { ...NO_SNMP_FORM, enabled: true, auth: { version: 'v2c' as const, community: 'c' }, contextName: 'ctx', port: '0' };
    expect(snmpFromForm(v2)).toEqual({ port: 161, version: 'v2c', community: 'c' });
    expect(snmpPortInvalid(v2)).toBe(true);
    expect(snmpPortInvalid({ ...v2, port: '161' })).toBe(false);
    expect(snmpPortInvalid({ ...v2, enabled: false })).toBe(false);
  });
});

