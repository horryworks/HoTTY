import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../../stores/settingsStore';
import { usePingMonitorStore, freshPingMonitor, MAX_HISTORY } from '../../stores/pingMonitorStore';
import { setPingInterval, setPingTargets, startPingMonitor, stopPingMonitor } from '../../utils/pingMonitorControl';
import { BarSparkline, RunButton, RunStatus, Segmented } from '../PaneTools/PaneTools';
import { addTargets, parseTargets, summarize, timeOfDay } from './pingStats';
import type { PingResult } from '../../types/appTypes';
import { CloseIcon } from '../SignIcons/SignIcons';
import './PingMonitorPane.css';

interface PingMonitorPaneProps {
  paneId: string;
  active: boolean;
  /** Opens Settings → General, where the log folder is chosen. */
  onOpenLogSettings?: () => void;
}

const PING_INTERVALS_MS = [1000, 2000, 5000, 10000, 30000, 60000];

const INTERVAL_OPTIONS = PING_INTERVALS_MS.map((value) => ({
  value,
  label: `${value / 1000}s`,
}));

type RowState = 'ok' | 'fail' | 'dns' | 'waiting' | 'idle';

function rowState(result: PingResult | undefined, running: boolean): RowState {
  if (!result) return running ? 'waiting' : 'idle';
  if (result.status === 'ok' || result.status === 'dns') return result.status;
  return 'fail';
}

