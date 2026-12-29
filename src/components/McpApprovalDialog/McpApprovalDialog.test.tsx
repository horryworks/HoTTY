import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ALLOW_ARM_DELAY_MS, McpApprovalDialog } from './McpApprovalDialog';
import type { McpApproval } from '../../utils/mcpTools';

const approval: McpApproval = {
  kind: 'command',
  target: 'core-sw',
  pane: 2,
  detail: 'show version',
  verdict: { safe: true, reason: 'whitelisted' },
  lastLine: 'sw-01#',
};

describe('McpApprovalDialog', () => {
  it('shows the target, the command and the last screen line', () => {
    render(<McpApprovalDialog approval={approval} onAnswer={() => {}} />);
    expect(screen.getByText('core-sw')).toBeTruthy();
    expect(screen.getByText('show version')).toBeTruthy();
    expect(screen.getByText('sw-01#')).toBeTruthy();
  });

  // Nothing runs on its own since v2.2 (ADR-029): the verdict only marks the
  // command, in the same words Settings → MCP uses for its lists.
  it('labels the verdict as a mark, never as auto-execution', () => {
    const { unmount } = render(<McpApprovalDialog approval={approval} onAnswer={() => {}} />);
    expect(screen.getByText('Marked safe (read-only)')).toBeTruthy();
    expect(screen.queryByText(/auto-execute/i)).toBeNull();
    unmount();
    render(
      <McpApprovalDialog approval={{ ...approval, verdict: { safe: false, reason: 'not whitelisted' } }} onAnswer={() => {}} />,
    );
    expect(screen.getByText('Not marked safe')).toBeTruthy();
  });

  it("shows the app's purpose under a label naming the app, and nothing when there is none", () => {
    const { unmount } = render(
      <McpApprovalDialog approval={{ ...approval, client: 'Claude Desktop', purpose: 'Check the firmware version' }} onAnswer={() => {}} />,
    );
    expect(screen.getByText('Check the firmware version')).toBeTruthy();
    expect(screen.getByText('Why, according to Claude Desktop:')).toBeTruthy();
    unmount();
    render(<McpApprovalDialog approval={approval} onAnswer={() => {}} />);
    expect(screen.queryByText(/according to/)).toBeNull();
  });

  it('names the app that asked in the title, or MCP when it gave no name', () => {
    const { unmount } = render(<McpApprovalDialog approval={{ ...approval, client: 'Claude Desktop' }} onAnswer={() => {}} />);
    expect(screen.getByText('Claude Desktop · Run this command?')).toBeTruthy();
    unmount();
    render(<McpApprovalDialog approval={approval} onAnswer={() => {}} />);
    expect(screen.getByText('MCP · Run this command?')).toBeTruthy();
  });

  it('says a local shell opens on this PC, not on a host', () => {
    render(
      <McpApprovalDialog
        approval={{ kind: 'shell', target: 'PowerShell', pane: null, detail: 'powershell', client: 'Claude Desktop' }}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText('Claude Desktop · Open a shell on this PC?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy();
    expect(screen.getByText('PowerShell')).toBeTruthy();
    expect(screen.queryByText(/host/i)).toBeNull();
  });

  it('shows a long run of spaces as a count, so it cannot push the rest out of sight', () => {
    const detail = `show version${' '.repeat(900)}; reload`;
    render(<McpApprovalDialog approval={{ ...approval, detail }} onAnswer={() => {}} />);
    expect(document.querySelector('.mcp-approval-detail')!.textContent).toBe('show version[900 × space]; reload');
  });

  it('puts focus on Refuse so a reflexive Enter sends nothing', () => {
    render(<McpApprovalDialog approval={approval} onAnswer={() => {}} />);
    expect(document.activeElement?.textContent).toMatch(/refuse/i);
  });

  it('answers true for the action button and false for Refuse', () => {
    vi.useFakeTimers();
    const onAnswer = vi.fn();
    render(<McpApprovalDialog approval={approval} onAnswer={onAnswer} />);
    act(() => { vi.advanceTimersByTime(ALLOW_ARM_DELAY_MS); });
    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    expect(onAnswer).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: /refuse/i }));
    expect(onAnswer).toHaveBeenLastCalledWith(false);
  });

  it('keeps Allow disabled for a moment, so a double-click cannot approve the next request', () => {
    vi.useFakeTimers();
    try {
      const onAnswer = vi.fn();
      render(<McpApprovalDialog approval={approval} onAnswer={onAnswer} />);
      const allow = screen.getByRole('button', { name: /^run$/i }) as HTMLButtonElement;
      expect(allow.disabled).toBe(true);
      fireEvent.click(allow);
      expect(onAnswer).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(ALLOW_ARM_DELAY_MS); });
      expect(allow.disabled).toBe(false);
      // Refuse is never delayed: saying no must always be instant.
      fireEvent.click(screen.getByRole('button', { name: /refuse/i }));
      expect(onAnswer).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
