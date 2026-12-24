import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FeaturesTab } from './FeaturesTab';
import { useSettingsStore } from '../../stores/settingsStore';

describe('FeaturesTab', () => {
  it('renders all feature labels', () => {
    render(<FeaturesTab />);
    expect(screen.getByText('Log Viewer')).toBeTruthy();
    expect(screen.getByText('Ping Monitor')).toBeTruthy();
    expect(screen.getByText('File Server')).toBeTruthy();
    expect(screen.getByText('Interface Traffic')).toBeTruthy();
    expect(screen.getByText('Whois Search')).toBeTruthy();
  });

  it('no longer lists the removed AI Chat and Web Browser features', () => {
    render(<FeaturesTab />);
    expect(screen.queryByText('AI Chat')).toBeNull();
    expect(screen.queryByText('Web Browser')).toBeNull();
  });

  it('has the expected default enabled state (every shipped feature on)', () => {
    render(<FeaturesTab />);
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBe(5);
    // All toggles are present and interactable regardless of state.
    for (const cb of checkboxes) {
      expect(cb).toHaveProperty('disabled', false);
    }
    for (const name of ['Log Viewer', 'Ping Monitor', 'File Server', 'Interface Traffic', 'Whois Search']) {
      expect(screen.getByRole('checkbox', { name })).toHaveProperty('checked', true);
    }
  });

  it('toggles a feature off when clicked', () => {
    render(<FeaturesTab />);
    const logViewerCheckbox = screen.getByRole('checkbox', { name: 'Log Viewer' });
    fireEvent.click(logViewerCheckbox);
    const state = useSettingsStore.getState();
    expect(state.enabledFeatures['log-viewer']).toBe(false);
  });

  it('reflects disabled feature state', () => {
    useSettingsStore.getState().update('enabledFeatures', {
      'log-viewer': true,
      'ping-monitor': false,
      'file-server': true,
      'interface-traffic': true,
      'whois': true,
    });
    render(<FeaturesTab />);
    expect(screen.getByRole('checkbox', { name: 'Ping Monitor' })).toHaveProperty('checked', false);
    expect(screen.getByRole('checkbox', { name: 'Log Viewer' })).toHaveProperty('checked', true);
  });
});
