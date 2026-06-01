# CLI Architecture (React + Ink)

The CLI is a **React application running in the terminal** using Ink (React for Terminal). It provides a Claude Code-like interactive experience.

## Component Hierarchy

```
App.tsx (main orchestrator)
├── MessageDisplay.tsx (user/assistant/tool/system messages)
│   └── ToolDisplay.tsx (tool-specific rendering: compact/detail modes)
├── ThinkingIndicator.tsx (spinner during processing)
├── StatusBar.tsx (model, tokens, cost, status)
├── InputPrompt.tsx (user input with slash commands)
├── Dashboard.tsx (admin dashboard panel, toggled via Ctrl+P)
└── PermissionDialog.tsx (tool execution permission prompts)
```

## State Management

Uses `useReducer` with local state defined in `src/client/App.tsx`:

- `messages: Message[]` — conversation history
- `isProcessing: boolean` — query in progress
- `currentModel: string` — active model
- `isSpectator: boolean` — spectator mode flag
- `toolMode: "compact" | "detail"` — tool display mode
- `inputTokens, outputTokens, totalCost` — usage stats
- `connectionStatus: ConnectionStatus` — server connection state
- `showDashboard: boolean` — dashboard panel visibility

## Streaming Output

Handles `stream_delta` and `stream_end` messages from server:
- `stream_delta` — incremental text updates
- `stream_end` — final result and end of response

## Markdown Rendering

Uses `marked` + `marked-terminal` to render assistant responses with:
- Headings, lists, blockquotes
- Code blocks with syntax highlighting
- Bold, italic, inline code
- Links and emphasis

Configuration in `src/client/components/MessageDisplay.tsx` with custom terminal renderer options.

## Syntax Highlighting

