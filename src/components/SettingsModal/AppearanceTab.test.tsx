import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AppearanceTab } from './AppearanceTab';
import { useSettingsStore } from '../../stores/settingsStore';
import { DEFAULT_THEME_IDS, DEFAULT_THEMES } from '../../themes/defaults';

vi.mock('../../services/tauriService', () => ({
  tauriService: {
    listSystemFonts: vi.fn().mockResolvedValue([
      { family: 'Consolas' },
      { family: 'Courier New' },
    ]),
    // Background-image browse: the backend copies the picked file and
    // returns the URL to load it from.
    selectImage: (...args: unknown[]) => selectImageMock(...args),
  },
}));

const selectImageMock = vi.fn();
const logErrorMock = vi.fn();
vi.mock('../../utils/logger', () => ({
  logError: (...args: unknown[]) => logErrorMock(...args),
}));

const BG_URL = 'http://hottybg.localhost/0123456789abcdef0123456789abcdef.png';

function renderTab() {
  return render(
    <AppearanceTab
      themesData={DEFAULT_THEMES}
      onOpenCustomThemeCreator={vi.fn()}
      onDeleteTheme={vi.fn()}
    />,
  );
}

describe('AppearanceTab', () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    localStorage.clear();
  });

  it('renders an option per default theme id', () => {
    renderTab();
    // Theme is the second combobox (after font family)
    const selects = screen.getAllByRole('combobox');
    const themeSelect = selects.find((s) => {
      const options = Array.from((s as HTMLSelectElement).options);
      return options.some((o) => o.value === 'dark');
    }) as HTMLSelectElement;
    expect(themeSelect.options.length).toBe(DEFAULT_THEME_IDS.length);
  });

  it('changing the theme updates the settings store', () => {
    renderTab();
    const selects = screen.getAllByRole('combobox');
    const themeSelect = selects.find((s) => {
      const options = Array.from((s as HTMLSelectElement).options);
      return options.some((o) => o.value === 'dark');
    }) as HTMLSelectElement;
    fireEvent.change(themeSelect, { target: { value: 'light' } });
    expect(useSettingsStore.getState().theme).toBe('light');
  });

  it('changing font size writes a number (or falls back to 14)', () => {
    renderTab();
    const fontSizeInput = screen
      .getByText('Font size (px)')
      .parentElement!.querySelector('input') as HTMLInputElement;
    fireEvent.change(fontSizeInput, { target: { value: '20' } });
    expect(useSettingsStore.getState().fontSize).toBe(20);

    fireEvent.change(fontSizeInput, { target: { value: 'abc' } });
    expect(useSettingsStore.getState().fontSize).toBe(14);
  });

  it('switching the dock position via radio updates the store', () => {
    renderTab();
    fireEvent.click(screen.getByLabelText('right'));
    expect(useSettingsStore.getState().dockPosition).toBe('right');
    fireEvent.click(screen.getByLabelText('bottom'));
    expect(useSettingsStore.getState().dockPosition).toBe('bottom');
  });

  it('has no prompt highlight or Web Browser settings (removed in v2.2)', () => {
    renderTab();
    expect(screen.queryByLabelText('Enable User Input Highlight')).toBeNull();
    expect(screen.queryByText(/web browser/i)).toBeNull();
  });

  it('renders encoding radio buttons', () => {
    renderTab();
    expect(screen.getByLabelText('utf8')).toBeTruthy();
    expect(screen.getByLabelText('shift_jis')).toBeTruthy();
    expect(screen.getByLabelText('euc-jp')).toBeTruthy();
  });

  it('changing encoding updates the store', () => {
    renderTab();
    fireEvent.click(screen.getByLabelText('shift_jis'));
    expect(useSettingsStore.getState().globalEncoding).toBe('shift_jis');
  });

  it('renders the font family dropdown with system monospace default', () => {
    renderTab();
    const selects = screen.getAllByRole('combobox');
    const fontSelect = selects.find((s) => {
      const options = Array.from((s as HTMLSelectElement).options);
      return options.some((o) => o.text === 'System Monospace (default)');
    }) as HTMLSelectElement;
    expect(fontSelect).toBeTruthy();
  });

  it('renders the Rescan button after fonts load', async () => {
    renderTab();
    await waitFor(() => {
      expect(screen.getByText('Rescan')).toBeTruthy();
    });
  });

  describe('pane background image', () => {
    beforeEach(() => {
      selectImageMock.mockReset();
      logErrorMock.mockReset();
      useSettingsStore.getState().update('paneBackgroundMode', 'image');
    });

    it('stores the URL the backend returns and shows a preview', async () => {
      selectImageMock.mockResolvedValue(BG_URL);
      const { container } = renderTab();
      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      await waitFor(() => expect(useSettingsStore.getState().paneBackgroundImage).toBe(BG_URL));
      expect(container.querySelector('img.settings-bg-thumb')?.getAttribute('src')).toBe(BG_URL);
    });

    it('keeps the old image when the dialog is cancelled', async () => {
      useSettingsStore.getState().update('paneBackgroundImage', BG_URL);
      selectImageMock.mockResolvedValue(null);
      renderTab();
      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      await waitFor(() => expect(selectImageMock).toHaveBeenCalled());
      expect(useSettingsStore.getState().paneBackgroundImage).toBe(BG_URL);
    });

    it('reports a file that cannot be copied', async () => {
      selectImageMock.mockRejectedValue('The image is larger than 20 MB');
      renderTab();
      fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
      await waitFor(() => expect(logErrorMock).toHaveBeenCalled());
      expect(useSettingsStore.getState().paneBackgroundImage).toBe('');
    });

    it('has no free-text URL field', () => {
      renderTab();
      expect(screen.queryByPlaceholderText(/asset\.localhost/)).toBeNull();
    });
  });
});
