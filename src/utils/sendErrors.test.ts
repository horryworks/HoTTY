import { beforeEach, describe, expect, it } from 'vitest';
import '../i18n';
import { notifySendRefused } from './sendErrors';
import { useErrorNotificationStore } from '../stores/errorNotificationStore';

const messages = () => useErrorNotificationStore.getState().notifications.map((n) => n.message);

beforeEach(() => useErrorNotificationStore.getState().clear());

describe('notifySendRefused', () => {
  it('names the encoding that cannot carry the text', () => {
    notifySendRefused('not sent: the text has a character that Shift_JIS cannot represent');
    expect(messages()).toEqual([expect.stringContaining('Shift_JIS')]);
    expect(messages()[0]).not.toContain('{{');
  });

  it('stays quiet for a session that is gone', () => {
    notifySendRefused('session not found');
    notifySendRefused(new Error('writer channel closed'));
    expect(messages()).toEqual([]);
  });
});
