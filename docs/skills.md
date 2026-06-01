# Skills System

Molly supports installing skills from multiple providers. Use the `/skill` command to manage skills.

## Supported Providers

| Provider | Source Format | Example |
|----------|--------------|---------|
| **Local** | `local:<path>` or `<path>` | `local:./my-skill`, `./my-skill` |
| **GitHub** | `github:<owner>/<repo>[/<path>]` | `github:anthropics/claude-code/skills/review` |
| **GitLab** | `gitlab:<owner>/<repo>[/<path>]` | `gitlab:myorg/myskills/code-review` |
| **ClawhHub** | `clawhub:<owner>/<name>` | `clawhub:matrixy/agent-browser-clawdbot` |
| **SkillSh** | `skillsh:<owner>/<repo>/<name>` | `skillsh:vercel-labs/skills/find-skills` |
| **HTTP** | `<url>` (zip/tar.gz) | `https://example.com/skill.zip` |

## Installing Skills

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

## Managing Installed Skills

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

## Creating a Local Skill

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

## Skill Directory Structure

```
.molly/skills/
├── my-skill/
│   ├── skill.md          # Skill definition (required)
│   ├── README.md         # Documentation (optional)
│   └── config.json       # Configuration (optional)
└── another-skill/
    └── skill.md
```

## Skill Manifest Fields

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes | Unique skill identifier (kebab-case) |
| `version` | Yes | Semantic version (e.g., "1.0.0") |
| `description` | Yes | Brief description of the skill |
| `author` | No | Skill author |
| `tags` | No | Array of tags for categorization |
| `dependencies` | No | Array of other skill names this skill depends on |
| `requiredTools` | No | Array of tools this skill requires |

## Skill Registry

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

## Provider Configuration

### GitHub Token (Optional)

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

### Other Provider Credentials

Additional provider credentials can be configured in `data/skills/providers.json`:

```json
{
  "gitlab": {
    "token": "glpat-...",
    "baseUrl": "https://gitlab.com/api/v4"
  }
}
```
