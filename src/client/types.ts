export type MessageRole = "user" | "assistant" | "system" | "tool";

export type ToolDisplayMode = "compact" | "detail";

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: number;
  isStreaming?: boolean;
  isError?: boolean;
  toolName?: string;
  toolId?: string;
  toolInput?: Record<string, unknown>;
  toolOutput?: string;
  error?: string;
}

export interface PermissionRequest {
  toolName: string;
  toolInput: Record<string, unknown>;
  onAllow: () => void;
  onDeny: () => void;
  onAlwaysAllow: () => void;
}
