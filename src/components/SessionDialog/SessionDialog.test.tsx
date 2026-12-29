import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { SessionDialog } from './SessionDialog';
import type { SessionRecord } from '../../hooks/useSessionManager';
import type { SessionRecordStatus } from '../../types/appTypes';
import { STORAGE_KEYS } from '../../constants/storage';
import { tauriService } from '../../services/tauriService';

const makeSessions = (entries: Array<[string, SessionRecordStatus]>): Map<string, SessionRecord> => {
  const m = new Map<string, SessionRecord>();
  for (const [id, status] of entries) {
    m.set(id, { id, status } as unknown as SessionRecord);
  }
  return m;
};

/** Captured `iap-connect-progress` callback so tests can push connect-phase events. */
let emitIapProgress: ((p: { sessionId: string; phase: string }) => void) | null = null;

// Mock tauriService
vi.mock('../../services/tauriService', () => ({
  tauriService: {
    focusWindow: vi.fn(),
    exportHtree: vi.fn(),
    selectImportFile: vi.fn(),
    decryptImportFile: vi.fn(),
    onIapConnectProgress: (cb: (p: { sessionId: string; phase: string }) => void) => {
      emitIapProgress = cb;
      return Promise.resolve(() => {
        emitIapProgress = null;
      });
    },
    openExternal: vi.fn(),
    logDebug: vi.fn(),
    listSerialPorts: vi.fn().mockResolvedValue([]),
    listWslDistributions: vi.fn().mockResolvedValue([]),
    detectGitBash: vi.fn().mockResolvedValue(null),
    dpapiEncryptBatch: vi.fn(async (values: string[]) => values.map(v => `[SAFE]${v}`)),
    dpapiDecryptBatch: vi.fn(async (values: string[]) => values.map(v => v.replace(/^\[SAFE\]/, ''))),
    migrateHostTreeCredentials: vi.fn(async (treeJson: string) => treeJson),
    // Private-key browse. The dialog plugin is reached through tauriService now,
    // so this stands in for the native picker (null = user cancelled).
    selectFile: vi.fn().mockResolvedValue(null),
    // The GCP tab's instance list subscribes to these on mount.
    onGcpRefreshProgress: () => Promise.resolve(() => {}),
    onGcpVmAction: () => Promise.resolve(() => {}),
    onGcpCacheUpdated: () => Promise.resolve(() => {}),
    gceIapGetCache: vi.fn().mockResolvedValue(null),
    gceIapListVmActions: vi.fn().mockResolvedValue([]),
  },
  isEncrypted: (value: string) => value.startsWith('[DPAPI]') || value.startsWith('[SAFE]'),
}));

const defaultProps = {
  open: true,
  onClose: vi.fn(),
  onConnect: vi.fn(),
};