Code blocks are highlighted using `cli-highlight` with language detection:
- Specified language: `highlight(code, { language: lang })`
- Auto-detection: `highlight(code)` when no language specified
- Fallback: plain text if highlighting fails

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Enter` | Submit message |
| `Escape` | Clear input |
| `Ctrl+C` | Interrupt current operation or exit CLI |
| `Ctrl+P` | Toggle admin dashboard |
| `Ctrl+V` | Paste image from clipboard |
| `↑/↓` | Navigate permission dialog options / input history |

The InputPrompt component shows contextual hints:
- "Disabled (spectator mode or processing)" when input is disabled
- "Type your message... (/ for commands, Ctrl+V to paste image)" when idle

## Slash Commands

Type `/` to see available commands with autocomplete suggestions.
Commands are defined in `src/shared/commands.ts` — adding a new command only requires updating that file (autocomplete, /help, and execution all derive from it).

| Command | Action |
|---------|--------|
| `/model <name>` | Switch model |
| `/sessions` | List available sessions with timestamps |
| `/memory` | View public memory content |
| `/context` | Show context usage breakdown (token distribution by category) |
| `/compact` | Context compaction (auto-managed by SDK) |
| `/tool-mode [mode]` | Tool display: `compact` (default) or `detail` |
| `/skill <action>` | Manage skills (list, install, remove, enable, disable) |
| `/wiki <action>` | Wiki commands (search, list, stats, index, ingest, graph, backlinks, orphans, history, diff) |
| `/deep <topic>` | Deep research on a topic (⚡ skill command, processed by AI) |
| `/dashboard` | Open admin dashboard (or press Ctrl+P) |
| `/paste` | Paste image from clipboard |
| `/attach <path>` | Attach a local image file |
| `/clear` | Clear screen |
| `/help` | Show help |
| `/stop-server` | Stop the server and exit |
| `/exit` | Exit CLI (server keeps running) |
| `Ctrl+C` | Interrupt current operation or exit |

**Command types:**
- **System commands** — handled client-side in `App.tsx` (e.g., `/model`, `/clear`)
- **Skill commands** (`isSkillCommand: true`) — passed through to the server for the LLM to handle via skills (e.g., `/deep`)

## Image Paste & Attachments

The CLI supports attaching images to messages via clipboard paste or file attachment. Images are saved locally and referenced by file path in the message sent to the agent. The agent can then use its Read tool to view the image content.

**Usage:**

| Method | Action |
|--------|--------|
| `Ctrl+V` | Paste image from clipboard (keyboard shortcut) |
| `/paste` | Paste image from clipboard (slash command) |
| `/attach <path>` | Attach a local image file (supports `~` expansion) |

**Auto-detection (macOS):** When you take a screenshot (e.g., `Cmd+Shift+4`), the CLI automatically detects the image in your clipboard and shows a green hint: `📋 Image detected in clipboard — press Ctrl+V to attach`. Just press `Ctrl+V`, type your message, and press Enter.

**Supported formats:** PNG, JPG, JPEG, GIF, BMP, WebP, TIFF, SVG

**Workflow:**
1. Take a screenshot (`Cmd+Shift+4`) or copy an image to clipboard
2. Press `Ctrl+V` (or run `/paste`) — image is saved to `data/uploads/`
3. Attachment indicator shows in the input area (📎 filename + size)
4. Type your message and press Enter
5. The message is sent with `[Attached image: /absolute/path]` appended
6. Agent can read the image file using the Read tool

**Platform support:**
- **macOS**: Uses `osascript` (native AppleScript) to read PNG clipboard data; auto-detection polling every 3s
- **Linux**: Uses `xclip` (if installed) to read clipboard image data
- **Windows**: Uses PowerShell `System.Windows.Forms.Clipboard` API

**Clearing attachments:** Press `Escape` in the input field to clear attached images.

> **Note:** You cannot paste images directly with `Cmd+V` in the terminal — terminal stdin only supports text. Use `Ctrl+V` (which the CLI intercepts to read clipboard images) instead.

## Deep Research (`/deep`)

Multi-source investigation workflow powered by the `deep-research` skill. The skill is automatically installed as a built-in default during `npm run init` (see `src/skills/builtins.ts`).

**Usage:** `/deep <topic>` — e.g., `/deep 2026年AI芯片市场趋势`

**5-phase methodology** (defined in `.molly/skills/deep-research/skill.md`):
1. **PLAN** — Decompose topic into 3-5 subtopics with search strategies
2. **RESEARCH** — Parallel multi-source search (WebSearch + WebFetch), 10-15 sources
3. **SYNTHESIZE** — Build structured report with inline citations `[1][2]`
4. **VERIFY** — Citation accuracy and fact consistency check
5. **PERSIST** — Save as Obsidian-compatible markdown with YAML frontmatter

**Prerequisites:** Configure `webSearch.apiToken` in `.molly/settings.json` for WebSearch tool access.

**Report output:** Reports are saved to `{obsidian.vaultPath}/{obsidian.researchDir}/` (or `data/research/` as fallback) with YAML frontmatter including title, tags, confidence level, and numbered references.

## Tool Display Modes

Tool execution can be displayed in two modes, controlled by `/tool-mode`:

- **compact** (default): One-line summary per tool call (e.g., `🔧 Bash: $ ls -la`)
- **detail**: Full input and output with tool-specific formatting:
  - **Bash**: Shows command and output
  - **Edit**: Shows file path with diff-style old/new strings
  - **Write/Read**: Shows file path and line count/range
  - **Grep/Glob**: Shows pattern and search path

Tool messages are synchronized across all clients in the session via WebSocket.

## Server Connection Status

The StatusBar displays the server connection status with a color-coded indicator:

| Status | Indicator | Color | Description |
|--------|-----------|-------|-------------|
| Connected | ✓ | Green | Successfully connected to server |
| Connecting | ⟳ | Yellow | Establishing connection to server |
| Reconnecting | ⟳ | Yellow | Attempting to reconnect (shows attempt count) |
| Disconnected | ✗ | Red | Not connected to server |
| Failed | ✗ | Red | Connection failed (shows error reason) |

The connection status is managed by `WebSocketClient` and automatically updates in real-time. Status changes are dispatched to the React state via `SET_CONNECTION_STATUS` action.

## CLI Arguments

```bash
# Start with default session (cli-local)
npm run dev:cli

# Start with custom session ID
npm run dev:cli -- --session my-session
npm run dev:cli -- --session=another-session
```

**Slash Command UX:**
- Type `/` → shows command suggestions panel
- Type more characters (e.g., `/mod`) → filters suggestions
- `↑/↓` → navigate filtered commands
- `Tab` → auto-complete selected command
- `Enter` → submit selected command
- `Escape` → clear input

## Session Management in CLI

The CLI maintains a single session identified by `CLI_CONVERSATION_ID = "cli-local"`.

- `/sessions` lists all stored sessions (from both CLI and DingTalk bot)
- Sessions are sorted by last modified time
- Current session is marked with `← current`
- Session data stored in `data/sessions/{sessionId}/transcript.jsonl`
