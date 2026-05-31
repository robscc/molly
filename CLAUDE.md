# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Initialization
npm run init             # Initialize .molly configuration directory (interactive)

# Development
npm run dev:server       # Start Molly Server (HTTP + WebSocket on port 7890)
npm run stop:server      # Stop running Molly Server
npm run dev:cli          # Start CLI client (auto-starts server if not running)
npm run dev:cli -- --session <alias>  # Start CLI with custom session alias
npm run dev:cli -- --list             # List all sessions
npm run dev:bot          # Start DingTalk bot
npm run summarize        # Manually trigger memory summarization

# Type checking
npx tsc --noEmit         # TypeScript type check (run before commits)

# Build
npm run build            # Production build via tsup
```

### Configuration

Molly uses an independent configuration directory `.molly/` to store project-specific settings, separate from Claude Code's global configuration.

**Initialize configuration:**
```bash
npm run init
```

This interactive command will:
- Create `.molly/` directory if it doesn't exist
- Generate `.molly/settings.json` with configuration template (merge mode if already exists)
- Prompt for API tokens, model preferences, and optional integrations (WebSearch, Obsidian)
- Create `.molly/.gitignore` to protect sensitive configuration
- Seed built-in default skills (e.g., `deep-research`)

**Configuration file structure:**

`.molly/settings.json`:
```json
{
  "model": {
    "default": "aliyun/qwen3.7-max[1M]",
    "available": [
      "aliyun/qwen3.7-max[1M]",
      "aliyun/qwen3.6-plus",
      "aliyun/glm-5.1"
    ],
    "auth": {
      "token": "your-api-token",
      "baseUrl": "https://api.example.com",
      "authHeader": "Authorization"
    }
  },
  "dingtalk": {
    "appKey": "your-app-key",
    "appSecret": "your-app-secret"
  },
  "langfuse": {
    "enabled": false,
    "publicKey": "",
    "secretKey": "",
    "baseUrl": ""
  },
  "webSearch": {
    "apiToken": ""
  },
  "obsidian": {
    "vaultPath": "",
    "researchDir": "Molly/Research",
    "wikiDir": "Molly/Wiki",
    "rawDir": "Molly/Raw",
    "memoryDir": "Molly/Memory",
    "syncMemory": false,
    "permissions": {
      "defaultLevel": "internal",
      "sessionRoles": {}
    }
  }
}
```

**Configuration priority:**
1. `.molly/settings.json` (project-specific, highest priority)
2. Environment variables (`.env` file or system env)
3. Default values

**Environment variable mapping:**
- `model.auth.token` → `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`
- `model.auth.baseUrl` → `ANTHROPIC_BASE_URL`
- `model.auth.authHeader` → `ANTHROPIC_AUTH_HEADER`
- `model.default` → `MOLLY_MODEL`
- `model.available` → `MOLLY_AVAILABLE_MODELS` (comma-separated)
- `dingtalk.appKey` → `DINGTALK_APP_KEY`
- `dingtalk.appSecret` → `DINGTALK_APP_SECRET`
- `langfuse.*` → `LANGFUSE_*`
- `webSearch.apiToken` → `WEBSEARCH_API_TOKEN`

**Init merge mode:** Running `npm run init` when `settings.json` already exists uses merge mode — existing values are preserved, prompts show current values in brackets, pressing Enter keeps the original value, typing a new value overrides it. The `deepMerge` function ensures empty template values never overwrite real configuration.

### Session Management

Sessions are identified by user-friendly **aliases** (e.g., "meeting-notes", "debug-session") which map to internal UUIDs.

**Listing sessions:**
```bash
npm run dev:cli -- --list
```
Output:
```
Session alias         Messages  Last active
─────────────────────────────────────────────
cli-local             5         2h ago
meeting-notes         12        1d ago
debug-session         3         3d ago
```

**Creating a new session:**
```bash
npm run dev:cli -- --session my-new-session
```
If the alias doesn't exist, a new session is created.

**Joining an existing session:**
```bash
npm run dev:cli -- --session meeting-notes
```
If the session exists, you'll see a conflict dialog with options:
- **Rejoin existing session** - Continue the conversation
- **Create new (meeting-notes-2)** - Create a new session with auto-generated alias
- **Cancel** - Exit without joining

**Starting without --session flag:**
```bash
npm run dev:cli
```
Shows a session selector UI where you can:
- Select an existing session to rejoin
- Choose "[New session]" to create a new one

### Stopping the Server

- **npm script**: `npm run stop:server` (sends shutdown request to running server)
- **From CLI**: Use `/stop-server` command (stops server + exits client)
- **From API**: `curl -X POST http://localhost:7890/api/shutdown`
- **Manually**: Kill the server process or `Ctrl+C` if running in foreground
- **Note**: `/exit` only exits the client, server keeps running

