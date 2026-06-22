import React, { useReducer, useCallback, useMemo, useRef } from "react";
import { Box, Static, useInput, useStdout } from "ink";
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
import { registerCoCopilotFeature } from "../features/co-copilot/index.js";
import { registerCronFeature } from "../features/cron/index.js";
import { exitCoCopilot } from "../features/co-copilot/client/switch.js";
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
registerCoCopilotFeature();
registerCronFeature();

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

/** A render-ready group: a user bubble, a system line, or an assistant turn
 *  (assistant text + its trailing tool calls). Produced by `groupedMessages`. */
type GroupItem =
  | { type: "user"; message: Message }
  | { type: "assistant"; assistant?: Message; tools: Message[] }
  | { type: "system"; message: Message };

interface State {
  messages: Message[];
  /** Submitted inputs (messages AND slash commands) for ↑/↓ recall. Client-local, chronological. */
  inputHistory: string[];
  isProcessing: boolean;
  currentModel: string;
  availableModels: string[];
  /** Runtime dataDir from the server (config_update); used for uploads path. */
  dataDir: string;
  /** Per-session working directory from the server (cwd msg); base for path completion. */
  cwd: string;
  sessionAlias: string;
  sessionId: string;
  clientId: string;
  isSpectator: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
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
  coCopilotMode: boolean;
  previousSessionAlias: string | null;
}

