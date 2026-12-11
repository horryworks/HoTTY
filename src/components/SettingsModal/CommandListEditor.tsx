import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import HelpTooltip from '../HelpTooltip/HelpTooltip';

interface CommandListEditorProps {
  /** Stable id for the input, so its label can point at it. */
  id: string;
  label: string;
  help: string;
  placeholder: string;
  entries: string[];
  defaults: readonly string[];
  onChange: (entries: string[]) => void;
}

/**
 * One editable command list (safe / flagged) for the MCP approval dialog's
 * verdict. Entries are stored lower-case and never duplicated; "Reset" puts the
 * built-in list back.
 */
export function CommandListEditor({ id, label, help, placeholder, entries, defaults, onChange }: CommandListEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');

  const add = () => {
    const cmd = draft.trim().toLowerCase();
    if (cmd && !entries.includes(cmd)) onChange([...entries, cmd]);
    setDraft('');
  };

  return (
    <div className="settings-group">
      <label htmlFor={id}>
        {label}
        <HelpTooltip text={help} />
      </label>
      <div className="mcp-command-list-row">
        <input
          id={id}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) add();
          }}
          placeholder={placeholder}
        />
        <button type="button" className="settings-button" onClick={add} disabled={!draft.trim()}>
          {t('settings.mcp.add')}
        </button>
        <button type="button" className="settings-button" onClick={() => onChange([...defaults])}>
          {t('settings.mcp.resetToDefaults')}
        </button>
      </div>
      {entries.length > 0 && (
        <div className="mcp-command-list-tags">
          {entries.map((cmd) => (
            <span key={cmd} className="mcp-command-list-tag">
              {cmd}
              <button
                type="button"
                onClick={() => onChange(entries.filter((c) => c !== cmd))}
                aria-label={t('settings.mcp.removeEntry', { cmd })}
                title={t('settings.mcp.removeEntry', { cmd })}
              >
                &#10005;
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
