import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { Dialog } from '../Dialog/Dialog';
import { tauriService } from '../../services/tauriService';
import { logError } from '../../utils/logger';
import type { IapVmStartPromptPayload } from '../../types/appTypes';
import { enqueuePrompt } from '../../utils/promptQueue';
import { useArmDelay } from '../../hooks/useArmDelay';
import './IapVmStartModal.css';
import i18n from '../../i18n';

export function IapVmStartModal() {
  const { t } = useTranslation();
  // Queued for the same reason as the host-key prompt: two IAP connects can
  // each ask to start a stopped VM, and the second must not hide the first.
  const [queue, setQueue] = useState<IapVmStartPromptPayload[]>([]);
  const prompt = queue[0] ?? null;
  const [busy, setBusy] = useState(false);
  // Same guard as the host-key prompt: a double-click or a repeated Enter must
  // not start the next VM in the queue, unread.
  const armed = useArmDelay(prompt);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (prompt) cancelRef.current?.focus();
  }, [prompt]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    tauriService
      .onIapVmStartPrompt((p) => setQueue((q) => enqueuePrompt(q, p)))
      .then((fn) => {
        unlisten = fn;
      })
      .catch((e) => {
        logError('IAP', i18n.t('notifications.errors.iapVmPromptListen'), e);
      });
    return () => {
      unlisten?.();
    };
  }, []);

  const respond = useCallback(
    async (approved: boolean) => {
      if (!prompt || busy) return;
      setBusy(true);
      try {
        await tauriService.gceIapRespondVmStart(prompt.sessionId, approved);
      } catch (e) {
        logError('IAP', i18n.t('notifications.errors.iapVmPromptRespond'), e);
      } finally {
        setBusy(false);
        // Only the answered prompt: one that arrived during the await stays.
        setQueue((q) => q.filter((item) => item !== prompt));
      }
    },
    [prompt, busy],
  );

  // Escape declines: starting a VM costs money, so the dismissive answer must
  // be the one that does nothing.
  const declineOnEscape = useCallback(() => {
    void respond(false);
  }, [respond]);
  if (!prompt) return null;

  return (
    <Dialog
      open
      // Escape and the close button both decline. Starting someone's VM is a
      // billable side effect, so dismissal has to mean "no", not "go ahead".
      onClose={declineOnEscape}
      title={t('dialogs.iapVmStart.title')}
      width={460}
      showClose={false}
      footer={
        <>
          <button
            type="button"
            className="iap-vm-start-btn-secondary"
            disabled={busy}
            ref={cancelRef}
            onClick={() => respond(false)}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="iap-vm-start-btn-primary"
            disabled={busy || !armed}
            onClick={() => respond(true)}
          >
            {t('dialogs.iapVmStart.startVm')}
          </button>
        </>
      }
    >
          <p className="iap-vm-start-message">
            <Trans
              i18nKey="dialogs.iapVmStart.message"
              values={{ status: prompt.currentStatus }}
              components={[<strong key="status" />]}
            />
          </p>
          <div className="iap-vm-start-row">
            <span className="iap-vm-start-label">{t('dialogs.iapVmStart.instance')}</span>
            <span className="iap-vm-start-value">{prompt.instance}</span>
          </div>
          <div className="iap-vm-start-row">
            <span className="iap-vm-start-label">{t('dialogs.iapVmStart.project')}</span>
            <span className="iap-vm-start-value">{prompt.project}</span>
          </div>
          <div className="iap-vm-start-row">
            <span className="iap-vm-start-label">{t('dialogs.iapVmStart.zone')}</span>
            <span className="iap-vm-start-value">{prompt.zone}</span>
          </div>
    </Dialog>
  );
}
