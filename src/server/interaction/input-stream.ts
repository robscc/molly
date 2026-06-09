import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

/**
 * Build an SDK user message for streaming input.
 * `parent_tool_use_id` is null for top-level user turns.
 */
export function userInput(text: string): SDKUserMessage {
  return {
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  };
}

/**
 * A pushable async input stream for the SDK's streaming-input mode.
 *
 * `query({ prompt })` accepts an `AsyncIterable<SDKUserMessage>`. Streaming
 * input (vs. a plain string) is required for the control methods on the
 * returned `Query` (interrupt / setPermissionMode / backgroundTasks /
 * getContextUsage) to work — see sdk.d.ts.
 *
 * Usage:
 *   const input = new InputStream();
 *   input.push(userInput(prompt));   // first turn
 *   const q = query({ prompt: input.stream(), options });
 *   // later, to feed another turn: input.push(userInput("continue"));
 *   // when done sending input: input.end();
 *
 * For a one-shot query, push a single message and call end().
 */
export class InputStream {
  private queue: SDKUserMessage[] = [];
  private resolvers: ((result: IteratorResult<SDKUserMessage>) => void)[] = [];
  private ended = false;

  /** Push a user message into the stream. */
  push(message: SDKUserMessage): void {
    if (this.ended) return;
    const resolver = this.resolvers.shift();
    if (resolver) {
      resolver({ value: message, done: false });
    } else {
      this.queue.push(message);
    }
  }

  /** Signal no more input will be pushed; lets the consumer's loop finish. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    // Drain any awaiting consumers with done:true.
    for (const resolver of this.resolvers) {
      resolver({ value: undefined as never, done: true });
    }
    this.resolvers = [];
  }

  /** The AsyncIterable to hand to query({ prompt }). */
  stream(): AsyncIterable<SDKUserMessage> {
    const self = this;
    return {
      [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
        return {
          next(): Promise<IteratorResult<SDKUserMessage>> {
            const queued = self.queue.shift();
            if (queued) {
              return Promise.resolve({ value: queued, done: false });
            }
            if (self.ended) {
              return Promise.resolve({ value: undefined as never, done: true });
            }
            return new Promise((resolve) => self.resolvers.push(resolve));
          },
        };
      },
    };
  }
}
