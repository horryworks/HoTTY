import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tauriService } from '../../services/tauriService';
import { recallPaneMemory, useRememberPane } from '../../hooks/usePaneMemory';
import { StartButton } from '../PaneTools/PaneTools';
import type { WhoisReport } from '../../types/appTypes';
import { dayOf, parseWhoisError } from './whoisFormat';
import './WhoisPane.css';

interface WhoisPaneProps {
  paneId: string;
  active: boolean;
}

/** How a lookup ended: a report, or the backend's error code. */
type Outcome = { report: WhoisReport } | { error: string };

function runLookup(query: string): Promise<Outcome> {
  return tauriService.whoisLookup(query).then(
    (report) => ({ report }),
    (e: unknown) => ({ error: String(e) }),
  );
}

export function WhoisPane({ paneId, active }: WhoisPaneProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => recallPaneMemory(paneId, 'draft', ''));
  const [outcome, setOutcome] = useState<Outcome | null>(() => recallPaneMemory(paneId, 'outcome', null));
  // The running lookup itself is remembered, so a pane hidden halfway through
  // still gets its answer when it is shown again.
  const [pending, setPending] = useState<Promise<Outcome> | null>(() => recallPaneMemory(paneId, 'pending', null));
  useRememberPane(paneId, { draft, outcome, pending });

  // Ready to type as soon as the pane is the active one, like a terminal. Only
  // while the box is empty, so coming back to an answer moves nothing.
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (active && inputRef.current?.value === '') inputRef.current.focus();
  }, [active]);

  useEffect(() => {
    if (!pending) return;
    let current = true;
    void pending.then((o) => {
      if (!current) return;
      setOutcome(o);
      setPending(null);
    });
    return () => { current = false; };
  }, [pending]);

  const search = (query: string) => {
    if (!query.trim() || pending) return;
    setDraft(query);
    setOutcome(null);
    setPending(runLookup(query));
  };

  const errorText = (code: string) => {
    const { kind, server } = parseWhoisError(code);
    switch (kind) {
      case 'invalid_query': return t('panes.whois.errorInvalid');
      case 'unknown_tld': return t('panes.whois.errorUnknownTld');
      case 'unreachable': return t('panes.whois.errorUnreachable', { server });
      case 'port43': return t('panes.whois.errorPort43', { server });
      case 'rate_limited': return t('panes.whois.errorRateLimited', { server });
      case 'bad_reply': return t('panes.whois.errorBadReply', { server });
      default: return code;
    }
  };

  return (
    <div className={`whois-pane${active ? ' active' : ''}`} data-pane-id={paneId}>
      <form
        className="whois-toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          search(draft);
        }}
      >
        <span className="whois-toolbar-title">{t('panes.whois.title')}</span>
        <input
          ref={inputRef}
          type="text"
          className="whois-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t('panes.whois.placeholder')}
          aria-label={t('panes.whois.queryAria')}
          spellCheck={false}
          autoComplete="off"
        />
        <StartButton
          submit
          label={pending ? t('panes.whois.searching') : t('panes.whois.search')}
          disabled={!!pending || !draft.trim()}
        />
      </form>

      <div className="whois-body">
        {outcome && 'error' in outcome && (
          <p className="whois-message error" role="alert">{errorText(outcome.error)}</p>
        )}
        {outcome && 'report' in outcome && <Report report={outcome.report} onSearch={search} />}
      </div>
    </div>
  );
}

function Report({ report: r, onSearch }: { report: WhoisReport; onSearch: (query: string) => void }) {
  const { t } = useTranslation();

  if (r.special) {
    return (
      <>
        <h3 className="whois-query">{r.query}</h3>
        <p className="whois-message">{t(`panes.whois.special.${r.special}`)}</p>
      </>
    );
  }

  const holder = r.holder ?? (r.holderHidden ? t('panes.whois.holderHidden') : null);
  const range = [r.range, r.cidrs.join(', ')].filter(Boolean).join('  ·  ');
  const text: Array<[string, string | null]> = [
    [t('panes.whois.registrar'), r.registrar],
    [t('panes.whois.network'), r.network === r.holder ? null : r.network],
    [t('panes.whois.range'), range || null],
    [t('panes.whois.country'), r.country],
  ];
  const dates: Array<[string, string | null]> = [
    [t('panes.whois.created'), dayOf(r.created)],
    [t('panes.whois.expires'), dayOf(r.expires)],
    [t('panes.whois.updated'), dayOf(r.updated)],
    [t('panes.whois.state'), r.states.join(', ') || null],
  ];
  const row = ([label, value]: [string, string | null]) =>
    value && <Row key={label} label={label}>{value}</Row>;
  // A registry with a layout of its own: its text is the whole answer.
  const unread = r.found && !r.holder && !r.registrar && r.nameServers.length === 0 && r.abuse.length === 0;

  return (
    <>
      <h3 className="whois-query">{r.query}</h3>
      {!r.found && <p className="whois-message">{t('panes.whois.notFound')}</p>}
      {r.found && (
        <dl className="whois-fields">
          {holder && (
            <Row label={t('panes.whois.holder')}>
              <span className={r.holder ? 'whois-holder' : 'whois-muted'}>{holder}</span>
            </Row>
          )}
          {!unread && (
            <Row label={t('panes.whois.abuse')}>
              {r.abuse.length > 0
                ? r.abuse.map((v) => <Copyable key={v} value={v} />)
                : <span className="whois-muted">{t('panes.whois.notListed')}</span>}
            </Row>
          )}
          {r.contacts.length > 0 && (
            <Row label={t('panes.whois.contact')}>
              {r.contacts.map((v) => <Copyable key={v} value={v} />)}
            </Row>
          )}
          {text.map(row)}
          {r.kind === 'ip' && (
            <Row label={t('panes.whois.originAs')}>
              {!r.origin && <span className="whois-muted">{t('panes.whois.originFailed')}</span>}
              {r.origin?.asns.length === 0 && <span className="whois-muted">{t('panes.whois.originNone')}</span>}
              {r.origin?.asns.map((a) => (
                <span key={a.asn} className="whois-line">
                  <button type="button" className="whois-link" onClick={() => onSearch(`AS${a.asn}`)}>AS{a.asn}</button>
                  {a.name}
                  {r.origin?.prefix && <span className="whois-muted">{r.origin.prefix}</span>}
                </span>
              ))}
            </Row>
          )}
          {dates.map(row)}
          {r.nameServers.length > 0 && (
            <Row label={t('panes.whois.nameServers')}>
              {r.nameServers.map((n) => <span key={n} className="whois-line">{n}</span>)}
            </Row>
          )}
          {r.source && <Row label={t('panes.whois.source')}>{r.source}</Row>}
        </dl>
      )}
      {r.raw.map((reply) => (
        <details key={reply.source} className="whois-raw" open={unread}>
          <summary>{t('panes.whois.raw', { source: reply.source })}</summary>
          <pre>{reply.text}</pre>
        </details>
      ))}
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="whois-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Copyable({ value }: { value: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <span className="whois-line">
      {value}
      <button
        type="button"
        className="whois-copy"
        aria-label={t('panes.whois.copyValue', { value })}
        onClick={() => {
          tauriService.writeClipboard(value).then(() => setCopied(true), () => {});
        }}
      >
        {copied ? t('common.copied') : t('common.copy')}
      </button>
    </span>
  );
}
