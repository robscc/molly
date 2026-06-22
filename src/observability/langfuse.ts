import { Langfuse } from "langfuse";
import type { LangfuseSpanClient } from "langfuse";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Config } from "../config.js";

type LangfuseConfig = Config["langfuse"];

let langfuseClient: Langfuse | null = null;

function getLangfuse(cfg: LangfuseConfig): Langfuse | null {
  if (langfuseClient) return langfuseClient;
  // Config comes solely from .molly/settings.json (Config.langfuse); no env fallback.
  if (!cfg?.enabled || !cfg.publicKey || !cfg.secretKey) {
    return null;
  }
  langfuseClient = new Langfuse({
    publicKey: cfg.publicKey,
    secretKey: cfg.secretKey,
    ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}),
  });
  return langfuseClient;
}

export type ObserveMetadata = {
  sessionId: string;
  conversationId: string;
  agentName: string;
  prompt: string;
};

export async function* withLangfuse(
  conversation: AsyncGenerator<SDKMessage, void>,
  metadata: ObserveMetadata,
  langfuseConfig: LangfuseConfig,
): AsyncGenerator<SDKMessage, void> {
  const langfuse = getLangfuse(langfuseConfig);
  if (!langfuse) {
    yield* conversation;
    return;
  }

  const trace = langfuse.trace({
    name: "molly-query",
    sessionId: metadata.sessionId,
    metadata: {
      conversationId: metadata.conversationId,
      agentName: metadata.agentName,
    },
    input: metadata.prompt,
  });

  const startTime = Date.now();
  // tool_use.id → span, closed when matching tool_result arrives
  const toolSpans = new Map<string, LangfuseSpanClient>();
  let turnIndex = 0;

  try {
    for await (const message of conversation) {
      if (message.type === "assistant") {
        const msg = message.message;
        const content = Array.isArray(msg.content) ? msg.content : [];

        const thinkingParts: string[] = [];
        const textParts: string[] = [];

        for (const block of content) {
          if (block.type === "thinking") {
            thinkingParts.push(block.thinking);
          } else if (block.type === "text") {
            textParts.push(block.text);
          } else if (block.type === "tool_use") {
            const span = trace.span({
              name: block.name,
              input: block.input,
              startTime: new Date(),
              metadata: { tool_use_id: block.id },
            });
            toolSpans.set(block.id, span);
          }
        }

        trace.generation({
          name: `turn-${turnIndex++}`,
          model: msg.model,
          usage: {
            input: msg.usage?.input_tokens,
            output: msg.usage?.output_tokens,
          },
          output: textParts.join("") || undefined,
          metadata: thinkingParts.length > 0
            ? { thinking: thinkingParts.join("") }
            : undefined,
        });
      }

      if (message.type === "user") {
        const content = message.message.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (
              block.type === "tool_result" &&
              toolSpans.has(block.tool_use_id)
            ) {
              const span = toolSpans.get(block.tool_use_id)!;
              span.end({
                output: block.content,
                metadata: block.is_error ? { error: true } : undefined,
              });
              toolSpans.delete(block.tool_use_id);
            }
          }
        }
      }

      if (message.type === "result" && message.subtype === "success") {
        trace.update({
          output: message.result,
          metadata: {
            durationMs: Date.now() - startTime,
            numTurns: message.num_turns,
            totalCostUsd: message.total_cost_usd,
          },
        });
      }

      yield message;
    }
  } finally {
    // Close any unmatched tool spans (e.g. query interrupted mid-turn).
    for (const span of toolSpans.values()) {
      span.end({ metadata: { aborted: true } });
    }
    await langfuse.flushAsync();
  }
}

export async function shutdownLangfuse(): Promise<void> {
  if (langfuseClient) {
    await langfuseClient.shutdownAsync();
  }
}
