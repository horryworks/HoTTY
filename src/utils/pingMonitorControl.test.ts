import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  confirmLogDir: vi.fn(),
  pingMonitorStart: vi.fn(),
  pingMonitorStop: vi.fn(),
  pingMonitorUpdateTargets: vi.fn(),
  pingMonitorUpdateInterval: vi.fn(),
}));
vi.mock('../services/tauriService', () => ({ tauriService: api }));

import { setPingInterval, setPingTargets, startPingMonitor, stopPingMonitor } from './pingMonitorControl';
import { usePingMonitorStore } from '../stores/pingMonitorStore';

const entry = () => usePingMonitorStore.getState().monitors.get('p1');
const HOSTS = ['192.0.2.1'];

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue(undefined);
  usePingMonitorStore.setState({ monitors: new Map() });
});

describe('pingMonitorControl', () => {
  it('starts without a CSV when recording is off', async () => {
    expect(await startPingMonitor('p1', HOSTS, 5000, 'C:/logs')).toEqual({ ok: true, error: null, loggingDenied: false });
    expect(api.confirmLogDir).not.toHaveBeenCalled();
    expect(api.pingMonitorStart).toHaveBeenCalledWith('p1', HOSTS, 5000, false, '');
    expect(entry()).toMatchObject({ targets: HOSTS, intervalMs: 5000, running: true });
  });

  it('records only into an approved folder, and says when it was refused', async () => {
    usePingMonitorStore.getState().patch('p1', { logging: true });
    api.confirmLogDir.mockResolvedValueOnce(true);
    await startPingMonitor('p1', HOSTS, 5000, 'C:/logs');
    expect(api.pingMonitorStart).toHaveBeenLastCalledWith('p1', HOSTS, 5000, true, 'C:/logs');

    api.confirmLogDir.mockResolvedValueOnce(false);
    expect(await startPingMonitor('p1', HOSTS, 5000, 'C:/logs')).toMatchObject({ ok: true, loggingDenied: true });
    expect(api.pingMonitorStart).toHaveBeenLastCalledWith('p1', HOSTS, 5000, false, '');
    expect(entry()?.logging).toBe(false);
  });

  it('reports a failed start or stop and leaves the running state as it was', async () => {
    api.pingMonitorStart.mockRejectedValueOnce('bad target');
    expect(await startPingMonitor('p1', HOSTS, 5000, '')).toMatchObject({ ok: false, error: 'bad target' });
    expect(entry()?.running).toBe(false);

    await startPingMonitor('p1', HOSTS, 5000, '');
    api.pingMonitorStop.mockRejectedValueOnce('gone');
    expect(await stopPingMonitor('p1')).toBe('gone');
    expect(entry()?.running).toBe(true);
  });

  it('tells the backend about changes only while running, and stops on an empty list', async () => {
    await setPingTargets('p1', HOSTS);
    await setPingInterval('p1', 1000);
    expect(api.pingMonitorUpdateTargets).not.toHaveBeenCalled();
    expect(api.pingMonitorUpdateInterval).not.toHaveBeenCalled();

    await startPingMonitor('p1', HOSTS, 1000, '');
    await setPingTargets('p1', ['192.0.2.2']);
    await setPingInterval('p1', 2000);
    expect(api.pingMonitorUpdateTargets).toHaveBeenCalledWith('p1', ['192.0.2.2']);
    expect(api.pingMonitorUpdateInterval).toHaveBeenCalledWith('p1', 2000);

    await setPingTargets('p1', []);
    expect(api.pingMonitorStop).toHaveBeenCalledWith('p1');
    expect(entry()).toMatchObject({ targets: [], running: false });
  });
});
