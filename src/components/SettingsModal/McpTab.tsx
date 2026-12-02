import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../../stores/settingsStore';
import { tauriService } from '../../services/tauriService';
import type { McpClientKind } from '../../types/appTypes';
import HelpTooltip from '../HelpTooltip/HelpTooltip';
import './McpTab.css';

/** Apps HoTTY can write a registration for, by product name (not translated). */
const CLIENTS: { id: McpClientKind; label: string }[] = [
  { id: 'claudeDesktop', label: 'Claude Desktop' },
  { id: 'claudeCode', label: 'Claude Code' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'geminiCli', label: 'Gemini CLI' },
  { id: 'codex', label: 'Codex' },
];

/**
 * The MCP bridge (ADR-028): the on/off switch, and the text that registers
 * HoTTY with the chosen app. The text is shown before it is copied, so the
 * user sees what goes into the other app; the button says "Copied" in place.
 */
export function McpTab() {
  const { t } = useTranslation();
  const enabled = useSettingsStore((s) => s.mcpEnabled);
  const update = useSettingsStore((s) => s.update);
  const [client, setClient] = useState<McpClientKind>('claudeDesktop');
  const [config, setConfig] = useState<{ client: McpClientKind; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    tauriService
      .mcpClientConfig(client)
      .then((text) => {
        if (live) setConfig({ client, text });
      })
      .catch(() => {
        if (live) setConfig(null);
      });
    return () => {
      live = false;
    };
  }, [enabled, client]);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  // Only the text for the app picked now; a stale answer never shows.
  const text = config?.client === client ? config.text : null;

  const copy = async () => {
    if (!text) return;
    try {
      await tauriService.writeClipboard(text);
      setCopied(true);
    } catch {
      /* clipboard refused — the button simply does not change */
    }
  };

  return (
    <div className="settings-card">
      <h3 className="settings-section-title">{t('settings.mcp.section')}</h3>
      <div className="settings-group">
        <label className="settings-checkbox">
          <input type="checkbox" checked={enabled} onChange={(e) => update('mcpEnabled', e.target.checked)} />
          {t('settings.mcp.enabled')}
          <HelpTooltip text={t('settings.mcp.enabledHelp')} />
        </label>
      </div>
      {enabled && (
        <div className="settings-group">
          <label htmlFor="mcp-client">{t('settings.mcp.client')}</label>
          <select
            id="mcp-client"
            value={client}
            onChange={(e) => {
              setClient(e.target.value as McpClientKind);
              setCopied(false);
            }}
          >
            {CLIENTS.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          {text && <pre className="mcp-config-preview">{text}</pre>}
          <div>
            <button type="button" className="settings-button" disabled={!text} onClick={() => void copy()}>
              {copied ? t('settings.mcp.copied') : t('settings.mcp.copyConfig')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
