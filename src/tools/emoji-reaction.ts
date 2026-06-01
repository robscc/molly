/**
 * DingTalk Emoji Reaction Service
 *
 * Implements dynamic emoji reactions for user messages:
 * - Add thinking emoji when message received
 * - Switch emoji based on tool type
 * - Remove emoji when response complete
 *
 * Based on openclaw-channel-dingtalk ack-reaction-service.ts
 */

import axios from "axios";
import { getAccessToken } from "./dingtalk-card.js";

const API_BASE = "https://api.dingtalk.com";

// Retry delays for emotion API
const EMOTION_ATTACH_DELAYS_MS = [0, 400, 1200] as const;
const EMOTION_RECALL_DELAYS_MS = [0, 1500, 5000] as const;

// ─── Tool Emoji Mapping ─────────────────────────────────────────────

/** Resolve emoji for a tool name */
export function resolveToolEmoji(toolName: string): string {
  const name = toolName.trim().toLowerCase();

  switch (name) {
    // Shell/Process tools
    case "bash":
    case "exec":
    case "process":
    case "shell":
    case "terminal":
      return "🛠️";

    // File read tools
    case "read":
    case "view":
    case "open_file":
    case "cat":
      return "📂";

    // File write tools
    case "write":
    case "edit":
    case "patch":
    case "sed":
      return "✍️";

    // Search tools
    case "web_search":
    case "search":
    case "browser_search":
    case "google":
    case "bing":
      return "🌐";

    // Fetch/URL tools
    case "fetch":
    case "open":
    case "open_url":
    case "browser_open":
    case "http_get":
    case "curl":
      return "🔗";

    // Pattern search tools
    case "grep":
    case "glob":
    case "find":
    case "regex":
      return "🔍";

    // MCP tools - ZhiShui (治水)
    case "mcp__zhishui-mcp__queryIssueRelateFeatureList":
    case "mcp__zhishui-mcp__getIssueDetail":
    case "mcp__zhishui-mcp__queryFeatureDetail":
    case "mcp__zhishui-mcp__queryIssueList":
    case "mcp__zhishui-mcp__createIssue":
      return "📋";

    case "mcp__zhishui-mcp__queryDevOpsDocument":
    case "mcp__zhishui-mcp__searchLvtKnowledge":
    case "mcp__zhishui-mcp__queryDocument":
      return "📚";

    case "mcp__zhishui-mcp__queryPullRequestList":
    case "mcp__zhishui-mcp__getPullRequestDiff":
    case "mcp__zhishui-mcp__createPullRequest":
    case "mcp__zhishui-mcp__mergePullRequest":
      return "🔀";

    case "mcp__zhishui-mcp__runDevPipelineWithFeature":
    case "mcp__zhishui-mcp__runReleasePipelineWithFeature":
    case "mcp__zhishui-mcp__triggerPipeline":
    case "mcp__zhishui-mcp__deploy":
      return "🚀";

    case "mcp__zhishui-mcp__createFeatureRelateIssue":
    case "mcp__zhishui-mcp__createTask":
    case "mcp__zhishui-mcp__transitionIssue":
    case "mcp__zhishui-mcp__updateIssue":
    case "mcp__zhishui-mcp__closeIssue":
      return "✅";

    // MCP tools - DingTalk Docs
    case "mcp__dingtalk-docs__create_document":
    case "mcp__dingtalk-docs__update_document":
    case "mcp__dingtalk-docs__get_document_content":
    case "mcp__dingtalk-docs__delete_document":
    case "mcp__dingtalk-docs__list_documents":
      return "📝";

    // MCP tools - Playwright
    case "mcp__plugin_playwright_playwright__browser_navigate":
    case "mcp__plugin_playwright_playwright__browser_click":
    case "mcp__plugin_playwright_playwright__browser_type":
    case "mcp__plugin_playwright_playwright__browser_screenshot":
      return "🎭";

    // Default
    default:
      return "🛠️";
  }
}

// ─── Call DingTalk Emotion API ───────────────────────────────────────

