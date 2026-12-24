import { describe, it, expect } from 'vitest';
import { STORAGE_KEYS, windowScopedKey } from './storage';

describe('STORAGE_KEYS', () => {
  it('has HOST_TREE key', () => {
    expect(STORAGE_KEYS.HOST_TREE).toBe('hotty_host_tree');
  });
});

describe('windowScopedKey', () => {
  it('keeps the base key unsuffixed for the initial "main" window (back-compat)', () => {
    expect(windowScopedKey('hotty-pane-layout', 'main')).toBe('hotty-pane-layout');
  });

  it('suffixes the base key with the label for secondary windows', () => {
    expect(windowScopedKey('hotty-pane-layout', 'win-1')).toBe('hotty-pane-layout::win-1');
    expect(windowScopedKey('hotty-sidebar-layout', 'win-2')).toBe('hotty-sidebar-layout::win-2');
  });

  it('namespaces dynamically-built grid-size keys', () => {
    expect(windowScopedKey('hotty_ui_gridColSizes_3', 'win-1')).toBe(
      'hotty_ui_gridColSizes_3::win-1',
    );
  });
});