## Architecture: Server-Client Model

Molly uses a **Server-Client architecture** where the server handles all core logic and clients are lightweight UI terminals.

```
┌─────────────────────────────────────────────────────────────────┐
│                        Molly Server                             │
│  HTTP Server (port 7890) + WebSocket /ws                        │
│                                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐     │
│  │ Session      │  │ Conversation │  │ Pipeline Engine  │     │
│  │ Manager      │  │ Lock         │  │ (context/hooks)  │     │
│  └──────────────┘  └──────────────┘  └──────────────────┘     │
│                                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐     │
│  │ Memory       │  │ SDK Query    │  │ Langfuse         │     │
│  │ Store        │  │ Executor     │  │ Observer         │     │
│  └──────────────┘  └──────────────┘  └──────────────────┘     │
└─────────────────────────────────────────────────────────────────┘
        ▲               ▲               ▲
        │ HTTP/WS       │ HTTP/WS       │ HTTP/WS
        │               │               │
   ┌────┴────┐    ┌────┴────┐    ┌────┴────┐
   │ Client 1 │    │ Client 2 │    │ Client 3 │
   │ (Active) │    │(Spectator)│   │ (Active) │
   └─────────┘    └─────────┘    └─────────┘
```

### Key Benefits
- **Fast client startup**: Clients connect to already-running server
- **Multi-client support**: Multiple CLI clients can share sessions
- **Spectator mode**: Clients can watch conversations without participating
- **Session locking**: Only one client can send messages at a time

## Architecture: The Context Assembly Pipeline

All requests (CLI and DingTalk) flow through a **5-step context assembly pipeline** before calling `query()`. This is the core architectural pattern—any changes to how context is built MUST follow this pattern.

```
Incoming Message
    ↓
┌─────────────────────────────────────────────────────────────┐
│  Context Assembly Pipeline (Application Layer)              │
│                                                             │
│  Step 1: baseConfig    → Load Config, initialize sendFn    │
│  Step 2: resolveAgent  → Route to Agent.md by rules        │
│  Step 3: injectMemory  → Read public.md, append to prompt  │
│  Step 4: injectWiki    → Search Obsidian vault, inject     │
│           relevant wiki entries (with permission filter)    │
│  Step 5: buildOptions  → Assemble final SDK Options        │
│           (includes sessionId, sessionStore, hooks, MCP)    │
└─────────────────────────────────────────────────────────────┘
    ↓
query({ prompt, options }) → AsyncGenerator<SDKMessage>
    ↓
┌─────────────────────────────────────────────────────────────┐
│  Langfuse Observer (wraps stream)                          │
│  - Trace per query, Generation per assistant message       │
└─────────────────────────────────────────────────────────────┘
    ↓
Collect result → Reply via DingTalk webhook / WebSocket broadcast
```

### Pipeline Hook System

Each step is a `ContextHook` function that transforms `ContextState`:

```typescript
type ContextState = {
  config: Config;
  conversationId: string;
  sendFn: SendMessageFn;
  agentName: string;      // populated by resolveAgent
  agentPrompt: string;    // populated by resolveAgent
  publicMemory: string;   // populated by injectMemory
  sessionId: string;      // populated by buildOptions
  options: Options | null; // populated by buildOptions
};

type ContextHook = (state: ContextState) => Promise<ContextState>;
```

**Extension pattern**: Override any step via `molly.config.json`:

```json
{
  "pipeline": {
    "hooks": {
      "resolveAgent": "./custom/my-resolver.ts"
    }
  }
}
```

The custom file must export a default `ContextHook` function.

## Server Components

### Session Manager (`src/server/session-manager.ts`)

Manages conversation sessions with lock-based concurrency control:
- Each session has a unique ID mapped from `conversationId`
- Only one client can hold the lock at a time (Active mode)
- Other clients in the session are Spectators (read-only)
- Lock is released when conversation ends

### Query Executor (`src/server/query-executor.ts`)

