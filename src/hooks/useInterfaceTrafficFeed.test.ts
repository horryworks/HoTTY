import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useInterfaceTrafficFeed } from './useInterfaceTrafficFeed';
import { useInterfaceTrafficStore } from '../stores/interfaceTrafficStore';
import { tauriService } from '../services/tauriService';
import type { SnmpDataPayload, SnmpStatusPayload } from '../types/appTypes';

vi.mock('../services/tauriService', () => ({
  tauriService: {
    onSnmpWatcherData: vi.fn(),
    onSnmpWatcherStatus: vi.fn(),
  },
}));

const onData = vi.mocked(tauriService.onSnmpWatcherData);
const onStatus = vi.mocked(tauriService.onSnmpWatcherStatus);

function makeSnapshot(paneId: string, ifIndexes: number[]): SnmpDataPayload {
  return {
    paneId,
    timestamp: '2026-07-27 10:00:00.000',
    status: 'ok',
    counterWidth: 'hc',
    pollMs: 100,
    intervalMs: 10000,
    interfaces: ifIndexes.map((ifIndex) => ({ ifIndex, discontinuity: false })),
  };
}

const entry = (paneId = 'if-1') => useInterfaceTrafficStore.getState().monitors.get(paneId);

let emitData: ((p: SnmpDataPayload) => void) | undefined;
let emitStatus: ((p: SnmpStatusPayload) => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  useInterfaceTrafficStore.setState({ monitors: new Map() });
  emitData = undefined;
  emitStatus = undefined;
  onData.mockImplementation(async (cb) => {
    emitData = cb;
    return () => {};
  });
  onStatus.mockImplementation(async (cb) => {
    emitStatus = cb;
    return () => {};
  });
});

async function mounted() {
  // A tab of this window exists once something started it.
  useInterfaceTrafficStore.getState().patch('if-1', { started: true });
  const hook = renderHook(() => useInterfaceTrafficFeed());
  await waitFor(() => expect(emitData && emitStatus).toBeDefined());
  return hook;
}

describe('useInterfaceTrafficFeed', () => {
  it('subscribes to both events once', async () => {
    await mounted();
    expect(onData).toHaveBeenCalledTimes(1);
    expect(onStatus).toHaveBeenCalledTimes(1);
  });

  // Events are broadcast to every window, so only tabs this window has take them.
  it('feeds only the tabs this window has', async () => {
    await mounted();
    act(() => emitData!(makeSnapshot('if-1', [1, 2])));
    act(() => emitData!(makeSnapshot('if-OTHER', [1, 2, 3])));
    expect(entry()?.snapshot?.interfaces).toHaveLength(2);
    expect(entry('if-OTHER')).toBeUndefined();
  });

  // The backend sends a full snapshot each cycle; replacing (not merging) is
  // what makes a removed interface actually disappear from the table.
  it('replaces the previous snapshot rather than merging', async () => {
    await mounted();
    act(() => emitData!(makeSnapshot('if-1', [1, 2, 3])));
    act(() => emitData!(makeSnapshot('if-1', [1])));
    expect(entry()?.snapshot?.interfaces.map((r) => r.ifIndex)).toEqual([1]);
  });

  it('keeps each interface rate history, skips stale polls, and clears it on reconnect', async () => {
    await mounted();
    const withRate = (bps: number | undefined, extra: Partial<SnmpDataPayload> = {}) => ({
      ...makeSnapshot('if-1', [1]),
      interfaces: [{ ifIndex: 1, discontinuity: false, bpsIn: bps, bpsOut: bps }],
      ...extra,
    });
    act(() => emitData!(withRate(undefined)));
    act(() => emitData!(withRate(100)));
    act(() => emitData!(withRate(100, { staleForMs: 20000, status: 'error' })));
    act(() => emitData!(withRate(200)));
    expect(entry()?.history.get(1)?.bpsIn).toEqual([undefined, 100, 200]);
    expect(entry()?.receivedAt).not.toBeNull();

    act(() => emitStatus!({ paneId: 'if-1', state: 'connecting', timestamp: 't' }));
    expect(entry()?.history.size).toBe(0);
    expect(entry()?.snapshot).toBeNull();
  });

  it('tracks watcher state transitions and messages', async () => {
    await mounted();
    act(() => emitStatus!({ paneId: 'if-1', state: 'connecting', timestamp: 't' }));
    expect(entry()?.watcherState).toBe('connecting');
    expect(entry()?.watcherMessage).toBeNull();
    act(() => emitStatus!({ paneId: 'if-1', state: 'error', message: 'No response', timestamp: 't' }));
    expect(entry()?.watcherState).toBe('error');
    expect(entry()?.watcherMessage).toBe('No response');
  });

  it('unlistens on unmount', async () => {
    const dataUnlisten = vi.fn();
    const statusUnlisten = vi.fn();
    onData.mockResolvedValue(dataUnlisten);
    onStatus.mockResolvedValue(statusUnlisten);
    const { unmount } = renderHook(() => useInterfaceTrafficFeed());
    await waitFor(() => expect(onStatus).toHaveBeenCalled());
    unmount();
    expect(dataUnlisten).toHaveBeenCalled();
    expect(statusUnlisten).toHaveBeenCalled();
  });

  // The listener registration is async, so it can resolve after the effect has
  // already been torn down. Without the in-flight guard that leaks a listener.
  it('unsubscribes even when the subscription resolves after unmount (no leak)', async () => {
    const dataUnlisten = vi.fn();
    let resolveData: ((fn: () => void) => void) | undefined;
    onData.mockImplementation(() => new Promise<() => void>((resolve) => { resolveData = resolve; }));
    const { unmount } = renderHook(() => useInterfaceTrafficFeed());
    await waitFor(() => expect(resolveData).toBeDefined());
    unmount();
    await act(async () => {
      resolveData!(dataUnlisten);
      await Promise.resolve();
    });
    expect(dataUnlisten).toHaveBeenCalled();
  });
});
