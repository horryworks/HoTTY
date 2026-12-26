import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHostManager, flattenHosts } from '../../hooks/useHostManager';
import { resolveHostSnmp, snmpConfigFor } from '../../utils/hostSnmp';
import {
  TRAFFIC_HISTORY,
  freshTrafficMonitor,
  isTrafficRunning,
  useInterfaceTrafficStore,
  type TrafficHistory,
} from '../../stores/interfaceTrafficStore';
import { setInterfaceTrafficInterval, startInterfaceTraffic, stopInterfaceTraffic } from '../../utils/interfaceTrafficControl';
import { useSettingsStore } from '../../stores/settingsStore';
import { recallPaneMemory, useRememberPane } from '../../hooks/usePaneMemory';
import { DEFAULT_SNMP_DEVICE, deviceKey, removeDevice, upsertDevice } from '../../utils/snmpDevices';
import {
  NO_VALUE,
  adminStatusKey,
  formatBps,
  formatCount,
  formatPps,
  formatSpeed,
  formatUtil,
  formatUptime,
  operStatusKey,
} from '../../utils/trafficFormat';
import { defaultAscending, filterRows, sortRows, type SortKey } from './interfaceTrafficHelpers';
import { LineSparkline, RunButton, RunStatus, Segmented, StartButton } from '../PaneTools/PaneTools';
import type {
  SnmpAuthProtocol,
  SnmpConfig,
  SnmpIfRow,
  SnmpPrivProtocol,
  SnmpSavedDevice,
  SnmpSecurityLevel,
} from '../../types/appTypes';
import { CloseIcon, TriangleIcon } from '../SignIcons/SignIcons';
import './InterfaceTrafficPane.css';

interface InterfaceTrafficPaneProps {
  paneId: string;
  active: boolean;
}

// SNMP polls run the MIB walk on the device's control-plane CPU, so the floor is
// deliberately higher than the Ping Monitor's 1s.
const INTERVAL_OPTIONS = [5000, 10000, 30000, 60000].map((value) => ({ value, label: `${value / 1000}s` }));

const AUTH_PROTOCOLS = (['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512'] as const satisfies readonly SnmpAuthProtocol[])
  .map((value) => ({ value, label: value.toUpperCase() }));
const PRIV_PROTOCOLS = (['des', 'aes128', 'aes192', 'aes256'] as const satisfies readonly SnmpPrivProtocol[])
  .map((value) => ({ value, label: value.toUpperCase() }));
const SECURITY_LEVELS = (['noAuthNoPriv', 'authNoPriv', 'authPriv'] as const satisfies readonly SnmpSecurityLevel[])
  .map((value) => ({ value, label: value }));
const VERSION_OPTIONS = [
  { value: 'v2c' as const, label: 'v2c' },
  { value: 'v3' as const, label: 'v3' },
];

/** Utilization at or above this is drawn in the warning colour. */
const UTIL_WARN_PCT = 80;

function deviceLabel(d: SnmpSavedDevice): string {
  return d.sysName ? `${d.sysName} · ${d.host}` : d.host;
}