Executes SDK queries with streaming support:
- Runs the context assembly pipeline
- Calls `query()` with built options
- Wraps stream with Langfuse observer
- Broadcasts streaming events to all session clients via WebSocket
- Handles interrupts via AbortController

### WebSocket Handler (`src/server/ws-handler.ts`)

Manages WebSocket connections and message routing:
- Client → Server: join, leave, message, interrupt, set_model, permission_response
- Server → Client: stream_delta, stream_end, system, tool_start, tool_end, lock_acquired, lock_released, permission_request, usage, error, welcome

## Client Components

### Auto-Start (`src/client/auto-start.ts`)

Automatically starts the server if not running:
1. Checks server health via `/health` endpoint
2. If not running, spawns server as detached child process
3. Waits up to 30 seconds for server to become healthy
4. Returns control to client

### WebSocket Client (`src/client/ws-client.ts`)

Handles WebSocket communication with automatic reconnection:
- Sends typed messages to server
- Receives and dispatches server messages
- Reconnects on disconnect (up to 5 attempts)

### App Component (`src/client/App.tsx`)

Pure React UI component that:
- Connects to server via WebSocket
- Loads session history on join
- Handles user input and slash commands
- Shows streaming responses in real-time
- Displays spectator mode indicator when locked out

### Multi-Client & Spectator Mode

Multiple CLI clients can connect to the same session simultaneously:

**Lock semantics:**
- Lock is acquired **only during an active query** (not on join)
- The client sending a message holds the lock until the response completes
- Other clients in the session see the conversation in real-time (spectator mode)
- When the query finishes, the lock is released and any client can send

**Joining a session:**
- Server sends `session_history` with all past user/assistant messages
- If another client is actively querying, new joiner enters spectator mode
- All clients in the session receive streaming updates

**Spectator mode flow:**
```
Client A: sends message → acquires lock
Client B: receives lock_acquired(A) → becomes spectator
Client B: receives user_message from A → sees what A asked
Client B: receives stream_delta events → watches response in real-time
Client A: query finishes → lock_released
Client B: receives lock_released → can now send messages
```

## Key Components

### Session Management (`src/session/`)

- **Identity**: Each DingTalk `conversationId` maps to a UUID `sessionId`
- **Storage**: SDK writes transcripts to `~/.claude/projects/{sanitized-cwd}/{sessionId}.jsonl`; `FileSessionStore` mirrors to `data/sessions/{sessionId}/transcript.jsonl`
- **Mapping**: `SessionMapper` maintains `data/sessions/mapping.json`
- **Resume**: Checks if SDK session file exists → uses `Options.resume = sessionId` for existing sessions, `Options.sessionId = sessionId` for new sessions (mutually exclusive per SDK spec)

### Agent Routing (`src/context/resolve-agent.ts`)

- Routes `conversationId` → Agent name via `data/routing.json`
- Loads system prompt from `data/agents/{name}.md`
- Fallback to `data/agents/default.md` if no match

### Public Memory (`src/memory/`)

- **Write path**: SDK `Stop` hook extracts `last_assistant_message` → appends to `data/memory/pool/{timestamp}.jsonl`
- **Summarize**: `npm run summarize` reads pool → Claude API → writes `data/memory/public.md` → clears pool
- **Inject**: `injectMemory` hook reads `public.md` → appends to system prompt as `## Shared Memory` section

### Skills (`.molly/skills/`)

- Standard Claude Code format: `.md` files with frontmatter in `.molly/skills/`
- Enabled via `Options.skills: "all"`
- Example: `create-agent.md` generates new Agent personas

### Observability (`src/observability/langfuse.ts`)

- `withLangfuse()` wraps `AsyncGenerator<SDKMessage>` to log traces
- Requires `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` env vars
- Gracefully no-ops if keys not set

## Entry Points

| File | Purpose |
|------|---------|
| `src/server/index.ts` | HTTP + WebSocket server entry |
| `src/client/index.tsx` | Interactive CLI client with React + Ink UI |
| `src/bot.ts` | DingTalk stream bot, uses pipeline + langfuse |
| `src/context/pipeline.ts` | Orchestrates 4-step context assembly |
| `src/memory/summarize.ts` | Standalone script for memory summarization |

## CLI Architecture (React + Ink)

The CLI is a **React application running in the terminal** using Ink (React for Terminal). It provides a Claude Code-like interactive experience.

### Component Hierarchy

