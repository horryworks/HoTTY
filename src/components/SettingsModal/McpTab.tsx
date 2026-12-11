import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../../stores/settingsStore';
import { tauriService } from '../../services/tauriService';
import type { McpClientKind } from '../../types/appTypes';
import HelpTooltip from '../HelpTooltip/HelpTooltip';
import { DEFAULT_BLACKLIST, DEFAULT_WHITELIST } from '../../utils/commandLists';
import { CommandListEditor } from './CommandListEditor';
import './McpTab.css';

/**
 * Apps HoTTY can write a registration for, by product name (not translated).
 * The first entry is the common `mcpServers` JSON shape, which local-LLM apps
 * such as LM Studio and Cline read as well (ADR-029), so it names them.
 */
const CLIENTS: { id: McpClientKind; label: string }[] = [
  { id: 'claudeDesktop', label: 'Claude Desktop / LM Studio / Cline (mcpServers)' },
  { id: 'claudeCode', label: 'Claude Code' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'geminiCli', label: 'Gemini CLI' },
  { id: 'codex', label: 'Codex' },
];

/**
 * The MCP bridge (ADR-028): the on/off switch, the text that registers HoTTY
 * with the chosen app, and the command lists behind the approval dialog's
 * safety verdict. The registration text is shown before it is copied, so the
 * user sees what goes into the other app; the button says "Copied" in place.
 */
export function McpTab() {
  const { t } = useTranslation();
  const enabled = useSettingsStore((s) => s.mcpEnabled);
  const update = useSettingsStore((s) => s.update);
  const whitelist = useSettingsStore((s) => s.whitelistCommands);
  const blacklist = useSettingsStore((s) => s.blacklistCommands);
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
    <>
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
    <div className="settings-card">
      <h3 className="settings-section-title">{t('settings.mcp.commandListsSection')}</h3>
      <CommandListEditor
        id="mcp-safe-commands"
        label={t('settings.mcp.safeCommands')}
        help={t('settings.mcp.safeCommandsHelp')}
        placeholder={t('settings.mcp.safeCommandsPlaceholder')}
        entries={whitelist}
        defaults={DEFAULT_WHITELIST}
        onChange={(entries) => update('whitelistCommands', entries)}
      />
      <CommandListEditor
        id="mcp-flagged-commands"
        label={t('settings.mcp.flaggedCommands')}
        help={t('settings.mcp.flaggedCommandsHelp')}
        placeholder={t('settings.mcp.flaggedCommandsPlaceholder')}
        entries={blacklist}
        defaults={DEFAULT_BLACKLIST}
        onChange={(entries) => update('blacklistCommands', entries)}
      />
    </div>
    </>
  );
}
