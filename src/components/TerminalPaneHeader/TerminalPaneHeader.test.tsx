import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TerminalPaneHeader } from './TerminalPaneHeader';

const session = {
  id: 's-1',
  displayName: 'sw-01',
  protocol: 'ssh' as const,
  connectionConfig: { host: '192.0.2.10' } as never,
};

describe('TerminalPaneHeader', () => {
  it('shows the pane mark, the name and the target in one row, with no state dot', () => {
    const { container } = render(<TerminalPaneHeader paneId="1" paneNumber={2} session={session} onClose={() => {}} />);
    expect(container.querySelector('.pane-term-header .pane-badge')?.textContent).toBe('2');
    expect(screen.getByText('sw-01')).toBeTruthy();
    expect(screen.getByText('SSH · 192.0.2.10')).toBeTruthy();
    expect(container.querySelector('.pane-term-dot')).toBeNull();
  });

  it('has only the close button, at the far right, and it closes this session', () => {
    const onClose = vi.fn();
    const { container } = render(
      <TerminalPaneHeader paneId="0" paneNumber={1} session={session} onClose={onClose} />
    );
    const buttons = Array.from(container.querySelectorAll('button')).map((b) => b.className);
    expect(buttons).toEqual(['pane-term-close']);
    fireEvent.click(container.querySelector('.pane-term-close')!);
    expect(onClose).toHaveBeenCalledWith('s-1');
  });

  it('has no AI link button (AI watch was removed in v2.2)', () => {
    const { container } = render(<TerminalPaneHeader paneId="0" paneNumber={1} session={session} onClose={() => {}} />);
    expect(container.querySelector('.tab-watch-btn')).toBeNull();
  });

  it('has no enable-password button unless the host has one saved', () => {
    const { container } = render(<TerminalPaneHeader paneId="0" paneNumber={1} session={session} onClose={() => {}} />);
    expect(container.querySelector('.pane-term-enable')).toBeNull();
  });

  it('puts the enable-password button before the close button and sends on click', () => {
    const onSend = vi.fn();
    const { container } = render(
      <TerminalPaneHeader
        paneId="0"
        paneNumber={1}
        session={session}
        onClose={() => {}}
        onSendEnablePassword={onSend}
      />
    );
    const buttons = Array.from(container.querySelectorAll('button')).map((b) => b.className);
    expect(buttons).toEqual(['pane-term-enable', 'pane-term-close']);
    const btn = container.querySelector('.pane-term-enable')!;
    // Pressing must not pull focus out of the terminal.
    const down = fireEvent.mouseDown(btn);
    expect(down).toBe(false);
    fireEvent.click(btn);
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});
