/**
 * DingTalk Bot - Stream mode with AI Card support
 */

import {
  DWClient,
  EventAck,
  TOPIC_ROBOT,
  type DWClientDownStream,
  type RobotTextMessage,
} from "dingtalk-stream";
import axios from "axios";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { loadConfig } from "./config.js";
import { runPipeline } from "./context/pipeline.js";
import { withLangfuse } from "./observability/langfuse.js";
import type { SendMessageFn } from "./tools/dingtalk-message.js";
import { detectInjection, wrapUserInput } from "./security/prompt-injection.js";
import { InputStream, userInput } from "./server/interaction/input-stream.js";
import {
  createAICard,
  type AICardInstance,
} from "./tools/dingtalk-card.js";
import {
  addThinkingEmoji,
  removeThinkingEmoji,
  switchEmoji,
  resolveToolEmoji,
} from "./tools/emoji-reaction.js";
import { DINGTALK_CARD_TEMPLATE } from "./tools/card-template.js";

const config = loadConfig();
const processedMessages = new Set<string>();

// ─── Fallback: reply via DingTalk webhook ────────────────────────────

async function replyViaDingTalk(
  sessionWebhook: string,
  content: string,
  msgType: "text" | "markdown" = "text",
) {
  const body =
    msgType === "markdown"
      ? { msgtype: "markdown", markdown: { title: "Molly", text: content } }
      : { msgtype: "text", text: { content } };

  try {
    await axios.post(sessionWebhook, body);
  } catch (err) {
    console.error("[replyViaDingTalk] Failed to send message:", err);
  }
}

// ─── Format tool execution for display ───────────────────────────────

function formatToolBlock(
  toolName: string,
  input: unknown,
  output?: string
): string {
  let result = `**${toolName}**`;
  if (input && typeof input === "object") {
    const inputStr = JSON.stringify(input, null, 2);
    if (inputStr.length > 500) {
      result += `\n\`\`\`json\n${inputStr.slice(0, 500)}...\n\`\`\``;
    } else {
      result += `\n\`\`\`json\n${inputStr}\n\`\`\``;
    }
  }
  if (output) {
    const truncated = output.length > 1000 ? output.slice(0, 1000) + "..." : output;
    result += `\n\`\`\`\n${truncated}\n\`\`\``;
  }
  return result;
}

// ─── Message Handler ─────────────────────────────────────────────────

