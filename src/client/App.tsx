import React, { useReducer, useEffect, useCallback, useMemo, useRef } from "react";
import { Box } from "ink";
import type { WebSocketClient, ConnectionStatus } from "./ws-client.js";
import type { ServerMessage, ResearchPhaseName } from "../shared/protocol.js";
import { InputPrompt } from "./components/InputPrompt.js";
import { MessageDisplay, MessageGroup, UserBubble } from "./components/MessageDisplay.js";
import { StatusBar } from "./components/StatusBar.js";
import { ThinkingIndicator } from "./components/ThinkingIndicator.js";
import { ResearchProgress } from "./components/ResearchProgress.js";
import { detectResearchPhase, extractSourceCount, detectSubtopicCompletion } from "../research/detector.js";
import { isSkillCommand, ALL_COMMANDS } from "../shared/commands.js";
import type { Message, ToolDisplayMode } from "./types.js";

interface SubtopicProgress {
  subtopic: string;
  sourceCount: number;
}

interface ResearchState {
  active: boolean;
  phase: ResearchPhaseName;
  progress: string;
  sourceCount: number;
  subtopics: SubtopicProgress[];
}

interface State {
  messages: Message[];
  isProcessing: boolean;
  currentModel: string;
  availableModels: string[];
  sessionAlias: string;
  sessionId: string;
  clientId: string;
  isSpectator: boolean;
  inputTokens: number;
  outputTokens: number;
  totalCost: number;
  toolMode: ToolDisplayMode;
  connectionStatus: ConnectionStatus;
  research: ResearchState;
}

type Action =
  | { type: "ADD_MESSAGE"; message: Message }
  | { type: "UPDATE_MESSAGE"; id: string; content: string }
  | { type: "UPDATE_TOOL_MESSAGE"; toolId: string; toolOutput: string }
  | { type: "CLEAR_MESSAGES" }
  | { type: "SET_PROCESSING"; isProcessing: boolean }
  | { type: "SET_MODEL"; currentModel: string }
  | { type: "SET_AVAILABLE_MODELS"; availableModels: string[] }
  | { type: "SET_SESSION_INFO"; sessionAlias: string; sessionId: string; clientId: string; isSpectator: boolean }
  | { type: "SET_USAGE"; inputTokens: number; outputTokens: number; totalCost: number }
  | { type: "SET_TOOL_MODE"; toolMode: ToolDisplayMode }
  | { type: "SET_CONNECTION_STATUS"; connectionStatus: ConnectionStatus }
  | { type: "SET_RESEARCH_PHASE"; phase: ResearchPhaseName; progress: string }
  | { type: "SET_RESEARCH_SOURCES"; sourceCount: number }
  | { type: "ADD_RESEARCH_SUBTOPIC"; subtopic: SubtopicProgress }
  | { type: "RESET_RESEARCH" };

const INITIAL_RESEARCH: ResearchState = {
  active: false,
  phase: "plan",
  progress: "",
  sourceCount: 0,
  subtopics: [],
};

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "ADD_MESSAGE":
      return { ...state, messages: [...state.messages, action.message] };
    case "UPDATE_MESSAGE":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, content: m.content + action.content } : m
        ),
      };
    case "UPDATE_TOOL_MESSAGE":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.toolId === action.toolId && m.role === "tool"
            ? { ...m, toolOutput: action.toolOutput }
            : m
        ),
      };
    case "CLEAR_MESSAGES":
      return { ...state, messages: [] };
    case "SET_PROCESSING":
      return { ...state, isProcessing: action.isProcessing };
    case "SET_MODEL":
      return { ...state, currentModel: action.currentModel };
    case "SET_AVAILABLE_MODELS":
      return { ...state, availableModels: action.availableModels };
    case "SET_SESSION_INFO":
      return {
        ...state,
        sessionAlias: action.sessionAlias,
        sessionId: action.sessionId,
        clientId: action.clientId,
        isSpectator: action.isSpectator,
      };
    case "SET_USAGE":
      return {
        ...state,
        inputTokens: action.inputTokens,
        outputTokens: action.outputTokens,
        totalCost: action.totalCost,
      };
    case "SET_TOOL_MODE":
      return { ...state, toolMode: action.toolMode };
    case "SET_CONNECTION_STATUS":
      return { ...state, connectionStatus: action.connectionStatus };
    case "SET_RESEARCH_PHASE":
      return {
        ...state,
        research: {
          ...state.research,
          active: true,
          phase: action.phase,
          progress: action.progress,
        },
      };
    case "SET_RESEARCH_SOURCES":
      return {
        ...state,
        research: { ...state.research, sourceCount: action.sourceCount },
      };
    case "ADD_RESEARCH_SUBTOPIC":
      return {
        ...state,
        research: {
          ...state.research,
          subtopics: [...state.research.subtopics, action.subtopic],
        },
      };
    case "RESET_RESEARCH":
      return { ...state, research: INITIAL_RESEARCH };
    default:
      return state;
  }
}

