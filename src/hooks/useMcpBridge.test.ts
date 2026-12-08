import { describe, it, expect } from 'vitest';
import { ApprovalBook } from './useMcpBridge';
import type { McpApproval } from '../utils/mcpTools';

const approval = (detail: string): McpApproval => ({
  kind: 'command',
  target: 'sw-01',
  pane: 1,
  detail,
});

/** An ApprovalBook whose queue is a plain array, as React state would hold it. */
function makeBook() {
  let queue: { id: number; approval: McpApproval }[] = [];
  const book = new ApprovalBook((fn) => {
    queue = fn(queue);
  });
  return { book, queue: () => queue };
}

describe('ApprovalBook', () => {
  it('queues requests in order and resolves each by its own id', async () => {
    const { book, queue } = makeBook();
    const first = book.ask(approval('show clock'));
    const second = book.ask(approval('reload'));
    expect(queue().map((q) => q.approval.detail)).toEqual(['show clock', 'reload']);

    book.answer(queue()[0].id, true);
    await expect(first).resolves.toBe(true);
    expect(queue().map((q) => q.approval.detail)).toEqual(['reload']);

    book.answer(queue()[0].id, false);
    await expect(second).resolves.toBe(false);
    book.refuseAll();
  });

  it('ignores a second answer to an id that is already answered, so it cannot approve the next request', async () => {
    const { book, queue } = makeBook();
    const first = book.ask(approval('show clock'));
    void book.ask(approval('reload'));
    const firstId = queue()[0].id;

    book.answer(firstId, true);
    // The second click of a double-click still carries the first request's id.
    book.answer(firstId, true);

    await expect(first).resolves.toBe(true);
    expect(queue().map((q) => q.approval.detail)).toEqual(['reload']);
    book.refuseAll();
  });

  it('refuses everything still waiting', async () => {
    const { book, queue } = makeBook();
    const a = book.ask(approval('a'));
    const b = book.ask(approval('b'));
    book.refuseAll();
    await expect(a).resolves.toBe(false);
    await expect(b).resolves.toBe(false);
    expect(queue()).toEqual([]);
  });

  it('drops only the approval of a call the backend cancelled', async () => {
    const { book, queue } = makeBook();
    const gone = book.ask({ ...approval('reload'), requestId: 7 });
    const kept = book.ask({ ...approval('show clock'), requestId: 8 });
    book.cancelRequest(7);
    await expect(gone).resolves.toBe(false);
    expect(queue().map((q) => q.approval.detail)).toEqual(['show clock']);
    book.answer(queue()[0].id, true);
    await expect(kept).resolves.toBe(true);
  });
});
