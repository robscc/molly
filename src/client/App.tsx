import React, { useReducer, useCallback, useMemo, useRef } from "react";
import { Box, useInput } from "ink";
import { join } from "node:path";
import type { WebSocketClient, ConnectionStatus } from "./ws-client.js";
import type { ResearchPhaseName } from "../shared/protocol.js";
import { InputPrompt } from "./components/InputPrompt.js";
import { MessageDisplay, MessageGroup, UserBubble } from "./components/MessageDisplay.js";
import { StatusBar } from "./components/StatusBar.js";
import { ThinkingIndicator } from "./components/ThinkingIndicator.js";
import { ResearchProgress } from "./components/ResearchProgress.js";
import { Dashboard } from "./components/Dashboard.js";
import { AskUserQuestion } from "./components/AskUserQuestion.js";
import { PlanReview } from "../features/workflow/client/PlanReview.js";
import { WorkflowProgress } from "../features/workflow/client/WorkflowProgress.js";
import { registerWorkflowFeature } from "../features/workflow/index.js";
import type { Message, ToolDisplayMode } from "./types.js";
import type { UserQuestionRequest } from "../shared/protocol.js";
import type { WorkflowPlan, WorkflowStep } from "../features/workflow/protocol.js";
import {
  readClipboardImage,
  ensureUploadsDir,
  formatFileSize,
  type AttachedImage,
} from "./clipboard.js";
import { handleCommand } from "./commands/index.js";
import { useServerMessages } from "./hooks/useServerMessages.js";

// Register feature commands (idempotent) at module load.
registerWorkflowFeature();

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
  cacheCreationTokens: number;
  cacheReadTokens: number;
  totalCost: number;
  toolMode: ToolDisplayMode;
  connectionStatus: ConnectionStatus;
  research: ResearchState;
  showDashboard: boolean;
  pendingQuestion: UserQuestionRequest | null;
  pendingPlan: WorkflowPlan | null;
  workflowSteps: WorkflowStep[];
  workflowActive: boolean;
  workflowBatches: string[][];
  workflowOutputs: Record<string, string>;
}

type Action =
  | { type: "ADD_MESSAGE"; message: Message }
  | { type: "UPDATE_MESSAGE"; id: string; content: string }
  | { type: "UPDATE_TOOL_MESSAGE"; toolId: string; toolOutput: string }
  | { type: "CLEAR_MESSAGES" }
  | { type: "SET_PROCESSING"; isProcessing: boolean }
  | { type: "STOP_STREAM"; id: string }
  | { type: "SET_MODEL"; currentModel: string }
  | { type: "SET_AVAILABLE_MODELS"; availableModels: string[] }
  | { type: "SET_SESSION_INFO"; sessionAlias: string; sessionId: string; clientId: string; isSpectator: boolean }
  | { type: "SET_USAGE"; inputTokens: number; outputTokens: number; cacheCreationTokens: number; cacheReadTokens: number; totalCost: number; partial?: boolean }
  | { type: "SET_TOOL_MODE"; toolMode: ToolDisplayMode }
  | { type: "SET_CONNECTION_STATUS"; connectionStatus: ConnectionStatus }
  | { type: "SET_RESEARCH_PHASE"; phase: ResearchPhaseName; progress: string }
  | { type: "SET_RESEARCH_SOURCES"; sourceCount: number }
  | { type: "ADD_RESEARCH_SUBTOPIC"; subtopic: SubtopicProgress }
  | { type: "RESET_RESEARCH" }
  | { type: "SET_DASHBOARD"; show: boolean }
  | { type: "SET_PENDING_QUESTION"; request: UserQuestionRequest | null }
  | { type: "SET_PENDING_PLAN"; plan: WorkflowPlan | null }
  | { type: "UPSERT_WORKFLOW_STEP"; step: WorkflowStep }
  | { type: "APPEND_WORKFLOW_OUTPUT"; stepId: string; delta: string }
  | { type: "RESET_WORKFLOW" };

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
    case "STOP_STREAM":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, isStreaming: false } : m
        ),
      };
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
        cacheCreationTokens: action.cacheCreationTokens,
        cacheReadTokens: action.cacheReadTokens,
        // Partial (streaming) frames carry no cost yet — keep last known cost.
        totalCost: action.partial ? state.totalCost : action.totalCost,
      };
    case "SET_TOOL_MODE":
      return { ...state, toolMode: action.toolMode };
    case "SET_CONNECTION_STATUS":
      return { ...state, connectionStatus: action.connectionStatus };
    case "SET_RESEARCH_PHASE":
      return {
        ...state,
        research: { ...state.research, active: true, phase: action.phase, progress: action.progress },
      };
    case "SET_RESEARCH_SOURCES":
      return { ...state, research: { ...state.research, sourceCount: action.sourceCount } };
    case "ADD_RESEARCH_SUBTOPIC":
      return {
        ...state,
        research: { ...state.research, subtopics: [...state.research.subtopics, action.subtopic] },
      };
    case "RESET_RESEARCH":
      return { ...state, research: INITIAL_RESEARCH };
    case "SET_DASHBOARD":
      return { ...state, showDashboard: action.show };
    case "SET_PENDING_QUESTION":
      return { ...state, pendingQuestion: action.request };
    case "SET_PENDING_PLAN":
      return {
        ...state,
        pendingPlan: action.plan,
        ...(action.plan?.batches ? { workflowBatches: action.plan.batches } : {}),
      };
    case "UPSERT_WORKFLOW_STEP": {
      const idx = state.workflowSteps.findIndex((s) => s.id === action.step.id);
      const steps =
        idx >= 0
          ? state.workflowSteps.map((s, i) => (i === idx ? { ...s, ...action.step } : s))
          : [...state.workflowSteps, action.step];
      return { ...state, workflowSteps: steps, workflowActive: true };
    }
    case "RESET_WORKFLOW":
      return { ...state, workflowSteps: [], workflowActive: false, workflowBatches: [], workflowOutputs: {} };
    case "APPEND_WORKFLOW_OUTPUT": {
      const prev = state.workflowOutputs[action.stepId] ?? "";
      // Cap per-step buffer to keep the panel light.
      const next = (prev + action.delta).slice(-2000);
      return { ...state, workflowOutputs: { ...state.workflowOutputs, [action.stepId]: next } };
    }
    default:
      return state;
  }
}

