import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { CredentialSetsTab } from './CredentialSetsTab';
import { __reloadCredentialSetsForTests, getCredentialSets } from '../../hooks/useCredentialSets';
import { STORAGE_KEYS } from '../../constants/storage';
import type { CredentialSet, HostTreeNode } from '../../types/appTypes';

vi.mock('../../services/tauriService', () => ({
  isEncrypted: (v: string) => typeof v === 'string' && v.startsWith('[SAFE]'),
  tauriService: {
    dpapiEncryptBatch: vi.fn(async (values: string[]) => values.map((v) => `[SAFE]${v}`)),
    dpapiDecryptBatch: vi.fn(async (values: string[]) => values.map((v) => v.replace(/^\[SAFE\]/, ''))),
    migrateHostTreeCredentials: vi.fn(async (json: string) => json),
    logDebug: vi.fn(async () => undefined),
  },
}));

function seed(sets: CredentialSet[], tree: HostTreeNode[] = []) {
  localStorage.setItem(STORAGE_KEYS.CREDENTIAL_SETS, JSON.stringify(sets));
  localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify(tree));
  __reloadCredentialSetsForTests();
}

const host = (id: string, credentialId?: string): HostTreeNode => ({
  id, type: 'host', name: id, entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, credentialId },
});

beforeEach(() => {
  localStorage.clear();
  __reloadCredentialSetsForTests();
});

describe('CredentialSetsTab', () => {
  it('lists each set with its decrypted username and how many hosts use it', async () => {
    seed([{ id: 's1', name: 'site-a', username: '[SAFE]netops' }], [host('h1', 's1'), host('h2', 's1'), host('h3')]);
    render(<CredentialSetsTab />);
    expect(screen.getByText('site-a')).toBeTruthy();
    expect(await screen.findByText('netops')).toBeTruthy();
    expect(await screen.findByText('2 hosts')).toBeTruthy();
  });

  it('adds a set', async () => {
    render(<CredentialSetsTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'site-b' } });
    fireEvent.change(within(dialog).getByLabelText('Username'), { target: { value: 'alice' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getCredentialSets().map((s) => s.name)).toEqual(['site-b']));
  });

  it('will not save a duplicate name', async () => {
    seed([{ id: 's1', name: 'site-a' }]);
    render(<CredentialSetsTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'SITE-A' } });
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('deleting a set in use detaches the hosts that used it', async () => {
    seed([{ id: 's1', name: 'site-a' }], [host('h1', 's1'), host('h2')]);
    render(<CredentialSetsTab />);
    await screen.findByText('1 host');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog');
    expect(confirm.textContent).toContain('1 host uses it');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(getCredentialSets()).toEqual([]));
    await waitFor(() => {
      const saved: HostTreeNode[] = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE) ?? '[]');
      expect(saved.find((n) => n.id === 'h1')?.entry?.credentialId).toBeUndefined();
    });
  });
});
