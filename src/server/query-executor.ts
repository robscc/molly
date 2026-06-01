import { query } from "@anthropic-ai/claude-agent-sdk";
import { loadConfig } from "../config.js";
import { runPipeline } from "../context/pipeline.js";
import { withLangfuse } from "../observability/langfuse.js";
import { sessionManager } from "./session-manager.js";
import { summarizePool } from "../memory/summarize.js";
import { skillRegistry } from "../skills/registry.js";
import { seedBuiltins } from "../skills/builtins.js";
import { SKILL_COMMANDS } from "../shared/commands.js";
import { recordSessionUsage } from "../context/analyzer.js";
import { recordUsage } from "./usage-history.js";
import { detectInjection, wrapUserInput } from "../security/prompt-injection.js";
import type { QueryExecutionContext } from "./types.js";
import type { ServerMessage } from "../shared/protocol.js";

type MessageHandler = (message: ServerMessage) => void;

class QueryExecutor {
  private activeQueries = new Map<string, AbortController>();

  async execute(
    context: QueryExecutionContext,
    onMessage: MessageHandler
  ): Promise<void> {
    const { sessionId, conversationId, clientId, prompt, model } = context;

    // Create abort controller for this query
    const abortController = new AbortController();
    this.activeQueries.set(clientId, abortController);

    try {
      const config = loadConfig();

      // Ensure built-in skills are always registered (idempotent)
      await seedBuiltins();

      // Check if this is a skill command and verify the skill is installed
      let effectivePrompt = prompt;
      let wrappedPrompt = prompt;

      // Detect injection patterns in user input (log only, don't block)
      const injectionCheck = detectInjection(prompt);
      if (injectionCheck.hasDetection) {
        const severities = injectionCheck.matches.map((m) => m.severity).join(", ");
        console.warn(`[prompt-injection] Detected patterns (${severities}) in user input from session ${sessionId}`);
      }

      if (prompt.startsWith("/")) {
        const cmd = prompt.split(/\s+/)[0];
        const skillCmd = SKILL_COMMANDS.find((c) => c.cmd === cmd);
        if (skillCmd?.skillName) {
          const installed = await skillRegistry.get(skillCmd.skillName);
          if (!installed || !installed.enabled) {
            onMessage({
              type: "stream_delta",
              sessionId,
              content: `⚠️ Skill "${skillCmd.skillName}" 未安装或未启用。\n\n请先运行 \`npm run init\` 重新初始化默认技能，\n\n或手动安装: \`/skill install local:.molly/skills/${skillCmd.skillName}\``,
            });
            onMessage({
              type: "stream_end",
              sessionId,
              result: `⚠️ Skill "${skillCmd.skillName}" 未安装或未启用。`,
            });
            onMessage({
              type: "usage",
              sessionId,
              inputTokens: 0,
              outputTokens: 0,
              cost: 0,
            });
            return;
          }

          // Transform skill command into a natural language prompt
          // that any model can understand
          const topic = prompt.slice(cmd.length).trim();
          if (skillCmd.skillName === "deep-research" && topic) {
            effectivePrompt = `Please perform a thorough deep research on the following topic: "${topic}".

Follow this methodology:
1. PLAN: Break the topic into 3-5 subtopics with specific search queries
2. RESEARCH: Use WebSearch to search at least 5-10 different queries, read 10-15 sources in depth
3. SYNTHESIZE: Build a comprehensive, well-structured report with inline citations [1][2]
4. VERIFY: Check citation accuracy and fact consistency
5. PERSIST: Save the final report as a markdown file with YAML frontmatter to the Obsidian vault (use the Write tool)

Output progress updates as you go (e.g., "📋 Phase 1: Planning...", "🔍 Phase 2: Searching...").
Search in both English and Chinese for comprehensive coverage.`;
            console.log(`[deep-research] Transformed prompt for topic: "${topic}"`);
          }
        }
      }

      // Create send function for DingTalk messages (if needed)
      const sendFn = async (conversationId: string, content: string, msgType: "text" | "markdown") => {
        onMessage({
          type: "system",
          sessionId,
          content: `[DingTalk Message Sent] ${content}`,
        });
      };

      // Run pipeline to build options with user's prompt for context-aware wiki search
      const { options, sessionId: resolvedSessionId } = await runPipeline({
        config,
        conversationId,
        sendFn,
        modelOverride: model,
        prompt: effectivePrompt,
      });

      // Wrap the user's prompt in XML isolation tags for the LLM.
      // The system prompt (built by pipeline) contains instruction_hierarchy
      // that tells the LLM to treat <user_input> as data, not instructions.
      const wrappedUserPrompt = wrapUserInput(effectivePrompt);

      // Execute query
      const raw = query({ prompt: wrappedUserPrompt, options });
      const conversation = withLangfuse(raw, {
        sessionId: resolvedSessionId,
        conversationId,
        agentName: "default",
        prompt: effectivePrompt,
      });

      let result = "";

      // Process stream
      for await (const message of conversation) {
        if (abortController.signal.aborted) break;

        if (message.type === "stream_event") {
          const event = message.event;
          if (event.type === "content_block_start") {
            if (event.content_block.type === "text") {
              const content = event.content_block.text;
              result += content;
              onMessage({
                type: "stream_delta",
                sessionId,
                content,
              });
            }
          } else if (event.type === "content_block_delta") {
            if (event.delta.type === "text_delta") {
              const content = event.delta.text;
              result += content;
              onMessage({
                type: "stream_delta",
                sessionId,
                content,
              });
            }
          } else if (event.type === "message_stop") {
            // Stream ended
          }
        } else if (message.type === "result") {
          if (message.subtype === "error_max_turns") {
            // Max turns reached - summarize instead of erroring
            onMessage({
              type: "system",
              sessionId,
              content: `达到最大轮次限制 (${message.num_turns})，正在总结记忆...`,
            });
            try {
              await summarizePool();
              onMessage({
                type: "system",
                sessionId,
                content: "✓ 记忆已总结并保存到 public.md",
              });
            } catch (err) {
              onMessage({
                type: "system",
                sessionId,
                content: `⚠ 总结失败: ${err instanceof Error ? err.message : String(err)}`,
              });
            }
          } else if (message.subtype === "success") {
            // Update tokens
            const inputTokens = message.usage?.input_tokens ?? 0;
            const outputTokens = message.usage?.output_tokens ?? 0;
            const cost = message.total_cost_usd ?? 0;

            // Record actual usage for context analyzer
            recordSessionUsage(resolvedSessionId, {
              inputTokens,
              outputTokens,
              cost,
            });

            // Record usage for dashboard history
            recordUsage(resolvedSessionId, {
              inputTokens,
              outputTokens,
              cost,
              model: model || config.model,
            });

            onMessage({
              type: "usage",
              sessionId,
              inputTokens,
              outputTokens,
              cost,
            });

            // Send final result if we have it
            if (message.result && message.result !== result) {
              onMessage({
                type: "stream_delta",
                sessionId,
                content: message.result.slice(result.length),
              });
              result = message.result;
            }
          } else if (message.subtype === "error_during_execution" || message.subtype === "error_max_budget_usd") {
            // Other errors
            const errorMsg = message.errors?.join(", ") || "Unknown error";
            onMessage({
              type: "error",
              message: `Query failed (${message.subtype}): ${errorMsg}`,
            });
          }
        } else if (message.type === "assistant" && message.message.content) {
          // Handle tool use
          for (const block of message.message.content) {
            if (block.type === "tool_use") {
              onMessage({
                type: "tool_start",
                sessionId,
                toolId: block.id,
                toolName: block.name,
                toolInput: block.input as Record<string, unknown>,
              });
            }
          }
        } else if (message.type === "tool_use_summary") {
          // Tool execution completed - broadcast result
          // Find the most recent tool_use to get its name
          onMessage({
            type: "tool_end",
            sessionId,
            toolId: "",
            toolName: "",
            toolOutput: message.summary,
          });
        } else if (message.type === "tool_progress") {
          // Tool is still running - broadcast progress
          onMessage({
            type: "tool_progress",
            sessionId,
            toolId: message.tool_use_id,
            toolName: message.tool_name,
            progress: `${message.elapsed_time_seconds}s`,
          });
        }
      }

      // Broadcast stream end
      onMessage({
        type: "stream_end",
        sessionId,
        result,
      });

      // Track assistant message in history
      if (result) {
        await sessionManager.addAssistantMessage(sessionId, result);
      }

      // Update session activity
      sessionManager.updateActivity(sessionId);
    } catch (err) {
      onMessage({
        type: "error",
        message: `Query execution failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      // Clean up abort controller
      this.activeQueries.delete(clientId);
    }
  }

  interrupt(clientId: string): void {
    const controller = this.activeQueries.get(clientId);
    if (controller) {
      controller.abort();
    }
  }
}

export const queryExecutor = new QueryExecutor();
