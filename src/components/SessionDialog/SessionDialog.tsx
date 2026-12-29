import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
    NO_SNMP_FORM,
    decryptSnmpAuth,
    setHasLogin,
    snmpAuthOf,
    snmpFormFrom,
    snmpFromForm,
    snmpPortInvalid,
    type SnmpForm,
} from '../../utils/hostSnmp';
import { HostSnmpFields } from '../HostSnmpFields/HostSnmpFields';
import { useHostManager, decryptBatch, getCachedCredential, clearDecryptedCache, flattenHosts } from '../../hooks/useHostManager';
import { useNetboxSync } from '../../hooks/useNetboxSync';
import { type FixedSizeTri, triToBool, boolToTri } from '../../utils/fixedTerminalSize';
import { resolveIapUsername } from '../../utils/iapUsername';
import { isEncrypted } from '../../services/tauriService';
import { tauriService } from '../../services/tauriService';
import { HostTree } from '../HostTree/HostTree';
import { FolderDetails } from '../FolderDetails/FolderDetails';
import { findFolder } from '../../utils/netboxPlacement';
import { nodeIcon } from '../../utils/nodeIcon';
import { ConfirmModal } from '../ConfirmModal/ConfirmModal';
import { GcpInstancesPane, type VmSelection } from '../GcpInstancesPane/GcpInstancesPane';
import { useDragSafeClick } from '../../hooks/useDragSafeClick';
import { Dialog } from '../Dialog/Dialog';
import { useSshKeys } from '../../hooks/useSshKeys';
import { useCredentialSets, resolveCredentialSet } from '../../hooks/useCredentialSets';
import { JUMPBOX_ERROR_KEYS, resolveHostCredentials, resolveJumpbox, buildNetworkConfig } from '../../utils/hostConnectConfig';
import { suggestSshKeyName, uniqueSshKeyName } from '../../utils/sshKeyName';
import { SshKeyGenerateModal } from '../SshKeyGenerateModal/SshKeyGenerateModal';
import { useResize } from '../../hooks/useResize';
import { useSettingsStore } from '../../stores/settingsStore';
import type { SessionRecord } from '../../hooks/useSessionManager';
import type { HostTreeNode, HostEntry, HostSnmp, ProtocolId, Encoding, SessionDialogKind, SessionDialogProtocolPick } from '../../types/appTypes';
import type {
    SshConnectionConfig,
    TelnetConnectionConfig,
    SerialConnectionConfig,
    WslConnectionConfig,
    LocalConnectionConfig,
    GcloudIapConnectionConfig,
    SerialPortInfo,
} from '../../types/appTypes';
import { CloseIcon } from '../SignIcons/SignIcons';
import './SessionDialog.css';

type AnyConfig =
    | SshConnectionConfig
    | TelnetConnectionConfig
    | SerialConnectionConfig
    | WslConnectionConfig
    | LocalConnectionConfig
    | GcloudIapConnectionConfig;

export interface ConnectSubmitPayload {
    displayName: string;
    protocol: ProtocolId;
    config: AnyConfig;
    /** Host-tree node id when the connection originated from a saved host, so a
     *  later fixed-size toggle can persist back onto that entry. */
    hostNodeId?: string;
}

interface SessionDialogProps {
    open: boolean;
    onClose: () => void;
    /**
     * Initiates the connection attempt. The returned id (when provided) lets
     * this dialog watch `sessions` for the resulting session transitioning to
     * 'connected', so it can clear the New Connection draft only on a
     * verified success — auth failures must preserve the form for retry.
     */
    onConnect: (payload: ConnectSubmitPayload) => string | null | void;
    /**
     * Called once a session initiated via `onConnect` reaches 'connected'.
     * The host closes the dialog and focuses the terminal. (The pane itself is
     * allocated by the host back in `onConnect`, so the terminal is mounted and
     * measuring behind this dialog for the whole attempt.) The dialog stays open
     * until this fires (or the attempt fails / is cancelled), so the user waits
     * inside the dialog.
     */
    onConnected?: (sessionId: string) => void;
    /**
     * Called when the user cancels an in-progress connection. The host tears
     * down the session (disconnects the backend / cancels a pending host-key
     * prompt) and releases the pane it allocated in `onConnect`. The dialog
     * itself stays open and editable.
     */
    onCancelConnect?: (sessionId: string) => void;
    /**
     * Sessions map from the host app. Used to observe the status of sessions
     * initiated via `onConnect` so the dialog can react to 'connected'
     * vs 'error'/'disconnected' transitions. Optional — when omitted the
     * dialog falls back to never clearing on connect.
     */
    sessions?: Map<string, SessionRecord>;
    /**
     * Which dialog this is (the New Session menu row it was opened from). Each
     * shows only what its kind needs; the default is the host tree.
     */
    kind?: SessionDialogKind;
    /**
     * Open on a blank SSH or Telnet form (the dock's New Session menu).
     * Applied whenever the dialog is open and `nonce` changes.
     */
    initialProtocol?: SessionDialogProtocolPick;
    /** Open Settings → Credentials, where the credential sets are kept (ADR-027). */
    onManageCredentials?: () => void;
}


const NETWORK_PROTOCOLS = new Set<ProtocolId>(['ssh', 'telnet']);

/**
 * Wide enough to show the host tree and the connection form side by side.
 * These live here, not in the stylesheet: `useDialogGeometry` owns the bounds,
 * and a second set of limits in CSS would stop the box while the drag kept
 * going, sliding the grip away from the cursor.
 */
const DEFAULT_SIZE = { width: 960, height: 540 };
const MIN_SIZE = { width: 640, height: 420 };

/** The serial dialog is a short form: a fixed size, not movable or resizable. */
const SERIAL_WIDTH = 440;

type NetworkProtocol = 'ssh' | 'telnet';

