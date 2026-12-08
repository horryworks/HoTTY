/**
 * Adds a backend prompt to a queue of prompts waiting for an answer. A prompt
 * for a session that already has one waiting replaces it in place, because the
 * backend only holds the newest question per session.
 */
export function enqueuePrompt<T extends { sessionId: string }>(queue: T[], p: T): T[] {
  const at = queue.findIndex((item) => item.sessionId === p.sessionId);
  if (at === -1) return [...queue, p];
  const next = queue.slice();
  next[at] = p;
  return next;
}
