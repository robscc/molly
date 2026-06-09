import { randomUUID } from "node:crypto";
import { readFile, appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { loadConfig } from "../../../config.js";
import { runPipeline } from "../../../context/pipeline.js";
import { InputStream, userInput } from "../../../server/interaction/input-stream.js";
import { PendingRequests } from "../../../server/interaction/pending-request.js";
import { StatefulSessionFeature } from "../../../server/session-feature/stateful-session-feature.js";
import type { FeatureContext, QueryHandle } from "../../../server/features/types.js";
import { wrapUserInput } from "../../../security/prompt-injection.js";
import type {
  WorkflowPlan,
  WorkflowStep,
  PlanApprovalResponse,
  PlanDecision,
} from "../protocol.js";
import { layerSteps } from "./plan-graph.js";
import { buildJsonPlanPrompt, buildStepPrompt } from "./prompts.js";
import { parsePlanFromText } from "./plan-json.js";
import { recordWorkflow } from "./history.js";

/** How many times to re-prompt the model for a valid JSON plan before giving up. */
const MAX_PLAN_ATTEMPTS = 3;

/** Max time a single step's query may run before it's interrupted as timed-out. */
const STEP_TIMEOUT_MS = Number(process.env.MOLLY_WF_STEP_TIMEOUT_MS) || 5 * 60_000;

/** Extract plain text from an assistant message's content blocks. */
function extractAssistantText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: string; text?: string } => !!b && typeof b === "object" && (b as { type?: string }).type === "text")
    .map((b) => b.text ?? "")
    .join("");
}

/** Running token/tool tallies for one step, folded from its SDK messages. */
export interface StepMetricsAcc {
  totalTokens: number;
  toolUses: number;
  lastToolName?: string;
}

/**
 * Fold one SDK message into a step's running metrics (mutates `acc`). Assistant
 * messages contribute tool_use counts and the current tool name; a success
 * result contributes its cumulative token usage. Without this the step's metrics
 * stay zero and the dashboard's per-run token total reads "0 tok".
 */
export function foldStepMetrics(
  acc: StepMetricsAcc,
  m: {
    type?: string;
    subtype?: string;
    message?: { content?: unknown };
    usage?: { input_tokens?: number; output_tokens?: number };
  },
): void {
  if (m.type === "assistant") {
    const blocks = m.message?.content;
    if (Array.isArray(blocks)) {
      for (const b of blocks) {
        if (b && typeof b === "object" && (b as { type?: string }).type === "tool_use") {
          acc.toolUses++;
          const name = (b as { name?: string }).name;
          if (name) acc.lastToolName = name;
        }
      }
    }
  }
  if (m.type === "result" && m.subtype === "success") {
    acc.totalTokens += (m.usage?.input_tokens ?? 0) + (m.usage?.output_tokens ?? 0);
  }
}

interface WorkflowState {
  workflowId: string;
  task: string;
  plan?: WorkflowPlan;
  steps: WorkflowStep[];
}

/**
 * The Dynamic Workflow feature: plan → approve → execute, one instance per
 * session.
 *
 *  - start(): produce a validated JSON plan (planUntilValid, no plan mode),
 *    broadcast it, and await the user's decision.
 *  - respondToPlan(): approve → execute; modify → re-plan with feedback;
 *    cancel → abort.
 *  - executeApprovedPlan(): run one plain query per step, batch by batch
 *    (runBatches/runStep). No Task subagents — gateway models like Qwen don't
 *    drive the Task lifecycle to completion, so the server orchestrates steps
 *    itself and feeds each step's output forward to its dependents.
 */
export class WorkflowFeature extends StatefulSessionFeature<WorkflowState> {
  private approvals = new PendingRequests<{ plan: WorkflowPlan }, PlanApprovalResponse>(
    "workflow-plan",
  );

  constructor() {
    super({ workflowId: "", task: "", steps: [] });
  }

