// Help & Documentation modal. This is the most prose-heavy surface in the app,
// so most values carry inline markup and are rendered via <Trans> with indexed
// component placeholders (<0>, <1>, …). Keyboard-shortcut KEYS (e.g. "Ctrl + N")
// stay literal in the component; only their descriptions live here. Code
// identifiers, command snippets, file paths, URLs, regex, and protocol/product
// names (SSH, Telnet, WSL, GCP, IAP, gcloud) are intentionally NOT translated.
export const help = {
  title: 'Help & Documentation',

  shortcuts: {
    summary: 'Shortcuts',
    newWindow: 'New Window',
    focusNext: 'Focus next pane',
    focusPrev: 'Focus previous pane',
    closeTab: 'Close current tab',
    clearOrSigint: 'Clear selection / Send SIGINT',
    paste: 'Paste to terminal (with security check)',
    sendEnablePassword: "Send the host’s saved enable password",
    findInLog: 'Search in the open log (Log Viewer pane)',
    filterHosts: 'Filter the host tree (New Session dialog)',
    closeModal: 'Close modal / dialog',
  },

  gettingStarted: {
    summary: 'Getting Started',
    openDialog:
      'Click <1>+ New Session</1> at the end of the tab list and choose SSH or Telnet to open the connection dialog. You can manage your hosts and folders in the host tree.',
    doubleClick:
      '<0>Double-click:</0> Double-click a host in the tree to connect immediately. Double-click a folder — or click the arrow to its left — to open and close it; a single click only selects it.',
    hostFilter:
      '<0>Filter:</0> Type in the box above the host tree to narrow it down by folder name, host name or address. <1>Ctrl + F</1> jumps to it. Enter selects the first match; Escape clears the box. Matching hosts inside a collapsed folder are revealed, and clearing the filter puts every folder back the way you had it.',
    supportedTypes: '<0>Supported connection types:</0>',
    typeSsh:
      '<0>SSH</0> — Encrypted remote shell (password or key authentication)',
    typeTelnet:
      '<0>Telnet</0> — Unencrypted remote shell for legacy devices',
    typeSerial:
      '<0>Serial</0> — Direct COM port connection (routers, embedded devices, etc.)',
    typeWsl: '<0>WSL</0> — Windows Subsystem for Linux distributions',
    typeLocal: '<0>Local</0> — Local shell (CMD or PowerShell)',
    typeGitBash:
      '<0>Git Bash</0> — Git Bash interactive login shell (auto-detected)',
    jumpbox:
      '<0>Jumpbox (Bastion Host):</0> SSH and Telnet connections can be routed through a jumpbox. Mark any SSH host as a jumpbox in the host tree, then select it as the "via" host when editing a target host.',
    gcpIap:
      '<0>Google Cloud IAP:</0> Connect to Google Compute Engine VMs via Identity-Aware Proxy without exposing VMs to the public internet. Choose <1>GCP</1> in the New Session menu to browse all your GCE instances across every project you have access to — grouped by project, with live status (🟢 RUNNING / 🔴 stopped / 🟡 transitioning) — then double-click an instance to connect. The pane also has buttons to <2>start</2> or <3>stop</3> an instance directly, and a <4>Refresh</4> action to re-query your projects and instances. A <5>search box</5> filters the list by project or instance name as you type. The last-known list is shown <6>instantly on launch</6> and revalidated in the background, so you don\'t wait for a full query every time the pane opens. If you double-click a stopped VM, HoTTY prompts before starting it (or auto-starts when configured on a saved IAP host). <7>No SSH username, password, or private key is required</7> — HoTTY delegates the connection to <8>gcloud compute ssh --tunnel-through-iap</8>, which handles IAP tunneling, OS Login mapping, automatic SSH key generation (<9>~/.ssh/google_compute_engine</9>), key registration, and authentication on your behalf. Requires the Google Cloud SDK and a completed <10>gcloud auth login</10>.',
    gcpSshUser:
      '<0>SSH user (usually leave blank):</0> HoTTY works out which Linux account to log in as by asking gcloud, so the <1>SSH user</1> box in the GCP dialog is normally left empty. Fill it in only if a VM accepts a different account than the one detected — the connection then fails with <2>Permission denied (publickey)</2> and the error names the account that was tried. On a PC whose SSH key was never registered, HoTTY now enrolls it into the instance (or project) metadata automatically on the first connect, so you no longer need to run <3>gcloud compute ssh &lt;instance&gt; --tunnel-through-iap</3> by hand first.',
    gcpFiltering:
      '<0>GCP access-aware filtering:</0> The GCP pane probes <1>iap.tunnelInstances.accessViaIAP</1> at the project and instance level (via <2>gcloud projects test-iam-permissions</2>) and hides VMs you have no IAP tunnel permission for. A 🔒 counter button in the pane header lets you toggle the hidden instances back on; instances without OS Login permission still show but display a 🔑 warning glyph because SSH may still work via a metadata key. When the IAM probe itself fails (network blip, deleted project), the instances stay visible so accessible VMs are never hidden by accident.',
    updateNotifications:
      '<0>Update Notifications:</0> On startup HoTTY checks the GitHub releases feed and shows a dismissible notification when a newer version is available. Pre-releases are included, so a beta build is told about newer betas as well as the stable release that supersedes it. The notification opens Settings → Versions, where the update is applied.',
    versionSwitching:
      '<0>Switching Versions:</0> Settings → Versions lists every published release with its notes and installs the one you pick — forward to a newer build, or back to an older one. HoTTY downloads the installer itself, checks it against the checksum GitHub published for that asset, and starts it as HoTTY exits, so nothing is running while files are replaced. Going back keeps your hosts, themes and saved credentials; settings added by a newer version are ignored, not deleted. A release GitHub published no checksum for is listed but cannot be installed.',
    connectionStatus:
      '<0>Connection Status:</0> When you start a connection from the New Session dialog, the dialog stays open showing a Connecting indicator, and if the attempt fails the reason is shown inline so you can adjust the details and retry — or Cancel — without losing what you typed; the terminal opens only once the session connects. Reconnecting an already-open session shows a Connecting overlay in its pane instead. SSH and Telnet sessions time out after a configurable interval (default 5 seconds) — see <1>Settings → Protocols</1>. Failures are reported with short, plain-English labels — <2>Connection refused</2>, <3>Host not found</3>, <4>Connection timed out (15s)</4>, <5>No common kex algorithm with server</5>, <6>Wrong passphrase for private key</6>, etc. — instead of the raw library error text, appearing inline in the dialog or as a dismissible toast for an already-open session. Failures on a jumpbox hop are clearly tagged <7>Jumpbox: …</7> so you can tell which hop failed.',
    sshAlgorithms:
      '<0>SSH Algorithms:</0> Toggle which key-exchange, cipher, MAC, and host-key algorithms are offered during the SSH handshake under <1>Settings → Protocols → SSH Algorithms</1>. Modern defaults such as <2>curve25519-sha256</2> and <3>diffie-hellman-group14-sha256</3> are enabled out of the box. Legacy SHA-1 options (<4>diffie-hellman-group14-sha1</4>, <5>3des-cbc</5>, <6>ssh-dss</6>, etc.) remain available for older devices (e.g. Cisco Catalyst 3650 / older IOS) that do not negotiate modern algorithms. Enabling <7>diffie-hellman-group-exchange-sha1</7> shows a confirmation prompt because SHA-1 is considered broken — use a stronger KEX whenever possible.',
    algorithmsMerge:
      'When upgrading, any algorithms newly added in a release are merged into your saved configuration so you don\'t need to manually opt in to security improvements.',
  },

  hostTree: {
    summary: 'Organizing the Host Tree',
    dragDrop:
      '<0>Drag & Drop:</0> You can reorder hosts and folders by dragging them in the "New Session" dialog.',
    exportImportPrefix: '<0>Export & Import:</0> Use the',
    exportLabel: '<0>Export</0>',
    importLabel: '<0>Import</0>',
    exportImportSuffix:
      'icons at the top-right of the host panel to backup or load your configurations. To move to another PC, keep "Include usernames and passwords" ticked (the export password then needs 8 characters); untick it to share a host list without logins.',
    management:
      '<0>Management:</0> Use the action icons next to items to add folders, add new hosts, edit settings, or delete entries.',
    showPassword:
      '<0>Show Password:</0> Use the password visibility toggle to reveal saved passwords in the host tree when needed.',
    newConnection:
      '<0>🆕 New Connection entry:</0> The top row of the host tree starts a fresh connection — it clears the protocol form on the right of the dialog so you can dial an ad-hoc host without first deselecting a saved one.',
    saveAdHoc:
      '<0>Save an ad-hoc session to the Host Tree:</0> After connecting via <1>New Connection</1>, right-click the session\'s tab and choose <2>Save to Host Tree…</2> to keep the connection for later. SSH and Telnet sessions are supported (private-key path and passphrase are preserved). In the save dialog the host-tree folders are shown as a tree view so you can pick the destination folder directly, and <3>+ New Folder</3> creates a folder under the currently-selected one — nestable as deep as you like.',
    openAll:
      '<0>Open All in a folder:</0> Right-click a host-tree folder and choose <1>Open All</1> to connect to every host inside it at once, including hosts in sub-folders. When a folder holds 5 or more hosts you are asked to confirm first.',
    netbox:
      '<0>Sync folders from NetBox:</0> In <1>Settings, NetBox</1> enter your NetBox address and an API token, and HoTTY mirrors its Regions and Sites into a folder called <2>NetBox</2> at the bottom of the tree. It reads only — nothing is ever written back. Press the circular-arrows button in the host-tree toolbar to sync, or let it run once each time HoTTY starts. Site folders are named "code site name"; which NetBox field holds the code is yours to choose, because it differs per organisation.',
    netboxOwnership:
      '<0>What the sync owns:</0> Names and the arrangement inside the NetBox folder belong to NetBox and are rewritten on every sync, so those folders cannot be renamed here. Hosts you add inside a site folder are never touched. Nothing is ever deleted: a folder that disappears from NetBox is marked "not in NetBox" and kept, because it may hold hosts you added. Drag a folder out of the NetBox folder and the sync stops re-arranging it — it only keeps the name up to date.',
    netboxPlacement:
      '<0>Put hosts in folders by IP range:</0> When the sync is set to read prefixes, each NetBox folder remembers the IP ranges registered against it. Type an address in the New Session form and HoTTY names the folder that covers it and preselects it. To sort hosts you already have, right-click a folder (or the tree background) and choose <1>Sort by IP Range…</1>: it lists exactly what would move, what is already right, and what no folder or more than one folder claims. Nothing moves until you press the button, and anything you untick stays where it is. Where two folders claim the same range HoTTY does not choose — it leaves those hosts alone and says so. A single host can be moved on its own: its right-click menu names the folder it would go to, or says why it will not move — no folder covers the address, more than one does, or it is not an address. The same whole-tree sort now also has a button in Settings, NetBox, which is where people go looking for it.',
    credentialSets:
      '<0>Credential sets:</0> Keep a username, password and enable password once in <1>Settings, Credentials</1>, then pick the set in a host\'s <2>Credentials</2> field instead of typing them for every host. Change the set and every host that uses it logs in with the new values. Ctrl+Shift+E sends the set\'s enable password. Deleting a set leaves its hosts with no saved login; the confirmation says how many. A host whose set is gone will not connect until you pick another. Exporting hosts takes the sets they use along with them.',
    sshKeys:
      '<0>SSH keys:</0> <1>Settings, SSH Keys</1> generates a key pair and manages the ones already in your <2>.ssh</2> folder. Pick Ed25519 unless a device needs otherwise. Keys are written as ordinary OpenSSH files, so PuTTY, WinSCP and the <3>ssh</3> command read them too, and each new key is locked down so only your account can open it. Each row can copy the public key, save it to a file, or show the single line to paste into <4>authorized_keys</4> on the server. Only keys HoTTY created can be deleted here. The same key row appears in the connection form and in the Add Host form in the host tree: both list these keys and can generate a new one without leaving the form.',
  },

  layout: {
    summary: 'Layout Mastery',
    flexibleTabs:
      '<0>Flexible Tabs:</0> Drag a tab onto a pane or an edge bar to show it there, onto a tab on screen to take its pane, or onto the "Hidden" group to put it away without closing it. Hidden tabs can be dragged to reorder them, and a middle click closes any tab. Drag a pane\'s header onto another pane to swap the two.',
    dock:
      "<0>The dock:</0> The icon column and the tab list move together. Put them on any edge of the window with the four buttons above the tabs or by dragging the grip beside them; <1>Settings → Appearance → Dock position</1> does the same. A tab on screen carries its pane's number, and the same number sits in that pane's corner. A hidden tab shows what it is connected to — or, in yellow, the newest line of output that arrived while it was hidden. On the top or bottom edge, hidden tabs that do not fit are gathered under one button.",
    resizing:
      '<0>Resizing:</0> Resize everything by dragging the dividers or the <1>2D intersection point</1> (where 4 panes meet).',
    emptyPaneHints:
      '<0>Empty pane hints:</0> Empty panes — grid cells and edge bars — show their pane number and a "Drop Tab Here" prompt so you know where to drop a tab.',
    lineWrap:
      '<0>Line Wrap toggle:</0> Disable <1>Settings → Appearance → Line Wrap</1> to enable a horizontal scrollbar on terminal panes. The view auto-scrolls to keep the cursor in sight as you type past the right edge, and snaps back to column 0 on Enter. The vertical scrollbar stays anchored to the pane\'s right edge regardless of horizontal scroll position.',
    fixedTerminalSize:
      '<0>Fixed terminal size:</0> Some network devices (e.g. Huawei USG/VRP) lock their terminal width at login and ignore later resizes, so editing a recalled command that wraps goes out of sync. <1>Settings → General → Terminal → Fixed terminal size</1> pins the grid to the width negotiated at connect. <2>Auto</2> pins only devices HoTTY recognises from the SSH identification; you can also force it on or off globally, per connection in the connection form, or for the current tab from its right-click menu. A pinned terminal shows a tinted letterbox when the pane is wider than the grid, and scrolls horizontally when it is narrower.',
    multiWindow:
      '<0>Multiple windows:</0> Open another window with the <1>New Window</1> button in the dock or <2>Ctrl + Shift + N</2> — launching HoTTY again opens a new window in the same process. Each window keeps its own panes and terminal sessions, while your settings, theme and host tree stay shared and in sync across all windows.',
  },

  copyPaste: {
    summary: 'Copy & Paste',
    copy:
      '<0>Copy:</0> Simply select text in the terminal. Content is automatically copied to your clipboard upon selection.',
    paste:
      '<0>Paste:</0> Right-click anywhere in the terminal or use <1>Ctrl + V</1>.',
    safety:
      '<0>Safety Check:</0> A <1>Paste Confirmation</1> dialog will appear if you try to paste multiple lines. This prevents accidental execution of dangerous commands.',
  },

  logging: {
    summary: 'Session Logging & Log Viewer',
    sessionLogging:
      '<0>Session Logging:</0> Enable automatic logging in <1>Settings → General</1>. All terminal output is saved as timestamped <2>.log</2> files to the folder you specify.',
    folderApproval:
      '<0>Folder approval:</0> The first time HoTTY uses a logging folder — whether you start a session, toggle logging on, or open the Log Viewer — a native confirm dialog asks you to approve that folder. Picking a folder via the <1>Browse...</1> button approves it automatically. Approvals persist across app launches (saved under <2>%APPDATA%\\com.hotty.terminal\\approved_log_dirs.json</2>), so you only see the dialog once per folder. The mechanism exists so a typed or imported path can\'t silently grant log access.',
    logViewer:
      '<0>Log Viewer:</0> Open <1>New Session → Log Viewer</1> at the end of the tab list for a dedicated log-browsing pane. Files are listed by day under the device they came from, with a red dot on one still being written. Press the folder name at the top to open another folder. A file still being written opens following its end, so new lines scroll into view; scroll up to stop.',
    fileTypes:
      "<0>File types:</0> A session log opens as plain text, and so does a Markdown file (<1>.md</1>). A Ping Monitor log (<2>.csv</2>) opens as a table; the choice next to the file name switches it back to the raw text. Search works the same in every view.",
    pingCsv:
      '<0>Ping Monitor CSV:</0> Ping Monitor saves its results into the same logging folder set in <1>Settings → General</1>, so its files appear in the Log Viewer next to your session logs. Press <2>Record CSV</2> to start a file; with no folder set yet, it opens Settings instead.',
    search:
      '<0>Search:</0> Use the search bar inside Log Viewer to find text, and choose Matching lines to see only the lines that match. Toggle the <1>.*</1> button to switch between plain-text and regular expression search.',
  },

  fileServer: {
    summary:
      'File Server (TFTP / SFTP)',
    intro:
      'Open the File Server pane via <0><1></1> New Session</0> → <2>"File Server"</2>. Choose a folder to share, then turn on TFTP and/or SFTP with their switches so network devices (e.g. Cisco) can pull or push firmware over the LAN. The top of the pane shows the address devices should use, and each running server shows what to type on the device, with a copy button.',
    serve:
      '<0>Shared folder:</0> Press the folder button at the top to pick it. Only files inside it are accessible — path traversal and symlink escapes are blocked.',
    tftp:
      '<0>TFTP:</0> UDP (default port 69). The classic method for Cisco IOS <1>copy tftp: flash:</1> firmware loads. Download only by default; choose <2>Accept uploads</2> for device→PC transfers.',
    sftp:
      '<0>SFTP:</0> SSH-based (default port 2222) with username/password auth. The host key is generated automatically and stored encrypted.',
    firewall:
      '<0>Windows Firewall:</0> Each server checks the firewall before you start it. If inbound is blocked, it says so and offers <1>Allow through firewall</1> (one click, requires administrator).',
    security:
      '<0>Security:</0> A running server exposes the chosen folder to your local network. Serve only trusted files and keep uploads off unless you need them — the pane warns you while a running server accepts uploads.',
  },

  whois: {
    summary: 'Whois Search',
    intro:
      'Open the Whois Search pane via <0><1></1> New Session</0> → <2>"Whois Search"</2>. Enter an IP address, a domain or an AS number to see who holds it and where to report abuse. A URL or a mail address works too.',
    sources:
      '<0>Where it asks:</0> The registry in charge, over RDAP (HTTPS). Domains such as .jp, .io and .de use classic WHOIS on TCP port 43. The AS that announces an address comes from RIPEstat.',
    privacy:
      '<0>What is sent:</0> What you search for goes to those services, only when you press Search. Private addresses and names such as nas.local are answered on this PC and never sent. A host name under a public domain is sent as it is.',
    enable:
      '<0>Enable / disable:</0> The pane can be turned off in <1>Settings → Features</1>.',
  },
  interfaceTraffic: {
    summary: 'Interface Traffic (SNMP)',
    intro:
      'Open the Interface Traffic pane via <0><1></1> New Session</0> → <2>"Interface Traffic"</2>. It polls a network device over SNMP and shows live per-interface throughput next to your terminals.',
    connect:
      '<0>Connect:</0> Enter the device host or IP address, choose <1>v2c</1> (community string) or <2>v3</2> (user name and security level), and press Connect and monitor. Devices you used before are listed above the form; press one to fill it in.',
    monitoring:
      '<0>While monitoring:</0> The form folds into one line naming the device, with the interval and Stop. <1>Change</1> stops and goes back to the form. Rates appear from the second poll, since the first one sets the baseline — the table counts down to it.',
    columns:
      '<0>Columns:</0> Receive and send show a utilisation bar, the rate and a graph of recent polls; hover for <1>%</1> and <2>pps</2>. Errors and discards appear only when they grew since the last poll. Click a row for a larger graph, click a column to sort, and keep <3>In use only</3> on to hide interfaces that are down.',
    v3:
      '<0>SNMP v3 security:</0> <1>noAuthNoPriv</1>, <2>authNoPriv</2> (MD5/SHA authentication) and <3>authPriv</3> (adds DES/AES privacy) are all supported, with an optional context name. noAuthNoPriv sends everything unauthenticated and in the clear.',
    counters:
      '<0>64-bit counters:</0> Used when the device offers <1>ifXTable</1>. Devices with only 32-bit counters still work, but the pane flags it — those wrap in about 34 seconds on a saturated 1 Gbps link.',
    remember:
      '<0>Saved devices:</0> A device you type in is kept in the Used before list, shared by all panes, without its passwords; × forgets one. To keep a community string or v3 password, set it on the host in the host tree (select it and tick <1>SNMP</1> in its form), or in a credential set that several hosts share; then pick the host under Host tree. The login is encrypted with Windows DPAPI and travels with host tree exports.',
    enable:
      '<0>Enable / disable:</0> The pane can be turned off in <1>Settings → Features</1>.',
  },

  mcp: {
    summary: "AI apps (MCP)",
    body:
      "Turn on Settings → MCP → Allow control from AI apps, pick your app (Claude Desktop, Claude Code, VS Code, Cursor, Gemini CLI, Codex), press Copy setting and paste it into that app's MCP settings (for Claude Desktop: Settings → Developer → Edit Config), then restart the app. It can then list your tabs, read their screens and logs, and look up saved hosts. It can also open a saved host, or a shell on this PC (PowerShell, Command Prompt, WSL, Git Bash), in a new tab. Every command, key (except Ctrl+C), connect and close shows an approval dialog in HoTTY first, titled with the app's name; nothing runs if you refuse or do not answer within two minutes. Passwords and keys are never available to it. What the app reads goes to whichever AI service that app uses. A plug icon in the dock shows while an app is connected. If the app gives a reason, the dialog shows it under the app's name; it is the app's own claim. A command returns its output once the prompt is back. It can also start and stop the Ping Monitor and Interface Traffic and read their results; starting asks you first, and the SNMP community never leaves HoTTY.",
  },

  themes: {
    summary: 'Themes & Appearance',
    builtIn:
      'Switch between built-in themes (<0>Dark</0>, <1>Medium</1>, <2>Light</2>) in <3>Settings → Appearance → Theme</3>.',
    customThemes:
      '<0>Custom Themes:</0> Click <1>"+ Create Custom Theme"</1> to open the theme editor. Adjust any color variable and save under a custom name. Custom themes can be edited or deleted at any time.',
    futuristic:
      '<0>Futuristic Effects:</0> The theme editor\'s <1>Futuristic Effects</1> section adds optional neon glow on active panes and sidebar icons, glassmorphism backdrop blur on modals, and configurable icon stroke width.',
    unusedPane:
      '<0>Unused Pane Background:</0> In <1>Settings → Appearance</1>, choose a solid color or custom image to show in empty grid panes.',
    language:
      '<0>Display Language:</0> Switch the interface language in <1>Settings → General → Display language</1>. HoTTY is available in English, 日本語, 简体中文, 繁體中文, 한국어, Русский, Español, and Français — the change applies instantly.',
  },
} as const;
