import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CommandListEditor } from './CommandListEditor';

const onChange = vi.fn();
const show = (entries: string[]) =>
  render(
    <CommandListEditor id="list" label="Safe" help="help" placeholder="command" entries={entries} defaults={['show', 'ping']} onChange={onChange} />,
  );
const type = (value: string) => fireEvent.change(screen.getByPlaceholderText('command'), { target: { value } });

beforeEach(() => onChange.mockClear());

describe('CommandListEditor', () => {
  it('adds a trimmed lower-case entry with Enter', () => {
    show(['show']);
    type('  Display ');
    fireEvent.keyDown(screen.getByPlaceholderText('command'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(['show', 'display']);
  });

  it('never adds a duplicate', () => {
    show(['show']);
    type('SHOW');
    fireEvent.keyDown(screen.getByPlaceholderText('command'), { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes one entry and resets to the defaults', () => {
    show(['show', 'dir']);
    fireEvent.click(screen.getByRole('button', { name: /dir/ }));
    expect(onChange).toHaveBeenLastCalledWith(['show']);
    fireEvent.click(screen.getByRole('button', { name: /reset/i }));
    expect(onChange).toHaveBeenLastCalledWith(['show', 'ping']);
  });
});
