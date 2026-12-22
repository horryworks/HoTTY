// Notifications & overlays — transient app-level UI (error toasts, connecting
// overlay, update banner, crash fallback). English is the source of truth; values
// are byte-identical to the in-component literals they replace.
export const notifications = {
  enablePassword: {
    notSaved: "Aucun mot de passe enable n’est enregistré pour cet hôte.",
    decryptFailed: "Impossible de déchiffrer le mot de passe enable enregistré.",
  },
  error: {
    dismiss: "Ignorer la notification d'erreur",
  },
  connecting: {
    label: 'Connexion à',
  },
  update: {
    titleAvailable: 'Nouvelle version disponible : v{{version}}',
    prereleaseSuffix: ' (préversion)',
    running: 'Vous utilisez la v{{version}}',
    viewRelease: 'Changer de version',
    dismiss: 'Ignorer',
    dismissAria: 'Ignorer la notification de mise à jour',
  },
  // Toast text for logError() call sites. logError pushes into the error
  // notification store, so every literal handed to it is user-facing UI and
  // must be a key here rather than an inline string.
  errors: {
    iapVmPromptListen: 'Impossible de recevoir les invites de démarrage de VM',
    iapVmPromptRespond: "Impossible de répondre à l'invite de démarrage de VM",
    sshHostKeyListen: "Impossible de recevoir les invites de clé d'hôte SSH",
    trafficSettingsRestore: 'Impossible de restaurer les paramètres du panneau de trafic',
    trafficListener: 'Impossible de recevoir les événements de trafic',
    pingMonitorListener: 'Impossible de recevoir les événements du moniteur ping',
    fileServerListener: 'Impossible de recevoir les événements du serveur de fichiers',
    credentialBatch: 'Impossible de traiter les identifiants {{label}}',
    hostTreeEncrypt: "Impossible de chiffrer les identifiants — l'arborescence des hôtes n'a pas été enregistrée",
    credentialMigration: 'Échec de la migration des identifiants',
    credentialPreload: 'Échec du déchiffrement des identifiants en arrière-plan',
    credentialSetEncrypt: 'Impossible de chiffrer le jeu d\'identifiants — il n\'a pas été enregistré',
    sessionLoggingUpdate: 'Impossible de mettre à jour la journalisation de la session',
    sessionListener: 'Impossible de recevoir les événements de session',
    clipboardCopy: 'Impossible de copier la sélection',
    unencodable: 'Non envoyé : le texte contient un caractère que {{encoding}} ne peut pas représenter',
  },
  errorBoundary: {
    title: "Une erreur s'est produite",
    reload: 'Recharger',
    dismiss: 'Ignorer',
  },
};
