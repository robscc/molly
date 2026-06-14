import Anthropic from "@anthropic-ai/sdk";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "../../../config.js";
import { sessionManager } from "../../../server/session-manager.js";
import { CO_COPILOT_ALIAS, type ExperienceInput, type ExperienceKind } from "../protocol.js";
import { addMany } from "./experience-store.js";
import { getWatermark, setWatermark } from "./watermark.js";

const VALID_KINDS: ExperienceKind[] = ["error", "knowledge", "topic", "todo"];

const EXTRACT_PROMPT = `你是「协同副驾(co-copilot)」的经验抽取器。从给定的对话片段中提炼**可长期复用**的结构化经验,严格只输出一个 JSON 数组。

每个元素形如:{ "kind": "...", "title": "...", "body": "...", "tags": ["..."], "confidence": 0.0, ...kind特有字段 }

kind 取值与目的:
- "error":踩过的坑/报错。附 "rootCause"(根因)与 "fix"(解决或规避办法)。目的:降低后续重复失败。
- "knowledge":关键参数/系数/约定/非公共领域知识。若源于用户提问,把用户原始问题放进 "question";若是键值型,用 "key" 与 "value"。目的:日后可检索"我之前问过的非公共知识"。
- "topic":值得深入探索的主题或方向,附 "rationale"(为什么值得深挖)。
- "todo":待办事项(用户表达"以后/接下来/记得做…")。

通用字段:
- "title":一句话摘要(作为检索与去重键,务必精炼且具体)
- "body":详情
- "tags":关键词字符串数组
- "confidence":0~1 的置信度

只提炼跨轮次可复用的内容;忽略寒暄、一次性执行细节、已被后续推翻的结论。
如果没有可提炼的内容,输出 []。
严格输出 JSON 数组本身,不要任何解释文字,不要 markdown 代码围栏。`;

/** Pick the main session alias to analyze: configured target, else the
 * most-recently-active non-co-copilot session. Returns null if none. */
export async function pickMainSession(): Promise<string | null> {
  const config = loadConfig();
  const configured = config.coCopilot?.targetSession?.trim();
  if (configured) return configured;

  const sessions = await sessionManager.listSessions();
  const candidates = sessions
    .filter((s) => s.conversationId !== CO_COPILOT_ALIAS)
    .sort((a, b) => b.lastActivity - a.lastActivity);
  return candidates[0]?.conversationId ?? null;
}

function stripModelMarker(model: string): string {
  return model.replace(/\[\d+[MmKk]\]/g, "");
}

async function loadSummarizationModel(): Promise<string | undefined> {
  try {
    const configPath = resolve("molly.config.json");
    if (!existsSync(configPath)) return undefined;
    const parsed = JSON.parse(await readFile(configPath, "utf-8"));
    return parsed?.memory?.summarizationModel;
  } catch {
    return undefined;
  }
}

/** Parse the model's reply into validated ExperienceInput[]. Defensive: pulls
 * the JSON array out of any surrounding prose, skips malformed items. */
function parseExperiences(text: string, sourceSessionId: string): ExperienceInput[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];

  const out: ExperienceInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const kind = o.kind as ExperienceKind;
    if (!VALID_KINDS.includes(kind)) continue;
    const title = typeof o.title === "string" ? o.title.trim() : "";
    if (!title) continue;
    const tags = Array.isArray(o.tags)
      ? o.tags.filter((t): t is string => typeof t === "string")
      : [];
    const confidence =
      typeof o.confidence === "number" && o.confidence >= 0 && o.confidence <= 1
        ? o.confidence
        : 0.5;
    out.push({
      kind,
      title,
      body: typeof o.body === "string" ? o.body : "",
      tags,
      confidence,
      sourceSessionId,
      ...(typeof o.rootCause === "string" ? { rootCause: o.rootCause } : {}),
      ...(typeof o.fix === "string" ? { fix: o.fix } : {}),
      ...(typeof o.question === "string" ? { question: o.question } : {}),
      ...(typeof o.key === "string" ? { key: o.key } : {}),
      ...(typeof o.value === "string" ? { value: o.value } : {}),
      ...(typeof o.rationale === "string" ? { rationale: o.rationale } : {}),
    });
  }
  return out;
}

/**
 * Analyze new turns of the main session and persist distilled experiences as
 * `pending`. Incremental via a per-session watermark. Returns the count added.
 */
export async function analyzeMainSession(
  opts?: { force?: boolean },
): Promise<{ added: number; sessionId: string; alias: string | null; skipped?: string }> {
  const config = loadConfig();
  const dataDir = config.dataDir;
  const minNewTurns = config.coCopilot?.minNewTurns ?? 4;

  const alias = await pickMainSession();
  if (!alias) return { added: 0, sessionId: "", alias: null, skipped: "no-main-session" };

  // Ensure the session is loaded into memory (loads history.jsonl from disk).
  const sessionId = await sessionManager.getOrCreateSession(alias);
  const history = await sessionManager.getSessionHistory(sessionId);

  const mark = await getWatermark(dataDir, sessionId);
  const newMsgs = history.slice(mark.lastIndex);
  if (newMsgs.length === 0) {
    return { added: 0, sessionId, alias, skipped: "no-new-messages" };
  }
  if (newMsgs.length < minNewTurns && !opts?.force) {
    return { added: 0, sessionId, alias, skipped: "below-threshold" };
  }

  const transcript = newMsgs
    .map((m) => `[${m.role}] ${m.content}`)
    .join("\n\n")
    .slice(-24000); // cap payload

  const model = stripModelMarker(
    config.coCopilot?.model ||
      (await loadSummarizationModel()) ||
      "aliyun/qwen3.6-plus",
  );

  const client = new Anthropic({
    baseURL: config.anthropicBaseUrl,
    apiKey: config.anthropicApiKey,
    authToken: config.anthropicAuthToken,
  });

  let replyText = "";
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      system: EXTRACT_PROMPT,
      messages: [
        {
          role: "user",
          content: `## 对话片段(主会话 ${alias})\n${transcript}\n\n请抽取经验,只输出 JSON 数组。`,
        },
      ],
    });
    const block = response.content.find((b) => b.type === "text");
    replyText = block && "text" in block ? block.text : "";
  } catch (err) {
    console.error("[co-copilot] extraction LLM call failed:", err);
    // Do not advance the watermark on failure — retry next run.
    return { added: 0, sessionId, alias, skipped: "llm-error" };
  }

  const items = parseExperiences(replyText, sessionId);
  const { added } = await addMany(dataDir, items);

  await setWatermark(dataDir, sessionId, {
    lastIndex: history.length,
    lastRunAt: Date.now(),
  });

  return { added, sessionId, alias };
}
