/**
 * DingTalk AI Card Service
 *
 * Implements streaming AI Card with blockList for structured content:
 * - Thinking blocks (type 1) - quote style
 * - Tool blocks (type 2) - quote style
 * - Answer blocks (type 0) - markdown
 * - Image blocks (type 3) - media
 *
 * Based on openclaw-channel-dingtalk card-service.ts
 */

import axios from "axios";
import { randomUUID } from "node:crypto";
import {
  DINGTALK_CARD_TEMPLATE,
  AICardStatus,
  BlockType,
  wrapProcessBlockMarkdown,
  STOP_ACTION_VISIBLE,
  STOP_ACTION_HIDDEN,
  type CardBlock,
  type AICardStatusType,
} from "./card-template.js";
import { createDraftStreamLoop } from "./draft-stream-loop.js";

const API_BASE = "https://api.dingtalk.com";

// ─── Access Token Management ─────────────────────────────────────────

let cachedToken: string | null = null;
let tokenExpiry = 0;

export async function getAccessToken(
  appKey: string,
  appSecret: string,
): Promise<string> {
  if (cachedToken && Date.now() < tokenExpiry) return cachedToken;

  const res = await axios.post(`${API_BASE}/v1.0/oauth2/accessToken`, {
    appKey,
    appSecret,
  });

  if (!res.data?.accessToken) {
    throw new Error("Failed to get DingTalk access token");
  }

  cachedToken = res.data.accessToken as string;
  // Refresh 5 minutes before expiry
  tokenExpiry = Date.now() + (res.data.expireIn - 300) * 1000;
  return cachedToken;
}

// ─── Card Instance ───────────────────────────────────────────────────

export interface AICardInstance {
  cardInstanceId: string;
  outTrackId: string;
  accessToken: string;
  conversationId: string;
  state: AICardStatusType;
  createdAt: number;
  lastUpdated: number;
  lastStreamedContent?: string;
  lastBlockListJson?: string;
  streamLifecycleOpened?: boolean;
  dapiUsage?: number;

  // Methods
  updateAnswer(text: string): Promise<void>;
  appendThinkingBlock(text: string): Promise<void>;
  appendToolBlock(text: string): Promise<void>;
  appendImageBlock(mediaId: string, text?: string): Promise<void>;
  flush(): Promise<void>;
  finalize(content: string, options?: { statusLine?: string }): Promise<void>;
  stop(content: string): Promise<void>;
}

// ─── Create AI Card ──────────────────────────────────────────────────

export async function createAICard(
  appKey: string,
  appSecret: string,
  cardTemplateId: string,
  conversationId: string,
  options?: {
    quoteContent?: string;
    statusLine?: string;
  }
): Promise<AICardInstance | null> {
  const template = DINGTALK_CARD_TEMPLATE;
  const cardInstanceId = `card_${randomUUID()}`;

  try {
    const accessToken = await getAccessToken(appKey, appSecret);
    const isGroup = conversationId.startsWith("cid");

    // Card parameters
    const cardParamMap: Record<string, unknown> = {
      config: JSON.stringify({ autoLayout: true, enableForward: true }),
      [template.streamingKey]: "",
      quoteContent: options?.quoteContent || "",
      flowStatus: AICardStatus.INPUTING, // Start in writing state
      hasAction: String(STOP_ACTION_VISIBLE),
      stop_action: String(STOP_ACTION_VISIBLE),
    };

    if (options?.statusLine) {
      cardParamMap.statusLine = options.statusLine;
    }

    // Create and deliver request body
    const createAndDeliverBody = {
      cardTemplateId: template.templateId,
      outTrackId: cardInstanceId,
      cardData: { cardParamMap },
      callbackType: "STREAM",
      imGroupOpenSpaceModel: { supportForward: true },
      imRobotOpenSpaceModel: { supportForward: true },
      openSpaceId: isGroup
        ? `dtv1.card//IM_GROUP.${conversationId}`
        : `dtv1.card//IM_ROBOT.${conversationId}`,
      userIdType: 1,
      imGroupOpenDeliverModel: isGroup
        ? { robotCode: appKey, extension: { dynamicSummary: "true" } }
        : undefined,
      imRobotOpenDeliverModel: !isGroup
        ? {
            spaceType: "IM_ROBOT",
            robotCode: appKey,
            extension: { dynamicSummary: "true" },
          }
        : undefined,
    };

    console.log(`[AICard] Creating card: ${cardInstanceId}`);

    const resp = await axios.post(
      `${API_BASE}/v1.0/card/instances/createAndDeliver`,
      createAndDeliverBody,
      {
        headers: {
          "x-acs-dingtalk-access-token": accessToken,
          "Content-Type": "application/json",
        },
      }
    );

    console.log(`[AICard] Card created successfully`);

    // Extract response data
    const responseData = resp.data as {
      result?: { outTrackId?: string; cardInstanceId?: string; processQueryKey?: string };
      outTrackId?: string;
      cardInstanceId?: string;
    };

    const outTrackId =
      responseData.result?.outTrackId ||
      responseData.outTrackId ||
      cardInstanceId;

    const resolvedCardInstanceId =
      responseData.result?.cardInstanceId ||
      responseData.cardInstanceId ||
      cardInstanceId;

    // Create card instance (methods will be attached by setupCardController)
    const card = {
      cardInstanceId: resolvedCardInstanceId,
      outTrackId,
      accessToken,
      conversationId,
      state: AICardStatus.INPUTING,
      createdAt: Date.now(),
      lastUpdated: Date.now(),
      dapiUsage: 1,
      streamLifecycleOpened: true,
    } as AICardInstance;

    // Kick card into streaming mode
    try {
      await putAICardStreamingField(card, template.streamingKey, "", false);
    } catch (err) {
      console.warn(`[AICard] Failed to kick streaming mode: ${err}`);
    }

    // Set up timeline and draft controller
    setupCardController(card, appKey, appSecret);

    return card;
  } catch (err) {
    console.error(`[AICard] Failed to create card:`, err);
    return null;
  }
}

