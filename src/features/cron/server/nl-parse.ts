/**
 * Natural-language → cron parser.
 *
 * Turns a one-line request like "每天早上9点发今日待办" into a structured job
 * spec { schedule, prompt, name, contextMode }. Uses a single one-shot LLM call
 * (same raw-Anthropic pattern as co-copilot's analyzer) — no tools, strict JSON
 * output. The caller validates the returned cron expression with croner before
 * persisting.
 */
import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "../../../config.js";
import type { CronContextMode } from "../protocol.js";

export interface ParsedCron {
  schedule: string;
  prompt: string;
  name?: string;
  contextMode: CronContextMode;
}

function stripModelMarker(model: string): string {
  return model.replace(/\[\d+[MmKk]\]/g, "");
}

const SYSTEM = `你是定时任务解析器。把用户一句话的定时需求解析成结构化 JSON。
严格只输出一个 JSON 对象,不要任何解释文字,不要 markdown 代码围栏。

输出字段:
- "schedule": 标准 5 段 cron 表达式 "分 时 日 月 周"(周: 0或7=周日, 1=周一 … 6=周六)
- "prompt":   要执行的任务内容(去掉时间词,用祈使句,保留关键信息)
- "name":     简短任务名(<=12 字)
- "contextMode": "fresh"(默认) 或 "persistent"(当任务需要记住上次结果/持续跟进时)

规则:
- 只输出 5 段标准 cron(不含秒),不要 6 段。
- 时间按"当前时间"给出的本地时区理解。
- 若无法确定具体触发时间,输出 {"error":"原因"}。

示例:
输入: 每天早上9点发今日待办
输出: {"schedule":"0 9 * * *","prompt":"汇总并发送今日待办事项","name":"每日待办","contextMode":"fresh"}
输入: 每周一上午10点生成上周工作周报
输出: {"schedule":"0 10 * * 1","prompt":"生成上周工作周报","name":"周报","contextMode":"fresh"}
输入: 每30分钟检查一次线上构建状态
输出: {"schedule":"*/30 * * * *","prompt":"检查线上构建状态,有异常则汇报","name":"构建巡检","contextMode":"fresh"}
输入: 工作日下午6点提醒我下班
输出: {"schedule":"0 18 * * 1-5","prompt":"提醒下班","name":"下班提醒","contextMode":"fresh"}
输入: every 5 minutes ping the health endpoint and remember failures
输出: {"schedule":"*/5 * * * *","prompt":"ping the health endpoint and report failures","name":"health ping","contextMode":"persistent"}`;

export async function parseCronRequest(
  text: string,
): Promise<ParsedCron | { error: string }> {
  const config = loadConfig();
  const model = stripModelMarker(config.model);
  const client = new Anthropic({
    baseURL: config.anthropicBaseUrl,
    apiKey: config.anthropicApiKey,
    authToken: config.anthropicAuthToken,
  });

  let reply = "";
  try {
    const res = await client.messages.create({
      model,
      max_tokens: 512,
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `当前时间: ${new Date().toLocaleString()}\n需求: ${text}\n只输出 JSON。`,
        },
      ],
    });
    const block = res.content.find((b) => b.type === "text");
    reply = block && "text" in block ? block.text : "";
  } catch (err) {
    return { error: `解析服务调用失败: ${err instanceof Error ? err.message : String(err)}` };
  }

  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) return { error: "未能把这句话解析为定时任务" };
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return { error: "解析结果不是合法 JSON" };
  }
  if (typeof obj.error === "string" && obj.error) return { error: obj.error };

  const schedule = typeof obj.schedule === "string" ? obj.schedule.trim() : "";
  const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
  if (!schedule || !prompt) return { error: "解析结果缺少 schedule 或 prompt" };

  return {
    schedule,
    prompt,
    ...(typeof obj.name === "string" && obj.name.trim() ? { name: obj.name.trim() } : {}),
    contextMode: obj.contextMode === "persistent" ? "persistent" : "fresh",
  };
}
