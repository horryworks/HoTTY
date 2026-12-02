import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { GridLayout } from './components/GridLayout/GridLayout';
import { Sidebar } from './components/Sidebar/Sidebar';
import { sidebarPaneId } from './components/Sidebar/sidebarHelpers';
import { Dock } from './components/Dock/Dock';
import { PaneBadge } from './components/PaneBadge/PaneBadge';
import { buildTabItems, type ConversationSummary } from './components/TabBar/tabBarHelpers';
import { TerminalPaneHeader } from './components/TerminalPaneHeader/TerminalPaneHeader';
import { PaneHeader } from './components/PaneHeader/PaneHeader';
import { conversationColorIndex } from './utils/conversationColor';
import { TerminalView } from './components/Terminal/Terminal';
import { ConnectingOverlay } from './components/ConnectingOverlay/ConnectingOverlay';
// --- Lazily loaded panes and modals -----------------------------------------
// None of these are on the first-paint path: a feature pane only mounts once
// the user creates it, and a modal only once it is opened. Splitting them out
// keeps ~300 KB of minified JS and ~110 KB of CSS out of the startup parse.
//
// KEEP these as dynamic import()s. A static `import type` for their prop types
// is fine — `verbatimModuleSyntax: true` erases it entirely — but a plain
// `import { X, type Y }` would keep the VALUE import alive and silently defeat
// the split. That is why the two type imports below are separate statements.
const LogViewerPane = lazy(() => import('./components/LogViewerPane/LogViewerPane').then((m) => ({ default: m.LogViewerPane })));
const PingMonitorPane = lazy(() => import('./components/PingMonitorPane/PingMonitorPane').then((m) => ({ default: m.PingMonitorPane })));
const InterfaceTrafficPane = lazy(() => import('./components/InterfaceTrafficPane/InterfaceTrafficPane').then((m) => ({ default: m.InterfaceTrafficPane })));
const FileServerPane = lazy(() => import('./components/FileServerPane/FileServerPane').then((m) => ({ default: m.FileServerPane })));
const WebBrowserPane = lazy(() => import('./components/WebBrowserPane/WebBrowserPane').then((m) => ({ default: m.WebBrowserPane })));
const AIChatPane = lazy(() => import('./components/AIChatPane/AIChatPane').then((m) => ({ default: m.AIChatPane })));
const SessionDialog = lazy(() => import('./components/SessionDialog/SessionDialog').then((m) => ({ default: m.SessionDialog })));
const SaveToHostTreeDialog = lazy(() => import('./components/SaveToHostTreeDialog/SaveToHostTreeDialog').then((m) => ({ default: m.SaveToHostTreeDialog })));
const SettingsModal = lazy(() => import('./components/SettingsModal/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const CustomThemeCreator = lazy(() => import('./components/CustomThemeCreator/CustomThemeCreator').then((m) => ({ default: m.CustomThemeCreator })));
const HelpModal = lazy(() => import('./components/HelpModal/HelpModal').then((m) => ({ default: m.HelpModal })));
import type { ConnectSubmitPayload } from './components/SessionDialog/SessionDialog';
import type { SettingsTab } from './components/SettingsModal/SettingsModal';
// SshHostKeyModal / IapVmStartModal stay EAGER: they take no props and register
// their tauriService prompt listeners in a mount effect, so deferring them would
// mean the listener is never attached (they are always rendered, never gated).
// PasteConfirmationModal / AiConsentModal stay eager too — ~2 KB each and on the
// Ctrl+V hot path, where a one-frame delay would be felt.
import { SshHostKeyModal } from './components/SshHostKeyModal/SshHostKeyModal';
import { IapVmStartModal } from './components/IapVmStartModal/IapVmStartModal';
import { PasteConfirmationModal } from './components/PasteConfirmationModal/PasteConfirmationModal';
import { AiConsentModal } from './components/AiConsentModal/AiConsentModal';
import { ConfirmModal } from './components/ConfirmModal/ConfirmModal';
import { UpdateNotification } from './components/UpdateNotification/UpdateNotification';
import { ErrorNotification } from './components/ErrorNotification/ErrorNotification';
import { ErrorBoundary } from './components/ErrorBoundary/ErrorBoundary';
import { tauriService } from './services/tauriService';
import { useSessionManager, type SessionRecord } from './hooks/useSessionManager';
import { useHostManager, flattenHosts } from './hooks/useHostManager';
import { useMcpBridge, type McpAppApi } from './hooks/useMcpBridge';
import { McpApprovalDialog } from './components/McpApprovalDialog/McpApprovalDialog';
import { useNetboxSync } from './hooks/useNetboxSync';
import { useNetboxStartupSync } from './hooks/useNetboxStartupSync';
import { useAiAuthOwner } from './hooks/useAiAuthOwner';
import { useAiChat, getActiveTab } from './hooks/useAiChat';
import { useAiConsent } from './hooks/useAiConsent';
import { useAiOrchestrator } from './hooks/useAiOrchestrator';
import { useAiChatWindow } from './hooks/useAiChatWindow';
import { useAiWorkerSessions, configForAdopt } from './hooks/useAiWorkerSessions';
import type { AiWorkerSession } from './stores/aiWorkerSessionStore';
import { useSessionNameShare } from './hooks/useSessionNameShare';
import { connectDeclinedNote } from './components/AIChatPane/terminalOutputUtils';
import { usePaneStore, gridPaneIds, visiblePaneIdsInOrder, paneNumber, AI_WINDOW_PANE_ID } from './stores/paneStore';
import { useSidebarLayoutStore } from './stores/sidebarLayoutStore';
import { useTabActivity } from './hooks/useTabActivity';
import { initOverlayWatcher } from './stores/uiOverlayStore';
import { useWebBrowserBookmarkStore } from './stores/webBrowserBookmarkStore';
import { useWebBrowserZoomStore } from './stores/webBrowserZoomStore';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from './stores/settingsStore';
import { changeLanguage } from './i18n';
import { applyTheme } from './utils/applyTheme';
import { titleBarColors } from './utils/titleBarColors';
import { DEFAULT_THEMES, isBuiltInThemeId } from './themes/defaults';
import { useThemes } from './hooks/useThemes';
import { usePaneKeyboardNav } from './hooks/usePaneKeyboardNav';
import { useNewWindowShortcut } from './hooks/useNewWindowShortcut';
import { initSharedStoreSync } from './stores/sharedStoreSync';
import { IS_AI_CHAT_WINDOW, IS_TAURI, WINDOW_LABEL } from './utils/windowLabel';
import { AI_WINDOW_INITIAL_PANE } from './utils/aiWindowPane';
import { viewFromRecord } from './utils/sessionLookup';
import { disposePaneStreams } from './hooks/useChatStream';
import type { AiDialogRequest } from './utils/aiWindowHandover';
import { remoteSessionName } from './utils/sessionNameShare';
import type { LinkableSession, LocalShellChoice, NewSessionChoice, SessionDialogKind, SessionDialogPrefill, SessionDialogProtocolPick, SessionInfo } from './types/appTypes';
import { localShellPayload } from './utils/localShellPayload';
import { buildConfigFromHostNode, resolveEnablePassword, sendableEnablePassword } from './utils/hostConnectConfig';
import { useCredentialSets } from './hooks/useCredentialSets';
import { useErrorNotificationStore } from './stores/errorNotificationStore';
import { forgetPaneMemory } from './hooks/usePaneMemory';
import {
  makeFeaturePaneId,
  getPaneContentType,
  isFeaturePane,
  isWorkerSessionId,
  FEATURE_LABEL_KEYS,
  type FeaturePaneInfo,
  type FeaturePaneType,
} from './utils/paneTypes';
import './App.css';

/**
 * Mount-once latch for the lazily loaded modals.
 *
 * These modals render `null` while closed but must stay MOUNTED once opened.
 * SessionDialog alone keeps its typed host/port/username/password, the selected
 * host id, `treePanelWidth`, and `dialogSize`/`dialogPos` — the DRAGGED position
 * — in local state, and runs effects that are not gated on `isOpen` (the
 * sessions-watching effect that drives the connect handoff, and the IAP progress
 * listener). A plain `{open && <Modal/>}` would silently discard all of that on
 * every close.
 *
 * Latching defers the chunk fetch to first use while preserving the existing
 * "mounted, renders null when closed" contract exactly. Setting state during
 * render is React's sanctioned derive-from-props pattern and is already used in
 * SettingsModal for its `prevOpen` tracking.
 */
function useMountLatch(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted;
}

function App() {
  // Single per-window owner of the AI auth lifecycle (auto re-auth + event
  // mirroring into aiAuthStore). Panes and Settings only read the store.
  useAiAuthOwner();

  // One-time AI data-sharing consent gate. Constructed early because useAiChat
  // (below) and the AI orchestrator both need `ensureAiConsent`.
  const consent = useAiConsent();

  const [pasteReq, setPasteReq] = useState<{ sessionId: string; content: string } | null>(null);
  // An AI Chat window is born holding one pane (installed into the layout store
  // at module load by `aiWindowPane.ts`), so seed it here rather than creating
  // it after mount — otherwise the window's first frame is empty.
  const [featurePanes, setFeaturePanes] = useState<Map<string, FeaturePaneInfo>>(() =>
    AI_WINDOW_INITIAL_PANE
      ? new Map([[AI_WINDOW_INITIAL_PANE.id, AI_WINDOW_INITIAL_PANE]])
      : new Map(),
  );

  const handlePasteRequest = useCallback(async (sessionId: string) => {
    try {
      const content = await tauriService.readClipboard();
      if (!content) return;
      setPasteReq({ sessionId, content });
    } catch {
      /* ignore — clipboard read can fail on empty/unsupported content */
    }
  }, []);

  // Delegate so useSessionManager (constructed before the AI orchestrator) can
  // reach the orchestrator's session-removal cleanup. useSessionManager keeps
  // its own ref to onSessionRemoved and refreshes it every render, and removals
  // only happen well after mount — so a stable delegate forwarding to the
  // orchestrator (wired in an effect below) is sufficient.
  const handleSessionRemovedRef = useRef<(id: string) => void>(() => {});
  const onSessionRemoved = useCallback((id: string) => handleSessionRemovedRef.current(id), []);
  // Same delegate shape for Ctrl+Shift+E: the sender needs the host tree, which
  // is built after useSessionManager. Wired in an effect below.
  const sendEnablePasswordRef = useRef<(id: string) => void>(() => {});
  const onEnablePasswordRequest = useCallback((id: string) => sendEnablePasswordRef.current(id), []);
  const { sessions, openSession, adoptSession, closeSession, getSession, setSessionFixedSize } = useSessionManager({
    onPasteRequest: handlePasteRequest,
    onSessionRemoved,
    onEnablePasswordRequest,
  });
  // Fresh mirror of `sessions` for event handlers that read it post-render (the
  // fixed-size toggle). Synced in an effect (not during render) so it doesn't
  // trip the refs-during-render lint.
  const sessionsRef = useRef(sessions);
  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);

  // MCP bridge (ADR-028). The handlers it needs are defined further down, so
  // it reaches them through a delegate filled in by an effect after them.
  const mcpApiRef = useRef<McpAppApi | null>(null);
  const getMcpApi = useCallback((): McpAppApi => {
    if (!mcpApiRef.current) throw new Error('HoTTY is still starting; try again');
    return mcpApiRef.current;
  }, []);
  const mcp = useMcpBridge(getMcpApi);

  // Host tree — used to persist a live fixed-size toggle back onto the host entry
  // a session was opened from. This instance shares state with the SessionDialog's
  // (useHostManager is multi-instance-safe and syncs across windows).
  const hostManager = useHostManager();
  const netboxSync = useNetboxSync();
  const netboxSyncOnStartup = useSettingsStore((s) => s.netbox.syncOnStartup);

  // One NetBox sync per launch. The scheduling rules live in the hook — they
  // are subtler than they look.
  useNetboxStartupSync({
    isMainWindow: WINDOW_LABEL === 'main',
    ready: hostManager.ready,
    enabled: netboxSyncOnStartup,
    configured: netboxSync.configured,
    sync: () => { void netboxSync.sync('startup'); },
  });

  const layoutMode = usePaneStore((s) => s.layoutMode);
  const activePaneId = usePaneStore((s) => s.activePaneId);
  const setActivePaneId = usePaneStore((s) => s.setActivePaneId);
  const paneAllocations = usePaneStore((s) => s.paneAllocations);
  const sessionOrder = usePaneStore((s) => s.sessionOrder);
  const addSessionToStore = usePaneStore((s) => s.addSession);
  const removeSessionFromStore = usePaneStore((s) => s.removeSession);
  const reorderSessionInStore = usePaneStore((s) => s.reorderSession);
  const moveSessionToPane = usePaneStore((s) => s.moveSessionToPane);
  const unplaceSession = usePaneStore((s) => s.unplaceSession);
  const showLeftBar = useSidebarLayoutStore((s) => s.showLeftSidebar);
  const showRightBar = useSidebarLayoutStore((s) => s.showRightSidebar);
  const showTopBar = useSidebarLayoutStore((s) => s.showTopBar);
  const showBottomBar = useSidebarLayoutStore((s) => s.showBottomBar);

  // Publish this window's terminal names and take in the other windows', so a
  // popped-out AI Chat shows real names and can auto-rebind on reconnect. The
  // counter re-renders this component when another window's names arrive, so
  // the picker list below picks them up.
  const sharedNamesArrived = useSessionNameShare(sessions);

  // Ctrl+Tab / Ctrl+Shift+Tab cycle keyboard focus between visible panes.
  usePaneKeyboardNav();
  // Ctrl+Shift+N opens a new HoTTY window in the same process.
  useNewWindowShortcut();

  // Keep shared stores (settings, bookmarks) in sync across windows. Returns a
  // disposer so StrictMode's double-mount doesn't leak duplicate listeners.
  // No-op outside Tauri (tests).
  useEffect(() => {
    if (!IS_TAURI) return;
    return initSharedStoreSync();
  }, []);

  const { t } = useTranslation();

  // Host-tree ids whose entry has a privileged-mode password saved. Decides
  // whether a terminal header shows the send button; nothing is decrypted here.
  // Hosts on a credential set (ADR-027) take theirs from the set, so a change
  // to the sets must re-render this too.
  const credentialSets = useCredentialSets();
  const enableHostIds = new Set(
    flattenHosts(hostManager.tree)
      .filter((n) => sendableEnablePassword(n.entry, credentialSets) !== undefined)
      .map((n) => n.id),
  );

  // Send the saved enable password of the session's host, plus Enter. Reached
  // only by a deliberate key press or button click on that terminal; the value
  // is decrypted at that moment and goes nowhere but the session's input.
  const sendEnablePassword = useCallback(async (sessionId: string) => {
    const notify = useErrorNotificationStore.getState().push;
    const rec = sessionsRef.current.get(sessionId);
    const node = rec?.hostNodeId
      ? flattenHosts(hostManager.tree).find((n) => n.id === rec.hostNodeId)
      : undefined;
    const result = await resolveEnablePassword(sendableEnablePassword(node?.entry));
    if (result.kind === 'none') {
      notify('Terminal', t('notifications.enablePassword.notSaved'));
      return;
    }
    if (result.kind === 'failed') {
      notify('Terminal', t('notifications.enablePassword.decryptFailed'));
      return;
    }
    tauriService.sendInput(sessionId, `${result.value}\r`).catch(() => {
      /* surfaced via session-error, like ordinary typing */
    });
  }, [hostManager.tree, t]);
  useEffect(() => {
    sendEnablePasswordRef.current = (id) => { void sendEnablePassword(id); };
  }, [sendEnablePassword]);

  const language = useSettingsStore((s) => s.language);
  const themeId = useSettingsStore((s) => s.theme);
  const fontSize = useSettingsStore((s) => s.fontSize);
  // Subscribed (not a getState() snapshot) so a theme/background change re-renders
  // the AI Chat pane immediately instead of on the next unrelated App re-render.
  const terminalBackground = useSettingsStore((s) => s.terminalBackground);
  const fontFamily = useSettingsStore((s) => s.fontFamily);
  const dockPosition = useSettingsStore((s) => s.dockPosition);
  const enabledFeatures = useSettingsStore((s) => s.enabledFeatures);
  const updateSetting = useSettingsStore((s) => s.update);

  const aiPersonas = useSettingsStore((s) => s.aiPersonas);

  // Track last known terminal session for AI targeting
  const [lastTerminalSessionId, setLastTerminalSessionId] = useState<string | null>(null);

  // Briefly flash the pane bound to a session, used when the user clicks an AI
  // Chat tab so the linked terminal pane is visually identified.
  const [flashedSessionId, setFlashedSessionId] = useState<string | null>(null);
  const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashSessionPane = useCallback((sessionId: string) => {
    if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
    // Toggle off first so a re-click on the same tab restarts the animation.
    setFlashedSessionId(null);
    requestAnimationFrame(() => {
      setFlashedSessionId(sessionId);
      flashTimeoutRef.current = setTimeout(() => {
        setFlashedSessionId(null);
        flashTimeoutRef.current = null;
      }, 600);
    });
  }, []);
  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
    };
  }, []);

  // Watch the DOM for modal/dropdown overlays so the Web Browser pane can hide
  // its native (OS-composited) webview when something must render over it.
  useEffect(() => {
    initOverlayWatcher();
  }, []);

  const activePaneAllocation = paneAllocations[activePaneId];
  useEffect(() => {
    if (activePaneAllocation && !isFeaturePane(activePaneAllocation)) {
      // "Last-seen terminal" is genuinely retained state — it must PERSIST when
      // the active pane becomes a non-terminal feature pane, so it can't be
      // derived during render (there is nothing to derive from at that point).
      // (ESLint may flag this directive as unused — a false positive: the React
      // Compiler plugin reports its diagnostics in a pass the unused-directive
      // checker does not see. Removing it turns this line into a hard error.)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLastTerminalSessionId(activePaneAllocation);
    }
  }, [activePaneAllocation]);

  // Read-and-clear a session's backend watch buffer, handed to useAiChat for
  // chat sends that include the linked terminal's recent output.
  const takeWatchBuffer = useCallback(
    (sid: string) => tauriService.takeWatchBuffer(sid),
    [],
  );
  // …and a non-clearing read for a terminal whose buffer an AI command poll
  // currently owns (see useAiChat.sendMessage).
  const peekWatchBuffer = useCallback(
    (sid: string) => tauriService.getWatchBuffer(sid),
    [],
  );
  // "Is an AI command being polled on this terminal?" — answered by the
  // orchestrator, which is created after useAiChat and the worker hook, so both
  // reach it through this ref (filled in below).
  const isSessionBusyRef = useRef<(sid: string) => boolean>(() => false);

  /**
   * Register an AI Chat pane under a KNOWN id and give it a slot.
   *
   * Split out of `createAiChatPane` because two callers must bypass its
   * "feature enabled / one per window" gate: a dedicated AI Chat window, whose
   * entire reason to exist is that pane, and a conversation arriving from
   * another window, which MUST keep its original pane id — the backend chat
   * history is keyed `paneId::tabId`, so a fresh id would orphan every turn.
   *
   * Idempotent: re-registering an id already in the layout is a no-op, which
   * also makes StrictMode's double-mount harmless.
   */
  const registerAiChatPane = useCallback((id: string): string => {
    if (usePaneStore.getState().sessionOrder.includes(id)) return id;
    setFeaturePanes((prev) => {
      if (prev.has(id)) return prev;
      const next = new Map(prev);
      next.set(id, { id, type: 'ai-chat' });
      return next;
    });
    addSessionToStore(id);
    return id;
  }, [addSessionToStore]);

  /**
   * Swap this window's AI Chat pane for one arriving from another window.
   *
   * The incoming pane keeps its own id (backend history is keyed
   * `paneId::tabId`), so the pane a dedicated AI window opened with has to step
   * aside rather than be reused.
   */
  const replaceAiChatPane = useCallback((oldId: string, newId: string) => {
    if (oldId === newId) return;
    setFeaturePanes((prev) => {
      const next = new Map(prev);
      next.delete(oldId);
      next.set(newId, { id: newId, type: 'ai-chat' });
      return next;
    });
    removeSessionFromStore(oldId);
    addSessionToStore(newId);
  }, [addSessionToStore, removeSessionFromStore]);

  /**
   * Drop an AI Chat pane from this window after its conversations moved
   * elsewhere. Unlike closing the pane, this must NOT free the backend chat
   * history — the other window is still talking to it.
   */
  const removeAiChatPane = useCallback((paneId: string) => {
    setFeaturePanes((prev) => {
      if (!prev.has(paneId)) return prev;
      const next = new Map(prev);
      next.delete(paneId);
      return next;
    });
    removeSessionFromStore(paneId);
  }, [removeSessionFromStore]);

  const createAiChatPane = useCallback((): string | undefined => {
    if (!useSettingsStore.getState().enabledFeatures['ai-chat']) return undefined;
    // Only allow one AI chat pane at a time
    const existing = Array.from(featurePanes.values()).find(p => p.type === 'ai-chat');
    if (existing) return existing.id;
    return registerAiChatPane(makeFeaturePaneId('ai-chat'));
  }, [featurePanes, registerAiChatPane]);

  // Other windows' live sessions, owned by `useAiOrchestrator` below but needed by
  // `useAiChat` above it. App holds the ref so both AI paths look sessions up
  // against the same set (ADR-AI-007's single-source invariant).
  const crossWindowSessionsRef = useRef<readonly SessionInfo[]>([]);

  const {
    aiChatStates,
    updateAiChatState,
    updateTabById,
    enqueuePendingMessage,
    dequeuePendingMessage,
    enqueuePendingUserMessage,
    dequeuePendingUserMessage,
    addTab,
    closeTab,
    removeAiChatState,
    getAiChatState,
    importAiChatState,
    forgetAiChatState,
    setActiveTab,
    addTabLink,
    removeTabLink,
    rebindTabLink,
    sendMessage: aiSendMessage,
    askAi,
  } = useAiChat({
    sessions,
    featurePanes,
    aiPersonas,
    // ADR-AI-007 invariant: the alias the model reads, the alias the resolver
    // matches and the alias the envelope echoes come from ONE builder fed by the
    // SAME sources. `useAiChat` runs before `useAiOrchestrator` (which owns the
    // cross-window list), so App holds the ref and fills it in below — without it
    // this path alone resolved a cross-window terminal to its raw session id
    // while the other two resolved it to its host, and `target=` stopped matching.
    crossWindowSessionsRef,
    takeWatchBuffer,
    peekWatchBuffer,
    isSessionBusyRef,
    ensureAiConsent: consent.ensureAiConsent,
    createAiChatPane,
    lastTerminalSessionId,
    paneAllocations,
    activePaneId,
    setActivePaneId,
  });

  // AI worker sessions (ADR-AI-007): backend sessions the AI opened on its own
  // behalf that have no tab. Mounted once here; the orchestrator drives them.
  // `aiWindow` is created further down (it needs `aiChatPaneId`), so the worker
  // hook reaches its hand-off through a ref rather than a direct reference.
  const handOffMaterializeRef = useRef<(w: AiWorkerSession) => boolean>(() => false);

  const workers = useAiWorkerSessions({
    adoptSession,
    addSessionToStore,
    handOffMaterialize: (w) => handOffMaterializeRef.current(w),
    // A worker mid-command is in use, however long the command runs.
    isBusy: (id) => isSessionBusyRef.current(id),
    // A worker that ended or was closed leaves its conversation's watched set
    // (no keep-stale: a worker never auto-rebinds).
    onWorkerGone: (w) => removeTabLink(w.paneId, w.tabId, w.id),
  });

  // AI Chat watch/command-execution lifecycle: capture toggling, cross-window
  // session discovery, "AI Monitor" tab routing, and the command runner. Owns
  // the watch state + poll/sleep timers that App previously carried inline.
  const aiOrch = useAiOrchestrator({
    sessions,
    featurePanes,
    lastTerminalSessionId,
    setActivePaneId,
    createAiChatPane,
    ensureConsent: consent.ensureAiConsent,
    workers,
    hostTree: hostManager.tree,
    aiChat: {
      aiChatStates,
      updateAiChatState,
      updateTabById,
      enqueuePendingMessage,
      addTab,
      closeTab,
      setActiveTab,
      addTabLink,
      removeTabLink,
      rebindTabLink,
    },
  });
  const {
    watchingSessionId,
    setWatchingSessionId,
    watchedSessions,
    crossWindowSessions,
    refreshCrossWindowSessions,
    removeAiChatTabsForSession,
    toggleWatch,
    watchInConversation,
    openAiChatPane,
    busyPaneIds,
    clearRunCommandIntervals,
  } = aiOrch;
  useEffect(() => {
    crossWindowSessionsRef.current = crossWindowSessions;
  }, [crossWindowSessions]);
  useEffect(() => {
    isSessionBusyRef.current = aiOrch.isSessionBusy;
  }, [aiOrch.isSessionBusy]);

  // Forward the orchestrator's session-removal cleanup to the delegate ref that
  // useSessionManager (constructed earlier) invokes on session removal.
  useEffect(() => {
    handleSessionRemovedRef.current = aiOrch.handleSessionRemoved;
  }, [aiOrch.handleSessionRemoved]);

  const [connectOpen, setConnectOpen] = useState(false);
  // An AI connect request that needs a human-supplied secret (ADR-AI-007) opens
  // the connection dialog pre-filled; the intent remembers which conversation to
  // link the resulting session to (or to tell that the user closed the dialog).
  const [dialogPrefill, setDialogPrefill] = useState<SessionDialogPrefill | undefined>(undefined);
  // `remote` is set when the dialog is shown on behalf of an AI Chat window's
  // conversation: the outcome then goes back to that window instead of being
  // linked here.
  const [aiDialogIntent, setAiDialogIntent] = useState<{ paneId: string; tabId: string; key: string; remote?: AiDialogRequest } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const openSettings = useCallback((tab?: SettingsTab) => {
    setSettingsInitialTab(tab);
    setSettingsOpen(true);
  }, []);
  const [helpOpen, setHelpOpen] = useState(false);
  const [customThemeOpen, setCustomThemeOpen] = useState(false);
  const [saveToTreeSessionId, setSaveToTreeSessionId] = useState<string | null>(null);

  const saveToTreeSession = saveToTreeSessionId ? sessions.get(saveToTreeSessionId) : undefined;

  // Each lazy modal's chunk is fetched on its first open and the component then
  // stays mounted for the rest of the session (see useMountLatch above).
  const showSessionDialog = useMountLatch(connectOpen);
  const showSaveToTree = useMountLatch(saveToTreeSessionId !== null);
  const showSettings = useMountLatch(settingsOpen);
  const showCustomTheme = useMountLatch(customThemeOpen);
  const showHelp = useMountLatch(helpOpen);

  const { themesData, deleteTheme } = useThemes();

  // If the currently selected theme was deleted/missing, fall back to 'dark'.
  useEffect(() => {
    if (!(themeId in themesData) && !isBuiltInThemeId(themeId)) {
      updateSetting('theme', 'dark');
    }
  }, [themeId, themesData, updateSetting]);

  const handleDeleteTheme = useCallback(async (key: string) => {
    const result = await deleteTheme(key);
    if (result.success && themeId === key) {
      updateSetting('theme', 'dark');
    }
  }, [deleteTheme, themeId, updateSetting]);

  const handleCustomThemeSaved = useCallback((key: string) => {
    setCustomThemeOpen(false);
    updateSetting('theme', key);
  }, [updateSetting]);

  useEffect(() => {
    tauriService.getAppVersion().then((v) => {
      tauriService.setWindowTitle(`HoTTY v${v}`);
    }).catch(() => {});
  }, []);

  // Apply the selected UI language app-wide. The `changeLanguage` wrapper
  // fetches that language's catalog chunk FIRST and only then switches, so no
  // frame ever renders with the target language selected but its strings
  // missing. react-i18next re-renders every useTranslation()/<Trans> consumer
  // on the switch — live, no reload.
  useEffect(() => {
    void changeLanguage(language);
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const theme = themesData[themeId] ?? DEFAULT_THEMES.dark;
    applyTheme(theme, fontSize, fontFamily);
    const store = useSettingsStore.getState();
    if (store.terminalForeground !== theme.terminal.foreground) {
      updateSetting('terminalForeground', theme.terminal.foreground);
    }
    if (store.terminalBackground !== theme.terminal.background) {
      updateSetting('terminalBackground', theme.terminal.background);
    }
    if (store.terminalBackgroundInactive !== theme.terminal.backgroundInactive) {
      updateSetting('terminalBackgroundInactive', theme.terminal.backgroundInactive);
    }
    if (store.paneBackground !== theme.terminal.paneBackground) {
      updateSetting('paneBackground', theme.terminal.paneBackground);
    }
  }, [themeId, fontSize, fontFamily, themesData, updateSetting]);

  // The native title bar is outside the web page, so CSS cannot reach it.
  const titleBar = titleBarColors(themesData[themeId] ?? DEFAULT_THEMES.dark);
  useEffect(() => {
    tauriService.setTitleBarColors(titleBar.background, titleBar.text).catch(() => {});
  }, [titleBar.background, titleBar.text]);

  const orderedSessions: SessionRecord[] = sessionOrder
    .map((id) => sessions.get(id))
    .filter((s): s is SessionRecord => !!s);

  // Sessions selectable in the AI Chat link picker: this window's own sessions
  // plus every other window's live sessions (cross-window AI linking).
  const linkableSessions: LinkableSession[] = [
    ...orderedSessions.map((s) => ({
      sessionId: s.id,
      displayName: s.displayName,
      ownerLabel: WINDOW_LABEL,
      isLocal: true,
      status: s.status,
      // `host` feeds the AI connect duplicate guard (ADR-AI-007: one session per
      // host per conversation). Without it a conversation reached through the
      // link picker sees no address and opens a second worker to the same device.
      host: viewFromRecord(s).host,
      headless: false,
    })),
    ...crossWindowSessions
      // Another window's AI worker sessions belong to that window's conversation
      // and are never offered here.
      .filter((cs) => !!cs.ownerLabel && cs.ownerLabel !== WINDOW_LABEL && !isWorkerSessionId(cs.sessionId))
      .map((cs) => ({
        sessionId: cs.sessionId,
        // What the owning window calls it (its tab name), else the bare host —
        // the same preference `lookupSession` applies, so the picker, the chips
        // and the model's alias list agree. (`sharedNamesArrived` is what makes
        // this re-evaluate when a table lands.)
        displayName: (sharedNamesArrived >= 0 && remoteSessionName(cs.sessionId)?.displayName) || cs.host || cs.sessionId,
        ownerLabel: cs.ownerLabel as string,
        isLocal: false,
        status: 'connected',
        host: cs.host || undefined,
        headless: false,
      })),
  ];

  const featurePanesList: FeaturePaneInfo[] = Array.from(featurePanes.values());

  const tabItems = buildTabItems(orderedSessions, featurePanesList, sessionOrder, watchedSessions);

  // Conversations of the singleton AI Chat pane, for the terminal tab's "Watch in ▸"
  // picker. Titles are resolved here (with the "Tab N" fallback) so TabBar needs no
  // aiChat i18n; the color matches each conversation's tab and its watched terminals.
  const aiChatPaneId = featurePanesList.find((f) => f.type === 'ai-chat')?.id;

  const activeAiConversationTitle = aiChatPaneId
    ? (() => {
        const st = aiChatStates.get(aiChatPaneId);
        return st?.tabs.find((tb) => tb.id === st.activeTabId)?.title || undefined;
      })()
    : undefined;

  // Moving the AI Chat pane between this window and a dedicated AI Chat window.
  // Declared here, below `aiChatPaneId`, for the reason above.
  const aiWindow = useAiChatWindow({
    aiChatPaneId,
    getAiChatState,
    importAiChatState,
    forgetAiChatState,
    registerAiChatPane,
    replaceAiChatPane,
    removeAiChatPane,
    clearRunCommandIntervals,
    activeConversationTitle: activeAiConversationTitle,
    watchInConversation,
    activeConversationTabId: aiChatPaneId ? aiChatStates.get(aiChatPaneId)?.activeTabId : undefined,
    // A window with no AI Chat yet starts one watching the terminal (the AI
    // Monitor toggle's cold start), consent-gated.
    watchColdStart: toggleWatch,
    // An AI Chat window's conversation needs a human to type a secret: show
    // the pre-filled dialog here and report what happened.
    showDialogForRemote: (req) => {
      setAiDialogIntent({ paneId: req.paneId, tabId: req.tabId, key: req.key, remote: req });
      setDialogPrefill(req.prefill);
      setDialogKind('hosts');
      setConnectOpen(true);
    },
    onRemoteDialogResult: (paneId, tabId, key, sessionId) => {
      if (sessionId) aiOrch.adoptAiTerminal(paneId, tabId, sessionId, key);
      else enqueuePendingMessage(paneId, tabId, connectDeclinedNote(key));
    },
    // Give a terminal handed over by an AI Chat window a real tab here. Same
    // path a local materialize takes, so the id — and therefore the AI's link
    // and its capture — carries on unchanged.
    adoptRemoteSession: (w, history) => {
      adoptSession({
        id: w.id,
        displayName: w.displayName,
        protocol: w.protocol,
        config: configForAdopt(w),
        status: w.status,
        errorMessage: w.errorMessage,
        initialText: history,
      });
      addSessionToStore(w.id);
    },
  });

  useEffect(() => {
    handOffMaterializeRef.current = aiWindow.handOffMaterialize;
  });

  const aiConversations: ConversationSummary[] = aiChatPaneId
    ? (aiChatStates.get(aiChatPaneId)?.tabs ?? []).map((tab) => ({
        id: tab.id,
        title: tab.title || t('aiChat.tabStrip.tabN', { n: tab.ordinal }),
        colorIndex: conversationColorIndex(tab.ordinal),
      }))
    : [];

  // Panes the user can actually see, in visual order: the grid, then the edge
  // bars that are shown. A hidden bar still holds its tab, but that tab is off
  // screen, so it belongs with the hidden tabs (and must not count as shown).
  const visiblePaneIds: string[] = visiblePaneIdsInOrder(layoutMode, {
    showLeftSidebar: showLeftBar,
    showRightSidebar: showRightBar,
    showTopBar,
    showBottomBar,
  });
  const visibleTabIds: string[] = visiblePaneIds
    .map((pid) => paneAllocations[pid])
    .filter((sid): sid is string => !!sid);

  const activeTabId: string | null = paneAllocations[activePaneId] ?? null;

  // Count output that arrives for tabs that are off screen.
  useTabActivity(visibleTabIds, getSession);

  // Hiding an edge bar that held the focus leaves the focus nowhere visible.
  const activePaneVisible = visiblePaneIds.includes(activePaneId);
  useEffect(() => {
    if (!activePaneVisible) setActivePaneId(gridPaneIds(layoutMode)[0]);
  }, [activePaneVisible, layoutMode, setActivePaneId]);

  // Which dialog the New Session menu row opens: SSH / Telnet (the host tree),
  // Serial, GCP or Web. Every other way in (an AI prefill) is the host tree.
  const [dialogKind, setDialogKind] = useState<SessionDialogKind>('hosts');
  // SSH or Telnet opens the host-tree dialog on a blank form of that protocol.
  // The pick belongs to that one opening: closing the dialog drops it, or the
  // next opening (an AI prefill) would reset the form to it again.
  const [dialogProtocolPick, setDialogProtocolPick] = useState<SessionDialogProtocolPick | undefined>(undefined);
  const handleNewConnectionClick = (choice: NewSessionChoice) => {
    if (choice === 'ssh' || choice === 'telnet') {
      setDialogKind('hosts');
      setDialogProtocolPick((prev) => ({ protocol: choice, nonce: (prev?.nonce ?? 0) + 1 }));
    } else {
      setDialogKind(choice);
    }
    setConnectOpen(true);
  };
  // The local shells have nothing to fill in, so the menu starts them directly.
  // A failure surfaces as a toast and the tab closes itself, as for any connect.
  const handleOpenLocalShell = (choice: LocalShellChoice) => {
    handleConnectSubmit(localShellPayload(choice, useSettingsStore.getState().globalEncoding));
  };

  const handleConnectSubmit = (payload: ConnectSubmitPayload): string => {
    // Start the connection AND allocate its pane right away, while the dialog
    // stays open on top showing in-dialog progress. Allocating now is what
    // mounts TerminalXtermHost during 'connecting' (behind the modal, under the
    // pane's ConnectingOverlay) so xterm measures its real width and reports it
    // via term_resize BEFORE the backend allocates the pty. Deferring this to
    // 'connected' — as the in-dialog progress flow originally did — meant the
    // terminal never existed in time, so resolve_initial_pty_size always timed
    // out and fell back to 80x24: a device that latches the pty width and
    // ignores later window-change (Huawei USG/VRP) then stayed stuck at 80
    // columns for the whole session, letterboxed inside a much wider pane.
    // A cancelled attempt releases the pane in handleCancelConnect; a failed one
    // via the auto-close path (onSessionRemoved → paneStore.removeSession).
    // The id is returned so the dialog can track this session's lifecycle.
    const id = openSession(payload);
    addSessionToStore(id);
    // A pending AI connect intent adopts whatever the user submitted (even an
    // edited host — a human choice wins): link it to the conversation and wait
    // for its prompt exactly like an AI-opened worker. For a dialog shown on an
    // AI Chat window's behalf, that conversation lives over there.
    if (aiDialogIntent) {
      setAiDialogIntent(null);
      setDialogPrefill(undefined);
      if (aiDialogIntent.remote) aiWindow.reportDialogResult(aiDialogIntent.remote, id);
      else aiOrch.adoptAiTerminal(aiDialogIntent.paneId, aiDialogIntent.tabId, id, aiDialogIntent.key);
    }
    return id;
  };

  // Called by SessionDialog once a dialog-initiated session is established:
  // close the dialog and focus the terminal. The pane was already allocated and
  // activated at submit time (handleConnectSubmit) — the queueMicrotask focus is
  // belt-and-suspenders alongside TerminalXtermHost's active-effect, which only
  // focuses once the session leaves 'connecting'.
  const handleSessionConnected = (id: string) => {
    setDialogProtocolPick(undefined);
    setConnectOpen(false);
    // The pane's TerminalXtermHost focuses the terminal itself once the status
    // leaves 'connecting'; this extra focus is belt-and-suspenders and guarded
    // because the xterm may not be open()'d yet when the microtask runs.
    queueMicrotask(() => { try { sessions.get(id)?.term.focus(); } catch { /* not yet open — the pane's active-effect will focus it */ } });
  };

  // Called by SessionDialog when the user cancels an in-progress connection:
  // tear down the session (disconnects the backend and cancels any pending
  // host-key prompt) and release the pane handleConnectSubmit allocated for it,
  // so an abandoned attempt leaves no tab or occupied cell behind. The dialog
  // stays open and editable.
  const handleCancelConnect = (id: string) => {
    void closeSession(id);
    removeSessionFromStore(id);
  };

  /** Reorder within the hidden tabs: the list shows them in `sessionOrder`
   *  order, so positions are looked up there rather than in the list. */
  const handleMoveHiddenTab = (dragId: string, targetId: string, place: 'before' | 'after') => {
    const from = sessionOrder.indexOf(dragId);
    let to = sessionOrder.indexOf(targetId);
    if (from < 0 || to < 0) return;
    if (place === 'after') to += 1;
    if (to > from) to -= 1;
    if (to !== from) reorderSessionInStore(from, to);
  };

  const handleSelectTab = (id: string) => {
    const pid = visiblePaneIds.find((p) => paneAllocations[p] === id);
    if (pid) {
      setActivePaneId(pid);
      return;
    }
    // A tab that is not on screen (opened when every pane was taken, or left
    // in an edge bar that is now hidden) is shown in the active pane; what was
    // there becomes a hidden tab in its place.
    moveSessionToPane(id, visiblePaneIds.includes(activePaneId) ? activePaneId : visiblePaneIds[0]);
  };

  const handleCloseTab = async (id: string) => {
    if (isFeaturePane(id)) {
      const type = getPaneContentType(id);
      forgetPaneMemory(id);
      if (type === 'ping-monitor') {
        tauriService.pingMonitorStop(id).catch(() => {});
      }
      if (type === 'interface-traffic') {
        // The SNMP poll loop lives in the backend, so closing the tab has to
        // tell it to stop or it keeps querying the device.
        tauriService.snmpWatcherStop(id).catch(() => {});
      }
      if (type === 'file-server') {
        // Policy: the File Server runs only while its tab is open. Closing the
        // tab tears down both servers and frees their ports.
        tauriService.fileServerTftpStop(id).catch(() => {});
        tauriService.fileServerSftpStop(id).catch(() => {});
      }
      if (type === 'web-browser') {
        // Destroy the embedded child webview so it doesn't leak (it is kept
        // alive across mere remounts, so closing the tab is the teardown point).
        tauriService.webBrowserDestroy(id).catch(() => {});
        // Drop the pane's remembered zoom level so it can't outlive the pane.
        useWebBrowserZoomStore.getState().removeZoom(id);
        setWebBrowserInitialUrls((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Map(prev);
          next.delete(id);
          return next;
        });
      }
      if (type === 'ai-chat') {
        clearRunCommandIntervals(id);
        // AI-opened worker sessions die with the conversation pane that owns them.
        workers.closeWorkersForPane(id);
        setWatchingSessionId(null);
        // The transcripts live outside the pane (they survive its re-creation);
        // closing the pane is what ends them.
        disposePaneStreams(id);
        // Free the pane's per-tab backend histories and drop its in-memory state.
        // Backend capture for the terminals it watched is released by the
        // orchestrator's watch diff once the state is gone — only THIS pane's
        // terminals, so a second AI pane in the window (one that arrived from
        // another window) keeps its capture.
        removeAiChatState(id);
      }
      setFeaturePanes((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      removeSessionFromStore(id);
    } else {
      if (watchingSessionId === id) {
        void tauriService.setWatching(id, false, 0);
        setWatchingSessionId(null);
      }
      await closeSession(id);
      removeAiChatTabsForSession(id);
      removeSessionFromStore(id);
    }
  };

  const handleNewFeaturePane = useCallback((type: FeaturePaneType) => {
    if (!useSettingsStore.getState().enabledFeatures[type]) return;
    const id = makeFeaturePaneId(type);
    setFeaturePanes((prev) => {
      const next = new Map(prev);
      next.set(id, { id, type });
      return next;
    });
    addSessionToStore(id);
  }, [addSessionToStore]);

  // Track initial URLs for web browser panes opened from a Web bookmark.
  const [webBrowserInitialUrls, setWebBrowserInitialUrls] = useState<Map<string, string>>(new Map());

  // Open a Web Browser pane from the New Session "Web" tab. With a URL (bookmark)
  // it loads that site; without one (the "New Web Browser" entry) it opens blank.
  // The callback closes over only stable setters + module fns, so the manual memo
  // is correct; the compiler can't prove it and would drop the memo, so keep it.
  // (The "unused directive" warning on the next line is a false positive — see
  // the note on the set-state-in-effect disable above.)
  // eslint-disable-next-line react-hooks/preserve-manual-memoization
  const handleOpenBookmark = useCallback((url?: string) => {
    if (!useSettingsStore.getState().enabledFeatures['web-browser']) return;
    const id = makeFeaturePaneId('web-browser');
    // Left undefined without a site, so the tab falls back to the translated
    // "Web Browser" label rather than a stored English one.
    let displayName: string | undefined;
    if (url) {
      try { displayName = new URL(url).hostname || undefined; } catch { /* no host: keep the generic label */ }
    }
    setFeaturePanes((prev) => {
      const next = new Map(prev);
      next.set(id, { id, type: 'web-browser', displayName });
      return next;
    });
    if (url) {
      setWebBrowserInitialUrls((prev) => {
        const next = new Map(prev);
        next.set(id, url);
        return next;
      });
    }
    addSessionToStore(id);
    setActivePaneId(id);
  }, [addSessionToStore, setActivePaneId]);

  // Keep a web-browser tab's name in sync with the site being browsed: derive
  // the host from the current URL (falls back to the generic name on parse fail
  // or about:blank). No-op if the pane no longer exists.
  const updateWebBrowserTabName = useCallback((paneId: string, url: string) => {
    let name: string | undefined;
    if (url && url !== 'about:blank') {
      try { name = new URL(url).hostname || undefined; } catch { /* no host: keep the generic label */ }
    }
    setFeaturePanes((prev) => {
      const cur = prev.get(paneId);
      if (!cur || cur.displayName === name) return prev;
      const next = new Map(prev);
      next.set(paneId, { ...cur, displayName: name });
      return next;
    });
  }, []);

  const handleDropSession = (sessionId: string, targetPaneId: string) => {
    moveSessionToPane(sessionId, targetPaneId);
  };

  const renderPane = (paneId: string) => {
    const sid = paneAllocations[paneId] ?? null;
    const contentType = sid ? getPaneContentType(sid) : null;
    const session = sid && contentType === 'session' ? sessions.get(sid) : undefined;
    const featureInfo = sid && contentType !== 'session' ? featurePanes.get(sid) : undefined;

    const isFlashed = !!sid && sid === flashedSessionId;
    // Every pane with content gets the same one-line header: the pane mark, its
    // name and a close button (a terminal adds its target and the AI link).
    const showHeader = !!sid && !IS_AI_CHAT_WINDOW;
    const terminalHeader = showHeader && !!session;
    const featureHeader = showHeader && !!featureInfo;
    // A feature pane named after its content (a Web Browser's site) says so
    // after the kind of pane it is.
    const featureLabel = featureInfo ? t(FEATURE_LABEL_KEYS[featureInfo.type]) : '';
    const featureName = featureInfo ? tabItems.find((i) => i.id === featureInfo.id)?.displayName : undefined;
    const number = paneNumber(visiblePaneIds, paneId);
    return (
      <div
        className={`pane${paneId === activePaneId ? ' pane-active' : ''}${isFlashed ? ' pane-flash' : ''}${showHeader ? ' pane-has-header' : ''}`}
        onClick={() => setActivePaneId(paneId)}
      >
        {featureHeader && (
          <PaneHeader
            paneId={paneId}
            paneNumber={number}
            title={featureLabel}
            detail={featureName && featureName !== featureLabel ? featureName : undefined}
            onClose={() => handleCloseTab(featureInfo.id)}
            dragSessionId={featureInfo.id}
          />
        )}
        {terminalHeader && (
          <TerminalPaneHeader
            paneId={paneId}
            paneNumber={number}
            session={session}
            watch={(() => {
              const item = tabItems.find((i) => i.id === session.id);
              return item?.isWatching
                ? { colorIndex: item.watchColorIndex, ownerTabId: item.watchOwnerTabId }
                : undefined;
            })()}
            onClose={handleCloseTab}
            onToggleWatch={toggleWatch}
            conversations={aiConversations}
            onWatchInConversation={watchInConversation}
            onSendEnablePassword={
              session.hostNodeId && enableHostIds.has(session.hostNodeId)
                ? () => { void sendEnablePassword(session.id); }
                : undefined
            }
          />
        )}
        <div className="pane-body">
          <ErrorBoundary
            fallback={(error, reset) => (
              <div className="pane-error" role="alert">
                <h3>{t('chrome.pane.crashed')}</h3>
                <p>{error.message || String(error)}</p>
                <button type="button" onClick={reset}>{t('common.retry')}</button>
              </div>
            )}
          >
          {/* Feature panes are lazy chunks. One boundary covers the whole
              conditional chain — only one branch can be live per pane, so there
              is no cross-contamination. `fallback={null}` because the ~1 frame
              a local chunk takes is shorter than any spinner would be useful
              for, and a visible fallback would flash inside an otherwise-themed
              pane. The ErrorBoundary sits OUTSIDE this Suspense on purpose: a
              failed chunk load then surfaces as the pane's themed
              "crashed / Retry" card instead of a blank pane. */}
          <Suspense fallback={null}>
          {session ? (
            // Mount the terminal even while connecting, with the connecting
            // overlay stacked on top of it. xterm therefore renders, measures
            // its real width, and reports it (term_resize → PendingSizes) BEFORE
            // the SSH connect path allocates the pty. Devices that latch the pty
            // width and ignore later window-change (e.g. Huawei USG/VRP) would
            // otherwise get the 80x24 fallback — the terminal used to mount only
            // AFTER 'connected', i.e. after the pty-req — which desynced
            // wrapped-line editing. See resolve_initial_pty_size in ssh.rs.
            <div className="pane-session-wrap">
              <TerminalView
                key={session.id}
                session={session}
                active={paneId === activePaneId}
                onPasteRequest={handlePasteRequest}
                onAskAiSubmit={(sessionId, selection, question) =>
                  askAi(selection, question, sessionId)
                }
              />
              {session.status === 'connecting' && (
                <ConnectingOverlay
                  key={`${session.id}-connecting`}
                  displayName={session.displayName}
                />
              )}
            </div>
          ) : featureInfo?.type === 'log-viewer' ? (
            <LogViewerPane
              key={featureInfo.id}
              paneId={featureInfo.id}
              active={paneId === activePaneId}
            />
          ) : featureInfo?.type === 'ping-monitor' ? (
            <PingMonitorPane
              key={featureInfo.id}
              paneId={featureInfo.id}
              active={paneId === activePaneId}
              onOpenLogSettings={() => openSettings('general')}
            />
          ) : featureInfo?.type === 'interface-traffic' ? (
            <InterfaceTrafficPane
              key={featureInfo.id}
              paneId={featureInfo.id}
              active={paneId === activePaneId}
            />
          ) : featureInfo?.type === 'file-server' ? (
            <FileServerPane
              key={featureInfo.id}
              paneId={featureInfo.id}
              active={paneId === activePaneId}
            />
          ) : featureInfo?.type === 'web-browser' ? (
            <WebBrowserPane
              key={featureInfo.id}
              paneId={featureInfo.id}
              active={paneId === activePaneId}
              initialUrl={webBrowserInitialUrls.get(featureInfo.id)}
              onUrlChange={(url) => updateWebBrowserTabName(featureInfo.id, url)}
              onOpenInNewPane={handleOpenBookmark}
              onPageFocus={() => setActivePaneId(paneId)}
            />
          ) : featureInfo?.type === 'ai-chat' ? (
            <AIChatPane
              key={featureInfo.id}
              paneId={featureInfo.id}
              active={paneId === activePaneId}
              chatState={aiChatStates.get(featureInfo.id)}
              onChatStateChange={(newState) => updateAiChatState(featureInfo.id, newState)}
              onUpdateTabById={(tabId, partial) => updateTabById(featureInfo.id, tabId, partial)}
              onEnqueuePending={(tabId, message) => enqueuePendingMessage(featureInfo.id, tabId, message)}
              onDequeuePending={(tabId) => dequeuePendingMessage(featureInfo.id, tabId)}
              onEnqueuePendingUser={(tabId, message, images) => enqueuePendingUserMessage(featureInfo.id, tabId, message, images)}
              onDequeuePendingUser={(tabId) => dequeuePendingUserMessage(featureInfo.id, tabId)}
              ensureConsent={consent.ensureAiConsent}
              // The bare "+" opens an UNLINKED tab (general chat); it no longer
              // inherits the last-focused terminal. Callers that want a linked tab
              // pass the session id explicitly (e.g. terminal "Watch with AI").
              onAddTab={(initialLink) => addTab(featureInfo.id, initialLink)}
              onCloseTab={(tabId) => {
                // Closing a conversation closes the worker sessions it opened.
                workers.closeWorkersForTab(featureInfo.id, tabId);
                closeTab(featureInfo.id, tabId);
              }}
              onClosePane={() => handleCloseTab(featureInfo.id)}
              onSelectTab={(tabId) => setActiveTab(featureInfo.id, tabId)}
              onFlashSessionPane={flashSessionPane}
              paneOfSession={(sid) => {
                const pid = visiblePaneIds.find((p) => paneAllocations[p] === sid);
                return pid ? { paneId: pid, number: paneNumber(visiblePaneIds, pid) } : null;
              }}
              sessions={sessions}
              onRunCommand={(targetId, cmd, originatingTabId) =>
                aiOrch.onRunCommand(targetId, cmd, originatingTabId, featureInfo.id)
              }
              onCancelRuns={(tabId) => aiOrch.cancelRunsForTab(featureInfo.id, tabId)}
              onSendMessage={(text, images, tabId) => aiSendMessage(featureInfo.id, text, images, tabId)}
              aiPersonas={aiPersonas}
              terminalBackground={terminalBackground}
              linkableSessions={linkableSessions}
              crossWindowSessions={crossWindowSessions}
              onRefreshSessions={refreshCrossWindowSessions}
              // Add a terminal to the active tab's watched set (the header "+"
              // picker). Adding streams that terminal's output to the AI, so gate
              // the first add on the data-sharing consent (same as enabling Watch).
              onAddLink={(sid) => {
                const st = aiChatStates.get(featureInfo.id);
                const activeTab = st ? getActiveTab(st) : undefined;
                if (!activeTab) return;
                void consent.ensureAiConsent().then((ok) => {
                  if (ok) addTabLink(featureInfo.id, activeTab.id, sid);
                });
              }}
              // Remove a watched terminal (chip ×). Egresses nothing → no consent.
              onRemoveLink={(sid) => {
                const st = aiChatStates.get(featureInfo.id);
                const activeTab = st ? getActiveTab(st) : undefined;
                if (!activeTab) return;
                removeTabLink(featureInfo.id, activeTab.id, sid);
              }}
              onOpenSettings={() => openSettings('ai')}
              // ── AI-initiated terminal sessions (ADR-AI-007) ──
              hostTree={hostManager.tree}
              onOpenTerminal={(tabId, resolved) => aiOrch.openAiTerminal(featureInfo.id, tabId, resolved)}
              onOpenTerminalInDialog={(tabId, prefill, key) => {
                // An AI Chat window has no terminal area: a session opened from
                // a dialog here would be invisible, so an ordinary window shows it.
                if (aiWindow.delegateDialog(featureInfo.id, tabId, key, prefill)) return;
                setAiDialogIntent({ paneId: featureInfo.id, tabId, key });
                setDialogPrefill(prefill);
                setDialogKind('hosts');
                setConnectOpen(true);
              }}
              onMaterializeWorker={(sid) => { void workers.materializeWorker(sid); }}
              onCloseWorker={(sid) => workers.closeWorkerSession(sid)}
              // ── Moving this conversation between windows ──
              onPanePort={aiWindow.registerPanePort}
              onPopOutWindow={aiWindow.popOut}
              onPopInWindow={aiWindow.popIn}
              windowMoving={aiWindow.moving}
              commandRunning={busyPaneIds.has(featureInfo.id)}
              alwaysOnTop={aiWindow.alwaysOnTop}
              onToggleAlwaysOnTop={aiWindow.toggleAlwaysOnTop}
            />
          ) : (
            <div className="pane-empty">
              <div className="pane-empty-body">
                <PaneBadge paneId={paneId} number={number} variant="large" />
                <span className="drop-hint">{t('chrome.pane.dropTabHere')}</span>
              </div>
            </div>
          )}
          </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    );
  };

  // The app as the MCP bridge sees it. Re-pointed every render so each call
  // reads the current tabs, panes and host tree.
  useEffect(() => {
    mcpApiRef.current = {
      listTabs: () =>
        sessionOrder
          .map((id) => sessionsRef.current.get(id))
          .filter((r): r is SessionRecord => !!r && !isWorkerSessionId(r.id))
          .map((r) => {
            const pid = visiblePaneIds.find((p) => paneAllocations[p] === r.id);
            return {
              sessionId: r.id,
              name: r.displayName,
              pane: pid ? paneNumber(visiblePaneIds, pid) : null,
              protocol: r.protocol,
              host: viewFromRecord(r).host ?? '',
              status: r.status,
            };
          }),
      terminal: (id) => sessionsRef.current.get(id)?.term,
      hostTree: () => hostManager.tree,
      logging: () => {
        const s = useSettingsStore.getState();
        return { enabled: s.loggingEnabled, path: s.loggingPath };
      },
      classifierLists: () => {
        const s = useSettingsStore.getState();
        return { whitelist: s.whitelistCommands, blacklist: s.blacklistCommands };
      },
      listLogFiles: (folder) => tauriService.listLogFiles(folder),
      readLogFile: (path) => tauriService.readLogFile(path),
      focusTab: (id) => handleSelectTab(id),
      sendInput: (id, data) => tauriService.sendInput(id, data),
      closeTab: (id) => handleCloseTab(id),
      hostConfig: (node) => buildConfigFromHostNode(node),
      openTab: (req) => handleConnectSubmit(req),
    };
  });

  return (
    <div className="app-root">
      <div
        className={
          IS_AI_CHAT_WINDOW
            ? 'app-container app-container-chat'
            : `app-container app-container-dock-${dockPosition}`
        }
      >
        {!IS_AI_CHAT_WINDOW && (
          <Dock
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenHelp={() => setHelpOpen(true)}
            mcpClients={mcp.clientCount}
            onOpenMcpSettings={() => openSettings('mcp')}
            tabItems={tabItems}
            activeTabId={activeTabId}
            visiblePanes={visiblePaneIds}
            paneAllocations={paneAllocations}
            onSelect={handleSelectTab}
            onClose={handleCloseTab}
            onNew={handleNewConnectionClick}
            onOpenLocal={handleOpenLocalShell}
            onMoveHidden={handleMoveHiddenTab}
            onPlace={moveSessionToPane}
            onHide={unplaceSession}
            onToggleWatch={toggleWatch}
            conversations={aiConversations}
            onWatchInConversation={watchInConversation}
            onWatchInAiWindow={enabledFeatures['ai-chat'] ? aiWindow.watchInAiWindow : undefined}
            onSaveToHostTree={(id) => setSaveToTreeSessionId(id)}
            onToggleFixedSize={(id) => {
              const rec = sessionsRef.current.get(id);
              if (!rec) return;
              const on = !rec.fixedSize;
              setSessionFixedSize(id, on);
              // If this session came from a Host Tree node, persist the choice
              // back onto that host entry so future connects inherit it (and it
              // syncs to other windows via useHostManager's broadcast).
              if (rec.hostNodeId) {
                const node = flattenHosts(hostManager.tree).find((n) => n.id === rec.hostNodeId);
                if (node?.entry) {
                  hostManager.editNode(rec.hostNodeId, {
                    entry: { ...node.entry, fixedTerminalSize: on },
                  });
                }
              }
            }}
            onBookmark={(id) => {
              // A hidden web-browser tab is in no slot (its pane is unmounted), so
              // move it into the active pane to mount it, then request the bookmark
              // modal — the request persists until that pane consumes it.
              moveSessionToPane(id, activePaneId);
              setActivePaneId(activePaneId);
              useWebBrowserBookmarkStore.getState().requestBookmark(id);
            }}
            onNewLogViewer={enabledFeatures['log-viewer'] ? () => handleNewFeaturePane('log-viewer') : undefined}
            onNewPingMonitor={enabledFeatures['ping-monitor'] ? () => handleNewFeaturePane('ping-monitor') : undefined}
            onNewInterfaceTraffic={enabledFeatures['interface-traffic'] ? () => handleNewFeaturePane('interface-traffic') : undefined}
            onNewFileServer={enabledFeatures['file-server'] ? () => handleNewFeaturePane('file-server') : undefined}
            onNewAiChat={enabledFeatures['ai-chat'] ? openAiChatPane : undefined}
          />
        )}
        <div className="main-layout">
          <div className="content-area">
            {IS_AI_CHAT_WINDOW ? (
              // One pane, no grid and no edge bars. It still goes through
              // `renderPane`, so the AI Chat pane gets the identical props,
              // ErrorBoundary and lazy-chunk boundary it has inside the grid.
              renderPane(AI_WINDOW_PANE_ID)
            ) : (
            <>
            <Sidebar
              edge="left"
              onDropSession={(sid) => handleDropSession(sid, sidebarPaneId('left'))}
            >
              {renderPane(sidebarPaneId('left'))}
            </Sidebar>
            <div className="center-column">
              <Sidebar
                edge="top"
                onDropSession={(sid) => handleDropSession(sid, sidebarPaneId('top'))}
              >
                {renderPane(sidebarPaneId('top'))}
              </Sidebar>
              <GridLayout renderPane={renderPane} onDropSession={handleDropSession} />
              <Sidebar
                edge="bottom"
                onDropSession={(sid) => handleDropSession(sid, sidebarPaneId('bottom'))}
              >
                {renderPane(sidebarPaneId('bottom'))}
              </Sidebar>
            </div>
            <Sidebar
              edge="right"
              onDropSession={(sid) => handleDropSession(sid, sidebarPaneId('right'))}
            >
              {renderPane(sidebarPaneId('right'))}
            </Sidebar>
            </>
            )}
          </div>
        </div>
      </div>

      {/* One Suspense boundary PER modal, never a shared one: a shared boundary
          would suspend when any latched-mounted sibling's chunk resolves,
          replacing them all with the fallback and unmounting exactly the state
          the latch exists to protect. `fallback={null}` because the chunk
          resolves in ~1 frame from the local asset protocol — a visible
          placeholder would just flash where a dialog is expected. */}
      {showSessionDialog && (
        <Suspense fallback={null}>
          <SessionDialog
            open={connectOpen}
            onClose={() => {
              // Closing the dialog on a pending AI connect intent = the user declined.
              if (aiDialogIntent) {
                setAiDialogIntent(null);
                if (aiDialogIntent.remote) aiWindow.reportDialogResult(aiDialogIntent.remote, undefined);
                else enqueuePendingMessage(aiDialogIntent.paneId, aiDialogIntent.tabId, connectDeclinedNote(aiDialogIntent.key));
              }
              setDialogPrefill(undefined);
              setDialogProtocolPick(undefined);
              setConnectOpen(false);
            }}
            prefill={dialogPrefill}
            kind={dialogKind}
            initialProtocol={dialogProtocolPick}
            onConnect={handleConnectSubmit}
            onConnected={handleSessionConnected}
            onCancelConnect={handleCancelConnect}
            sessions={sessions}
            onOpenBookmark={handleOpenBookmark}
            onManageCredentials={() => openSettings('credentials')}
          />
        </Suspense>
      )}
      {showSaveToTree && (
        <Suspense fallback={null}>
          <SaveToHostTreeDialog
            open={saveToTreeSessionId !== null}
            initialName={saveToTreeSession?.displayName ?? ''}
            protocol={saveToTreeSession?.protocol ?? null}
            config={saveToTreeSession?.connectionConfig}
            onClose={() => setSaveToTreeSessionId(null)}
          />
        </Suspense>
      )}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            onClose={() => { setSettingsOpen(false); setSettingsInitialTab(undefined); }}
            themesData={themesData}
            onOpenCustomThemeCreator={() => setCustomThemeOpen(true)}
            onDeleteTheme={handleDeleteTheme}
            initialTab={settingsInitialTab}
          />
        </Suspense>
      )}
      {showCustomTheme && (
        <Suspense fallback={null}>
          <CustomThemeCreator
            isOpen={customThemeOpen}
            themesData={themesData}
            currentTheme={themeId}
            onSave={handleCustomThemeSaved}
            onCancel={() => setCustomThemeOpen(false)}
          />
        </Suspense>
      )}
      {showHelp && (
        <Suspense fallback={null}>
          <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
        </Suspense>
      )}
      <SshHostKeyModal />
      <IapVmStartModal />
      <UpdateNotification onOpenVersions={() => openSettings('versions')} />
      <ErrorNotification />
      {mcp.approval && mcp.approvalId !== null && (
        <McpApprovalDialog
          key={mcp.approvalId}
          approval={mcp.approval}
          onAnswer={(ok) => mcp.answerApproval(mcp.approvalId!, ok)}
        />
      )}
      {pasteReq && (
        <PasteConfirmationModal
          content={pasteReq.content}
          onConfirm={() => {
            // Normalize CRLF/LF → CR so each pasted line produces one Enter,
            // not Enter + LF (which the remote shell echoes as a blank line).
            // Matches xterm.js's prepareTextForTerminal() behavior; we have to
            // do it ourselves because TerminalXtermHost suppresses xterm's
            // built-in paste handler to route through this modal.
            const normalized = pasteReq.content.replace(/\r\n|\n/g, '\r');
            tauriService.sendInput(pasteReq.sessionId, normalized).catch(() => {});
            const term = sessions.get(pasteReq.sessionId)?.term;
            setPasteReq(null);
            // Microtask: focus after React unmounts the modal so the now-removed
            // Paste button can't grab focus back, and the xterm helper textarea
            // is the live focus target.
            queueMicrotask(() => term?.focus());
          }}
          onCancel={() => {
            const term = sessions.get(pasteReq.sessionId)?.term;
            setPasteReq(null);
            queueMicrotask(() => term?.focus());
          }}
        />
      )}
      {consent.aiConsentOpen && (
        <AiConsentModal
          onAccept={consent.handleAiConsentAccept}
          onCancel={consent.handleAiConsentCancel}
          host={consent.aiConsentHost}
        />
      )}
      {/* Closing an AI Chat window ends its conversations, so it says what will
          be lost in numbers. Only raised when there IS something to lose — an
          empty chat closes straight away. */}
      {aiWindow.closeRequest && (
        <ConfirmModal
          title={t('dialogs.closeAiWindow.title')}
          message={[
            t('dialogs.closeAiWindow.message', { count: aiWindow.closeRequest.conversations }),
            aiWindow.closeRequest.workers > 0
              ? t('dialogs.closeAiWindow.workers', { count: aiWindow.closeRequest.workers })
              : '',
            t('dialogs.closeAiWindow.hint'),
          ].filter(Boolean).join('\n')}
          confirmLabel={t('dialogs.closeAiWindow.confirmLabel')}
          onConfirm={aiWindow.confirmClose}
          onCancel={aiWindow.cancelClose}
        />
      )}
    </div>
  );
}

export default App;
