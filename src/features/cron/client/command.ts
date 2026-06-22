import type { SlashCommand } from "../../../shared/commands.js";
import type { CommandContext, CommandModule } from "../../../client/commands/types.js";
import { sysMessage, API_BASE, formatFetchError } from "../../../client/commands/types.js";
import { authFetch } from "../../../client/auth.js";
import type { CronContextMode, CronJob, CronOverview, CronRun } from "../protocol.js";

const meta: SlashCommand = {
  cmd: "/cron",
  desc: "定时任务:支持自然语言(如 /cron 每天早上9点发今日待办)",
  subcommands: [
    { name: "(list)", desc: "列出所有定时任务(默认)" },
    { name: "(自然语言)", desc: "直接描述,如 /cron 每周一10点生成周报" },
    { name: "add", usage: "[--persistent] <m> <h> <dom> <mon> <dow> <prompt>", desc: "手动指定 cron 表达式新建" },
    { name: "rm", usage: "<id>", desc: "删除任务" },
    { name: "enable", usage: "<id>", desc: "启用任务" },
    { name: "disable", usage: "<id>", desc: "停用任务" },
    { name: "run", usage: "<id>", desc: "立即运行一次" },
    { name: "runs", usage: "[id]", desc: "查看最近执行历史" },
    { name: "status", desc: "查看概览(任务数 / 运行数 / 成功率)" },
  ],
};

type Dispatch = (action: { type: string; [key: string]: unknown }) => void;

