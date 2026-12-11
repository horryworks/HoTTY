/** Marks a drag as carrying a tab id; panes and edge bars accept only these. */
export const SESSION_DRAG_TYPE = 'application/x-hotty-session';

/**
 * Starts dragging a tab (from a dock row or a pane header). The panes drop it
 * with `moveSessionToPane`.
 */
export function beginSessionDrag(dataTransfer: DataTransfer, sessionId: string): void {
  dataTransfer.effectAllowed = 'move';
  dataTransfer.setData(SESSION_DRAG_TYPE, sessionId);
  dataTransfer.setData('text/plain', sessionId);
}
