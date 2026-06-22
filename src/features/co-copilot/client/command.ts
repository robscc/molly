import type { SlashCommand } from "../../../shared/commands.js";
import type { CommandContext, CommandModule } from "../../../client/commands/types.js";
import { sysMessage, API_BASE, formatFetchError } from "../../../client/commands/types.js";
import { authFetch } from "../../../client/auth.js";
import { enterCoCopilot, exitCoCopilot } from "./switch.js";

const meta: SlashCommand = {
  cmd: "/co-copilot",
  desc: "协同副驾:进入独立会话 / 分析主会话 / 审核晋升经验",
  subcommands: [
    { name: "(enter)", desc: "进入 co-copilot 独立会话(默认)" },
    { name: "exit", desc: "返回主会话(也可按 Esc)" },
    { name: "analyze", desc: "立即分析主会话,抽取经验" },
    { name: "review", usage: "[id]", desc: "列出待审经验,或 review <id> 看完整内容" },
    { name: "promote", usage: "<id|all>", desc: "晋升经验进公共记忆" },
    { name: "dismiss", usage: "<id|all>", desc: "驳回一条或全部待审经验" },
    { name: "done", usage: "<id|all>", desc: "标记待办为已完成(从待办列表移除)" },
    { name: "status", desc: "查看副驾概览,含未完成待办列表" },
  ],
};

type Dispatch = (action: { type: string; [key: string]: unknown }) => void;

