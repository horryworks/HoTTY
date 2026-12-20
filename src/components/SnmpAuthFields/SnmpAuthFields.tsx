import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { SnmpAuth, SnmpAuthProtocol, SnmpPrivProtocol, SnmpSecurityLevel, SnmpVersion } from '../../types/appTypes';
import './SnmpAuthFields.css';

const VERSIONS: readonly SnmpVersion[] = ['v2c', 'v3'];
const SECURITY_LEVELS: readonly SnmpSecurityLevel[] = ['noAuthNoPriv', 'authNoPriv', 'authPriv'];
const AUTH_PROTOCOLS: readonly SnmpAuthProtocol[] = ['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512'];
const PRIV_PROTOCOLS: readonly SnmpPrivProtocol[] = ['des', 'aes128', 'aes192', 'aes256'];

interface SnmpAuthFieldsProps {
  /** Plaintext: the caller decrypts before showing and encrypts on save. */
  value: SnmpAuth;
  onChange: (next: SnmpAuth) => void;
}

/**
 * How to log in to a device over SNMP — version, then the community (v2c) or
 * the user and passwords (v3). Shown in the host's SNMP dialog and in a
 * credential set. Only the fields of the chosen version and level are shown;
 * `cleanSnmpAuth` drops the others on save.
 */
export function SnmpAuthFields({ value, onChange }: SnmpAuthFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  const set = (patch: Partial<SnmpAuth>) => onChange({ ...value, ...patch });
  const level = value.securityLevel ?? 'authPriv';
  const showAuth = value.version === 'v3' && level !== 'noAuthNoPriv';
  const showPriv = value.version === 'v3' && level === 'authPriv';

  return (
    <div className="snmp-fields">
      <div className="snmp-field">
        <label htmlFor={`${id}-version`}>{t('panes.interfaceTraffic.version')}</label>
        <select
          id={`${id}-version`}
          value={value.version}
          onChange={(e) => set({ version: e.target.value as SnmpVersion })}
        >
          {VERSIONS.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </div>

      {value.version === 'v2c' ? (
        <div className="snmp-field">
          <label htmlFor={`${id}-community`}>{t('panes.interfaceTraffic.community')}</label>
          <input
            id={`${id}-community`}
            type="password"
            value={value.community ?? ''}
            onChange={(e) => set({ community: e.target.value })}
            autoComplete="new-password"
          />
        </div>
      ) : (
        <>
          <div className="snmp-field-row">
            <div className="snmp-field">
              <label htmlFor={`${id}-user`}>{t('panes.interfaceTraffic.username')}</label>
              <input
                id={`${id}-user`}
                type="text"
                value={value.username ?? ''}
                onChange={(e) => set({ username: e.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className="snmp-field">
              <label htmlFor={`${id}-level`}>{t('panes.interfaceTraffic.securityLevel')}</label>
              <select
                id={`${id}-level`}
                value={level}
                onChange={(e) => set({ securityLevel: e.target.value as SnmpSecurityLevel })}
              >
                {SECURITY_LEVELS.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </div>
          </div>
          {level === 'noAuthNoPriv' && (
            <p className="snmp-field-warning">{t('panes.interfaceTraffic.noAuthWarning')}</p>
          )}
          {showAuth && (
            <div className="snmp-field-row">
              <div className="snmp-field">
                <label htmlFor={`${id}-authp`}>{t('panes.interfaceTraffic.authProtocol')}</label>
                <select
                  id={`${id}-authp`}
                  value={value.authProtocol ?? 'sha256'}
                  onChange={(e) => set({ authProtocol: e.target.value as SnmpAuthProtocol })}
                >
                  {AUTH_PROTOCOLS.map((v) => <option key={v} value={v}>{v.toUpperCase()}</option>)}
                </select>
              </div>
              <div className="snmp-field">
                <label htmlFor={`${id}-authpw`}>{t('panes.interfaceTraffic.authPassword')}</label>
                <input
                  id={`${id}-authpw`}
                  type="password"
                  value={value.authPassword ?? ''}
                  onChange={(e) => set({ authPassword: e.target.value })}
                  autoComplete="new-password"
                />
              </div>
            </div>
          )}
          {showPriv && (
            <div className="snmp-field-row">
              <div className="snmp-field">
                <label htmlFor={`${id}-privp`}>{t('panes.interfaceTraffic.privProtocol')}</label>
                <select
                  id={`${id}-privp`}
                  value={value.privProtocol ?? 'aes128'}
                  onChange={(e) => set({ privProtocol: e.target.value as SnmpPrivProtocol })}
                >
                  {PRIV_PROTOCOLS.map((v) => <option key={v} value={v}>{v.toUpperCase()}</option>)}
                </select>
              </div>
              <div className="snmp-field">
                <label htmlFor={`${id}-privpw`}>{t('panes.interfaceTraffic.privPassword')}</label>
                <input
                  id={`${id}-privpw`}
                  type="password"
                  value={value.privPassword ?? ''}
                  onChange={(e) => set({ privPassword: e.target.value })}
                  autoComplete="new-password"
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