```
App.tsx (main orchestrator)
├── MessageDisplay.tsx (user/assistant/tool/system messages)
│   └── ToolDisplay.tsx (tool-specific rendering: compact/detail modes)
├── ThinkingIndicator.tsx (spinner during processing)
├── StatusBar.tsx (model, tokens, cost, status)
├── InputPrompt.tsx (user input with slash commands)
└── PermissionDialog.tsx (tool execution permission prompts)
```

### State Management

Uses `useReducer` with local state defined in `src/client/App.tsx`:

- `messages: Message[]` — conversation history
- `isProcessing: boolean` — query in progress
- `currentModel: string` — active model
- `isSpectator: boolean` — spectator mode flag
- `toolMode: "compact" | "detail"` — tool display mode
- `inputTokens, outputTokens, totalCost` — usage stats
- `connectionStatus: ConnectionStatus` — server connection state (connected/disconnected/reconnecting/failed)

### Streaming Output

Handles `stream_delta` and `stream_end` messages from server:
- `stream_delta` — incremental text updates
- `stream_end` — final result and end of response

### Markdown Rendering

Uses `marked` + `marked-terminal` to render assistant responses with:
- Headings, lists, blockquotes
- Code blocks with syntax highlighting
- Bold, italic, inline code
- Links and emphasis

Configuration in `src/client/components/MessageDisplay.tsx` with custom terminal renderer options.

### Syntax Highlighting

Code blocks are highlighted using `cli-highlight` with language detection:
- Specified language: `highlight(code, { language: lang })`
- Auto-detection: `highlight(code)` when no language specified
- Fallback: plain text if highlighting fails

### Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Enter` | Submit message |
| `Escape` | Clear input |
| `Ctrl+C` | Interrupt current operation or exit CLI |
| `↑/↓` | Navigate permission dialog options |

The InputPrompt component shows contextual hints:
- "Disabled (spectator mode or processing)" when input is disabled
- "Type your message... (/ for commands)" when idle

### Slash Commands

Type `/` to see available commands with autocomplete suggestions.
Commands are defined in `src/shared/commands.ts` — adding a new command only requires updating that file (autocomplete, /help, and execution all derive from it).

| Command | Action |
|---------|--------|
| `/model <name>` | Switch model |
| `/sessions` | List available sessions with timestamps |
| `/memory` | View public memory content |
| `/compact` | Context compaction (auto-managed by SDK) |
| `/tool-mode [mode]` | Tool display: `compact` (default) or `detail` |
| `/skill <action>` | Manage skills (list, install, remove, enable, disable) |
| `/wiki <action>` | Wiki commands (search, list, stats, index, ingest) |
| `/deep <topic>` | Deep research on a topic (⚡ skill command, processed by AI) |
| `/clear` | Clear screen |
| `/help` | Show help |
| `/stop-server` | Stop the server and exit |
| `/exit` | Exit CLI (server keeps running) |
| `Ctrl+C` | Interrupt current operation or exit |

**Command types:**
- **System commands** — handled client-side in `App.tsx` (e.g., `/model`, `/clear`)
- **Skill commands** (`isSkillCommand: true`) — passed through to the server for the LLM to handle via skills (e.g., `/deep`)

### Deep Research (`/deep`)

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

### WikiLLM — Obsidian Wiki Integration

Implements Karpathy's LLM Wiki pattern on top of Obsidian vault with document-level access control. Every conversation **automatically** searches the wiki for relevant context and injects it into the system prompt.

**Automatic injection** (no user action needed):
```
User message → extract keywords → WikiRetriever search → permission filter → inject top-K results into systemPrompt
```

**Obsidian vault structure:**
```
{vaultPath}/
└── Molly/
    ├── SCHEMA.md          # Wiki schema (agent instructions)
    ├── Wiki/              # LLM-compiled knowledge pages
    │   ├── INDEX.md       # Auto-generated index
    │   ├── concepts/      # Concept entries
    │   ├── projects/      # Project knowledge
    │   └── decisions/     # Decision records
    ├── Raw/               # Raw source documents (immutable)
    ├── Research/          # Deep research reports
    └── Memory/            # Public memory
```

**Explicit commands (`/wiki`):**

| Subcommand | Action |
|------------|--------|
| `/wiki search <query>` | Search wiki entries by keyword/tag |
| `/wiki list` | List all accessible wiki pages |
| `/wiki stats` | Show wiki statistics (pages, tags, links) |
| `/wiki index` | Rebuild wiki index from vault |
| `/wiki ingest <path>` | Compile raw document into wiki pages |

