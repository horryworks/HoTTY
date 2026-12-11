import { describe, it, expect, beforeEach } from 'vitest';
import { RETIRED_STORAGE_KEYS, removeRetiredStorage } from './retiredStorage';

describe('removeRetiredStorage', () => {
  beforeEach(() => localStorage.clear());

  it('removes every retired key and keeps the live ones', () => {
    for (const key of RETIRED_STORAGE_KEYS) localStorage.setItem(key, 'x');
    localStorage.setItem('hotty_host_tree', '[]');
    localStorage.setItem('hotty_credential_sets', '[]');

    removeRetiredStorage();

    for (const key of RETIRED_STORAGE_KEYS) expect(localStorage.getItem(key), key).toBeNull();
    expect(localStorage.getItem('hotty_host_tree')).toBe('[]');
    expect(localStorage.getItem('hotty_credential_sets')).toBe('[]');
  });

  it('covers the Gemini client secret and the per-provider model keys', () => {
    expect(RETIRED_STORAGE_KEYS).toContain('hotty_gemini_client_secret');
    expect(RETIRED_STORAGE_KEYS).toContain('hotty_ai_selected_model_anthropic');
    expect(RETIRED_STORAGE_KEYS).toContain('hotty-bookmarks');
  });

  it('keeps going when storage refuses a removal', () => {
    const seen: string[] = [];
    const storage = {
      removeItem: (k: string) => {
        seen.push(k);
        throw new Error('unavailable');
      },
    };
    expect(() => removeRetiredStorage(storage)).not.toThrow();
    expect(seen).toHaveLength(RETIRED_STORAGE_KEYS.length);
  });
});
