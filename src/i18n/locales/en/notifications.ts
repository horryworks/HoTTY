// Notifications & overlays — transient app-level UI (error toasts, connecting
// overlay, update banner, crash fallback). English is the source of truth; values
// are byte-identical to the in-component literals they replace.
export const notifications = {
  enablePassword: {
    notSaved: "No enable password is saved for this host.",
    decryptFailed: "The saved enable password could not be decrypted.",
  },
  error: {
    dismiss: 'Dismiss error notification',
  },
  connecting: {
    label: 'Connecting to',
  },
  update: {
    titleAvailable: 'New version available: v{{version}}',
    prereleaseSuffix: ' (pre-release)',
    running: 'You are running v{{version}}',
    viewRelease: 'Switch version',
    dismiss: 'Dismiss',
    dismissAria: 'Dismiss update notification',
  },
  // Toast text for logError() call sites. logError pushes into the error
  // notification store, so every literal handed to it is user-facing UI and
  // must be a key here rather than an inline string.
  errors: {
    aiChatSendFailed: 'Could not send the AI request',
    aiChatLogDisabled: 'AI chat logging has been turned off',
    aiCredentialEncrypt: 'Could not encrypt the AI credentials',
    aiSignInStart: 'AI sign-in could not be started',
    aiLogout: 'AI sign-out failed',
    aiAutoAuth: 'Automatic AI sign-in failed',
    aiAuthListener: 'Could not listen for sign-in results',
    aiLogoutListener: 'Could not listen for sign-out events',
    aiResponseListener: 'Could not listen for AI responses',
    iapVmPromptListen: 'Could not listen for VM start prompts',
    iapVmPromptRespond: 'Could not respond to the VM start prompt',
    sshHostKeyListen: 'Could not listen for SSH host key prompts',
    browserPaneCreate: 'Could not open the web browser pane',
    browserNavigate: 'The web browser pane could not open the page',
    browserClearData: 'Could not clear browsing data',
    trafficSettingsRestore: 'Could not restore the traffic pane settings',
    trafficListener: 'Could not listen for traffic events',
    pingMonitorListener: 'Could not listen for ping monitor events',
    fileServerListener: 'Could not listen for file server events',
    credentialBatch: 'Could not process {{label}} credentials',
    hostTreeEncrypt: 'Could not encrypt credentials — the host tree was not saved',
    credentialMigration: 'Credential migration failed',
    credentialPreload: 'Background credential decryption failed',
    credentialSetEncrypt: 'Could not encrypt the credential set — it was not saved',
    sessionLoggingUpdate: 'Could not update session logging',
    sessionListener: 'Could not listen for session events',
    clipboardCopy: 'Could not copy the selection',
    aiWindowHandoverTimedOut: 'AI Chat could not be moved to another window — it stays here.',
    aiWindowMoveBlocked: 'AI Chat is busy (an answer, a command or a confirmation is in progress). Move it once it is idle.',
    aiWindowOpenFailed: 'Could not open the AI Chat window',
    aiWindowPopInFailed: 'Could not move AI Chat back into a window',
    aiWindowOpenAsTabFailed: 'Could not open that terminal as a tab',
  },
  errorBoundary: {
    title: 'Something went wrong',
    reload: 'Reload',
    dismiss: 'Dismiss',
  },
} as const;