function postJson(path: string, body: Record<string, unknown>) {
  return authFetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface ExpItem {
  id: string;
  kind: string;
  title: string;
  body?: string;
  status: string;
  confidence?: number;
  tags?: string[];
  rootCause?: string;
  fix?: string;
  question?: string;
  key?: string;
  value?: string;
  rationale?: string;
  sourceSessionId?: string;
  createdAt?: number;
}

/** Full, multi-line detail view for a single experience. */
function fmtDetail(e: ExpItem): string {
  const lines = [
    `🤝 经验详情 [${e.kind}] · ${e.status}`,
    `  id:     ${e.id}`,
    `  标题:   ${e.title}`,
  ];
  if (e.body) lines.push(`  内容:   ${e.body}`);
  if (e.kind === "error") {
    if (e.rootCause) lines.push(`  根因:   ${e.rootCause}`);
    if (e.fix) lines.push(`  修复:   ${e.fix}`);
  }
  if (e.kind === "knowledge") {
    if (e.question) lines.push(`  原问题: ${e.question}`);
    if (e.key) lines.push(`  键值:   ${e.key} = ${e.value ?? ""}`);
  }
  if (e.kind === "topic" && e.rationale) lines.push(`  理由:   ${e.rationale}`);
  if (e.tags?.length) lines.push(`  标签:   ${e.tags.join(", ")}`);
  if (typeof e.confidence === "number") lines.push(`  置信度: ${e.confidence}`);
  if (e.createdAt) lines.push(`  创建:   ${new Date(e.createdAt).toLocaleString()}`);
  return lines.join("\n");
}

/** Friendly text for a server reason code returned by promote/dismiss. */
function reasonText(reason: string | undefined): string {
  if (reason === "not-found") return "未找到经验";
  if (reason === "ambiguous") return "匹配到多条,请用更完整的 id";
  if (reason === "not-a-todo") return "该经验不是待办,无法标记完成";
  return reason ?? "unknown";
}

async function promoteOne(id: string, dispatch: Dispatch): Promise<void> {
  try {
    const d = (await (await postJson("/api/co-copilot/promote", { id })).json()) as {
      ok?: boolean;
      reason?: string;
      error?: string;
    };
    dispatch(
      sysMessage(
        d.error
          ? `晋升失败: ${d.error}`
          : d.ok
            ? `✅ 已晋升 ${id.slice(0, 8)} 到公共记忆`
            : `晋升失败: ${reasonText(d.reason)}`,
      ),
    );
  } catch (e) {
    dispatch(sysMessage(`晋升失败: ${formatFetchError(e)}`));
  }
}

async function dismissOne(id: string, dispatch: Dispatch): Promise<void> {
  try {
    const d = (await (await postJson("/api/co-copilot/dismiss", { id })).json()) as {
      ok?: boolean;
      reason?: string;
      error?: string;
    };
    dispatch(
      sysMessage(
        d.error
          ? `驳回失败: ${d.error}`
          : d.ok
            ? `已驳回 ${id.slice(0, 8)}`
            : `驳回失败: ${reasonText(d.reason)}`,
      ),
    );
  } catch (e) {
    dispatch(sysMessage(`驳回失败: ${formatFetchError(e)}`));
  }
}

async function completeOne(id: string, dispatch: Dispatch): Promise<void> {
  try {
    const d = (await (await postJson("/api/co-copilot/done", { id })).json()) as {
      ok?: boolean;
      reason?: string;
      error?: string;
    };
    dispatch(
      sysMessage(
        d.error
          ? `完成失败: ${d.error}`
          : d.ok
            ? `✅ 已完成待办 ${id.slice(0, 8)}`
            : `完成失败: ${reasonText(d.reason)}`,
      ),
    );
  } catch (e) {
    dispatch(sysMessage(`完成失败: ${formatFetchError(e)}`));
  }
}

/**
 * /co-copilot — switchable co-copilot session + experience management.
 * Default (no subcommand) enters the dedicated session; `exit` returns.
 */
export const coCopilotCommand: CommandModule = {
  name: "co-copilot",
  aliases: ["cocopilot"],
  meta,
  handle(ctx: CommandContext): void {
    const { args, dispatch, wsClient, state } = ctx;
    const sub = args[0];

    switch (sub) {
      case undefined:
      case "enter":
        if (state.coCopilotMode) {
          dispatch(sysMessage("已在 co-copilot 会话中。"));
          return;
        }
        enterCoCopilot(wsClient, dispatch, state.sessionAlias, state.sessionId);
        return;

      case "exit":
      case "back":
        if (!state.coCopilotMode) {
          dispatch(sysMessage("当前不在 co-copilot 会话。"));
          return;
        }
        exitCoCopilot(wsClient, dispatch, state.previousSessionAlias ?? null, state.sessionId);
        return;

      case "analyze":
        dispatch(sysMessage("🔎 正在分析主会话…"));
        postJson("/api/co-copilot/analyze", {})
          .then((r) => r.json())
          .then((d: { added?: number; alias?: string | null; error?: string; skipped?: string }) =>
            dispatch(
              sysMessage(
                d.error
                  ? `分析失败: ${d.error}`
                  : `✅ 新增 ${d.added ?? 0} 条经验(主会话: ${d.alias ?? "无"}${d.skipped ? `, ${d.skipped}` : ""})`,
              ),
            ),
          )
          .catch((e) => dispatch(sysMessage(`分析失败: ${formatFetchError(e)}`)));
        return;

      case "review": {
        const wantId = args[1];
        authFetch(`${API_BASE}/api/co-copilot/experiences`)
          .then((r) => r.json())
          .then((d: { experiences?: ExpItem[] }) => {
            const all = d.experiences ?? [];
            // review <id> → full detail (matches full id or 8-char prefix, any status)
            if (wantId) {
              const matches = all.filter((e) => e.id === wantId || e.id.startsWith(wantId));
              if (matches.length === 0) {
                dispatch(sysMessage(`未找到经验 ${wantId}`));
              } else if (matches.length > 1) {
                const lines = matches.map((e) => `  ${e.id.slice(0, 8)} — ${e.title}`).join("\n");
                dispatch(sysMessage(`匹配到多条,请用更完整的 id:\n${lines}`));
              } else {
                dispatch(sysMessage(fmtDetail(matches[0])));
              }
              return;
            }
            // review → pending list with body snippets
            const pending = all.filter((e) => e.status === "pending");
            if (!pending.length) {
              dispatch(sysMessage("没有待审核经验。"));
              return;
            }
            const lines = pending
              .map((e) => {
                const snip = e.body ? e.body.replace(/\s+/g, " ").slice(0, 60) : "";
                const more = e.body && e.body.length > 60 ? "…" : "";
                return `  [${e.kind}] ${e.id.slice(0, 8)} — ${e.title}${snip ? `\n        ${snip}${more}` : ""}`;
              })
              .join("\n");
            dispatch(
              sysMessage(
                `待审核经验(${pending.length}):\n${lines}\n\n• /co-copilot review <id> 看完整内容\n• /co-copilot promote <id|all> 晋升 · dismiss <id|all> 驳回`,
              ),
            );
          })
          .catch((e) => dispatch(sysMessage(`读取失败: ${formatFetchError(e)}`)));
        return;
      }

      case "promote": {
        const id = args[1];
        if (!id) {
          dispatch(sysMessage("用法:/co-copilot promote <id|all>"));
          return;
        }
        if (id === "all") {
          authFetch(`${API_BASE}/api/co-copilot/experiences?status=pending`)
            .then((r) => r.json())
            .then(async (d: { experiences?: Array<{ id: string }> }) => {
              const items = d.experiences ?? [];
              if (!items.length) {
                dispatch(sysMessage("没有待审核经验。"));
                return;
              }
              dispatch(sysMessage(`⬆ 正在晋升 ${items.length} 条…`));
              for (const e of items) await promoteOne(e.id, dispatch);
            })
            .catch((e) => dispatch(sysMessage(`读取失败: ${formatFetchError(e)}`)));
          return;
        }
        dispatch(sysMessage("⬆ 正在晋升…"));
        void promoteOne(id, dispatch);
        return;
      }

      case "dismiss": {
        const id = args[1];
        if (!id) {
          dispatch(sysMessage("用法:/co-copilot dismiss <id|all>"));
          return;
        }
        if (id === "all") {
          authFetch(`${API_BASE}/api/co-copilot/experiences?status=pending`)
            .then((r) => r.json())
            .then(async (d: { experiences?: Array<{ id: string }> }) => {
              const items = d.experiences ?? [];
              if (!items.length) {
                dispatch(sysMessage("没有待审核经验。"));
                return;
              }
              dispatch(sysMessage(`🗑 正在驳回 ${items.length} 条…`));
              for (const e of items) await dismissOne(e.id, dispatch);
            })
            .catch((e) => dispatch(sysMessage(`读取失败: ${formatFetchError(e)}`)));
          return;
        }
        void dismissOne(id, dispatch);
        return;
      }

      case "done":
      case "close":
      case "complete": {
        const id = args[1];
        if (!id) {
          dispatch(sysMessage("用法:/co-copilot done <id|all>"));
          return;
        }
        if (id === "all") {
          authFetch(`${API_BASE}/api/co-copilot/experiences?kind=todo`)
            .then((r) => r.json())
            .then(async (d: { experiences?: ExpItem[] }) => {
              const items = (d.experiences ?? []).filter(
                (e) => e.status !== "done" && e.status !== "dismissed",
              );
              if (!items.length) {
                dispatch(sysMessage("没有未完成的待办。"));
                return;
              }
              dispatch(sysMessage(`✓ 正在完成 ${items.length} 条待办…`));
              for (const e of items) await completeOne(e.id, dispatch);
            })
            .catch((e) => dispatch(sysMessage(`读取失败: ${formatFetchError(e)}`)));
          return;
        }
        void completeOne(id, dispatch);
        return;
      }

      case "status":
        authFetch(`${API_BASE}/api/co-copilot`)
          .then((r) => r.json())
          .then(
            (d: {
              error?: string;
              countsByKind?: Record<string, number>;
              pending?: number;
              openTodos?: Array<{ id: string; title: string }>;
              lastAnalysisAt?: number | null;
              schedulerEnabled?: boolean;
              targetSession?: string | null;
            }) => {
              if (d.error) {
                dispatch(sysMessage(`失败: ${d.error}`));
                return;
              }
              const k = d.countsByKind ?? {};
              const todos = d.openTodos ?? [];
              const lines = [
                `🤝 Co-Copilot 概览`,
                `  经验: error=${k.error || 0} knowledge=${k.knowledge || 0} topic=${k.topic || 0} todo=${k.todo || 0}`,
                `  待审核: ${d.pending || 0}  待办未完成: ${todos.length}`,
                `  上次分析: ${d.lastAnalysisAt ? new Date(d.lastAnalysisAt).toLocaleString() : "从未"}`,
                `  调度器: ${d.schedulerEnabled ? "开" : "关"}  主会话: ${d.targetSession ?? "无"}`,
              ];
              if (todos.length) {
                lines.push("", "未完成待办:");
                for (const t of todos) lines.push(`  ${t.id.slice(0, 8)} — ${t.title}`);
                lines.push("", "• /co-copilot done <id> 完成单条 · done all 全部完成");
              }
              dispatch(sysMessage(lines.join("\n")));
            },
          )
          .catch((e) => dispatch(sysMessage(`失败: ${formatFetchError(e)}`)));
        return;

      default:
        dispatch(sysMessage(`未知子命令: ${sub}。可用: enter / exit / analyze / review / promote / dismiss / done / status`));
    }
  },
};