async function callEmotionApi(
  appKey: string,
  appSecret: string,
  robotCode: string,
  msgId: string,
  conversationId: string,
  endpoint: "reply" | "recall",
  emotionName: string,
): Promise<boolean> {
  const token = await getAccessToken(appKey, appSecret);

  await axios.post(
    `${API_BASE}/v1.0/robot/emotion/${endpoint}`,
    {
      robotCode,
      openMsgId: msgId,
      openConversationId: conversationId,
      emotionType: 2,
      emotionName,
      textEmotion: {
        emotionId: "2659900",
        emotionName,
        text: emotionName,
        backgroundId: "im_bg_1",
      },
    },
    {
      headers: {
        "x-acs-dingtalk-access-token": token,
        "Content-Type": "application/json",
      },
      timeout: 5000,
    },
  );

  return true;
}

// ─── Check if error is retryable ─────────────────────────────────────

function isRetryableEmotionError(err: unknown): boolean {
  const response = (err as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  if (!response) return true; // network error

  const status = response.status ?? 0;
  const code = String(response.data?.code ?? "").trim().toLowerCase();

  if (status >= 500) return true;
  return code === "system.err";
}

// ─── Attach Emotion with Retry ───────────────────────────────────────

async function attachEmotion(
  appKey: string,
  appSecret: string,
  robotCode: string,
  msgId: string,
  conversationId: string,
  emotionName: string,
): Promise<boolean> {
  for (let i = 0; i < EMOTION_ATTACH_DELAYS_MS.length; i++) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, EMOTION_ATTACH_DELAYS_MS[i]));
    }

    try {
      const ok = await callEmotionApi(
        appKey,
        appSecret,
        robotCode,
        msgId,
        conversationId,
        "reply",
        emotionName,
      );
      if (ok) return true;
    } catch (err) {
      if (!isRetryableEmotionError(err) || i === EMOTION_ATTACH_DELAYS_MS.length - 1) {
        return false;
      }
    }
  }
  return false;
}

// ─── Recall Emotion with Retry ───────────────────────────────────────

async function recallEmotion(
  appKey: string,
  appSecret: string,
  robotCode: string,
  msgId: string,
  conversationId: string,
  emotionName: string,
): Promise<void> {
  for (const delayMs of EMOTION_RECALL_DELAYS_MS) {
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    try {
      await callEmotionApi(
        appKey,
        appSecret,
        robotCode,
        msgId,
        conversationId,
        "recall",
        emotionName,
      );
      return;
    } catch {
      // continue retry
    }
  }
}

// ─── Public API ──────────────────────────────────────────────────────

/**
 * Add thinking emoji to user message
 */
export async function addThinkingEmoji(
  appKey: string,
  appSecret: string,
  robotCode: string,
  msgId: string,
  conversationId: string,
): Promise<void> {
  try {
    const ok = await attachEmotion(
      appKey,
      appSecret,
      robotCode,
      msgId,
      conversationId,
      "🤔思考中",
    );
    if (ok) {
      console.log(`[Emoji] Added thinking emoji: msgId=${msgId}`);
    }
  } catch (err) {
    console.warn(`[Emoji] Failed to add thinking emoji:`, err);
  }
}

/**
 * Remove thinking emoji from user message
 */
export async function removeThinkingEmoji(
  appKey: string,
  appSecret: string,
  robotCode: string,
  msgId: string,
  conversationId: string,
): Promise<void> {
  try {
    await recallEmotion(
      appKey,
      appSecret,
      robotCode,
      msgId,
      conversationId,
      "🤔思考中",
    );
    console.log(`[Emoji] Removed thinking emoji: msgId=${msgId}`);
  } catch (err) {
    console.warn(`[Emoji] Failed to remove thinking emoji:`, err);
  }
}

/**
 * Switch emoji: recall old, attach new
 */
export async function switchEmoji(
  appKey: string,
  appSecret: string,
  robotCode: string,
  msgId: string,
  conversationId: string,
  oldEmoji: string,
  newEmoji: string,
): Promise<void> {
  try {
    await recallEmotion(
      appKey,
      appSecret,
      robotCode,
      msgId,
      conversationId,
      oldEmoji,
    );

    const ok = await attachEmotion(
      appKey,
      appSecret,
      robotCode,
      msgId,
      conversationId,
      newEmoji,
    );

    if (ok) {
      console.log(`[Emoji] Switched: ${oldEmoji} → ${newEmoji}`);
    }
  } catch (err) {
    console.warn(`[Emoji] Failed to switch emoji:`, err);
  }
}
