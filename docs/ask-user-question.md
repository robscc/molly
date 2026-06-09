# AskUserQuestion 功能实现文档

## 概述

为 Molly 适配了 Claude Agent SDK 的 `AskUserQuestion` 工具，使 AI 能够在执行过程中向用户提出交互式问题，用户通过终端 UI 选择答案后，AI 继续执行。

## 功能特性

- ✅ **交互式问题 UI**：支持 1-4 个问题，每个问题 2-4 个选项
- ✅ **键盘导航**：使用 ↑↓ 箭头键选择，Enter 确认，数字键快速选择
- ✅ **多选支持**：问题可以配置为单选或多选模式
- ✅ **实时响应**：用户选择后立即返回给 SDK，AI 继续执行
- ✅ **超时处理**：5 分钟无响应自动超时
- ✅ **多客户端支持**：所有连接到同一 session 的客户端都能看到问题

## 实现架构

### 1. 协议层 (`src/shared/protocol.ts`)

新增消息类型：

```typescript
// Client → Server
type ClientMessage =
  | ...
  | { type: "user_question_response"; requestId: string; answers: Record<string, string>; metadata?: Record<string, unknown> };

// Server → Client
type ServerMessage =
  | ...
  | { type: "ask_user_question"; sessionId: string; request: UserQuestionRequest };

// 数据结构
interface QuestionOption {
  label: string;
  description: string;
  preview?: string;
}

interface Question {
  question: string;
  header: string;
  options: QuestionOption[];
  multiSelect: boolean;
  selected?: boolean;
}

interface UserQuestionRequest {
  requestId: string;
  questions: Question[];
  toolUseId: string;
  metadata?: Record<string, unknown>;
}
```

### 2. 服务端实现

#### 2.1 问题管理器 (`src/server/ask-user-manager.ts`)

负责管理待回答的问题请求：

```typescript
// 创建问题请求并等待用户响应
async function askUserQuestion(
  questions: Question[],
  toolUseId: string,
  onAsk: (request: UserQuestionRequest) => void,
  timeoutMs: number = 300_000
): Promise<{ answers: Record<string, string>; metadata?: Record<string, unknown> }>

// 响应问题请求
function respondToQuestion(
  requestId: string,
  answers: Record<string, string>,
  metadata?: Record<string, unknown>
): boolean

// 取消所有待处理的问题（如会话断开时）
function cancelAllPendingQuestions(reason: string): void
```

**实现细节**：
- 使用 `Map<string, Promise>` 存储待处理的问题
- 每个问题请求有唯一的 `requestId`
- 支持超时自动取消（默认 5 分钟）
- 线程安全的并发访问

#### 2.2 WebSocket 处理器 (`src/server/ws-handler.ts`)

处理客户端的响应消息：

```typescript
case "user_question_response": {
  const { requestId, answers, metadata } = message;
  const success = respondToQuestion(requestId, answers, metadata);
  if (!success) {
    sendToClient(connection, {
      type: "error",
      message: `Question request not found or already answered: ${requestId}`,
    });
  }
  break;
}
```

#### 2.3 Query 执行器 (`src/server/query-executor.ts`)

在查询完成后清理待处理的问题：

```typescript
} finally {
  // Clean up abort controller
  this.activeQueries.delete(clientId);
  // Cancel any pending questions
  cancelAllPendingQuestions("Query completed");
}
```

### 3. SDK 集成

#### 3.1 上下文状态 (`src/context/types.ts`)

添加服务端消息回调：

```typescript
export type ContextState = {
  ...
  /** Callback to send messages to the client (for AskUserQuestion, etc.) */
  onServerMessage?: (message: ServerMessage) => void;
  ...
};
```

#### 3.2 Pipeline (`src/context/pipeline.ts`)

传递回调函数：

```typescript
export async function runPipeline(params: {
  ...
  onServerMessage?: (message: ServerMessage) => void;
  ...
}): Promise<{ options: Options; sessionId: string }>
```

#### 3.3 Build Options Hook (`src/context/hooks/build-options.ts`)

注册 `PreToolUse` hook 拦截 `AskUserQuestion` 工具：

```typescript
hooks: {
  PreToolUse: [
    {
      matcher: "AskUserQuestion",
      hooks: [
        async (input: HookInput): Promise<HookJSONOutput> => {
          if (input.hook_event_name === "PreToolUse") {
            const toolInput = input.tool_input as { questions?: Question[] };
            if (toolInput.questions && state.onServerMessage) {
              try {
                // 发送问题到客户端并等待响应
                const { answers, metadata } = await askUserQuestion(
                  toolInput.questions,
                  input.tool_use_id,
                  (request) => {
                    state.onServerMessage!({
                      type: "ask_user_question",
                      sessionId: state.sessionId,
                      request,
                    });
                  }
                );

                // 返回更新后的输入（包含用户答案）
                return {
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse",
                    permissionDecision: "allow",
                    updatedInput: {
                      ...toolInput,
                      answers,
                      metadata,
                    },
                  },
                };
              } catch (err) {
                console.error("[AskUserQuestion] Error:", err);
                return {
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse",
                    permissionDecision: "deny",
                    permissionDecisionReason: `Failed to get user response: ${err instanceof Error ? err.message : String(err)}`,
                  },
                };
              }
            }
          }
          return {
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "allow",
            },
          };
        },
      ],
    },
  ],
  ...
}
```

