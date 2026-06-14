<div align="center">

# 🐱 Molly

### AI Agent with Server-Client Architecture

**Intelligent conversational AI with deep research capabilities, knowledge management, and multi-channel support**

[![GitHub](https://img.shields.io/badge/GitHub-robscc%2Fmolly-blue?logo=github)](https://github.com/robscc/molly)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-20+-green?logo=node.js)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-Private-red)](LICENSE)

[Features](#-features) • [Quick Start](#-quick-start) • [Architecture](#-architecture) • [Documentation](#-documentation)

</div>

---

## ✨ Features

### 🧠 Intelligent Context Assembly
- **5-Step Pipeline**: baseConfig → resolveAgent → injectMemory → injectWiki → buildOptions
- **WikiLLM Integration**: Automatic context injection from Obsidian vault
- **Permission-Aware**: Document-level access control for knowledge bases
- **Chinese N-gram Tokenization**: Native support for Chinese text retrieval

### 🔬 Deep Research System
- **5-Phase Methodology**: Plan → Research → Synthesize → Verify → Persist
- **Multi-Source Investigation**: WebSearch + WebFetch with parallel execution
- **Obsidian Integration**: Auto-save research reports with YAML frontmatter
- **Citation Tracking**: Automatic source attribution and reference management

### 🛠️ Skill System
- **Multi-Provider Support**: Local, GitHub, GitLab, ClawHub, SkillSh, HTTP
- **Built-in Skills**: Deep research, code review, requirement analysis
- **Dynamic Loading**: Hot-reload skills without server restart
- **Skill Registry**: Centralized skill management with dependency resolution

### 🔌 Multi-Channel Support
- **CLI Client**: Interactive terminal interface with React/Ink
- **DingTalk Bot**: Enterprise messaging integration
- **WebSocket**: Real-time bidirectional communication
- **HTTP API**: RESTful endpoints for programmatic access

### 📊 Observability
- **Langfuse Integration**: Trace and generation tracking
- **Session Management**: Persistent conversation history
- **Memory System**: Long-term knowledge accumulation
- **Usage Analytics**: Token consumption and cost tracking

---

## 🚀 Quick Start

### Prerequisites

- Node.js 20+
- npm or pnpm
- Obsidian vault (optional, for WikiLLM)
- Brave Search API key (optional, for web search)

### Installation

```bash
# Clone the repository
git clone https://github.com/robscc/molly.git
cd molly

# Install dependencies
npm install

# Initialize configuration
npm run init
```

### Configuration

The `npm run init` command will guide you through setting up:

1. **Model Configuration**: API tokens, base URL, model selection
2. **DingTalk Integration** (optional): App key and secret
3. **Langfuse** (optional): Tracing and observability
4. **GitHub Token** (optional): For skill installation
5. **Web Search** (optional): Aliyun Bailian or Brave API
6. **Obsidian** (optional): Vault path for WikiLLM

Configuration is stored in `.molly/settings.json`.

### Start the Server

```bash
# Start Molly server (HTTP + WebSocket on port 7890)
npm run dev:server

# Or start with auto-restart
npm run dev
```

### Start the CLI Client

```bash
# In a new terminal
npm run dev:cli

# Connect to existing server
npm run dev:cli -- --server http://localhost:7890
```

### Start DingTalk Bot

```bash
npm run dev:bot
```

---

## 🏗️ Architecture

### Server-Client Model

```
┌─────────────────────────────────────────────────────────────┐
│                    Molly Server                              │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │   Pipeline   │  │   Session    │  │   Query Executor │  │
│  │   Manager    │  │   Manager    │  │                  │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │    Wiki      │  │   Memory     │  │   Skill System   │  │
│  │   Indexer    │  │   System     │  │                  │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │  Co-Copilot  │  │  Experience  │  │  Review &        │  │
│  │   Analyzer   │  │    Store     │  │  Promote→Memory  │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│                   HTTP + WebSocket :7890                     │
└─────────────────────────────────────────────────────────────┘
         ▲              ▲              ▲
         │              │              │
    ┌────┴────┐   ┌────┴────┐   ┌────┴────┐
    │   CLI   │   │DingTalk │   │  HTTP   │
    │ Client  │   │   Bot   │   │   API   │
    └─────────┘   └─────────┘   └─────────┘
```

### Context Assembly Pipeline

```
User Message
    ↓
┌─ Step 1: baseConfig ──────────────────────────────────────┐
│  Load configuration and initialize state                  │
└───────────────────────────────────────────────────────────┘
    ↓
┌─ Step 2: resolveAgent ────────────────────────────────────┐
│  Select agent based on conversation ID                    │
│  Load agent prompt from data/agents/<name>.md             │
└───────────────────────────────────────────────────────────┘
    ↓
┌─ Step 3: injectMemory ────────────────────────────────────┐
│  Read public memory from data/memory/public.md            │
│  Inject into system prompt                                │
└───────────────────────────────────────────────────────────┘
    ↓
┌─ Step 4: injectWiki ──────────────────────────────────────┐
│  Search Obsidian vault using user message                 │
│  Filter by permission (role-based access control)         │
│  Inject top-5 relevant wiki entries                       │
└───────────────────────────────────────────────────────────┘
    ↓
┌─ Step 5: buildOptions ────────────────────────────────────┐
│  Assemble final SDK Options                               │
│  Initialize MCP servers, session, skills                  │
│  Build complete system prompt                             │
└───────────────────────────────────────────────────────────┘
    ↓
query({ prompt, options })
    ↓
LLM Response
```

### System Prompt Structure

```markdown
<agentPrompt>  (from data/agents/<agentName>.md)

## Shared Memory
<publicMemory>  (from data/memory/public.md)

## Related Knowledge (from Obsidian Wiki)
### <WikiEntry1>  (relevance: 85%)
Source: [[path/to/note.md]] | Tags: tag1, tag2
<snippet>

## Available Skills
### Skill: deep-research
<skill content>
```

---

## 📚 Documentation

### Commands

#### Server Commands

```bash
npm run dev:server          # Start server in development mode
npm run build:server        # Build server for production
npm run start:server        # Start production server
npm run stop:server         # Stop running server
```

#### Client Commands

```bash
npm run dev:cli             # Start CLI client
npm run dev:cli -- --server <url>  # Connect to specific server
```

#### Bot Commands

```bash
npm run dev:bot             # Start DingTalk bot
```

#### Development Commands

```bash
npm run build               # Build all components
npm run test                # Run all tests
npm run test:watch          # Run tests in watch mode
npm run lint                # Run ESLint
npm run type-check          # Run TypeScript type checking
```

### CLI Slash Commands

| Command | Description |
|---------|-------------|
| `/model <name>` | Switch model |
| `/sessions` | List available sessions |
| `/memory` | View public memory |
| `/compact` | Compact conversation context |
| `/tool-mode [mode]` | Toggle tool display (compact/detail) |
| `/skill <action>` | Manage skills (list/install/remove/enable/disable) |
| `/wiki <action>` | Wiki commands (search/list/stats/index/ingest/build) |
| `/deep <topic>` | Deep research on a topic |
| `/clear` | Clear screen |
| `/help` | Show help |
| `/stop-server` | Stop server and exit |

### Wiki Commands

```bash
/wiki search <query>        # Search wiki entries
/wiki list                  # List all wiki pages
/wiki stats                 # Show wiki statistics
/wiki index                 # Rebuild wiki index
/wiki ingest <path>         # Compile single document to wiki
/wiki build                 # Build wiki from all documents in vault
```

### Deep Research

```bash
/deep <topic>              # Start deep research on a topic
```

**5-Phase Methodology:**
1. **Plan**: Break topic into subtopics with search queries
2. **Research**: Execute searches and gather information
3. **Synthesize**: Create comprehensive report with citations
4. **Verify**: Check citation accuracy and fact consistency
5. **Persist**: Save report to Obsidian with YAML frontmatter

---

## 🔧 Configuration

### Model Configuration

```json
{
  "model": {
    "default": "qwen3.7-max[1M]",
    "available": [
      "qwen3.7-max[1M]",
      "qwen3.6-plus",
      "glm-5.1"
    ],
    "auth": {
      "token": "your-api-token",
      "baseUrl": "https://api.example.com",
      "authHeader": "Authorization"
    }
  }
}
```

### Web Search Configuration

```json
{
  "webSearch": {
    "apiToken": "your-aliyun-bailian-token"
  }
}
```

### Obsidian Configuration

```json
{
  "obsidian": {
    "vaultPath": "/path/to/obsidian/vault",
    "researchDir": "Molly/Research",
    "memoryDir": "Molly/Memory",
    "syncMemory": true
  }
}
```

### DingTalk Configuration

```json
{
  "dingtalk": {
    "appKey": "your-app-key",
    "appSecret": "your-app-secret"
  }
}
```

---

## 🧪 Testing

```bash
# Run all tests
npm run test

# Run tests in watch mode
npm run test:watch

# Run specific test file
npx vitest run tests/wiki-retriever.test.ts

# Run with coverage
npm run test -- --coverage
```

**Test Coverage:** 376 tests passing across 26 test suites

---

## 🏢 Project Structure

```
molly/
├── src/
│   ├── server/              # Server-side code
│   │   ├── index.ts         # Server entry point
│   │   ├── routes.ts        # HTTP API routes
│   │   ├── ws-handler.ts    # WebSocket handler
│   │   ├── session-manager.ts
│   │   └── query-executor.ts
│   ├── client/              # CLI client (React/Ink)
│   │   ├── index.tsx        # Client entry point
│   │   ├── App.tsx          # Main application component
│   │   ├── components/      # UI components
│   │   └── ws-client.ts     # WebSocket client
│   ├── context/             # Context assembly pipeline
│   │   ├── pipeline.ts      # Pipeline orchestrator
│   │   ├── types.ts         # Context state types
│   │   └── hooks/           # Pipeline hooks
│   │       ├── base-config.ts
│   │       ├── resolve-agent.ts
│   │       ├── inject-memory.ts
│   │       ├── inject-wiki.ts
│   │       └── build-options.ts
│   ├── wiki/                # WikiLLM system
│   │   ├── indexer.ts       # Vault indexer
│   │   ├── retriever.ts     # Multi-signal retrieval
│   │   ├── compiler.ts      # Document compiler
│   │   ├── permission.ts    # Access control
│   │   └── types.ts
│   ├── skills/              # Skill system
│   │   ├── registry.ts      # Skill registry
│   │   ├── installer.ts     # Skill installer
│   │   ├── loader.ts        # Skill loader
│   │   ├── builtins.ts      # Built-in skills
│   │   └── providers/       # Multi-provider support
│   ├── research/            # Deep research
│   │   ├── detector.ts      # Phase detection
│   │   └── persist.ts       # Report persistence
│   ├── memory/              # Memory system
│   │   ├── pool.ts          # Memory pool
│   │   ├── public.ts        # Public memory
│   │   └── summarize.ts     # Memory summarization
│   ├── shared/              # Shared code
│   │   ├── commands.ts      # Slash command registry
│   │   └── protocol.ts      # Communication protocol
│   ├── config.ts            # Configuration loader
│   ├── bot.ts               # DingTalk bot
│   └── agent.ts             # Agent runner
├── data/                    # Runtime data
│   ├── agents/              # Agent prompts
│   ├── memory/              # Memory storage
│   ├── sessions/            # Session storage
│   ├── skills/              # Installed skills
│   └── research/            # Research reports
├── tests/                   # Test suites
├── .molly/                  # Configuration directory
│   └── settings.json        # User configuration
├── package.json
├── tsconfig.json
└── CLAUDE.md                # Development guide
```

---

## 🤝 Contributing

This is a private project. Please contact the maintainer for contribution guidelines.

---

## 📄 License

Private - All rights reserved

---

## 🙏 Acknowledgments

- **Anthropic Claude** - AI model provider
- **Obsidian** - Knowledge management platform
- **Aliyun Bailian** - Web search API
- **DingTalk** - Enterprise messaging platform

---

<div align="center">

**Made with ❤️ by the Molly Team**

[Report Bug](https://github.com/robscc/molly/issues) • [Request Feature](https://github.com/robscc/molly/issues)

</div>
