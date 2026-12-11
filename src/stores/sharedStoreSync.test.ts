import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the cross-window sync helper so we can assert how it's wired without
// pulling in the real Tauri event plumbing.
const { syncStoreAcrossWindows } = vi.hoisted(() => ({
  syncStoreAcrossWindows: vi.fn(),
}));
vi.mock('../utils/crossWindowSync', () => ({ syncStoreAcrossWindows }));

// Mock the store as an opaque sentinel — sharedStoreSync only forwards it to
// syncStoreAcrossWindows, so we just need a stable reference to assert against
// (and this avoids importing the real store / its tauri deps).
vi.mock('./settingsStore', () => ({ useSettingsStore: { __store: 'settings' } }));

import { initSharedStoreSync } from './sharedStoreSync';
import { useSettingsStore } from './settingsStore';

describe('initSharedStoreSync', () => {
  beforeEach(() => {
    syncStoreAcrossWindows.mockReset();
    syncStoreAcrossWindows.mockReturnValue(() => {});
  });

  it('wires up cross-window sync for the settings store only (Web bookmarks left in v2.2)', () => {
    initSharedStoreSync();

    expect(syncStoreAcrossWindows).toHaveBeenCalledTimes(1);
    expect(syncStoreAcrossWindows).toHaveBeenCalledWith(useSettingsStore, 'hotty-settings');
  });

  it('returns a disposer that tears down the subscription exactly once', () => {
    const disposeSettings = vi.fn();
    syncStoreAcrossWindows.mockReturnValueOnce(disposeSettings);

    const dispose = initSharedStoreSync();

    // The disposer must not fire until the caller cleans up.
    expect(disposeSettings).not.toHaveBeenCalled();

    dispose();

    expect(disposeSettings).toHaveBeenCalledTimes(1);
  });
});