export function PingMonitorPane({ paneId, active, onOpenLogSettings }: PingMonitorPaneProps) {
  const { t } = useTranslation();
  const updateSettings = useSettingsStore((s) => s.update);
  // CSV logs land in the same folder as every other log (Settings → General).
  // The backend only writes to folders the user approved through a native
  // dialog, so the pane never takes a path of its own.
  const loggingPath = useSettingsStore((s) => s.loggingPath);

  // The tab's state lives in the store, so it survives while the tab is
  // hidden and an MCP client can drive it too. A tab never touched yet reads
  // as a fresh one until its first change creates the entry.
  const [fresh] = useState(freshPingMonitor);
  const stored = usePingMonitorStore((s) => s.monitors.get(paneId));
  const patch = usePingMonitorStore((s) => s.patch);
  const { targets, intervalMs, running, logging, latest: latestResults, history, logFileName } = stored ?? fresh;
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  // A new pane starts with the targets and interval the last one used.
  useEffect(() => {
    updateSettings('pingMonitorConfig', { targets, intervalMs });
  }, [targets, intervalMs, updateSettings]);

  /** Start the backend monitor; recording follows the tab's setting. */
  const startMonitor = useCallback(async (list: string[]) => {
    const r = await startPingMonitor(paneId, list, intervalMs, loggingPath);
    if (r.error) setError(r.error);
    else if (r.loggingDenied) setError(t('panes.pingMonitor.loggingDirDenied'));
  }, [paneId, intervalMs, loggingPath, t]);

  const handleStart = useCallback(async () => {
    if (targets.length === 0) {
      setError(t('panes.pingMonitor.errorNoTargets'));
      return;
    }
    setError(null);
    await startMonitor(targets);
  }, [targets, startMonitor, t]);

  const handleStop = useCallback(async () => {
    const e = await stopPingMonitor(paneId);
    if (e) setError(e);
  }, [paneId]);

  /** Apply a new target list at once — while running the backend picks it up on the next round. */
  const applyTargets = useCallback(async (next: string[]) => {
    const e = await setPingTargets(paneId, next);
    if (e) setError(e);
  }, [paneId]);

  const addFromText = useCallback((text: string) => {
    const added = parseTargets(text);
    if (added.length === 0) return;
    setError(null);
    void applyTargets(addTargets(targets, added));
  }, [targets, applyTargets]);

  const handleDraftKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    addFromText(draft);
    setDraft('');
  };

  // A one-line input would flatten a pasted list into one long word, so take
  // several targets straight from the clipboard.
  const handleDraftPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/[\s,]/.test(text.trim())) return;
    e.preventDefault();
    addFromText(draft + ' ' + text);
    setDraft('');
  };

  const handleInterval = useCallback(async (ms: number) => {
    const e = await setPingInterval(paneId, ms);
    if (e) setError(e);
  }, [paneId]);

  // The backend decides about the CSV file when monitoring starts, so turning
  // it on or off while running restarts the monitor (a new file each time).
  const handleToggleLog = useCallback(async () => {
    if (!loggingPath) {
      onOpenLogSettings?.();
      return;
    }
    patch(paneId, { logging: !logging, logFileName: null });
    setError(null);
    if (!running) return;
    const e = await stopPingMonitor(paneId);
    if (e) {
      setError(e);
      return;
    }
    await startMonitor(targets);
  }, [loggingPath, onOpenLogSettings, logging, running, paneId, patch, startMonitor, targets]);

  const statusLabel = (state: RowState) => {
    switch (state) {
      case 'ok': return t('panes.pingMonitor.statusOk');
      case 'fail': return t('panes.pingMonitor.statusFail');
      case 'dns': return t('panes.pingMonitor.statusDns');
      case 'waiting': return t('panes.pingMonitor.statusWaiting');
      default: return '—';
    }
  };

  const recordLabel = logging && running
    ? (logFileName ? t('panes.pingMonitor.recordingFile', { file: logFileName }) : t('panes.pingMonitor.recording'))
    : t('panes.pingMonitor.recordCsv');

  return (
    <div className={`ping-monitor-pane${active ? ' active' : ''}`} data-pane-id={paneId}>
      <div className="ping-monitor-toolbar">
        <span className="ping-monitor-toolbar-title">{t('panes.pingMonitor.title')}</span>
        <span className="pt-label">{t('panes.pingMonitor.interval')}</span>
        <Segmented
          options={INTERVAL_OPTIONS}
          value={intervalMs}
          onChange={handleInterval}
          ariaLabel={t('panes.pingMonitor.interval')}
        />
        <button
          type="button"
          className={`ping-monitor-record${logging ? ' on' : ''}`}
          aria-pressed={logging}
          onClick={handleToggleLog}
          title={loggingPath ? (logFileName && logging ? logFileName : loggingPath) : t('panes.pingMonitor.setLogFolder')}
        >
          <span className="ping-monitor-record-dot" />
          {recordLabel}
        </button>
        <span className="ping-monitor-toolbar-spacer" />
        <RunStatus
          tone={running ? 'running' : 'stopped'}
          label={running ? t('panes.pingMonitor.running') : t('panes.pingMonitor.stopped')}
        />
        <RunButton
          running={running}
          startLabel={t('panes.pingMonitor.start')}
          stopLabel={t('panes.pingMonitor.stop')}
          onStart={handleStart}
          onStop={handleStop}
        />
      </div>

      {error && (
        <div className="ping-monitor-error" role="alert">
          <span>{error}</span>
          <button type="button" className="ping-monitor-error-close" onClick={() => setError(null)} aria-label={t('common.close')}><CloseIcon /></button>
        </div>
      )}

      <div className="ping-monitor-results">
        <table className="ping-monitor-table">
          <thead>
            <tr>
              <th>{t('panes.pingMonitor.thTarget')}</th>
              <th>{t('panes.pingMonitor.thStatus')}</th>
              <th>{t('panes.pingMonitor.thHistory', { count: MAX_HISTORY })}</th>
              <th className="num">{t('panes.pingMonitor.thRtt')}</th>
              <th className="num">{t('panes.pingMonitor.thLoss')}</th>
              <th className="num">{t('panes.pingMonitor.thAvg')}</th>
              <th className="num">{t('panes.pingMonitor.thTtl')}</th>
              <th>{t('panes.pingMonitor.thLastCheck')}</th>
              <th aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {targets.map((target) => {
              const result = latestResults.get(target);
              const state = rowState(result, running);
              // A name that does not resolve was never pinged: no loss to report.
              const sum = state === 'dns' ? summarize(undefined) : summarize(history.get(target));
              return (
                <tr key={target} className={`ping-monitor-row ${state}`}>
                  <td className="ping-monitor-target">{target}</td>
                  <td>
                    <span className={`ping-monitor-state ${state}`}>
                      <span className="ping-monitor-state-dot" />
                      {statusLabel(state)}
                    </span>
                  </td>
                  <td>{result?.status === 'dns' ? '—' : <BarSparkline values={sum.bars} slots={MAX_HISTORY} />}</td>
                  <td className="num">{result?.rtt != null ? `${result.rtt} ms` : '—'}</td>
                  <td className={`num${sum.lossPct ? ' ping-monitor-loss' : ''}`}>{sum.lossPct === null ? '—' : `${sum.lossPct}%`}</td>
                  <td className="num">{sum.avgRtt === null ? '—' : `${sum.avgRtt} ms`}</td>
                  <td className="num">{result?.ttl ?? '—'}</td>
                  <td className="ping-monitor-time">{result ? timeOfDay(result.timestamp) : '—'}</td>
                  <td>
                    <button
                      type="button"
                      className="ping-monitor-remove"
                      onClick={() => void applyTargets(targets.filter((x) => x !== target))}
                      title={t('panes.pingMonitor.remove')}
                      aria-label={t('panes.pingMonitor.removeTarget', { target })}
                    >
                      <CloseIcon />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={9}>
                <input
                  type="text"
                  className="ping-monitor-add"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleDraftKeyDown}
                  onPaste={handleDraftPaste}
                  placeholder={t('panes.pingMonitor.addPlaceholder')}
                  aria-label={t('panes.pingMonitor.addAria')}
                  spellCheck={false}
                />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
