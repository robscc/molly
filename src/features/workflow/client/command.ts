import type { SlashCommand } from "../../../shared/commands.js";
import type { CommandContext, CommandModule } from "../../../client/commands/types.js";
import { sysMessage } from "../../../client/commands/types.js";
import { getActiveWorkflowId } from "./store.js";

const meta: SlashCommand = {
  cmd: "/workflow",
  desc: "Run a multi-step workflow (plan → approve → execute)",
  subcommands: [
    { name: "<task>", desc: "Start a new workflow for the given task" },
    { name: "status", desc: "Show current workflow steps and progress" },
    { name: "pause", desc: "Pause the running workflow (stops in-flight subagents)" },
    { name: "resume", desc: "Resume a paused workflow" },
    { name: "stop", usage: "[step]", desc: "Stop the whole workflow, or a single step" },
    { name: "inspect", usage: "<step>", desc: "View a subagent's live output / transcript" },
  ],
};

const SUBCOMMANDS = new Set(["status", "pause", "resume", "stop", "inspect"]);

/**
 * /workflow command — the explicit entry point for the Dynamic Workflow feature.
 * The first token after /workflow is either a known subcommand or the start of a
 * task description (which kicks off a new workflow).
 */
export const workflowCommand: CommandModule = {
  name: "workflow",
  meta,
  handle(ctx: CommandContext): void {
    const { args, dispatch, wsClient, state } = ctx;
    const first = args[0];

    // Subcommand?
    if (first && SUBCOMMANDS.has(first)) {
      const workflowId = getActiveWorkflowId();
      if (!workflowId) {
        dispatch(sysMessage("当前没有进行中的工作流。用 /workflow <任务> 开始一个。", true));
        return;
      }
      switch (first) {
        case "status":
          wsClient.send({ type: "workflow_status", workflowId });
          return;
        case "pause":
          wsClient.send({ type: "workflow_pause", workflowId });
          dispatch(sysMessage("⏸ 正在暂停工作流…"));
          return;
        case "resume":
          wsClient.send({ type: "workflow_resume", workflowId });
          dispatch(sysMessage("▶ 正在恢复工作流…"));
          return;
        case "stop": {
          const stepId = args[1];
          if (stepId) {
            wsClient.send({ type: "workflow_step_control", workflowId, stepId, action: "stop" });
            dispatch(sysMessage(`⏹ 正在停止步骤 ${stepId}…`));
          } else {
            wsClient.send({ type: "workflow_interrupt", workflowId });
            dispatch(sysMessage("⏹ 正在停止工作流…"));
          }
          return;
        }
        case "inspect": {
          const stepId = args[1];
          if (!stepId) {
            dispatch(sysMessage("用法:/workflow inspect <step>", true));
            return;
          }
          wsClient.send({ type: "workflow_inspect_step", workflowId, stepId });
          return;
        }
      }
    }

    // Otherwise: treat the whole argument string as a task and start a workflow.
    const task = args.join(" ").trim();
    if (!task) {
      dispatch(sysMessage("用法:/workflow <任务描述>", true));
      return;
    }
    dispatch(sysMessage(`🧭 启动工作流:${task}`));
    wsClient.send({ type: "workflow_start", sessionId: state.sessionId, clientId: state.clientId, task });
  },
};
