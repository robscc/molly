# WikiLLM — Obsidian Wiki Integration

Implements Karpathy's LLM Wiki pattern on top of Obsidian vault with document-level access control. Every conversation **automatically** searches the wiki for relevant context and injects it into the system prompt.

## Automatic Injection

No user action needed:
```
User message → extract keywords → WikiRetriever search → permission filter → inject top-K results into systemPrompt
```

## Obsidian Vault Structure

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

## Explicit Commands (`/wiki`)

| Subcommand | Action |
|------------|--------|
| `/wiki search <query>` | Search wiki entries by keyword/tag |
| `/wiki list` | List all accessible wiki pages |
| `/wiki stats` | Show wiki statistics (pages, tags, links) |
| `/wiki index` | Rebuild wiki index from vault |
| `/wiki ingest <path>` | Compile raw document into wiki pages |
| `/wiki graph [title\|tag:<tag>]` | Generate Mermaid link graph |
| `/wiki backlinks <title>` | Show pages linking to a page |
| `/wiki orphans` | Show pages with no incoming links |
| `/wiki history [path]` | Show git version history |
| `/wiki diff <path> <hash1> [hash2]` | Show diff between versions |

## Server API Endpoints

- `GET /api/wiki/search?q=<query>&tag=<tag>` — search with permission filtering
- `GET /api/wiki/list` — list accessible pages
- `GET /api/wiki/stats` — vault statistics
- `POST /api/wiki/index` — rebuild index
- `POST /api/wiki/ingest` `{ path }` — compile raw → wiki
- `GET /api/wiki/graph?center=<title>&tag=<tag>&depth=<n>&maxNodes=<n>` — generate Mermaid graph
- `GET /api/wiki/backlinks?title=<title>` — pages linking to a page
- `GET /api/wiki/orphans` — pages with no incoming links
- `GET /api/wiki/suggestions` — suggested unlinked mentions
- `GET /api/wiki/history?path=<path>&limit=<n>` — git log for a file
- `GET /api/wiki/diff?path=<path>&from=<hash>&to=<hash>` — diff between versions
- `GET /api/wiki/history/recent?limit=<n>&subdir=<dir>` — recent wiki changes

## Wiki Permission Model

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

## Wiki Retrieval Architecture

`WikiRetriever` uses multi-signal relevance scoring (no vector DB needed):

| Signal | Weight | Description |
|--------|--------|-------------|
| Tag match | 0.4 | Query keyword matches document tags |
| Title match | 0.3 | Keyword appears in title |
| Summary match | 0.15 | Keyword appears in summary/abstract |
| Wikilink boost | 0.1 | Document linked from already-matched docs |
| Time decay | 0.05 | Recently modified docs get small boost |

**Pipeline integration:** The `injectWiki` hook runs as Step 4 in the context assembly pipeline (between `injectMemory` and `buildOptions`), guarded by `config.obsidian.syncMemory === true`.

## Retrieval Stats Tracking

The wiki system tracks retrieval performance via `src/wiki/retrieval-stats.ts`:
- Records each retrieval attempt and result count
- Computes hit rate (queries that found results vs total queries)
- Tracks average results per hit
- Stats are displayed in the Dashboard's Wiki tab