interface AppProps {
  wsClient: WebSocketClient;
  initialSessionAlias: string;
  initialClientId: string;
}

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
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    totalCost: 0,
    toolMode: "compact",
    connectionStatus: wsClient.getStatus(),
    research: INITIAL_RESEARCH,
    showDashboard: false,
    pendingQuestion: null,
    pendingPlan: null,
    workflowSteps: [],
    workflowActive: false,
    workflowBatches: [],
    workflowOutputs: {},
  });

  // ─── Image attachments ───
  const attachmentsRef = useRef<AttachedImage[]>([]);
  const [, setAttachmentsVersion] = React.useState(0);
  const attachments = attachmentsRef.current;
  const dataDir = process.env.MOLLY_DATA_DIR || join(process.cwd(), "data");

  const addAttachment = (img: AttachedImage) => {
    attachmentsRef.current = [...attachmentsRef.current, img];
    setAttachmentsVersion((v) => v + 1);
  };

  const clearAttachments = () => {
    attachmentsRef.current = [];
    setAttachmentsVersion((v) => v + 1);
  };

  const handlePaste = useCallback(() => {
    dispatch({
      type: "ADD_MESSAGE",
      message: { id: `sys-${Date.now()}`, role: "system", content: "📋 Reading image from clipboard...", timestamp: Date.now() },
    });
    ensureUploadsDir(dataDir)
      .then((uploadsDir) => readClipboardImage(uploadsDir))
      .then((img) => {
        if (!img) {
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: `sys-${Date.now()}`, role: "system",
              content: "⚠️ No image found on clipboard. Copy an image first (e.g., Cmd+Shift+4 screenshot on macOS).",
              timestamp: Date.now(),
            },
          });
          return;
        }
        addAttachment(img);
        dispatch({
          type: "ADD_MESSAGE",
          message: {
            id: `sys-${Date.now()}`, role: "system",
            content: `✅ Image attached: ${img.fileName} (${formatFileSize(img.size)})\n   ${img.filePath}\n\nType your message and press Enter to send with the image.`,
            timestamp: Date.now(),
          },
        });
      })
      .catch((err) => {
        dispatch({
          type: "ADD_MESSAGE",
          message: { id: `sys-${Date.now()}`, role: "system", content: `❌ Failed to read clipboard: ${err.message}`, timestamp: Date.now() },
        });
      });
  }, [dataDir]);

  // ─── WebSocket message handling (extracted hook) ───
  const onConnectionStatus = useCallback((status: ConnectionStatus) => {
    dispatch({ type: "SET_CONNECTION_STATUS", connectionStatus: status });
  }, []);

  useServerMessages(
    wsClient,
    initialSessionAlias,
    dispatch as (action: { type: string; [key: string]: unknown }) => void,
    { sessionAlias: state.sessionAlias, sessionId: state.sessionId, clientId: state.clientId, research: state.research },
    onConnectionStatus,
  );

  // ─── Interrupt handler ───
  const handleInterrupt = useCallback(() => {
    if (state.sessionId) {
      wsClient.interrupt(state.sessionId);
      dispatch({ type: "SET_PROCESSING", isProcessing: false });
      dispatch({
        type: "ADD_MESSAGE",
        message: {
          id: `sys-${Date.now()}`,
          role: "system",
          content: "⚠️ Interrupted by user",
          timestamp: Date.now(),
        },
      });
    }
  }, [wsClient, state.sessionId]);

  // ─── AskUserQuestion answer handler ───
  const handleQuestionAnswer = useCallback(
    (answers: Record<string, string>, metadata?: Record<string, unknown>) => {
      if (state.pendingQuestion) {
        wsClient.sendUserQuestionResponse(state.pendingQuestion.requestId, answers, metadata);
        dispatch({ type: "SET_PENDING_QUESTION", request: null });
      }
    },
    [wsClient, state.pendingQuestion],
  );

  // ─── Workflow plan decision handler ───
  const handlePlanDecision = useCallback(
    (decision: "approve" | "modify" | "cancel", feedback?: string) => {
      if (state.pendingPlan) {
        wsClient.send({
          type: "workflow_plan_response",
          workflowId: state.pendingPlan.workflowId,
          decision,
          feedback,
        });
        dispatch({ type: "SET_PENDING_PLAN", plan: null });
      }
    },
    [wsClient, state.pendingPlan],
  );

  // ─── Dashboard toggle (Ctrl+P) ───
  useInput((input, key) => {
    if (key.ctrl && input.toLowerCase() === "p") {
      dispatch({ type: "SET_DASHBOARD", show: !state.showDashboard });
    }
  });

  // ─── Dashboard close handler ───
  const handleCloseDashboard = useCallback(() => {
    dispatch({ type: "SET_DASHBOARD", show: false });
  }, []);

  // ─── Submit handler ───
  const handleSubmit = useCallback(
    async (input: string) => {
      // Slash commands
      if (input.startsWith("/")) {
        const [command, ...args] = input.slice(1).split(" ");
        handleCommand({
          input,
          command,
          args,
          dispatch: dispatch as (action: { type: string; [key: string]: unknown }) => void,
          wsClient,
          state: {
            sessionId: state.sessionId,
            sessionAlias: state.sessionAlias,
            currentModel: state.currentModel,
            availableModels: state.availableModels,
            toolMode: state.toolMode,
            clientId: state.clientId,
          },
          handlePaste,
          addAttachment,
          clearAttachments,
          dataDir,
        });
        return;
      }

      if (state.isSpectator) {
        dispatch({
          type: "ADD_MESSAGE",
          message: {
            id: `sys-${Date.now()}`, role: "system",
            content: "You are in spectator mode — another client has the session lock",
            timestamp: Date.now(), isError: true,
          },
        });
        return;
      }

      if (state.isProcessing) return;

      // Build final message content with image attachments
      let messageContent = input;
      const currentAttachments = attachmentsRef.current;
      if (currentAttachments.length > 0) {
        const imageRefs = currentAttachments.map((img) => `\n[Attached image: ${img.filePath}]`).join("");
        messageContent = input + imageRefs;
      }

      dispatch({
        type: "ADD_MESSAGE",
        message: { id: `user-${Date.now()}`, role: "user", content: messageContent, timestamp: Date.now() },
      });
      dispatch({ type: "SET_PROCESSING", isProcessing: true });
      wsClient.sendMessage(state.sessionId, messageContent, state.currentModel);

      if (currentAttachments.length > 0) {
        clearAttachments();
      }
    },
    [wsClient, state.sessionId, state.currentModel, state.isSpectator, state.isProcessing, state.toolMode, handlePaste, dataDir],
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
      {state.showDashboard ? (
        <Dashboard
          sessionId={state.sessionId}
          sessionAlias={state.sessionAlias}
          currentModel={state.currentModel}
          onClose={handleCloseDashboard}
        />
      ) : (
        <>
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
            {state.isProcessing && !state.research.active && !state.pendingQuestion && <ThinkingIndicator isThinking={true} />}
            {state.pendingQuestion && (
              <AskUserQuestion
                request={state.pendingQuestion}
                onAnswer={handleQuestionAnswer}
              />
            )}
            {state.pendingPlan && (
              <PlanReview
                plan={state.pendingPlan}
                onDecision={handlePlanDecision}
              />
            )}
            {!state.pendingPlan && state.workflowSteps.length > 0 && (
              <WorkflowProgress steps={state.workflowSteps} batches={state.workflowBatches} outputs={state.workflowOutputs} />
            )}
          </Box>
          <StatusBar
            model={state.currentModel}
            isSpectator={state.isSpectator}
            inputTokens={state.inputTokens}
            outputTokens={state.outputTokens}
            cacheCreationTokens={state.cacheCreationTokens}
            cacheReadTokens={state.cacheReadTokens}
            totalCost={state.totalCost}
            connectionStatus={state.connectionStatus}
          />
          <InputPrompt
            onSubmit={handleSubmit}
            isDisabled={state.isSpectator || state.isProcessing || !!state.pendingQuestion}
            disabledReason={
              state.pendingQuestion
                ? "Answer the question above"
                : state.isSpectator
                ? "Spectator mode"
                : state.isProcessing
                ? "Processing..."
                : undefined
            }
            initialHistory={inputHistory}
            availableModels={state.availableModels}
            attachments={attachments}
            onClearAttachments={clearAttachments}
            onPaste={handlePaste}
            isProcessing={state.isProcessing}
            onInterrupt={handleInterrupt}
          />
        </>
      )}
    </Box>
  );
}
