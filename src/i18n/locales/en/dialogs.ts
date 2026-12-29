// Modal dialogs — confirmation, paste, SSH host key, IAP VM start, MCP
// approval and Save-to-Host-Tree. Grouped one key block per dialog.
export const dialogs = {
  hostSnmp: {
    login: 'SNMP login',
    decryptFailed: 'The saved SNMP login could not be decrypted. Enter it again.',
  },
  confirm: {
    title: 'Confirm',
    // Default confirm-button label when a caller does not pass one.
    confirmLabel: 'Delete',
  },
  mcp: {
    title: {
      command: "{{client}} · Run this command?",
      key: "{{client}} · Press this key?",
      connect: "{{client}} · Connect to this host?",
      shell: "{{client}} · Open a shell on this PC?",
      disconnect: "{{client}} · Close this tab?",
      ping: "{{client}} · Ping these hosts?",
      traffic: "{{client}} · Watch this device's interfaces over SNMP?",
    },
    allow: {
      command: "Run",
      key: "Press",
      connect: "Connect",
      shell: "Open",
      disconnect: "Close",
      ping: "Start",
      traffic: "Start",
    },
    refuse: "Refuse",
    verdictSafe: "Marked safe (read-only)",
    verdictUnsure: "Not marked safe",
    longGap: '[{{n}} × space]',
    screen: "Screen:",
    purpose: "Why, according to {{client}}:",
    pingEvery: "Every {{seconds}} s",
  },
  paste: {
    header: 'Paste Confirmation',
    newlineWarning: '⚠️ Warning: Contains newline characters',
    paste: 'Paste',
  },
  sshHostKey: {
    titleChanged: 'Host key CHANGED',
    titleUnknown: 'Unknown host key',
    warning:
      'WARNING: The host key for this server has changed since last connection. This could indicate a man-in-the-middle attack.',
    host: 'Host:',
    keyType: 'Key type:',
    fingerprint: 'Fingerprint:',
    reject: 'Reject',
    acceptOnce: 'Accept once',
    acceptRemember: 'Accept & remember',
  },
  iapVmStart: {
    title: 'Start GCE VM?',
    // <0>{{status}}</0> wraps the current status in a <strong> via <Trans>.
    message:
      'The target VM is currently <0>{{status}}</0>. Start it now to continue the IAP connection?',
    instance: 'Instance:',
    project: 'Project:',
    zone: 'Zone:',
    startVm: 'Start VM',
  },
  // Bulk placement: match every host under a folder against the NetBox
  // prefixes, show what would move, then move only what is still ticked.
  moveByPrefix: {
    title: 'Sort by IP Range',
    // {{name}} = the folder right-clicked, or the whole tree.
    scopeFolder: 'Hosts in {{name}}',
    scopeTree: 'All hosts',
    matchIn: 'Match against',
    // {{name}} = folder name, {{count}} = prefixes found beneath it.
    matchScope: '{{name}} and below ({{count}})',
    matchTree: 'The whole tree ({{count}})',
    scopeHint: 'Narrowing the match is the way out of a NetBox that reuses the same private range at every site.',
    willMove: 'Will move ({{count}})',
    alreadyPlaced: 'Already in the right folder ({{count}})',
    ambiguous: 'More than one folder claims these ({{count}})',
    ambiguousHint: 'Left alone: HoTTY does not choose between folders that claim the same range. Move these yourself, or fix the overlap in NetBox.',
    unmatched: 'No match ({{count}})',
    reasonNotAnAddress: 'not an IP address',
    reasonNoMatch: 'outside every prefix',
    // {{from}} = current folder, {{to}} = folder it would move to.
    moveRow: '{{from}} → {{to}}',
    topLevel: 'Top level',
    noPrefixes: 'No folder in the tree carries a NetBox prefix yet. Sync from NetBox with prefix placement turned on.',
    nothingToDo: 'Every host is already where its address says it belongs.',
    apply: 'Move {{count}}',
    cancel: 'Cancel',
    // Shown after applying.
    moved_one: 'Moved {{count}} host',
    moved_other: 'Moved {{count}} hosts',
  },
  saveToHostTree: {
    title: 'Save to Host Tree',
    unsupported:
      'This session cannot be saved (only SSH and Telnet sessions are supported).',
    nameLabel: 'Name',
    folderLabel: 'Folder',
    rootFolder: '(Root)',
    newFolderPlaceholder: 'New folder name',
    create: 'Create',
    newFolder: '+ New Folder',
    // NetBox prefix placement. Shown above the folder list; the folder itself
    // is preselected, so changing the suggestion is one click on another row.
    netboxSuggested: 'Picked the folder that covers {{prefix}} in NetBox.',
    netboxAmbiguous: 'More than one NetBox folder covers {{prefix}}, so none was picked: {{folders}}',
  },
} as const;
