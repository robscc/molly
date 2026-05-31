import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod/v4";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type SendMessageFn = (
  conversationId: string,
  content: string,
  msgType: "text" | "markdown",
) => Promise<void>;

export function createSendMessageTool(sendFn: SendMessageFn) {
  return tool(
    "dingtalk_send_message",
    "Send a message to a DingTalk conversation or user.",
    {
      conversationId: z
        .string()
        .describe("The conversation or chat ID to send to"),
      content: z.string().describe("The message text content"),
      msgType: z
        .enum(["text", "markdown"])
        .default("text")
        .describe("Message format"),
    },
    async (args): Promise<CallToolResult> => {
      await sendFn(args.conversationId, args.content, args.msgType);
      return { content: [{ type: "text", text: "Message sent successfully" }] };
    },
    { annotations: { readOnlyHint: false, openWorldHint: true } },
  );
}
