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

describe('McpTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSettingsStore.getState().update('mcpEnabled', false);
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
});
