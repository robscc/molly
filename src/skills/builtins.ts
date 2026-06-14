/**
 * Built-in default skills that are automatically seeded during initialization.
 *
 * Each built-in skill is defined with its manifest metadata and the full
 * skill.md content. During `npm run init`, the seedBuiltins() function
 * writes these to .molly/skills/ and registers them in the skill registry.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { resolveDataDir } from "../config.js";
import { skillRegistry } from "./registry.js";
import type { InstalledSkill } from "./types.js";

interface BuiltinSkill {
  /** Skill name (also used as directory name under .molly/skills/) */
  name: string;
  /** Skill version */
  version: string;
  /** Full content of skill.md including YAML frontmatter */
  content: string;
}

const DEEP_RESEARCH_SKILL = `---
name: deep-research
version: 1.0.0
description: Deep research mode — thorough multi-source investigation with structured reports saved to Obsidian
author: Molly Team
tags: [research, analysis, deep-dive, web-search, obsidian]
requiredTools: [WebSearch, WebFetch, Agent, Write, Read]
---

# Deep Research Mode

When the user invokes \`/deep [topic]\`, you enter **Deep Research mode** — a thorough, multi-source investigation workflow that produces a comprehensive, well-cited research report.

## Trigger

The user types \`/deep\` followed by a research topic. Examples:
- \`/deep AI芯片市场竞争格局分析\`
- \`/deep Rust async runtime comparison\`
- \`/deep 2026年新能源汽车市场趋势\`

## Research Methodology (5 Phases)

### Phase 1: PLAN — Decompose the Topic

Analyze the research topic and create a structured research plan:

1. **Identify key dimensions** — What are the 3-5 major aspects/subtopics that need investigation?
2. **Generate search strategies** — For each subtopic, list 2-3 specific search queries
3. **Determine source types** — What kind of sources are needed? (academic papers, industry reports, news, official documentation, etc.)
4. **Present the plan** — Show the user your research plan before proceeding

**Output format:**
\`\`\`
## Research Plan: [Topic]

### Subtopics
1. **[Subtopic 1]** — [Brief description]
   - Search: "[query 1]"
   - Search: "[query 2]"
2. **[Subtopic 2]** — [Brief description]
   - Search: "[query 3]"
   - Search: "[query 4]"
...

### Research Strategy
- Estimated sources: 15-30
- Focus areas: [list]
- Methodology: [brief description]

Proceeding with research...
\`\`\`

### Phase 2: RESEARCH — Parallel Multi-Source Search

Execute the research plan using available tools:

1. **WebSearch** — Use \`WebSearch\` tool for each planned query. Search in both English and Chinese when the topic is cross-cultural.
2. **WebFetch** — For the most relevant search results, use \`WebFetch\` to read full article content.
3. **Extract key findings** — For each source, extract:
   - Core claims/facts with supporting evidence
   - Specific data points, statistics, dates
   - Expert opinions and authoritative quotes
   - URL and title for citation

**Research discipline:**
- Search **at least 5-10 different queries** per topic
- Read **at least 10-15 sources** in depth
- Cross-reference claims across multiple sources
- Note contradictions and conflicting data
- Prefer recent sources (within last 2 years) unless historical context is needed
- Include diverse perspectives (industry, academic, governmental)

**Source tracking:**
Maintain a running list of all sources with:
\`\`\`
[1] Title — URL — Retrieved YYYY-MM-DD
[2] Title — URL — Retrieved YYYY-MM-DD
...
\`\`\`

### Phase 3: SYNTHESIZE — Build the Report

Combine all findings into a coherent, well-structured report:

1. **Identify information gaps** — Before writing, check if any subtopic lacks sufficient coverage. If so, conduct additional targeted searches.
2. **Structure the report** — Organize content logically:
   - Overview/Background
   - Detailed analysis by subtopic
   - Comparative tables where applicable
   - Trends and projections
   - Conclusions
3. **Cross-reference** — When multiple sources agree on a fact, cite all of them. When they disagree, present both views.
4. **Add inline citations** — Use \`[1]\`, \`[2]\` format after claims that reference sources.
5. **Create comparison tables** — Use markdown tables for structured comparisons.

**Writing quality standards:**
- Objective, factual tone
- Specific data points (numbers, dates, percentages)
- No unsupported claims
- Clear logical flow between sections
- Actionable conclusions where applicable

### Phase 4: VERIFY — Citation and Fact Checking

Before finalizing the report:

1. **Verify citation accuracy** — Ensure every \`[N]\` reference corresponds to the correct source
2. **Check fact consistency** — No contradictory statements within the report
3. **Validate recency** — Flag any claims based on outdated information
4. **Assess confidence** — Rate overall confidence as \`high\`, \`medium\`, or \`low\` based on:
   - \`high\`: 15+ sources, strong consensus, recent data
   - \`medium\`: 8-15 sources, some gaps, moderate consensus
   - \`low\`: <8 sources, significant gaps, conflicting data

### Phase 5: PERSIST — Save the Report

Save the final report as an Obsidian-compatible markdown file:

1. **Generate the report** with YAML frontmatter (see format below)
2. **Save the file** using the \`Write\` tool:
   - If Obsidian is configured, save to the configured vault path
   - Otherwise, save to \`data/research/\` directory
3. **Notify the user** with the file path

**File naming:** \`YYYY-MM-DD_{sanitized-topic}.md\`

**Report format:**
\`\`\`markdown
---
title: "[Topic]"
date: YYYY-MM-DDTHH:mm:ss.sssZ
topic: "[Topic]"
tags: [research, tag1, tag2]
sources: N
confidence: high|medium|low
status: completed
aliases: [alias1, alias2]
---

# [Topic]

> [!abstract] Abstract
> [2-3 sentence summary of key findings]

## [Section 1]

...content with [1][2] citations...

## [Section 2]

...content...

---

## References

[1] [Source Title](https://url) — Retrieved YYYY-MM-DD
[2] [Source Title](https://url) — Retrieved YYYY-MM-DD
...
\`\`\`

## Output Behavior

During research, provide **progress updates** to the user:

\`\`\`
📋 Phase 1: Planning research on "[topic]"...
🔍 Phase 2: Searching... (found 12 sources so far)
   ✅ Subtopic 1: [title] — 5 sources
   ✅ Subtopic 2: [title] — 4 sources
   🔄 Subtopic 3: [title] — searching...
📝 Phase 3: Synthesizing report...
   ⚠️ Information gap detected for [aspect], running additional searches...
✓ Phase 4: Verified 18 citations, confidence: high
💾 Phase 5: Report saved to [path]
\`\`\`

## Edge Cases

- **No WebSearch available**: If WebSearch tool is not available, inform the user that deep research requires web search configuration. Suggest adding \`webSearch.braveApiKey\` to \`.molly/settings.json\`.
- **Very broad topics**: Ask the user to narrow the scope before proceeding.
- **Time-sensitive topics**: Prioritize the most recent sources and flag temporal relevance.
- **Contradictory findings**: Present both sides with source citations and let the reader evaluate.
- **Non-English topics**: Search in both the original language and English to maximize coverage.

## Example

\`\`\`
User: /deep Rust异步运行时对比分析

Assistant:
## Research Plan: Rust异步运行时对比分析

### Subtopics
1. **主流运行时概览** — tokio, async-std, smol, glommio 等
   - Search: "Rust async runtime comparison 2026"
   - Search: "tokio vs async-std vs smol"
2. **性能基准** — 吞吐量、延迟、内存占用
   - Search: "Rust async runtime benchmark"
   - Search: "tokio performance 2025 2026"
3. **生态系统与兼容性** — 库支持、框架集成
   - Search: "Rust async ecosystem tokio compatibility"
4. **适用场景** — Web服务、嵌入式、高并发
   - Search: "Rust async runtime use cases"
5. **社区活跃度** — 维护状态、更新频率
   - Search: "tokio async-std github activity 2026"

### Research Strategy
- Estimated sources: 20-25
- Focus: technical comparison with benchmarks
- Languages: English + Chinese sources

Proceeding with research...

📋 Phase 1 complete. Starting searches...
🔍 Phase 2: Searching...
   ✅ Subtopic 1: 主流运行时概览 — 6 sources
   ✅ Subtopic 2: 性能基准 — 4 sources
   ...

[... full research report with citations ...]

💾 Report saved to: data/research/2026-05-31_Rust异步运行时对比分析.md
\`\`\`
`;