describe('SessionDialog', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    emitIapProgress = null;
  });

  it('renders nothing when not open', () => {
    const { container } = render(<SessionDialog {...defaultProps} open={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders when open', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.getByText('SSH / Telnet')).toBeTruthy();
  });

  it('shows two-panel layout with tree and form', () => {
    const { container } = render(<SessionDialog {...defaultProps} />);
    expect(container.querySelector('.host-panel')).toBeTruthy();
    expect(container.querySelector('.form-panel')).toBeTruthy();
    expect(container.querySelector('.panel-divider')).toBeTruthy();
  });

  it('offers only SSH and Telnet, as a two-button switch', () => {
    render(<SessionDialog {...defaultProps} />);
    const group = screen.getByRole('group', { name: 'Protocol' });
    const buttons = Array.from(group.querySelectorAll('button')).map(b => b.textContent);
    expect(buttons).toEqual(['SSH', 'Telnet']);
    expect(screen.getByRole('button', { name: 'SSH' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('switching to Telnet sets port 23, and back to SSH sets 22', () => {
    const { container } = render(<SessionDialog {...defaultProps} />);
    const port = () => (container.querySelector('input[type="number"]') as HTMLInputElement).value;
    fireEvent.click(screen.getByRole('button', { name: 'Telnet' }));
    expect(screen.getByRole('button', { name: 'Telnet' }).getAttribute('aria-pressed')).toBe('true');
    expect(port()).toBe('23');
    fireEvent.click(screen.getByRole('button', { name: 'SSH' }));
    expect(port()).toBe('22');
  });

  it('shows no tab row: the menu row picked decides the dialog', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('shows Connect button', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.getByText('Connect')).toBeTruthy();
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    render(<SessionDialog {...defaultProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows host tree empty message when tree is empty', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.getByText(/Right-click or use the \+ buttons/)).toBeTruthy();
  });

  it('shows encoding selector', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.getByText('Encoding')).toBeTruthy();
  });

  it('shows Host/IP and Port fields for SSH protocol', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.getByText('Host/IP')).toBeTruthy();
    expect(screen.getByText('Port')).toBeTruthy();
    expect(screen.getByText('Username')).toBeTruthy();
    expect(screen.getByText('Password')).toBeTruthy();
  });

  it('shows a form mistake in the dialog itself, not in a browser alert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const onConnect = vi.fn();
    const { container } = render(<SessionDialog {...defaultProps} onConnect={onConnect} />);
    const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(hostInput, { target: { value: 'sw 01' } });
    });
    const usernameInput = container.querySelectorAll('.form-panel input[type="text"]')[1] as HTMLInputElement;
    await act(async () => {
      fireEvent.change(usernameInput, { target: { value: 'bob' } });
    });
    expect((screen.getByText('Connect') as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByText('Connect'));
    });
    expect(onConnect).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Host contains invalid whitespace');
    alertSpy.mockRestore();
  });

  it('shows what the host tree reports above the tree (an export that failed)', async () => {
    vi.mocked(tauriService.exportHtree).mockResolvedValue({ success: false, error: 'disk full' });
    render(<SessionDialog {...defaultProps} />);
    fireEvent.click(screen.getByTitle('Export Tree'));
    const exportBtn = screen.getByRole('button', { name: 'Export' });
    // The connection form has its own password field; take the export dialog's.
    const pw = exportBtn.closest('.dlg-surface')!.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(pw, { target: { value: 'long enough' } });
    fireEvent.click(exportBtn);
    const message = await screen.findByText('disk full');
    const notice = message.closest('.host-tree-notice') as HTMLElement;
    expect(notice.getAttribute('role')).toBe('alert');
    fireEvent.click(notice.querySelector('button')!);
    expect(screen.queryByText('disk full')).toBeNull();
  });

  it('shows Private Key Path for SSH protocol', () => {
    render(<SessionDialog {...defaultProps} />);
    expect(screen.getByText('Private Key Path (optional)')).toBeTruthy();
  });

  it('can be grabbed on every edge and corner', () => {
    const { container } = render(<SessionDialog {...defaultProps} />);
    expect(container.querySelectorAll('.drf-edge')).toHaveLength(8);
    expect(container.querySelector('.drf-se')).toBeTruthy();
  });

  describe('drag does not reset the form (regression)', () => {
    /** Selects the one saved host, leaving the form clean but not "new". */
    async function selectHost(seed: string) {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: seed, type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.20', port: 22, username: 'alice' } },
      ]));
      const view = render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      expect(view.container.querySelector('.banner-editing-name')?.textContent).toBe('Sample Box');
      return view;
    }

    it('keeps the selected host when a resize drag ends on the dialog', async () => {
      const { container } = await selectHost('host-drag-1');
      const dialog = container.querySelector('.session-dialog-content') as HTMLElement;

      // Press on the grip, release somewhere else inside the dialog: the click
      // surfaces on the dialog, which matches no allow-list selector.
      fireEvent.mouseDown(container.querySelector('.drf-se') as HTMLElement);
      await act(async () => {
        fireEvent.click(dialog);
      });

      expect(container.querySelector('.banner-editing-name')?.textContent).toBe('Sample Box');
      expect(container.querySelector('.banner-new')).toBeNull();
    });

    it('keeps the selected host when a divider drag ends on the dialog', async () => {
      const { container } = await selectHost('host-drag-2');
      const dialog = container.querySelector('.session-dialog-content') as HTMLElement;

      fireEvent.mouseDown(container.querySelector('.panel-divider') as HTMLElement);
      await act(async () => {
        fireEvent.click(dialog);
      });

      expect(container.querySelector('.banner-editing-name')?.textContent).toBe('Sample Box');
    });

    it('still starts a new connection on a real click in the blank area', async () => {
      const { container } = await selectHost('host-drag-3');
      const dialog = container.querySelector('.session-dialog-content') as HTMLElement;

      // Pressed and released on the same blank spot — a genuine click.
      fireEvent.mouseDown(dialog);
      await act(async () => {
        fireEvent.click(dialog);
      });

      expect(container.querySelector('.banner-new')).toBeTruthy();
    });

    it('keeps the selected host when a nested dialog is clicked', async () => {
      const { container } = await selectHost('host-drag-4');

      // Open the discard prompt by editing, then clicking the clear button.
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.99' } });
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      const confirm = container.querySelector('.confirm-modal') as HTMLElement;
      expect(confirm).toBeTruthy();

      // A click inside the nested dialog must not reach the dialog behind it.
      // This used to be guarded by an allow-list of overlay class names, and a
      // dialog missing from that list blanked the form underneath.
      await act(async () => {
        fireEvent.mouseDown(confirm);
        fireEvent.click(confirm);
      });

      expect(container.querySelector('.confirm-modal')).toBeTruthy();
    });
  });

  describe('New Connection status banner', () => {
    it('shows "New Connection" when nothing is selected', () => {
      const { container } = render(<SessionDialog {...defaultProps} />);
      const banner = container.querySelector('.form-status-banner .banner-new');
      expect(banner?.textContent).toContain('New Connection');
    });

    it('shows the New Connection pseudo-row in the host tree', () => {
      const { container } = render(<SessionDialog {...defaultProps} />);
      const row = container.querySelector('.host-tree-row.new-connection');
      expect(row).toBeTruthy();
      // With no host selected, the pseudo-row should be highlighted.
      expect(row?.classList.contains('selected')).toBe(true);
    });

    it('switches the banner to "Editing: ..." with a × button when a host is clicked', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-1', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.5', port: 22 } },
      ]));
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      expect(screen.getByText(/Editing:/)).toBeTruthy();
      expect(screen.getByLabelText('Clear form and start new connection')).toBeTruthy();
    });

    it('× clears the form immediately when the form is not dirty', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-2', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.6', port: 22 } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      // Banner is in the editing state.
      expect(screen.getByText(/Editing:/)).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      // No ConfirmModal because nothing was edited after selection.
      expect(container.querySelector('.confirm-modal')).toBeNull();
      // Banner is back to the new-connection state.
      const banner = container.querySelector('.banner-new');
      expect(banner).toBeTruthy();
    });

    it('shows the discard confirmation when × is clicked with unsaved changes', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-3', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.7', port: 22, username: 'alice' } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      // Edit the host field to make the form dirty.
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(hostInput).toBeTruthy();
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.99' } });
      });
      // Click × — should show discard confirmation.
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      expect(container.querySelector('.confirm-modal')).toBeTruthy();
      expect(screen.getByText('Discard')).toBeTruthy();
    });

    it('Cancel on the discard modal preserves the current form state', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-4', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.8', port: 22, username: 'alice' } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.99' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      // Cancel the discard.
      await act(async () => {
        fireEvent.click(screen.getByText('Cancel'));
      });
      // Modal closed, banner is still in editing state, host field is preserved.
      expect(container.querySelector('.confirm-modal')).toBeNull();
      expect(screen.getByText(/Editing:/)).toBeTruthy();
      expect((container.querySelector('input[placeholder="example.com"]') as HTMLInputElement).value).toBe('10.0.0.99');
    });

    it('Discard confirms and clears the form', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-5', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.9', port: 22, username: 'alice' } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.99' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Discard'));
      });
      // Modal closed, banner reset, host field cleared.
      expect(container.querySelector('.confirm-modal')).toBeNull();
      expect(container.querySelector('.banner-new')).toBeTruthy();
      expect((container.querySelector('input[placeholder="example.com"]') as HTMLInputElement).value).toBe('');
    });

    it('does NOT prompt when switching from a typed New Connection to a saved host — the input is stashed as a draft', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-6', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.10', port: 22, username: 'alice' } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      // Type something in New Connection mode.
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.50' } });
      });
      // Click a saved host — should switch immediately with no Discard prompt.
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      expect(container.querySelector('.confirm-modal')).toBeNull();
      expect(screen.getByText(/Editing:/)).toBeTruthy();
    });

    it('restores the typed New Connection draft when × is clicked from a saved host', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-7', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.11', port: 22, username: 'alice' } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      // Type in New Connection.
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.50' } });
      });
      // Switch to saved host (stashes draft).
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      // Banner is in editing state.
      expect(screen.getByText(/Editing:/)).toBeTruthy();
      // Click × to return to New Connection — draft should be restored.
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      expect(container.querySelector('.banner-new')).toBeTruthy();
      const restoredHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(restoredHostInput.value).toBe('10.0.0.50');
    });

    it('preserves the form values after Connect so that auth-failure retry works', async () => {
      // onConnect only initiates the attempt — the backend reports success
      // or failure asynchronously, so we deliberately keep the form populated
      // so the user can edit (e.g. fix a wrong password) and retry without
      // re-typing everything.
      const onConnect = vi.fn();
      const { container } = render(<SessionDialog {...defaultProps} onConnect={onConnect} />);
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.99' } });
      });
      const usernameInput = container.querySelectorAll('.form-panel input[type="text"]')[1] as HTMLInputElement;
      await act(async () => {
        fireEvent.change(usernameInput, { target: { value: 'bob' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
      // Form still holds the typed values for the next retry attempt.
      const stillHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(stillHostInput.value).toBe('10.0.0.99');
    });

    it('clears the form and the draft when a saved-host connect transitions to "connected"', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-success-1', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.20', port: 22, username: 'alice' } },
      ]));
      const onConnect = vi.fn().mockReturnValue('sess-success');
      let sessions = makeSessions([['sess-success', 'connecting']]);
      const { container, rerender } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />,
      );
      // Type in New Connection → stashes draft when we navigate to a saved host.
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.99' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      // Connect from the saved host edit form.
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
      // The session transitions to 'connected' — the form and draft should
      // both be cleared by the subscription effect.
      sessions = makeSessions([['sess-success', 'connected']]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      });
      // Form is empty immediately (no need to click × first).
      const hostAfter = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(hostAfter.value).toBe('');
      // Banner is in the new-connection state.
      expect(container.querySelector('.banner-new')).toBeTruthy();
      // The draft was also cleared — × on the New Connection banner is not
      // shown, but if the user navigates to a saved host and back, no draft
      // is restored.
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      const finalHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(finalHostInput.value).toBe('');
    });

    it('keeps the New Connection form populated when the initiated session transitions to "connected"', async () => {
      // A manually-entered New Connection (no saved host selected) must retain
      // host/username/password after a successful connect, so the next open is
      // pre-filled for a similar host.
      const onConnect = vi.fn().mockReturnValue('sess-nc');
      let sessions = makeSessions([['sess-nc', 'connecting']]);
      const { container, rerender } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />,
      );
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.42' } });
      });
      const usernameInput = container.querySelectorAll('.form-panel input[type="text"]')[1] as HTMLInputElement;
      await act(async () => {
        fireEvent.change(usernameInput, { target: { value: 'carol' } });
      });
      const passwordInput = container.querySelector('input[type="password"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(passwordInput, { target: { value: 's3cret' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
      // Backend reports success — the New Connection form must NOT be cleared.
      sessions = makeSessions([['sess-nc', 'connected']]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      });
      const hostAfter = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      const usernameAfter = container.querySelectorAll('.form-panel input[type="text"]')[1] as HTMLInputElement;
      const passwordAfter = container.querySelector('input[type="password"]') as HTMLInputElement;
      expect(hostAfter.value).toBe('10.0.0.42');
      expect(usernameAfter.value).toBe('carol');
      expect(passwordAfter.value).toBe('s3cret');
    });

    it('preserves the draft when the initiated session fails (auth error)', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-fail-1', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.21', port: 22, username: 'alice' } },
      ]));
      const onConnect = vi.fn().mockReturnValue('sess-fail');
      let sessions = makeSessions([['sess-fail', 'connecting']]);
      const { container, rerender } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />,
      );
      // Type in New Connection → stashes draft when we navigate to a saved host.
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.77' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
      // Session goes to 'error' (e.g. auth failure) — draft must survive.
      sessions = makeSessions([['sess-fail', 'error']]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      });
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      const restoredHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(restoredHostInput.value).toBe('10.0.0.77');
    });

    it('shows a saved host\'s enable password, keeps it on connect, and never sends it', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-en-1', type: 'host', name: 'Edge Router', entry: { protocol: 'telnet', host: '192.0.2.30', port: 23, username: 'alice', enablePassword: '[SAFE]en-pass' } },
      ]));
      const onConnect = vi.fn().mockReturnValue('sess-en');
      render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={makeSessions([['sess-en', 'connecting']])} />);
      // A New Connection has no saved host to hold one.
      expect(screen.queryByText('Enable Password')).toBeNull();
      await act(async () => {
        fireEvent.click(screen.getByText('Edge Router'));
      });
      const label = screen.getByText('Enable Password');
      const field = label.parentElement!.querySelector('input') as HTMLInputElement;
      expect(field.value).toBe('en-pass');
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(onConnect.mock.calls[0][0])).not.toContain('en-pass');
      // Connecting rebuilds the host entry; the enable password must survive it.
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
      expect(saved[0].entry.enablePassword).toBe('[SAFE]en-pass');
    });

    it('keeps a host\'s SNMP settings when connecting rebuilds its entry', async () => {
      const snmp = { port: 161, version: 'v2c', community: '[SAFE]ro-test', credentialId: undefined };
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-snmp-1', type: 'host', name: 'Core Switch', entry: { protocol: 'ssh', host: '192.0.2.31', port: 22, username: 'alice', snmp } },
      ]));
      const onConnect = vi.fn().mockReturnValue('sess-snmp');
      render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={makeSessions([['sess-snmp', 'connecting']])} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Core Switch'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(onConnect.mock.calls[0][0])).not.toContain('ro-test');
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
      expect(saved[0].entry.snmp).toEqual({ port: 161, version: 'v2c', community: '[SAFE]ro-test' });
    });

    it('shows a saved host\'s SNMP settings in its form, decrypted, and saves a change', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-snmp-2', type: 'host', name: 'Edge Switch', entry: { protocol: 'ssh', host: '192.0.2.32', port: 22, snmp: { port: 161, version: 'v2c', community: '[SAFE]ro-old' } } },
      ]));
      render(<SessionDialog {...defaultProps} />);
      // A New Connection has no saved host to hold SNMP settings.
      expect(screen.queryByRole('checkbox', { name: 'SNMP' })).toBeNull();
      await act(async () => {
        fireEvent.click(screen.getByText('Edge Switch'));
      });
      expect((screen.getByRole('checkbox', { name: 'SNMP' }) as HTMLInputElement).checked).toBe(true);
      const community = screen.getByLabelText('Community string') as HTMLInputElement;
      expect(community.value).toBe('ro-old');
      const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      fireEvent.change(community, { target: { value: 'ro-new' } });
      expect(save.disabled).toBe(false);
      await act(async () => {
        fireEvent.click(save);
      });
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
        expect(saved[0].entry.snmp).toEqual({ port: 161, version: 'v2c', community: '[SAFE]ro-new' });
      });
      expect(save.disabled).toBe(true);
    });

    it('keeps an SNMP login it could not decrypt when other fields are saved', async () => {
      vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) =>
        values.map((v) => (v === '[SAFE]unreadable' ? '' : v.replace(/^\[SAFE\]/, ''))));
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-snmp-4', type: 'host', name: 'Old Switch', entry: { protocol: 'ssh', host: '192.0.2.34', port: 22, snmp: { port: 161, version: 'v2c', community: '[SAFE]unreadable' } } },
      ]));
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Old Switch'));
      });
      expect(screen.getByText(/could not be decrypted/)).toBeTruthy();
      fireEvent.change(screen.getByText('Name').parentElement!.querySelector('input')!, { target: { value: 'Old Switch 2' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
        expect(saved[0].name).toBe('Old Switch 2');
        expect(saved[0].entry.snmp).toEqual({ port: 161, version: 'v2c', community: '[SAFE]unreadable' });
      });
    });

    it('does not bring the decrypt warning back after a new SNMP login is saved', async () => {
      vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) =>
        values.map((v) => (v === '[SAFE]unreadable' ? '' : v.replace(/^\[SAFE\]/, ''))));
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-snmp-5', type: 'host', name: 'Old Switch', entry: { protocol: 'ssh', host: '192.0.2.35', port: 22, snmp: { port: 161, version: 'v2c', community: '[SAFE]unreadable' } } },
      ]));
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Old Switch'));
      });
      expect(screen.getByText(/could not be decrypted/)).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Community string'), { target: { value: 'ro-new' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
        expect(saved[0].entry.snmp.community).toBe('[SAFE]ro-new');
      });
      expect(screen.queryByText(/could not be decrypted/)).toBeNull();
    });

    it('neither saves nor connects with an SNMP port out of range', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-snmp-6', type: 'host', name: 'Edge Switch', entry: { protocol: 'ssh', host: '192.0.2.36', port: 22, username: 'alice', snmp: { port: 1161, version: 'v2c', community: '[SAFE]ro-test' } } },
      ]));
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Edge Switch'));
      });
      const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
      const connectBtn = screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement;
      const snmpPort = document.querySelector('.host-snmp input[type="number"]') as HTMLInputElement;
      fireEvent.change(snmpPort, { target: { value: '70000' } });
      expect(save.disabled).toBe(true);
      expect(connectBtn.disabled).toBe(true);
      // Enter submits the form without going through the button.
      await act(async () => {
        fireEvent.submit(document.querySelector('.form-panel form')!);
      });
      expect(defaultProps.onConnect).not.toHaveBeenCalled();
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!)[0].entry.snmp.port).toBe(1161);
      fireEvent.change(snmpPort, { target: { value: '1162' } });
      expect(save.disabled).toBe(false);
      expect(connectBtn.disabled).toBe(false);
    });

    it('turns SNMP on for a host that had none, and off again', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-snmp-3', type: 'host', name: 'Core Router', entry: { protocol: 'ssh', host: '192.0.2.33', port: 22 } },
      ]));
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Core Router'));
      });
      const toggle = screen.getByRole('checkbox', { name: 'SNMP' }) as HTMLInputElement;
      expect(toggle.checked).toBe(false);
      expect(screen.queryByLabelText('Community string')).toBeNull();
      fireEvent.click(toggle);
      fireEvent.change(screen.getByLabelText('Community string'), { target: { value: 'ro-test' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
        expect(saved[0].entry.snmp).toEqual({ port: 161, version: 'v2c', community: '[SAFE]ro-test' });
      });
      fireEvent.click(toggle);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
        expect(saved[0].entry.snmp).toBeUndefined();
      });
    });

    it('a slow decrypt for an earlier host never fills the form of the host picked after it', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-a', type: 'host', name: 'Host A', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, username: 'alice', password: '[SAFE]pass-a' } },
        { id: 'host-b', type: 'host', name: 'Host B', entry: { protocol: 'ssh', host: '192.0.2.2', port: 22, username: 'bob', password: 'pass-b' } },
      ]));
      const decrypt = vi.mocked(tauriService.dpapiDecryptBatch);
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      decrypt.mockImplementation(async (values: string[]) => {
        if (values.includes('[SAFE]pass-a')) await gate;
        return values.map((v) => v.replace(/^\[SAFE\]/, ''));
      });
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Host A'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Host B'));
      });
      await act(async () => {
        release();
      });
      const field = (label: string) =>
        screen.getByText(label).parentElement!.querySelector('input') as HTMLInputElement;
      expect(field('Password').value).toBe('pass-b');
      expect(field('Username').value).toBe('bob');
    });

    it('keeps the form locked while the newest host decrypts, even when an older one finishes first', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-a', type: 'host', name: 'Host A', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, username: 'alice', password: '[SAFE]pass-a' } },
        { id: 'host-b', type: 'host', name: 'Host B', entry: { protocol: 'ssh', host: '192.0.2.2', port: 22, username: 'bob', password: '[SAFE]pass-b' } },
      ]));
      const gates: Record<string, () => void> = {};
      const gateFor = (key: string) => new Promise<void>((r) => { gates[key] = r; });
      const gateA = gateFor('a');
      const gateB = gateFor('b');
      vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) => {
        if (values.includes('[SAFE]pass-a')) await gateA;
        if (values.includes('[SAFE]pass-b')) await gateB;
        return values.map((v) => v.replace(/^\[SAFE\]/, ''));
      });
      render(<SessionDialog {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Host A'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Host B'));
      });
      await act(async () => {
        gates.a();
      });
      const field = (label: string) =>
        screen.getByText(label).parentElement!.querySelector('input') as HTMLInputElement;
      expect(field('Password').disabled).toBe(true);
      await act(async () => {
        gates.b();
      });
      expect(field('Password').disabled).toBe(false);
      expect(field('Password').value).toBe('pass-b');
    });

    describe('jumpbox', () => {
      const seed = (jumpboxId: string) => localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'jump', type: 'host', name: 'jump-01', entry: { protocol: 'ssh', host: '192.0.2.9', port: 22, username: 'alice', password: 'jump-pw', isJumpbox: true } },
        { id: 'host-t', type: 'host', name: 'Target', entry: { protocol: 'telnet', host: '192.0.2.1', port: 23, username: 'bob', password: 'pw', jumpboxId } },
      ]));
      const connectBy = async (how: 'form' | 'double-click') => {
        const onConnect = vi.fn();
        render(<SessionDialog {...defaultProps} onConnect={onConnect} />);
        // Held on to: once it is selected, the form shows the name too.
        const row = screen.getByText('Target');
        await act(async () => { fireEvent.click(row); });
        await act(async () => {
          if (how === 'form') (document.querySelector('form') as HTMLFormElement).requestSubmit();
          else fireEvent.doubleClick(row);
        });
        return onConnect;
      };

      it.each(['form', 'double-click'] as const)('connects through the chosen jumpbox (%s)', async (how) => {
        seed('jump');
        const onConnect = await connectBy(how);
        expect(onConnect).toHaveBeenCalledTimes(1);
        expect(onConnect.mock.calls[0][0].config).toMatchObject({
          host: '192.0.2.1',
          jumpbox: { host: '192.0.2.9', port: 22, username: 'alice', password: 'jump-pw' },
        });
      });

      it.each(['form', 'double-click'] as const)('refuses instead of connecting directly when the jumpbox is gone (%s)', async (how) => {
        seed('deleted-id');
        const onConnect = await connectBy(how);
        expect(onConnect).not.toHaveBeenCalled();
        expect(screen.getByText(/jumpbox this host uses no longer exists/)).toBeTruthy();
        expect(screen.getByText('(unavailable jumpbox)')).toBeTruthy();
      });
    });

    it('does not connect on Enter while the login is still being decrypted', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-a', type: 'host', name: 'Host A', entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, username: 'alice', password: '[SAFE]pass-a' } },
      ]));
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      vi.mocked(tauriService.dpapiDecryptBatch).mockImplementation(async (values: string[]) => {
        await gate;
        return values.map((v) => v.replace(/^\[SAFE\]/, ''));
      });
      const onConnect = vi.fn();
      render(<SessionDialog {...defaultProps} onConnect={onConnect} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Host A'));
      });
      const form = document.querySelector('form') as HTMLFormElement;
      await act(async () => {
        form.requestSubmit();
      });
      await act(async () => {
        release();
      });
      expect(onConnect).not.toHaveBeenCalled();
      await act(async () => {
        form.requestSubmit();
      });
      expect(onConnect).toHaveBeenCalledTimes(1);
    });

    it('does not clear the draft while the session is still in the "connecting" state', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-conn-1', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.22', port: 22, username: 'alice' } },
      ]));
      const onConnect = vi.fn().mockReturnValue('sess-pending');
      let sessions = makeSessions([['sess-pending', 'connecting']]);
      const { container, rerender } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />,
      );
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: '10.0.0.55' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Connect'));
      });
      // Sessions Map updates but the initiated session is still 'connecting'.
      sessions = makeSessions([['sess-pending', 'connecting']]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      });
      // Draft must survive.
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      const restoredHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(restoredHostInput.value).toBe('10.0.0.55');
    });

    it('replaces the draft each time the user navigates away from New Connection', async () => {
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-banner-9', type: 'host', name: 'Sample Box', entry: { protocol: 'ssh', host: '10.0.0.13', port: 22, username: 'alice' } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      // First draft.
      await act(async () => {
        fireEvent.change(hostInput, { target: { value: 'first.example.com' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      // Return to New Connection — first draft restored.
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      // Edit the draft and re-stash it.
      const restoredHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => {
        fireEvent.change(restoredHostInput, { target: { value: 'second.example.com' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByText('Sample Box'));
      });
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      // The newest typed value wins.
      const finalHostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(finalHostInput.value).toBe('second.example.com');
    });

    it('resets protocol to SSH + port 22 (not stale telnet + port 22) when returning to New Connection from a saved telnet host', async () => {
      // Regression: resetForm reset the port to '22' but left protocol
      // untouched, so leaving a telnet host produced a "Telnet but port 22"
      // mismatch (port only re-derives from the protocol <select> onChange).
      localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
        { id: 'host-telnet-1', type: 'host', name: 'Telnet Box', entry: { protocol: 'telnet', host: '10.0.0.30', port: 23 } },
      ]));
      const { container } = render(<SessionDialog {...defaultProps} />);
      // Select the saved telnet host → protocol telnet, port 23.
      await act(async () => {
        fireEvent.click(screen.getByText('Telnet Box'));
      });
      expect(screen.getByRole('button', { name: 'Telnet' }).getAttribute('aria-pressed')).toBe('true');
      // Return to New Connection (form not dirty → resets immediately).
      await act(async () => {
        fireEvent.click(screen.getByLabelText('Clear form and start new connection'));
      });
      expect(container.querySelector('.banner-new')).toBeTruthy();
      // A fresh New Connection must be SSH on port 22 — not telnet on 22.
      expect(screen.getByRole('button', { name: 'SSH' }).getAttribute('aria-pressed')).toBe('true');
      expect((container.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('22');
    });
  });

  describe('In-dialog connect lifecycle (wait / success / failure / cancel)', () => {
    // Fill a New Connection SSH form enough that Connect is enabled.
    const fillNewSsh = async (container: HTMLElement, host = '10.0.0.100', user = 'root') => {
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      await act(async () => { fireEvent.change(hostInput, { target: { value: host } }); });
      const usernameInput = container.querySelectorAll('.form-panel input[type="text"]')[1] as HTMLInputElement;
      await act(async () => { fireEvent.change(usernameInput, { target: { value: user } }); });
    };

    it('enters the connecting state and disables Connect while the attempt is in progress', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-c1');
      const sessions = makeSessions([['sess-c1', 'connecting']]);
      const { container } = render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      expect(onConnect).toHaveBeenCalledTimes(1);
      // Connecting indicator visible; Connect button shows the connecting label and is disabled.
      expect(container.querySelector('.connect-status')).toBeTruthy();
      const submit = container.querySelector('.btn-primary') as HTMLButtonElement;
      expect(submit.textContent).toContain('Connecting');
      expect(submit.disabled).toBe(true);
      // A Cancel button is offered.
      expect(screen.getByText('Cancel')).toBeTruthy();
    });

    it('renders the connect indicator at dialog level (outside the Hosts form-panel) so it shows on every tab', async () => {
      // Regression: the GCP tab connect looked frozen because the "Connecting…"
      // spinner + Cancel lived inside .form-panel, which only renders on Hosts.
      const onConnect = vi.fn().mockReturnValue('sess-dlg');
      const sessions = makeSessions([['sess-dlg', 'connecting']]);
      const { container } = render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      const banner = container.querySelector('.connect-status-dialog');
      expect(banner).toBeTruthy();
      // Must NOT be nested in the Hosts-only form panel (that was the bug).
      expect(banner!.closest('.form-panel')).toBeNull();
      expect(screen.getByText('Cancel')).toBeTruthy();
    });

    it('shows the IAP connect-phase label from iap-connect-progress next to the spinner', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-phase');
      const sessions = makeSessions([['sess-phase', 'connecting']]);
      const { container } = render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      // Default generic label before any phase event.
      expect(container.querySelector('.connect-status-text')?.textContent).toContain('Connecting');
      // Backend reports the key-enrollment phase for this session.
      await act(async () => { emitIapProgress?.({ sessionId: 'sess-phase', phase: 'enrolling' }); });
      expect(container.querySelector('.connect-status-text')?.textContent).toContain('Registering SSH key');
    });

    it('calls onConnected when the initiated session becomes connected', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-ok');
      const onConnected = vi.fn();
      let sessions = makeSessions([['sess-ok', 'connecting']]);
      const { container, rerender } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} onConnected={onConnected} sessions={sessions} />,
      );
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      sessions = makeSessions([['sess-ok', 'connected']]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} onConnected={onConnected} sessions={sessions} />);
      });
      expect(onConnected).toHaveBeenCalledWith('sess-ok');
    });

    it('shows the failure reason inline and preserves the form when the session errors', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-bad');
      const onConnected = vi.fn();
      let sessions = makeSessions([['sess-bad', 'connecting']]);
      const { container, rerender } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} onConnected={onConnected} sessions={sessions} />,
      );
      await fillNewSsh(container, '203.0.113.9', 'admin');
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      // Backend reports failure with a humanized reason on the session record.
      sessions = new Map([['sess-bad', {
        id: 'sess-bad', status: 'error', errorMessage: 'Password authentication failed',
      } as unknown as SessionRecord]]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} onConnected={onConnected} sessions={sessions} />);
      });
      // Reason shown inline; onConnected NOT called; form retained; Connect re-enabled.
      expect(container.querySelector('.connect-status-error')).toBeTruthy();
      expect(screen.getByText('Password authentication failed')).toBeTruthy();
      expect(onConnected).not.toHaveBeenCalled();
      expect((container.querySelector('input[placeholder="example.com"]') as HTMLInputElement).value).toBe('203.0.113.9');
      expect((container.querySelector('.btn-primary') as HTMLButtonElement).disabled).toBe(false);
    });

    it('falls back to a generic reason when the failed record carries no message', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-generic');
      let sessions = makeSessions([['sess-generic', 'connecting']]);
      const { container, rerender } = render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      sessions = makeSessions([['sess-generic', 'error']]);
      await act(async () => {
        rerender(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={sessions} />);
      });
      expect(container.querySelector('.connect-status-error')?.textContent).toContain('Connection failed');
    });

    it('Cancel aborts the in-progress connection and returns to an editable form', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-cancel');
      const onCancelConnect = vi.fn();
      const sessions = makeSessions([['sess-cancel', 'connecting']]);
      const { container } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} onCancelConnect={onCancelConnect} sessions={sessions} />,
      );
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      expect(container.querySelector('.connect-status')).toBeTruthy();
      await act(async () => { fireEvent.click(screen.getByText('Cancel')); });
      expect(onCancelConnect).toHaveBeenCalledWith('sess-cancel');
      // Back to editable: connecting indicator gone, Connect enabled.
      expect(container.querySelector('.connect-status')).toBeNull();
      const submit = container.querySelector('.btn-primary') as HTMLButtonElement;
      expect(submit.textContent).toContain('Connect');
      expect(submit.disabled).toBe(false);
    });

    it('Escape cancels the attempt instead of closing the dialog while connecting', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-esc');
      const onClose = vi.fn();
      const onCancelConnect = vi.fn();
      const sessions = makeSessions([['sess-esc', 'connecting']]);
      const { container } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} onClose={onClose} onCancelConnect={onCancelConnect} sessions={sessions} />,
      );
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
      expect(onCancelConnect).toHaveBeenCalledWith('sess-esc');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('the ✕ button cancels the attempt instead of closing while connecting', async () => {
      const onConnect = vi.fn().mockReturnValue('sess-x');
      const onClose = vi.fn();
      const onCancelConnect = vi.fn();
      const sessions = makeSessions([['sess-x', 'connecting']]);
      const { container } = render(
        <SessionDialog {...defaultProps} onConnect={onConnect} onClose={onClose} onCancelConnect={onCancelConnect} sessions={sessions} />,
      );
      await fillNewSsh(container);
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close' })); });
      expect(onCancelConnect).toHaveBeenCalledWith('sess-x');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('Escape closes the dialog when no connection is in progress', async () => {
      const onClose = vi.fn();
      render(<SessionDialog {...defaultProps} onClose={onClose} />);
      await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('Google Cloud IAP protocol (removed — handled by GCP tab)', () => {
    it('protocol selector does NOT include a Google Cloud IAP option', () => {
      render(<SessionDialog {...defaultProps} />);
      // Hosts-tab dropdown no longer offers IAP — the GCP tab owns IAP
      // discovery and one-shot connections.
      expect(screen.queryByText('Google Cloud IAP')).toBeNull();
    });

    it('does not render the legacy IAP form fields anywhere', () => {
      render(<SessionDialog {...defaultProps} />);
      expect(screen.queryByText('GCP Project')).toBeNull();
      expect(screen.queryByText('Zone')).toBeNull();
      // "Instance" appears in several other contexts; scope to the legacy
      // form's label that we removed.
      expect(screen.queryByText(/handled automatically by gcloud/i)).toBeNull();
    });
  });

  describe('Serial dialog', () => {
    it('shows the serial form alone, with no host tree and no SSH / Telnet switch', () => {
      const { container } = render(<SessionDialog {...defaultProps} kind="serial" />);
      expect(screen.getByText('Serial')).toBeTruthy();
      expect(screen.getByText('Serial Port')).toBeTruthy();
      expect(container.querySelector('.hosts-tab-tree')).toBeNull();
      expect(screen.queryByRole('group', { name: 'Protocol' })).toBeNull();
      expect(screen.queryByText('Host')).toBeNull();
    });

    it('connects over serial and names the session after the port', async () => {
      const onConnect = vi.fn();
      render(<SessionDialog {...defaultProps} kind="serial" onConnect={onConnect} />);
      const connect = screen.getByText('Connect') as HTMLButtonElement;
      expect(connect.disabled).toBe(true);
      await act(async () => {
        fireEvent.change(screen.getByPlaceholderText('COM3'), { target: { value: 'COM7' } });
      });
      await act(async () => { fireEvent.click(screen.getByText('Connect')); });
      expect(onConnect).toHaveBeenCalledTimes(1);
      const payload = onConnect.mock.calls[0][0];
      expect(payload.protocol).toBe('serial');
      expect(payload.config.path).toBe('COM7');
      expect(payload.displayName).toBe('Serial COM7 (9600)');
      expect(payload.hostNodeId).toBeUndefined();
    });

    it('leaves the SSH / Telnet form as it was', async () => {
      const { container, rerender } = render(<SessionDialog {...defaultProps} />);
      fireEvent.click(screen.getByRole('button', { name: 'Telnet' }));
      const hostInput = container.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      fireEvent.change(hostInput, { target: { value: '192.0.2.30' } });
      rerender(<SessionDialog {...defaultProps} kind="serial" />);
      rerender(<SessionDialog {...defaultProps} kind="hosts" />);
      expect(screen.getByRole('button', { name: 'Telnet' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByDisplayValue('192.0.2.30')).toBeTruthy();
    });
  });

  describe('GCP dialog', () => {
    it('shows the instance list alone', () => {
      const { container } = render(<SessionDialog {...defaultProps} kind="gcp" />);
      expect(screen.getByText('GCP')).toBeTruthy();
      expect(container.querySelector('.form-panel')).toBeNull();
      expect(container.querySelector('.hosts-tab-tree')).toBeNull();
    });
  });
});

describe('SessionDialog initialProtocol (New Session menu)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('SSH or Telnet picked in the New Session menu opens a blank form of it', () => {
    const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
    const { rerender } = render(<SessionDialog {...defaultProps} initialProtocol={{ protocol: 'telnet', nonce: 1 }} />);
    expect(pressed('Telnet')).toBe('true');
    expect(screen.getByDisplayValue('23')).toBeTruthy();
    rerender(<SessionDialog {...defaultProps} initialProtocol={{ protocol: 'ssh', nonce: 2 }} />);
    expect(pressed('SSH')).toBe('true');
    expect(screen.getByDisplayValue('22')).toBeTruthy();
  });
});

describe('SessionDialog — folder details', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  const seed = () => localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
    {
      id: 'site-tok', type: 'folder', name: 'tok Tokyo',
      netbox: { server: 'default', kind: 'site', objectId: 6, prefixes: ['10.6.0.0/16'] },
      children: [
        { id: 'h-in', type: 'host', name: 'web-01', entry: { protocol: 'ssh', host: '10.6.1.10', port: 22 } },
        { id: 'h-out', type: 'host', name: 'old-01', entry: { protocol: 'ssh', host: '172.16.0.5', port: 22 } },
      ],
    },
  ]));

  it('replaces the connection form with the folder contents', async () => {
    seed();
    render(<SessionDialog {...defaultProps} />);
    await act(async () => {
      fireEvent.click(screen.getByText('tok Tokyo'));
    });
    // The form is gone...
    expect(screen.queryByRole('group', { name: 'Protocol' })).toBeNull();
    // ...and the folder speaks for itself.
    expect(screen.getByText('IP ranges')).toBeTruthy();
    expect(screen.getByText('10.6.0.0/16')).toBeTruthy();
    expect(screen.getByText('out of range')).toBeTruthy();
  });

  it('names the folder in the banner instead of claiming an edit', async () => {
    seed();
    const { container } = render(<SessionDialog {...defaultProps} />);
    await act(async () => {
      fireEvent.click(screen.getByText('tok Tokyo'));
    });
    expect(screen.queryByText(/Editing:/)).toBeNull();
    expect(container.querySelector('.banner-editing-name')?.textContent).toBe('tok Tokyo');
  });

  it('goes back to the form when a host is selected again', async () => {
    seed();
    render(<SessionDialog {...defaultProps} />);
    await act(async () => {
      fireEvent.click(screen.getByText('tok Tokyo'));
    });
    await act(async () => {
      fireEvent.click(screen.getAllByText('web-01')[0]);
    });
    expect(screen.getByRole('group', { name: 'Protocol' })).toBeTruthy();
    expect(screen.queryByText('IP ranges')).toBeNull();
  });

  it('selects a child from the panel, not only from the tree', async () => {
    seed();
    const { container } = render(<SessionDialog {...defaultProps} />);
    await act(async () => {
      fireEvent.click(screen.getByText('tok Tokyo'));
    });
    const row = container.querySelector('.folder-details-row') as HTMLElement;
    await act(async () => {
      fireEvent.click(row);
    });
    expect(screen.getByRole('group', { name: 'Protocol' })).toBeTruthy();
  });
});

