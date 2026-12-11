import type { SessionRecord } from '../../hooks/useSessionManager';
import { useSettingsStore } from '../../stores/settingsStore';
import { TerminalXtermHost } from './TerminalXtermHost';
import { TerminalScrollbar } from './TerminalScrollbar';
import './Terminal.css';

interface TerminalViewProps {
  session: SessionRecord;
  active: boolean;
  onPasteRequest?: (sessionId: string) => void;
}

/**
 * Two-rail terminal layout:
 *
 *   [ xterm host (text + canvas) ][ scrollbar rail 10px ]
 *
 * The scrollbar is an absolutely-positioned child of `.terminal-view`, so it
 * stays anchored to the pane's right edge regardless of the host's horizontal
 * scroll position, and never overlaps the text.
 */
export function TerminalView({ session, active, onPasteRequest }: TerminalViewProps) {
  const rightClickPaste = useSettingsStore((s) => s.rightClickPaste);

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!rightClickPaste) return;
    e.preventDefault();
    onPasteRequest?.(session.id);
  };

  return (
    <div
      className={`terminal-view${active ? ' active' : ''}`}
      onContextMenu={handleContextMenu}
    >
      <TerminalXtermHost session={session} active={active} />
      <TerminalScrollbar term={session.term} />
    </div>
  );
}
