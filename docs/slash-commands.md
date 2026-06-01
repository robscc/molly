# Slash Command Reference

> Auto-generated from `src/shared/commands.ts`. Do not edit manually.
>
> Run `npm run docs:commands` to regenerate.

### System Commands

| Command | Description |
|---------|-------------|
| `/model` | Switch model (e.g., /model qwen3.7-max) |
| `/sessions` | List available sessions |
| `/memory` | View public memory |
| `/context` | Show context usage breakdown |
| `/compact` | Compact conversation context |
| `/tool-mode` | Toggle tool display (compact/detail) |
| `/skill` | Manage skills (list, install, remove, enable, disable) |
| `/wiki` | Wiki commands (search, ingest, index, list, stats) |
| `/clear` | Clear screen |
| `/help` | Show help |
| `/stop-server` | Stop server and exit |
| `/exit` | Exit CLI (server keeps running) |

### Skill Commands (Pass-through)

| Command | Description |
|---------|-------------|
| `/deep` | Deep research on a topic (multi-source investigation) |

---

## Subcommand Details

### `/skill`

Manage skills (list, install, remove, enable, disable)

| Subcommand | Action |
|------------|--------|
| `/skill list` | List installed skills |
| `/skill install <source>` | Install a skill |
| `/skill remove <name>` | Remove an installed skill |
| `/skill enable <name>` | Enable a disabled skill |
| `/skill disable <name>` | Disable an installed skill |
| `/skill info <name>` | Show skill details |
| `/skill update <name>` | Update a skill to latest version |

### `/wiki`

Wiki commands (search, ingest, index, list, stats)

| Subcommand | Action |
|------------|--------|
| `/wiki search <query>` | Search wiki entries |
| `/wiki list` | List all wiki pages |
| `/wiki stats` | Show wiki statistics |
| `/wiki index` | Rebuild wiki index |
| `/wiki ingest <path>` | Compile single document to wiki |
| `/wiki build` | Build wiki from all documents in vault |
