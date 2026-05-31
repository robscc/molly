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

const config = loadConfig();
const processedMessages = new Set<string>();

async function replyViaDingTalk(
  sessionWebhook: string,
  content: string,
  msgType: "text" | "markdown" = "text",
) {
  const body =
    msgType === "markdown"
      ? { msgtype: "markdown", markdown: { title: "Molly", text: content } }
      : { msgtype: "text", text: { content } };

  await axios.post(sessionWebhook, body);
}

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

  const sendFn: SendMessageFn = async (_conversationId, content, msgType) => {
    await replyViaDingTalk(data.sessionWebhook, content, msgType);
  };

  const { options, sessionId } = await runPipeline({
    config,
    conversationId: data.conversationId,
    sendFn,
  });

  const raw = query({ prompt: text, options });
  const conversation = withLangfuse(raw, {
    sessionId,
    conversationId: data.conversationId,
    agentName: "default",
    prompt: text,
  });

  let resultText = "";
  for await (const message of conversation) {
    if (message.type === "result" && message.subtype === "success") {
      resultText = message.result;
    }
  }

  if (resultText) {
    await replyViaDingTalk(data.sessionWebhook, resultText);
  }
}

const client = new DWClient({
  clientId: config.dingtalkAppKey,
  clientSecret: config.dingtalkAppSecret,
});

client.registerAllEventListener((msg) => {
  if (msg.headers.topic === TOPIC_ROBOT) {
    handleRobotMessage(msg).catch((err) => {
      console.error("Error handling message:", err);
    });
  }
  return { status: EventAck.SUCCESS };
});

client.connect().then(() => {
  console.log("Molly bot connected to DingTalk stream");
});
