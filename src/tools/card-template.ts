/**
 * DingTalk AI Card Template Constants
 *
 * Based on openclaw-channel-dingtalk built-in template
 * Template ID: 675cde2f-f526-40cb-b828-f5b2b57b8b77.schema
 */

// Built-in template ID from openclaw-channel-dingtalk
export const BUILTIN_DINGTALK_CARD_TEMPLATE_ID =
  process.env.DINGTALK_CARD_TEMPLATE_ID ||
  "675cde2f-f526-40cb-b828-f5b2b57b8b77.schema";

// Template variable keys
export const BUILTIN_DINGTALK_CARD_CONTENT_KEY = "content";
export const BUILTIN_DINGTALK_CARD_BLOCK_LIST_KEY = "blockList";
export const BUILTIN_DINGTALK_CARD_COPY_CONTENT_KEY = "copy_content";
export const BUILTIN_DINGTALK_CARD_STREAMING_KEY = "content"; // Same as content for streaming
export const BUILTIN_DINGTALK_CARD_FLOW_STATUS_KEY = "flowStatus";

// Card states
export const AICardStatus = {
  PROCESSING: "1",  // 处理中 - shows "思考中..."
  INPUTING: "2",    // 输出中 - shows streaming content
  FINISHED: "3",    // 完成 - shows final content
  STOPPED: "4",     // 已停止 - user stopped
  DOING: "5",       // 执行中 (not used in V2 template)
  FAILED: "6",      // 失败
} as const;

export type AICardStatusType = typeof AICardStatus[keyof typeof AICardStatus];

// Block types for blockList
export const BlockType = {
  ANSWER: 0,    // markdown 内容
  THINKING: 1,  // 思考过程 (quote style)
  TOOL: 2,      // 工具执行 (quote style)
  IMAGE: 3,     // 图片 (mediaId)
  BUTTONS: 4,   // 按钮组 (btns)
  TOPIC: 5,     // 主题标签 (green background)
} as const;

export type BlockTypeValue = typeof BlockType[keyof typeof BlockType];

// Card block structure
export interface CardBlock {
  type: BlockTypeValue;
  markdown?: string;
  text?: string;
  mediaId?: string;
  btns?: Array<{
    text: string;
    color?: string;
    status?: string;
    event?: {
      type: string;
      params: Record<string, unknown>;
    };
  }>;
}

// Template contract
export interface DingTalkCardTemplateContract {
  templateId: string;
  contentKey: string;
  streamingKey: string;
  blockListKey: string;
  copyContentKey: string;
  flowStatusKey: string;
}

export const DINGTALK_CARD_TEMPLATE: DingTalkCardTemplateContract = {
  templateId: BUILTIN_DINGTALK_CARD_TEMPLATE_ID,
  contentKey: BUILTIN_DINGTALK_CARD_CONTENT_KEY,
  streamingKey: BUILTIN_DINGTALK_CARD_STREAMING_KEY,
  blockListKey: BUILTIN_DINGTALK_CARD_BLOCK_LIST_KEY,
  copyContentKey: BUILTIN_DINGTALK_CARD_COPY_CONTENT_KEY,
  flowStatusKey: BUILTIN_DINGTALK_CARD_FLOW_STATUS_KEY,
};

// Stop button visibility
export const STOP_ACTION_VISIBLE = 1;
export const STOP_ACTION_HIDDEN = 0;

// Process block styling for thinking/tool blocks
const PROCESS_BLOCK_FONT_SIZE_TOKEN = "common_h5_text_style__font_size";
const PROCESS_BLOCK_FONT_COLOR_TOKEN_V2 = "common_level2_base_color";

export function wrapProcessBlockMarkdown(text: string): string {
  const lines = text.split("\n").filter((line) => line.trim());
  return lines
    .map(
      (line) =>
        `> <font sizeToken=${PROCESS_BLOCK_FONT_SIZE_TOKEN} colorTokenV2=${PROCESS_BLOCK_FONT_COLOR_TOKEN_V2}>${line}</font>`
    )
    .join("\n");
}

// Format content for thinking/tool blocks
export function formatContentForCard(
  content: string | undefined,
  type: "thinking" | "tool"
): string {
  if (!content) return "";

  const emoji = type === "thinking" ? "🤔" : "🛠️";
  const label = type === "thinking" ? "思考中" : "工具执行";

  return `${emoji} **${label}**\n\n${content}`;
}
