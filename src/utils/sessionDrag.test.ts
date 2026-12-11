import { describe, it, expect, vi } from 'vitest';
import { SESSION_DRAG_TYPE, beginSessionDrag } from './sessionDrag';

function makeDataTransfer() {
  return { effectAllowed: 'none', setData: vi.fn() } as unknown as DataTransfer;
}

describe('sessionDrag', () => {
  it('puts the tab id on the drag under the session type and as plain text', () => {
    const dt = makeDataTransfer();
    beginSessionDrag(dt, 'tab-1');
    expect(dt.effectAllowed).toBe('move');
    expect(dt.setData).toHaveBeenCalledWith(SESSION_DRAG_TYPE, 'tab-1');
    expect(dt.setData).toHaveBeenCalledWith('text/plain', 'tab-1');
  });
});
