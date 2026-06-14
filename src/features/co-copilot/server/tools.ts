import { tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod/v4";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "../../../config.js";
import { sessionManager } from "../../../server/session-manager.js";
import { addMany, list, search, update } from "./experience-store.js";
import { analyzeMainSession, pickMainSession } from "./analyzer.js";
import { promoteExperience, dismissExperience } from "./promote.js";
import type { ExperienceKind } from "../protocol.js";

function text(s: string): CallToolResult {
  return { content: [{ type: "text", text: s }] };
}

/**
 * In-process MCP server exposing the co-copilot's own capabilities. Injected
 * ONLY into the co-copilot session (see build-options profile branch), giving
 * that session an independent toolset distinct from the main session.
 */
export function createCoCopilotTools() {
  const dataDir = loadConfig().dataDir;

  return createSdkMcpServer({
    name: "co-copilot-tools",
    tools: [
      tool(
        "search_experiences",
        "搜索已沉淀的结构化经验(错误/知识/主题/待办)。",
        {
          query: z.string().describe("搜索关键词"),
          kind: z
            .enum(["error", "knowledge", "topic", "todo"])
            .optional()
            .describe("可选:限定类别"),
        },
        async (a): Promise<CallToolResult> => {
          const res = await search(
            dataDir,
            a.query,
            a.kind as ExperienceKind | undefined,
          );
          return text(res.length ? JSON.stringify(res, null, 2) : "无匹配经验");
        },
      ),
      tool(
        "search_history",
        "在主会话历史消息里检索用户之前问过/提到过的内容(回答\"我之前问过吗\")。",
        { query: z.string().describe("搜索关键词") },
        async (a): Promise<CallToolResult> => {
          const alias = await pickMainSession();
          if (!alias) return text("没有可分析的主会话");
          const sid = await sessionManager.getOrCreateSession(alias);
          const hist = await sessionManager.getSessionHistory(sid);
          const q = a.query.toLowerCase();
          const hits = hist
            .map((m, i) => ({ i, role: m.role, content: m.content }))
            .filter((m) => m.content.toLowerCase().includes(q))
            .slice(-20)
            .map((m) => `#${m.i} [${m.role}] ${m.content.slice(0, 500)}`);
          return text(hits.length ? hits.join("\n\n") : "未找到匹配的历史消息");
        },
      ),
      tool(
        "list_pending",
        "列出待审核(pending)的经验,供用户决定是否晋升。",
        {},
        async (): Promise<CallToolResult> => {
          const res = await list(dataDir, { status: "pending" });
          return text(res.length ? JSON.stringify(res, null, 2) : "没有待审核经验");
        },
      ),
      tool(
        "promote_experience",
        "将一条经验晋升进公共记忆(public.md),需用户确认后再调用。",
        { id: z.string().describe("经验 id") },
        async (a): Promise<CallToolResult> => {
          const r = await promoteExperience(a.id);
          return text(r.ok ? "已晋升到公共记忆" : `失败: ${r.reason}`);
        },
      ),
      tool(
        "dismiss_experience",
        "驳回/忽略一条经验(保留用于去重但不再展示)。",
        { id: z.string().describe("经验 id") },
        async (a): Promise<CallToolResult> => {
          const r = await dismissExperience(a.id);
          return text(r.ok ? "已驳回" : `失败: ${r.reason}`);
        },
      ),
      tool(
        "add_experience",
        "手动新增一条经验(直接 active,不进 pending)。",
        {
          kind: z.enum(["error", "knowledge", "topic", "todo"]),
          title: z.string().describe("一句话摘要"),
          body: z.string().default(""),
          tags: z.array(z.string()).default([]),
        },
        async (a): Promise<CallToolResult> => {
          const { added } = await addMany(dataDir, [
            {
              kind: a.kind as ExperienceKind,
              title: a.title,
              body: a.body,
              tags: a.tags,
              confidence: 1,
              sourceSessionId: "manual",
              status: "active",
            },
          ]);
          return text(added ? "已新增" : "已存在(跳过)");
        },
      ),
      tool(
        "set_todo_done",
        "把一条待办标记为完成。",
        { id: z.string().describe("待办经验 id") },
        async (a): Promise<CallToolResult> => {
          const r = await update(dataDir, a.id, { status: "done", done: true });
          return text(r ? "已标记完成" : "未找到该待办");
        },
      ),
      tool(
        "analyze_now",
        "立即分析主会话,抽取新经验(忽略最小轮次阈值)。",
        {},
        async (): Promise<CallToolResult> => {
          const r = await analyzeMainSession({ force: true });
          return text(`新增 ${r.added} 条经验(主会话: ${r.alias ?? "无"})`);
        },
      ),
    ],
    alwaysLoad: true,
  });
}
