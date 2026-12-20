import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePingMonitorFeed } from './usePingMonitorFeed';
import { tauriService } from '../services/tauriService';
import { usePingMonitorStore, MAX_HISTORY } from '../stores/pingMonitorStore';
import type { PingDataPayload, PingLogFilePayload, PingResult } from '../types/appTypes';

vi.mock('../services/tauriService', () => ({
  tauriService: {
    onPingMonitorData: vi.fn(),
    onPingMonitorLogFile: vi.fn(),
  },
}));

const mockOnData = vi.mocked(tauriService.onPingMonitorData);
const mockOnLogFile = vi.mocked(tauriService.onPingMonitorLogFile);

const ok = (target: string, rtt: number): PingResult => ({ target, status: 'ok', rtt, ttl: 64, timestamp: '2026-01-01 00:00:00.000' });
const monitor = (id: string) => usePingMonitorStore.getState().monitors.get(id);

/** Render the feed and hand back the data and log-file callbacks it registered. */
async function feed() {
  let onData: ((p: PingDataPayload) => void) | null = null;
  let onLog: ((p: PingLogFilePayload) => void) | null = null;
  mockOnData.mockImplementation(async (cb) => {
    onData = cb;
    return () => {};
  });
  mockOnLogFile.mockImplementation(async (cb) => {
    onLog = cb;
    return () => {};
  });
  const hook = renderHook(() => usePingMonitorFeed());
  await vi.waitFor(() => expect(onData && onLog).toBeTruthy());
  return { hook, data: onData! as (p: PingDataPayload) => void, log: onLog! as (p: PingLogFilePayload) => void };
}

beforeEach(() => {
  vi.clearAllMocks();
  usePingMonitorStore.setState({ monitors: new Map() });
});

describe('usePingMonitorFeed', () => {
  it('subscribes once and unsubscribes on unmount', async () => {
    const dataUnsub = vi.fn();
    const logUnsub = vi.fn();
    mockOnData.mockResolvedValue(dataUnsub);
    mockOnLogFile.mockResolvedValue(logUnsub);
    const { unmount } = renderHook(() => usePingMonitorFeed());
    await vi.waitFor(() => expect(mockOnLogFile).toHaveBeenCalledTimes(1));
    unmount();
    expect(dataUnsub).toHaveBeenCalledTimes(1);
    expect(logUnsub).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes even when the subscription resolves after unmount (no leak)', async () => {
    const dataUnsub = vi.fn();
    let resolveData!: (fn: () => void) => void;
    mockOnData.mockReturnValue(new Promise<() => void>((res) => { resolveData = res; }));
    mockOnLogFile.mockResolvedValue(() => {});
    const { unmount } = renderHook(() => usePingMonitorFeed());
    unmount();
    await act(async () => {
      resolveData(dataUnsub);
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(dataUnsub).toHaveBeenCalledTimes(1));
  });

  it('feeds only the tabs this window has', async () => {
    usePingMonitorStore.getState().patch('pm-1', { targets: ['192.0.2.1'] });
    const { data } = await feed();
    act(() => {
      data({ sessionId: 'pm-other', results: [ok('192.0.2.1', 10)] });
      data({ sessionId: 'pm-1', results: [ok('192.0.2.1', 15)] });
    });
    expect(monitor('pm-other')).toBeUndefined();
    expect(monitor('pm-1')!.latest.get('192.0.2.1')?.rtt).toBe(15);
  });

  it('drops targets that disappear from a later snapshot and caps the history', async () => {
    usePingMonitorStore.getState().patch('pm-1', {});
    const { data } = await feed();
    act(() => {
      data({ sessionId: 'pm-1', results: [ok('192.0.2.1', 10), ok('192.0.2.2', 11)] });
      for (let i = 0; i < MAX_HISTORY + 5; i++) data({ sessionId: 'pm-1', results: [ok('192.0.2.1', i)] });
    });
    const m = monitor('pm-1')!;
    expect(m.latest.has('192.0.2.2')).toBe(false);
    expect(m.history.has('192.0.2.2')).toBe(false);
    expect(m.history.get('192.0.2.1')).toHaveLength(MAX_HISTORY);
    expect(m.latest.get('192.0.2.1')?.rtt).toBe(MAX_HISTORY + 4);
  });

  it('records the CSV file name for a tab of this window', async () => {
    usePingMonitorStore.getState().patch('pm-1', {});
    const { log } = await feed();
    act(() => {
      log({ sessionId: 'pm-1', fileName: 'ping-log.csv' });
      log({ sessionId: 'pm-other', fileName: 'x.csv' });
    });
    expect(monitor('pm-1')!.logFileName).toBe('ping-log.csv');
    expect(monitor('pm-other')).toBeUndefined();
  });
});