export function InterfaceTrafficPane({ paneId, active }: InterfaceTrafficPaneProps) {
  const { t } = useTranslation();
  const devices = useSettingsStore((s) => s.snmpDevices);
  const updateSettings = useSettingsStore((s) => s.update);

  // Kept across remounts: hiding the tab does not stop the watcher.
  const [form, setForm] = useState<SnmpSavedDevice>(() => recallPaneMemory(paneId, 'form', DEFAULT_SNMP_DEVICE));
  const [community, setCommunity] = useState(() => recallPaneMemory(paneId, 'community', ''));
  const [authPassword, setAuthPassword] = useState(() => recallPaneMemory(paneId, 'authPassword', ''));
  const [privPassword, setPrivPassword] = useState(() => recallPaneMemory(paneId, 'privPassword', ''));
  const hostManager = useHostManager();
  const snmpHosts = useMemo(() => flattenHosts(hostManager.tree).filter((n) => n.entry?.snmp), [hostManager.tree]);

  // Run state lives in the window's store: the watcher keeps polling while the
  // tab is hidden, and an MCP client may start or stop it.
  const [fresh] = useState(freshTrafficMonitor);
  const stored = useInterfaceTrafficStore((s) => s.monitors.get(paneId));
  const patchStore = useInterfaceTrafficStore((s) => s.patch);
  const { editing, hostId, snapshot, receivedAt, history, watcherState, watcherMessage } = stored ?? fresh;
  const running = isTrafficRunning(stored);
  /** The host-tree host whose SNMP settings this pane uses; '' = typed by hand. */
  const setHostId = useCallback((id: string) => patchStore(paneId, { hostId: id }), [paneId, patchStore]);
  const setEditing = useCallback((v: boolean) => patchStore(paneId, { editing: v }), [paneId, patchStore]);

  const [error, setError] = useState<string | null>(null);

  const [filterQuery, setFilterQuery] = useState(() => recallPaneMemory(paneId, 'filter', ''));
  const [upOnly, setUpOnly] = useState(() => recallPaneMemory(paneId, 'upOnly', true));
  useRememberPane(paneId, { 'form': form, 'community': community, 'authPassword': authPassword, 'privPassword': privPassword, 'filter': filterQuery, 'upOnly': upOnly });
  const [sortKey, setSortKey] = useState<SortKey>('ifIndex');
  const [sortAsc, setSortAsc] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [now, setNow] = useState(() => Date.now());

  const updateForm = useCallback((patch: Partial<SnmpSavedDevice>) => {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      // Another host or port is another device; the old one's name must not follow.
      if ((patch.host !== undefined && patch.host !== prev.host) || (patch.port !== undefined && patch.port !== prev.port)) {
        delete next.sysName;
      }
      return next;
    });
  }, [setForm]);

  /** Fill the form from a device typed in before. Its secrets were never kept. */
  const pickDevice = useCallback((d: SnmpSavedDevice) => {
    // Its interval goes to the store too: that is the one a start uses.
    patchStore(paneId, { hostId: '', intervalMs: d.intervalMs });
    setForm({ ...DEFAULT_SNMP_DEVICE, ...d });
    setCommunity('');
    setAuthPassword('');
    setPrivPassword('');
    setError(null);
  }, [paneId, patchStore]);

  /** Use a host-tree host's SNMP settings ('' = back to typing them in). */
  const pickHost = useCallback((id: string) => {
    setHostId(id);
    setError(null);
  }, [setHostId]);

  const buildManualConfig = useCallback((): SnmpConfig => snmpConfigFor(
    form.host.trim(),
    form.port,
    {
      version: form.version,
      community,
      username: form.username,
      securityLevel: form.securityLevel,
      authProtocol: form.authProtocol,
      authPassword,
      privProtocol: form.privProtocol,
      privPassword,
    },
    form.contextName,
  ), [form, community, authPassword, privPassword]);

  /** Keep a hand-typed device at the front of the "used before" row — never its secrets. */
  const saveDevice = useCallback((d: SnmpSavedDevice) => {
    const entry: SnmpSavedDevice = { ...d, host: d.host.trim() };
    const current = useSettingsStore.getState().snmpDevices;
    const old = current.find((x) => deviceKey(x) === deviceKey(entry));
    updateSettings('snmpDevices', upsertDevice(current, { ...entry, sysName: entry.sysName ?? old?.sysName }));
  }, [updateSettings]);

  /** The config to start with: the chosen host's, or the typed one. Null after showing why not. */
  const resolveConfig = useCallback(async (): Promise<SnmpConfig | null> => {
    if (!hostId) {
      if (!form.host.trim()) {
        setError(t('panes.interfaceTraffic.errorNoHost'));
        return null;
      }
      return buildManualConfig();
    }
    const node = flattenHosts(hostManager.tree).find((n) => n.id === hostId);
    const r = await resolveHostSnmp(node?.entry);
    if (r.kind === 'ok') return r.config;
    setError(t(r.kind === 'none'
      ? 'panes.interfaceTraffic.errorHostNoSnmp'
      : r.kind === 'missingSet'
        ? 'panes.interfaceTraffic.errorSetMissing'
        : 'panes.interfaceTraffic.errorDecrypt'));
    return null;
  }, [hostId, form.host, buildManualConfig, hostManager.tree, t]);

  // The interval this tab runs at: what it last ran with, else the form's choice.
  const intervalChoice = stored?.intervalMs ?? form.intervalMs;

  const handleConnect = useCallback(async () => {
    setError(null);
    const config = await resolveConfig();
    if (!config) return;
    setExpanded(new Set());
    const failed = await startInterfaceTraffic(paneId, config, intervalChoice, hostId);
    if (failed) {
      setError(failed);
      return;
    }
    if (!hostId) saveDevice({ ...form, intervalMs: intervalChoice });
  }, [paneId, form, hostId, intervalChoice, resolveConfig, saveDevice]);

  const handleStop = useCallback(async () => {
    const failed = await stopInterfaceTraffic(paneId);
    if (failed) setError(failed);
  }, [paneId]);

  const handleChange = useCallback(async () => {
    if (running) await handleStop();
    setEditing(true);
  }, [running, handleStop, setEditing]);

  const handleInterval = useCallback(async (ms: number) => {
    updateForm({ intervalMs: ms });
    const failed = await setInterfaceTrafficInterval(paneId, ms, running);
    if (failed) setError(failed);
  }, [paneId, running, updateForm]);

  // Put the device's own name on its "used before" button once it is known.
  const sysName = snapshot?.sysName;
  useEffect(() => {
    if (!sysName || !form.host.trim() || hostId) return;
    const current = useSettingsStore.getState().snmpDevices;
    const i = current.findIndex((d) => deviceKey(d) === deviceKey(form));
    if (i < 0 || current[i].sysName === sysName) return;
    const next = [...current];
    next[i] = { ...next[i], sysName };
    updateSettings('snmpDevices', next);
  }, [sysName, form, hostId, updateSettings]);

  const rows = useMemo(() => snapshot?.interfaces ?? [], [snapshot]);
  const visibleRows = useMemo(
    () => sortRows(filterRows(rows, filterQuery, upOnly), sortKey, sortAsc),
    [rows, filterQuery, upOnly, sortKey, sortAsc],
  );

  // Rates need two polls. Until the second arrives, count down to it.
  const measuring = rows.length > 0 && rows.every((r) => r.bpsIn === undefined && r.bpsOut === undefined);
  useEffect(() => {
    if (!measuring) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [measuring]);
  const intervalMs = snapshot?.intervalMs ?? intervalChoice;
  const nextInSecs = receivedAt === null ? Math.round(intervalMs / 1000) : Math.max(0, Math.ceil((receivedAt + intervalMs - now) / 1000));

  const staleMs = snapshot?.staleForMs;
  // No reply: rows carried over from an earlier poll, or a first poll that failed.
  const stale = running && (staleMs !== undefined || snapshot?.status === 'error');
  const statusMessage = snapshot?.error ?? (watcherState === 'error' ? watcherMessage : null);
  const shownError = error ?? statusMessage;

  const handleSort = useCallback((key: SortKey) => {
    if (sortKey === key) setSortAsc((prev) => !prev);
    else {
      setSortKey(key);
      setSortAsc(defaultAscending(key));
    }
  }, [sortKey]);

  const toggleExpanded = useCallback((ifIndex: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(ifIndex)) next.delete(ifIndex);
      else next.add(ifIndex);
      return next;
    });
  }, []);

  const th = (key: SortKey, labelKey: string, className?: string) => (
    <th
      className={`itw-th sortable${className ? ` ${className}` : ''}${sortKey === key ? ' sorted' : ''}`}
      onClick={() => handleSort(key)}
      aria-sort={sortKey === key ? (sortAsc ? 'ascending' : 'descending') : 'none'}
      title={t('panes.interfaceTraffic.sortHint')}
    >
      {t(labelKey)}
      {sortKey === key ? (sortAsc ? ' ▲' : ' ▼') : ''}
    </th>
  );

  const rateCell = (bps: number | undefined, util: number | undefined, pps: number | undefined, values: (number | undefined)[]) => {
    const hot = util !== undefined && util >= UTIL_WARN_PCT;
    return (
      <div className={`itw-rate${hot ? ' hot' : ''}`} title={`${formatUtil(util)} · ${formatPps(pps)}`}>
        <span className="itw-rate-track">
          {util !== undefined && <span className="itw-rate-fill" style={{ width: `${Math.min(100, util)}%` }} />}
        </span>
        <span className="itw-rate-value">{formatBps(bps)}</span>
        <LineSparkline values={values} slots={30} hot={hot} />
      </div>
    );
  };

  const issuesCell = (row: SnmpIfRow) => {
    const errors = (row.inErrorsDelta ?? 0) + (row.outErrorsDelta ?? 0);
    const discards = (row.inDiscardsDelta ?? 0) + (row.outDiscardsDelta ?? 0);
    const title = t('panes.interfaceTraffic.issuesTitle', {
      errIn: formatCount(row.inErrors),
      errOut: formatCount(row.outErrors),
      discIn: formatCount(row.inDiscards),
      discOut: formatCount(row.outDiscards),
    });
    return (
      <span className="itw-issues" title={title}>
        {errors > 0 && <span className="itw-badge">{t('panes.interfaceTraffic.errorsBadge', { count: errors })}</span>}
        {discards > 0 && <span className="itw-badge">{t('panes.interfaceTraffic.discardsBadge', { count: discards })}</span>}
      </span>
    );
  };

  const showAuthFields = form.version === 'v3' && form.securityLevel !== 'noAuthNoPriv';
  const showPrivFields = form.version === 'v3' && form.securityLevel === 'authPriv';
  // What is being watched: set at each start, whoever started it (pane or MCP).
  const device = stored?.device ?? { host: form.host.trim(), port: form.port, version: form.version };
  const hostShown = device.host;

  const connectForm = (
    <div className="itw-connect-wrap">
      <form
        className="itw-connect"
        onSubmit={(e) => { e.preventDefault(); void handleConnect(); }}
      >
        {(snmpHosts.length > 0 || hostId) && (
          <label className="itw-field">
            <span className="itw-field-label">{t('panes.interfaceTraffic.fromHostTree')}</span>
            <select className="itw-input" value={hostId} onChange={(e) => pickHost(e.target.value)}>
              <option value="">{t('panes.interfaceTraffic.typeIn')}</option>
              {snmpHosts.map((n) => (
                <option key={n.id} value={n.id}>{`${n.name} · ${n.entry?.host ?? ''}`}</option>
              ))}
              {hostId && !snmpHosts.some((n) => n.id === hostId) && (
                <option value={hostId}>{t('panes.interfaceTraffic.hostGone')}</option>
              )}
            </select>
          </label>
        )}

        {devices.length > 0 && (
          <div className="itw-field">
            <span className="itw-field-label">{t('panes.interfaceTraffic.recent')}</span>
            <div className="itw-recent">
              {devices.map((d) => (
                <span key={deviceKey(d)} className={`itw-recent-chip${!hostId && deviceKey(d) === deviceKey(form) ? ' active' : ''}`}>
                  <button type="button" className="itw-recent-pick" onClick={() => pickDevice(d)}>
                    {deviceLabel(d)}
                  </button>
                  <button
                    type="button"
                    className="itw-recent-forget"
                    onClick={() => updateSettings('snmpDevices', removeDevice(devices, d))}
                    title={t('panes.interfaceTraffic.forgetDevice', { device: d.host })}
                    aria-label={t('panes.interfaceTraffic.forgetDevice', { device: d.host })}
                  >
                    <CloseIcon />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {!hostId && (<>
        <div className="itw-field-row">
          <label className="itw-field itw-field-grow">
            <span className="itw-field-label">{t('panes.interfaceTraffic.host')}</span>
            <input
              type="text"
              className="itw-input"
              value={form.host}
              onChange={(e) => updateForm({ host: e.target.value })}
              placeholder="192.0.2.10"
              spellCheck={false}
            />
          </label>
          <label className="itw-field itw-field-port">
            <span className="itw-field-label">{t('panes.interfaceTraffic.port')}</span>
            <input
              type="number"
              className="itw-input"
              value={form.port}
              min={1}
              max={65535}
              onChange={(e) => updateForm({ port: Number(e.target.value) })}
            />
          </label>
        </div>

        <div className="itw-field">
          <span className="itw-field-label">{t('panes.interfaceTraffic.version')}</span>
          <Segmented
            options={VERSION_OPTIONS}
            value={form.version}
            onChange={(v) => updateForm({ version: v })}
            ariaLabel={t('panes.interfaceTraffic.version')}
          />
        </div>

        {form.version === 'v2c' ? (
          <label className="itw-field">
            <span className="itw-field-label">{t('panes.interfaceTraffic.community')}</span>
            <input
              type="password"
              className="itw-input"
              value={community}
              onChange={(e) => setCommunity(e.target.value)}
              autoComplete="off"
            />
          </label>
        ) : (
          <>
            <div className="itw-field-row">
              <label className="itw-field itw-field-grow">
                <span className="itw-field-label">{t('panes.interfaceTraffic.username')}</span>
                <input
                  type="text"
                  className="itw-input"
                  value={form.username}
                  onChange={(e) => updateForm({ username: e.target.value })}
                  autoComplete="off"
                />
              </label>
              <div className="itw-field">
                <span className="itw-field-label">{t('panes.interfaceTraffic.securityLevel')}</span>
                <Segmented
                  options={SECURITY_LEVELS}
                  value={form.securityLevel}
                  onChange={(securityLevel: SnmpSecurityLevel) => updateForm({ securityLevel })}
                  ariaLabel={t('panes.interfaceTraffic.securityLevel')}
                />
              </div>
            </div>

            {form.securityLevel === 'noAuthNoPriv' && (
              <p className="itw-hint-warning">{t('panes.interfaceTraffic.noAuthWarning')}</p>
            )}

            {showAuthFields && (
              <div className="itw-field-row">
                <div className="itw-field itw-field-proto">
                  <span className="itw-field-label">{t('panes.interfaceTraffic.authProtocol')}</span>
                  <Segmented
                    options={AUTH_PROTOCOLS}
                    value={form.authProtocol}
                    onChange={(authProtocol: SnmpAuthProtocol) => updateForm({ authProtocol })}
                    ariaLabel={t('panes.interfaceTraffic.authProtocol')}
                  />
                </div>
                <label className="itw-field itw-field-grow">
                  <span className="itw-field-label">{t('panes.interfaceTraffic.authPassword')}</span>
                  <input
                    type="password"
                    className="itw-input"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    autoComplete="off"
                  />
                </label>
              </div>
            )}

            {showPrivFields && (
              <div className="itw-field-row">
                <div className="itw-field itw-field-proto">
                  <span className="itw-field-label">{t('panes.interfaceTraffic.privProtocol')}</span>
                  <Segmented
                    options={PRIV_PROTOCOLS}
                    value={form.privProtocol}
                    onChange={(privProtocol: SnmpPrivProtocol) => updateForm({ privProtocol })}
                    ariaLabel={t('panes.interfaceTraffic.privProtocol')}
                  />
                </div>
                <label className="itw-field itw-field-grow">
                  <span className="itw-field-label">{t('panes.interfaceTraffic.privPassword')}</span>
                  <input
                    type="password"
                    className="itw-input"
                    value={privPassword}
                    onChange={(e) => setPrivPassword(e.target.value)}
                    autoComplete="off"
                  />
                </label>
              </div>
            )}

            <label className="itw-field">
              <span className="itw-field-label">{t('panes.interfaceTraffic.contextName')}</span>
              <input
                type="text"
                className="itw-input"
                value={form.contextName}
                onChange={(e) => updateForm({ contextName: e.target.value })}
                placeholder={t('panes.interfaceTraffic.contextPlaceholder')}
              />
            </label>
          </>
        )}

        </>)}

        <StartButton submit className="itw-connect-btn" label={t('panes.interfaceTraffic.connect')} />
      </form>
    </div>
  );

  const statusTone = running ? (stale ? 'waiting' : 'running') : 'stopped';
  const statusLabel = !running
    ? t('panes.interfaceTraffic.stopped')
    : watcherState === 'connecting'
      ? t('panes.interfaceTraffic.connecting')
      : stale
        ? (staleMs !== undefined
          ? t('panes.interfaceTraffic.noReply', { seconds: Math.round(staleMs / 1000) })
          : t('panes.interfaceTraffic.noAnswer'))
        : t('panes.interfaceTraffic.running');

  const lastFreshAt = stale && receivedAt !== null && staleMs !== undefined
    ? new Date(receivedAt - staleMs).toLocaleTimeString()
    : null;

  const monitorView = (
    <>
      <div className="itw-toolbar">
        <span className="itw-toolbar-title">{t('panes.interfaceTraffic.title')}</span>
        <span className="itw-device-name">{snapshot?.sysName ?? hostShown}</span>
        <span className="itw-device-meta">
          {hostShown}:{device.port} · {device.version}
          {snapshot?.sysUptimeSecs !== undefined && ` · ${t('panes.interfaceTraffic.uptime', { uptime: formatUptime(snapshot.sysUptimeSecs) })}`}
        </span>
        <button type="button" className="itw-link-btn" onClick={() => void handleChange()}>
          {t('panes.interfaceTraffic.change')}
        </button>
        {snapshot?.counterWidth === 'legacy' && (
          <span className="itw-legacy-badge" title={t('panes.interfaceTraffic.legacyCounterHelp')}>
            {t('panes.interfaceTraffic.legacyCounter')}
          </span>
        )}
        <span className="itw-toolbar-spacer" />
        <span className="pt-label">{t('panes.interfaceTraffic.interval')}</span>
        <Segmented
          options={INTERVAL_OPTIONS}
          value={intervalChoice}
          onChange={handleInterval}
          ariaLabel={t('panes.interfaceTraffic.interval')}
        />
        <RunStatus tone={statusTone} label={statusLabel} />
        {lastFreshAt && <span className="itw-last">{t('panes.interfaceTraffic.lastAt', { time: lastFreshAt })}</span>}
        <RunButton
          running={running}
          startLabel={t('panes.interfaceTraffic.start')}
          stopLabel={t('panes.interfaceTraffic.stop')}
          onStart={() => void handleConnect()}
          onStop={() => void handleStop()}
        />
      </div>

      <div className="itw-filter-bar">
        <input
          type="text"
          className="itw-input itw-filter-input"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          placeholder={t('panes.interfaceTraffic.filterPlaceholder')}
          aria-label={t('panes.interfaceTraffic.filterPlaceholder')}
        />
        <button
          type="button"
          className={`itw-chip${upOnly ? ' on' : ''}`}
          aria-pressed={upOnly}
          onClick={() => setUpOnly((v) => !v)}
        >
          {t('panes.interfaceTraffic.upOnly')}
        </button>
        <span className="itw-filter-count">
          {t('panes.interfaceTraffic.interfaceCount', { count: visibleRows.length })}
        </span>
      </div>

      {visibleRows.length > 0 ? (
        <div className={`itw-table-wrapper${stale ? ' stale' : ''}`}>
          <table className="itw-table">
            <thead>
              <tr>
                {th('name', 'panes.interfaceTraffic.thInterface')}
                {th('operStatus', 'panes.interfaceTraffic.thStatus')}
                {th('speedMbps', 'panes.interfaceTraffic.thSpeed', 'itw-num')}
                {th('bpsIn', 'panes.interfaceTraffic.thIn')}
                {th('bpsOut', 'panes.interfaceTraffic.thOut')}
                <th className="itw-th">{t('panes.interfaceTraffic.thIssues')}</th>
                <th className="itw-th" aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const down = row.operStatus !== undefined && row.operStatus !== 1;
                const open = expanded.has(row.ifIndex);
                const hist: TrafficHistory | undefined = history.get(row.ifIndex);
                const name = row.name ?? row.descr ?? NO_VALUE;
                return (
                  <Fragment key={row.ifIndex}>
                    <tr className={`itw-row${down ? ' down' : ''}${open ? ' open' : ''}`} onClick={() => toggleExpanded(row.ifIndex)}>
                      <td className="itw-td-name" title={row.descr ?? row.name}>
                        <span className="itw-if-name">{name}</span>
                        {row.alias && <span className="itw-if-alias">{row.alias}</span>}
                      </td>
                      <td>
                        <span className={`itw-state ${down ? 'down' : 'up'}`}>
                          <span className="itw-state-dot" />
                          {t(`panes.interfaceTraffic.oper_${operStatusKey(row.operStatus)}`)}
                          {row.adminStatus === 2 && (
                            <span className="itw-admin-down">
                              {' '}({t(`panes.interfaceTraffic.admin_${adminStatusKey(row.adminStatus)}`)})
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="itw-num">{formatSpeed(row.speedMbps)}</td>
                      {measuring ? (
                        <td colSpan={2} className="itw-measuring">
                          {t('panes.interfaceTraffic.measuring', { seconds: nextInSecs })}
                        </td>
                      ) : (
                        <>
                          <td>{rateCell(row.bpsIn, row.utilInPct, row.ppsIn, hist?.bpsIn ?? [])}</td>
                          <td>{rateCell(row.bpsOut, row.utilOutPct, row.ppsOut, hist?.bpsOut ?? [])}</td>
                        </>
                      )}
                      <td>{issuesCell(row)}</td>
                      <td>
                        <button
                          type="button"
                          className={`itw-expand${open ? ' open' : ''}`}
                          aria-expanded={open}
                          aria-label={open ? t('panes.interfaceTraffic.hideGraph', { name }) : t('panes.interfaceTraffic.showGraph', { name })}
                          onClick={(e) => { e.stopPropagation(); toggleExpanded(row.ifIndex); }}
                        >
                          <TriangleIcon />
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className="itw-trend-row">
                        <td colSpan={7}>
                          <TrafficTrend history={hist} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="itw-placeholder">
          {rows.length > 0
            ? t('panes.interfaceTraffic.noMatches')
            : running
              ? (snapshot ? t('panes.interfaceTraffic.noAnswer') : t('panes.interfaceTraffic.connecting'))
              : t('panes.interfaceTraffic.stoppedEmpty')}
        </div>
      )}
    </>
  );

  return (
    <div className={`itw-pane${active ? ' active' : ''}`} data-pane-id={paneId}>
      {shownError && <div className="itw-error" role="alert">{shownError}</div>}
      {editing ? connectForm : monitorView}
    </div>
  );
}

function TrafficTrend({ history }: { history: TrafficHistory | undefined }) {
  const { t } = useTranslation();
  const width = 600;
  const height = 64;
  const series = [history?.bpsIn ?? [], history?.bpsOut ?? []];
  const max = Math.max(1, ...series.flat().filter((v): v is number => v !== undefined));
  const step = width / Math.max(1, TRAFFIC_HISTORY - 1);
  const line = (values: (number | undefined)[]) => {
    const offset = TRAFFIC_HISTORY - values.length;
    return values
      .map((v, i) => (v === undefined ? null : `${((offset + i) * step).toFixed(1)},${(height - 2 - (v / max) * (height - 6)).toFixed(1)}`))
      .filter(Boolean)
      .join(' ');
  };
  return (
    <div className="itw-trend">
      <svg className="pt-spark itw-trend-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <line className="pt-spark-axis" x1={0} y1={height - 0.5} x2={width} y2={height - 0.5} />
        <polyline className="pt-spark-line" points={line(series[0])} />
        <polyline className="pt-spark-line second" points={line(series[1])} />
      </svg>
      <div className="itw-trend-legend">
        <span className="itw-trend-key in">{t('panes.interfaceTraffic.thIn')}</span>
        <span className="itw-trend-key out">{t('panes.interfaceTraffic.thOut')}</span>
        <span>{t('panes.interfaceTraffic.trendSpan', { count: TRAFFIC_HISTORY })}</span>
        <span>{t('panes.interfaceTraffic.trendPeak', { value: formatBps(max) })}</span>
      </div>
    </div>
  );
}