// ─── Streaming API ───────────────────────────────────────────────────

async function putAICardStreamingField(
  card: AICardInstance,
  key: string,
  content: string,
  finished: boolean
): Promise<void> {
  const streamBody = {
    outTrackId: card.outTrackId,
    guid: randomUUID(),
    key,
    content,
    isFull: true,
    isFinalize: finished,
    isError: false,
  };

  await axios.put(`${API_BASE}/v1.0/card/streaming`, streamBody, {
    headers: {
      "x-acs-dingtalk-access-token": card.accessToken,
      "Content-Type": "application/json",
    },
  });

  card.lastUpdated = Date.now();
  card.dapiUsage = (card.dapiUsage || 0) + 1;
  card.streamLifecycleOpened = !finished;
}

// ─── Update Card Variables ───────────────────────────────────────────

async function updateCardVariables(
  card: AICardInstance,
  variables: Record<string, unknown>
): Promise<void> {
  await axios.put(
    `${API_BASE}/v1.0/card/instances`,
    {
      outTrackId: card.outTrackId,
      cardData: { cardParamMap: variables },
    },
    {
      headers: {
        "x-acs-dingtalk-access-token": card.accessToken,
        "Content-Type": "application/json",
      },
    }
  );

  card.lastUpdated = Date.now();
  card.dapiUsage = (card.dapiUsage || 0) + 1;
}

// ─── Card Controller ─────────────────────────────────────────────────

type TimelineEntry = {
  kind: "thinking" | "tool" | "answer" | "image";
  text: string;
  mediaId?: string;
};

