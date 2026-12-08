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
    sendMessage: 'Send message in Ask AI dialog',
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
      '<0>Line Wrap toggle:</0> Disable <1>Settings → Appearance → Line Wrap</1> to enable a horizontal scrollbar on terminal panes. The view auto-scrolls to keep the cursor in sight as you type past the right edge, and snaps back to column 0 on Enter. The vertical scrollbar and prompt marker stay anchored to the pane\'s right edge regardless of horizontal scroll position.',
    fixedTerminalSize:
      '<0>Fixed terminal size:</0> Some network devices (e.g. Huawei USG/VRP) lock their terminal width at login and ignore later resizes, so editing a recalled command that wraps goes out of sync. <1>Settings → General → Terminal → Fixed terminal size</1> pins the grid to the width negotiated at connect. <2>Auto</2> pins only devices HoTTY recognises from the SSH identification; you can also force it on or off globally, per connection in the connection form, or for the current tab from its right-click menu. A pinned terminal shows a tinted letterbox when the pane is wider than the grid, and scrolls horizontally when it is narrower.',
    multiWindow:
      '<0>Multiple windows:</0> Open another window with the <1>New Window</1> button in the dock or <2>Ctrl + Shift + N</2> — launching HoTTY again opens a new window in the same process. Each window keeps its own panes and terminal sessions, while your settings, theme, host tree and bookmarks stay shared and in sync across all windows. An AI Chat can even link to a terminal running in another window.',
  },

  copyPaste: {
    summary: 'Copy & Paste',
    copy:
      '<0>Copy:</0> Simply select text in the terminal or click a <1>Terminal Marker</1> to select an entire block. Content is automatically copied to your clipboard upon selection.',
    paste:
      '<0>Paste:</0> Right-click anywhere in the terminal or use <1>Ctrl + V</1>.',
    safety:
      '<0>Safety Check:</0> A <1>Paste Confirmation</1> dialog will appear if you try to paste multiple lines. This prevents accidental execution of dangerous commands.',
  },

  markers: {
    summary: 'Terminal Markers',
    redTitle: 'Red/Orange line: Prompt',
    redDesc: 'Indicates where you typed a command.',
    blueTitle: 'Blue line: Output',
    blueDesc: 'Indicates the result/output of a command.',
    tip:
      '<0>Tip:</0> Click a marker to select the entire block. Right-click it to quickly ask AI about that specific output.',
  },

  logging: {
    summary: 'Session Logging & Log Viewer',
    sessionLogging:
      '<0>Session Logging:</0> Enable automatic logging in <1>Settings → General</1>. All terminal output is saved as timestamped <2>.log</2> files to the folder you specify.',
    folderApproval:
      '<0>Folder approval:</0> The first time HoTTY uses a logging folder — whether you start a session, toggle logging on, or open the Log Viewer — a native confirm dialog asks you to approve that folder. Picking a folder via the <1>Browse...</1> button approves it automatically. Approvals persist across app launches (saved under <2>%APPDATA%\\com.hotty.terminal\\approved_log_dirs.json</2>), so you only see the dialog once per folder. The mechanism exists so a typed or imported path can\'t silently grant log access.',
    aiChatLogging:
      '<0>AI chat logs:</0> While logging is on, each AI Chat conversation is appended to a Markdown file (<1>...-AICHAT-....md</1>) in the same folder and appears in the Log Viewer. Attached images are noted but not saved. Starting a new chat, closing a tab, or switching AI provider begins a new file. Text you type is saved exactly as written, so avoid typing credentials into the chat.',
    logViewer:
      '<0>Log Viewer:</0> Open <1>New Session → Log Viewer</1> at the end of the tab list for a dedicated log-browsing pane. Files are listed by day under the device or chat they came from, with a red dot on one still being written. Press the folder name at the top to open another folder. A file still being written opens following its end, so new lines scroll into view; scroll up to stop.',
    fileTypes:
      '<0>File types:</0> A session log opens as plain text. An AI chat transcript (<1>.md</1>) opens formatted — headings, tables and code blocks, exactly as the reply looked in the AI Chat pane. A Ping Monitor log (<2>.csv</2>) opens as a table. The choice next to the file name switches either one back to the raw text, and search works the same in every view.',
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
      '<0>Saved devices:</0> Every device you connect to is kept in the Used before list, shared by all panes; × forgets one. Tick <1>Remember the passwords too</1> to store the credentials as well — they are encrypted with Windows DPAPI before being saved.',
    enable:
      '<0>Enable / disable:</0> The pane can be turned off in <1>Settings → Features</1>.',
  },

  webBrowser: {
    summary: 'Web Browser & Bookmarks',
    intro:
      'Open web pages inside HoTTY in an embedded browser — handy for network-device web admin UIs (routers, switches, iLO/iDRAC) right next to your terminals. Choose <1>🌐 Web</1> in the <0>New Session</0> menu, then click <2>🆕 New Web Browser</2> for a blank tab, or double-click a saved bookmark to open that site.',
    bookmarks:
      '<0>Bookmarks:</0> Organize sites in a folder tree in the <1>Web</1> dialog — add, rename, delete, and drag to reorder. Double-click a bookmark to open it in a new browser pane. While browsing, the bookmarks button in the toolbar lists your saved bookmarks for quick access.',
    openAll:
      '<0>Open All bookmarks:</0> Right-click a bookmark folder — in the <1>Web</1> dialog or the in-browser bookmarks list — and choose <2>Open All</2> to open every bookmark inside it (including sub-folders), each in its own browser pane. When a folder holds 5 or more bookmarks you are asked to confirm first.',
    star:
      '<0>★ Bookmark this page:</0> While browsing, click the <1>★</1> button in the toolbar to save the current page into a folder you choose.',
    toolbar:
      '<0>Toolbar:</0> Back, Forward, Reload/Stop, and an address bar. Only <1>http://</1> and <2>https://</2> addresses are allowed; a typed address without a scheme defaults to <3>http://</3>. Text that isn’t a web address is searched on the web. A zoom control zooms the page (also with Ctrl + mouse wheel), and you can set a default zoom that new panes start at.',
    passwords:
      '<0>Logins and passwords:</0> The browser keeps your login sessions and can save and autofill passwords, stored in HoTTY’s own encrypted browser profile (separate from your system Edge/Chrome).',
    clearData:
      '<0>Clear browsing data:</0> Open the ⋯ More menu in the toolbar and choose Clear browsing data to remove cookies and site data, cache, history, saved passwords, and autofill — you choose what to remove. Your bookmarks and HoTTY settings are always kept.',
    enable:
      '<0>Enable / disable:</0> The Web entry in the New Session menu can be turned off in <1>Settings → Features</1>.',
  },


  aiQuickStart: {
    summary: 'AI Quick Start Guide',
    intro:
      'HoTTY has built-in AI that can analyze terminal output, explain errors, suggest fixes, and even execute commands for you. Here\'s how to get started in 3 steps:',
    step1:
      '<0>Choose a provider:</0> Go to <1>Settings → AI → AI Provider</1> and select one. <2>Google AI Studio (Gemini)</2> or <3>Vertex AI</3> are recommended — see the comparison table below.',
    step2:
      '<0>Sign in:</0> The sign-in form for the selected provider appears right below the provider selector in <1>Settings → AI</1> — enter your credentials there.',
    step3:
      '<0>Start chatting:</0> Type a question, or select terminal text, right-click, and type your question in the <1>"Ask AI"</1> box.',
    outro:
      'That\'s it! You can start asking questions right away — no complex configuration needed.',
  },

  aiFeatures: {
    summary: 'AI Features Overview',
    aiChatHeading: 'AI Chat',
    aiChatIntro:
      'Click <0><1></1> New Session</0> → <2>"AI Chat"</2> to open the AI Chat pane. Inside it, the tab strip at the top lets you keep multiple parallel conversations — use <3>+</3> to start a fresh tab, and right-click a tab to clear its conversation. Type your question and press <4>Ctrl + Enter</4> to send.',
    linkedTerminal:
      '<0>Watched terminals:</0> Starting AI Watch on a terminal adds it to your active AI Chat conversation — toggle it on several terminals and one conversation watches them all at once. When more than one conversation is open, AI Watch opens a picker so you choose which one watches the terminal (a terminal belongs to a single conversation; picking another moves it there). Each conversation has its own color, shared by its watched terminal tabs, its conversation tab and its chips, so you can see which conversation watches which terminals. Each watched terminal appears as a chip at the left of the AI Chat toolbar, marked with the number of the pane showing it; click a chip to jump to that terminal, its × to stop watching it, or the + after the chips to pick another from a menu (a disconnected terminal greys out and re-links automatically when it reconnects). When several terminals are watched, the AI routes each command to the right one, and each command card names the terminal it runs on; otherwise it runs on the terminal you used most recently. Use + in the tab strip for a separate conversation with its own set of terminals.',
    streamWatchdog:
      '<0>Stream watchdog:</0> If an AI provider stops sending data mid-response (network drop, hung backend), the in-flight request is automatically cancelled after 3 minutes of silence and an error message appears in the chat — no more stuck "streaming" states.',
    attachImages:
      '<0>Attach images:</0> Paste an image (Ctrl + V), drop image files onto the message box, or use the paperclip button to send screenshots to the AI. PNG, JPEG, WebP and GIF are supported (up to 5 images, 5 MB each). The selected model must support image input.',
    answerLanguage:
      '<0>Answer language:</0> The AI replies in the app\'s display language by default, so switching <1>Settings → General → Display language</1> switches the AI\'s replies too. To pin a different one, open the <2>model button</2> beside the message box and choose a language — <3>Auto</3> follows the interface and shows which language that currently is. The choice is shared by every conversation in every window, including ones already under way, and applies from your next message onward. Commands, terminal output, file paths and identifiers are always left untranslated.',
    localLlmHeading: "Local LLM",
    localLlmBody: "Settings → AI → AI Provider → Local LLM talks to any server with an OpenAI-compatible API — Ollama, LM Studio, llama.cpp, vLLM — on this PC or your LAN. Enter its address (for example http://localhost:11434) and, if the server needs one, an API key. Nothing is billed. A server on another machine asks for consent once. Small models may not follow the one-command-per-reply rule, so by default only whitelisted commands run automatically. If answers seem to forget the start of a long output, raise the server's context length (Ollama: OLLAMA_CONTEXT_LENGTH).",
    mcpHeading: "AI apps (MCP)",
    mcpBody:
      "Turn on Settings → MCP → Allow control from AI apps, pick your app (Claude Desktop, Claude Code, VS Code, Cursor, Gemini CLI, Codex), press Copy setting and paste it into that app's MCP settings (for Claude Desktop: Settings → Developer → Edit Config), then restart the app. It can then list your tabs, read their screens and logs, and look up saved hosts. Every command, key (except Ctrl+C), connect and close shows an approval dialog in HoTTY first, titled with the app's name; nothing runs if you refuse or do not answer within two minutes. Passwords and keys are never available to it. What the app reads goes to whichever AI service that app uses. A plug icon in the dock shows while an app is connected. If the app gives a reason, the dialog shows it under the app's name; it is the app's own claim. A command returns its output once the prompt is back.",
    ownWindowHeading: "AI Chat in Its Own Window",
    ownWindowBody:
      "The window button at the right end of the AI Chat toolbar moves the whole pane — every conversation, its watched terminals and any terminals the AI opened — into a window of its own, so the terminal keeps the full HoTTY window. The same button moves it back. In that window a pin button keeps it above other applications, and its position and size are remembered for next time. A conversation only ever lives in one place, so the button is greyed out while a reply is streaming, a command is running, or something is waiting for your answer. Closing the AI Chat window ends its conversations, and asks first when there is anything to lose — use the move-back button to keep them. A terminal tab's right-click menu also has \"Watch in the AI Chat window\", which hands that terminal to the AI window (opening one if needed).",
    askAiHeading: 'Ask AI (Right-Click)',
    askAiBody:
      'Select text in the terminal (or click a <0>Terminal Marker</0> to select a whole output block), then right-click and type your question in the <1>"Ask AI"</1> box — press Enter to send. HoTTY opens the AI chat with your question and the selected text.',
    interactiveHeading: 'Interactive Mode (Command Execution)',
    interactiveBody:
      'When the AI suggests a command, it can send it directly to your terminal session for execution. You\'ll see the command before it runs, so you stay in control. Whenever a suggested command is waiting for your confirmation, you can run it or click "Skip" to decline — declining lets the AI know so it can suggest a different approach.',
    executionHeading: 'Execution Mode & Auto-Execute',
    executionBody:
      'The <0>execution mode</0> switch at the right end of the AI Chat toolbar controls how AI-suggested commands run: Ask each time, or Auto. In Auto, each command is judged and either runs automatically or waits for a manual confirmation, and the Max button beside the switch opens the run limit, Pause (which halts the auto-run loop without changing the mode) and a link to the safety settings. Configure the consecutive execution limit and the <1>device-response idle timeout</1> (default 10 seconds; 0 disables) in <2>Settings → AI → Command Execution</2>. When a command begins with <3>sleep N</3> (e.g. <4>sleep 120 &amp;&amp; validate</4>), HoTTY waits those seconds locally instead of sending the sleep to the device — so the idle timeout doesn\'t mis-fire during the wait — then runs any chained command afterward; toggle this and its maximum delay in <5>Settings → AI</5>.',
    safetyHeading: 'Command Safety Classifier (Whitelist / Blacklist / AI)',
    safetyBody:
      'How each command is judged for auto-execution is decided by three layers, configurable in <0>Settings → AI → Command Execution</0>. The <1>Blacklist</1> is checked first — a match never auto-runs (a manual Run is still offered). Two floors sit above both lists and cannot be edited away: a command that redirects, chains, substitutes or has a bracket outside quotes never auto-runs, and neither does one that can send data off this machine (curl, wget, nc, nmap, whois and the like) — those always ask, whichever strategy you pick. The <2>Whitelist</2> auto-runs obvious read-only commands, except with an option that runs another program or writes a file (such as sort -o or rg --pre). Anything in between is sent to the <3>AI</3>, which judges whether it changes configuration; only commands judged read-only with enough confidence auto-run, everything else asks. Both lists are fully editable: a single word matches a base command (e.g. <4>docker</4>), and an entry with spaces matches as a substring (e.g. <5>rm -rf</5>, <6>git push</6>); each list has a <7>Reset to defaults</7> button. Pick the strategy (Static / AI / <8>Hybrid</8>, the default) and the AI confidence threshold in the same place. Every execute block carries a colour-coded verdict line — Safe · whitelisted, Safe · AI, Check · AI, Blocked, or Needs confirmation — and clicking it expands the full reason, so a routine safe run reads quietly while the decision stays one click away.',
    personasHeading: 'Personas',
    personasBody:
      'Switch between AI roles (General Helper, Network Expert, Security Analyst, etc.) from the model button beside the message box. Each persona has a system prompt tailored for that domain. Click the <0>system prompt</0> indicator to inspect the exact instruction sent to the model and copy it to the clipboard.',
    personasNetworkExpert:
      'The <0>Network Expert</0> persona auto-preps a linked terminal: when its chat is linked to a live session, it automatically identifies the device and disables paging before you ask anything. Switching the linked terminal to a different device starts a fresh chat first, while reconnecting to the same device just re-disables paging and keeps your conversation.',
    connectHeading: 'AI-opened terminals',
    connectBody:
      "When an investigation needs it, the AI can ask HoTTY to open a terminal for it: a <0>PC shell</0> (to run ping, tracert or nslookup from your computer) or an <1>SSH/Telnet session to a neighbour</1> it discovered with CDP/LLDP. The request appears as a card in the chat showing the target, the login name and where the credentials would come from; you approve or decline it there. A host saved in the host tree can be asked for by its saved name instead of its address. AI-opened sessions have no tab — their output is captured for the AI and appears in the conversation — and they show up as chips beside the watched terminals, where you can open one as a real tab or disconnect it. They are limited per conversation, closed automatically when idle, and closed when the conversation is closed. Configure the policy, the shell, the limit and the idle timeout in <2>Settings → AI</2>; reusing a watched terminal's password is off by default and always asks first. The SSH host-key check is unchanged: a first connection to an unknown device still asks you.",
  },

  watchMode: {
    summary: 'Watch Mode (AI Monitoring)',
    intro:
      'Watch Mode lets AI monitor a terminal session\'s output and analyze it on demand — ideal for long-running commands or log tailing.',
    step1:
      'Click the <0><1></1></0> icon on any terminal tab to start watching — the icon and the tab underline light up in the watching conversation\'s color. With two or more AI Chat conversations open, the icon opens a picker so you choose which conversation watches the terminal.',
    step2: 'Run commands as usual. All output is captured into a buffer.',
    step3:
      'In the linked <0>AI chat tab</0>, just type your question — or right-click terminal text and choose <1>Ask AI</1>. The captured output is automatically included for analysis.',
    tip:
      '<0>Tip:</0> Let it collect output and ask AI to summarize or find errors when you\'re ready. The buffer size limit can be adjusted in <1>Settings → AI → AI Monitor Buffer Limit</1>.',
  },

  chooseProvider: {
    summary: 'Choosing an AI Provider',
    intro:
      'HoTTY supports four AI providers. Choose the one that best fits your needs:',
    thProvider: 'Provider',
    thBestFor: 'Best For',
    thAuth: 'Auth',
    thStatus: 'Status',
    geminiName: 'Google AI Studio<0></0>(Gemini)',
    geminiBestFor: 'Personal use, free tier available',
    geminiAuth: 'OAuth2',
    geminiStatus: 'Fully tested',
    vertexName: 'Google Cloud<0></0>Vertex AI',
    vertexBestFor: 'Enterprise / production use',
    vertexAuth: 'ADC / Service Account',
    vertexStatus: 'Fully tested',
    anthropicName: 'Anthropic<0></0>(Claude)',
    anthropicBestFor: 'Claude models via API key',
    anthropicAuth: 'API Key',
    experimental: 'Experimental',
    experimentalNote: '(untested — may not work as expected)',
    openaiName: 'OpenAI',
    openaiBestFor: 'GPT models via API key',
    openaiAuth: 'API Key',
    recommendation:
      '<0>Recommendation:</0> If you\'re unsure, start with <1>Google AI Studio (Gemini)</1> — it has a free tier and is the most thoroughly tested provider.',
  },

  aiSetup: {
    summary: 'AI Setup & Authentication',
    whereHeading: 'Where do I enter my credentials?',
    whereBody1:
      'Everything lives in <0>Settings → AI</0>: pick a provider there, and that provider\'s sign-in form appears right below, together with your authentication status and a Logout button.',
    whereBody2:
      'The <0>AI Chat pane</0> itself has no credential fields — while you are not signed in, it shows an <1>Open Settings</1> button that jumps straight to the AI tab. You sign in once; HoTTY re-authenticates automatically on later launches, and signing out is the Logout button in the same place.',
    geminiHeading: 'Google AI Studio (Gemini) — Sign in with Google (OAuth2)',
    geminiIntro:
      'This provider signs in with your Google account via OAuth2 — an AI Studio <0>API key cannot be used</0>. You create your own (free) OAuth client once:',
    geminiStep1:
      'In <0>Google Cloud Console</0> (console.cloud.google.com), create or select a project, then enable the <1>Generative Language API</1> (APIs & Services → Library).',
    geminiStep2:
      'Set up the <0>OAuth consent screen</0> (APIs & Services): "External" is fine. While the app is in <1>Testing</1> mode, add your own Google account under <2>Test users</2> — without this, Google blocks the sign-in.',
    geminiStep3:
      'Create the client under APIs & Services → Credentials → <0>Create credentials → OAuth client ID</0>, application type <1>Desktop app</1>, and copy the <2>Client ID</2> and <3>Client Secret</3>. No redirect URI is needed — HoTTY listens on a temporary localhost port automatically.',
    geminiStep4:
      'In HoTTY, open <0>Settings → AI</0>, select <1>Google AI Studio (Gemini)</1> as your provider, paste the Client ID and Client Secret into the sign-in form below, and click <2>"Sign in with Google"</2>.',
    geminiStep5:
      'Your browser opens Google\'s consent page — approve access within 5 minutes. HoTTY receives the sign-in locally and the chat is ready to use.',
    geminiNote:
      'Free-tier accounts may have data used for model training. Enable billing on your Google Cloud project to opt out.',
    vertexHeading: 'Google Cloud Vertex AI — ADC or Service Account',
    vertexStep1:
      'In Google Cloud Console, enable the <0>Vertex AI API</0> for your project and make sure your account (or the service account) has the <1>Vertex AI User</1> role (roles/aiplatform.user).',
    vertexStep2:
      '<0>ADC (easiest):</0> Install the Google Cloud CLI, then run:<1></1><2>gcloud auth application-default login</2><3></3>HoTTY detects these credentials automatically.',
    vertexStep3:
      '<0>Service Account (alternative):</0> Create a JSON key under IAM & Admin → Service Accounts and save it locally; in the sign-in panel choose <1>Service Account</1> and enter the key file path.',
    vertexStep4:
      'In <0>Settings → AI</0>, enter your <1>Google Cloud Project ID</1>, select a <2>Region</2>, choose the authentication type, and click <3>Sign in</3>.',
    anthropicHeading: 'Anthropic (Claude) — API Key',
    anthropicExperimental: '( Experimental)',
    anthropicStep1:
      'Create an account at <0>console.anthropic.com</0> and add API credits — API billing is separate from a Claude.ai subscription.',
    anthropicStep2:
      'Create a key under Settings → <0>API Keys</0> and copy it right away — it is shown only once (it starts with <1>sk-ant-</1>).',
    anthropicStep3:
      'In HoTTY, open <0>Settings → AI</0>, select <1>Anthropic</1> as your provider, paste the API key, and click Sign in.',
    anthropicNote:
      'This provider is experimental and has not been fully tested. Some features (Watch Mode, Interactive Mode, etc.) may not work as expected. Please report any issues you encounter.',
    openaiHeading: 'OpenAI — API Key',
    openaiExperimental: '( Experimental)',
    openaiStep1:
      'Create an account at <0>platform.openai.com</0> and set up billing or credits — API billing is separate from ChatGPT Plus.',
    openaiStep2:
      'Create a key under <0>API keys</0> and copy it right away — it is shown only once (it starts with <1>sk-</1>).',
    openaiStep3:
      'In HoTTY, open <0>Settings → AI</0>, select <1>OpenAI</1> as your provider, paste the API key, and click Sign in.',
    openaiNote:
      'This provider is experimental and has not been fully tested. Some features (Watch Mode, Interactive Mode, etc.) may not work as expected. Please report any issues you encounter.',
    troubleshootHeading: 'If sign-in fails',
    troubleshootGemini:
      '<0>Gemini:</0> An "Access blocked" / "app has not completed verification" page means your Google account is not listed under <1>Test users</1> on the OAuth consent screen. A sign-in attempt also expires after 5 minutes — just start it again.',
    troubleshootVertex:
      '<0>Vertex AI:</0> Permission (403) errors usually mean the Vertex AI API is not enabled or the <1>Vertex AI User</1> role is missing. If ADC has expired, re-run <2>gcloud auth application-default login</2>.',
    troubleshootKeys:
      '<0>OpenAI / Anthropic:</0> 401 means the key is invalid or revoked; 429 usually means you are out of credits or rate-limited.',
    credentialsNote:
      'All credentials are encrypted with Windows DPAPI and stored locally — they are never transmitted outside your machine except to the respective AI provider.',
  },

  customizing: {
    summary: 'Customizing AI Commands & Personas',
    customPersonas:
      '<0>Custom Personas:</0> In <1>Settings → AI → Personas</1>, create personas with custom system prompts. The chosen persona is applied as the initial system instruction for every new AI chat session.',
    proactiveInvestigation:
      '<0>Proactive Investigation:</0> The AI automatically suggests terminal commands when it needs more information to fulfill your request, and can capture results for continued analysis in Watch Mode.',
  },

  themes: {
    summary: 'Themes & Appearance',
    builtIn:
      'Switch between built-in themes (<0>Dark</0>, <1>Medium</1>, <2>Light</2>) in <3>Settings → Appearance → Theme</3>.',
    customThemes:
      '<0>Custom Themes:</0> Click <1>"+ Create Custom Theme"</1> to open the theme editor. Adjust any color variable and save under a custom name. Custom themes can be edited or deleted at any time.',
    providerColors:
      '<0>AI Provider Colors:</0> The theme editor includes an <1>AI Providers</1> section for customizing the brand colors used by the Gemini, OpenAI, Anthropic, and Vertex AI icons.',
    futuristic:
      '<0>Futuristic Effects:</0> The theme editor\'s <1>Futuristic Effects</1> section adds optional neon glow on active panes and sidebar icons, glassmorphism backdrop blur on modals, and configurable icon stroke width.',
    unusedPane:
      '<0>Unused Pane Background:</0> In <1>Settings → Appearance</1>, choose a solid color or custom image to show in empty grid panes.',
    language:
      '<0>Display Language:</0> Switch the interface language in <1>Settings → General → Display language</1>. HoTTY is available in English, 日本語, 简体中文, 繁體中文, 한국어, Русский, Español, and Français — the change applies instantly. (The AI response language follows this setting by default; override it in the AI chat panel\'s settings.)',
  },
} as const;