  /** Start a new workflow run: plan (structured JSON), approve, then execute. */
  async start(task: string, ctx: FeatureContext): Promise<void> {
    this.begin(ctx);
    const workflowId = randomUUID();
    this.state = { workflowId, task, steps: [] };
    this.planApproved = false;
    this.cancelled = false;
    this.startTime = Date.now();
    this.modifiedDuringApproval = false;
    this.stepTranscriptFile.clear();
    this.stepQueries.clear();
    this.killedSteps.clear();

    // ── Phase 1: produce a validated plan ──
    // We don't rely on plan-mode / ExitPlanMode (Claude-specific behavior many
    // gateway models, e.g. Qwen, ignore). Instead we ask for a JSON plan and
    // validate it ourselves, re-prompting on failure.
    let plan: WorkflowPlan | undefined;
    let feedback: string | undefined; // carries modify-feedback for re-planning

    // Outer loop: re-plan when the user picks "modify".
    replanLoop: while (this.getPhase() === "running") {
      const built = await this.planUntilValid(ctx, task, feedback);
      if (this.getPhase() !== "running") return; // stopped mid-planning
      if (!built) {
        // Could not get a valid plan after retries.
        this.recordHistory("failed");
        this.finish("failed");
        return;
      }
      plan = built;
      this.state.plan = built;
      this.state.steps = built.steps;

      // Await the user's decision on this plan.
      const decision = await this.approvals.request(
        { plan: built },
        (req) => {
          this.pendingApprovalId = req.requestId;
          this.emit({ type: "workflow_plan", sessionId: ctx.sessionId, plan: built });
        },
      );
      this.pendingApprovalId = undefined;

      switch (decision.decision) {
        case "approve":
          this.planApproved = true;
          break replanLoop;
        case "cancel":
          this.cancelled = true;
          break replanLoop;
        case "modify":
          feedback = decision.feedback;
          this.modifiedDuringApproval = true;
          continue replanLoop; // plan again with feedback
      }
    }

    if (this.getPhase() !== "running") return; // stopped during approval
    if (this.cancelled) {
      this.recordHistory("cancelled");
      this.emit({ type: "system", sessionId: ctx.sessionId, content: "工作流已取消。" });
      this.reset();
      return;
    }
    if (!plan || !this.planApproved) {
      this.recordHistory("cancelled");
      this.finish("done");
      return;
    }

    // ── Phase 2: execute the approved plan ──
    await this.executeApprovedPlan(ctx, task, plan);
  }