function setupCardController(
  card: AICardInstance,
  appKey: string,
  appSecret: string
) {
  const template = DINGTALK_CARD_TEMPLATE;
  let stopped = false;
  let failed = false;

  // Timeline entries
  let timelineEntries: TimelineEntry[] = [];
  let activeAnswerIndex: number | null = null;

  // Draft stream loop for throttled blockList updates
  const blockListLoop = createDraftStreamLoop({
    throttleMs: 300,
    isStopped: () => stopped || failed,
    sendOrEditStreamMessage: async (blockListJson: string) => {
      try {
        await updateCardVariables(card, {
          [template.blockListKey]: blockListJson,
        });
        card.lastBlockListJson = blockListJson;
      } catch (err) {
        console.error(`[AICard] BlockList update failed:`, err);
        failed = true;
      }
    },
  });

  // Draft stream loop for throttled streaming content updates
  const contentLoop = createDraftStreamLoop({
    throttleMs: 100, // More frequent for real-time typing effect
    isStopped: () => stopped || failed,
    sendOrEditStreamMessage: async (content: string) => {
      try {
        await putAICardStreamingField(card, template.streamingKey, content, false);
        card.lastStreamedContent = content;
      } catch (err) {
        console.error(`[AICard] Content streaming failed:`, err);
      }
    },
  });

  // Render timeline as blockList JSON
  function renderTimelineAsBlocks(fallbackAnswer?: string): CardBlock[] {
    const entries = timelineEntries.map((e) => ({ ...e }));

    // Add fallback answer if no answer entries
    if (!entries.some((e) => e.kind === "answer" && e.text) && fallbackAnswer) {
      entries.push({ kind: "answer", text: fallbackAnswer });
    }

    const blocks: CardBlock[] = [];
    for (const entry of entries) {
      switch (entry.kind) {
        case "answer":
          if (entry.text?.trim()) {
            blocks.push({ type: BlockType.ANSWER, markdown: entry.text });
          }
          break;
        case "thinking":
          if (entry.text?.trim()) {
            blocks.push({
              type: BlockType.THINKING,
              markdown: wrapProcessBlockMarkdown(entry.text),
            });
          }
          break;
        case "tool":
          if (entry.text?.trim()) {
            blocks.push({
              type: BlockType.TOOL,
              markdown: wrapProcessBlockMarkdown(entry.text),
            });
          }
          break;
        case "image":
          if (entry.mediaId?.trim()) {
            blocks.push({
              type: BlockType.IMAGE,
              mediaId: entry.mediaId,
              text: entry.text,
            });
          }
          break;
      }
    }
    return blocks;
  }

  // Get rendered content (answer blocks only)
  function getRenderedContent(): string {
    return timelineEntries
      .filter((e) => e.kind === "answer" && e.text)
      .map((e) => e.text)
      .join("\n\n");
  }

  // Queue render update
  function queueRender() {
    const blocks = renderTimelineAsBlocks();
    const rendered = JSON.stringify(blocks);
    if (rendered !== card.lastBlockListJson) {
      blockListLoop.update(rendered);
    }
  }

  // Attach methods to card
  card.updateAnswer = async (text: string) => {
    if (stopped || failed) return;
    if (!text.trim()) return;

    // Stream to content for real-time typing effect
    contentLoop.update(text);

    // Update or create answer entry
    if (activeAnswerIndex !== null) {
      timelineEntries[activeAnswerIndex] = { kind: "answer", text };
    } else {
      activeAnswerIndex = timelineEntries.length;
      timelineEntries.push({ kind: "answer", text });
    }
    queueRender();
  };

  card.appendThinkingBlock = async (text: string) => {
    if (stopped || failed) return;
    if (!text.trim()) return;

    // Seal current answer
    activeAnswerIndex = null;

    // Add thinking entry
    timelineEntries.push({ kind: "thinking", text });
    queueRender();
  };

  card.appendToolBlock = async (text: string) => {
    if (stopped || failed) return;
    if (!text.trim()) return;

    // Seal current answer
    activeAnswerIndex = null;

    // Add tool entry
    timelineEntries.push({ kind: "tool", text });
    queueRender();
  };

  card.appendImageBlock = async (mediaId: string, text?: string) => {
    if (stopped || failed) return;
    if (!mediaId.trim()) return;

    // Seal current answer
    activeAnswerIndex = null;

    // Add image entry
    timelineEntries.push({ kind: "image", mediaId, text: text || "" });
    queueRender();
  };

  card.flush = async () => {
    await contentLoop.flush();
    await blockListLoop.flush();
  };

  card.finalize = async (content: string, options?: { statusLine?: string }) => {
    stopped = true;
    contentLoop.stop();

    // Flush pending updates
    await contentLoop.flush();
    await blockListLoop.flush();

    // Clear streaming content
    try {
      await putAICardStreamingField(card, template.streamingKey, "", true);
    } catch (err) {
      console.warn(`[AICard] Failed to clear streaming:`, err);
    }

    // Final commit via instances API
    const blockListJson = JSON.stringify(renderTimelineAsBlocks(content));
    const updates: Record<string, unknown> = {
      [template.blockListKey]: blockListJson,
      [template.streamingKey]: content,
      [template.copyContentKey]: content,
      [template.flowStatusKey]: AICardStatus.FINISHED,
      hasAction: String(STOP_ACTION_HIDDEN),
      stop_action: String(STOP_ACTION_HIDDEN),
    };

    if (options?.statusLine) {
      updates.statusLine = options.statusLine;
    }

    await updateCardVariables(card, updates);
    card.state = AICardStatus.FINISHED;
    card.lastBlockListJson = blockListJson;
    card.lastStreamedContent = content;

    console.log(`[AICard] Card finalized: ${card.outTrackId}`);
  };

  card.stop = async (content: string) => {
    stopped = true;
    contentLoop.stop();

    await contentLoop.flush();
    await blockListLoop.flush();

    // Final commit with stopped status
    const blockListJson = JSON.stringify(renderTimelineAsBlocks(content));
    const markerText = "⏹️ 已停止";

    await updateCardVariables(card, {
      [template.blockListKey]: blockListJson,
      [template.streamingKey]: content ? `${content}\n\n---\n*${markerText}*` : markerText,
      [template.copyContentKey]: content,
      [template.flowStatusKey]: AICardStatus.FINISHED,
      hasAction: String(STOP_ACTION_HIDDEN),
      stop_action: String(STOP_ACTION_HIDDEN),
    });

    card.state = AICardStatus.FINISHED;
    console.log(`[AICard] Card stopped: ${card.outTrackId}`);
  };
}

// ─── Utility: Check terminal state ───────────────────────────────────

export function isCardInTerminalState(state: string): boolean {
  return (
    state === AICardStatus.FINISHED ||
    state === AICardStatus.STOPPED ||
    state === AICardStatus.FAILED
  );
}
