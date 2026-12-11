// App chrome — tab bar, sidebars, and the app-level sidebar (layout / edge /
// utility buttons). One key block per chrome region. English is the source of
// truth; values are byte-identical to the in-component literals they replace.
export const chrome = {
  tabBar: {
    protocolSerial: 'Série',
    protocolCmd: 'Invite de commandes',
    fileServer: 'Serveur de fichiers',
    newSession: 'Nouvelle session',
    notInstalled: 'Non installé',
    closeTab: "Fermer l'onglet",
    logViewer: 'Visionneuse de journaux',
    pingMonitor: 'Surveillance Ping',

    interfaceTraffic: 'Trafic des interfaces',
    saveToHostTree: "Enregistrer dans l'arborescence des hôtes…",
    fixedTerminalSize: 'Largeur fixe ({{cols}})',
  },
  appSidebar: {
    layout: {
      single: 'Unique (1x1)',
      splitVertical: 'Division verticale (1x2)',
      splitHorizontal: 'Division horizontale (2x1)',
      grid2x2: 'Grille (2x2)',
      grid2x3: 'Grille (2x3)',
      grid3x2: 'Grille (3x2)',
    },
    edge: {
      left: 'Basculer la barre latérale gauche',
      right: 'Basculer la barre latérale droite',
      top: 'Basculer la barre supérieure',
      bottom: 'Basculer la barre inférieure',
    },
    disableLineWrap: 'Désactiver le retour à la ligne',
    enableLineWrap: 'Activer le retour à la ligne',
    newWindow: 'Nouvelle fenêtre',
    mcpConnected_one: "App d’IA connectée (MCP)",
    mcpConnected_other: "{{count}} apps d’IA connectées (MCP)",
    help: 'Aide / Documentation',
    settings: 'Paramètres',
  },
  dock: {
    tabs: 'Onglets',
    shown: 'À l’écran',
    hidden: 'Masqués',
    moreHidden: 'Plus ({{count}})',
    filterPlaceholder: 'Filtrer les onglets',
    moveLeft: 'Placer les onglets à gauche',
    moveRight: 'Placer les onglets à droite',
    moveTop: 'Placer les onglets en haut',
    moveBottom: 'Placer les onglets en bas',
    narrower: 'Rétrécir',
    lower: 'Réduire la hauteur',
    expand: 'Agrandir',
    dragHandle: 'Faire glisser vers un autre bord pour déplacer',
    layoutMenu: 'Disposition des volets',
    edgeMenu: 'Afficher/masquer les barres',
  },
  pane: {
    crashed: 'Le volet a planté',
    label: 'Volet {{number}}',
    dropTabHere: "Déposer l'onglet ici",
  },
};
