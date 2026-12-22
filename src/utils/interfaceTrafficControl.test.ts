import { describe, it, expect, vi, beforeEach } from 'vitest';

const start = vi.hoisted(() => vi.fn());
vi.mock('../services/tauriService', () => ({
  tauriService: { snmpWatcherStart: start },
}));

import { startInterfaceTraffic } from './interfaceTrafficControl';
import { isTrafficRunning, useInterfaceTrafficStore, watchedHostId } from '../stores/interfaceTrafficStore';
import type { SnmpConfig } from '../types/appTypes';

const config = (host: string): SnmpConfig => ({ host, port: 161, version: 'v2c', community: 'ro-test' });
const entry = () => useInterfaceTrafficStore.getState().monitors.get('if-1');

beforeEach(() => {
  start.mockReset();
  start.mockResolvedValue(undefined);
  useInterfaceTrafficStore.setState({ monitors: new Map() });
});

describe('startInterfaceTraffic', () => {
  it('records what is watched once the watcher started', async () => {
    // The tab is already known while the start is under way: events may come first.
    start.mockImplementation(async () => expect(entry()).toBeDefined());
    expect(await startInterfaceTraffic('if-1', config('192.0.2.1'), 30000, 'h1')).toBeNull();
    expect(entry()).toMatchObject({
      hostId: 'h1', device: { host: '192.0.2.1', port: 161, version: 'v2c' }, intervalMs: 30000, started: true, editing: false,
    });
    expect(JSON.stringify(entry())).not.toContain('ro-test');
  });

  it('keeps naming the device still polled when a restart is refused', async () => {
    await startInterfaceTraffic('if-1', config('192.0.2.1'), 30000, 'h1');
    start.mockRejectedValue('authPassword must be at least 8 characters');
    expect(await startInterfaceTraffic('if-1', config('192.0.2.2'), 5000, 'h2')).toMatch(/authPassword/);
    expect(entry()).toMatchObject({ hostId: 'h1', device: { host: '192.0.2.1' }, intervalMs: 30000 });
    expect(isTrafficRunning(entry())).toBe(true);
  });

  it('keeps the watched host while another one is picked for the next start', async () => {
    await startInterfaceTraffic('if-1', config('192.0.2.1'), 30000, 'h1');
    // What picking a host in the pane's form writes.
    useInterfaceTrafficStore.getState().patch('if-1', { hostId: 'h2' });
    expect(watchedHostId(entry())).toBe('h1');
    await startInterfaceTraffic('if-1', config('192.0.2.2'), 30000, 'h2');
    expect(watchedHostId(entry())).toBe('h2');
  });

  it('shows the host tried when the first start of a tab is refused', async () => {
    start.mockRejectedValue('host is empty');
    expect(await startInterfaceTraffic('if-1', config(''), 5000, 'h2')).toBe('host is empty');
    expect(entry()).toMatchObject({ hostId: 'h2', device: null, started: false, editing: true });
  });
});
