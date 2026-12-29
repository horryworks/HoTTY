import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { GridLayout } from './components/GridLayout/GridLayout';
import { Sidebar } from './components/Sidebar/Sidebar';
import { sidebarPaneId } from './components/Sidebar/sidebarHelpers';
import { Dock } from './components/Dock/Dock';
import { PaneBadge } from './components/PaneBadge/PaneBadge';
import { buildTabItems } from './components/TabBar/tabBarHelpers';
import { TerminalPaneHeader } from './components/TerminalPaneHeader/TerminalPaneHeader';
import { PaneHeader } from './components/PaneHeader/PaneHeader';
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
const WhoisPane = lazy(() => import('./components/WhoisPane/WhoisPane').then((m) => ({ default: m.WhoisPane })));
const PingMonitorPane = lazy(() => import('./components/PingMonitorPane/PingMonitorPane').then((m) => ({ default: m.PingMonitorPane })));
const InterfaceTrafficPane = lazy(() => import('./components/InterfaceTrafficPane/InterfaceTrafficPane').then((m) => ({ default: m.InterfaceTrafficPane })));
const FileServerPane = lazy(() => import('./components/FileServerPane/FileServerPane').then((m) => ({ default: m.FileServerPane })));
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
// PasteConfirmationModal stays eager too — ~2 KB and on the Ctrl+V hot path,
// where a one-frame delay would be felt.
import { SshHostKeyModal } from './components/SshHostKeyModal/SshHostKeyModal';
import { IapVmStartModal } from './components/IapVmStartModal/IapVmStartModal';
import { PasteConfirmationModal } from './components/PasteConfirmationModal/PasteConfirmationModal';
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
import { usePaneStore, gridPaneIds, visiblePaneIdsInOrder, paneNumber } from './stores/paneStore';
import { useSidebarLayoutStore } from './stores/sidebarLayoutStore';
import { useTabActivity } from './hooks/useTabActivity';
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
import { IS_TAURI, WINDOW_LABEL } from './utils/windowLabel';
import type { LocalShellChoice, NewSessionChoice, SessionDialogKind, SessionDialogProtocolPick } from './types/appTypes';
import { localShellPayload } from './utils/localShellPayload';
import { detectLocalShells } from './hooks/useLocalShells';
import { buildConfigFromHostNode, resolveEnablePassword, sendableEnablePassword } from './utils/hostConnectConfig';
import { useCredentialSets } from './hooks/useCredentialSets';
import { useErrorNotificationStore } from './stores/errorNotificationStore';
import { forgetPaneMemory } from './hooks/usePaneMemory';
import { usePingMonitorFeed } from './hooks/usePingMonitorFeed';
import { usePingMonitorStore, freshPingMonitor } from './stores/pingMonitorStore';
import { startPingMonitor, stopPingMonitor } from './utils/pingMonitorControl';
import { useInterfaceTrafficFeed } from './hooks/useInterfaceTrafficFeed';
import { notifySendRefused } from './utils/sendErrors';
import { useInterfaceTrafficStore, watchedHostId } from './stores/interfaceTrafficStore';
import { startInterfaceTraffic, stopInterfaceTraffic } from './utils/interfaceTrafficControl';
import { resolveHostSnmp } from './utils/hostSnmp';
import {
  makeFeaturePaneId,
  getPaneContentType,
  isFeaturePane,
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
/** The address a session was opened to, as the MCP tab list reports it. */
function sessionHost(rec: SessionRecord): string {
  const host = (rec.connectionConfig as { host?: unknown } | undefined)?.host;
  return typeof host === 'string' ? host : '';
}

function useMountLatch(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return mounted;
}

function App() {
  const [pasteReq, setPasteReq] = useState<{ sessionId: string; content: string } | null>(null);
  const [featurePanes, setFeaturePanes] = useState<Map<string, FeaturePaneInfo>>(() => new Map());

  const handlePasteRequest = useCallback(async (sessionId: string) => {
    try {
      const content = await tauriService.readClipboard();
      if (!content) return;
      setPasteReq({ sessionId, content });
    } catch {
      /* ignore — clipboard read can fail on empty/unsupported content */
    }
  }, []);

  // A session that closes itself (a failed connect, or the connection ended)
  // is dropped by useSessionManager, which then reports it here: its tab and
  // pane slot go with it. Manual closes release the pane in handleCloseTab.
  const onSessionRemoved = useCallback((id: string) => usePaneStore.getState().removeSession(id), []);
  // Delegate for Ctrl+Shift+E: the sender needs the host tree, which
  // is built after useSessionManager. Wired in an effect below.
  const sendEnablePasswordRef = useRef<(id: string) => void>(() => {});
  const onEnablePasswordRequest = useCallback((id: string) => sendEnablePasswordRef.current(id), []);
  const { sessions, openSession, closeSession, getSession, setSessionFixedSize } = useSessionManager({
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
  // Results of this window's Ping Monitor tabs, hidden ones included.
  usePingMonitorFeed();
  useInterfaceTrafficFeed();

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

  // Ctrl+Tab / Ctrl+Shift+Tab cycle keyboard focus between visible panes.
  usePaneKeyboardNav();
  // Ctrl+Shift+N opens a new HoTTY window in the same process.
  useNewWindowShortcut();

  // Keep shared stores (settings) in sync across windows. Returns a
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
    tauriService.sendInput(sessionId, `${result.value}\r`).catch(notifySendRefused);
  }, [hostManager.tree, t]);
  useEffect(() => {
    sendEnablePasswordRef.current = (id) => { void sendEnablePassword(id); };
  }, [sendEnablePassword]);

  const language = useSettingsStore((s) => s.language);
  const themeId = useSettingsStore((s) => s.theme);
  const fontSize = useSettingsStore((s) => s.fontSize);
  const fontFamily = useSettingsStore((s) => s.fontFamily);
  const dockPosition = useSettingsStore((s) => s.dockPosition);
  const enabledFeatures = useSettingsStore((s) => s.enabledFeatures);
  const updateSetting = useSettingsStore((s) => s.update);

  const [connectOpen, setConnectOpen] = useState(false);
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

  const featurePanesList: FeaturePaneInfo[] = Array.from(featurePanes.values());

  const tabItems = buildTabItems(orderedSessions, featurePanesList, sessionOrder);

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
  // Serial or GCP.
  const [dialogKind, setDialogKind] = useState<SessionDialogKind>('hosts');
  // SSH or Telnet opens the host-tree dialog on a blank form of that protocol.
  // The pick belongs to that one opening: closing the dialog drops it.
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
  const handleOpenLocalShell = (choice: LocalShellChoice): string =>
    handleConnectSubmit(localShellPayload(choice, useSettingsStore.getState().globalEncoding));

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
        usePingMonitorStore.getState().remove(id);
      }
      if (type === 'interface-traffic') {
        // The SNMP poll loop lives in the backend, so closing the tab has to
        // tell it to stop or it keeps querying the device.
        tauriService.snmpWatcherStop(id).catch(() => {});
        useInterfaceTrafficStore.getState().remove(id);
      }
      if (type === 'file-server') {
        // Policy: the File Server runs only while its tab is open. Closing the
        // tab tears down both servers and frees their ports.
        tauriService.fileServerTftpStop(id).catch(() => {});
        tauriService.fileServerSftpStop(id).catch(() => {});
      }
      setFeaturePanes((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      removeSessionFromStore(id);
    } else {
      await closeSession(id);
      removeSessionFromStore(id);
    }
  };

  const handleNewFeaturePane = useCallback((type: FeaturePaneType): string | null => {
    if (!useSettingsStore.getState().enabledFeatures[type]) return null;
    const id = makeFeaturePaneId(type);
    setFeaturePanes((prev) => {
      const next = new Map(prev);
      next.set(id, { id, type });
      return next;
    });
    addSessionToStore(id);
    return id;
  }, [addSessionToStore]);

  const handleDropSession = (sessionId: string, targetPaneId: string) => {
    moveSessionToPane(sessionId, targetPaneId);
  };

  const renderPane = (paneId: string) => {
    const sid = paneAllocations[paneId] ?? null;
    const contentType = sid ? getPaneContentType(sid) : null;
    const session = sid && contentType === 'session' ? sessions.get(sid) : undefined;
    const featureInfo = sid && contentType !== 'session' ? featurePanes.get(sid) : undefined;

    // Every pane with content gets the same one-line header: the pane mark, its
    // name and a close button (a terminal adds its target).
    const showHeader = !!sid;
    const terminalHeader = showHeader && !!session;
    const featureHeader = showHeader && !!featureInfo;
    // A feature pane named after its content says so after the kind of pane
    // it is.
    const featureLabel = featureInfo ? t(FEATURE_LABEL_KEYS[featureInfo.type]) : '';
    const featureName = featureInfo ? tabItems.find((i) => i.id === featureInfo.id)?.displayName : undefined;
    const number = paneNumber(visiblePaneIds, paneId);
    return (
      <div
        className={`pane${paneId === activePaneId ? ' pane-active' : ''}${showHeader ? ' pane-has-header' : ''}`}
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
            onClose={handleCloseTab}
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
          ) : featureInfo?.type === 'whois' ? (
            <WhoisPane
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
          .filter((r): r is SessionRecord => !!r)
          .map((r) => {
            const pid = visiblePaneIds.find((p) => paneAllocations[p] === r.id);
            return {
              sessionId: r.id,
              name: r.displayName,
              pane: pid ? paneNumber(visiblePaneIds, pid) : null,
              protocol: r.protocol,
              host: sessionHost(r),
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
      hostConfig: (node) => buildConfigFromHostNode(node, undefined, hostManager.tree),
      openTab: (req) => handleConnectSubmit(req),
      localShells: () => detectLocalShells(),
      openLocalShell: (choice) => handleOpenLocalShell(choice),
      pingMonitors: () =>
        Array.from(featurePanes.values())
          .filter((f) => f.type === 'ping-monitor')
          .map((f) => {
            const pid = visiblePaneIds.find((p) => paneAllocations[p] === f.id);
            return {
              monitorId: f.id,
              pane: pid ? paneNumber(visiblePaneIds, pid) : null,
              state: usePingMonitorStore.getState().monitors.get(f.id) ?? freshPingMonitor(),
            };
          }),
      openPingMonitor: () => {
        const id = handleNewFeaturePane('ping-monitor');
        // Created now, so the start that follows needs no rendered pane.
        if (id) usePingMonitorStore.getState().patch(id, {});
        return id;
      },
      startPingMonitor: async (id, targets, intervalMs) =>
        (await startPingMonitor(id, targets, intervalMs, useSettingsStore.getState().loggingPath)).error,
      stopPingMonitor: (id) => stopPingMonitor(id),
      trafficMonitors: () => {
        const hosts = flattenHosts(hostManager.tree);
        return Array.from(featurePanes.values())
          .filter((f) => f.type === 'interface-traffic')
          .map((f) => {
            const pid = visiblePaneIds.find((p) => paneAllocations[p] === f.id);
            const state = useInterfaceTrafficStore.getState().monitors.get(f.id);
            const watched = watchedHostId(state);
            return {
              monitorId: f.id,
              pane: pid ? paneNumber(visiblePaneIds, pid) : null,
              state,
              hostName: watched ? (hosts.find((n) => n.id === watched)?.name ?? null) : null,
            };
          });
      },
      openInterfaceTraffic: () => {
        const id = handleNewFeaturePane('interface-traffic');
        if (id) useInterfaceTrafficStore.getState().patch(id, {});
        return id;
      },
      startInterfaceTraffic: async (id, hostId, intervalMs) => {
        const node = flattenHosts(hostManager.tree).find((n) => n.id === hostId);
        const r = await resolveHostSnmp(node?.entry);
        if (r.kind === 'none') return 'the host has no SNMP settings';
        if (r.kind === 'missingSet') return 'the credential set the host uses for SNMP was deleted';
        if (r.kind === 'failed') return 'the saved SNMP login could not be decrypted';
        return startInterfaceTraffic(id, r.config, intervalMs, hostId);
      },
      stopInterfaceTraffic: (id) => stopInterfaceTraffic(id),
    };
  });

  return (
    <div className="app-root">
      <div className={`app-container app-container-dock-${dockPosition}`}>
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
            onNewLogViewer={enabledFeatures['log-viewer'] ? () => handleNewFeaturePane('log-viewer') : undefined}
            onNewPingMonitor={enabledFeatures['ping-monitor'] ? () => handleNewFeaturePane('ping-monitor') : undefined}
            onNewInterfaceTraffic={enabledFeatures['interface-traffic'] ? () => handleNewFeaturePane('interface-traffic') : undefined}
            onNewFileServer={enabledFeatures['file-server'] ? () => handleNewFeaturePane('file-server') : undefined}
            onNewWhois={enabledFeatures['whois'] ? () => handleNewFeaturePane('whois') : undefined}
          />
        <div className="main-layout">
          <div className="content-area">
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
              setDialogProtocolPick(undefined);
              setConnectOpen(false);
            }}
            kind={dialogKind}
            initialProtocol={dialogProtocolPick}
            onConnect={handleConnectSubmit}
            onConnected={handleSessionConnected}
            onCancelConnect={handleCancelConnect}
            sessions={sessions}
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
            tauriService.sendInput(pasteReq.sessionId, normalized).catch(notifySendRefused);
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
    </div>
  );
}

export default App;
