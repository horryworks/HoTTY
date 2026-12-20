import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import {
  __reloadCredentialSetsForTests,
  addCredentialSet,
  countCredentialSetUsers,
  deleteCredentialSet,
  detachCredentialSet,
  findCredentialSet,
  getCredentialSets,
  importCredentialSets,
  resolveCredentialSet,
  resolveCredentialSetUsernames,
  updateCredentialSet,
  useCredentialSets,
} from './useCredentialSets';
import { tauriService } from '../services/tauriService';
import { STORAGE_KEYS } from '../constants/storage';
import type { CredentialSet, HostTreeNode } from '../types/appTypes';

vi.mock('../services/tauriService', () => ({
  tauriService: {
    dpapiEncryptBatch: vi.fn(async (values: string[]) => values.map((v) => `[SAFE]${v}`)),
    dpapiDecryptBatch: vi.fn(async (values: string[]) => values.map((v) => v.replace(/^\[SAFE\]/, ''))),
    migrateHostTreeCredentials: vi.fn(async (treeJson: string) => treeJson),
    logDebug: vi.fn(async () => undefined),
  },
  isEncrypted: (value: string) => value.startsWith('[DPAPI]') || value.startsWith('[SAFE]'),
}));

const KEY = STORAGE_KEYS.CREDENTIAL_SETS;

function stored(): CredentialSet[] {
  return JSON.parse(localStorage.getItem(KEY) ?? '[]');
}

function seed(sets: CredentialSet[]) {
  localStorage.setItem(KEY, JSON.stringify(sets));
  __reloadCredentialSetsForTests();
}

beforeEach(() => {
  localStorage.clear();
  __reloadCredentialSetsForTests();
  vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) =>
    values.map((v) => v.replace(/^\[SAFE\]/, '')),
  );
});

