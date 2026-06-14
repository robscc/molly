# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Detailed docs:** Feature-specific documentation is in `docs/`:
> - [`docs/cli.md`](docs/cli.md) — CLI architecture, keyboard shortcuts, slash commands, image paste
> - [`docs/wiki.md`](docs/wiki.md) — WikiLLM integration, permissions, retrieval, API
> - [`docs/skills.md`](docs/skills.md) — Skill providers, installation, manifest, registry
> - [`docs/dashboard.md`](docs/dashboard.md) — Admin dashboard panel, usage tracking, metrics
> - [`docs/api-reference.md`](docs/api-reference.md) — REST API reference (auto-generated)
> - [`docs/slash-commands.md`](docs/slash-commands.md) — Slash command reference (auto-generated)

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
  "dingtalk": { "appKey": "your-app-key", "appSecret": "your-app-secret" },
  "langfuse": { "enabled": false, "publicKey": "", "secretKey": "", "baseUrl": "" },
  "webSearch": { "apiToken": "" },
  "obsidian": {
    "vaultPath": "",
    "researchDir": "Molly/Research",
    "wikiDir": "Molly/Wiki",
    "rawDir": "Molly/Raw",
    "memoryDir": "Molly/Memory",
    "syncMemory": false,
    "permissions": { "defaultLevel": "internal", "sessionRoles": {} }
  },
  "mcpServers": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/data"],
      "env": { "ROOT": "/data" }
    },
    "my-remote": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer sk-xxx" }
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

**Listing sessions:** `npm run dev:cli -- --list`
**Creating/joining:** `npm run dev:cli -- --session <alias>`

### Stopping the Server

- **npm script**: `npm run stop:server`
- **From CLI**: `/stop-server` command
- **From API**: `curl -X POST http://localhost:7890/api/shutdown`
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
│                                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐     │
│  │ Co-Copilot   │  │ Experience   │  │ Review & Promote │     │
│  │ Analyzer     │  │ Store        │  │ → public.md      │     │
│  └──────────────┘  └──────────────┘  └──────────────────┘     │
└─────────────────────────────────────────────────────────────────┘
        ▲               ▲               ▲
        │ HTTP/WS       │ HTTP/WS       │ HTTP/WS
   ┌────┴────┐    ┌────┴────┐    ┌────┴────┐
   │ Client 1 │    │ Client 2 │    │ Client 3 │
   │ (Active) │    │(Spectator)│   │ (Active) │
   └─────────┘    └─────────┘    └─────────┘
```

**Key Benefits:**
- Fast client startup (clients connect to already-running server)
- Multi-client support (multiple CLI clients can share sessions)
- Spectator mode (clients can watch conversations without participating)
- Session locking (only one client can send messages at a time)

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
Langfuse Observer → Collect result → WebSocket broadcast / DingTalk webhook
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
{ "pipeline": { "hooks": { "resolveAgent": "./custom/my-resolver.ts" } } }
```

### Tool Environment Variables (`toolEnv`)

Custom environment variables injected into the agent tool runtime (SDK subprocess env). Configure in `molly.config.json`:

```json
{
  "toolEnv": {
    "CUSTOM_API_KEY": "your-api-key",
    "DATABASE_URL": "postgres://...",
    "NODE_ENV": "production"
  }
}
```

