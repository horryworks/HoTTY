import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import type { SshHostKeyPromptPayload } from '../../types/appTypes';

const respondSshHostKey = vi.fn().mockResolvedValue(undefined);
const logDebug = vi.fn().mockResolvedValue(undefined);
let emit: ((payload: SshHostKeyPromptPayload) => void) | null = null;

vi.mock('../../services/tauriService', () => ({
  tauriService: {
    onSshHostKeyPrompt: (cb: (p: SshHostKeyPromptPayload) => void) => {
      emit = cb;
      return Promise.resolve(() => {
        emit = null;
      });
    },
    respondSshHostKey: (id: string, accept: boolean, remember: boolean) =>
      respondSshHostKey(id, accept, remember),
    logDebug: (level: string, category: string, message: string) =>
      logDebug(level, category, message),
  },
}));

import { SshHostKeyModal } from './SshHostKeyModal';

const samplePayload: SshHostKeyPromptPayload = {
  sessionId: 'sess-1',
  host: 'example.com',
  port: 22,
  keyType: 'ssh-ed25519',
  fingerprint: 'SHA256:deadbeef',
  kind: 'new',
};

/** The accept buttons wait a moment on every prompt; see useArmDelay. */
const waitForArmed = () =>
  waitFor(
    () => expect((screen.getByText('Accept once') as HTMLButtonElement).disabled).toBe(false),
    { timeout: 3000 },
  );

describe('SshHostKeyModal', () => {
  beforeEach(() => {
    respondSshHostKey.mockClear();
    emit = null;
  });

  it('renders nothing until a prompt is emitted', () => {
    const { container } = render(<SshHostKeyModal />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the host, key type, and fingerprint on "new" prompt', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    expect(screen.getByText('Unknown host key')).toBeTruthy();
    expect(screen.getByText('example.com:22')).toBeTruthy();
    expect(screen.getByText('ssh-ed25519')).toBeTruthy();
    expect(screen.getByText('SHA256:deadbeef')).toBeTruthy();
  });

  it('shows a warning for "changed" prompts', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!({ ...samplePayload, kind: 'changed' }));
    expect(screen.getByText('Host key CHANGED')).toBeTruthy();
    expect(screen.getByText(/man-in-the-middle/)).toBeTruthy();
  });

  it('keeps a second prompt waiting instead of replacing the first', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    act(() => emit!({ ...samplePayload, sessionId: 'sess-2', host: 'example.net' }));
    expect(screen.getByText('example.com:22')).toBeTruthy();
    await waitForArmed();
    fireEvent.click(screen.getByText('Accept once'));
    await waitFor(() => expect(screen.getByText('example.net:22')).toBeTruthy());
    expect(respondSshHostKey).toHaveBeenCalledWith('sess-1', true, false);
  });

  // "Open All" queues several prompts; the second click of a double-click (or a
  // repeated Enter) used to accept the next host's key before it could be read.
  it('does not let a double-click accept the next prompt, and focuses Reject on it', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    act(() => emit!({ ...samplePayload, sessionId: 'sess-2', host: 'example.net' }));
    expect((screen.getByText('Accept once') as HTMLButtonElement).disabled).toBe(true);
    await waitForArmed();
    fireEvent.click(screen.getByText(/Accept & remember/));
    await waitFor(() => expect(screen.getByText('example.net:22')).toBeTruthy());

    expect((screen.getByText(/Accept & remember/) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Accept once') as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByText('Reject'));
    fireEvent.click(screen.getByText(/Accept & remember/));
    expect(respondSshHostKey).toHaveBeenCalledTimes(1);
  });

  it('Reject calls respondSshHostKey(false, false)', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    fireEvent.click(screen.getByText('Reject'));
    expect(respondSshHostKey).toHaveBeenCalledWith('sess-1', false, false);
  });

  it('Accept once calls respondSshHostKey(true, false)', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    await waitForArmed();
    fireEvent.click(screen.getByText('Accept once'));
    expect(respondSshHostKey).toHaveBeenCalledWith('sess-1', true, false);
  });

  it('Accept & remember calls respondSshHostKey(true, true)', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    await waitForArmed();
    fireEvent.click(screen.getByText(/Accept & remember/));
    expect(respondSshHostKey).toHaveBeenCalledWith('sess-1', true, true);
  });
});

describe('SshHostKeyModal — Escape', () => {
  beforeEach(() => {
    respondSshHostKey.mockClear();
    emit = null;
  });

  // A host-key prompt must fail closed. Treating a stray Escape as consent
  // would defeat the check the dialog exists to make.
  it('rejects the key rather than accepting it', async () => {
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(respondSshHostKey).toHaveBeenCalledTimes(1));
    expect(respondSshHostKey).toHaveBeenCalledWith('sess-1', false, false);
  });

  it('does nothing when no prompt is showing', () => {
    render(<SshHostKeyModal />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(respondSshHostKey).not.toHaveBeenCalled();
  });
});

describe('SshHostKeyModal — answer not delivered', () => {
  // The backend has no pending prompt when it was already answered (e.g. in
  // another window) or timed out. The dialog must still close: before, the
  // failed await skipped the close and left a dialog that locked its window.
  const NO_PENDING = 'no pending host-key prompt for session sess-1';

  beforeEach(() => {
    respondSshHostKey.mockClear();
    logDebug.mockClear();
    emit = null;
  });

  it('closes on Reject and logs quietly', async () => {
    respondSshHostKey.mockRejectedValueOnce(NO_PENDING);
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));

    fireEvent.click(screen.getByText('Reject'));

    await waitFor(() => expect(screen.queryByText('Unknown host key')).toBeNull());
    expect(logDebug).toHaveBeenCalledWith('warn', 'SSH', expect.stringContaining(NO_PENDING));
  });

  it('closes on Accept once', async () => {
    respondSshHostKey.mockRejectedValueOnce(NO_PENDING);
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));

    await waitForArmed();
    fireEvent.click(screen.getByText('Accept once'));

    await waitFor(() => expect(screen.queryByText('Unknown host key')).toBeNull());
  });

  it('closes on Escape', async () => {
    respondSshHostKey.mockRejectedValueOnce(NO_PENDING);
    render(<SshHostKeyModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByText('Unknown host key')).toBeNull());
  });
});