**关键点**：
- 使用 `matcher: "AskUserQuestion"` 只拦截特定工具
- 通过 `updatedInput` 将用户答案注入到工具输入中
- 错误时返回 `deny` 并提供原因

### 4. 客户端实现

#### 4.1 WebSocket 客户端 (`src/client/ws-client.ts`)

添加发送响应的方法：

```typescript
sendUserQuestionResponse(
  requestId: string,
  answers: Record<string, string>,
  metadata?: Record<string, unknown>,
) {
  this.send({
    type: "user_question_response",
    requestId,
    answers,
    metadata,
  });
}
```

#### 4.2 消息处理器 (`src/client/hooks/useServerMessages.ts`)

处理服务端发来的问题：

```typescript
case "ask_user_question":
  // 显示交互式问题 UI 并等待用户响应
  dispatch({
    type: "SET_PENDING_QUESTION",
    request: message.request,
  });
  break;
```

#### 4.3 应用状态 (`src/client/App.tsx`)

添加待处理问题的状态管理：

```typescript
interface State {
  ...
  pendingQuestion: UserQuestionRequest | null;
}

type Action =
  | ...
  | { type: "SET_PENDING_QUESTION"; request: UserQuestionRequest | null };

// Reducer
case "SET_PENDING_QUESTION":
  return { ...state, pendingQuestion: action.request };

// 答案处理器
const handleQuestionAnswer = useCallback(
  (answers: Record<string, string>, metadata?: Record<string, unknown>) => {
    if (state.pendingQuestion) {
      wsClient.sendUserQuestionResponse(state.pendingQuestion.requestId, answers, metadata);
      dispatch({ type: "SET_PENDING_QUESTION", request: null });
    }
  },
  [wsClient, state.pendingQuestion],
);

// 渲染组件
{state.pendingQuestion && (
  <AskUserQuestion
    request={state.pendingQuestion}
    onAnswer={handleQuestionAnswer}
  />
)}
```

**UI 交互**：
- 问题显示时禁用输入框（`isDisabled={!!state.pendingQuestion}`）
- 隐藏思考指示器，避免干扰
- 用户回答后自动清除待处理问题

#### 4.4 问题组件 (`src/client/components/AskUserQuestion.tsx`)

完整的交互式 UI 组件：

```typescript
export function AskUserQuestion({ request, onAnswer }: AskUserQuestionProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedOptionIndex, setSelectedOptionIndex] = useState(0);

  useInput((input, key) => {
    if (key.upArrow) {
      setSelectedOptionIndex((prev) => (prev > 0 ? prev - 1 : options.length - 1));
    } else if (key.downArrow) {
      setSelectedOptionIndex((prev) => (prev < options.length - 1 ? prev + 1 : 0));
    } else if (key.return) {
      // 选择当前选项
      const selectedOption = options[selectedOptionIndex];
      const newAnswers = { ...answers, [currentQuestion.question]: selectedOption.label };
      setAnswers(newAnswers);

      if (currentIndex < questions.length - 1) {
        // 移动到下一个问题
        setCurrentIndex(currentIndex + 1);
        setSelectedOptionIndex(0);
      } else {
        // 所有问题已回答
        onAnswer(newAnswers, request.metadata);
      }
    } else if (input >= "1" && input <= "9") {
      // 数字键快速选择
      const index = parseInt(input) - 1;
      if (index < options.length) {
        const selectedOption = options[index];
        const newAnswers = { ...answers, [currentQuestion.question]: selectedOption.label };
        setAnswers(newAnswers);

        if (currentIndex < questions.length - 1) {
          setCurrentIndex(currentIndex + 1);
          setSelectedOptionIndex(0);
        } else {
          onAnswer(newAnswers, request.metadata);
        }
      }
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
      <Text bold color="cyan">
        ❓ Question {currentIndex + 1} of {questions.length}
      </Text>
      <Text bold color="white">
        {currentQuestion.header && `[${currentQuestion.header}] `}
        {currentQuestion.question}
      </Text>
      {options.map((option, index) => (
        <Text key={index} color={index === selectedOptionIndex ? "green" : "gray"}>
          {index === selectedOptionIndex ? "▶ " : "  "}
          <Text color="yellow">{index + 1}.</Text> {option.label}
          {option.description && (
            <Text color="gray"> — {option.description}</Text>
          )}
        </Text>
      ))}
      <Text dimColor>
        ↑↓ Navigate • Enter Select • 1-{options.length} Quick Select
      </Text>
    </Box>
  );
}
```