interface AppProps {
  wsClient: WebSocketClient;
  initialSessionAlias: string;
  initialClientId: string;
}

/** Flush interval for buffered stream deltas (ms) */
const STREAM_FLUSH_INTERVAL = 100;
/** Minimum interval between tool progress updates (ms) */
const TOOL_PROGRESS_THROTTLE = 1000;

export function App({ wsClient, initialSessionAlias, initialClientId }: AppProps) {
  const [state, dispatch] = useReducer(reducer, {
    messages: [],
    isProcessing: false,
    currentModel: "",
    availableModels: [],
    sessionAlias: initialSessionAlias,
    sessionId: "",
    clientId: initialClientId,
    isSpectator: false,
    inputTokens: 0,
    outputTokens: 0,
    totalCost: 0,
    toolMode: "compact",
    connectionStatus: wsClient.getStatus(),
    research: INITIAL_RESEARCH,
  });

  // ─── Throttle buffers ───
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
  }, []);

  // Subscribe to connection status changes
  useEffect(() => {
    const handleStatus = (status: ConnectionStatus) => {
      dispatch({ type: "SET_CONNECTION_STATUS", connectionStatus: status });
    };
    wsClient.onStatus(handleStatus);
    return () => {
      wsClient.offStatus(handleStatus);
    };
  }, [wsClient]);

  // Handle incoming WebSocket messages
  useEffect(() => {
    let currentAssistantId: string | null = null;

    // Start the stream flush interval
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

        case "lock_released": {
          dispatch({
            type: "SET_SESSION_INFO",
            sessionAlias: state.sessionAlias,
            sessionId: message.sessionId,
            clientId: state.clientId,
            isSpectator: false,
          });
          dispatch({ type: "SET_PROCESSING", isProcessing: false });
          break;
        }

        case "session_history": {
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
        }

        case "user_message": {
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
        }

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

          // Detect research phase markers in streaming text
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

          // Buffer content — will be flushed by the interval timer
          const buf = streamBufferRef.current;
          if (buf && buf.id === currentAssistantId) {
            buf.content += message.content;
          } else {
            streamBufferRef.current = { id: currentAssistantId, content: message.content };
          }
          break;
        }

        case "stream_end":
          // Flush remaining buffer before ending
          flushStreamBuffer();
          currentAssistantId = null;
          dispatch({ type: "SET_PROCESSING", isProcessing: false });
          // Research ends when stream ends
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
          // Clear throttle tracking for this tool
          toolProgressLastUpdate.current.delete(message.toolId);
          break;

        case "tool_progress": {
          // Throttle: only update once per TOOL_PROGRESS_THROTTLE ms per tool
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
      }
    };

    wsClient.onMessage(handleMessage);
    wsClient.join(initialSessionAlias);

    return () => {
      wsClient.offMessage(handleMessage);
      // Flush and clean up timer
      flushStreamBuffer();
      if (streamFlushTimerRef.current) {
        clearInterval(streamFlushTimerRef.current);
        streamFlushTimerRef.current = null;
      }
    };
  }, [wsClient, state.clientId, initialSessionAlias, flushStreamBuffer]);

  const handleSubmit = useCallback(
    async (input: string) => {
      if (input.startsWith("/")) {
        const [command, ...args] = input.slice(1).split(" ");

        switch (command) {
          case "model":
            if (args[0]) {
              wsClient.setModel(args[0]);
            } else {
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `sys-${Date.now()}`,
                  role: "system",
                  content: `Current model: ${state.currentModel}\nAvailable: ${state.availableModels.join(", ")}`,
                  timestamp: Date.now(),
                },
              });
            }
            break;
          case "sessions":
            fetch("http://localhost:7890/api/sessions")
              .then((r) => r.json())
              .then((data) => {
                const list = data.sessions.map((s: any) =>
                  `  ${s.sessionId} (${new Date(s.lastActivity).toLocaleString()}) [${s.messageCount} msgs]${s.isLocked ? " [LOCKED]" : ""}`
                ).join("\n");
                dispatch({
                  type: "ADD_MESSAGE",
                  message: {
                    id: `sys-${Date.now()}`,
                    role: "system",
                    content: `Sessions:\n${list || "  (none)"}`,
                    timestamp: Date.now(),
                  },
                });
              })
              .catch((err) => {
                dispatch({
                  type: "ADD_MESSAGE",
                  message: { id: `sys-${Date.now()}`, role: "system", content: `Failed to list sessions: ${err.message}`, timestamp: Date.now() },
                });
              });
            break;
          case "memory":
            fetch("http://localhost:7890/api/memory")
              .then((r) => r.json())
              .then((data) => {
                dispatch({
                  type: "ADD_MESSAGE",
                  message: {
                    id: `sys-${Date.now()}`,
                    role: "system",
                    content: data.content ? `## Public Memory\n\n${data.content}` : "Public memory is empty.",
                    timestamp: Date.now(),
                  },
                });
              })
              .catch((err) => {
                dispatch({
                  type: "ADD_MESSAGE",
                  message: { id: `sys-${Date.now()}`, role: "system", content: `Failed to read memory: ${err.message}`, timestamp: Date.now() },
                });
              });
            break;
          case "compact":
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: `sys-${Date.now()}`,
                role: "system",
                content: "Context compaction is handled automatically by the SDK.",
                timestamp: Date.now(),
              },
            });
            break;
          case "clear":
            dispatch({ type: "CLEAR_MESSAGES" });
            break;
          case "help": {
            const helpText = ALL_COMMANDS.map((c) => {
              const padded = (c.cmd + " ").padEnd(20);
              const marker = c.isSkillCommand ? " ⚡" : "";
              return `  ${padded} ${c.desc}${marker}`;
            }).join("\n");
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: `sys-${Date.now()}`,
                role: "system",
                content: `Commands:\n${helpText}\n\n  ⚡ = skill command (processed by AI)`,
                timestamp: Date.now(),
              },
            });
            break;
          }
          case "tool-mode": {
            const mode = args[0] as ToolDisplayMode | undefined;
            if (!mode) {
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `sys-${Date.now()}`,
                  role: "system",
                  content: `Current tool mode: ${state.toolMode}\nAvailable: compact, detail`,
                  timestamp: Date.now(),
                },
              });
            } else if (mode === "compact" || mode === "detail") {
              dispatch({ type: "SET_TOOL_MODE", toolMode: mode });
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `sys-${Date.now()}`,
                  role: "system",
                  content: `Tool display mode set to: ${mode}`,
                  timestamp: Date.now(),
                },
              });
            } else {
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `sys-${Date.now()}`,
                  role: "system",
                  content: `Invalid tool mode: ${mode}. Use 'compact' or 'detail'.`,
                  timestamp: Date.now(),
                },
              });
            }
            break;
          }
          case "skill": {
            const action = args[0];
            const target = args[1];

            if (!action || action === "list") {
              // List installed skills
              fetch("http://localhost:7890/api/skills")
                .then((r) => r.json())
                .then((data) => {
                  const skills = data.skills || [];
                  if (skills.length === 0) {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: "No skills installed.\n\nUse `/skill install <source>` to install a skill.",
                        timestamp: Date.now(),
                      },
                    });
                  } else {
                    const list = skills.map((s: any) =>
                      `  ${s.enabled ? "✓" : "✗"} ${s.name} (v${s.version}) [${s.provider}]${s.enabled ? "" : " - disabled"}`
                    ).join("\n");
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `Installed Skills:\n${list}\n\nUse \`/skill enable/disable <name>\` to toggle.`,
                        timestamp: Date.now(),
                      },
                    });
                  }
                })
                .catch((err) => {
                  dispatch({
                    type: "ADD_MESSAGE",
                    message: {
                      id: `sys-${Date.now()}`,
                      role: "system",
                      content: `Failed to list skills: ${err.message}`,
                      timestamp: Date.now(),
                    },
                  });
                });
            } else if (action === "install" && target) {
              fetch("http://localhost:7890/api/skills/install", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ source: target }),
              })
                .then((r) => r.json())
                .then((data) => {
                  if (data.success) {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✓ Installed ${data.name} v${data.version}`,
                        timestamp: Date.now(),
                      },
                    });
                  } else {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✗ Failed to install: ${data.error}`,
                        timestamp: Date.now(),
                        isError: true,
                      },
                    });
                  }
                })
                .catch((err) => {
                  dispatch({
                    type: "ADD_MESSAGE",
                    message: {
                      id: `sys-${Date.now()}`,
                      role: "system",
                      content: `Failed to install skill: ${err.message}`,
                      timestamp: Date.now(),
                      isError: true,
                    },
                  });
                });
            } else if (action === "remove" && target) {
              fetch(`http://localhost:7890/api/skills/${target}`, { method: "DELETE" })
                .then((r) => r.json())
                .then((data) => {
                  if (data.success) {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✓ Removed ${target}`,
                        timestamp: Date.now(),
                      },
                    });
                  } else {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✗ Failed to remove: ${data.error}`,
                        timestamp: Date.now(),
                        isError: true,
                      },
                    });
                  }
                })
                .catch((err) => {
                  dispatch({
                    type: "ADD_MESSAGE",
                    message: {
                      id: `sys-${Date.now()}`,
                      role: "system",
                      content: `Failed to remove skill: ${err.message}`,
                      timestamp: Date.now(),
                      isError: true,
                    },
                  });
                });
            } else if (action === "enable" && target) {
              fetch(`http://localhost:7890/api/skills/${target}/enable`, { method: "POST" })
                .then((r) => r.json())
                .then((data) => {
                  if (data.success) {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✓ Enabled ${target}`,
                        timestamp: Date.now(),
                      },
                    });
                  } else {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✗ Failed to enable: ${data.error}`,
                        timestamp: Date.now(),
                        isError: true,
                      },
                    });
                  }
                })
                .catch((err) => {
                  dispatch({
                    type: "ADD_MESSAGE",
                    message: {
                      id: `sys-${Date.now()}`,
                      role: "system",
                      content: `Failed to enable skill: ${err.message}`,
                      timestamp: Date.now(),
                      isError: true,
                    },
                  });
                });
            } else if (action === "disable" && target) {
              fetch(`http://localhost:7890/api/skills/${target}/disable`, { method: "POST" })
                .then((r) => r.json())
                .then((data) => {
                  if (data.success) {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✓ Disabled ${target}`,
                        timestamp: Date.now(),
                      },
                    });
                  } else {
                    dispatch({
                      type: "ADD_MESSAGE",
                      message: {
                        id: `sys-${Date.now()}`,
                        role: "system",
                        content: `✗ Failed to disable: ${data.error}`,
                        timestamp: Date.now(),
                        isError: true,
                      },
                    });
                  }
                })
                .catch((err) => {
                  dispatch({
                    type: "ADD_MESSAGE",
                    message: {
                      id: `sys-${Date.now()}`,
                      role: "system",
                      content: `Failed to disable skill: ${err.message}`,
                      timestamp: Date.now(),
                      isError: true,
                    },
                  });
                });
            } else {
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `sys-${Date.now()}`,
                  role: "system",
                  content: `Skill commands:\n  /skill list              List installed skills\n  /skill install <source>  Install a skill\n  /skill remove <name>     Remove a skill\n  /skill enable <name>     Enable a skill\n  /skill disable <name>    Disable a skill\n\nSources:\n  local:./path, github:owner/repo/path, gitlab:owner/repo/path,\n  clawhub:name, skillsh:name, https://url`,
                  timestamp: Date.now(),
                },
              });
            }
            break;
          }
          case "stop-server":
            fetch("http://localhost:7890/api/shutdown", { method: "POST" })
              .then(() => {
                dispatch({
                  type: "ADD_MESSAGE",
                  message: { id: `sys-${Date.now()}`, role: "system", content: "Server shutdown requested", timestamp: Date.now() },
                });
                setTimeout(() => process.exit(0), 500);
              })
              .catch((err) => {
                dispatch({
                  type: "ADD_MESSAGE",
                  message: { id: `sys-${Date.now()}`, role: "system", content: `Failed to stop server: ${err.message}`, timestamp: Date.now() },
                });
              });
            break;
          case "exit":
            process.exit(0);
            break;
          case "deep": {
            // Pass through to server for LLM to handle via deep-research skill
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: `user-${Date.now()}`,
                role: "user",
                content: input,
                timestamp: Date.now(),
              },
            });
            dispatch({ type: "SET_PROCESSING", isProcessing: true });
            wsClient.sendMessage(state.sessionId, input, state.currentModel);
            break;
          }
          case "wiki": {
            const sub = args[0];
            const wikiApi = "http://localhost:7890/api/wiki";

            // Helper function for API calls with proper error handling
            const wikiFetch = (url: string, options?: RequestInit) =>
              fetch(url, options).then((r) => {
                if (!r.ok) {
                  throw new Error(`Server returned ${r.status}: ${r.statusText}`);
                }
                return r.json();
              });

            if (!sub || sub === "search") {
              const query = args.slice(1).join(" ") || state.sessionAlias || "";
              wikiFetch(`${wikiApi}/search?q=${encodeURIComponent(query)}`)
                .then((data) => {
                  if (data.error) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki error: ${data.error}`, timestamp: Date.now() } });
                    return;
                  }
                  const results = data.results || [];
                  if (results.length === 0) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `📚 No wiki entries found for "${query}".`, timestamp: Date.now() } });
                    return;
                  }
                  const list = results.map((r: any) =>
                    `  📄 ${r.title} (score: ${(r.score * 100).toFixed(0)}%)\n     ${r.path} [${r.permission}]\n     ${r.tags.join(", ")}`
                  ).join("\n\n");
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `📚 Wiki search: "${query}" (${results.length} results)\n\n${list}`, timestamp: Date.now() } });
                })
                .catch((err) => {
                  const errorMsg = err.message.includes("Failed to fetch")
                    ? "Server is not running. Please start the server with: npm run dev:server"
                    : err.message;
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki search failed: ${errorMsg}`, timestamp: Date.now() } });
                });
            } else if (sub === "list") {
              wikiFetch(`${wikiApi}/list`)
                .then((data) => {
                  if (data.error) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki error: ${data.error}`, timestamp: Date.now() } });
                    return;
                  }
                  const pages = data.pages || [];
                  if (pages.length === 0) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: "📚 Wiki is empty.", timestamp: Date.now() } });
                    return;
                  }
                  const list = pages.slice(0, 30).map((p: any) =>
                    `  ${p.title} — ${p.path} [${p.permission}]`
                  ).join("\n");
                  const more = pages.length > 30 ? `\n  ... and ${pages.length - 30} more` : "";
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `📚 Wiki pages (${pages.length} total):\n\n${list}${more}`, timestamp: Date.now() } });
                })
                .catch((err) => {
                  const errorMsg = err.message.includes("Failed to fetch")
                    ? "Server is not running. Please start the server with: npm run dev:server"
                    : err.message;
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki list failed: ${errorMsg}`, timestamp: Date.now() } });
                });
            } else if (sub === "stats") {
              wikiFetch(`${wikiApi}/stats`)
                .then((data) => {
                  if (data.error) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki error: ${data.error}`, timestamp: Date.now() } });
                    return;
                  }
                  const byDir = Object.entries(data.pagesByDir || {}).map(([d, n]) => `  ${d}: ${n}`).join("\n");
                  dispatch({ type: "ADD_MESSAGE", message: {
                    id: `sys-${Date.now()}`, role: "system",
                    content: `📊 Wiki Statistics\n  Vault: ${data.vaultPath}\n  Pages: ${data.totalPages}\n  Links: ${data.totalLinks}\n  Tags: ${data.totalTags}\n  Last indexed: ${data.lastIndexed}\n\nPages by directory:\n${byDir}\n\nTop tags: ${(data.uniqueTags || []).slice(0, 15).join(", ")}`,
                    timestamp: Date.now(),
                  } });
                })
                .catch((err) => {
                  const errorMsg = err.message.includes("Failed to fetch")
                    ? "Server is not running. Please start the server with: npm run dev:server"
                    : err.message;
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki stats failed: ${errorMsg}`, timestamp: Date.now() } });
                });
            } else if (sub === "index") {
              dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: "🔄 Rebuilding wiki index...", timestamp: Date.now() } });
              wikiFetch(`${wikiApi}/index`, { method: "POST" })
                .then((data) => {
                  if (data.error) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki error: ${data.error}`, timestamp: Date.now() } });
                    return;
                  }
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `✅ Wiki index rebuilt: ${data.indexed} pages, ${data.tags} tags`, timestamp: Date.now() } });
                })
                .catch((err) => {
                  const errorMsg = err.message.includes("Failed to fetch")
                    ? "Server is not running. Please start the server with: npm run dev:server"
                    : err.message;
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki index failed: ${errorMsg}`, timestamp: Date.now() } });
                });
            } else if (sub === "ingest" && args[1]) {
              const rawPath = args.slice(1).join(" ");
              dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `📥 Compiling ${rawPath}...`, timestamp: Date.now() } });
              wikiFetch(`${wikiApi}/ingest`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ path: rawPath }),
              })
                .then((data) => {
                  if (data.error) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki error: ${data.error}`, timestamp: Date.now() } });
                    return;
                  }
                  dispatch({ type: "ADD_MESSAGE", message: {
                    id: `sys-${Date.now()}`, role: "system",
                    content: `✅ Compiled: ${data.created.length} new pages, ${data.updated.length} updated, ${data.newLinks} cross-links`,
                    timestamp: Date.now(),
                  } });
                })
                .catch((err) => {
                  const errorMsg = err.message.includes("Failed to fetch")
                    ? "Server is not running. Please start the server with: npm run dev:server"
                    : err.message;
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki ingest failed: ${errorMsg}`, timestamp: Date.now() } });
                });
            } else if (sub === "build") {
              dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: "🔨 Building wiki from all documents in vault...\nThis may take a while depending on the number of files.", timestamp: Date.now() } });
              wikiFetch(`${wikiApi}/build`, { method: "POST" })
                .then((data) => {
                  if (data.error) {
                    dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki error: ${data.error}`, timestamp: Date.now() } });
                    return;
                  }
                  const summary = [
                    `✅ Wiki build complete!`,
                    `  📄 Scanned: ${data.scanned} documents`,
                    `  ✨ Created: ${data.created.length} new pages`,
                    `  🔄 Updated: ${data.updated.length} pages`,
                    `  🔗 Cross-links: ${data.newLinks}`,
                    `  ⏱️  Duration: ${(data.duration / 1000).toFixed(1)}s`,
                  ].join("\n");
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: summary, timestamp: Date.now() } });
                })
                .catch((err) => {
                  const errorMsg = err.message.includes("Failed to fetch")
                    ? "Server is not running. Please start the server with: npm run dev:server"
                    : err.message;
                  dispatch({ type: "ADD_MESSAGE", message: { id: `sys-${Date.now()}`, role: "system", content: `Wiki build failed: ${errorMsg}`, timestamp: Date.now() } });
                });
            } else {
              dispatch({ type: "ADD_MESSAGE", message: {
                id: `sys-${Date.now()}`, role: "system",
                content: `Wiki commands:\n  /wiki search <query>  Search wiki entries\n  /wiki list            List all wiki pages\n  /wiki stats           Show wiki statistics\n  /wiki index           Rebuild wiki index\n  /wiki ingest <path>   Compile single document to wiki\n  /wiki build           Build wiki from all documents in vault`,
                timestamp: Date.now(),
              } });
            }
            break;
          }
          default:
            // Check if it's a skill command — pass through to server
            if (isSkillCommand(input)) {
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `user-${Date.now()}`,
                  role: "user",
                  content: input,
                  timestamp: Date.now(),
                },
              });
              dispatch({ type: "SET_PROCESSING", isProcessing: true });
              wsClient.sendMessage(state.sessionId, input, state.currentModel);
            } else {
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: `sys-${Date.now()}`,
                  role: "system",
                  content: `Unknown command: /${command}`,
                  timestamp: Date.now(),
                },
              });
            }
        }
        return;
      }

      if (state.isSpectator) {
        dispatch({
          type: "ADD_MESSAGE",
          message: {
            id: `sys-${Date.now()}`,
            role: "system",
            content: "You are in spectator mode — another client has the session lock",
            timestamp: Date.now(),
            isError: true,
          },
        });
        return;
      }

      if (state.isProcessing) return;

      dispatch({
        type: "ADD_MESSAGE",
        message: {
          id: `user-${Date.now()}`,
          role: "user",
          content: input,
          timestamp: Date.now(),
        },
      });

      dispatch({ type: "SET_PROCESSING", isProcessing: true });

      wsClient.sendMessage(state.sessionId, input, state.currentModel);
    },
    [wsClient, state.sessionId, state.currentModel, state.isSpectator, state.isProcessing, state.toolMode]
  );

  // Group messages: assistant + following tools into one bubble
  const groupedMessages = useMemo(() => {
    const groups: Array<
      | { type: "user"; message: Message }
      | { type: "assistant"; assistant?: Message; tools: Message[] }
      | { type: "system"; message: Message }
    > = [];

    for (let i = 0; i < state.messages.length; i++) {
      const msg = state.messages[i];

      if (msg.role === "user") {
        groups.push({ type: "user", message: msg });
      } else if (msg.role === "system") {
        groups.push({ type: "system", message: msg });
      } else if (msg.role === "assistant") {
        const tools: Message[] = [];
        let j = i + 1;
        while (j < state.messages.length && state.messages[j].role === "tool") {
          tools.push(state.messages[j]);
          j++;
        }
        groups.push({ type: "assistant", assistant: msg, tools });
        i = j - 1;
      } else if (msg.role === "tool") {
        groups.push({ type: "assistant", tools: [msg] });
      }
    }

    return groups;
  }, [state.messages]);

  // Derive input history (user messages, excluding slash commands) for ↑ arrow navigation
  const inputHistory = useMemo(
    () => state.messages.filter((m) => m.role === "user" && !m.content.startsWith("/")).map((m) => m.content),
    [state.messages],
  );

  return (
    <Box flexDirection="column" height="100%">
      <Box flexDirection="column" flexGrow={1}>
        {groupedMessages.map((group, idx) => {
          if (group.type === "user") {
            return <UserBubble key={group.message.id} message={group.message} />;
          }
          if (group.type === "system") {
            return <MessageDisplay key={group.message.id} message={group.message} />;
          }
          return (
            <MessageGroup
              key={group.assistant?.id || `tools-${group.tools[0]?.id || idx}`}
              assistant={group.assistant}
              tools={group.tools}
              toolMode={state.toolMode}
            />
          );
        })}
        {state.research.active && (
          <ResearchProgress
            phase={state.research.phase}
            progress={state.research.progress}
            sourceCount={state.research.sourceCount}
            subtopics={state.research.subtopics}
          />
        )}
        {state.isProcessing && !state.research.active && <ThinkingIndicator isThinking={true} />}
      </Box>
      <StatusBar
        model={state.currentModel}
        isSpectator={state.isSpectator}
        inputTokens={state.inputTokens}
        outputTokens={state.outputTokens}
        totalCost={state.totalCost}
        connectionStatus={state.connectionStatus}
      />
      <InputPrompt
        onSubmit={handleSubmit}
        isDisabled={state.isSpectator || state.isProcessing}
        disabledReason={
          state.isSpectator
            ? "Spectator mode"
            : state.isProcessing
            ? "Processing..."
            : undefined
        }
        initialHistory={inputHistory}
      />
    </Box>
  );
}