  /**
   * Run the planning query and return a validated WorkflowPlan, retrying with
   * targeted error feedback up to MAX_PLAN_ATTEMPTS. Returns undefined if no
   * valid plan could be produced (an error is emitted to the client).
   */
  private async planUntilValid(
    ctx: FeatureContext,
    task: string,
    modifyFeedback?: string,
  ): Promise<WorkflowPlan | undefined> {
    const config = loadConfig();
    let lastError = "";

    for (let attempt = 1; attempt <= MAX_PLAN_ATTEMPTS; attempt++) {
      if (this.getPhase() !== "running") return undefined;

      // On the first attempt include any modify-feedback; on retries include the
      // validation error so the model can correct its JSON.
      const errorFeedback = attempt === 1 ? modifyFeedback : lastError;
      const planPrompt = buildJsonPlanPrompt({ task, errorFeedback });

      // Plain query (no workflowPhase → no plan mode, no subagents): just text.
      // Runs under the workflow's OWN conversationId, not the parent chat's, so
      // planning never resumes or pollutes the user's conversation transcript.
      const { options } = await runPipeline({
        config,
        conversationId: this.planConversationId(),
        sendFn: async () => {},
        onServerMessage: (msg) => ctx.broadcast(msg),
        prompt: task,
      });

      const input = new InputStream();
      input.push(userInput(wrapUserInput(planPrompt)));
      input.end();
      const q = query({ prompt: input.stream(), options });
      this.setQuery(q);

      let text = "";
      try {
        for await (const message of q) {
          if (this.getPhase() !== "running") break;
          const m = message as { type?: string; message?: { content?: unknown }; result?: string; subtype?: string };
          if (m.type === "assistant") text += extractAssistantText(m.message?.content);
          if (m.type === "result" && m.subtype === "success" && m.result) text = text || m.result;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        this.emit({
          type: "error",
          message: `工作流规划失败: ${lastError}`,
        });
        return undefined;
      }

      const parsed = parsePlanFromText(text);
      if (parsed.ok) {
        if (parsed.warnings.length) {
          this.emit({
            type: "system",
            sessionId: ctx.sessionId,
            content: `计划已修正:${parsed.warnings.join(";")}`,
          });
        }
        let batches: string[][] | undefined;
        try {
          batches = layerSteps(parsed.steps);
        } catch (err) {
          // Dependency cycle — re-prompt the model to fix it.
          lastError = err instanceof Error ? err.message : "dependency cycle detected";
          continue;
        }
        return {
          workflowId: this.state.workflowId,
          task,
          steps: parsed.steps,
          rationale: parsed.title,
          batches,
        };
      }

      lastError = parsed.error;
      if (attempt < MAX_PLAN_ATTEMPTS) {
        this.emit({
          type: "system",
          sessionId: ctx.sessionId,
          content: `计划格式无效(${parsed.error}),正在重试(${attempt}/${MAX_PLAN_ATTEMPTS - 1})…`,
        });
      }
    }

    this.emit({
      type: "error",
      message: `工作流规划失败:模型多次未能产出有效的计划(${lastError})。`,
    });
    return undefined;
  }

  /**
   * Execute an approved plan by orchestrating one plain query per step,
   * batch by batch (server-side, no Task subagents — which gateway models like
   * Qwen don't drive to completion). Steps in a batch run in parallel; each
   * step's output is fed forward to dependents. Emits workflow_step events so
   * the dashboard tracks progress, and a final workflow_done.
   */
  private async executeApprovedPlan(
    ctx: FeatureContext,
    task: string,
    plan: WorkflowPlan,
  ): Promise<void> {
    const outputs = new Map<string, string>(); // stepId → result text
    const finished = await this.runBatches(ctx, task, plan, outputs);
    if (!finished) return; // stopped/paused mid-execution

    this.emitDone(ctx, plan, outputs);
  }

  /**
   * Run a plan's batches, skipping already-completed steps (so this works for
   * both a fresh run and a post-pause resume). Returns false if the workflow was
   * stopped/paused before finishing all batches.
   */
  private async runBatches(
    ctx: FeatureContext,
    task: string,
    plan: WorkflowPlan,
    outputs: Map<string, string>,
  ): Promise<boolean> {
    const batches = plan.batches ?? [plan.steps.map((s) => s.id)];
    const stepById = new Map(plan.steps.map((s) => [s.id, s]));

    for (const batch of batches) {
      if (this.getPhase() !== "running") return false;

      // Only run steps not already completed (resume re-enters here).
      const todo = batch.filter((id) => {
        const s = this.state.steps.find((st) => st.id === id);
        return s?.status !== "completed";
      });

      const results = await Promise.all(
        todo.map((stepId) => this.runStep(ctx, task, stepById.get(stepId)!, outputs)),
      );
      for (const r of results) {
        if (r) outputs.set(r.id, r.output);
      }

      if (this.getPhase() !== "running") return false;
    }
    return true;
  }

  /** Emit the terminal workflow_done event with a best-effort summary. */
  private emitDone(ctx: FeatureContext, plan: WorkflowPlan, outputs: Map<string, string>): void {
    const lastId = plan.steps[plan.steps.length - 1]?.id;
    const summary = (lastId && outputs.get(lastId)) || "工作流执行完成。";
    this.recordHistory("completed");
    this.emit({
      type: "workflow_done",
      sessionId: ctx.sessionId,
      workflowId: this.state.workflowId,
      summary: summary.slice(0, 2000),
    });
    this.finish("done");
  }

  /**
   * Run a single step as its own query. Marks the step running→completed/failed
   * and returns its output text (or null on failure). Prerequisite outputs are
   * passed in so the model can build on them.
   */
  private async runStep(
    ctx: FeatureContext,
    task: string,
    step: WorkflowStep,
    allOutputs: Map<string, string>,
  ): Promise<{ id: string; output: string } | null> {
    this.upsertStep({ id: step.id, status: "running" });
    this.emitStep(ctx, step.id);
    let timedOut = false;
    const stepStart = Date.now();

    const priorResults = (step.dependsOn ?? [])
      .map((depId) => {
        const dep = this.state.steps.find((s) => s.id === depId);
        const output = allOutputs.get(depId);
        return output ? { id: depId, title: dep?.title ?? depId, output } : null;
      })
      .filter((r): r is { id: string; title: string; output: string } => r !== null);

    const prompt = buildStepPrompt({ task, step, priorResults });
    const config = loadConfig();

    // Per-step transcript file so /workflow inspect <step> can show what the
    // step's query did. Format matches inspectStep's reader (JSONL of
    // { type, message: { role, content }, timestamp }).
    const transcriptDir = join(config.dataDir, "workflow-transcripts", this.state.workflowId);
    const transcriptFile = join(transcriptDir, `${step.id}.jsonl`);
    try {
      await mkdir(transcriptDir, { recursive: true });
      this.stepTranscriptFile.set(step.id, transcriptFile);
      await appendFile(
        transcriptFile,
        JSON.stringify({ type: "user", message: { role: "user", content: prompt }, timestamp: Date.now() }) + "\n",
      );
    } catch (err) {
      console.error(`[workflow] transcript init failed for ${step.id}:`, err);
    }

    try {
      const { options } = await runPipeline({
        config,
        // Each step runs under its OWN workflow-scoped conversationId: it never
        // touches the parent chat session, and parallel steps in a batch each
        // get a distinct SDK session instead of racing on one shared transcript.
        conversationId: this.stepConversationId(step.id),
        sendFn: async () => {},
        onServerMessage: (msg) => ctx.broadcast(msg),
        prompt,
        workflowPhase: "executing", // grants bypassPermissions so tools (e.g. file write) work
      });

      const input = new InputStream();
      input.push(userInput(wrapUserInput(prompt)));
      input.end();
      const q = query({ prompt: input.stream(), options });
      this.setQuery(q);
      this.stepQueries.set(step.id, q);

      // Watchdog: a hung query must not block the whole batch. After the cap,
      // interrupt it and treat the step as timed-out.
      const watchdog = setTimeout(() => {
        timedOut = true;
        q.interrupt().catch(() => { /* best-effort */ });
      }, STEP_TIMEOUT_MS);

      let output = "";
      const metrics: StepMetricsAcc = { totalTokens: 0, toolUses: 0 };
      try {
        for await (const message of q) {
          // Stop the whole workflow, or this specific step, ends the loop.
          if (this.getPhase() !== "running" || this.killedSteps.has(step.id) || timedOut) break;
          const m = message as {
            type?: string;
            subtype?: string;
            message?: { content?: unknown };
            result?: string;
            usage?: { input_tokens?: number; output_tokens?: number };
          };
          if (m.type === "assistant") {
            const text = extractAssistantText(m.message?.content);
            if (text) {
              output += text;
              this.appendTranscript(transcriptFile, "assistant", text);
              this.emit({
                type: "workflow_step_output",
                sessionId: ctx.sessionId,
                workflowId: this.state.workflowId,
                stepId: step.id,
                delta: text,
              });
            }
          }
          if (m.type === "result" && m.subtype === "success" && m.result) {
            output = output || m.result;
          }
          foldStepMetrics(metrics, m);
        }
      } finally {
        clearTimeout(watchdog);
      }

      // This step was individually stopped: it's already marked killed.
      if (this.killedSteps.has(step.id)) return null;

      if (timedOut) {
        this.upsertStep({ id: step.id, status: "failed", error: `步骤超时(${STEP_TIMEOUT_MS / 60000} 分钟未完成)` });
        this.emitStep(ctx, step.id);
        return null;
      }

      if (this.getPhase() !== "running") {
        return output ? { id: step.id, output } : null;
      }

      this.upsertStep({
        id: step.id,
        status: "completed",
        detail: output.slice(0, 200),
        metrics: { ...metrics, durationMs: Date.now() - stepStart },
      });
      this.emitStep(ctx, step.id);
      return { id: step.id, output };
    } catch (err) {
      // A stopStep interrupt aborts the query → lands here; don't mark failed.
      if (this.killedSteps.has(step.id)) return null;
      this.upsertStep({
        id: step.id,
        status: "failed",
        error: timedOut
          ? `步骤超时(${STEP_TIMEOUT_MS / 60000} 分钟未完成)`
          : err instanceof Error ? err.message : String(err),
      });
      this.emitStep(ctx, step.id);
      return null;
    } finally {
      this.stepQueries.delete(step.id);
    }
  }

  /** Public read-only snapshot of the current run (for dashboard/status). */
  snapshot(): { workflowId: string; task: string; phase: string; steps: WorkflowStep[] } {
    return {
      workflowId: this.state.workflowId,
      task: this.state.task,
      phase: this.getPhase(),
      steps: this.state.steps.map((s) => ({ ...s })),
    };
  }

  /** Resolve the pending plan-approval gate with the client's decision. */
  respondToPlan(workflowId: string, decision: PlanDecision, feedback?: string): boolean {
    if (workflowId !== this.state.workflowId) return false;
    // There is exactly one pending approval at a time; resolve whichever is open.
    return this.resolveSoleApproval({ decision, feedback });
  }

  /** Cancel everything and return to idle. */
  async stop(): Promise<void> {
    this.approvals.cancelAll("Workflow stopped");
    await this.interruptAllSteps();
    // Tell the client to clear the workflow UI (reuses workflow_done wiring).
    if (this.ctx && this.state.workflowId) {
      this.recordHistory("stopped");
      this.emit({
        type: "workflow_done",
        sessionId: this.ctx.sessionId,
        workflowId: this.state.workflowId,
        summary: "⏹ 工作流已停止。",
      });
    }
    this.reset();
  }

  /**
   * Hard pause: immediately stop all running subagents (releasing resources),
   * reset interrupted steps to pending so resume re-runs them, and mark the
   * run paused. The active query loop breaks on the phase change.
   */
  async pause(): Promise<void> {
    if (this.getPhase() !== "running") return;
    this.phase = "paused";
    await this.interruptAllSteps();
    this.setQuery(undefined);
    // Reset any in-flight steps so resume re-runs them (hard-pause semantics).
    for (const step of this.state.steps) {
      if (step.status === "running") {
        step.status = "pending";
        step.metrics = undefined;
        step.taskId = undefined;
        if (this.ctx) this.emitStep(this.ctx, step.id);
      }
    }
    if (this.ctx) {
      this.emit({ type: "system", sessionId: this.ctx.sessionId, content: "⏸ 工作流已暂停。用 /workflow resume 继续。" });
    }
  }

  /**
   * Resume a paused workflow: continue the remaining/interrupted steps using the
   * same per-step orchestration as a fresh run (no Task subagents). Completed
   * steps are not re-run; their saved details seed the prior-results context.
   */
  async resume(): Promise<void> {
    if (this.getPhase() !== "paused" || !this.ctx) return;
    const ctx = this.ctx;
    this.phase = "running";

    const plan = this.state.plan;
    if (!plan) {
      // No plan to resume from — nothing to do but close out.
      this.recordHistory("completed");
      this.emit({ type: "workflow_done", sessionId: ctx.sessionId, workflowId: this.state.workflowId, summary: "工作流执行完成。" });
      this.finish("done");
      return;
    }

    // Seed prior outputs from already-completed steps so dependents have context.
    const outputs = new Map<string, string>();
    for (const s of this.state.steps) {
      if (s.status === "completed" && s.detail) outputs.set(s.id, s.detail);
    }

    let finished: boolean;
    try {
      finished = await this.runBatches(ctx, this.state.task, plan, outputs);
    } catch (err) {
      this.recordHistory("failed");
      this.finish("failed");
      this.emit({ type: "error", message: `工作流恢复失败: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    if (!finished) return; // paused/stopped again

    this.emitDone(ctx, plan, outputs);
  }

  // ── helpers ──

  /**
   * ConversationId for this workflow's PLANNING queries. Isolated from the
   * parent chat session so planning never resumes or pollutes the user's
   * conversation transcript. Stable across re-plan (modify) cycles so the model
   * can refine its own prior plan.
   */
  private planConversationId(): string {
    return `workflow:${this.state.workflowId}:plan`;
  }

  /**
   * ConversationId for a single step's query. Unique per (workflow, step) so
   * (a) the parent chat session is never touched, and (b) steps running in
   * parallel within a batch each get their own SDK session instead of racing on
   * one shared transcript. Prior-step results are passed via the prompt, so
   * steps don't need shared SDK context.
   */
  private stepConversationId(stepId: string): string {
    return `workflow:${this.state.workflowId}:${stepId}`;
  }

  /** Interrupt every in-flight step query (whole-workflow stop/pause). */
  private async interruptAllSteps(): Promise<void> {
    const handles = [...this.stepQueries.values()];
    // Fall back to the single held handle if no per-step handles are tracked
    // (e.g. interrupted during the planning query).
    if (handles.length === 0 && this.query) handles.push(this.query);
    await Promise.all(
      handles.map((h) => h.interrupt().catch(() => { /* best-effort */ })),
    );
    this.stepQueries.clear();
  }

  /** Append one entry to a step's transcript file (fire-and-forget). */
  private appendTranscript(file: string, role: string, content: string): void {
    appendFile(
      file,
      JSON.stringify({ type: role, message: { role, content }, timestamp: Date.now() }) + "\n",
    ).catch((err) => console.error("[workflow] transcript append failed:", err));
  }

  /** Read a step's transcript and broadcast it (inspect drill-down). */
  async inspectStep(stepId: string): Promise<void> {
    if (!this.ctx) return;
    const file = this.stepTranscriptFile.get(stepId);
    let messages: { role: string; content: string; timestamp: number }[] = [];
    if (file) {
      try {
        const raw = await readFile(file, "utf-8");
        messages = raw
          .split("\n")
          .filter(Boolean)
          .map((line) => {
            try {
              const entry = JSON.parse(line) as {
                type?: string;
                message?: { role?: string; content?: unknown };
                timestamp?: string | number;
              };
              const role = entry.message?.role ?? entry.type ?? "system";
              const content = extractAssistantText(entry.message?.content);
              const ts = typeof entry.timestamp === "number" ? entry.timestamp : Date.parse(String(entry.timestamp)) || Date.now();
              return content ? { role, content, timestamp: ts } : null;
            } catch {
              return null;
            }
          })
          .filter((x): x is { role: string; content: string; timestamp: number } => !!x);
      } catch (err) {
        console.error(`[workflow] inspect read failed for ${stepId}:`, err);
      }
    }
    this.emit({
      type: "workflow_step_transcript",
      sessionId: this.ctx.sessionId,
      workflowId: this.state.workflowId,
      stepId,
      messages,
    });
  }

  /** Stop a single running step's query (leaves the other steps running). */
  async stopStep(stepId: string): Promise<void> {
    const step = this.state.steps.find((s) => s.id === stepId);
    if (!step || step.status !== "running") return;

    // Mark killed first so runStep's loop/catch treats the abort as intentional.
    this.killedSteps.add(stepId);
    const q = this.stepQueries.get(stepId);
    if (q) {
      try {
        await q.interrupt();
      } catch (err) {
        console.error(`[workflow] stopStep interrupt failed for ${stepId}:`, err);
      }
    }
    if (this.ctx) {
      this.upsertStep({ id: stepId, status: "killed" });
      this.emitStep(this.ctx, stepId);
    }
  }

  /** Resolve the single in-flight approval request (we only ever have one). */
  private resolveSoleApproval(res: PlanApprovalResponse): boolean {
    // PendingRequests is keyed by requestId; we don't expose it to the client
    // (the client keys by workflowId). Since there is at most one pending
    // approval per workflow, cancel-and-resolve via a tracked id.
    if (this.pendingApprovalId) {
      return this.approvals.respond(this.pendingApprovalId, res);
    }
    return false;
  }

  private pendingApprovalId?: string;
  private planApproved = false;
  private cancelled = false;
  private startTime = 0;
  private modifiedDuringApproval = false;
  /** Maps stepId → the step's transcript file path (written by runStep). */
  private stepTranscriptFile = new Map<string, string>();
  /** Maps stepId → the running query handle, so a single step can be stopped. */
  private stepQueries = new Map<string, QueryHandle>();
  /** Steps the user explicitly stopped via stopStep (so runStep ends them as killed). */
  private killedSteps = new Set<string>();

  /** Merge a partial step into state.steps by id (create if absent). */
  private upsertStep(patch: Partial<WorkflowStep> & { id: string }): void {
    const idx = this.state.steps.findIndex((s) => s.id === patch.id);
    if (idx >= 0) {
      this.state.steps[idx] = { ...this.state.steps[idx], ...patch };
    } else {
      this.state.steps.push({
        title: patch.title ?? patch.id,
        status: patch.status ?? "pending",
        ...patch,
      });
    }
  }

  /** Broadcast the current state of a step. */
  private emitStep(ctx: FeatureContext, stepId: string): void {
    const step = this.state.steps.find((s) => s.id === stepId);
    if (!step) return;
    this.emit({
      type: "workflow_step",
      sessionId: ctx.sessionId,
      workflowId: this.state.workflowId,
      step,
    });
  }

  /** Record a finished workflow run to history (for the dashboard). */
  private recordHistory(outcome: "completed" | "stopped" | "failed" | "cancelled"): void {
    if (!this.ctx || !this.startTime) return;
    const totalTokens = this.state.steps.reduce((s, step) => s + (step.metrics?.totalTokens ?? 0), 0);
    recordWorkflow(this.ctx.sessionId, {
      workflowId: this.state.workflowId,
      task: this.state.task,
      outcome,
      modifiedDuringApproval: this.modifiedDuringApproval,
      stepCount: this.state.steps.length,
      totalTokens,
      durationMs: Date.now() - this.startTime,
    });
    this.startTime = 0; // avoid double-recording
  }
}