**UI 特性**：
- 使用 Ink 组件库构建终端 UI
- 青色边框突出显示问题区域
- 绿色高亮当前选中项
- 黄色数字标签便于快速选择
- 底部提示操作方式

## 数据流

```
1. AI 调用 AskUserQuestion 工具
   ↓
2. SDK 触发 PreToolUse hook
   ↓
3. Hook 调用 askUserQuestion() 创建问题请求
   ↓
4. 通过 onServerMessage 回调发送 ask_user_question 消息到客户端
   ↓
5. 客户端 useServerMessages 处理消息，dispatch SET_PENDING_QUESTION
   ↓
6. App 渲染 AskUserQuestion 组件，禁用输入框
   ↓
7. 用户使用键盘选择答案，点击 Enter
   ↓
8. 组件调用 onAnswer 回调
   ↓
9. handleQuestionAnswer 发送 user_question_response 到服务端
   ↓
10. ws-handler 调用 respondToQuestion() 解析 Promise
    ↓
11. Hook 收到用户答案，返回 updatedInput
    ↓
12. SDK 继续执行工具（带用户答案）
    ↓
13. AI 继续生成回复
```

## 使用示例

### 在 Agent 中使用

```typescript
// Agent 代码中
const questions = [
  {
    question: "你想使用哪个部署环境？",
    header: "环境",
    options: [
      { label: "development", description: "开发环境" },
      { label: "staging", description: "预发布环境" },
      { label: "production", description: "生产环境" },
    ],
    multiSelect: false,
  },
];

const result = await tools.askUserQuestion({ questions });
console.log("用户选择:", result.answers);
```

### 用户界面

```
┌────────────────────────────────────────┐
│ ❓ Question 1 of 1                     │
│                                        │
│ [环境] 你想使用哪个部署环境？           │
│                                        │
│ ▶ 1. development — 开发环境            │
│   2. staging — 预发布环境              │
│   3. production — 生产环境             │
│                                        │
│ ↑↓ Navigate • Enter Select • 1-3 ...   │
└────────────────────────────────────────┘
```

## 测试建议

1. **单问题测试**：验证单个问题的选择和响应
2. **多问题测试**：验证多个问题的顺序和答案收集
3. **键盘导航测试**：测试 ↑↓ 箭头键和数字键
4. **超时测试**：验证 5 分钟超时自动取消
5. **多客户端测试**：多个客户端连接时的问题显示
6. **错误处理测试**：模拟网络断开、响应失败等场景

## 已知限制

1. **不支持多选**：当前实现仅支持单选，虽然协议支持 `multiSelect`
2. **不支持预览**：`preview` 字段已定义但未在 UI 中显示
3. **同步阻塞**：问题显示时 AI 执行暂停，直到用户回答或超时
4. **无取消机制**：用户无法主动取消问题（只能等待超时）

## 未来改进

1. **多选支持**：实现多选 UI 和答案收集
2. **预览渲染**：显示选项的预览内容（如代码片段、配置示例）
3. **自定义输入**：支持 "其他" 选项，允许用户输入自定义值
4. **问题历史**：记录已回答的问题和答案
5. **取消按钮**：添加取消问题的快捷键（如 Ctrl+C）
6. **多语言支持**：根据用户语言显示问题文本

## 相关文件

- `src/shared/protocol.ts` - 协议定义
- `src/server/ask-user-manager.ts` - 问题管理器
- `src/server/ws-handler.ts` - WebSocket 消息处理
- `src/server/query-executor.ts` - 查询执行器
- `src/context/types.ts` - 上下文类型
- `src/context/pipeline.ts` - Pipeline 实现
- `src/context/hooks/build-options.ts` - Hook 实现
- `src/client/ws-client.ts` - WebSocket 客户端
- `src/client/hooks/useServerMessages.ts` - 消息处理器
- `src/client/App.tsx` - 应用状态和渲染
- `src/client/components/AskUserQuestion.tsx` - 问题 UI 组件

## 调试技巧

1. **查看服务端日志**：
   ```bash
   # 查看问题请求创建和响应
   grep -i "askuser" logs/server.log
   ```

2. **检查 WebSocket 消息**：
   ```bash
   # 使用 wscat 监听消息
   wscat -c ws://localhost:3000/ws
   ```

3. **客户端状态**：
   ```typescript
   // 在浏览器控制台查看
   console.log("Pending question:", state.pendingQuestion);
   ```

4. **Hook 调试**：
   ```typescript
   // 在 build-options.ts 中添加日志
   console.log("[AskUserQuestion] Hook triggered:", input);
   console.log("[AskUserQuestion] User answers:", answers);
   ```

## 总结

AskUserQuestion 功能通过 PreToolUse hook 拦截 SDK 工具调用，使用 WebSocket 实现服务端和客户端的异步通信，提供完整的交互式问题 UI。该功能使 AI 能够在执行过程中主动征求用户意见，提升了 Agent 的交互性和灵活性。
