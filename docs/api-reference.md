# API Reference

> Auto-generated from TypeScript types. Do not edit manually.
>
> Run `npm run docs:api` to regenerate.

## REST API

Base URL: `http://localhost:7890`

### Health

#### **GET** `/health`

Health check

### Config

#### **GET** `/api/config`

Get server config

- **Response:** `ServerConfig`

#### **POST** `/api/config/model`

Update current model

- **Request Body:** `JSON body`

### Sessions

#### **GET** `/api/sessions`

List all sessions

#### **GET** `/api/sessions/:id`

Get session details

#### **DELETE** `/api/sessions/:id`

Delete session

#### **GET** `/api/sessions/by-alias/:alias`

Get session by alias

- **Response:** `GetSessionByAliasResponse`

#### **POST** `/api/sessions/create`

Create session with alias

- **Request Body:** `CreateSessionRequest`
- **Response:** `CreateSessionResponse`

#### **DELETE** `/api/sessions/by-alias/:alias`

Delete session by alias

- **Response:** `DeleteSessionByAliasResponse`

### Memory

#### **GET** `/api/memory`

Get public memory

- **Response:** `MemoryInfo`

#### **POST** `/api/memory/summarize`

Trigger memory summarization

- **Response:** `SummarizeResponse`

### Context

#### **GET** `/api/context`

─── Context Analysis API ───

- **Query Parameters:** `sessionId`, `conversationId`, `model`
- **Response:** `ContextBreakdown`

### Shutdown

#### **POST** `/api/shutdown`

Shutdown server

### Skills

#### **GET** `/api/skills`

List all installed skills

#### **GET** `/api/skills/search`

Search for skills

- **Query Parameters:** `q`

#### **POST** `/api/skills/install`

Install a skill

- **Request Body:** `JSON body`

#### **DELETE** `/api/skills/:name`

Remove a skill

#### **POST** `/api/skills/:name/enable`

Enable a skill

#### **POST** `/api/skills/:name/disable`

Disable a skill

#### **GET** `/api/skills/:name`

Get skill details

### Wiki

#### **GET** `/api/wiki/search`

Search wiki

- **Query Parameters:** `q`, `tag`

#### **GET** `/api/wiki/list`

List all wiki pages

#### **GET** `/api/wiki/stats`

Wiki stats

#### **POST** `/api/wiki/index`

Rebuild wiki index

#### **POST** `/api/wiki/ingest`

Compile raw document to wiki

- **Request Body:** `JSON body`

#### **POST** `/api/wiki/build`

Build wiki from all documents in vault

---

## WebSocket Protocol

Endpoint: `ws://localhost:7890/ws`

### Client → Server Messages

#### `"join"`

`sessionId: string, clientId: string`

#### `"leave"`

`sessionId: string, clientId: string`

#### `"message"`

`sessionId: string, clientId: string, content: string, model?: string`

#### `"interrupt"`

`sessionId: string, clientId: string`

#### `"set_model"`

`model: string`

#### `"permission_response"`

`requestId: string, decision: "allow" | "deny" | "always"`

### Server → Client Messages

#### `"stream_delta"`

`sessionId: string, content: string`

#### `"stream_end"`

`sessionId: string, result: string`

#### `"system"`

`sessionId: string, content: string`

#### `"tool_start"`

`sessionId: string, toolId: string, toolName: string, toolInput?: Record<string, unknown>`

#### `"tool_end"`

`sessionId: string, toolId: string, toolName: string, toolOutput?: string, error?: boolean`

#### `"tool_progress"`

`sessionId: string, toolId: string, toolName: string, progress?: string`

#### `"user_message"`

`sessionId: string, content: string, clientId: string`

#### `"lock_acquired"`

`sessionId: string, clientId: string`

#### `"lock_released"`

`sessionId: string`

#### `"permission_request"`

`requestId: string, toolName: string, toolInput: Record<string, unknown>`

#### `"usage"`

`sessionId: string, inputTokens: number, outputTokens: number, cost: number`

#### `"error"`

`message: string`

#### `"welcome"`

`clientId: string, serverVersion: string`

#### `"joined"`

`sessionId: string, conversationId: string, isSpectator: boolean`

#### `"config_update"`

`currentModel: string, availableModels: string[]`

#### `"session_history"`

`sessionId: string, messages: HistoryMessage[]`

#### `"research_phase"`

`sessionId: string, phase: ResearchPhase`

#### `"research_finding"`

`sessionId: string, finding: ResearchFinding`

---

## Data Types

### `ResearchPhaseName`

```typescript
type ResearchPhaseName = "plan" | "research" | "synthesize" | "verify" | "persist";
```

### `ResearchPhase`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `phase` | `ResearchPhaseName` | Yes |  |
| `progress` | `string` | Yes | Human-readable progress message |
| `sourceCount` | `number` | No | Number of sources found so far (research phase) |

### `ResearchFinding`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `subtopic` | `string` | Yes | Subtopic being researched |
| `sourceCount` | `number` | Yes | Number of sources found for this subtopic |
| `snippet` | `string` | No | Brief snippet or summary |

### `HistoryMessage`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `role` | `"user" | "assistant"` | Yes |  |
| `content` | `string` | Yes |  |
| `timestamp` | `number` | Yes |  |

### `SessionInfo`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `sessionId` | `string` | Yes |  |
| `conversationId` | `string` | Yes |  |
| `lastActivity` | `number` | Yes |  |
| `messageCount` | `number` | Yes |  |
| `isLocked` | `boolean` | Yes |  |
| `lockHolder` | `string` | No |  |

### `ServerConfig`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `currentModel` | `string` | Yes |  |
| `availableModels` | `string[]` | Yes |  |
| `serverVersion` | `string` | Yes |  |

### `MemoryInfo`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `content` | `string` | Yes |  |
| `lastUpdated` | `number | null` | Yes |  |

### `SummarizeRequest`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `force` | `boolean` | No |  |

### `SummarizeResponse`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `success` | `boolean` | Yes |  |
| `message` | `string` | Yes |  |
| `summaryLength` | `number` | No |  |

### `ContextCategory`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `name` | `string` | Yes |  |
| `label` | `string` | Yes |  |
| `tokens` | `number` | Yes |  |
| `items` | `number` | No |  |
| `detail` | `string` | No |  |

### `ContextBreakdown`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `model` | `string` | Yes |  |
| `contextWindow` | `number` | Yes |  |
| `categories` | `ContextCategory[]` | Yes |  |
| `totalEstimated` | `number` | Yes |  |
| `usagePercent` | `number` | Yes |  |
| `suggestions` | `string[]` | Yes |  |
| `lastUsage` | `{ inputTokens: number; outputTokens: number; cost: number; }` | No |  |

### `CreateSessionRequest`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `alias` | `string` | Yes |  |

### `CreateSessionResponse`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `success` | `boolean` | Yes |  |
| `alias` | `string` | Yes |  |
| `sessionId` | `string` | Yes |  |

### `GetSessionByAliasResponse`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `exists` | `boolean` | Yes |  |
| `session` | `SessionInfo` | No |  |

### `DeleteSessionByAliasResponse`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `success` | `boolean` | Yes |  |

### `ListSessionsResponse`

| Property | Type | Required | Description |
|----------|------|----------|-------------|
| `sessions` | `SessionInfo[]` | Yes |  |