describe('SessionDialog — a folder row selects, and only selects', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('does not connect when a panel row is double-clicked', async () => {
    // The real sequence is click → click → dblclick. The first click selects the
    // host, which swaps the panel out for the form, so the row is gone before
    // the dblclick lands. A synthetic `fireEvent.doubleClick` alone would hide
    // that, which is exactly how a dead double-click handler once shipped here.
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
      {
        id: 'site-osa', type: 'folder', name: 'osa Osaka',
        netbox: { server: 'default', kind: 'site', objectId: 7, prefixes: ['10.7.0.0/16'] },
        children: [
          { id: 'h-osa', type: 'host', name: 'osaka-01', entry: { protocol: 'ssh', host: '10.7.0.9', port: 22 } },
        ],
      },
    ]));
    const onConnect = vi.fn();
    const { container } = render(<SessionDialog {...defaultProps} onConnect={onConnect} />);
    await act(async () => {
      fireEvent.click(screen.getByText('osa Osaka'));
    });
    const row = container.querySelector('.folder-details-row') as HTMLElement;
    await act(async () => {
      fireEvent.click(row);
      fireEvent.click(row);
      fireEvent.doubleClick(row);
    });
    expect(onConnect).not.toHaveBeenCalled();
    // The click still did its one job.
    expect(screen.getByRole('group', { name: 'Protocol' })).toBeTruthy();
  });
});

