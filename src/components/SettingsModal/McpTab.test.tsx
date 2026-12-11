import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../services/tauriService', () => ({
  tauriService: {
    mcpClientConfig: vi.fn(async (client: string) => `config for ${client}`),
    writeClipboard: vi.fn(async () => {}),
  },
}));

import { McpTab } from './McpTab';
import { useSettingsStore } from '../../stores/settingsStore';
import { tauriService } from '../../services/tauriService';
import { DEFAULT_BLACKLIST, DEFAULT_WHITELIST } from '../../utils/commandLists';

describe('McpTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSettingsStore.getState().reset();
  });

  it('shows only the switch while MCP is off', () => {
    render(<McpTab />);
    expect(screen.getByRole('checkbox', { name: /allow control from ai apps/i })).toHaveProperty('checked', false);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(tauriService.mcpClientConfig).not.toHaveBeenCalled();
  });

  it('shows and copies the setting for the app picked', async () => {
    useSettingsStore.getState().update('mcpEnabled', true);
    render(<McpTab />);
    expect(await screen.findByText('config for claudeDesktop')).toBeTruthy();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'vscode' } });
    expect(await screen.findByText('config for vscode')).toBeTruthy();
    expect(screen.queryByText('config for claudeDesktop')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Copy setting' }));
    await waitFor(() => expect(tauriService.writeClipboard).toHaveBeenCalledWith('config for vscode'));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it('names the local-LLM apps that read the same mcpServers setting', async () => {
    useSettingsStore.getState().update('mcpEnabled', true);
    render(<McpTab />);
    const option = screen.getByRole('option', { name: /lm studio/i }) as HTMLOptionElement;
    expect(option.value).toBe('claudeDesktop');
    expect(option.textContent).toMatch(/cline/i);
    expect(await screen.findByText('config for claudeDesktop')).toBeTruthy();
  });

  describe('command lists for the approval verdict', () => {
    it('adds an entry lower-cased and only once', () => {
      render(<McpTab />);
      const input = screen.getByLabelText(/marked safe/i);
      fireEvent.change(input, { target: { value: '  Show Clock ' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(useSettingsStore.getState().whitelistCommands).toContain('show clock');
      const before = useSettingsStore.getState().whitelistCommands.length;
      fireEvent.change(input, { target: { value: 'show clock' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(useSettingsStore.getState().whitelistCommands).toHaveLength(before);
    });

    it('removes an entry with its x button', () => {
      useSettingsStore.getState().update('blacklistCommands', ['reload', 'rm -rf']);
      render(<McpTab />);
      fireEvent.click(screen.getByRole('button', { name: 'Remove reload' }));
      expect(useSettingsStore.getState().blacklistCommands).toEqual(['rm -rf']);
    });

    it('Reset puts the built-in list back', () => {
      useSettingsStore.getState().update('whitelistCommands', []);
      useSettingsStore.getState().update('blacklistCommands', []);
      render(<McpTab />);
      for (const b of screen.getAllByRole('button', { name: 'Reset' })) fireEvent.click(b);
      expect(useSettingsStore.getState().whitelistCommands).toEqual(DEFAULT_WHITELIST);
      expect(useSettingsStore.getState().blacklistCommands).toEqual(DEFAULT_BLACKLIST);
    });
  });
});