**Server API endpoints:**
- `GET /api/wiki/search?q=<query>&tag=<tag>` — search with permission filtering
- `GET /api/wiki/list` — list accessible pages
- `GET /api/wiki/stats` — vault statistics
- `POST /api/wiki/index` — rebuild index
- `POST /api/wiki/ingest` `{ path }` — compile raw → wiki

#### Wiki Permission Model

Each document declares access control via YAML frontmatter:

```yaml
permission:
  level: restricted          # public | internal | restricted | private
  readers:
    - "@team-lead"           # role match
    - "user:zhangsan"        # user ID match
  writers:
    - "@admin"
  owner: zhangsan
```

| Level | Who can read |
|-------|-------------|
| `public` | Anyone |
| `internal` | Any authenticated session (default) |
| `restricted` | Only listed readers + owner |
| `private` | Owner only |

**Session identity resolution** (`src/wiki/permission.ts`):
- CLI sessions → `owner` role (full access)
- DingTalk sessions → lookup `userId` in `obsidian.permissions.sessionRoles`
- API sessions → `api-user` default role

#### Wiki Retrieval Architecture

`WikiRetriever` uses multi-signal relevance scoring (no vector DB needed):

| Signal | Weight | Description |
|--------|--------|-------------|
| Tag match | 0.4 | Query keyword matches document tags |
| Title match | 0.3 | Keyword appears in title |
| Summary match | 0.15 | Keyword appears in summary/abstract |
| Wikilink boost | 0.1 | Document linked from already-matched docs |
| Time decay | 0.05 | Recently modified docs get small boost |

**Pipeline integration:** The `injectWiki` hook runs as Step 4 in the context assembly pipeline (between `injectMemory` and `buildOptions`), guarded by `config.obsidian.syncMemory === true`.

### Tool Display Modes

Tool execution can be displayed in two modes, controlled by `/tool-mode`:

- **compact** (default): One-line summary per tool call (e.g., `🔧 Bash: $ ls -la`)
- **detail**: Full input and output with tool-specific formatting:
  - **Bash**: Shows command and output
  - **Edit**: Shows file path with diff-style old/new strings
  - **Write/Read**: Shows file path and line count/range
  - **Grep/Glob**: Shows pattern and search path

Tool messages are synchronized across all clients in the session via WebSocket.

### Server Connection Status

The StatusBar displays the server connection status with a color-coded indicator:

| Status | Indicator | Color | Description |
|--------|-----------|-------|-------------|
| Connected | ✓ | Green | Successfully connected to server |
| Connecting | ⟳ | Yellow | Establishing connection to server |
| Reconnecting | ⟳ | Yellow | Attempting to reconnect (shows attempt count) |
| Disconnected | ✗ | Red | Not connected to server |
| Failed | ✗ | Red | Connection failed (shows error reason) |

The connection status is managed by `WebSocketClient` and automatically updates in real-time. Status changes are dispatched to the React state via `SET_CONNECTION_STATUS` action.

### CLI Arguments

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

### Session Management in CLI

The CLI maintains a single session identified by `CLI_CONVERSATION_ID = "cli-local"`.

- `/sessions` lists all stored sessions (from both CLI and DingTalk bot)
- Sessions are sorted by last modified time
- Current session is marked with `← current`
- Session data stored in `data/sessions/{sessionId}/transcript.jsonl`

## Extension Patterns

### Adding a New Hook Step

1. Create `src/context/hooks/my-step.ts` exporting default `ContextHook`
2. Register in `src/context/pipeline.ts` STEP_NAMES array
3. Add default implementation to DEFAULT_HOOKS map
4. Add optional override path to `PipelineConfig.hooks` type

### Adding a New Agent Persona

1. Create `data/agents/{name}.md` with system prompt
2. Add rule to `data/routing.json`:
   ```json
   { "match": { "conversationId": "cid..." }, "agent": "{name}" }
   ```

### Adding and Managing Skills

Molly supports installing skills from multiple providers. Use the `/skill` command to manage skills.

#### Supported Providers