describe('saving sets', () => {
  it('stores every secret encrypted and keeps the name as plaintext', async () => {
    const id = addCredentialSet({ name: ' site-a admin ', username: 'alice', password: 'hunter2', enablePassword: 'en' });
    await waitFor(() => expect(stored()).toHaveLength(1));
    expect(stored()[0]).toEqual({
      id,
      name: 'site-a admin',
      username: '[SAFE]alice',
      password: '[SAFE]hunter2',
      enablePassword: '[SAFE]en',
    });
  });

  it('treats empty fields as not set', async () => {
    addCredentialSet({ name: 'ro', username: 'bob', password: '', enablePassword: '' });
    await waitFor(() => expect(stored()).toHaveLength(1));
    expect(stored()[0].password).toBeUndefined();
    expect(stored()[0].enablePassword).toBeUndefined();
  });

  it('does not write plaintext when encryption fails', async () => {
    vi.mocked(tauriService.dpapiEncryptBatch).mockRejectedValueOnce(new Error('dpapi down'));
    addCredentialSet({ name: 'x', password: 'secret' });
    // The in-memory list shows it at once; storage never gets the plaintext.
    expect(getCredentialSets()).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('updates and deletes by id', async () => {
    seed([{ id: 's1', name: 'a', username: '[SAFE]alice' }, { id: 's2', name: 'b' }]);
    updateCredentialSet('s1', { name: 'a2', username: 'carol' });
    await waitFor(() => expect(stored()[0]).toEqual({ id: 's1', name: 'a2', username: '[SAFE]carol' }));
    deleteCredentialSet('s2');
    await waitFor(() => expect(stored().map((s) => s.id)).toEqual(['s1']));
  });

  it('import adds only sets that are not here yet', async () => {
    seed([{ id: 's1', name: 'local' }]);
    importCredentialSets([
      { id: 's1', name: 'from file' },
      { id: 's2', name: 'new', password: '[SAFE]pw' },
    ]);
    await waitFor(() => expect(stored()).toHaveLength(2));
    expect(findCredentialSet('s1')?.name).toBe('local');
    expect(stored()[1]).toEqual({ id: 's2', name: 'new', password: '[SAFE]pw' });
  });

  it('ignores a corrupt stored value', () => {
    localStorage.setItem(KEY, '{not json');
    __reloadCredentialSetsForTests();
    expect(getCredentialSets()).toEqual([]);
  });
});

describe('resolveCredentialSet', () => {
  it('decrypts the stored secrets', async () => {
    seed([{ id: 's1', name: 'a', username: '[SAFE]alice', password: '[SAFE]pw', enablePassword: '[SAFE]en' }]);
    await expect(resolveCredentialSet('s1')).resolves.toEqual({
      kind: 'ok', username: 'alice', password: 'pw', enablePassword: 'en',
    });
  });

  it('passes plaintext from an edit straight through', async () => {
    addCredentialSet({ name: 'a', username: 'alice' });
    const id = getCredentialSets()[0].id;
    await expect(resolveCredentialSet(id)).resolves.toEqual({
      kind: 'ok', username: 'alice', password: '', enablePassword: '',
    });
  });

  it('reports a set that is gone', async () => {
    await expect(resolveCredentialSet('nope')).resolves.toEqual({ kind: 'missing' });
    await expect(resolveCredentialSet(undefined)).resolves.toEqual({ kind: 'missing' });
  });

  it('never hands back ciphertext when decryption fails', async () => {
    seed([{ id: 's1', name: 'a', password: '[SAFE]pw' }]);
    vi.mocked(tauriService.dpapiDecryptBatch).mockRejectedValueOnce(new Error('ipc'));
    await expect(resolveCredentialSet('s1')).resolves.toEqual({ kind: 'failed' });
  });

  it('reports failure for a blob the backend could not decrypt', async () => {
    seed([{ id: 's1', name: 'a', password: '[SAFE]pw' }]);
    // The backend contains per-entry failures as ''.
    vi.mocked(tauriService.dpapiDecryptBatch).mockResolvedValueOnce(['']);
    await expect(resolveCredentialSet('s1')).resolves.toEqual({ kind: 'failed' });
  });
});

describe('resolveCredentialSetUsernames', () => {
  it('decrypts every username in one batch', async () => {
    seed([
      { id: 's1', name: 'a', username: '[SAFE]alice' },
      { id: 's2', name: 'b' },
      { id: 's3', name: 'c', username: 'plain' },
    ]);
    vi.mocked(tauriService.dpapiDecryptBatch).mockClear();
    const map = await resolveCredentialSetUsernames(getCredentialSets());
    expect(map).toEqual({ s1: 'alice', s2: '', s3: 'plain' });
    expect(tauriService.dpapiDecryptBatch).toHaveBeenCalledTimes(1);
  });
});

describe('hosts that use a set', () => {
  const tree: HostTreeNode[] = [
    {
      id: 'f', type: 'folder', name: 'site-a', children: [
        { id: 'h1', type: 'host', name: 'sw-01', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, credentialId: 's1' } },
        { id: 'h2', type: 'host', name: 'sw-02', entry: { protocol: 'telnet', host: '192.0.2.2', port: 23 } },
      ],
    },
    { id: 'h3', type: 'host', name: 'ap-01', entry: { protocol: 'ssh', host: '192.0.2.3', port: 22, credentialId: 's1' } },
  ];

  it('counts them across folders', () => {
    expect(countCredentialSetUsers(tree, 's1')).toBe(2);
    expect(countCredentialSetUsers(tree, 's2')).toBe(0);
  });

  it('detaching clears only that set', () => {
    const next = detachCredentialSet(tree, 's1');
    expect(countCredentialSetUsers(next, 's1')).toBe(0);
    expect(next[0].children?.[1]).toBe(tree[0].children?.[1]);
  });

  it('detaching an unused set returns the same tree', () => {
    expect(detachCredentialSet(tree, 'other')).toBe(tree);
  });
});

describe('useCredentialSets', () => {
  it('re-renders when a set is added', () => {
    const { result } = renderHook(() => useCredentialSets());
    expect(result.current).toEqual([]);
    act(() => {
      addCredentialSet({ name: 'a' });
    });
    expect(result.current.map((s) => s.name)).toEqual(['a']);
  });
});

describe('SNMP logins in sets', () => {
  beforeEach(() => {
    localStorage.clear();
    __reloadCredentialSetsForTests();
  });

  it('encrypts a set\'s SNMP secrets and leaves the rest readable', async () => {
    addCredentialSet({ name: 'snmp-ro', snmp: { version: 'v3', username: 'mon', securityLevel: 'authPriv', authProtocol: 'sha256', authPassword: 'a-pass', privProtocol: 'aes128', privPassword: 'p-pass' } });
    await waitFor(() => expect(stored()).toHaveLength(1));
    const snmp = stored()[0].snmp!;
    expect(snmp.authPassword).toBe('[SAFE]a-pass');
    expect(snmp.privPassword).toBe('[SAFE]p-pass');
    expect(snmp.username).toBe('mon');
    expect(JSON.stringify(stored())).not.toContain('"a-pass"');
  });

  const tree: HostTreeNode[] = [
    { id: 'h1', type: 'host', name: 'sw-01', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, credentialId: 'login', snmp: { port: 161, credentialId: 'ro' } } },
    { id: 'h2', type: 'host', name: 'sw-02', entry: { protocol: 'ssh', host: '192.0.2.2', port: 22, credentialId: 'ro' } },
  ];

  it('counts a host that uses the set only for SNMP', () => {
    expect(countCredentialSetUsers(tree, 'ro')).toBe(2);
    expect(countCredentialSetUsers(tree, 'login')).toBe(1);
  });

  it('detaching a set clears each link that names it and keeps the other', () => {
    const next = detachCredentialSet(tree, 'ro');
    expect(next[0].entry?.credentialId).toBe('login');
    expect(next[0].entry?.snmp).toEqual({ port: 161, credentialId: undefined });
    expect(next[1].entry?.credentialId).toBeUndefined();
  });
});

