import Anthropic from "@anthropic-ai/sdk";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { readPool, clearPool } from "./pool.js";
import { readPublicMemory, writePublicMemory } from "./public.js";
import { loadConfig } from "../config.js";
import { sanitizeMemoryOutput } from "../security/prompt-injection.js";

async function loadMemoryConfig(): Promise<{ summarizationModel?: string }> {
  const configPath = resolve("molly.config.json");
  if (!existsSync(configPath)) return {};
  const content = await readFile(configPath, "utf-8");
  const config = JSON.parse(content);
  return config.memory || {};
}

const SUMMARIZE_PROMPT = `你是一个知识提炼器。你的任务是从对话摘录中提取可长期复用的知识，合并进现有的公共记忆中。

## 提取标准

提取以下类型的知识：

1. **技术决策** — 架构选型、API 约定、配置变更、技术栈选择
2. **问题诊断** — 排查过的 bug、根因、解决方案（只保留通用结论，不要保留调试过程）
3. **用户偏好** — 工作习惯、沟通风格、工具偏好、命名规范
4. **项目上下文** — 正在进行的工作、里程碑、依赖关系、阻塞项
5. **可复用模式** — 反复出现的代码模式、流程、最佳实践

## 过滤标准（不提取）

- 一次性操作细节（"我帮你修了这个文件"这类执行过程）
- 临时调试步骤和错误堆栈
- 闲聊、寒暄、过渡性对话
- 已被后续对话推翻的结论
- 过于具体以至于跨 session 无法复用的信息

## 输出要求

- 直接输出合并后的完整公共记忆，不要输出分析过程
- 按主题分组，使用 Markdown 标题（## 主题）
- 每条知识一行 bullet point
- 如果新知识与现有记忆冲突，以新知识为准，更新旧条目
- 保持精炼，总量控制在 3000 字以内
- 使用与源内容相同的语言`;

export async function summarizePool(options?: {
  dataDir?: string;
  model?: string;
}): Promise<void> {
  const config = loadConfig();
  const memoryConfig = await loadMemoryConfig();
  const dataDir = options?.dataDir || config.dataDir;
  const model = options?.model || memoryConfig.summarizationModel || "aliyun/qwen3.6-plus";

  const poolEntries = await readPool(dataDir);
  if (poolEntries.length === 0) {
    console.log("Pool is empty, nothing to summarize.");
    return;
  }

  const existingMemory = await readPublicMemory(dataDir);

  const client = new Anthropic({
    baseURL: config.anthropicBaseUrl,
    apiKey: config.anthropicApiKey,
    authToken: config.anthropicAuthToken,
  });
  const response = await client.messages.create({
    model,
    max_tokens: 4096,
    messages: [
      {
        role: "user",
        content: `## Existing Memory\n${existingMemory || "(empty)"}\n\n## New Conversation Excerpts\n${poolEntries.join("\n\n---\n\n")}\n\nPlease produce an updated memory summary.`,
      },
    ],
    system: SUMMARIZE_PROMPT,
  });

  const textBlock = response.content.find((b) => b.type === "text");
  const summary = textBlock && "text" in textBlock ? textBlock.text : "";

  // Sanitize LLM-generated memory output before persisting to public.md.
  // This prevents a multi-hop injection: attacker writes malicious content →
  // gets saved to pool → summarized into public.md → injected into all sessions.
  const { clean, content: sanitizedSummary } = sanitizeMemoryOutput(summary);
  if (!clean) {
    console.warn("[prompt-injection] Summarized memory contained injection patterns — sanitized before writing to public.md");
  }

  await writePublicMemory(dataDir, sanitizedSummary);
  await clearPool(dataDir);

  console.log(`Memory updated (${poolEntries.length} entries summarized).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  summarizePool().catch(console.error);
}
