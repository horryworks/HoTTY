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