async function handleRobotMessage(msg: DWClientDownStream) {
  const data: RobotTextMessage = JSON.parse(msg.data);

  if (processedMessages.has(data.msgId)) return;
  processedMessages.add(data.msgId);
  if (processedMessages.size > 1000) {
    const first = processedMessages.values().next().value!;
    processedMessages.delete(first);
  }

  const text = data.text?.content?.trim();
  if (!text) return;

  console.log(`[${data.senderNick}] ${text}`);

  // Detect injection patterns
  const injectionCheck = detectInjection(text);
  if (injectionCheck.hasDetection) {
    const severities = injectionCheck.matches.map((m) => m.severity).join(", ");
    console.warn(`[prompt-injection] DingTalk user ${data.senderStaffId} input contains patterns: ${severities}`);
  }

  const robotCode = data.robotCode ?? config.dingtalkAppKey;
  const startTime = Date.now();

  // Add thinking emoji
  await addThinkingEmoji(
    config.dingtalkAppKey,
    config.dingtalkAppSecret,
    robotCode,
    data.msgId,
    data.conversationId,
  );

  // Create AI Card if configured
  const useAICard = !!config.dingtalkCardTemplateId;
  let card: AICardInstance | null = null;

  if (useAICard) {
    try {
      // Truncate quote content for display
      const quoteContent = text.length > 100 ? text.slice(0, 100) + "..." : text;

      card = await createAICard(
        config.dingtalkAppKey,
        config.dingtalkAppSecret,
        config.dingtalkCardTemplateId!,
        data.conversationId,
        {
          quoteContent,
          statusLine: `⏳ 思考中...`,
        }
      );

      if (card) {
        console.log(`[AICard] Created: ${card.outTrackId}`);
      }
    } catch (err) {
      console.error("[AICard] Failed to create, falling back to webhook:", err);
      card = null;
    }
  }

  // sendFn for pipeline
  const sendFn: SendMessageFn = async (_conversationId, content, msgType) => {
    if (card) {
      await card.updateAnswer(content);
    } else {
      await replyViaDingTalk(data.sessionWebhook, content, msgType);
    }
  };

  const { options, sessionId } = await runPipeline({
    config,
    conversationId: data.conversationId,
    sendFn,
    prompt: text,
  });

  const wrappedUserPrompt = wrapUserInput(text);
  // Streaming-input mode (AsyncIterable, not a string) so the returned Query
  // exposes control methods (interrupt/getContextUsage). One-shot: push + end.
  const input = new InputStream();
  input.push(userInput(wrappedUserPrompt));
  input.end();
  const raw = query({ prompt: input.stream(), options });
  const conversation = withLangfuse(raw, {
    sessionId,
    conversationId: data.conversationId,
    agentName: "default",
    prompt: text,
  }, config.langfuse);

  // ─── Process streaming response ────────────────────────────────────

  let accumulatedText = "";
  let currentEmoji = "🤔思考中";
  const toolCalls = new Map<string, { name: string; input: unknown }>();

  try {
    for await (const message of conversation) {
      // Assistant messages
      if (message.type === "assistant" && "message" in message) {
        const content = message.message?.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === "text" && block.text) {
              accumulatedText += block.text;

              // Stream to card
              if (card) {
                await card.updateAnswer(accumulatedText);
              }
            } else if (block.type === "tool_use") {
              toolCalls.set(block.id, {
                name: block.name,
                input: block.input,
              });
              console.log(`[tool_use] ${block.name}`);

              // Switch emoji based on tool type
              const newEmoji = resolveToolEmoji(block.name);
              if (newEmoji !== currentEmoji) {
                await switchEmoji(
                  config.dingtalkAppKey,
                  config.dingtalkAppSecret,
                  robotCode,
                  data.msgId,
                  data.conversationId,
                  currentEmoji,
                  newEmoji,
                );
                currentEmoji = newEmoji;
              }

              // Add tool block to card
              if (card) {
                await card.appendToolBlock(
                  formatToolBlock(block.name, block.input)
                );
              }
            }
          }
        }
      }

      // Tool progress
      if (message.type === "tool_progress") {
        const elapsed = message.elapsed_time_seconds;
        if (elapsed > 0 && elapsed % 5 === 0) {
          console.log(`[tool_progress] ${message.tool_name}: ${elapsed}s`);
        }
      }

      // Tool result - append output to last tool block
      if (message.type === "user" && message.tool_use_result) {
        const result = message.tool_use_result as {
          tool_use_id?: string;
          content?: string | Array<{ type: string; text?: string }>;
        };

        if (result.tool_use_id) {
          const toolCall = toolCalls.get(result.tool_use_id);
          if (toolCall) {
            let output = "";
            if (typeof result.content === "string") {
              output = result.content;
            } else if (Array.isArray(result.content)) {
              output = result.content
                .filter((b) => b.type === "text")
                .map((b) => b.text || "")
                .join("\n");
            }

            console.log(`[tool_result] ${toolCall.name}: ${output.slice(0, 100)}...`);

            // Append tool output as a new block (more visible)
            if (card && output) {
              const truncated = output.length > 800 ? output.slice(0, 800) + "..." : output;
              await card.appendToolBlock(
                `**${toolCall.name} 输出**\n\`\`\`\n${truncated}\n\`\`\``
              );
            }
          }
        }
      }

      // Tool summary
      if (message.type === "tool_use_summary") {
        console.log(`[tool_summary] ${message.summary}`);
      }

      // Final result
      if (message.type === "result") {
        const apiErrorStatus = (message as { api_error_status?: number | null }).api_error_status;
        const isError = (message as { is_error?: boolean }).is_error;

        if (message.subtype === "success" && !isError && !apiErrorStatus) {
          // Genuine success. Only overwrite if the result carries text;
          // otherwise keep whatever was accumulated from the stream.
          if (message.result) {
            accumulatedText = message.result;
          }
        } else {
          // Failure can arrive either as an error subtype OR as a "success"
          // subtype carrying is_error/api_error_status (e.g. the upstream API
          // returned HTTP 400 but the SDK still emitted a success-shaped
          // result). Surface it instead of finalizing an empty card.
          const detail =
            ("errors" in message && message.errors?.length
              ? message.errors.join("; ")
              : "") ||
            (apiErrorStatus ? `HTTP ${apiErrorStatus}` : "") ||
            ("result" in message && message.result ? (message.result as string) : "") ||
            "未知错误（模型未返回内容）";
          throw new Error(`模型请求失败 (${message.subtype}): ${detail}`);
        }
      }
    }

    // ─── Finalize ────────────────────────────────────────────────────

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

    // Guard against an empty response slipping through as a fake success.
    // If the stream produced no text and no error was thrown, the request
    // effectively failed silently — surface that instead of an empty card.
    if (!accumulatedText.trim()) {
      throw new Error("模型未返回任何内容（可能上游请求失败）");
    }

    if (card) {
      const statusLine = `✅ 完成 | 耗时 ${elapsed}s`;
      await card.finalize(accumulatedText, { statusLine });
      console.log(`[AICard] Finalized: ${card.outTrackId}`);
    } else {
      await replyViaDingTalk(data.sessionWebhook, accumulatedText, "markdown");
    }

    // Remove emoji
    await removeThinkingEmoji(
      config.dingtalkAppKey,
      config.dingtalkAppSecret,
      robotCode,
      data.msgId,
      data.conversationId,
    );

    console.log(`[Emoji] Response complete, elapsed=${elapsed}s`);
  } catch (err) {
    console.error("[handleRobotMessage] Error:", err);

    const errorMsg = err instanceof Error ? err.message : String(err);
    const errorText = `❌ 处理出错: ${errorMsg}`;

    // Surface the error to the user. The card API can itself fail (e.g. if the
    // card already entered a failed state), so always fall back to the webhook
    // so the error is never silently swallowed.
    let delivered = false;
    if (card) {
      try {
        await card.finalize(errorText);
        delivered = true;
      } catch (cardErr) {
        console.error("[handleRobotMessage] Card finalize failed:", cardErr);
      }
    }
    if (!delivered) {
      await replyViaDingTalk(data.sessionWebhook, errorText);
    }

    // Always clear the thinking emoji, even if reply delivery above threw.
    try {
      await removeThinkingEmoji(
        config.dingtalkAppKey,
        config.dingtalkAppSecret,
        robotCode,
        data.msgId,
        data.conversationId,
      );
    } catch (emojiErr) {
      console.error("[handleRobotMessage] Failed to remove emoji:", emojiErr);
    }
  }
}

// ─── DingTalk Stream Client ──────────────────────────────────────────

const client = new DWClient({
  clientId: config.dingtalkAppKey,
  clientSecret: config.dingtalkAppSecret,
});

client.registerCallbackListener(TOPIC_ROBOT, (msg) => {
  handleRobotMessage(msg).catch((err) => {
    console.error("Error handling message:", err);
  });
  return { status: EventAck.SUCCESS };
});

client.connect().then(() => {
  console.log("Molly bot connected to DingTalk stream");
  if (config.dingtalkCardTemplateId) {
    console.log(`AI Card enabled: template=${config.dingtalkCardTemplateId}`);
  } else {
    console.log("AI Card disabled: using webhook fallback");
  }
});