**Merge priority** (highest to lowest):
1. `molly.config.json` → `toolEnv` (overrides everything)
2. `.molly/settings.json` → `toolEnv` (overrides auth vars and process.env)
3. Auth variables from config (`ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, etc.)
4. `process.env` (inherited system environment)

### MCP Servers (`mcpServers`)

User-defined MCP servers are declared under `mcpServers` in `.molly/settings.json`. This is **independent from Claude Code's config** — Molly never reads `~/.claude.json` or `.mcp.json`. The JSON shape mirrors the SDK / Claude `.mcp.json` format, so configs are portable, but they live in Molly's own (gitignored) settings file.

**Transports:** `stdio` (`command` + optional `args`/`env`), `http` (`type: "http"` + `url` + optional `headers`), `sse` (`type: "sse"` + `url` + optional `headers`).

**Loading & validation** (`src/config.ts` → `parseMcpServers`): an entry is valid if it has a non-empty `command` (stdio) or `type: "http"|"sse"` + non-empty `url` (remote). Invalid entries are warned about and skipped — they never crash startup. Result lands on `Config.mcpServers`.

**Injection** (`src/context/hooks/build-options.ts`): user servers merge into the built-in map (`dingtalk-docs`, `molly-tools`, conditional `WebSearch`). A user entry may override a built-in by name; `molly-tools` is reserved (in-process instance) and cannot be overridden.

**Visibility:**
- `/mcp` — lists every server (built-in + user) with transport, live connection status, and per-server tool count.
- **Dashboard → MCP tab** (`Ctrl+P`, key `5`) — same data in panel form.
- Live status comes from the SDK `system/init` message, captured per-session in `src/server/mcp-status.ts`. It appears after the first query in a session; before that, only the static configured list shows.

## Server Components

### Authentication (`src/server/auth/`)

Token-based auth inspired by Google ADC. Token format: `sk-ml-<40 hex chars>`. Stored in `.molly/credentials.json`.

**Scopes:** `full` (all ops, CLI default), `bot` (read + limited write), `readonly` (read-only).

**CLI commands:** `npm run auth show|list|create|revoke`, `npm run login -- <url>`

See source files for full details on token lifecycle, WebSocket auth, and ADC discovery pattern.

### Session Manager (`src/server/session-manager.ts`)

Lock-based concurrency control: only one client can hold the lock (Active mode), others are Spectators.

### Query Executor (`src/server/query-executor.ts`)

Executes SDK queries with streaming: runs pipeline → `query()` → Langfuse wrapper → broadcasts via WebSocket. Also records usage to `src/server/usage-history.ts` for dashboard tracking.

### WebSocket Handler (`src/server/ws-handler.ts`)

Message routing: Client→Server (join, leave, message, interrupt, set_model, permission_response) and Server→Client (stream_delta, stream_end, system, tool_start/end, usage, etc.)

### HTTP Routes (`src/server/routes/`)

REST API routes are split into focused modules, composed by `routes/index.ts`:

| File | Routes |
|------|--------|
| `routes/index.ts` | Composes all route groups via `routes(app, state)` |
| `routes/system.ts` | `/health`, `/api/config`, `/api/config/model`, `/api/shutdown`, `/api/context` |
| `routes/sessions.ts` | `/api/sessions` CRUD (list, get, delete, by-alias, create) |
| `routes/memory.ts` | `/api/memory`, `/api/memory/summarize` |
| `routes/skills.ts` | `/api/skills` CRUD (list, search, install, remove, enable, disable) |
| `routes/wiki.ts` | All `/api/wiki/*` endpoints (search, list, stats, index, ingest, build, graph, backlinks, orphans, suggestions, history, diff) |
| `routes/mcp.ts` | `/api/mcp` — MCP server list (built-in + user) with live status + tool counts |
| `routes/dashboard.ts` | `/api/dashboard` — aggregated metrics (usage, context, wiki, mcp stats) |
| `routes/co-copilot.ts` | `/api/co-copilot/*` — overview, manual analyze, experience list, promote/dismiss |
| `routes/auth.ts` | Token management + login endpoints |

**Adding a new route group:** Create `routes/my-group.ts` exporting `registerMyGroupRoutes(app)`, then call it from `routes/index.ts`.

## Client Components

### Auto-Start (`src/client/auto-start.ts`)

Checks `/health` → spawns server if not running → waits up to 30s.

### WebSocket Client (`src/client/ws-client.ts`)

Typed messages + auto-reconnect (up to 5 attempts).

### App Component (`src/client/App.tsx`)

Main React UI orchestrator: manages state via `useReducer`, handles user input, delegates commands, renders messages + dashboard overlay.

### Command Handlers (`src/client/commands/`)

Slash command logic split into focused modules:

| File | Commands |
|------|----------|
| `commands/index.ts` | Router: `handleCommand()` dispatches to handlers |
| `commands/system.ts` | `/model`, `/sessions`, `/memory`, `/context`, `/compact`, `/clear`, `/dashboard`, `/help`, `/tool-mode`, `/stop-server`, `/exit` |
| `commands/wiki.ts` | All `/wiki` subcommands |
| `commands/skill.ts` | `/skill` subcommands |
| `commands/image.ts` | `/paste`, `/attach` |
| `commands/types.ts` | Shared `CommandContext` interface and helpers |

**Adding a new command:** Add handler in the appropriate file, register in `commands/index.ts`.

### Multi-Client & Spectator Mode

Lock acquired only during active query. Other clients see conversation in real-time (spectator mode). Lock released when query finishes.

## Key Components

### Session Management (`src/session/`)

Each `conversationId` maps to UUID `sessionId`. SDK transcripts in `~/.claude/projects/.../{sessionId}.jsonl`; mirrored to `data/sessions/`.

### Agent Routing (`src/context/resolve-agent.ts`)

Routes `conversationId` → Agent name via `data/routing.json`, loads prompt from `data/agents/{name}.md`.

### Public Memory (`src/memory/`)

Write: SDK `Stop` hook → `data/memory/pool/{timestamp}.jsonl`. Summarize: `npm run summarize` → `data/memory/public.md`. Inject: `injectMemory` hook appends to system prompt.

### Skills (`.molly/skills/`)

Standard Claude Code format `.md` files. Enabled via `Options.skills: "all"`. See [`docs/skills.md`](docs/skills.md) for full details.

### Observability (`src/observability/langfuse.ts`)

`withLangfuse()` wraps `AsyncGenerator<SDKMessage>` to log traces. Requires `LANGFUSE_*` env vars.

### Usage History (`src/server/usage-history.ts`)

Tracks per-query token usage (input, output, cost, model, timestamp) for dashboard trend visualization. Stores last 50 entries per session in-memory.

### Wiki Retrieval Stats (`src/wiki/retrieval-stats.ts`)

Tracks wiki search hit rate for dashboard metrics. Called from `injectWiki` hook on each retrieval.

## Entry Points

| File | Purpose |
|------|---------|
| `src/server/index.ts` | HTTP + WebSocket server entry |
| `src/client/index.tsx` | Interactive CLI client with React + Ink UI |
| `src/bot.ts` | DingTalk stream bot, uses pipeline + langfuse |
| `src/context/pipeline.ts` | Orchestrates 5-step context assembly |
| `src/memory/summarize.ts` | Standalone script for memory summarization |

## Dashboard (`Ctrl+P`)

Full-screen admin panel with 5 tabs for monitoring runtime metrics. See [`docs/dashboard.md`](docs/dashboard.md) for full details.

**Tabs:**
1. **Token Usage** — Session overview, per-query usage trend chart, last query stats
2. **Context** — Context window usage bar, per-category breakdown with mini bars, optimization suggestions
3. **Wiki** — Document/link/tag/orphan counts, retrieval hit rate, directory breakdown, top tags
4. **Workflow** — Current/active workflows, history stats, recent runs
5. **MCP** — Configured + connected MCP servers, transport, connection status, per-server tool counts

**Key files:**
- `src/client/components/Dashboard.tsx` — UI component
- `src/server/routes/dashboard.ts` — `/api/dashboard` endpoint
- `src/server/usage-history.ts` — Usage tracking
- `src/wiki/retrieval-stats.ts` — Retrieval hit rate tracking

## CLI Architecture (React + Ink)

The CLI is a **React application running in the terminal** using Ink. See [`docs/cli.md`](docs/cli.md) for full details on:
- Component hierarchy and state management
- Keyboard shortcuts (including `Ctrl+P` for dashboard, `Ctrl+V` for image paste)
- Slash command system and autocomplete UX
- Image paste & attachments workflow
- Deep Research (`/deep`) 5-phase methodology
- Tool display modes (compact/detail)
- Server connection status indicators

## WikiLLM — Obsidian Wiki Integration

Implements Karpathy's LLM Wiki pattern with document-level access control. Every conversation automatically searches the wiki. See [`docs/wiki.md`](docs/wiki.md) for full details on:
- Automatic injection pipeline
- Obsidian vault structure
- `/wiki` commands and API endpoints
- Permission model (public/internal/restricted/private)
- Multi-signal retrieval scoring (tag, title, summary, wikilink, time)
- Retrieval stats tracking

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

See [`docs/skills.md`](docs/skills.md) for supported providers, installation, manifest fields, and registry format.

## Critical Files (Architectural Backbone)

| File | Role |
|------|------|
| `src/shared/protocol.ts` | Client ↔ Server protocol types |
| `src/shared/commands.ts` | Slash command registry (autocomplete + execution) |
| `src/server/index.ts` | HTTP + WebSocket server entry |
| `src/server/auth/types.ts` | TokenEntry, Scope, CredentialData types |
| `src/server/auth/credential-store.ts` | Token CRUD, validation, file I/O |
| `src/server/auth/middleware.ts` | Hono HTTP authentication middleware |
| `src/server/auth/token-watcher.ts` | Background token expiration scanner + connection kicker |
| `src/server/routes/index.ts` | Route composition — registers all route groups |
| `src/server/routes/auth.ts` | Token management + login endpoints |
| `src/server/routes/system.ts` | Health, config, shutdown, context endpoints |
| `src/server/routes/sessions.ts` | Session CRUD endpoints |
| `src/server/routes/memory.ts` | Memory read + summarize endpoints |
| `src/server/routes/skills.ts` | Skill management endpoints |
| `src/server/routes/wiki.ts` | All wiki endpoints |
| `src/server/routes/mcp.ts` | MCP server list endpoint + `buildMcpView` (shared with dashboard) |
| `src/server/routes/dashboard.ts` | Dashboard aggregated metrics endpoint |
| `src/server/session-manager.ts` | Session management with lock mechanism |
| `src/server/query-executor.ts` | SDK query execution with streaming + usage tracking |
| `src/server/usage-history.ts` | Per-query usage history for dashboard trends |
| `src/server/mcp-status.ts` | Per-session live MCP status from SDK init message |
| `src/server/ws-handler.ts` | WebSocket message routing |
| `src/client/index.tsx` | CLI client entry |
| `src/client/auth.ts` | Client-side token discovery (ADC pattern) |
| `src/client/App.tsx` | Main UI component (state, dashboard toggle, command routing) |
| `src/client/types.ts` | Client-side Message and PermissionRequest types |
| `src/client/auto-start.ts` | Server auto-start logic |
| `src/client/clipboard.ts` | Clipboard image reader (macOS/Linux/Windows) + file attachment |
| `src/client/commands/index.ts` | Slash command router (`handleCommand`) |
| `src/client/commands/system.ts` | System commands (model, sessions, memory, context, dashboard, help, etc.) |
| `src/client/commands/wiki.ts` | All /wiki subcommands |
| `src/client/commands/skill.ts` | /skill subcommands |
| `src/client/commands/mcp.ts` | /mcp command (list MCP servers + status) |
| `src/client/commands/image.ts` | /paste and /attach commands |
| `src/client/commands/types.ts` | CommandContext interface and helpers |
| `src/client/hooks/useServerMessages.ts` | WebSocket message handling hook |
| `src/client/components/MessageDisplay.tsx` | Message rendering (delegates to ToolDisplay) |
| `src/client/components/ToolDisplay.tsx` | Tool-specific rendering (compact/detail modes) |
| `src/client/components/Dashboard.tsx` | Admin dashboard panel (Ctrl+P) — usage, context, wiki tabs |
| `src/client/components/ResearchProgress.tsx` | Deep Research progress panel |
| `src/client/components/InputPrompt.tsx` | Input with history navigation + slash command autocomplete |
| `src/context/types.ts` | ContextState and ContextHook interfaces |
| `src/context/pipeline.ts` | 5-step pipeline orchestrator with hook resolution |
| `src/context/hooks/build-options.ts` | Final Options assembly (sessionStore, MCP, hooks, skills) |
| `src/context/hooks/inject-wiki.ts` | Obsidian wiki context injection hook + retrieval stats tracking |
| `src/context/analyzer.ts` | Context usage analysis and token estimation |
| `src/security/prompt-injection.ts` | Prompt injection detection, XML isolation tags, memory sanitization |
| `src/session/store.ts` | FileSessionStore implementation |
| `src/memory/pool.ts` | Memory pool read/write |
| `src/memory/public.ts` | Public memory read/write |
| `src/research/persist.ts` | Deep Research report persistence (Obsidian format) |
| `src/research/detector.ts` | Research phase marker detection from streaming text |
| `src/wiki/types.ts` | Wiki system type definitions |
| `src/wiki/indexer.ts` | Obsidian vault scanner + frontmatter parser |
| `src/wiki/permission.ts` | Document-level ACL + session role resolution |
| `src/wiki/retriever.ts` | Multi-signal wiki retrieval with permission filtering |
| `src/wiki/retrieval-stats.ts` | Wiki retrieval hit rate tracking for dashboard |
| `src/wiki/compiler.ts` | Raw → Wiki page compiler + INDEX.md generation |
| `src/wiki/backlinks.ts` | Reverse link index builder + orphan/suggestion detection |
| `src/wiki/graph.ts` | Mermaid diagram generator (global/ego/tag-filtered) |
| `src/wiki/history.ts` | Git-based version history (log, diff, show) |
| `src/skills/builtins.ts` | Built-in default skill seeding (deep-research) |
| `src/cli/init.ts` | Interactive init with merge mode + deepMerge utility |
| `src/cli/auth.ts` | Auth CLI (show, list, create, revoke, login) |

## Configuration

- **Project Settings**: `.molly/settings.json` (model config, API tokens, integrations, `mcpServers` - use `npm run init` to create, supports merge mode)
- **Environment**: `.env` (see `.env.example`)
- **Pipeline**: `molly.config.json` (hook overrides, memory settings, GitHub token, toolEnv)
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

<!-- rtk-instructions v2 -->
# RTK (Rust Token Killer) - Token-Optimized Commands

## Golden Rule

**Always prefix commands with `rtk`**. If RTK has a dedicated filter, it uses it. If not, it passes through unchanged. This means RTK is always safe to use.

**Important**: Even in command chains with `&&`, use `rtk`:
```bash
# ❌ Wrong
git add . && git commit -m "msg" && git push

# ✅ Correct
rtk git add . && rtk git commit -m "msg" && rtk git push
```

## RTK Commands by Workflow

### Build & Compile (80-90% savings)
```bash
rtk cargo build         # Cargo build output
rtk cargo check         # Cargo check output
rtk cargo clippy        # Clippy warnings grouped by file (80%)
rtk tsc                 # TypeScript errors grouped by file/code (83%)
rtk lint                # ESLint/Biome violations grouped (84%)
rtk prettier --check    # Files needing format only (70%)
rtk next build          # Next.js build with route metrics (87%)
```

### Test (60-99% savings)
```bash
rtk cargo test          # Cargo test failures only (90%)
rtk go test             # Go test failures only (90%)
rtk jest                # Jest failures only (99.5%)
rtk vitest              # Vitest failures only (99.5%)
rtk playwright test     # Playwright failures only (94%)
rtk pytest              # Python test failures only (90%)
rtk rake test           # Ruby test failures only (90%)
rtk rspec               # RSpec test failures only (60%)
rtk test <cmd>          # Generic test wrapper - failures only
```

### Git (59-80% savings)
```bash
rtk git status          # Compact status
rtk git log             # Compact log (works with all git flags)
rtk git diff            # Compact diff (80%)
rtk git show            # Compact show (80%)
rtk git add             # Ultra-compact confirmations (59%)
rtk git commit          # Ultra-compact confirmations (59%)
rtk git push            # Ultra-compact confirmations
rtk git pull            # Ultra-compact confirmations
rtk git branch          # Compact branch list
rtk git fetch           # Compact fetch
rtk git stash           # Compact stash
rtk git worktree        # Compact worktree
```

Note: Git passthrough works for ALL subcommands, even those not explicitly listed.

### GitHub (26-87% savings)
```bash
rtk gh pr view <num>    # Compact PR view (87%)
rtk gh pr checks        # Compact PR checks (79%)
rtk gh run list         # Compact workflow runs (82%)
rtk gh issue list       # Compact issue list (80%)
rtk gh api              # Compact API responses (26%)
```

### JavaScript/TypeScript Tooling (70-90% savings)
```bash
rtk pnpm list           # Compact dependency tree (70%)
rtk pnpm outdated       # Compact outdated packages (80%)
rtk pnpm install        # Compact install output (90%)
rtk npm run <script>    # Compact npm script output
rtk npx <cmd>           # Compact npx command output
rtk prisma              # Prisma without ASCII art (88%)
```

### Files & Search (60-75% savings)
```bash
rtk ls <path>           # Tree format, compact (65%)
rtk read <file>         # Code reading with filtering (60%)
rtk grep <pattern>      # Search grouped by file (75%). Format flags (-c, -l, -L, -o, -Z) run raw.
rtk find <pattern>      # Find grouped by directory (70%)
```

### Analysis & Debug (70-90% savings)
```bash
rtk err <cmd>           # Filter errors only from any command
rtk log <file>          # Deduplicated logs with counts
rtk json <file>         # JSON structure without values
rtk deps                # Dependency overview
rtk env                 # Environment variables compact
rtk summary <cmd>       # Smart summary of command output
rtk diff                # Ultra-compact diffs
```

### Infrastructure (85% savings)
```bash
rtk docker ps           # Compact container list
rtk docker images       # Compact image list
rtk docker logs <c>     # Deduplicated logs
rtk kubectl get         # Compact resource list
rtk kubectl logs        # Deduplicated pod logs
```

### Network (65-70% savings)
```bash
rtk curl <url>          # Compact HTTP responses (70%)
rtk wget <url>          # Compact download output (65%)
```

### Meta Commands
```bash
rtk gain                # View token savings statistics
rtk gain --history      # View command history with savings
rtk discover            # Analyze Claude Code sessions for missed RTK usage
rtk proxy <cmd>         # Run command without filtering (for debugging)
rtk init                # Add RTK instructions to CLAUDE.md
rtk init --global       # Add RTK to ~/.claude/CLAUDE.md
```

## Token Savings Overview

| Category | Commands | Typical Savings |
|----------|----------|-----------------|
| Tests | vitest, playwright, cargo test | 90-99% |
| Build | next, tsc, lint, prettier | 70-87% |
| Git | status, log, diff, add, commit | 59-80% |
| GitHub | gh pr, gh run, gh issue | 26-87% |
| Package Managers | pnpm, npm, npx | 70-90% |
| Files | ls, read, grep, find | 60-75% |
| Infrastructure | docker, kubectl | 85% |
| Network | curl, wget | 65-70% |

Overall average: **60-90% token reduction** on common development operations.
<!-- /rtk-instructions -->