import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SnmpAuthFields } from '../SnmpAuthFields/SnmpAuthFields';
import { useCredentialSets } from '../../hooks/useCredentialSets';
import { setHasSnmp, snmpPortInvalid, type SnmpForm } from '../../utils/hostSnmp';
import '../SnmpAuthFields/SnmpAuthFields.css';
import './HostSnmpFields.css';

interface HostSnmpFieldsProps {
  value: SnmpForm;
  onChange: (next: SnmpForm) => void;
  /** The saved login could not be decrypted: the fields start blank, and the
   *  stored login is kept as it was unless the user changes something here. */
  unreadable?: boolean;
}

/**
 * A saved host's SNMP settings, in the host form: off, or which login (the
 * host's own, or a credential set's SNMP login — chosen apart from the SSH /
 * Telnet login), the port and the v3 context. The Interface Traffic pane and
 * MCP start from these.
 */
export function HostSnmpFields({ value, onChange, unreadable }: HostSnmpFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  const sets = useCredentialSets().filter(setHasSnmp);
  const set = (patch: Partial<SnmpForm>) => onChange({ ...value, ...patch });
  const setMissing = value.credentialId !== '' && !sets.some((s) => s.id === value.credentialId);
  const version = value.credentialId
    ? sets.find((s) => s.id === value.credentialId)?.snmp?.version
    : value.auth.version;

  return (
    <div className="host-snmp">
      <label className="host-snmp-toggle">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        SNMP
      </label>
      {value.enabled && (
        <div className="host-snmp-body snmp-fields">
          {(sets.length > 0 || value.credentialId) && (
            <div className="snmp-field">
              <label htmlFor={`${id}-set`}>{t('dialogs.hostSnmp.login')}</label>
              <select id={`${id}-set`} value={value.credentialId} onChange={(e) => set({ credentialId: e.target.value })}>
                <option value="">{t('sessionDialog.credentialOwn')}</option>
                {sets.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
                {setMissing && <option value={value.credentialId}>{t('sessionDialog.credentialSetMissingOption')}</option>}
              </select>
            </div>
          )}
          {!value.credentialId && (
            <>
              {unreadable && <p className="host-snmp-error">{t('dialogs.hostSnmp.decryptFailed')}</p>}
              <SnmpAuthFields value={value.auth} onChange={(auth) => set({ auth })} />
            </>
          )}
          <div className="snmp-field-row">
            <div className="snmp-field">
              <label htmlFor={`${id}-port`}>{t('panes.interfaceTraffic.port')}</label>
              <input
                id={`${id}-port`}
                type="number"
                min={1}
                max={65535}
                value={value.port}
                onChange={(e) => set({ port: e.target.value })}
                aria-invalid={snmpPortInvalid(value)}
              />
            </div>
            {version === 'v3' && (
              <div className="snmp-field">
                <label htmlFor={`${id}-ctx`}>{t('panes.interfaceTraffic.contextName')}</label>
                <input
                  id={`${id}-ctx`}
                  type="text"
                  value={value.contextName}
                  onChange={(e) => set({ contextName: e.target.value })}
                  placeholder={t('panes.interfaceTraffic.contextPlaceholder')}
                  spellCheck={false}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
