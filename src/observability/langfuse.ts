import { Langfuse } from "langfuse";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

let langfuseClient: Langfuse | null = null;

function getLangfuse(): Langfuse | null {
  if (langfuseClient) return langfuseClient;
  if (!process.env.LANGFUSE_PUBLIC_KEY || !process.env.LANGFUSE_SECRET_KEY) {
    return null;
  }
  langfuseClient = new Langfuse({
    publicKey: process.env.LANGFUSE_PUBLIC_KEY,
    secretKey: process.env.LANGFUSE_SECRET_KEY,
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
): AsyncGenerator<SDKMessage, void> {
  const langfuse = getLangfuse();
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

  try {
    for await (const message of conversation) {
      if (message.type === "assistant") {
        const msg = message.message;
        trace.generation({
          name: "claude-response",
          model: msg.model,
          usage: {
            input: msg.usage?.input_tokens,
            output: msg.usage?.output_tokens,
          },
          output: msg.content,
        });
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
    await langfuse.flushAsync();
  }
}

export async function shutdownLangfuse(): Promise<void> {
  if (langfuseClient) {
    await langfuseClient.shutdownAsync();
  }
}