export const SessionDialog: React.FC<SessionDialogProps> = ({
    open: isOpen,
    onClose,
    onConnect,
    onConnected,
    onCancelConnect,
    sessions,
    kind = 'hosts',
    initialProtocol,
    onManageCredentials,
}) => {
    const { t } = useTranslation();
    const hostManager = useHostManager();
    const netboxSync = useNetboxSync();
    const settings = useSettingsStore();

    const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
    const [isDecrypting, setIsDecrypting] = useState(false);

    // Connection-in-progress tracking. While a session initiated from this
    // dialog is negotiating, `connectingSessionId` holds its id and the form
    // shows a "connecting" state (Connect → spinner, Cancel visible). On
    // failure the humanized reason is captured into `connectError` and shown
    // inline while the form stays editable for retry.
    const [connectingSessionId, setConnectingSessionId] = useState<string | null>(null);
    const [connectError, setConnectError] = useState<string | null>(null);
    const isConnecting = connectingSessionId !== null;
    // Coarse GCP/IAP pre-flight phase (resolving/enrolling/tunnel/authenticating)
    // shown next to the connecting spinner. Null for non-IAP connects.
    const [iapPhase, setIapPhase] = useState<string | null>(null);

    // Ref to the connection form for programmatic submission
    const formRef = useRef<HTMLFormElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const selectedHostIdRef = useRef<string | null>(null);
    useEffect(() => {
        selectedHostIdRef.current = selectedHostId;
    }, [selectedHostId]);
    // Mirror into a ref so the document-level keydown handler (which is only
    // re-subscribed on isOpen/onClose changes) always sees the live value.
    const connectingSessionIdRef = useRef<string | null>(null);
    useEffect(() => {
        connectingSessionIdRef.current = connectingSessionId;
    }, [connectingSessionId]);

    // --- Panel divider resize ---
    const [treePanelWidth, setTreePanelWidth] = useState(380);
    const startTreePanelWidthRef = useRef(treePanelWidth);

    const { startResize: handlePanelDividerMouseDown } = useResize({
        orientation: 'horizontal',
        onMove: (dx) => {
            setTreePanelWidth(Math.max(150, Math.min(500, startTreePanelWidthRef.current + dx)));
        },
    });

    const handlePanelDividerMouseDownWrapped = useCallback((e: React.MouseEvent) => {
        startTreePanelWidthRef.current = treePanelWidth;
        handlePanelDividerMouseDown(e);
    }, [treePanelWidth, handlePanelDividerMouseDown]);

    // --- Connection form state ---
    const [displayName, setDisplayName] = useState('');
    const [host, setHost] = useState('');
    const [port, setPort] = useState('22');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    // Privileged-mode password of a saved host. Never sent at connect — it is
    // only stored on the host entry, for the terminal's "send enable password".
    const [enablePassword, setEnablePassword] = useState('');
    // The credential set this host logs in with (ADR-027); '' = its own fields.
    // While one is chosen, the own fields above are kept in state (so switching
    // back restores them) but are neither shown nor saved.
    const [credentialId, setCredentialId] = useState('');
    const credentialSets = useCredentialSets();
    const credentialSetMissing = credentialId !== '' && !credentialSets.some((s) => s.id === credentialId);
    // The chosen set's username, decrypted for the read-only field.
    const [credentialSetUsername, setCredentialSetUsername] = useState('');
    useEffect(() => {
        if (!credentialId) return;
        let alive = true;
        void resolveCredentialSet(credentialId).then((r) => {
            if (alive) setCredentialSetUsername(r.kind === 'ok' ? r.username : '');
        });
        return () => {
            alive = false;
        };
    }, [credentialId, credentialSets]);
    // The host-tree form is SSH or Telnet; the serial dialog is always serial.
    // Kept apart so opening the serial dialog leaves the SSH / Telnet form as it was.
    const [formProtocol, setProtocol] = useState<NetworkProtocol>('ssh');
    const protocol: NetworkProtocol | 'serial' = kind === 'serial' ? 'serial' : formProtocol;
    const [isJumpbox, setIsJumpbox] = useState(false);
    const [jumpboxId, setJumpboxId] = useState('');
    // Per-connection "fixed terminal size" override (SSH/Telnet). 'default' follows
    // the global setting; 'on'/'off' force it for this connection/host.
    const [fixedTerminalSize, setFixedTerminalSize] = useState<FixedSizeTri>('default');

    // SSH-specific
    const [privateKeyPath, setPrivateKeyPath] = useState('');
    const [privateKeyPassphrase, setPrivateKeyPassphrase] = useState('');
    const [generateKeyOpen, setGenerateKeyOpen] = useState(false);
    // The keys in ~/.ssh, for the picker beside the private-key field. Only
    // walked while an SSH form is actually on screen.
    const sshKeys = useSshKeys(protocol === 'ssh');

    // Serial
    const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([]);
    const [serialPath, setSerialPath] = useState('');
    const [baudRate, setBaudRate] = useState('9600');
    const [dataBits, setDataBits] = useState('8');
    const [parity, setParity] = useState('none');
    const [stopBits, setStopBits] = useState('1');
    const [flowControl, setFlowControl] = useState('none');

    // Common
    const [encoding, setEncoding] = useState<Encoding>(settings.globalEncoding);

    // Track original state for dirty detection
    const [originalState, setOriginalState] = useState<{
        name: string;
        protocol: string;
        host: string;
        port: string;
        username: string;
        password: string;
        enablePassword: string;
        credentialId: string;
        isJumpbox: boolean;
        jumpboxId: string;
        privateKeyPath: string;
        privateKeyPassphrase: string;
        fixedTerminalSize: FixedSizeTri;
    } | null>(null);

    // A saved host's SNMP settings (Interface Traffic, MCP). Plaintext while
    // edited; `snmpOriginal` is the loaded form as JSON, for dirty detection.
    const [snmpForm, setSnmpForm] = useState<SnmpForm>(NO_SNMP_FORM);
    const [snmpOriginal, setSnmpOriginal] = useState(() => JSON.stringify(NO_SNMP_FORM));
    // The host's own SNMP login could not be decrypted. Until the user changes
    // the SNMP fields, saving keeps the stored one instead of blanking it.
    const [snmpUnreadable, setSnmpUnreadable] = useState(false);
    const loadSnmpForm = useCallback((form: SnmpForm, unreadable = false) => {
        setSnmpForm(form);
        setSnmpOriginal(JSON.stringify(form));
        setSnmpUnreadable(unreadable);
    }, []);
    const snmpDirty = JSON.stringify(snmpForm) !== snmpOriginal;

    // Per-modal-session draft for unsaved New Connection input. When the user
    // navigates from New Connection to a saved host, the in-progress form is
    // stashed here so they can come back to it via the banner × or pseudo-row.
    // Cleared on a successful connect.
    type NewConnectionDraft = {
        displayName: string;
        host: string;
        port: string;
        username: string;
        password: string;
        protocol: NetworkProtocol;
        credentialId: string;
        isJumpbox: boolean;
        jumpboxId: string;
        privateKeyPath: string;
        privateKeyPassphrase: string;
        encoding: Encoding;
        fixedTerminalSize: FixedSizeTri;
    };
    const [newConnectionDraft, setNewConnectionDraft] = useState<NewConnectionDraft | null>(null);

    // Session ids initiated from this dialog, mapped to a "keep form on connect"
    // flag. The subscription effect below (placed after resetForm because the
    // success branch uses it) watches the parent's `sessions` map. On a verified
    // 'connected' it resets the form ONLY when keepForm is false — a New
    // Connection (manual entry) keeps its values so the next open is pre-filled
    // for a similar host, while saved-host / GCP connects reset as before (their
    // decrypted plaintext password must not linger). Auth failures never reset,
    // so the user can fix credentials and retry.
    const initiatedSessionsRef = useRef<Map<string, boolean>>(new Map());

    // Set true once the active connecting session has been observed in the
    // `sessions` map at least once; guards the "record vanished" failure branch
    // against the brief window before the parent propagates the new record.
    const connectingSeenRef = useRef(false);

    const dispatchConnect = useCallback((payload: ConnectSubmitPayload, keepFormOnConnect = false) => {
        const result = onConnect(payload);
        if (typeof result === 'string' && result.length > 0) {
            initiatedSessionsRef.current.set(result, keepFormOnConnect);
            // Enter the in-dialog "connecting" state; the watch effect drives the
            // rest (close + focus on 'connected', inline error on failure).
            connectingSeenRef.current = false;
            setConnectError(null);
            setIapPhase(null);
            setConnectingSessionId(result);
        }
    }, [onConnect]);

    // Abort an in-progress connection: ask the host to tear down the session
    // and release its pane, then return the form to an editable state.
    // The dialog itself stays open (the user can fix and retry, or close).
    const handleCancelConnect = useCallback(() => {
        const id = connectingSessionIdRef.current;
        if (!id) return;
        onCancelConnect?.(id);
        initiatedSessionsRef.current.delete(id);
        setConnectingSessionId(null);
    }, [onCancelConnect]);


    /**
     * Where the close button and Escape both land. Mid-connect they cancel the
     * attempt and leave the dialog open — the only way to abandon a connection
     * that is taking too long.
     */
    const handleDialogClose = useCallback(() => {
        if (connectingSessionIdRef.current !== null) handleCancelConnect();
        else onClose();
    }, [handleCancelConnect, onClose]);
    /**
     * The selected node when it is a folder, else undefined.
     *
     * `findFolder` only ever returns folders, so a hit is the whole test — the
     * form panel shows the folder's contents instead of a connection form it
     * would otherwise render blank, with the banner claiming an edit that is
     * not happening.
     */
    const selectedFolder = useMemo(
        () => (selectedHostId === null ? undefined : findFolder(hostManager.tree, selectedHostId)),
        [hostManager.tree, selectedHostId],
    );

    // Available jumpbox hosts
    const jumpboxHosts = useMemo(() =>
        flattenHosts(hostManager.tree).filter(n => n.entry?.isJumpbox && n.entry.protocol === 'ssh'),
        [hostManager.tree]
    );

    // --- Keyboard handling ---
    useEffect(() => {
        if (!isOpen) return;
        const handler = (e: KeyboardEvent) => {
            // Escape now arrives through `<Dialog>`, which asks the dialog
            // stack whether this is the frontmost one. Only Enter is left here,
            // and it still has to stand aside for a nested modal.
            if (e.key !== 'Enter') return;
            if (containerRef.current?.querySelector('.dlg-overlay')) return;
            const connecting = connectingSessionIdRef.current !== null;
            // Don't re-submit while a connection is already in progress.
            if (connecting) return;
            const active = document.activeElement;
            const container = containerRef.current;
            if (!container) return;
            const inFormPanel = container.querySelector('.form-panel')?.contains(active);
            const inHostPanel = container.querySelector('.host-panel')?.contains(active);
            if (inFormPanel || (inHostPanel && selectedHostIdRef.current)) {
                e.preventDefault();
                formRef.current?.requestSubmit();
            }
        };
        document.addEventListener('keydown', handler);
        return () => {
            document.removeEventListener('keydown', handler);
            clearDecryptedCache();
        };
    }, [isOpen, onClose, handleCancelConnect]);

    // --- Async data loading per protocol ---
    useEffect(() => {
        if (!isOpen) return;
        let aborted = false;

        if (protocol === 'serial') {
            tauriService.listSerialPorts().then((ports) => {
                if (aborted) return;
                setSerialPorts(ports);
                if (ports.length > 0 && !serialPath) {
                    setSerialPath(ports[0].path);
                }
            }).catch(() => { /* non-fatal */ });
        }

        return () => { aborted = true; };
    }, [protocol, isOpen, serialPath]);

    // Sync displayName when the selected host is renamed in the tree
    useEffect(() => {
        if (!selectedHostId) return;
        const find = (nodes: HostTreeNode[]): HostTreeNode | undefined => {
            for (const n of nodes) {
                if (n.id === selectedHostId) return n;
                if (n.children) {
                    const f = find(n.children);
                    if (f) return f;
                }
            }
            return undefined;
        };
        const node = find(hostManager.tree);
        if (node && node.type === 'host') {
            setDisplayName(node.name); // eslint-disable-line react-hooks/set-state-in-effect
            setOriginalState(prev => prev ? { ...prev, name: node.name } : prev);
        }
    }, [hostManager.tree, selectedHostId]);

    /** The SNMP settings to write for host `id`. Both writers below rebuild the
     *  entry from scratch, so this must always be passed: the form's settings,
     *  or — while an undecryptable login is untouched — the stored ones. */
    const snmpToSave = (id: string): HostSnmp | undefined =>
        snmpUnreadable && !snmpDirty
            ? flattenHosts(hostManager.tree).find((n) => n.id === id)?.entry?.snmp
            : snmpFromForm(snmpForm);

    // --- Reset form ---
    const resetForm = useCallback(() => {
        setSelectedHostId(null);
        setOriginalState(null);
        setDisplayName('');
        setHost('');
        // Reset protocol to the New Connection default alongside its default
        // port. Resetting port to '22' without resetting protocol left a stale
        // protocol (e.g. telnet) paired with SSH's port — the "Telnet but port
        // 22" bug — because port only re-derives from the protocol <select>'s
        // onChange, not from a programmatic setProtocol.
        setProtocol('ssh');
        setPort('22');
        setUsername('');
        setPassword('');
        setEnablePassword('');
        setCredentialId('');
        setIsJumpbox(false);
        setJumpboxId('');
        setPrivateKeyPath('');
        setPrivateKeyPassphrase('');
        setFixedTerminalSize('default');
        loadSnmpForm(NO_SNMP_FORM);
    }, [loadSnmpForm]);

    // SSH or Telnet picked in the dock's New Session menu: a blank New
    // Connection form of that protocol. Keyed on the pick's NONCE (mirrored
    // through a ref, synced in its own effect) so picking the same protocol
    // again re-applies while a mere re-render leaves the user's edits alone —
    // without an exhaustive-deps suppression, which would make the React
    // Compiler skip this component.
    const initialProtocolRef = useRef(initialProtocol);
    useEffect(() => { initialProtocolRef.current = initialProtocol; }, [initialProtocol]);
    const initialProtocolNonce = initialProtocol?.nonce;
    useEffect(() => {
        const p = initialProtocolRef.current;
        if (!isOpen || !p || p.nonce !== initialProtocolNonce) return;
        /* eslint-disable react-hooks/set-state-in-effect */
        setNewConnectionDraft(null);
        resetForm();
        setProtocol(p.protocol);
        if (p.protocol === 'telnet') setPort('23');
        /* eslint-enable react-hooks/set-state-in-effect */
    }, [isOpen, initialProtocolNonce, resetForm]);

    // Subscription effect: watches the parent's sessions map for any session
    // initiated from this dialog transitioning to 'connected'. For saved-host /
    // GCP connects (keepForm === false) it clears the form + draft as before;
    // for a New Connection (keepForm === true) it keeps the entered values so
    // the next open is pre-filled for a similar host. Failure paths
    // ('error'/'disconnected') stop tracking but always preserve user input.
    useEffect(() => {
        if (!sessions) return;
        /* eslint-disable react-hooks/set-state-in-effect */

        // Drive the in-dialog connecting/error UI for the active attempt.
        const activeId = connectingSessionId;
        if (activeId) {
            const rec = sessions.get(activeId);
            if (rec) connectingSeenRef.current = true;
            const status = rec?.status;
            if (status === 'connected') {
                // Established: hand off to the host (close dialog + focus).
                setConnectError(null);
                setConnectingSessionId(null);
                onConnected?.(activeId);
            } else if (status === 'error' || status === 'disconnected') {
                // Failed: show the humanized reason inline; keep the form editable.
                setConnectError(rec?.errorMessage || t('sessionDialog.connectFailedGeneric'));
                setConnectingSessionId(null);
            } else if (!rec && connectingSeenRef.current) {
                // The record vanished (e.g. externally closed) before we saw a
                // terminal status — surface a generic failure rather than
                // spinning forever. The `seen` guard avoids the brief pre-propagation window.
                setConnectError(t('sessionDialog.connectFailedGeneric'));
                setConnectingSessionId(null);
            }
        }

        // Keep-form-on-connect reset semantics (independent of the UI above).
        for (const [id, keepForm] of Array.from(initiatedSessionsRef.current)) {
            const status = sessions.get(id)?.status;
            if (status === 'connected') {
                if (!keepForm) {
                    setNewConnectionDraft(null);
                    resetForm();
                }
                initiatedSessionsRef.current.delete(id);
            } else if (status === 'error' || status === 'disconnected') {
                initiatedSessionsRef.current.delete(id);
            }
        }
        /* eslint-enable react-hooks/set-state-in-effect */
    }, [sessions, resetForm, connectingSessionId, onConnected, t]);

    // Clear transient connection state when the dialog closes so a stale
    // "connecting" spinner or error message never bleeds into the next open.
    useEffect(() => {
        if (isOpen) return;
        /* eslint-disable react-hooks/set-state-in-effect */
        setConnectingSessionId(null);
        setConnectError(null);
        setIapPhase(null);
        /* eslint-enable react-hooks/set-state-in-effect */
    }, [isOpen]);

    // Subscribe to GCP/IAP connect-phase progress so the connecting spinner shows
    // a live phase label ("Registering SSH key…", "Starting IAP tunnel…", …)
    // instead of a static "Connecting…" during the long IAP pre-flight.
    useEffect(() => {
        let unlisten: undefined | (() => void);
        let cancelled = false;
        (async () => {
            const un = await tauriService.onIapConnectProgress((p) => {
                if (p.sessionId === connectingSessionIdRef.current) {
                    setIapPhase(p.phase);
                }
            });
            if (cancelled) {
                un();
                return;
            }
            unlisten = un;
        })();
        return () => {
            cancelled = true;
            if (unlisten) unlisten();
        };
    }, []);

    // --- Select a host from the tree ---
    const selectHostSeqRef = useRef(0);
    const handleSelectHost = async (node: HostTreeNode) => {
        // Only the newest selection may fill the form. Without this, a slow
        // DPAPI decrypt for host A finishing after a quick click on host B
        // wrote A's username and password next to B's address, and Connect
        // then sent A's password to B.
        const seq = ++selectHostSeqRef.current;
        setSelectedHostId(node.id);
        // Set by the newest selection only (below); an older one that is still
        // decrypting must not hold the form locked, or unlock it early.
        setIsDecrypting(false);
        if (node.type !== 'host' || !node.entry) {
            setOriginalState(null);
            setDisplayName('');
            setHost('');
            // Keep protocol/port in sync (see resetForm) — resetting port to
            // '22' without resetting protocol leaves a stale telnet + port 22.
            setProtocol('ssh');
            setPort('22');
            setUsername('');
            setPassword('');
            setEnablePassword('');
            setCredentialId('');
            setIsJumpbox(false);
            setJumpboxId('');
            setPrivateKeyPath('');
            setPrivateKeyPassphrase('');
            setFixedTerminalSize('default');
            loadSnmpForm(NO_SNMP_FORM);
            return;
        }

        // Legacy gcloud-iap entries are no longer editable from the Hosts tab —
        // creation/edit moved to the GCP tab and only supports one-shot
        // connections. Show the selection visually but leave the form blank so
        // the user doesn't accidentally save destructive changes.
        if (node.entry.protocol === 'gcloud-iap') {
            setOriginalState(null);
            setDisplayName(node.name);
            return;
        }

        const e = node.entry;
        setProtocol(e.protocol === 'telnet' ? 'telnet' : 'ssh');
        setHost(e.host ?? '');
        setPort(String(e.port ?? (e.protocol === 'ssh' ? 22 : 23)));

        // The host's own fields, even when it uses a credential set: they stay
        // in the form (hidden) so switching back to "own" shows what was there.
        const snmpOwn = snmpAuthOf(e.snmp);
        const anyEncrypted = [e.username, e.password, e.privateKeyPassphrase, e.enablePassword,
            snmpOwn?.community, snmpOwn?.authPassword, snmpOwn?.privPassword]
            .some((v) => !!v && isEncrypted(v));
        if (anyEncrypted) setIsDecrypting(true);
        const [own, snmpPlain] = await Promise.all([
            resolveHostCredentials(node.id, { ...e, credentialId: undefined }),
            snmpOwn ? decryptSnmpAuth(snmpOwn) : Promise.resolve(undefined),
        ]);
        if (seq !== selectHostSeqRef.current) return;
        if (anyEncrypted) setIsDecrypting(false);
        loadSnmpForm(snmpFormFrom(e.snmp, snmpPlain ?? undefined), snmpPlain === null);
        const { username: u, password: p, privateKeyPassphrase: kpp, enablePassword: ep } = own.kind === 'ok'
            ? own
            : { username: '', password: '', privateKeyPassphrase: '', enablePassword: '' };

        setUsername(u);
        setPassword(p);
        setEnablePassword(ep);
        setCredentialId(e.credentialId ?? '');
        setIsJumpbox(!!e.isJumpbox);
        setJumpboxId(e.jumpboxId ?? '');
        setPrivateKeyPath(e.privateKeyPath ?? '');
        setPrivateKeyPassphrase(kpp);
        const fixedTri = boolToTri(e.fixedTerminalSize);
        setFixedTerminalSize(fixedTri);

        setDisplayName(node.name);
        setOriginalState({
            name: node.name,
            protocol: e.protocol,
            host: e.host ?? '',
            port: String(e.port ?? (e.protocol === 'ssh' ? 22 : 23)),
            username: u,
            password: p,
            enablePassword: ep,
            credentialId: e.credentialId ?? '',
            isJumpbox: !!e.isJumpbox,
            jumpboxId: e.jumpboxId ?? '',
            privateKeyPath: e.privateKeyPath ?? '',
            privateKeyPassphrase: kpp,
            fixedTerminalSize: fixedTri,
        });
    };

    // --- GCP discovery tab: double-click connects immediately ---
    const handleActivateGcpInstance = useCallback(
        (sel: VmSelection) => {
            const { globalEncoding, gcpIapUsername } = useSettingsStore.getState();
            const config: GcloudIapConnectionConfig = {
                project: sel.project,
                zone: sel.zone,
                instance: sel.instance,
                encoding: globalEncoding,
                // Default to auto-start for one-shot connections from the GCP
                // tab — the user explicitly chose this VM, so prompting again
                // would be churn.
                autoStart: true,
                username: resolveIapUsername(undefined, gcpIapUsername),
            };
            dispatchConnect({
                displayName: `IAP ${sel.instance}`,
                protocol: 'gcloud-iap',
                config,
            }, false);
        },
        [dispatchConnect],
    );

    // --- Double-click: connect immediately ---
    const handleDoubleClickHost = useCallback(async (node: HostTreeNode) => {
        if (node.type !== 'host' || !node.entry) return;
        const e = node.entry;
        const globalEncoding = useSettingsStore.getState().globalEncoding;

        // Fast path: IAP hosts have no credentials to decrypt — gcloud handles
        // authentication entirely.
        if (e.protocol === 'gcloud-iap' && e.iapTunnel) {
            const config: GcloudIapConnectionConfig = {
                project: e.iapTunnel.project,
                zone: e.iapTunnel.zone,
                instance: e.iapTunnel.instance,
                encoding: globalEncoding,
                autoStart: !!e.iapTunnel.autoStart,
                // IAP entries never carry an encrypted username (gcloud handles
                // auth), so this fast path needs no decryption.
                username: resolveIapUsername(
                    e.username,
                    useSettingsStore.getState().gcpIapUsername,
                ),
            };
            // Fall back to a generated label when the tree node has no name
            // (e.g. the user double-clicked an unnamed entry created from the
            // host-tree "+" modal). An empty tab title is unfriendly.
            const fallbackName = `IAP ${e.iapTunnel.instance}`;
            const displayName = node.name?.trim() || fallbackName;
            dispatchConnect({ displayName, protocol: 'gcloud-iap', config }, false);
            return;
        }

        if (e.protocol === 'gcloud-iap') return;

        const creds = await resolveHostCredentials(node.id, e);
        if (creds.kind !== 'ok') {
            setConnectError(t(creds.kind === 'missingSet'
                ? 'sessionDialog.credentialSetMissing'
                : 'sessionDialog.credentialSetUnreadable'));
            return;
        }
        const via = await resolveJumpbox(e.jumpboxId, node.id, hostManager.tree);
        if (via.kind !== 'ok') {
            setConnectError(t(JUMPBOX_ERROR_KEYS[via.kind]));
            return;
        }
        const payload: ConnectSubmitPayload = {
            displayName: node.name,
            protocol: e.protocol,
            config: buildNetworkConfig(e, creds, via.route),
            hostNodeId: node.id,
        };
        dispatchConnect(payload, false);
    }, [dispatchConnect, hostManager.tree, t]);

    // --- "Open All": connect every host beneath a folder (recursively) ---
    // Reuses the single-host path per host. Sequential `await` keeps any DPAPI
    // decrypt prompts from overlapping. The first connect closes this dialog, but
    // `dispatchConnect → onConnect` lives in App, so the rest still open.
    const handleOpenAllHostsInFolder = useCallback(async (folder: HostTreeNode) => {
        for (const host of flattenHosts(folder.children ?? [])) {
            await handleDoubleClickHost(host);
        }
    }, [handleDoubleClickHost]);

    // --- Dirty check ---
    const isDirty = originalState !== null && (
        originalState.name !== displayName ||
        originalState.protocol !== protocol ||
        originalState.host !== host ||
        originalState.port !== String(port) ||
        originalState.username !== username ||
        originalState.password !== password ||
        originalState.enablePassword !== enablePassword ||
        originalState.credentialId !== credentialId ||
        originalState.isJumpbox !== isJumpbox ||
        originalState.jumpboxId !== jumpboxId ||
        originalState.privateKeyPath !== privateKeyPath ||
        originalState.privateKeyPassphrase !== privateKeyPassphrase ||
        originalState.fixedTerminalSize !== fixedTerminalSize ||
        snmpDirty
    );

    // When no host is selected, dirty means the user has typed something into
    // the main connection fields. Used to gate the discard-confirmation when
    // switching to a different target.
    const hasUnselectedFieldFilled = !!(
        displayName.trim() ||
        host.trim() ||
        username.trim() ||
        password ||
        credentialId ||
        jumpboxId ||
        isJumpbox ||
        privateKeyPath.trim() ||
        privateKeyPassphrase
    );

    // --- Switch-target flow (banner ×, tree pseudo-row, other-host click) ---
    type SwitchTarget = { kind: 'new' } | { kind: 'host'; node: HostTreeNode };
    const [pendingSwitch, setPendingSwitch] = useState<SwitchTarget | null>(null);
    /** A result the host tree reports (export / import / move), shown inline
     *  above the tree: the toast stack sits below dialogs and would be hidden. */
    const [hostTreeMessage, setHostTreeMessage] = useState<{ type: 'error' | 'success' | 'info'; title: string | undefined; message: string } | null>(null);
    const handleHostTreeMessage = useCallback(
        (type: 'error' | 'success' | 'info', title: string | undefined, message: string) => setHostTreeMessage({ type, title, message }),
        [],
    );

    const captureDraft = (): NewConnectionDraft => ({
        displayName, host, port, username, password, protocol: formProtocol,
        credentialId, isJumpbox, jumpboxId, privateKeyPath, privateKeyPassphrase,
        encoding, fixedTerminalSize,
    });

    const restoreDraft = (draft: NewConnectionDraft) => {
        setSelectedHostId(null);
        setOriginalState(null);
        setDisplayName(draft.displayName);
        setHost(draft.host);
        setPort(draft.port);
        setUsername(draft.username);
        setPassword(draft.password);
        // A New Connection has no saved host to hold one.
        setEnablePassword('');
        setProtocol(draft.protocol);
        setCredentialId(draft.credentialId);
        setIsJumpbox(draft.isJumpbox);
        setJumpboxId(draft.jumpboxId);
        setPrivateKeyPath(draft.privateKeyPath);
        setPrivateKeyPassphrase(draft.privateKeyPassphrase);
        setEncoding(draft.encoding);
        setFixedTerminalSize(draft.fixedTerminalSize);
        loadSnmpForm(NO_SNMP_FORM);
    };

    const applySwitch = (target: SwitchTarget) => {
        const leavingNew = originalState === null;
        const goingNew = target.kind === 'new';

        // Stash the unsaved New Connection input before navigating away so the
        // user can recover it via the banner × / pseudo-row later.
        if (leavingNew && !goingNew && hasUnselectedFieldFilled) {
            setNewConnectionDraft(captureDraft());
        }

        if (target.kind === 'new') {
            if (newConnectionDraft) {
                restoreDraft(newConnectionDraft);
                setNewConnectionDraft(null);
            } else {
                resetForm();
            }
        } else {
            void handleSelectHost(target.node);
        }
    };

    const requestSwitchTarget = (target: SwitchTarget) => {
        // Selecting the already-selected host is a no-op; don't prompt.
        if (target.kind === 'host' && target.node.id === selectedHostId) {
            applySwitch(target);
            return;
        }
        // Already in New Connection mode and there's no draft to restore — no-op.
        if (target.kind === 'new' && selectedHostId === null) {
            return;
        }
        // Only confirm when editing a saved host with unsaved changes. New
        // Connection input is preserved via the draft, so no prompt is needed.
        if (originalState !== null && isDirty) {
            setPendingSwitch(target);
        } else {
            applySwitch(target);
        }
    };

    const handleHostTreeSelect = (node: HostTreeNode) => requestSwitchTarget({ kind: 'host', node });
    const handleNewConnectionRequest = () => requestSwitchTarget({ kind: 'new' });

    /**
     * Clicking the dialog's own blank space means "start a new connection".
     *
     * Guarded, because a drag that starts on the resize grip or the panel
     * divider and ends anywhere else inside the dialog fires a click whose
     * target is the dialog itself — which used to wipe the form (or raise the
     * discard-changes prompt) just for resizing. The allow-list below still
     * matters on its own: a press-and-release on the divider without moving is
     * a genuine same-target click, and must not reset the form either.
     */
    const blankAreaClickProps = useDragSafeClick<HTMLDivElement>((e) => {
        const target = e.target as HTMLElement;
        // Anything inside a dialog opened on top of this one. This used to be a
        // list of their overlay class names, which had to be extended for every
        // new nested dialog and silently blanked the form when someone forgot.
        // Now they share one class, so the question is structural: did the
        // click land inside a dialog that this one contains?
        const nested = target.closest('.dlg-overlay');
        if (nested && e.currentTarget.contains(nested)) return;
        if (target.closest(
            '.form-panel, .host-tree-row, .host-tree-toolbar, .host-tree-filter, .context-menu,' +
            ' .drf-edge, .panel-divider'
        )) return;
        handleNewConnectionRequest();
    });

    // --- Save changes to host entry ---
    const handleSave = async (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!selectedHostId || !isDirty) return;

        let finalU = username;
        let finalP = password;
        let finalKpp = privateKeyPassphrase;
        let finalEp = enablePassword;

        if (isEncrypted(finalU) || isEncrypted(finalP) || isEncrypted(finalKpp) || isEncrypted(finalEp)) {
            const cached = getCachedCredential(selectedHostId);
            const needsDecryption = [undefined, undefined, undefined, undefined] as (string | undefined)[];
            if (isEncrypted(finalU)) {
                if (cached?.username !== undefined) finalU = cached.username;
                else needsDecryption[0] = finalU;
            }
            if (isEncrypted(finalP)) {
                if (cached?.password !== undefined) finalP = cached.password;
                else needsDecryption[1] = finalP;
            }
            if (isEncrypted(finalKpp)) {
                if (cached?.privateKeyPassphrase !== undefined) finalKpp = cached.privateKeyPassphrase;
                else needsDecryption[2] = finalKpp;
            }
            if (isEncrypted(finalEp)) {
                if (cached?.enablePassword !== undefined) finalEp = cached.enablePassword;
                else needsDecryption[3] = finalEp;
            }
            if (needsDecryption.some(val => val !== undefined)) {
                setIsDecrypting(true);
                const [decU, decP, decKpp, decEp] = await decryptBatch(needsDecryption);
                if (decU !== undefined) { finalU = decU; setUsername(decU); }
                if (decP !== undefined) { finalP = decP; setPassword(decP); }
                if (decKpp !== undefined) { finalKpp = decKpp; setPrivateKeyPassphrase(decKpp); }
                if (decEp !== undefined) { finalEp = decEp; setEnablePassword(decEp); }
                setIsDecrypting(false);
            }
        }

        setOriginalState({
            name: displayName,
            protocol,
            host,
            port: String(port),
            username: finalU,
            password: finalP,
            enablePassword: finalEp,
            credentialId,
            isJumpbox,
            jumpboxId,
            privateKeyPath,
            privateKeyPassphrase: finalKpp,
            fixedTerminalSize,
        });
        const snmpSaved = snmpToSave(selectedHostId);

        const isSsh = protocol === 'ssh';
        // With a credential set chosen the host keeps no login of its own
        // (ADR-027): no stale secret is left behind on the entry.
        const useSet = credentialId !== '';
        const entry: HostEntry = {
            protocol: protocol as 'ssh' | 'telnet',
            host,
            port: parseInt(port),
            username: useSet ? undefined : (isSsh || protocol === 'telnet') ? finalU : undefined,
            password: useSet ? undefined : (isSsh || protocol === 'telnet') ? finalP : undefined,
            enablePassword: useSet ? undefined : finalEp || undefined,
            credentialId: credentialId || undefined,
            isJumpbox: isSsh ? (isJumpbox || undefined) : undefined,
            jumpboxId: jumpboxId || undefined,
            privateKeyPath: isSsh ? (privateKeyPath || undefined) : undefined,
            privateKeyPassphrase: isSsh ? (finalKpp || undefined) : undefined,
            fixedTerminalSize: triToBool(fixedTerminalSize),
            snmp: snmpSaved,
        };

        hostManager.editNode(selectedHostId, { name: displayName, entry });
        // What was saved is the new clean state. A login typed over one that
        // could not be decrypted has replaced it.
        if (snmpDirty) setSnmpUnreadable(false);
        setSnmpOriginal(JSON.stringify(snmpForm));
    };

    // Only a saved host holds SNMP settings (Interface Traffic and MCP start
    // from them). A bad port is stopped here: it would be stored as 161.
    const showSnmp = selectedHostId !== null && originalState !== null && (protocol === 'ssh' || protocol === 'telnet');
    const snmpPortBad = showSnmp && snmpPortInvalid(snmpForm);

    // --- Submit: connect ---
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        // A connection is already in progress — ignore re-submits (Enter key,
        // double-click) until it resolves or is cancelled.
        if (connectingSessionIdRef.current !== null) return;
        // The Connect button is disabled while a login decrypts, but Enter calls
        // requestSubmit() and does not look at the button. The fields still hold
        // the previous host's login then.
        if (isDecrypting) return;
        // Clear any prior failure so a fresh attempt starts with a clean slate.
        setConnectError(null);

        // Front-end validation. Catches obvious mistakes (empty host, bad
        // port, CRLF injection) before the backend has to.
        const validationError = ((): string | null => {
            if (protocol === 'ssh' || protocol === 'telnet') {
                const h = host.trim();
                if (!h) return t('sessionDialog.validation.hostRequired');
                if (/[\s\r\n\0]/.test(h)) return t('sessionDialog.validation.hostInvalidWhitespace');
                const p = parseInt(port, 10);
                if (!Number.isInteger(p) || p < 1 || p > 65535) {
                    return t('sessionDialog.validation.portRange');
                }
                if (protocol === 'ssh' && !credentialId && !username.trim()) {
                    return t('sessionDialog.validation.usernameRequiredSsh');
                }
                if (/[\r\n\0]/.test(username)) {
                    return t('sessionDialog.validation.usernameInvalidNewline');
                }
                // Enter submits the form even while the Connect button is disabled.
                if (snmpPortBad) return `SNMP: ${t('sessionDialog.validation.portRange')}`;
            }
            return null;
        })();
        if (validationError) {
            // Shown in the dialog's status line (the same place a failed connect
            // reports); the dialog stays open so the user can correct it.
            setConnectError(validationError);
            return;
        }

        let finalU = username;
        let finalP = password;
        // Resolve the SSH key passphrase too — not just username/password.
        // Omitting it meant an encrypted passphrase was handed to the backend
        // verbatim, so key auth failed for any host whose passphrase was stored
        // encrypted. Mirrors handleSave's three-credential resolution.
        let finalKpp = privateKeyPassphrase;
        // Not sent to the backend; resolved only so the entry rebuilt below
        // keeps it (an encrypted value is saved back as the plaintext it is).
        let finalEp = enablePassword;
        // The serial dialog sends none of these; a saved host's ciphertext left
        // in the SSH / Telnet form is not worth a DPAPI round-trip.
        if (protocol !== 'serial' && (isEncrypted(finalU) || isEncrypted(finalP) || isEncrypted(finalKpp) || isEncrypted(finalEp))) {
            const cached = selectedHostId ? getCachedCredential(selectedHostId) : undefined;
            const needsDecryption = [undefined, undefined, undefined, undefined] as (string | undefined)[];
            if (isEncrypted(finalU)) {
                if (cached?.username !== undefined) finalU = cached.username;
                else needsDecryption[0] = finalU;
            }
            if (isEncrypted(finalP)) {
                if (cached?.password !== undefined) finalP = cached.password;
                else needsDecryption[1] = finalP;
            }
            if (isEncrypted(finalKpp)) {
                if (cached?.privateKeyPassphrase !== undefined) finalKpp = cached.privateKeyPassphrase;
                else needsDecryption[2] = finalKpp;
            }
            if (isEncrypted(finalEp)) {
                if (cached?.enablePassword !== undefined) finalEp = cached.enablePassword;
                else needsDecryption[3] = finalEp;
            }
            if (needsDecryption.some(val => val !== undefined)) {
                setIsDecrypting(true);
                const [decU, decP, decKpp, decEp] = await decryptBatch(needsDecryption);
                if (decU !== undefined) { finalU = decU; setUsername(decU); }
                if (decP !== undefined) { finalP = decP; setPassword(decP); }
                if (decKpp !== undefined) { finalKpp = decKpp; setPrivateKeyPassphrase(decKpp); }
                if (decEp !== undefined) { finalEp = decEp; setEnablePassword(decEp); }
                setIsDecrypting(false);
            }
        }

        // The login actually sent. From the credential set when one is chosen
        // (ADR-027); the own fields above are then only kept for the form.
        let connectU = finalU;
        let connectP = finalP;
        if (credentialId && protocol !== 'serial') {
            const r = await resolveCredentialSet(credentialId);
            if (r.kind !== 'ok') {
                setConnectError(t(r.kind === 'missing'
                    ? 'sessionDialog.credentialSetMissing'
                    : 'sessionDialog.credentialSetUnreadable'));
                return;
            }
            connectU = r.username;
            connectP = r.password;
            if (protocol === 'ssh' && !connectU.trim()) {
                setConnectError(t('sessionDialog.validation.usernameRequiredSsh'));
                return;
            }
        }

        // Resolved before anything is saved or sent: an unusable jumpbox stops the
        // connect instead of falling back to a direct one.
        const via = protocol === 'serial'
            ? { kind: 'ok' as const, route: {} }
            : await resolveJumpbox(jumpboxId, selectedHostId, hostManager.tree);
        if (via.kind !== 'ok') {
            setConnectError(t(JUMPBOX_ERROR_KEYS[via.kind]));
            return;
        }

        // Persist credential changes back to the selected tree node. This rebuilds
        // the entry from scratch (does NOT spread the old one), so every field the
        // user can set — including fixedTerminalSize — must be included or it is
        // silently dropped on connect.
        if (selectedHostId && (protocol === 'ssh' || protocol === 'telnet')) {
            const isSsh = protocol === 'ssh';
            const useSet = credentialId !== '';
            const entry: HostEntry = {
                protocol: protocol as 'ssh' | 'telnet',
                host,
                port: parseInt(port),
                username: useSet ? undefined : finalU,
                password: useSet ? undefined : finalP,
                enablePassword: useSet ? undefined : finalEp || undefined,
                credentialId: credentialId || undefined,
                isJumpbox: isSsh ? (isJumpbox || undefined) : undefined,
                jumpboxId: jumpboxId || undefined,
                privateKeyPath: isSsh ? (privateKeyPath || undefined) : undefined,
                privateKeyPassphrase: isSsh ? (finalKpp || undefined) : undefined,
                fixedTerminalSize: triToBool(fixedTerminalSize),
                snmp: snmpToSave(selectedHostId),
            };
            const patchTree = (nodes: HostTreeNode[], id: string): HostTreeNode[] =>
                nodes.map(n => {
                    if (n.id === id) return { ...n, entry };
                    if (n.children) return { ...n, children: patchTree(n.children, id) };
                    return n;
                });
            await hostManager.saveTree(patchTree(hostManager.tree, selectedHostId));
        }

        const sshKeepAlive = settings.sshKeepAliveEnabled ? settings.sshKeepAliveInterval : 0;
        const telnetKeepAlive = settings.telnetKeepAliveEnabled ? settings.telnetKeepAliveInterval : 0;
        const sshConnectTimeout = settings.sshConnectTimeoutSecs;
        const telnetConnectTimeout = settings.telnetConnectTimeoutSecs;
        const buildName = (): string => {
            // A saved host's name may still sit in the SSH / Telnet form; it is
            // not this serial connection's name.
            if (displayName && protocol !== 'serial') return displayName;
            switch (protocol) {
                case 'ssh':
                case 'telnet': {
                    const u = connectU.trim();
                    return `${protocol.toUpperCase()} ${u ? u + '@' : ''}${host.trim()}:${port}`;
                }
                case 'serial':
                    return t('sessionDialog.serialTabName', { path: serialPath, baud: baudRate });
            }
        };

        // A New Connection (no saved host selected) keeps its form values after
        // a successful connect so the next open is pre-filled for a similar host.
        // Editing/connecting a saved host resets as before.
        // The serial dialog never edits a saved host, whatever the SSH / Telnet
        // form has selected.
        const isNewConnection = protocol === 'serial' || selectedHostId === null;

        switch (protocol) {
            case 'ssh': {
                const config: SshConnectionConfig = {
                    host: host.trim(),
                    port: parseInt(port),
                    username: connectU.trim(),
                    password: connectP || undefined,
                    privateKeyPath: privateKeyPath || undefined,
                    privateKeyPassphrase: finalKpp || undefined,
                    encoding,
                    keepaliveIntervalSecs: sshKeepAlive,
                    connectTimeoutSecs: sshConnectTimeout,
                    fixedTerminalSize: triToBool(fixedTerminalSize),
                    ...via.route,
                };
                dispatchConnect(
                    { displayName: buildName(), protocol, config, hostNodeId: selectedHostId ?? undefined },
                    isNewConnection
                );
                break;
            }
            case 'telnet': {
                const config: TelnetConnectionConfig = {
                    host: host.trim(),
                    port: parseInt(port),
                    username: connectU.trim() || undefined,
                    password: connectP || undefined,
                    encoding,
                    keepaliveIntervalSecs: telnetKeepAlive,
                    connectTimeoutSecs: telnetConnectTimeout,
                    fixedTerminalSize: triToBool(fixedTerminalSize),
                    ...via.route,
                };
                dispatchConnect(
                    { displayName: buildName(), protocol, config, hostNodeId: selectedHostId ?? undefined },
                    isNewConnection
                );
                break;
            }
            case 'serial': {
                const config: SerialConnectionConfig = {
                    path: serialPath.trim(),
                    baudRate: parseInt(baudRate, 10),
                    dataBits,
                    parity,
                    stopBits,
                    flowControl,
                    encoding,
                };
                dispatchConnect({ displayName: buildName(), protocol, config }, isNewConnection);
                break;
            }
        }

        // Form values intentionally persist across modal close — auth
        // success/failure is reported asynchronously by the backend, so the
        // form stays around for retry. For a New Connection they also persist
        // after a *successful* connect (keepForm=true above) so the next open is
        // pre-filled for a similar host; only saved-host connects are reset by
        // the sessions subscription effect above on 'connected'.
    };

    const handleBrowseKey = async () => {
        const selected = await tauriService.selectFile(t('sessionDialog.browseKeyTitle'));
        if (selected) {
            setPrivateKeyPath(selected);
        }
    };

    /**
     * Sentinel for the picker's last entry. Cannot collide with a key's value,
     * which is always an absolute path.
     */
    const GENERATE_KEY_OPTION = '__generate__';
    /** Sentinel for the credential picker's "Manage…" entry; never a set id (UUIDs). */
    const MANAGE_CREDENTIALS_OPTION = '__manage__';

    const handlePickKey = (value: string) => {
        if (value === '') return;
        if (value === GENERATE_KEY_OPTION) {
            setGenerateKeyOpen(true);
            return;
        }
        setPrivateKeyPath(value);
    };

    const canSubmit = !snmpPortBad && (() => {
        switch (protocol) {
            case 'ssh':
                return host.trim().length > 0 && parseInt(port) > 0 && parseInt(port) <= 65535
                    && (credentialId !== '' || username.trim().length > 0);
            case 'telnet':
                return host.trim().length > 0 && parseInt(port) > 0 && parseInt(port) <= 65535;
            case 'serial':
                return serialPath.trim().length > 0;
        }
    })();

    if (!isOpen) return null;

    // The connection form: SSH / Telnet beside the host tree, or alone in the
    // serial dialog.
    const connectForm = (
        <form ref={formRef} onSubmit={handleSubmit}>
            <fieldset disabled={isDecrypting} style={{ border: 'none', padding: 0, margin: 0 }}>
                {/* Display Name (only when a host is selected) */}
                {originalState !== null && protocol !== 'serial' && (
                    <div className="form-group">
                        <label>{t('sessionDialog.nameLabel')}</label>
                        <input
                            type="text"
                            value={displayName}
                            onChange={e => setDisplayName(e.target.value)}
                            placeholder={t('sessionDialog.namePlaceholder')}
                        />
                    </div>
                )}

                {/* SSH / Telnet switch */}
                {protocol !== 'serial' && (
                    <div className="form-group">
                        <div className="protocol-switch" role="group" aria-label={t('sessionDialog.protocolLabel')}>
                            {(['ssh', 'telnet'] as const).map(p => (
                                <button
                                    key={p}
                                    type="button"
                                    aria-pressed={protocol === p}
                                    className={`protocol-switch-btn${protocol === p ? ' active' : ''}`}
                                    onClick={() => {
                                        if (p === protocol) return;
                                        setProtocol(p);
                                        setPort(p === 'ssh' ? '22' : '23');
                                        if (p !== 'ssh') setIsJumpbox(false);
                                    }}
                                >
                                    {p === 'ssh' ? 'SSH' : 'Telnet'}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {/* Jumpbox checkbox */}
                {selectedHostId && protocol === 'ssh' && (
                    <div className="form-group form-group-checkbox">
                        <label>
                            <input
                                type="checkbox"
                                checked={isJumpbox}
                                onChange={e => setIsJumpbox(e.target.checked)}
                                disabled={protocol !== 'ssh'}
                            />
                            {t('sessionDialog.useAsJumpbox')}
                        </label>
                    </div>
                )}

                {/* SSH/Telnet fields */}
                {NETWORK_PROTOCOLS.has(protocol) && (
                    <>
                        <div className="form-row">
                            <div className="form-group" style={{ flex: 3 }}>
                                <label>{t('sessionDialog.hostLabel')}</label>
                                <input
                                    type="text"
                                    value={host}
                                    onChange={e => setHost(e.target.value)}
                                    placeholder={t('sessionDialog.hostPlaceholder')}
                                    required
                                    autoFocus
                                />
                            </div>
                            <div className="form-group" style={{ flex: 1 }}>
                                <label>{t('sessionDialog.portLabel')}</label>
                                <input
                                    type="number"
                                    value={port}
                                    onChange={e => setPort(e.target.value)}
                                    required
                                />
                            </div>
                        </div>
                        <div className="form-group">
                            <label>{t('sessionDialog.credentialLabel')}</label>
                            <select
                                value={credentialId}
                                onChange={e => {
                                    if (e.target.value === MANAGE_CREDENTIALS_OPTION) {
                                        onManageCredentials?.();
                                        return;
                                    }
                                    setCredentialId(e.target.value);
                                }}
                            >
                                <option value="">{t('sessionDialog.credentialOwn')}</option>
                                {credentialSets.filter(s => setHasLogin(s) || s.id === credentialId).map(s => (
                                    <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                                {credentialSetMissing && (
                                    <option value={credentialId}>{t('sessionDialog.credentialSetMissingOption')}</option>
                                )}
                                {onManageCredentials && (
                                    <option value={MANAGE_CREDENTIALS_OPTION}>{t('sessionDialog.credentialManage')}</option>
                                )}
                            </select>
                        </div>
                        <div className="form-group">
                            <label>{t('sessionDialog.usernameLabel')}</label>
                            {credentialId ? (
                                <input type="text" value={credentialSetUsername} disabled readOnly />
                            ) : (
                                <input
                                    type="text"
                                    value={isDecrypting ? t('sessionDialog.decrypting') : username}
                                    onChange={e => setUsername(e.target.value)}
                                    className={isDecrypting ? 'decrypting-placeholder' : ''}
                                    disabled={isDecrypting}
                                    autoComplete="off"
                                    required={protocol === 'ssh'}
                                />
                            )}
                        </div>
                        {!credentialId && (
                        <div className="form-group">
                            <label>{t('sessionDialog.passwordLabel')}</label>
                            <input
                                type="password"
                                value={isDecrypting ? t('sessionDialog.decrypting') : password}
                                onChange={e => setPassword(e.target.value)}
                                className={isDecrypting ? 'decrypting-placeholder' : ''}
                                disabled={isDecrypting}
                                autoComplete="new-password"
                            />
                        </div>
                        )}
                        {/* Only a saved host can hold one: the terminal reads it
                            back from the host entry, never from the connection.
                            A host on a credential set takes the set's. */}
                        {selectedHostId !== null && originalState !== null && !credentialId && (
                            <div className="form-group">
                                <label>{t('sessionDialog.enablePasswordLabel')}</label>
                                <input
                                    type="password"
                                    value={isDecrypting ? t('sessionDialog.decrypting') : enablePassword}
                                    onChange={e => setEnablePassword(e.target.value)}
                                    className={isDecrypting ? 'decrypting-placeholder' : ''}
                                    disabled={isDecrypting}
                                    autoComplete="new-password"
                                />
                            </div>
                        )}
                        {(jumpboxHosts.length > 0 || jumpboxId !== '') && (
                            <div className="form-group">
                                <label>{t('sessionDialog.jumpboxLabel')}</label>
                                <select
                                    value={jumpboxId}
                                    onChange={e => setJumpboxId(e.target.value)}
                                >
                                    <option value="">{t('sessionDialog.directConnection')}</option>
                                    {/* Shown so a jumpbox that is gone is visible and can be cleared. */}
                                    {jumpboxId !== '' && !jumpboxHosts.some(jb => jb.id === jumpboxId && jb.id !== selectedHostId) && (
                                        <option value={jumpboxId}>{t('sessionDialog.jumpboxMissingOption')}</option>
                                    )}
                                    {jumpboxHosts
                                        .filter(jb => jb.id !== selectedHostId)
                                        .map(jb => (
                                            <option key={jb.id} value={jb.id}>
                                                {jb.name}
                                            </option>
                                        ))
                                    }
                                </select>
                            </div>
                        )}
                    </>
                )}

                {/* SSH-specific fields */}
                {protocol === 'ssh' && (
                    <>
                        <div className="form-group">
                            <label>{t('sessionDialog.privateKeyPathLabel')}</label>
                            <div className="connect-form-inline">
                                <input
                                    type="text"
                                    value={privateKeyPath}
                                    onChange={(e) => setPrivateKeyPath(e.target.value)}
                                    placeholder={t('sessionDialog.privateKeyPathPlaceholder')}
                                />
                                <button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={handleBrowseKey}
                                >
                                    {t('common.browse')}
                                </button>
                            {/* The free-text field and Browse stay: plenty of
                                people keep keys outside ~/.ssh, and this picker
                                must not take that away. It resets to its
                                placeholder after each pick, because the field
                                above is what actually holds the choice. */}
                            {sshKeys.available && sshKeys.keys.length > 0 && (
                                <select
                                    className="connect-key-picker"
                                    value=""
                                    onChange={(e) => handlePickKey(e.target.value)}
                                    aria-label={t('sessionDialog.keyPickerLabel')}
                                >
                                    <option value="">
                                        {t('sessionDialog.keyPickerNone')}
                                    </option>
                                    {sshKeys.keys.map(k => (
                                        <option key={k.name} value={k.path}>
                                            {k.name}
                                        </option>
                                    ))}
                                    <option value={GENERATE_KEY_OPTION}>
                                        {t('sessionDialog.keyPickerGenerate')}
                                    </option>
                                </select>
                            )}
                            {sshKeys.available && sshKeys.keys.length === 0 && (
                                <button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={() => setGenerateKeyOpen(true)}
                                >
                                    {t('sessionDialog.keyPickerGenerate')}
                                </button>
                            )}
                            </div>
                        </div>
                        <div className="form-group">
                            <label>{t('sessionDialog.privateKeyPassphraseLabel')}</label>
                            <input
                                type="password"
                                value={privateKeyPassphrase}
                                onChange={(e) => setPrivateKeyPassphrase(e.target.value)}
                            />
                        </div>
                    </>
                )}

                {/* Serial fields */}
                {protocol === 'serial' && (
                    <>
                        <div className="form-group">
                            <label>{t('sessionDialog.serialPortLabel')}</label>
                            {serialPorts.length > 0 ? (
                                <select value={serialPath} onChange={(e) => setSerialPath(e.target.value)}>
                                    {serialPorts.map((p) => (
                                        <option key={p.path} value={p.path}>
                                            {p.displayName ? `${p.path} (${p.displayName})` : p.path}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <input
                                    type="text"
                                    value={serialPath}
                                    onChange={(e) => setSerialPath(e.target.value)}
                                    placeholder={t('sessionDialog.serialPortPlaceholder')}
                                    autoFocus
                                />
                            )}
                        </div>
                        <div className="form-row">
                            <div className="form-group form-group-half">
                                <label>{t('sessionDialog.baudRateLabel')}</label>
                                <select value={baudRate} onChange={(e) => setBaudRate(e.target.value)}>
                                    <option value="9600">9600</option>
                                    <option value="19200">19200</option>
                                    <option value="38400">38400</option>
                                    <option value="57600">57600</option>
                                    <option value="115200">115200</option>
                                </select>
                            </div>
                            <div className="form-group form-group-half">
                                <label>{t('sessionDialog.dataBitsLabel')}</label>
                                <select value={dataBits} onChange={(e) => setDataBits(e.target.value)}>
                                    <option value="8">8</option>
                                    <option value="7">7</option>
                                    <option value="6">6</option>
                                    <option value="5">5</option>
                                </select>
                            </div>
                        </div>
                        <div className="form-row">
                            <div className="form-group form-group-half">
                                <label>{t('sessionDialog.parityLabel')}</label>
                                <select value={parity} onChange={(e) => setParity(e.target.value)}>
                                    <option value="none">{t('sessionDialog.parity.none')}</option>
                                    <option value="odd">{t('sessionDialog.parity.odd')}</option>
                                    <option value="even">{t('sessionDialog.parity.even')}</option>
                                </select>
                            </div>
                            <div className="form-group form-group-half">
                                <label>{t('sessionDialog.stopBitsLabel')}</label>
                                <select value={stopBits} onChange={(e) => setStopBits(e.target.value)}>
                                    <option value="1">1</option>
                                    <option value="2">2</option>
                                </select>
                            </div>
                        </div>
                        <div className="form-group">
                            <label>{t('sessionDialog.flowControlLabel')}</label>
                            <select value={flowControl} onChange={(e) => setFlowControl(e.target.value)}>
                                <option value="none">{t('sessionDialog.flowControl.none')}</option>
                                <option value="xon/xoff">XON/XOFF</option>
                                <option value="rts/cts">RTS/CTS</option>
                            </select>
                        </div>
                    </>
                )}

                {/* Encoding */}
                <div className="form-group">
                    <label>{t('sessionDialog.encodingLabel')}</label>
                    <select
                        value={encoding}
                        onChange={(e) => setEncoding(e.target.value as Encoding)}
                    >
                        <option value="utf8">UTF-8</option>
                        <option value="shift_jis">Shift_JIS</option>
                        <option value="euc-jp">EUC-JP</option>
                    </select>
                </div>

                {/* Fixed terminal size (SSH/Telnet) — pins the grid to the
                    connect-time width for devices that ignore later resizes. */}
                {(protocol === 'ssh' || protocol === 'telnet') && (
                    <div className="form-group">
                        <label>{t('sessionDialog.fixedTerminalSizeLabel')}</label>
                        <select
                            value={fixedTerminalSize}
                            onChange={(e) => setFixedTerminalSize(e.target.value as FixedSizeTri)}
                        >
                            <option value="default">{t('sessionDialog.fixedTerminalSizeDefault')}</option>
                            <option value="on">{t('sessionDialog.fixedTerminalSizeOn')}</option>
                            <option value="off">{t('sessionDialog.fixedTerminalSizeOff')}</option>
                        </select>
                    </div>
                )}

                {showSnmp && (
                    <HostSnmpFields value={snmpForm} onChange={setSnmpForm} unreadable={snmpUnreadable && !snmpDirty} />
                )}
            </fieldset>

            <div className="form-actions">
                {originalState !== null && NETWORK_PROTOCOLS.has(protocol) && (
                    <button
                        type="button"
                        className="btn-secondary"
                        onClick={handleSave}
                        disabled={!isDirty || isDecrypting || snmpPortBad}
                        title={isDirty ? t('sessionDialog.saveTitleDirty') : t('sessionDialog.saveTitleClean')}
                    >
                        {t('common.save')}
                    </button>
                )}
                <button
                    type="submit"
                    className="btn-primary"
                    disabled={!canSubmit || isDecrypting || isConnecting}
                >
                    {isConnecting ? t('sessionDialog.connecting') : t('sessionDialog.connect')}
                </button>
            </div>
        </form>
    );

    const title = kind === 'serial' ? t('sessionDialog.tabs.serial')
        : kind === 'gcp' ? t('sessionDialog.tabs.gcp')
        : 'SSH / Telnet';

    return (
        <Dialog
            open={isOpen}
            onClose={handleDialogClose}
            title={title}
            className={`connection-dialog connection-dialog-${kind}`}
            bodyClassName="session-dialog-body"
            {...(kind === 'serial'
                ? { width: SERIAL_WIDTH }
                : { geometry: { persistKey: 'session' as const, defaultSize: DEFAULT_SIZE, minSize: MIN_SIZE } })}
        >
            <div className="session-dialog-content" ref={containerRef} {...blankAreaClickProps}>
                <div className={`dialog-body kind-${kind}`}>
                    <div className="host-panel" style={{ flex: 1, minWidth: 0 }}>
                        {/* Dialog-level connect status — rendered outside the tab
                            content so the "Connecting…" spinner + Cancel appear no
                            matter which dialog (SSH / Telnet, Serial, GCP) started the connect. */}
                        {(isConnecting || connectError) && (
                            <div
                                className={`connect-status connect-status-dialog${connectError ? ' connect-status-error' : ''}`}
                                aria-live="assertive"
                                role={connectError ? 'alert' : undefined}
                            >
                                {isConnecting ? (
                                    <>
                                        <span className="connect-spinner" aria-hidden="true" />
                                        <span className="connect-status-text">
                                            {iapPhase === 'resolving'
                                                ? t('sessionDialog.iapPhase.resolving')
                                                : iapPhase === 'enrolling'
                                                    ? t('sessionDialog.iapPhase.enrolling')
                                                    : iapPhase === 'tunnel'
                                                        ? t('sessionDialog.iapPhase.tunnel')
                                                        : iapPhase === 'authenticating'
                                                            ? t('sessionDialog.iapPhase.authenticating')
                                                            : t('sessionDialog.connecting')}
                                        </span>
                                        <button
                                            type="button"
                                            className="btn-secondary connect-cancel-btn"
                                            onClick={handleCancelConnect}
                                        >
                                            {t('common.cancel')}
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        <span className="connect-status-label">{t('sessionDialog.connectFailed')}</span>
                                        <span className="connect-status-reason">{connectError}</span>
                                    </>
                                )}
                            </div>
                        )}
                        {kind === 'hosts' && hostTreeMessage && (
                            <div
                                className={`connect-status connect-status-dialog host-tree-notice${hostTreeMessage.type === 'error' ? ' connect-status-error' : ''}`}
                                role={hostTreeMessage.type === 'error' ? 'alert' : 'status'}
                            >
                                {hostTreeMessage.title && <span className="connect-status-label">{hostTreeMessage.title}</span>}
                                <span className="connect-status-reason host-tree-notice-text">{hostTreeMessage.message}</span>
                                <button
                                    type="button"
                                    className="btn-secondary connect-cancel-btn"
                                    onClick={() => setHostTreeMessage(null)}
                                    aria-label={t('common.close')}
                                >
                                    <CloseIcon />
                                </button>
                            </div>
                        )}
                        {kind === 'hosts' ? (
                            <div className="hosts-tab-content">
                                <div className="hosts-tab-tree" style={{ width: treePanelWidth, flexShrink: 0 }}>
                                    <HostTree
                                        tree={hostManager.tree}
                                        selectedId={selectedHostId}
                                        onSelect={handleHostTreeSelect}
                                        onNewConnection={handleNewConnectionRequest}
                                        onDoubleClickHost={handleDoubleClickHost}
                                        onOpenAllInFolder={handleOpenAllHostsInFolder}
                                        onAddFolder={hostManager.addFolder}
                                        onAddHost={hostManager.addHost}
                                        onEditNode={hostManager.editNode}
                                        onDeleteNode={hostManager.deleteNode}
                                        onMoveNode={hostManager.moveNode}
                                        onSortFolder={hostManager.sortFolder}
                                        onImportData={hostManager.importData}
                                        onNetboxSync={() => void netboxSync.sync('manual')}
                                        netboxSyncing={netboxSync.syncing}
                                        netboxConfigured={netboxSync.configured}
                                        netboxLastError={netboxSync.lastError}
                                        netboxPlacement={settings.netbox.prefixPlacement}
                                        onApplyPlacements={hostManager.applyPlacements}
                                        onShowMessage={handleHostTreeMessage}
                                    />
                                </div>
                                <div className="panel-divider" onMouseDown={handlePanelDividerMouseDownWrapped} />
                                <div className="form-panel">
                        <div className="form-status-banner" aria-live="polite">
                            {selectedHostId === null ? (
                                <span className="banner-new">
                                    <span className="emoji-icon" aria-hidden="true">{'\u{1F195} '}</span>{t('sessionDialog.banner.newConnection')}
                                </span>
                            ) : (
                                <>
                                    {selectedFolder ? (
                                        // A folder is not being edited, and saying so
                                        // was the old banner's only claim.
                                        <span className="banner-editing">
                                            <span className="emoji-icon" aria-hidden="true">{nodeIcon(selectedFolder)}{' '}</span>
                                            <span className="banner-editing-name">{selectedFolder.name}</span>
                                        </span>
                                    ) : (
                                        <span className="banner-editing">
                                            <span className="emoji-icon" aria-hidden="true">{'\u{1F4DD} '}</span>
                                            {t('sessionDialog.banner.editing')} <span className="banner-editing-name">{displayName || t('sessionDialog.banner.unnamed')}</span>
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        className="banner-clear-btn"
                                        onClick={handleNewConnectionRequest}
                                        title={t('sessionDialog.banner.startNewTitle')}
                                        aria-label={t('sessionDialog.banner.clearAriaLabel')}
                                    ><CloseIcon size={18} /></button>
                                </>
                            )}
                        </div>
                        {selectedFolder ? (
                            <FolderDetails
                                folder={selectedFolder}
                                onSelectChild={handleHostTreeSelect}
                            />
                        ) : (
                            connectForm
                        )}
                    </div>
                            </div>
                        ) : kind === 'serial' ? (
                            <div className="form-panel serial-form-panel">{connectForm}</div>
                        ) : (
                            <GcpInstancesPane
                                onActivateInstance={handleActivateGcpInstance}
                            />
                        )}
                    </div>
                </div>
                {pendingSwitch && (
                    <ConfirmModal
                        title={t('sessionDialog.discard.title')}
                        message={t('sessionDialog.discard.message')}
                        confirmLabel={t('sessionDialog.discard.confirmLabel')}
                        onConfirm={() => {
                            const target = pendingSwitch;
                            setPendingSwitch(null);
                            applySwitch(target);
                        }}
                        onCancel={() => setPendingSwitch(null)}
                    />
                )}

                <SshKeyGenerateModal
                    open={generateKeyOpen}
                    defaultName={uniqueSshKeyName(
                        suggestSshKeyName('ed25519', host),
                        sshKeys.keys.map(k => k.name),
                    )}
                    existingNames={sshKeys.keys.map(k => k.name)}
                    offerUseForConnection
                    onClose={() => {
                        setGenerateKeyOpen(false);
                        void sshKeys.refresh();
                    }}
                    onGenerated={(info, passphrase, useForConnection) => {
                        if (!useForConnection) return;
                        setPrivateKeyPath(info.path);
                        // The passphrase goes into this form's existing field, so
                        // saving the host puts it through the same DPAPI path as
                        // any other credential. No new store, no new format.
                        setPrivateKeyPassphrase(passphrase ?? '');
                    }}
                />
            </div>
        </Dialog>
    );
};
