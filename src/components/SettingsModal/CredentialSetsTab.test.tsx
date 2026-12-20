import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { tauriService } from '../../services/tauriService';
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
    fireEvent.click(within(screen.getByRole('region', { name: 'SSH / Telnet' })).getByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'site-b' } });
    fireEvent.change(within(dialog).getByLabelText('Username'), { target: { value: 'alice' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(getCredentialSets().map((s) => s.name)).toEqual(['site-b']));
  });

  it('will not save a duplicate name', async () => {
    seed([{ id: 's1', name: 'site-a' }]);
    render(<CredentialSetsTab />);
    fireEvent.click(within(screen.getByRole('region', { name: 'SSH / Telnet' })).getByRole('button', { name: 'Add' }));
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

  it('a cancelled edit stays closed when the decrypt answers late', async () => {
    seed([{ id: 's1', name: 'site-a', username: 'netops', password: '[SAFE]pw-1' }]);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) => {
      if (values.includes('[SAFE]pw-1')) await gate;
      return values.map((v) => v.replace(/^\[SAFE\]/, ''));
    });
    render(<CredentialSetsTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => {
      release();
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a late answer for a closed edit does not unlock the next set before its own decrypt', async () => {
    seed([
      { id: 's1', name: 'site-a', username: 'netops', password: '[SAFE]pw-1' },
      { id: 's2', name: 'site-b', username: 'ops', password: '[SAFE]pw-2' },
    ]);
    const gates: Record<string, () => void> = {};
    const gate1 = new Promise<void>((r) => { gates.one = r; });
    const gate2 = new Promise<void>((r) => { gates.two = r; });
    vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) => {
      if (values.includes('[SAFE]pw-1')) await gate1;
      if (values.includes('[SAFE]pw-2')) await gate2;
      return values.map((v) => v.replace(/^\[SAFE\]/, ''));
    });
    render(<CredentialSetsTab />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
    const dialog = await screen.findByRole('dialog');
    await act(async () => {
      gates.one();
    });
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      gates.two();
    });
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('adds an SNMP set from the SNMP list, with no SSH / Telnet fields', async () => {
    render(<CredentialSetsTab />);
    fireEvent.click(within(screen.getByRole('region', { name: 'SNMP' })).getByRole('button', { name: 'Add' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Username')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'snmp-ro' } });
    fireEvent.change(within(dialog).getByLabelText('Community string'), { target: { value: 'ro-test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const saved: CredentialSet[] = JSON.parse(localStorage.getItem(STORAGE_KEYS.CREDENTIAL_SETS) ?? '[]');
      expect(saved[0]?.snmp).toEqual({ version: 'v2c', community: '[SAFE]ro-test' });
      expect(saved[0]?.username).toBeUndefined();
    });
    expect(within(screen.getByRole('region', { name: 'SNMP' })).getByText('snmp-ro')).toBeTruthy();
  });

  it('an SSH / Telnet set has no SNMP fields and lists apart from SNMP sets', async () => {
    seed([
      { id: 's1', name: 'site-a', username: '[SAFE]netops' },
      { id: 's2', name: 'snmp-ro', snmp: { version: 'v2c', community: '[SAFE]ro' } },
    ]);
    render(<CredentialSetsTab />);
    const login = screen.getByRole('region', { name: 'SSH / Telnet' });
    const snmp = screen.getByRole('region', { name: 'SNMP' });
    expect(within(login).getByText('site-a')).toBeTruthy();
    expect(within(login).queryByText('snmp-ro')).toBeNull();
    expect(within(snmp).getByText('snmp-ro')).toBeTruthy();
    fireEvent.click(within(login).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Community string')).toBeNull();
  });

  it('opens an SNMP set decrypted for editing', async () => {
    seed([{ id: 's1', name: 'snmp-ro', snmp: { version: 'v2c', community: '[SAFE]ro-saved' } }]);
    render(<CredentialSetsTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect((within(dialog).getByLabelText('Community string') as HTMLInputElement).value).toBe('ro-saved'));
  });
});
