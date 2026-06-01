import { useEffect, useCallback, useRef } from "react";
import type { WebSocketClient, ConnectionStatus } from "../ws-client.js";
import type { ServerMessage } from "../../shared/protocol.js";
import { detectResearchPhase, extractSourceCount, detectSubtopicCompletion } from "../../research/detector.js";

/** Flush interval for buffered stream deltas (ms) */
const STREAM_FLUSH_INTERVAL = 100;
/** Minimum interval between tool progress updates (ms) */
const TOOL_PROGRESS_THROTTLE = 1000;

/** Action type for dispatch (subset of App.tsx actions used by WS messages) */
export interface ServerMessageAction {
  type: string;
  [key: string]: unknown;
}

/** State subset needed by the message handler */
export interface ServerMessageState {
  sessionAlias: string;
  sessionId: string;
  clientId: string;
  research: { active: boolean };
}

/**
 * useServerMessages — subscribes to WebSocket messages and dispatches
 * UI state updates for streaming, tool events, session lifecycle, etc.
 *
 * Also subscribes to connection status changes.
 */
export function useServerMessages(
  wsClient: WebSocketClient,
  initialSessionAlias: string,
  dispatch: (action: ServerMessageAction) => void,
  state: ServerMessageState,
  onConnectionStatus: (status: ConnectionStatus) => void,
) {
  const streamBufferRef = useRef<{ id: string; content: string } | null>(null);
  const streamFlushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const toolProgressLastUpdate = useRef<Map<string, number>>(new Map());

  // Flush buffered stream content at fixed intervals
  const flushStreamBuffer = useCallback(() => {
    const buf = streamBufferRef.current;
    if (buf && buf.content) {
      dispatch({ type: "UPDATE_MESSAGE", id: buf.id, content: buf.content });
      streamBufferRef.current = { id: buf.id, content: "" };
    }
  }, [dispatch]);

  // Subscribe to connection status changes
  useEffect(() => {
    wsClient.onStatus(onConnectionStatus);
    return () => {
      wsClient.offStatus(onConnectionStatus);
    };
  }, [wsClient, onConnectionStatus]);

  // Handle incoming WebSocket messages
  useEffect(() => {
    let currentAssistantId: string | null = null;

    streamFlushTimerRef.current = setInterval(flushStreamBuffer, STREAM_FLUSH_INTERVAL);

    const handleMessage = (message: ServerMessage) => {
      switch (message.type) {
        case "welcome":
          dispatch({
            type: "SET_SESSION_INFO",
            sessionAlias: state.sessionAlias,
            sessionId: state.sessionId,
            clientId: message.clientId,
            isSpectator: false,
          });
          break;

        case "joined":
          dispatch({
            type: "SET_SESSION_INFO",
            sessionAlias: state.sessionAlias,
            sessionId: message.sessionId,
            clientId: state.clientId,
            isSpectator: message.isSpectator,
          });
          break;

        case "lock_acquired": {
          const isSpectator = message.clientId !== state.clientId;
          dispatch({
            type: "SET_SESSION_INFO",
            sessionAlias: state.sessionAlias,
            sessionId: message.sessionId,
            clientId: state.clientId,
            isSpectator,
          });
          if (isSpectator) {
            dispatch({ type: "SET_PROCESSING", isProcessing: true });
          }
          break;
        }

        case "lock_released":
          dispatch({
            type: "SET_SESSION_INFO",
            sessionAlias: state.sessionAlias,
            sessionId: message.sessionId,
            clientId: state.clientId,
            isSpectator: false,
          });
          dispatch({ type: "SET_PROCESSING", isProcessing: false });
          break;

        case "session_history":
          for (const histMsg of message.messages) {
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: `hist-${histMsg.timestamp}-${Math.random().toString(36).slice(2)}`,
                role: histMsg.role,
                content: histMsg.content,
                timestamp: histMsg.timestamp,
              },
            });
          }
          break;

        case "user_message":
          if (message.clientId !== state.clientId) {
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: `user-remote-${Date.now()}`,
                role: "user",
                content: message.content,
                timestamp: Date.now(),
              },
            });
          }
          break;

        case "system":
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: `sys-${Date.now()}`,
              role: "system",
              content: message.content,
              timestamp: Date.now(),
            },
          });
          break;

        case "stream_delta": {
          if (!currentAssistantId) {
            currentAssistantId = `assistant-${Date.now()}`;
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: currentAssistantId,
                role: "assistant",
                content: "",
                timestamp: Date.now(),
                isStreaming: true,
              },
            });
          }

          // Detect research phase markers
          const phaseResult = detectResearchPhase(message.content);
          if (phaseResult) {
            dispatch({ type: "SET_RESEARCH_PHASE", phase: phaseResult.phase, progress: phaseResult.progress });
          }
          const srcCount = extractSourceCount(message.content);
          if (srcCount !== null) {
            dispatch({ type: "SET_RESEARCH_SOURCES", sourceCount: srcCount });
          }
          const subtopics = detectSubtopicCompletion(message.content);
          for (const st of subtopics) {
            dispatch({ type: "ADD_RESEARCH_SUBTOPIC", subtopic: st });
          }

          // Buffer content
          const buf = streamBufferRef.current;
          if (buf && buf.id === currentAssistantId) {
            buf.content += message.content;
          } else {
            streamBufferRef.current = { id: currentAssistantId, content: message.content };
          }
          break;
        }

        case "stream_end":
          flushStreamBuffer();
          currentAssistantId = null;
          dispatch({ type: "SET_PROCESSING", isProcessing: false });
          if (state.research.active) {
            dispatch({ type: "RESET_RESEARCH" });
          }
          break;

        case "research_phase":
          dispatch({
            type: "SET_RESEARCH_PHASE",
            phase: message.phase.phase,
            progress: message.phase.progress,
          });
          if (message.phase.sourceCount !== undefined) {
            dispatch({ type: "SET_RESEARCH_SOURCES", sourceCount: message.phase.sourceCount });
          }
          break;

        case "research_finding":
          dispatch({
            type: "ADD_RESEARCH_SUBTOPIC",
            subtopic: {
              subtopic: message.finding.subtopic,
              sourceCount: message.finding.sourceCount,
            },
          });
          break;

        case "usage":
          dispatch({
            type: "SET_USAGE",
            inputTokens: message.inputTokens,
            outputTokens: message.outputTokens,
            totalCost: message.cost,
          });
          break;

        case "error":
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: `error-${Date.now()}`,
              role: "system",
              content: message.message,
              timestamp: Date.now(),
              isError: true,
            },
          });
          dispatch({ type: "SET_PROCESSING", isProcessing: false });
          break;

        case "tool_start":
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: `tool-${message.toolId}`,
              role: "tool",
              content: message.toolName,
              timestamp: Date.now(),
              toolId: message.toolId,
              toolName: message.toolName,
              toolInput: message.toolInput,
            },
          });
          break;

        case "tool_end":
          dispatch({
            type: "UPDATE_TOOL_MESSAGE",
            toolId: message.toolId,
            toolOutput: message.toolOutput || "",
          });
          toolProgressLastUpdate.current.delete(message.toolId);
          break;

        case "tool_progress": {
          const now = Date.now();
          const lastUpdate = toolProgressLastUpdate.current.get(message.toolId) || 0;
          if (now - lastUpdate >= TOOL_PROGRESS_THROTTLE) {
            toolProgressLastUpdate.current.set(message.toolId, now);
            dispatch({
              type: "UPDATE_TOOL_MESSAGE",
              toolId: message.toolId,
              toolOutput: `⏳ Running (${message.progress || "..."})`,
            });
          }
          break;
        }

        case "config_update":
          dispatch({ type: "SET_MODEL", currentModel: message.currentModel });
          dispatch({ type: "SET_AVAILABLE_MODELS", availableModels: message.availableModels });
          break;

        case "kicked":
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: `kicked-${Date.now()}`,
              role: "system",
              content: `🚫 Disconnected by server: ${message.message}\n   Reason: ${message.reason}`,
              timestamp: Date.now(),
              isError: true,
            },
          });
          dispatch({ type: "SET_PROCESSING", isProcessing: false });
          // The WebSocket close event will trigger reconnection attempts,
          // but since we were kicked, we should fail permanently.
          // The ws-client handles this via the close code 4003.
          break;
      }
    };

    wsClient.onMessage(handleMessage);
    wsClient.join(initialSessionAlias);

    return () => {
      wsClient.offMessage(handleMessage);
      flushStreamBuffer();
      if (streamFlushTimerRef.current) {
        clearInterval(streamFlushTimerRef.current);
        streamFlushTimerRef.current = null;
      }
    };
  }, [wsClient, state.clientId, initialSessionAlias, flushStreamBuffer]);
}