| Provider | Source Format | Example |
|----------|--------------|---------|
| **Local** | `local:<path>` or `<path>` | `local:./my-skill`, `./my-skill` |
| **GitHub** | `github:<owner>/<repo>[/<path>]` | `github:anthropics/claude-code/skills/review` |
| **GitLab** | `gitlab:<owner>/<repo>[/<path>]` | `gitlab:myorg/myskills/code-review` |
| **ClawhHub** | `clawhub:<owner>/<name>` | `clawhub:matrixy/agent-browser-clawdbot` |
| **SkillSh** | `skillsh:<owner>/<repo>/<name>` | `skillsh:vercel-labs/skills/find-skills` |
| **HTTP** | `<url>` (zip/tar.gz) | `https://example.com/skill.zip` |

#### Installing Skills

**From GitHub:**
```bash
/skill install github:anthropics/claude-code/skills/review
/skill install github:user/repo/path/to/skill@branch  # specific branch
```

**From GitLab:**
```bash
/skill install gitlab:myorg/myskills/code-review
```

**From ClawhHub:**
```bash
/skill install clawhub:matrixy/agent-browser-clawdbot
```

**From SkillSh:**
```bash
/skill install skillsh:vercel-labs/skills/find-skills
```

**From HTTP URL:**
```bash
/skill install https://example.com/my-skill.zip
/skill install https://example.com/my-skill.tar.gz
```

**From local path:**
```bash
/skill install local:./my-skill
/skill install /absolute/path/to/skill
/skill install ./my-skill  # shorthand
```

#### Managing Installed Skills

**List installed skills:**
```bash
/skill list
```

**View skill details:**
```bash
/skill info <skill-name>
```

**Enable/disable a skill:**
```bash
/skill enable <skill-name>
/skill disable <skill-name>
```

**Update a skill:**
```bash
/skill update <skill-name>  # update specific skill
```

**Uninstall a skill:**
```bash
/skill uninstall <skill-name>
```

#### Creating a Local Skill

To create a local skill manually:

1. Create `.molly/skills/{skill-name}/` directory
2. Create `skill.md` with frontmatter:
   ```markdown
   ---
   name: skill-name
   version: 1.0.0
   description: What this skill does
   author: Your Name
   tags: [tag1, tag2]
   dependencies: [other-skill]
   ---
   
   # Skill Name
   
   Instructions for the agent...
   
   ## Usage
   
   Describe how to use this skill...
   ```

#### Skill Directory Structure

```
.molly/skills/
├── my-skill/
│   ├── skill.md          # Skill definition (required)
│   ├── README.md         # Documentation (optional)
│   └── config.json       # Configuration (optional)
└── another-skill/
    └── skill.md
```

#### Skill Manifest Fields

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes | Unique skill identifier (kebab-case) |
| `version` | Yes | Semantic version (e.g., "1.0.0") |
| `description` | Yes | Brief description of the skill |
| `author` | No | Skill author |
| `tags` | No | Array of tags for categorization |
| `dependencies` | No | Array of other skill names this skill depends on |
| `requiredTools` | No | Array of tools this skill requires |

#### Skill Registry

Installed skills are tracked in `data/skills/registry.json`:

```json
{
  "skills": [
    {
      "name": "my-skill",
      "version": "1.0.0",
      "provider": "local",
      "source": "local:./my-skill",
      "enabled": true,
      "installedAt": "2026-05-30T00:00:00.000Z",
      "checksum": "abc123..."
    }
  ]
}
```

#### Provider Configuration

**GitHub Token (Optional)**

To avoid GitHub API rate limits when installing skills from GitHub or SkillSh, you can configure a GitHub Personal Access Token:

**Option 1: .molly/settings.json (Recommended)**
```json
{
  "github": {
    "token": "github_pat_..."
  }
}
```

**Option 2: molly.config.json**
```json
{
  "github": {
    "token": "github_pat_..."
  }
}
```

**Option 3: Environment Variable**
```bash
export GITHUB_TOKEN=github_pat_...
```

The token is optional but recommended for heavy usage. Without authentication, GitHub limits API requests to 60 per hour from your IP address. With authentication, the limit increases to 5000 requests per hour.

**Required Token Permissions:**
- `public_repo` (for public repositories)
- `repo` (for private repositories)

**Other Provider Credentials**

Additional provider credentials can be configured in `data/skills/providers.json`:

```json
{
  "gitlab": {
    "token": "glpat-...",
    "baseUrl": "https://gitlab.com/api/v4"
  }
}
```

## Critical Files (Architectural Backbone)

