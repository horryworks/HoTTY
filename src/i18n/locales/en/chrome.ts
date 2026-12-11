// App chrome — tab bar, sidebars, and the app-level sidebar (layout / edge /
// utility buttons). One key block per chrome region. English is the source of
// truth; values are byte-identical to the in-component literals they replace.
export const chrome = {
  tabBar: {
    protocolSerial: 'Serial',
    protocolCmd: 'Command Prompt',
    fileServer: 'File Server',
    newSession: 'New Session',
    notInstalled: 'Not installed',
    closeTab: 'Close tab',
    logViewer: 'Log Viewer',
    pingMonitor: 'Ping Monitor',

    interfaceTraffic: 'Interface Traffic',
    saveToHostTree: 'Save to Host Tree…',
    fixedTerminalSize: 'Fixed width ({{cols}})',
  },
  appSidebar: {
    layout: {
      single: 'Single (1x1)',
      splitVertical: 'Split Vertical (1x2)',
      splitHorizontal: 'Split Horizontal (2x1)',
      grid2x2: 'Grid (2x2)',
      grid2x3: 'Grid (2x3)',
      grid3x2: 'Grid (3x2)',
    },
    edge: {
      left: 'Toggle Left Sidebar',
      right: 'Toggle Right Sidebar',
      top: 'Toggle Top Bar',
      bottom: 'Toggle Bottom Bar',
    },
    disableLineWrap: 'Disable Line Wrap',
    enableLineWrap: 'Enable Line Wrap',
    newWindow: 'New Window',
    mcpConnected_one: "AI app connected (MCP)",
    mcpConnected_other: "{{count}} AI apps connected (MCP)",
    help: 'Help / Documentation',
    settings: 'Settings',
  },
  dock: {
    tabs: 'Tabs',
    shown: 'On screen',
    hidden: 'Hidden',
    moreHidden: 'More ({{count}})',
    filterPlaceholder: 'Filter tabs',
    moveLeft: 'Put the tabs on the left',
    moveRight: 'Put the tabs on the right',
    moveTop: 'Put the tabs at the top',
    moveBottom: 'Put the tabs at the bottom',
    narrower: 'Make narrower',
    lower: 'Make lower',
    expand: 'Expand',
    dragHandle: 'Drag to another edge to move',
    layoutMenu: 'Pane layout',
    edgeMenu: 'Toggle bars',
  },
  pane: {
    crashed: 'Pane crashed',
    label: 'Pane {{number}}',
    dropTabHere: 'Drop Tab Here',
  },
} as const;
