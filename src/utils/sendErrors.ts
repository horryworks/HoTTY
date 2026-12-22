import i18n from '../i18n';
import { useErrorNotificationStore } from '../stores/errorNotificationStore';

/** `SessionError::Unencodable` in session_service.rs. */
const UNENCODABLE_RE = /^not sent: the text has a character that (\S+) cannot represent$/;

/**
 * Tell the user when input was refused because the session's encoding cannot
 * carry it: nothing reached the terminal, so nothing else would show it. Other
 * failures stay quiet, as the tab's own state already says the session is gone.
 */
export function notifySendRefused(err: unknown): void {
  const encoding = UNENCODABLE_RE.exec(err instanceof Error ? err.message : String(err))?.[1];
  if (!encoding) return;
  useErrorNotificationStore.getState().push('Terminal', i18n.t('notifications.errors.unencodable', { encoding }));
}