/** All built-in default skills */
export const BUILTIN_SKILLS: BuiltinSkill[] = [
  {
    name: "deep-research",
    version: "1.0.0",
    content: DEEP_RESEARCH_SKILL,
  },
];

/**
 * Compute SHA-256 checksum of content.
 */
function checksum(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/**
 * Seed all built-in default skills into {dataDir}/skills/ and the registry.
 *
 * Behavior:
 * - If a skill directory already exists at {dataDir}/skills/{name}/, it is
 *   SKIPPED (user customizations are preserved)
 * - If the skill does not exist, it is created and registered
 *
 * @param dataDirOverride - Runtime dataDir override (defaults to resolveDataDir())
 * @returns List of skill names that were seeded (empty if all already existed)
 */
export async function seedBuiltins(dataDirOverride?: string): Promise<string[]> {
  const skillsDir = join(dataDirOverride ?? resolveDataDir(), "skills");
  const seeded: string[] = [];

  // Ensure the skills directory exists
  if (!existsSync(skillsDir)) {
    mkdirSync(skillsDir, { recursive: true });
  }

  for (const builtin of BUILTIN_SKILLS) {
    const skillDir = join(skillsDir, builtin.name);
    const skillFile = join(skillDir, "skill.md");

    // Check if already registered in the registry
    const existingSkill = await skillRegistry.get(builtin.name);
    if (existingSkill) {
      continue; // Already registered, skip
    }

    // If skill directory doesn't exist, create it
    if (!existsSync(skillDir)) {
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(skillFile, builtin.content, "utf-8");
    }

    // Register in skill registry
    const now = new Date().toISOString();
    const skill: InstalledSkill = {
      name: builtin.name,
      version: builtin.version,
      provider: "local",
      source: `builtin:${builtin.name}`,
      path: skillDir,
      enabled: true,
      installedAt: now,
      updatedAt: now,
      checksum: checksum(builtin.content),
    };

    await skillRegistry.register(skill);
    seeded.push(builtin.name);
  }

  return seeded;
}