| File | Role |
|------|------|
| `src/shared/protocol.ts` | Client ↔ Server protocol types |
| `src/shared/commands.ts` | Slash command registry (autocomplete + execution) |
| `src/server/index.ts` | HTTP + WebSocket server entry |
| `src/server/routes.ts` | REST API routes (sessions, memory, skills, wiki) |
| `src/server/session-manager.ts` | Session management with lock mechanism |
| `src/server/query-executor.ts` | SDK query execution with streaming |
| `src/server/ws-handler.ts` | WebSocket message routing |
| `src/client/index.tsx` | CLI client entry |
| `src/client/App.tsx` | Main UI component |
| `src/client/types.ts` | Client-side Message and PermissionRequest types |
| `src/client/auto-start.ts` | Server auto-start logic |
| `src/client/components/MessageDisplay.tsx` | Message rendering (delegates to ToolDisplay) |
| `src/client/components/ToolDisplay.tsx` | Tool-specific rendering (compact/detail modes) |
| `src/client/components/ResearchProgress.tsx` | Deep Research progress panel |
| `src/client/components/InputPrompt.tsx` | Input with history navigation + slash command autocomplete |
| `src/context/types.ts` | ContextState and ContextHook interfaces |
| `src/context/pipeline.ts` | 5-step pipeline orchestrator with hook resolution |
| `src/context/hooks/build-options.ts` | Final Options assembly (sessionStore, MCP, hooks, skills) |
| `src/context/hooks/inject-wiki.ts` | Obsidian wiki context injection hook |
| `src/session/store.ts` | FileSessionStore implementation |
| `src/memory/pool.ts` | Memory pool read/write |
| `src/memory/public.ts` | Public memory read/write |
| `src/research/persist.ts` | Deep Research report persistence (Obsidian format) |
| `src/research/detector.ts` | Research phase marker detection from streaming text |
| `src/wiki/types.ts` | Wiki system type definitions |
| `src/wiki/indexer.ts` | Obsidian vault scanner + frontmatter parser |
| `src/wiki/permission.ts` | Document-level ACL + session role resolution |
| `src/wiki/retriever.ts` | Multi-signal wiki retrieval with permission filtering |
| `src/wiki/compiler.ts` | Raw → Wiki page compiler + INDEX.md generation |
| `src/skills/builtins.ts` | Built-in default skill seeding (deep-research) |
| `src/cli/init.ts` | Interactive init with merge mode + deepMerge utility |

## Configuration

- **Project Settings**: `.molly/settings.json` (model config, API tokens, integrations - use `npm run init` to create, supports merge mode)
- **Environment**: `.env` (see `.env.example`)
- **Pipeline**: `molly.config.json` (hook overrides, memory settings, GitHub token)
- **Routing**: `data/routing.json` (conversation → agent mapping)
- **Agents**: `data/agents/*.md` (system prompts)
- **Skills**: `.molly/skills/*.md` (agent capabilities)
- **Built-in Skills**: `src/skills/builtins.ts` (auto-seeded during init, e.g., deep-research)
- **Slash Commands**: `src/shared/commands.ts` (single source of truth for all commands)

## 端到端测试要求 (E2E Testing Requirements)

**每次完成一个功能后，必须执行端到端测试，包括：**

1. **核心功能测试** - 验证新功能的完整流程
2. **相关功能测试** - 测试与新功能相关的所有周边功能
3. **集成测试** - 验证功能间的交互和数据流
4. **回归测试** - 确保新功能没有破坏现有功能

**测试范围示例：**
- 新功能：`/skill install`
  - 测试：install → list → enable/disable → update → uninstall
  - 验证：registry.json 文件更新、.molly/skills/ 目录创建、文件下载完整性
- 新功能：配置系统
  - 测试：init → 加载配置 → 优先级验证 → 环境变量覆盖
  - 验证：.molly/settings.json 读取、.env 回退、配置合并逻辑

**测试检查清单：**
- [ ] 所有相关 API 端点正常响应
- [ ] 数据持久化正确（文件写入/读取）
- [ ] 错误处理和边界情况
- [ ] 与其他功能的交互
- [ ] 类型检查和编译通过
- [ ] 单元测试和集成测试通过

**重要：** 不要假设功能正常工作，必须实际运行并验证结果。

## Type Checking

Always run `npx tsc --noEmit` before committing. The project uses strict TypeScript with ES2022 target and bundler module resolution.
