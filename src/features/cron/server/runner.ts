/**
 * Cron runner — headless agent execution for one scheduled firing.
 *
 * Runs the job's prompt through the SAME context-assembly pipeline as an
 * interactive turn, but with `profile: "cron"` so it gets an independent
 * context + the cron hook scheme (see ./hooks.ts). No WebSocket client is
 * attached; the result is captured into the cron run log instead of streamed.
 *
 * Context modes:
 *   - fresh      → new conversation per firing: `__cron:<jobId>:<runId>__`
 *                  (no SDK transcript to resume → clean each time)
 *   - persistent → stable conversation: `__cron:<jobId>__`
 *                  (build-options resumes the SDK transcript → accumulates)
 */
import { randomUUID } from "node:crypto";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { loadConfig } from "../../../config.js";
import { runPipeline } from "../../../context/pipeline.js";
import { InputStream, userInput } from "../../../server/interaction/input-stream.js";
import { recordUsage } from "../../../server/usage-history.js";
import { wrapUserInput } from "../../../security/prompt-injection.js";
import { CRON_SESSION_PREFIX, type CronJob, type CronRun, type CronUsage } from "../protocol.js";
import { appendRun, updateRun, updateJob } from "./store.js";

function conversationIdFor(job: CronJob, runId: string): string {
  return job.contextMode === "persistent"
    ? `${CRON_SESSION_PREFIX}${job.id}__`
    : `${CRON_SESSION_PREFIX}${job.id}:${runId}__`;
}

/**
 * Execute one firing of a cron job. Always resolves (never throws) — failures
 * are recorded on the run as status "error" so the scheduler callback is safe.
 */
export async function runCronJob(job: CronJob): Promise<CronRun> {
  const config = loadConfig();
  const runId = randomUUID();
  const conversationId = conversationIdFor(job, runId);
  const startedAt = Date.now();

  const run: CronRun = {
    id: runId,
    jobId: job.id,
    jobName: job.name,
    conversationId,
    startedAt,
    status: "running",
  };
  await appendRun(config.dataDir, run).catch(() => {});

  const finish = async (patch: Partial<CronRun>): Promise<CronRun> => {
    const finishedAt = Date.now();
    const merged: CronRun = { ...run, ...patch, finishedAt, durationMs: finishedAt - startedAt };
    await updateRun(config.dataDir, runId, {
      finishedAt: merged.finishedAt,
      durationMs: merged.durationMs,
      status: merged.status,
      ...(merged.output !== undefined ? { output: merged.output } : {}),
      ...(merged.error !== undefined ? { error: merged.error } : {}),
      ...(merged.usage !== undefined ? { usage: merged.usage } : {}),
    }).catch(() => {});
    await updateJob(config.dataDir, job.id, {
      lastRunAt: startedAt,
      lastStatus: merged.status,
    }).catch(() => {});
    return merged;
  };

  try {
    const { options, sessionId } = await runPipeline({
      config,
      conversationId,
      sendFn: async () => {}, // headless: no DingTalk relay
      prompt: job.prompt,
      cwd: process.cwd(),
      profile: "cron",
      ...(job.model ? { modelOverride: job.model } : {}),
    });

    const input = new InputStream();
    input.push(userInput(wrapUserInput(job.prompt)));
    input.end();

    const raw = query({ prompt: input.stream(), options });

    let result = "";
    let usage: CronUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    };
    let errored: string | null = null;

    for await (const message of raw) {
      if (message.type === "stream_event") {
        const event = message.event;
        if (event.type === "content_block_start" && event.content_block.type === "text") {
          result += event.content_block.text;
        } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          result += event.delta.text;
        }
      } else if (message.type === "result") {
        if (message.subtype === "success") {
          const u = message.usage;
          usage = {
            inputTokens: u?.input_tokens ?? 0,
            outputTokens: u?.output_tokens ?? 0,
            cacheCreationTokens: u?.cache_creation_input_tokens ?? 0,
            cacheReadTokens: u?.cache_read_input_tokens ?? 0,
          };
          if (message.result) result = message.result;
        } else {
          const errs =
            "errors" in message && message.errors?.length
              ? message.errors.join(", ")
              : message.subtype;
          errored = `Query failed (${message.subtype}): ${errs}`;
        }
      }
    }

    // Record token usage so the dashboard token charts include cron runs.
    recordUsage(sessionId, { ...usage, model: job.model || config.model });

    if (errored) {
      return await finish({ status: "error", error: errored, usage, output: result || undefined });
    }
    return await finish({ status: "success", output: result, usage });
  } catch (err) {
    return await finish({
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
