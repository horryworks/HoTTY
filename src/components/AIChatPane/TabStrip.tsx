import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatTab } from '../../hooks/useAiChat';
import { useTabKeyboardNav } from '../../hooks/useTabKeyboardNav';
import { ScrollStrip } from '../ScrollStrip/ScrollStrip';
import { DockMenu } from '../Dock/DockMenu';
import { conversationColorIndex, conversationColorVar } from '../../utils/conversationColor';
import './TabStrip.css';

interface TabStripProps {
    tabs: ChatTab[];
    activeTabId: string;
    onSelect: (tabId: string) => void;
    onClose: (tabId: string) => void;
    onAdd: () => void;
    /** Tabs with an in-flight AI response — shown with a spinner so a background
     *  conversation streaming in parallel is visible without switching to it. */
    streamingTabIds?: ReadonlySet<string>;
    /** Clear a conversation (right-click menu). Omitted → no Clear item. */
    onClear?: (tabId: string) => void;
    /** Whether a conversation has anything to clear. */
    canClear?: (tabId: string) => boolean;
}

export const TabStrip: React.FC<TabStripProps> = ({ tabs, activeTabId, onSelect, onClose, onAdd, streamingTabIds, onClear, canClear }) => {
    const { t } = useTranslation();
    const activeTabRef = useRef<HTMLDivElement | null>(null);
    // Right-click menu: which tab it is for, and that tab's element to sit under.
    const [menuTabId, setMenuTabId] = useState<string | null>(null);
    const menuAnchorRef = useRef<HTMLElement | null>(null);
    const { onKeyDown } = useTabKeyboardNav({
        ids: tabs.map((tab) => tab.id),
        activeId: activeTabId,
        onSelect,
    });

    return (
        <div className="ai-chat-tab-strip" role="tablist" aria-label={t('aiChat.tabStrip.ariaLabel')}>
            <ScrollStrip
                className="ai-chat-tab-strip-list"
                tabIndex={0}
                onKeyDown={onKeyDown}
                // Keep the selected tab visible: it can be scrolled out of
                // sight after an arrow-key move, or when a background
                // conversation is switched to from elsewhere.
                activeChildRef={activeTabRef}
                revealKey={activeTabId}
            >
                {tabs.map((tab) => {
                    const active = tab.id === activeTabId;
                    const streaming = streamingTabIds?.has(tab.id) ?? false;
                    // Empty title (unlinked/unnamed tab) => localized "Tab N" fallback.
                    const displayTitle = tab.title || t('aiChat.tabStrip.tabN', { n: tab.ordinal });
                    // Per-conversation color (matches its watched terminal tabs & chips).
                    const convColor = conversationColorVar(conversationColorIndex(tab.ordinal));
                    return (
                        <div
                            key={tab.id}
                            ref={active ? activeTabRef : undefined}
                            role="tab"
                            aria-selected={active}
                            aria-busy={streaming}
                            tabIndex={active ? 0 : -1}
                            className={`ai-chat-tab${active ? ' active' : ''}${streaming ? ' streaming' : ''}`}
                            style={{ '--conv-color': convColor } as React.CSSProperties}
                            onClick={() => onSelect(tab.id)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                menuAnchorRef.current = e.currentTarget;
                                setMenuTabId(tab.id);
                            }}
                            onKeyDown={(e) => {
                                // Keys pressed on the close button bubble up here;
                                // leave them to the button, or Enter selects the
                                // tab instead of closing it.
                                if (e.target !== e.currentTarget) return;
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onSelect(tab.id);
                                }
                            }}
                            title={streaming ? t('aiChat.tabStrip.tabStreaming', { title: displayTitle }) : displayTitle}
                        >
                            {streaming
                                ? <span className="ai-chat-tab-spinner" aria-hidden="true" />
                                : <span className="ai-chat-tab-dot" aria-hidden="true" />}
                            <span className="ai-chat-tab-title">{displayTitle}</span>
                            {/* Always closeable. Closing the last tab closes the whole
                                pane (handled by the parent's onClose). */}
                            <button
                                type="button"
                                className="ai-chat-tab-close"
                                aria-label={t('aiChat.tabStrip.closeTab', { title: displayTitle })}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onClose(tab.id);
                                }}
                            >
                                ×
                            </button>
                        </div>
                    );
                })}
                {/* The + sits immediately to the right of the last tab (left-aligned)
                    and scrolls with the list. */}
                <button
                    type="button"
                    className="ai-chat-tab-add"
                    aria-label={t('aiChat.tabStrip.addTab')}
                    title={t('aiChat.tabStrip.addTab')}
                    onClick={onAdd}
                >
                    +
                </button>
            </ScrollStrip>
            <DockMenu
                open={menuTabId !== null}
                onClose={() => setMenuTabId(null)}
                anchorRef={menuAnchorRef}
                placement="down"
                aria-label={t('aiChat.tabStrip.ariaLabel')}
            >
                {menuTabId !== null && onClear && (
                    <button
                        type="button"
                        role="menuitem"
                        className="dock-menu-item"
                        disabled={canClear ? !canClear(menuTabId) : false}
                        onClick={() => { const id = menuTabId; setMenuTabId(null); onClear(id); }}
                    >
                        {t('aiChat.pane.clearConversation')}
                    </button>
                )}
                {menuTabId !== null && (
                    <button
                        type="button"
                        role="menuitem"
                        className="dock-menu-item"
                        onClick={() => { const id = menuTabId; setMenuTabId(null); onClose(id); }}
                    >
                        {t('aiChat.tabStrip.closeMenuItem')}
                    </button>
                )}
            </DockMenu>
        </div>
    );
};