type Action =
  | { type: "ADD_MESSAGE"; message: Message }
  | { type: "ADD_INPUT_HISTORY"; input: string }
  | { type: "UPDATE_MESSAGE"; id: string; content: string }
  | { type: "UPDATE_TOOL_MESSAGE"; toolId: string; toolOutput: string }
  | { type: "CLEAR_MESSAGES" }
  | { type: "SET_PROCESSING"; isProcessing: boolean }
  | { type: "STOP_STREAM"; id: string }
  | { type: "SET_MODEL"; currentModel: string }
  | { type: "SET_AVAILABLE_MODELS"; availableModels: string[] }
  | { type: "SET_DATA_DIR"; dataDir: string }
  | { type: "SET_CWD"; cwd: string }
  | { type: "SET_SESSION_INFO"; sessionAlias: string; sessionId: string; clientId: string; isSpectator: boolean }
  | { type: "SET_USAGE"; inputTokens: number; outputTokens: number; cacheCreationTokens: number; cacheReadTokens: number; partial?: boolean }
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
  | { type: "RESET_WORKFLOW" }
  | { type: "ENTER_COCOPILOT"; previousAlias: string }
  | { type: "EXIT_COCOPILOT" };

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
    case "ADD_INPUT_HISTORY": {
      const input = action.input;
      // Skip empties and consecutive duplicates (bash ignoredups-style).
      if (!input.trim()) return state;
      if (state.inputHistory[state.inputHistory.length - 1] === input) return state;
      return { ...state, inputHistory: [...state.inputHistory, input] };
    }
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
      // Reset recall history alongside the transcript. On session switches the
      // following `session_history` re-seeds it; on `/clear` it intentionally resets.
      return { ...state, messages: [], inputHistory: [] };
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
    case "SET_DATA_DIR":
      return { ...state, dataDir: action.dataDir };
    case "SET_CWD":
      return { ...state, cwd: action.cwd };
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
    case "ENTER_COCOPILOT":
      return { ...state, coCopilotMode: true, previousSessionAlias: action.previousAlias };
    case "EXIT_COCOPILOT":
      return { ...state, coCopilotMode: false, previousSessionAlias: null };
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
    inputHistory: [],
    isProcessing: false,
    currentModel: "",
    availableModels: [],
    dataDir: process.env.MOLLY_DATA_DIR || join(process.cwd(), "data"),
    cwd: process.cwd(),
    sessionAlias: initialSessionAlias,
    sessionId: "",
    clientId: initialClientId,
    isSpectator: false,
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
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
    coCopilotMode: false,
    previousSessionAlias: null,
  });

  // ─── Image attachments ───
  const attachmentsRef = useRef<AttachedImage[]>([]);
  const [, setAttachmentsVersion] = React.useState(0);
  const attachments = attachmentsRef.current;
  // Resolved by the server (config_update) so client uploads land in the same
  // dataDir the agent reads from. Falls back to the cwd default until received.
  const dataDir = state.dataDir;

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

  // ─── Dashboard toggle (Ctrl+P) + co-copilot exit (Esc) ───
  useInput((input, key) => {
    if (key.ctrl && input.toLowerCase() === "p") {
      dispatch({ type: "SET_DASHBOARD", show: !state.showDashboard });
      return;
    }
    // Esc returns from the co-copilot session to the main session, but only
    // when idle (don't steal Esc from pending question/plan or in-flight input).
    if (
      key.escape &&
      state.coCopilotMode &&
      !state.showDashboard &&
      !state.isProcessing &&
      !state.pendingQuestion &&
      !state.pendingPlan
    ) {
      exitCoCopilot(
        wsClient,
        dispatch as (action: { type: string; [key: string]: unknown }) => void,
        state.previousSessionAlias,
        state.sessionId,
      );
    }
  });

  // ─── Dashboard close handler ───
  const handleCloseDashboard = useCallback(() => {
    dispatch({ type: "SET_DASHBOARD", show: false });
  }, []);

  // ─── Submit handler ───
  const handleSubmit = useCallback(
    async (input: string) => {
      // Record into ↑/↓ recall history first — covers both slash commands and
      // plain messages. Commands return early below and never reach state.messages,
      // so this dedicated history is the only place they get captured.
      dispatch({ type: "ADD_INPUT_HISTORY", input });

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
            coCopilotMode: state.coCopilotMode,
            previousSessionAlias: state.previousSessionAlias,
            cwd: state.cwd,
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
    const groups: GroupItem[] = [];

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

  // Input history for ↑/↓ recall — includes both messages and slash commands,
  // captured on submit (see handleSubmit) and seeded from session_history on join.
  const inputHistory = state.inputHistory;

  const { stdout } = useStdout();

  // Renders a single group. `maxLines` caps the body height and is passed ONLY
  // for the live (streaming) group so the managed region fits the terminal.
  const renderGroup = (group: GroupItem, idx: number, maxLines?: number) => {
    if (group.type === "user") {
      return <UserBubble key={group.message.id} message={group.message} />;
    }
    if (group.type === "system") {
      return <MessageDisplay key={group.message.id} message={group.message} cwd={state.cwd} />;
    }
    return (
      <MessageGroup
        key={group.assistant?.id || `tools-${group.tools[0]?.id || idx}`}
        assistant={group.assistant}
        tools={group.tools}
        toolMode={state.toolMode}
        cwd={state.cwd}
        maxLines={maxLines}
      />
    );
  };

  // A turn in flight keeps its (still-mutating) last group in Ink's managed
  // region; the moment the turn finishes (isProcessing=false) EVERY group is
  // committed to <Static> — written once to native scrollback, never repainted.
  // The previous code kept the last group in the managed region even after it
  // completed, so a finished (possibly tall) response lingered there and every
  // later repaint (a keystroke, pressing Enter, a spinner tick) re-emitted it;
  // on terminals shorter than the response Ink can't clear the scrolled-off
  // lines, flooding the "🤖 Molly" header into scrollback.
  const finalizedGroups = useMemo(
    () =>
      state.isProcessing
        ? groupedMessages.slice(0, Math.max(0, groupedMessages.length - 1))
        : groupedMessages,
    [groupedMessages, state.isProcessing],
  );
  const lastGroup =
    state.isProcessing && groupedMessages.length > 0
      ? groupedMessages[groupedMessages.length - 1]
      : null;
  // Cap the live group's body so the managed region (live group + spinner +
  // status + input) stays within the terminal height while streaming — see
  // MessageGroup.maxLines. Generous reserve so it only kicks in for responses
  // taller than the window; the full text is shown once committed to <Static>.
  const liveMaxLines = Math.max(4, (stdout?.rows || 24) - 11);

  return (
    <Box flexDirection="column" height="100%">
      {/* Finalized history is committed to the terminal's native scrollback via
          <Static> and is never re-rendered by Ink. This is what lets the user
          scroll up freely — without it, every redraw (a stream delta, the
          spinner tick, a token-count update) repaints the entire transcript and
          yanks the viewport back to the top. Static stays mounted across the
          dashboard toggle so toggling never re-dumps history. Only the last
          (still-mutating) group and the live UI below remain in Ink's managed
          region. */}
      <Static items={finalizedGroups}>{renderGroup}</Static>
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
            {lastGroup && renderGroup(lastGroup, groupedMessages.length - 1, liveMaxLines)}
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
            connectionStatus={state.connectionStatus}
            coCopilotMode={state.coCopilotMode}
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
            cwd={state.cwd}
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
