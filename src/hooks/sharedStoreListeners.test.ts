import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { STORAGE_KEYS } from '../constants/storage';
import type { CredentialSet, HostTreeNode } from '../types/appTypes';

/**
 * The host tree and the credential sets follow changes made in another window
 * of the same process. Every window shares one localStorage, so by the time the
 * broadcast arrives it usually already holds the new value — the listener must
 * still move this window's in-memory copy.
 */

type Change = { channel: string; payload: string; origin: string };
let deliver: ((c: Change) => void)[] = [];

vi.mock('../utils/windowLabel', () => ({ IS_TAURI: true, WINDOW_LABEL: 'main' }));
vi.mock('../services/tauriService', () => ({
  isEncrypted: (v: string) => v.startsWith('[SAFE]'),
  tauriService: {
    onSharedStoreChanged: vi.fn(async (cb: (c: Change) => void) => {
      deliver.push(cb);
      return () => {};
    }),
    broadcastSharedChange: vi.fn(async () => {}),
    migrateHostTreeCredentials: vi.fn(async (json: string) => json),
    dpapiEncryptBatch: vi.fn(async (values: string[]) => values.map((v) => `[SAFE]${v}`)),
    dpapiDecryptBatch: vi.fn(async (values: string[]) => values.map((v) => v.replace(/^\[SAFE\]/, ''))),
    logDebug: vi.fn(async () => {}),
  },
}));

const host = (id: string): HostTreeNode => ({ id, type: 'host', name: id, entry: { protocol: 'ssh', host: '192.0.2.1', port: 22 } });

/** Another window wrote `value` to shared storage, then told everyone. */
function changedElsewhere(channel: string, value: string) {
  localStorage.setItem(channel, value);
  act(() => deliver.forEach((cb) => cb({ channel, payload: value, origin: 'win-1' })));
}

beforeEach(() => {
  localStorage.clear();
});

describe('a change made in another window', () => {
  it('reaches this window\'s host tree even when shared storage already holds it', async () => {
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([host('h1')]));
    deliver = [];
    vi.resetModules();
    const { useHostManager } = await import('./useHostManager');
    const { result } = renderHook(() => useHostManager());
    await waitFor(() => expect(result.current.tree.map((n) => n.id)).toEqual(['h1']));

    changedElsewhere(STORAGE_KEYS.HOST_TREE, JSON.stringify([host('h1'), host('h2')]));
    expect(result.current.tree.map((n) => n.id)).toEqual(['h1', 'h2']);
  });

  it('ignores this window\'s own broadcast', async () => {
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([host('h1')]));
    deliver = [];
    vi.resetModules();
    const { useHostManager } = await import('./useHostManager');
    const { result } = renderHook(() => useHostManager());
    await waitFor(() => expect(result.current.tree).toHaveLength(1));
    const value = JSON.stringify([]);
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, value);
    act(() => deliver.forEach((cb) => cb({ channel: STORAGE_KEYS.HOST_TREE, payload: value, origin: 'main' })));
    expect(result.current.tree).toHaveLength(1);
  });

  it('reaches this window\'s credential sets even when shared storage already holds them', async () => {
    deliver = [];
    vi.resetModules();
    const sets = await import('./useCredentialSets');
    const { result } = renderHook(() => sets.useCredentialSets());
    expect(result.current).toEqual([]);
    const next: CredentialSet[] = [{ id: 's1', name: 'ops' }];
    changedElsewhere(STORAGE_KEYS.CREDENTIAL_SETS, JSON.stringify(next));
    expect(result.current.map((s) => s.name)).toEqual(['ops']);
  });
});
