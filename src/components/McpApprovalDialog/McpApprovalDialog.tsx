import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../Dialog/Dialog';
import type { McpApproval } from '../../utils/mcpTools';
import { ARM_DELAY_MS } from '../../hooks/useArmDelay';
import '../ConfirmModal/ConfirmModal.css';
import './McpApprovalDialog.css';

/**
 * How long Allow stays disabled after a request appears. Two requests can be
 * queued at once; without this, the second click of a double-click on the
 * first one's Allow would land on the next request's Allow, unread.
 */
export const ALLOW_ARM_DELAY_MS = ARM_DELAY_MS;

/** Runs of spaces at least this long are shown as a count. */
const LONG_GAP = /( {8,})/;

/**
 * The command with each long run of spaces shown as its length. Left as they are,
 * hundreds of spaces would push the end of the command below the visible part.
 */
function showGaps(detail: string, label: (n: number) => string): React.ReactNode {
    return detail.split(LONG_GAP).map((part, i) =>
        i % 2 === 1 ? <span key={i} className="mcp-approval-gap">{label(part.length)}</span> : part,
    );
}

interface McpApprovalDialogProps {
    approval: McpApproval;
    onAnswer: (ok: boolean) => void;
}

/**
 * Asks before an MCP client (Claude Desktop) does anything that reaches a
 * device: a command, a key, a connect, a disconnect (ADR-028). Refuse holds
 * focus, so a reflexive Enter never sends anything. The title names the app
 * that asked, so two connected apps cannot be mistaken for each other.
 * Render it with `key` set to the request id, so every request starts disarmed.
 */
export const McpApprovalDialog: React.FC<McpApprovalDialogProps> = ({ approval, onAnswer }) => {
    const { t } = useTranslation();
    const refuseRef = useRef<HTMLButtonElement>(null);
    const [armed, setArmed] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => setArmed(true), ALLOW_ARM_DELAY_MS);
        return () => clearTimeout(timer);
    }, []);

    useEffect(() => {
        refuseRef.current?.focus();
    }, [approval]);

    const { kind, target, pane, detail, verdict, lastLine, client, purpose } = approval;

    return (
        <Dialog
            open
            onClose={() => onAnswer(false)}
            title={t(`dialogs.mcp.title.${kind}`, { client: client ?? 'MCP' })}
            tone="warning"
            width={480}
            className="mcp-approval"
            showClose={false}
            footer={
                <>
                    <button className="confirm-btn secondary" onClick={() => onAnswer(false)} ref={refuseRef}>
                        {t('dialogs.mcp.refuse')}
                    </button>
                    <button className="confirm-btn danger" onClick={() => onAnswer(true)} disabled={!armed}>
                        {t(`dialogs.mcp.allow.${kind}`)}
                    </button>
                </>
            }
        >
            <div className="mcp-approval-target">
                {pane !== null && <span className="mcp-approval-pane">{pane}</span>}
                <span>{target}</span>
            </div>
            {purpose && (
                <div className="mcp-approval-purpose">
                    <span className="mcp-approval-label">{t('dialogs.mcp.purpose', { client: client ?? 'MCP' })}</span>
                    <span>{purpose}</span>
                </div>
            )}
            <pre className="mcp-approval-detail">{showGaps(detail, (n) => t('dialogs.mcp.longGap', { n }))}</pre>
            {verdict && (
                <div className={`mcp-approval-verdict ${verdict.safe ? 'safe' : 'unsure'}`} title={verdict.reason}>
                    {t(verdict.safe ? 'dialogs.mcp.verdictSafe' : 'dialogs.mcp.verdictUnsure')}
                </div>
            )}
            {lastLine && (
                <div className="mcp-approval-screen">
                    <span className="mcp-approval-label">{t('dialogs.mcp.screen')}</span>
                    <code>{lastLine}</code>
                </div>
            )}
        </Dialog>
    );
};
