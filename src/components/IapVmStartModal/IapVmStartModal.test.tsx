import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import type { IapVmStartPromptPayload } from '../../types/appTypes';

const gceIapRespondVmStart = vi.fn().mockResolvedValue(undefined);
let emit: ((payload: IapVmStartPromptPayload) => void) | null = null;

vi.mock('../../services/tauriService', () => ({
  tauriService: {
    onIapVmStartPrompt: (cb: (p: IapVmStartPromptPayload) => void) => {
      emit = cb;
      return Promise.resolve(() => {
        emit = null;
      });
    },
    gceIapRespondVmStart: (sessionId: string, approved: boolean) =>
      gceIapRespondVmStart(sessionId, approved),
  },
}));

import { IapVmStartModal } from './IapVmStartModal';

const samplePayload: IapVmStartPromptPayload = {
  sessionId: 'sess-iap-1',
  project: 'my-project-123',
  zone: 'us-central1-a',
  instance: 'vm-01',
  currentStatus: 'TERMINATED',
};

/** Start VM waits a moment on every prompt; see useArmDelay. */
const waitForArmed = () =>
  waitFor(
    () => expect((screen.getByText('Start VM') as HTMLButtonElement).disabled).toBe(false),
    { timeout: 3000 },
  );

describe('IapVmStartModal', () => {
  beforeEach(() => {
    gceIapRespondVmStart.mockClear();
    emit = null;
  });

  it('renders nothing until a prompt is emitted', () => {
    const { container } = render(<IapVmStartModal />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the project, zone, instance, and current status on prompt', async () => {
    render(<IapVmStartModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    expect(screen.getByText('Start GCE VM?')).toBeTruthy();
    expect(screen.getByText('vm-01')).toBeTruthy();
    expect(screen.getByText('my-project-123')).toBeTruthy();
    expect(screen.getByText('us-central1-a')).toBeTruthy();
    expect(screen.getByText('TERMINATED')).toBeTruthy();
  });

  it('Start VM calls gceIapRespondVmStart(sessionId, true)', async () => {
    render(<IapVmStartModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    await waitForArmed();
    fireEvent.click(screen.getByText('Start VM'));
    expect(gceIapRespondVmStart).toHaveBeenCalledWith('sess-iap-1', true);
  });

  it('does not let a double-click start the next VM, and focuses Cancel on it', async () => {
    render(<IapVmStartModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    act(() => emit!({ ...samplePayload, sessionId: 'sess-iap-2', instance: 'vm-02' }));
    await waitForArmed();
    fireEvent.click(screen.getByText('Start VM'));
    await waitFor(() => expect(screen.getByText('vm-02')).toBeTruthy());

    expect((screen.getByText('Start VM') as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByText('Cancel'));
    fireEvent.click(screen.getByText('Start VM'));
    expect(gceIapRespondVmStart).toHaveBeenCalledTimes(1);
  });

  it('Cancel calls gceIapRespondVmStart(sessionId, false)', async () => {
    render(<IapVmStartModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));
    fireEvent.click(screen.getByText('Cancel'));
    expect(gceIapRespondVmStart).toHaveBeenCalledWith('sess-iap-1', false);
  });
});

describe('IapVmStartModal — Escape', () => {
  beforeEach(() => {
    gceIapRespondVmStart.mockClear();
    emit = null;
  });

  // Starting a VM costs money, so the dismissive answer must be the one that
  // does nothing.
  it('declines rather than starting the VM', async () => {
    render(<IapVmStartModal />);
    await waitFor(() => expect(emit).not.toBeNull());
    act(() => emit!(samplePayload));

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(gceIapRespondVmStart).toHaveBeenCalledTimes(1));
    expect(gceIapRespondVmStart).toHaveBeenCalledWith('sess-iap-1', false);
  });

  it('does nothing when no prompt is showing', () => {
    render(<IapVmStartModal />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(gceIapRespondVmStart).not.toHaveBeenCalled();
  });
});
