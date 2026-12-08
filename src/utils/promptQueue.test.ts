import { describe, it, expect } from 'vitest';
import { enqueuePrompt } from './promptQueue';

describe('enqueuePrompt', () => {
  it('keeps an earlier prompt when a second session asks', () => {
    const q = enqueuePrompt(enqueuePrompt([], { sessionId: 'a', n: 1 }), { sessionId: 'b', n: 2 });
    expect(q.map((p) => p.sessionId)).toEqual(['a', 'b']);
  });

  it('replaces a repeat for the same session in place', () => {
    const q0 = [{ sessionId: 'a', n: 1 }, { sessionId: 'b', n: 2 }];
    const q = enqueuePrompt(q0, { sessionId: 'a', n: 3 });
    expect(q).toEqual([{ sessionId: 'a', n: 3 }, { sessionId: 'b', n: 2 }]);
    expect(q0[0].n).toBe(1);
  });
});