describe('SessionDialog — credential sets (ADR-027)', () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.clearAllMocks();
    localStorage.setItem(STORAGE_KEYS.CREDENTIAL_SETS, JSON.stringify([
      { id: 'set-1', name: 'site-a admin', username: '[SAFE]netops', password: '[SAFE]set-pass', enablePassword: '[SAFE]set-en' },
    ]));
    const { __reloadCredentialSetsForTests } = await import('../../hooks/useCredentialSets');
    __reloadCredentialSetsForTests();
  });

  const credentialSelect = () =>
    screen.getByText('Credentials').parentElement!.querySelector('select') as HTMLSelectElement;

  it('connects a host on a set with the set\'s login and keeps no login on the host', async () => {
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
      { id: 'h-set', type: 'host', name: 'sw-01', entry: { protocol: 'ssh', host: '192.0.2.40', port: 22, credentialId: 'set-1' } },
    ]));
    const onConnect = vi.fn().mockReturnValue('sess-set');
    render(<SessionDialog {...defaultProps} onConnect={onConnect} sessions={makeSessions([['sess-set', 'connecting']])} />);
    await act(async () => {
      fireEvent.click(screen.getByText('sw-01'));
    });
    expect(credentialSelect().value).toBe('set-1');
    // The set's login is shown, not typed: no password or enable field.
    const user = screen.getByText('Username').parentElement!.querySelector('input') as HTMLInputElement;
    expect(user.disabled).toBe(true);
    expect(user.value).toBe('netops');
    expect(screen.queryByText('Password')).toBeNull();
    expect(screen.queryByText('Enable Password')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByText('Connect'));
    });
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect.mock.calls[0][0].config).toMatchObject({ username: 'netops', password: 'set-pass' });
    expect(JSON.stringify(onConnect.mock.calls[0][0])).not.toContain('set-en');
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
    expect(saved[0].entry.credentialId).toBe('set-1');
    expect(saved[0].entry.username).toBeUndefined();
    expect(saved[0].entry.password).toBeUndefined();
  });

  it('refuses to connect when the host\'s set is gone', async () => {
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
      { id: 'h-gone', type: 'host', name: 'sw-02', entry: { protocol: 'telnet', host: '192.0.2.41', port: 23, credentialId: 'set-deleted' } },
    ]));
    const onConnect = vi.fn().mockReturnValue('sess-gone');
    render(<SessionDialog {...defaultProps} onConnect={onConnect} />);
    await act(async () => {
      fireEvent.click(screen.getByText('sw-02'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Connect'));
    });
    expect(onConnect).not.toHaveBeenCalled();
    expect(screen.getByText(/no longer exists/)).toBeTruthy();
  });

  it('switching a host to a set and saving drops its own login', async () => {
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, JSON.stringify([
      { id: 'h-own', type: 'host', name: 'sw-03', entry: { protocol: 'ssh', host: '192.0.2.42', port: 22, username: '[SAFE]alice', password: '[SAFE]old', enablePassword: '[SAFE]old-en' } },
    ]));
    render(<SessionDialog {...defaultProps} />);
    await act(async () => {
      fireEvent.click(screen.getByText('sw-03'));
    });
    await act(async () => {
      fireEvent.change(credentialSelect(), { target: { value: 'set-1' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Save'));
    });
    await vi.waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.HOST_TREE)!);
      expect(saved[0].entry).toMatchObject({ credentialId: 'set-1' });
      expect(saved[0].entry.username).toBeUndefined();
      expect(saved[0].entry.password).toBeUndefined();
      expect(saved[0].entry.enablePassword).toBeUndefined();
    });
  });

  it('"Manage…" opens the credentials settings and leaves the choice alone', async () => {
    const onManageCredentials = vi.fn();
    render(<SessionDialog {...defaultProps} onManageCredentials={onManageCredentials} />);
    await act(async () => {
      fireEvent.change(credentialSelect(), { target: { value: '__manage__' } });
    });
    expect(onManageCredentials).toHaveBeenCalledTimes(1);
    expect(credentialSelect().value).toBe('');
  });
});
