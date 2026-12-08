# HoTTY

**AI-Integrated Advanced Terminal Emulator** built with Rust (Tauri v2) + React + TypeScript.

HoTTY is a multi-protocol terminal emulator for Windows that supports SSH, Telnet, Serial, WSL, and local shell (cmd / PowerShell / Git Bash) connections. It features a multi-pane layout, integrated utility tools, theming, and session logging.

> This is a ground-up rewrite of [HoTTY (Electron)](https://github.com/horryworks/HoTTY) using Tauri v2 for significantly improved memory efficiency and performance.

## Features

### Multi-Protocol Connections
- **SSH** with host key verification, private key authentication, and configurable algorithms
- **Telnet** with encoding support (UTF-8, Shift_JIS, EUC-JP)
- **Serial** with configurable baud rate, data bits, parity, stop bits, and flow control
- **WSL** with distribution selection
- **Local shells** — cmd, PowerShell, and Git Bash

### Multi-Pane Layout
- Flexible grid layouts: 1x1, 1x2, 2x1, 2x2, 2x3, 3x2
- Collapsible edge bars on all four edges (left, right, top, bottom)
- Keyboard pane focus navigation (`Ctrl+Tab` / `Ctrl+Shift+Tab`)
- Drag-and-drop tab reordering and pane assignment; drag a pane's header onto another pane to swap the two
- **Dock** — the icon column and a vertical tab list kept together on any window edge. Tabs on screen carry their pane's number mark; hidden tabs show their target or the newest line of output, with a dot for connected / disconnected / new output
- **Multiple windows** — open additional windows (New Window / `Ctrl+Shift+N`) in a single process; each window has its own panes and sessions, while settings, theme, host tree and bookmarks stay shared and in sync across windows

### Integrated Utility Tools
- **Log Viewer** — browse session logs, AI chat transcripts and Ping Monitor CSV logs, listed by day under the device they came from; open another folder from the pane, and follow a log that is still being written. In-pane search (`Ctrl+F`) supporting regular expressions, case matching, and a matching-lines-only view; `.md` transcripts render as formatted conversations and `.csv` logs as searchable tables, each with a one-click switch back to the raw file
- **Ping Monitor** — add targets straight into the table (paste several at once), see the last 60 replies as a bar graph with loss and average, change the interval or start CSV recording while it runs
- **Interface Traffic** — live SNMP interface traffic for switches and routers over SNMP v2c or v3: a utilisation bar and a graph of recent polls per port, errors and discards flagged only when they grow, a larger graph per port, devices used before one click away, 64-bit `ifXTable` counters where available, and DPAPI-encrypted credential storage
- **File Server** — built-in TFTP & SFTP servers for uploading firmware/config to network devices (e.g. Cisco): shows the PC address the device should use and the command to type, checks Windows Firewall before a server starts, and serves only inside the chosen folder
- **Web Browser** — embedded browser pane (Edge WebView2) for network-device web admin UIs, opened from New Session → Web with folder-organized bookmarks; keeps login sessions, can save/autofill passwords, supports per-page zoom, and can clear browsing data (cookies, cache, history, passwords) on demand

### Theming & Appearance
- Built-in themes: Dark, Medium, Light
- Custom theme support with full CSS variable control
- The Windows title bar takes its colours from the theme (Windows 11)
- Configurable font family and font size

### Localization
- Multilingual UI with an in-app **Display language** selector (Settings → General)
- 8 languages: English, 日本語, 简体中文, 繁體中文, 한국어, Русский, Español, Français — switches instantly, no restart
- AI replies follow the display language by default, overridable in the AI Chat pane

### Security & Credentials
- Windows DPAPI encryption for stored credentials
- Saved enable password — keep a host's privileged-mode password (Cisco `enable`, Huawei `super`) with its host-tree entry, and type it into that host's terminal with `Ctrl+Shift+E` or the key button in the pane header. It is decrypted only at that moment and never sent at connect time
- Credential sets — keep a username, password and enable password once (Settings → Credentials) and pick the set on any number of hosts; change it once and every host uses the new login. Exported host trees carry the sets they use, encrypted with the export password
- SSH host key verification with fingerprint display
- SSH key management — generate Ed25519 / ECDSA (P-256/384/521) / RSA (2048/3072/4096) key pairs into your `.ssh` folder as ordinary OpenSSH files, with the file permissions tightened to your account alone; copy the public key, export it, or show the `authorized_keys` line, and pick a key straight from the connection form
- Paste confirmation modal for clipboard content review

### Session Management
- Per-session encoding selection
- Fixed terminal size — pin the terminal to the width negotiated at connect for devices that latch it and ignore later resizes (e.g. Huawei USG/VRP); auto-detected by default, with per-connection and per-tab overrides
- Session logging to file — terminal output as `.txt`, and AI chat conversations as Markdown transcripts in the same folder
- Host tree filter — narrow the tree by folder name, host name or address (`Ctrl+F`); a match inside a collapsed folder is revealed, clearing the filter restores your folder state, and hosts and folders can still be dragged to reorder while it is active
- NetBox folder sync — mirror one NetBox server's Regions and Sites into the host tree as folders, named `<code> <site name>` with the field supplying the code configurable per organisation; read-only (`GET` only), never deletes anything, never touches the hosts you file inside, and keeps the DPAPI-encrypted API token bound to the server address it was issued for
- NetBox IP-range placement — folders carry the prefixes registered against them, so the New Session form suggests the folder covering the address you typed, and **Sort by IP Range** matches existing hosts in bulk and shows every move before applying it; overlapping ranges are reported and left alone rather than guessed at
- Folder details — selecting a folder shows its NetBox origin, IP ranges, direct contents, and any host whose address falls outside every range on it
- Connection host tree export/import (encrypted .htree format) — with logins, to move to another PC, or without, to share the host list

### AI Integration
- Multi-provider support: Google AI Studio (Gemini), Vertex AI, Anthropic (Claude), OpenAI (GPT)
- Local LLM — any server with an OpenAI-compatible API on this PC or the LAN (Ollama, LM Studio, llama.cpp, vLLM); the address and optional API key are encrypted together so the key only goes to that address, and nothing is billed
- AI Chat pane with streaming responses, personas, token cost tracking, a context-window usage gauge, and multiple colour-coded parallel conversations
- Image attachments — paste, drop, or attach images to an AI Chat message on vision-capable models
- Answer language — **Auto** follows the app's display language, or pin a specific one; shared by every window and applied to conversations already in progress
- Ask AI — select terminal output, right-click, and type a free-form question to send it (with the selection) to the AI Chat
- Interactive Mode — AI suggests and executes terminal commands, gated by a managed Whitelist / Blacklist + AI safety classifier
- Watch Mode — one AI Chat conversation can watch several terminals at once, with AI-suggested commands routed to the right one; captured output is sent to the AI for analysis
- Cross-window linking — link an AI Chat to a terminal running in another window
- AI Chat in its own window — move the whole pane, its conversations, and the terminals it watches or opened into a dedicated window and back; pinnable above other applications, remembers its geometry, and refuses to move mid-reply so nothing is lost
- AI-opened terminals — on request, the AI can open a PC shell (PowerShell / Command Prompt / Git Bash) or an SSH/Telnet session to a device it discovered, approved from a card in the chat; these sessions have no tab, are capped and idle-closed per conversation, and can be opened as a real tab at any time. Host Tree credentials are used without the AI ever seeing them; the default asks for every request (Settings → AI)
- Control from AI apps (MCP) — off by default; once on, Claude Desktop, Claude Code, VS Code, Cursor, Gemini CLI or Codex can list your tabs, read screens and logs, and look up saved hosts. Every command, key (except Ctrl+C), connect and close needs your approval in HoTTY, and passwords and keys are never exposed (Settings → MCP)
- One-time data-sharing disclosure shown before terminal data is first sent to a provider (reviewable in Settings → AI); a local LLM server on this PC needs none, and one on another machine asks once per host
- Customizable personas

### Additional Features
- GCE IAP tunnel support for Google Cloud instances
- SSH algorithm configuration (KEX, cipher, MAC, host key)
- System font detection
- Context menu support
- Debug log management
- In-app version switching (Settings → Versions) — install any published release, forward or back, verified against the checksum published by GitHub
- Third-Party Licenses viewer (Settings → About)
- Dialogs move by their title bar and resize from any edge or corner, like windows; sizes are remembered

## Installation

Download the latest installer from the [Releases](https://github.com/horryworks/HoTTY/releases) page.

## Development

### Prerequisites
- [Node.js](https://nodejs.org/) (LTS)
- [Rust](https://www.rust-lang.org/tools/install) (1.77.2+)
- [Tauri CLI](https://v2.tauri.app/start/prerequisites/)

### Commands

```bash
npm install              # Install frontend dependencies
npm run tauri:dev        # Start dev server + Tauri window
npm run tauri:build      # Production build with installer
npm run test             # Run frontend tests (Vitest)
npm run lint             # Run ESLint
cd src-tauri && cargo test   # Run backend tests
cd src-tauri && cargo clippy # Run Clippy lints
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React, TypeScript, Vite |
| Backend | Rust, Tauri v2 |
| Terminal | @xterm/xterm |
| State | Zustand (with persist middleware) |
| Testing | Vitest (frontend), cargo test (backend) |

## Privacy / Data Handling

HoTTY runs locally and does **not** collect telemetry, analytics, or usage data.
The only network calls it makes on its own are an optional update check against
the GitHub Releases API.

When you use the **AI features** (AI Chat, Ask AI, Interactive Mode, Watch Mode),
data is sent to the third-party AI provider you configured (Google Gemini /
Vertex AI, Anthropic, or OpenAI) using **your own API key**, under that
provider's terms and privacy policy. With **Local LLM**, data goes only to the
server address you entered — on this PC, or on another machine you run:

- **What is sent:** the messages you type, and — when you use Ask AI or enable
  Watch Mode — the relevant terminal output / commands captured from the session.
- **When:** only when you explicitly invoke an AI feature. HoTTY does not stream
  your terminal continuously.
- **Redaction:** known secret patterns are redacted from logs by default, but
  text you place into a chat message yourself is sent as-is — avoid pasting
  credentials into AI prompts.

On first use of an AI feature, HoTTY shows a one-time consent dialog summarizing
the above. Credentials and API keys are stored encrypted at rest via Windows
DPAPI.

## Trademarks

HoTTY is an independent project and is **not affiliated with, endorsed by, or
sponsored by** PuTTY, Tera Term, or any other terminal-emulator project. All
product names, logos, and trademarks referenced in this software or its
documentation are the property of their respective owners and are used for
identification purposes only.

## Export / Cryptography Notice

This software contains and uses encryption (SSH, TLS) provided by third-party
open-source libraries. It is distributed as publicly available open-source
software and the source is published openly; as such it is generally eligible
for the publicly-available-source exception under applicable export-control
regulations (e.g. U.S. EAR §742.15(b) / §740.13(e), and Japan's Foreign
Exchange and Foreign Trade Act). **You are responsible for complying with the
import, export, and use regulations of your own jurisdiction.**

## License

GPL-3.0-or-later

> The notices above are provided for transparency and are **not legal advice**.
> Consult a qualified professional for matters that require it.