function req(path: string, init?: RequestInit) {
  return authFetch(`${API_BASE}${path}`, init);
}
function postJson(path: string, body: Record<string, unknown>) {
  return req(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const short = (id: string) => id.slice(0, 8);
const fmtTime = (ms?: number | null) => (ms ? new Date(ms).toLocaleString() : "—");
const statusIcon = (s?: string) =>
  s === "success" ? "✓" : s === "error" ? "✗" : s === "running" ? "…" : "·";

function fmtJob(j: CronJob & { nextRunAt?: number | null }): string {
  const flag = j.enabled ? "on " : "off";
  const mode = j.contextMode === "persistent" ? "persist" : "fresh";
  return (
    `⏰ ${short(j.id)} [${flag}] ${j.name}\n` +
    `   ${j.schedule}  ·  ${mode}  ·  next: ${fmtTime(j.nextRunAt)}  ·  last: ${statusIcon(j.lastStatus)} ${fmtTime(j.lastRunAt)}`
  );
}

function fmtRun(r: CronRun): string {
  const dur = r.durationMs != null ? `${(r.durationMs / 1000).toFixed(1)}s` : "—";
  const tok = r.usage ? `${r.usage.inputTokens}in/${r.usage.outputTokens}out` : "—";
  const tail = r.status === "error" && r.error ? ` · ${r.error}` : "";
  return `${statusIcon(r.status)} ${fmtTime(r.startedAt)} · ${r.jobName} · ${dur} · ${tok}${tail}`;
}

async function listJobs(dispatch: Dispatch): Promise<void> {
  const data = (await (await req("/api/cron")).json()) as CronOverview & { error?: string };
  if (data.error) return void dispatch(sysMessage(`Failed: ${data.error}`, true));
  if (!data.jobs.length) return void dispatch(sysMessage("暂无定时任务。用 /cron add 新建。"));
  dispatch(sysMessage(`定时任务 (${data.jobs.length}):\n${data.jobs.map(fmtJob).join("\n")}`));
}

async function showRuns(dispatch: Dispatch, id?: string): Promise<void> {
  const q = id ? `?jobId=${encodeURIComponent(id)}&limit=15` : "?limit=15";
  const data = (await (await req(`/api/cron/runs${q}`)).json()) as { runs?: CronRun[]; error?: string };
  if (data.error) return void dispatch(sysMessage(`Failed: ${data.error}`, true));
  const runs = data.runs ?? [];
  if (!runs.length) return void dispatch(sysMessage("暂无执行记录。"));
  dispatch(sysMessage(`最近执行 (${runs.length}):\n${runs.map(fmtRun).join("\n")}`));
}

async function showStatus(dispatch: Dispatch): Promise<void> {
  const data = (await (await req("/api/cron")).json()) as CronOverview & { error?: string };
  if (data.error) return void dispatch(sysMessage(`Failed: ${data.error}`, true));
  const s = data.stats;
  const rate = s.totalRuns ? `${Math.round((s.successRuns / s.totalRuns) * 100)}%` : "—";
  dispatch(
    sysMessage(
      `⏰ Cron 概览\n` +
        `  调度器: ${data.schedulerEnabled ? "已启用" : "未启用 (设置 .molly/settings.json cron.enabled=true)"}\n` +
        `  任务:   ${s.totalJobs} (启用 ${s.enabledJobs})\n` +
        `  运行:   ${s.totalRuns} (成功 ${s.successRuns} / 失败 ${s.errorRuns}, 成功率 ${rate})\n` +
        `  最近:   ${fmtTime(s.lastRunAt)}`,
    ),
  );
}

async function addJob(dispatch: Dispatch, args: string[]): Promise<void> {
  const rest = args.slice(1);
  let contextMode: CronContextMode = "fresh";
  const flagIdx = rest.findIndex((a) => a === "--persistent" || a === "--fresh");
  if (flagIdx >= 0) {
    contextMode = rest[flagIdx] === "--persistent" ? "persistent" : "fresh";
    rest.splice(flagIdx, 1);
  }
  if (rest.length < 6) {
    return void dispatch(
      sysMessage('用法: /cron add [--persistent] <m> <h> <dom> <mon> <dow> <prompt>\n例: /cron add 0 9 * * 1-5 用 send_message 发今日待办', true),
    );
  }
  const schedule = rest.slice(0, 5).join(" ");
  const prompt = rest.slice(5).join(" ");
  const data = (await (await postJson("/api/cron/jobs", { schedule, prompt, contextMode })).json()) as {
    job?: CronJob;
    nextRunAt?: number | null;
    error?: string;
  };
  if (data.error || !data.job) return void dispatch(sysMessage(`Failed: ${data.error ?? "unknown"}`, true));
  dispatch(sysMessage(`已创建定时任务 ${short(data.job.id)} (${schedule}, ${contextMode})\n下次运行: ${fmtTime(data.nextRunAt)}`));
}

async function patchJob(dispatch: Dispatch, id: string | undefined, body: Record<string, unknown>, label: string): Promise<void> {
  if (!id) return void dispatch(sysMessage(`用法: /cron ${label} <id>`, true));
  const res = await req(`/api/cron/jobs/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as { job?: CronJob; error?: string };
  if (data.error || !data.job) return void dispatch(sysMessage(`Failed: ${data.error ?? "unknown"}`, true));
  dispatch(sysMessage(`已${label === "enable" ? "启用" : "停用"}任务 ${short(data.job.id)}`));
}

async function removeJob(dispatch: Dispatch, id?: string): Promise<void> {
  if (!id) return void dispatch(sysMessage("用法: /cron rm <id>", true));
  const data = (await (await req(`/api/cron/jobs/${encodeURIComponent(id)}`, { method: "DELETE" })).json()) as {
    ok?: boolean;
    error?: string;
  };
  if (data.error) return void dispatch(sysMessage(`Failed: ${data.error}`, true));
  dispatch(sysMessage(`已删除任务 ${short(id)}`));
}

async function runNow(dispatch: Dispatch, id?: string): Promise<void> {
  if (!id) return void dispatch(sysMessage("用法: /cron run <id>", true));
  dispatch(sysMessage(`正在运行任务 ${short(id)} …`));
  const data = (await (await postJson(`/api/cron/jobs/${encodeURIComponent(id)}/run`, {})).json()) as {
    run?: CronRun;
    error?: string;
  };
  if (data.error || !data.run) return void dispatch(sysMessage(`Failed: ${data.error ?? "unknown"}`, true));
  const r = data.run;
  const head = `${statusIcon(r.status)} 任务完成 (${(r.durationMs ?? 0) / 1000}s)`;
  const out = r.output ? `\n${r.output.slice(0, 600)}` : r.error ? `\n${r.error}` : "";
  dispatch(sysMessage(head + out));
}

async function addNatural(dispatch: Dispatch, text: string): Promise<void> {
  dispatch(sysMessage(`正在解析定时需求: "${text}" …`));
  const data = (await (await postJson("/api/cron/nl", { text })).json()) as {
    job?: CronJob;
    nextRunAt?: number | null;
    error?: string;
  };
  if (data.error || !data.job) {
    return void dispatch(
      sysMessage(
        `解析失败: ${data.error ?? "unknown"}\n可改用手动方式: /cron add <m> <h> <dom> <mon> <dow> <prompt>`,
        true,
      ),
    );
  }
  const j = data.job;
  dispatch(
    sysMessage(
      `已创建定时任务 ${short(j.id)}\n` +
        `  名称: ${j.name}\n` +
        `  调度: ${j.schedule}  (${j.contextMode === "persistent" ? "持续上下文" : "全新上下文"})\n` +
        `  任务: ${j.prompt}\n` +
        `  下次: ${fmtTime(data.nextRunAt)}\n` +
        `  (调度有误可用 /cron rm ${short(j.id)} 删除)`,
    ),
  );
}

export const cronCommand: CommandModule = {
  name: "cron",
  meta,
  async handle(ctx: CommandContext): Promise<void> {
    const { args, dispatch } = ctx;
    const sub = args[0];
    try {
      switch (sub) {
        case undefined:
        case "list":
          return await listJobs(dispatch);
        case "add":
          return await addJob(dispatch, args);
        case "rm":
        case "remove":
        case "delete":
          return await removeJob(dispatch, args[1]);
        case "enable":
          return await patchJob(dispatch, args[1], { enabled: true }, "enable");
        case "disable":
          return await patchJob(dispatch, args[1], { enabled: false }, "disable");
        case "run":
          return await runNow(dispatch, args[1]);
        case "runs":
          return await showRuns(dispatch, args[1]);
        case "status":
          return await showStatus(dispatch);
        default:
          // Anything else is treated as a natural-language request, e.g.
          // `/cron 每天早上9点发今日待办`.
          return await addNatural(dispatch, args.join(" "));
      }
    } catch (err) {
      dispatch(sysMessage(`Cron 命令失败: ${formatFetchError(err)}`, true));
    }
  },
};
