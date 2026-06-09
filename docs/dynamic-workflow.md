# Dynamic Workflow 设计方案

> 状态:草案 v0.2 ｜ 作者:Molly ｜ 日期:2026-06-02
>
> **实现进度(2026-06-03)**:M0–M5 已实现并测试(规划→审批→并行执行→实时进度/下钻/单步停→
> 硬暂停/恢复→Dashboard Workflow tab)。M6(DingTalk bot 适配)待做。
> **重要修正**:规划→执行**不是两段式 resume**,而是 ExitPlanMode 批准后**同一 query 连续流**
> (详见 §3.3 的实现说明);仅 pause→resume 用会话级 `resume`。文中个别"两段式"措辞以 §3.3 为准。
>
> 本文从产品方案出发,设计 Molly 的「Dynamic Workflow」能力:让 Molly 面对复杂任务时,
> 能够**自主拆解**成多步骤计划、经**用户审批**后,以**每步一个 subagent** 的方式编排执行,
> 支持**并行执行**,并提供**子 agent 实时进度**与**强可观测性**,全程可中断。
> 设计参考 Claude Code 的 Plan Mode / Tasks / Subagent 三大机制,
> 并落在 Molly 现有的「5 步上下文流水线 + Server-Client + SDK query()」架构之上。
>
> **v0.2 变更**:新增 §3.5 并行执行模型、§3.6 子 agent 实时进度与可观测性,
> 并据此扩充协议(§3.3)、状态机(§3.2)、安全(§4)与里程碑(§5)。
> 这三块对应需求:① workflow 支持并行;② 实时查看子 agent 进度;③ 可观测性加强。

---

## 1. 产品方案(Product)

### 1.1 问题陈述

Molly 目前是「单轮 query 驱动」:用户发一条消息 → 流水线组装上下文 → 一次 `query()` →
模型在一个上下文里把所有事做完。这对简单任务没问题,但面对复杂任务时有三个痛点:

1. **不可控**:复杂任务模型一口气做完,用户无法在执行前看到"它打算怎么做",
   等发现方向错了,token 和时间已经花掉。
2. **不可观测**:多步骤任务挤在一个流式输出里,用户看不清"现在做到第几步、还剩几步"。
3. **上下文污染**:所有子任务共享一个上下文窗口,长任务很快撑爆 context,
   且无关信息互相干扰,质量下降。

### 1.2 目标用户与场景

| 用户 | 场景 | 期望 |
|------|------|------|
| 终端 CLI 用户 | "帮我把这个模块从 REST 迁移到 GraphQL" | 先看计划再批准,逐步执行,随时叫停 |
| DingTalk bot 用户 | "调研 X 技术并产出对比报告" | 看到分阶段进度,而不是干等一个空卡片 |
| 开发者 | 把高频复杂任务沉淀成可复用的工作流 | 自主拆解的结果可被观察、调优 |

### 1.3 核心形态(已确认)

经需求确认,本期形态为:

- **自主拆解执行** —— 模型读懂任务后自己生成多步计划,而非开发者预定义模板。
- **每步一个 subagent** —— 每个步骤是一个**独立上下文**的子 agent(类 Claude Code 的 Task),
  步骤之间通过结果传递串联,主 agent 负责编排。
- **支持并行执行** —— 无依赖的步骤可**并行派发**多个 subagent 同时跑;有依赖的串行。
  并行是模型驱动的(主 agent 在一个 turn 内并行发起多个 `Task`),计划里显式标注依赖关系(见 §3.5)。
- **plan 需审批** —— 计划生成后**必须用户确认**才进入执行(类 Claude Code 的 ExitPlanMode 审批门)。
  计划中会展示并行分组,用户审批时即可看到"哪些步骤会并行"。
- **子 agent 实时可观测** —— 执行期可实时查看每个 subagent 的进度:当前在做什么(`last_tool_name`)、
  已用 token / 工具调用次数 / 耗时,甚至下钻看其流式输出与完整 transcript(见 §3.6)。

> 非目标(本期不做):可视化拖拽编排器、跨会话的工作流模板库、步骤的条件分支/循环 DSL。
> 这些留待后续版本,见 §6。

### 1.4 产品体验(用户视角的完整旅程)

```
用户输入复杂任务
      │
      ▼
┌───────────────────────────┐
│ 阶段 A:规划(Planning)    │  Molly 进入只读规划模式,探索代码/资料,
│  🔍 只读,不改任何东西     │  产出结构化计划(步骤 + 每步要做什么 + 依赖/并行分组)
└───────────────────────────┘
      │
      ▼
┌───────────────────────────┐
│ 阶段 B:审批(Approval)    │  CLI:弹出计划卡片(含并行分组)[批准] [修改] [取消]
│  ⏸ 阻塞,等用户决定        │  Bot:推送计划卡片,用户回复"批准/调整"
└───────────────────────────┘
      │ 批准
      ▼
┌──────────────────────────────────────────────────────────┐
│ 阶段 C:执行(Execution)—— 支持并行 + 实时进度          │
│                                                          │
│  并行组 ①(同时跑):                                     │
│   ▸ Step 1 [research]  ⏳ 73% · 1.2k tok · WebSearch     │
│   ▸ Step 2 [research]  ⏳ 进行中 · 0.8k tok · Read       │
│  ────────────────────────────────────────────           │
│  依赖组 ②(等 ①):                                       │
│   ▸ Step 3 [implement] ⏸ 等待中(依赖 Step 1,2)        │
│                                                          │
│  ↳ 可点开任一步看子 agent 的实时流式输出 / transcript     │
│  ↳ 可单独叫停某个 subagent,或全部中断                    │
└──────────────────────────────────────────────────────────┘
      │
      ▼
┌───────────────────────────┐
│ 阶段 D:汇总(Summary)     │  主 agent 汇总各步结果,产出最终交付物
└───────────────────────────┘
```

#### 关键交互细节

- **进入工作流的两种方式**
- **进入工作流:仅显式命令唤醒(不靠自动判断)**
  - 用户**主动**输入 `/workflow <任务>` 才进入工作流状态机。**没有隐式触发**——
    模型不会自己判断"这个任务复杂、要不要走工作流"。这样行为可预期、用户完全掌控。
  - 普通消息走原有单轮 query,完全不受影响;只有 `/workflow` 这个命令是工作流入口。
  - 完整命令清单见 §1.6。

- **审批门的三个选项**
  - **批准**:进入执行。
  - **修改**:用户用自然语言提修改意见("第 2 步不用动数据库"),模型重新出计划,再次审批。
  - **取消**:放弃,回到普通对话。

- **执行期的控制**:用户随时可
  - **暂停**(`/workflow pause`):**立即停掉所有正在跑的 subagent、马上释放资源**,工作流挂起;
    已完成产物保留,被中断步骤待 resume 时重跑(硬暂停,见 §3.8);
  - **恢复**(`/workflow resume`):从断点继续(被中断步骤重跑,已完成步骤不重跑);
  - **中断**(`/workflow stop`):整体终止,或 `stop <step>` 停单个并行步;
  - **下钻**(`/workflow inspect <step>`):看某个 subagent 的实时输出/transcript。

- **失败处理**:某步 subagent 失败时,**不静默吞掉**(复用我们刚修的错误暴露原则),
  向用户展示该步错误,并询问:[重试该步] / [跳过该步] / [终止工作流]。

### 1.5 命令清单(显式唤醒)

工作流是一个**会话级单实例**状态机(同一会话同时只有一个活跃工作流)。
所有交互通过 `/workflow` 主命令及其子命令,登记进 `src/shared/commands.ts`(自动补全 + 执行)。

| 命令 | 作用 | 落地 |
|------|------|------|
| `/workflow <任务>` | **唤醒**:开一个新工作流,进入规划→审批→执行 | 主入口;若已有活跃工作流,提示先 `stop`/`resume` 或确认覆盖 |
| `/workflow status` | 查看当前工作流的步骤、依赖/并行分组、各步实时进度 | 渲染 WorkflowProgress 面板 |
| `/workflow pause` | **暂停(硬)**:立即停掉在跑 subagent、释放资源,状态置 `PAUSED`;被中断步骤标回 pending | Molly 编排层实现 + 对在跑 task 调 `StopTask`(SDK 无原生 task pause,见 §3.8) |
| `/workflow resume` | **恢复**:从断点继续——被中断步骤重跑,已完成不重跑 | 利用 SDK 会话级 `resume` 重起 query(见 §3.8) |
| `/workflow stop [<step>]` | **中断**:无参=整体终止;带 step=停单个并行步 | `query.interrupt()` / 单步 `StopTask`(需 streaming input §3.7) |
| `/workflow inspect <step>` | **下钻**:看某 subagent 的实时输出与完整 transcript | `getSubagentMessages(sessionId, agentId)`(见 §3.6.3) |

> 单会话单工作流:`/workflow <任务>` 在已有活跃工作流时**不直接新建**,而是提示用户
> 当前已有工作流(状态/进度),让其选择 [先停止再新建] / [查看 status] / [取消]。
> 这避免状态错乱,也符合"显式、可预期"的设计取向。
>
> DingTalk bot 无斜杠命令补全,用**文本前缀**等价触发(如发"workflow 调研 X"、"workflow pause"),
> 或用卡片按钮(暂停/恢复/停止),见 §3.3 (8)。

### 1.6 衡量成功(指标)

- 复杂任务的「方向纠偏」前置率:审批阶段被"修改/取消"的比例(说明审批门发挥了价值)。
- 工作流完成率:批准后跑到"汇总"的比例。
- 每步上下文占用:对比单轮模式,长任务的峰值 context 是否下降。
- 复用 Dashboard 增加一个 Workflow tab 展示上述指标。


---

## 2. 为什么参考 Claude Code(设计依据)

Claude Code 已经把这套模式跑通,且**这些能力大部分是 Agent SDK 原生提供的**,
Molly 装的 `@anthropic-ai/claude-agent-sdk` 就支持。映射关系:

| 产品阶段 | Claude Code 机制 | SDK 原生支持(已在本仓库 sdk.d.ts 验证) |
|----------|------------------|------------------------------------------|
| A 规划 | Plan Mode | `Options.permissionMode: 'plan'`(只读强制)+ `planModeInstructions`(自定义规划提示词) |
| B 审批 | ExitPlanMode 审批门 | `ExitPlanMode` 工具 → 触发 `PermissionRequest`,执行被阻塞直到用户决定 |
| C 执行 | Task / Subagent | `Options.agents: Record<string, AgentDefinition>` 定义子 agent;`Task`/`Agent` 工具派发(`subagent_type`/`prompt`/`description`) |
| **并行执行** | 单 turn 多 Task 并发 + 后台任务 | **模型驱动并发**(主 agent 一个 turn 发多个 `Task`);`AgentDefinition.background: true`(后台 fire-and-forget,完成发 `task_notification`);`query.backgroundTasks(toolUseId?)` 运行时转后台;`StopTask` 单独停某任务 |
| 进度追踪 | Tasks(原 TodoWrite) | 内置工具 `TaskCreate/TaskUpdate/TaskList/TaskGet`;流式消息 `SDKTaskStarted/Updated/Progress/NotificationMessage` |
| **实时子 agent 进度** | 任务面板逐 agent 进度 | `SDKTaskProgressMessage`(`task_id`/`subagent_type`/`usage{total_tokens,tool_uses,duration_ms}`/`last_tool_name`/`summary`);`SDKToolProgressMessage`(`parent_tool_use_id`/`task_id` → 把子 agent 内的工具调用归属到对应步骤) |
| **强可观测** | 子 agent transcript + 上下文用量 | Hook `SubagentStart/SubagentStop`(带 `agent_id`/`agent_type`);`getSubagentMessages(sessionId, agentId)` 读子 agent 完整对话;`query.getContextUsage()` 上下文分类用量;assistant/user 消息的 `parent_tool_use_id` 做 token 级归属 |

**关键结论:Molly 几乎不需要自己造编排引擎,连"并行"和"实时进度"都是 SDK 原生提供的**,主要工作是:
(1) 在流水线里开启 plan 模式并注入工作流提示词(提示词里要求模型标注步骤依赖,以驱动并行);
(2) 用 `PermissionRequest` hook 把审批门接到现有的 `AskUserQuestion` UI 通道;
(3) 定义子 agent;
(4) 把 SDK 的 task/subagent 流式消息(含 `task_id` 归属)翻译成 Molly 的 `ServerMessage`,
    前端按 `task_id` 分"泳道"渲染并行进度;
(5) 暴露下钻接口(`getSubagentMessages` / `getContextUsage`)给可观测面板。

> **重要实现约束(贯穿全文)**:`Query` 的控制方法(`interrupt()`、`setPermissionMode()`、
> `backgroundTasks()`、`getContextUsage()` 等)**仅在 streaming input 模式下可用**
> (见 sdk.d.ts:2165 "only supported when streaming input/output is used")。
> Molly 现在是用**字符串 prompt** 调 `query()`(非 streaming input),拿不到这些控制能力。
> 因此实现并行中断、单步停止、运行时转后台、实时上下文用量等功能前,
> **需要先把 `query()` 调用切换为 streaming input(AsyncIterable 输入)模式**。
> 这是本期一个前置技术改造,见 §3.7。

---

## 3. 技术方案(Technical Design)

### 3.1 总览:落在现有架构上

```
用户消息(/workflow ...)
      │
      ▼
┌──────────────────────────────────────────────────────────────┐
│ 上下文流水线(已存在的 5 步)                                  │
│  baseConfig → resolveAgent → injectMemory → injectWiki        │
│            → buildOptions ★ 在这里注入工作流配置               │
│                                                              │
│  ★ buildOptions 新增:                                         │
│    - permissionMode: 'plan'(当处于规划阶段)                  │
│    - planModeInstructions: <Molly 工作流规划提示词>           │
│    - agents: { research, implement, verify, ... }(子 agent)  │
│    - hooks.PreToolUse[matcher=ExitPlanMode] → 审批门          │
│    - hooks.SubagentStart / SubagentStop → 进度广播            │
└──────────────────────────────────────────────────────────────┘
      │
      ▼  query({ prompt, options })
┌──────────────────────────────────────────────────────────────┐
│ query-executor:流式循环                                       │
│  - 识别 SDKTaskStarted/Updated/Progress → 广播 workflow_step  │
│  - 识别 ExitPlanMode 的 PermissionRequest → 广播 plan_review  │
│  - 错误子类型一律暴露(复用刚修复的逻辑)                      │
└──────────────────────────────────────────────────────────────┘
      │  ServerMessage(WebSocket / DingTalk 卡片)
      ▼
┌──────────────────────────────────────────────────────────────┐
│ 前端渲染                                                       │
│  - PlanReview 组件(批准/修改/取消)—— 复用 AskUserQuestion 范式 │
│  - WorkflowProgress 组件(步骤列表 + 状态)—— 复用 Research 范式  │
└──────────────────────────────────────────────────────────────┘
```

> 设计原则:**不新增编排引擎、不新增独立服务**。Dynamic Workflow 是流水线的一种"配置档位"
> + 几个新的 ServerMessage 类型 + 两个前端组件。与 `AskUserQuestion`、`Deep Research` 的
> 接入方式同构,降低实现与维护成本。

### 3.2 状态机

工作流是一个**会话级单实例**状态机,建议放一个 `WorkflowManager`(类比 `ask-user-manager.ts`),
按 `sessionId` 持有唯一活跃工作流:

```
        /workflow <task>
IDLE ───────────────────────► PLANNING
   ▲                             │ 模型调用 ExitPlanMode
   │                             ▼
   │                        AWAITING_APPROVAL ──取消──► IDLE
   │                             │ 批准              ▲
   │                             ▼                   │修改(重新规划)
   │                        EXECUTING ───────────────┘
   │                          │  ▲
   │            /workflow pause│  │/workflow resume(会话级 resume 重起 query)
   │                          ▼  │
   │                        PAUSED
   │                          │
   │       /workflow stop ────┤──────────────┐
   │                          │              │(任何状态都可 stop)
   │   所有步骤完成           ▼              ▼
   │                     SUMMARIZING ──► DONE ──► IDLE
   │                          │
   │                       (某步失败)
   │                          ▼
   └──[终止]──── STEP_FAILED ──[重试/跳过/终止]

说明:
- PAUSED:硬暂停——立即停掉所有在跑 subagent、马上释放资源;被中断步骤标回 pending,resume 时重跑(见 §3.8)。
- /workflow stop 是全局逃生口,任何非 IDLE 状态都能回到 IDLE(产物保留)。
- 单实例:IDLE 才能 /workflow <task> 新建;非 IDLE 时新建会被拦截并提示(见 §1.5)。
```

### 3.3 关键改动点(按文件)

#### (1) 协议:新增消息类型 `src/shared/protocol.ts`

```typescript
// 单个 subagent 的实时运行指标(来自 SDKTaskProgressMessage.usage 等)
export interface SubagentMetrics {
  totalTokens: number;     // 已用 token
  toolUses: number;        // 工具调用次数
  durationMs: number;      // 已耗时
  lastToolName?: string;   // 当前/最近在用的工具(实时"它在干什么")
}

// 工作流步骤
export interface WorkflowStep {
  id: string;              // 步骤 id(可层级,如 "S1", "S2.1")
  title: string;           // 步骤标题
  status: "pending" | "running" | "completed" | "failed" | "killed" | "paused" | "skipped";
  subagentType?: string;   // 该步使用的子 agent 类型
  // ── 并行编排 ──
  dependsOn?: string[];    // 依赖的步骤 id;为空/缺省 = 无依赖,可立即并行
  parallelGroup?: string;  // 同一 parallelGroup 的步骤会并行(可选,便于 UI 分组)
  // ── 实时归属与可观测 ──
  taskId?: string;         // SDK 侧 task_id,用于把流式消息/工具事件归属到本步
  agentId?: string;        // SDK 侧 subagent agent_id(下钻 transcript 用)
  isBackground?: boolean;  // 是否已转为后台任务
  metrics?: SubagentMetrics; // 实时指标
  detail?: string;         // 进度/结果摘要
  error?: string;          // 失败原因(失败时)
}

export interface WorkflowPlan {
  workflowId: string;
  task: string;            // 原始任务
  steps: WorkflowStep[];
  rationale?: string;      // 计划简述(给用户看的"为什么这么拆")
  // 并行视图:由 steps 的 dependsOn 推导出的执行批次(便于审批时展示"哪些会并行")
  batches?: string[][];    // 例:[["S1","S2"], ["S3"]] 表示 S1/S2 并行,完成后 S3
}

// ── Client → Server(加入 ClientMessage 联合类型)──
//   对计划的审批响应(decision: approve | modify | cancel;modify 时带 feedback)
//   | { type: "workflow_plan_response"; workflowId: string;
//       decision: "approve" | "modify" | "cancel"; feedback?: string }
//   实时查看:请求某个子 agent 的完整 transcript(下钻)
//   | { type: "workflow_inspect_step"; workflowId: string; stepId: string }
//   控制:停止单个子 agent / 转后台 / 全部中断
//   | { type: "workflow_step_control"; workflowId: string; stepId: string;
//       action: "stop" | "background" }
//   | { type: "workflow_interrupt"; workflowId: string }   // 全部中断(stop)
//   暂停 / 恢复(Molly 编排层实现,见 §3.8)
//   | { type: "workflow_pause"; workflowId: string }
//   | { type: "workflow_resume"; workflowId: string }
//   查看当前工作流快照(/workflow status)
//   | { type: "workflow_status"; workflowId?: string }
//
//   注:以上消息由 `/workflow` 各子命令在客户端 commands 层翻译而来;
//   CLI 用户输入 /workflow pause → 客户端发 workflow_pause,等等。

// ── Server → Client(加入 ServerMessage 联合类型)──
//   | { type: "workflow_plan"; sessionId: string; plan: WorkflowPlan }            // 请审批
//   | { type: "workflow_step"; sessionId: string; workflowId: string; step: WorkflowStep } // 步骤状态/指标变更(高频)
//   | { type: "workflow_step_output"; sessionId: string; workflowId: string;       // 子 agent 实时流式文本(按 stepId 归属)
//       stepId: string; delta: string }
//   | { type: "workflow_step_transcript"; sessionId: string; workflowId: string;   // 下钻返回的完整 transcript
//       stepId: string; messages: HistoryMessage[] }
//   | { type: "workflow_done"; sessionId: string; workflowId: string; summary: string }
```

> 注:`workflow_plan` 的审批本质就是一个特化的 `AskUserQuestion`。可以二选一:
> **A.** 直接复用 `ask_user_question`(把计划渲染成一个带选项的问题);
> **B.** 新增专用 `workflow_plan` 类型(UI 更贴合,推荐)。本文按 B 设计,但实现上
> 审批门复用 `ask-user-manager.ts` 的"挂起 Promise 等用户响应"机制。
>
> **高频消息节流**:`workflow_step`(指标更新)和 `workflow_step_output`(流式文本)是高频的,
> 前端复用 `useServerMessages.ts` 已有的 buffer/flush 节流(`STREAM_FLUSH_INTERVAL` / `TOOL_PROGRESS_THROTTLE`),
> 按 `stepId` 分别缓冲,避免并行多 agent 时刷爆 UI。

#### (2) 流水线类型 `src/context/types.ts`

`ContextState` 增加工作流阶段标记,供 `buildOptions` 决定档位:

```typescript
// ContextState 新增:
//   workflowPhase?: "planning" | "executing";  // 不存在则为普通单轮模式
```

#### (3) 构建 Options `src/context/hooks/build-options.ts`

这是核心。根据 `workflowPhase` 注入不同配置:

```typescript
// 伪代码(在 buildOptions 内):
const isPlanning = state.workflowPhase === "planning";

return {
  ...,
  options: {
    ...,
    // 规划阶段:只读 + 工作流规划提示词
    ...(isPlanning ? {
      permissionMode: "plan" as const,
      planModeInstructions: WORKFLOW_PLAN_INSTRUCTIONS, // 见下
    } : {}),

    // 子 agent 定义(执行阶段用,规划阶段定义着也无妨)
    agents: {
      research:  { description: "调研/检索信息", prompt: RESEARCH_AGENT_PROMPT, tools: ["WebSearch","Read","Grep"], model: "inherit" },
      implement: { description: "实施代码变更",   prompt: IMPLEMENT_AGENT_PROMPT, tools: ["Read","Edit","Write","Bash"], model: "inherit" },
      verify:    { description: "验证/测试",       prompt: VERIFY_AGENT_PROMPT,   tools: ["Bash","Read"], model: "inherit" },
    },

    hooks: {
      ...existingHooks, // Stop / AskUserQuestion 等保留
      PreToolUse: [
        ...existingPreToolUse,
        {
          matcher: "ExitPlanMode",
          hooks: [ exitPlanModeApprovalHook(state) ], // 审批门,见 (4)
        },
      ],
      SubagentStart: [ { hooks: [ subagentStartHook(state) ] } ], // 广播步骤开始
      SubagentStop:  [ { hooks: [ subagentStopHook(state) ] } ],  // 广播步骤结束
    },
  },
};
```

**`WORKFLOW_PLAN_INSTRUCTIONS`(注入到 plan 模式的规划提示词)要点:**
- 要求模型把任务拆成**有序步骤**,每步指明用哪个 `subagent_type`、输入/产出是什么。
- 要求用 `TaskCreate` 把步骤登记成 task(便于进度追踪),最后调用 `ExitPlanMode` 提交计划。
- 强调规划阶段**只读**,不得改动文件(plan 模式已在 SDK 层强制,这里再次提示模型)。

#### (4) 审批门 hook(复用 ask-user-manager 机制)

`ExitPlanMode` 的 `PreToolUse` hook 把"计划"发给前端并**挂起等待**,
直到用户响应,再决定 allow / deny —— 与现有 `AskUserQuestion` hook 几乎同构:

```typescript
// 伪代码:
async function exitPlanModeApprovalHook(state) {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return allow();
    const plan = parsePlanFromToolInput(input.tool_input); // ExitPlanMode 带的计划
    // 复用 ask-user-manager 的"挂起 Promise"模式
    const { decision, feedback } = await awaitWorkflowApproval(plan, state.onServerMessage);
    if (decision === "approve") {
      // 批准 → 退出 plan 模式,进入执行
      // 通过控制接口 setPermissionMode("default"/"acceptEdits")
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
    }
    if (decision === "modify") {
      // 拒绝并把用户反馈回灌,让模型重新规划
      return { hookSpecificOutput: { hookEventName: "PreToolUse",
               permissionDecision: "deny", permissionDecisionReason: feedback } };
    }
    return { hookSpecificOutput: { hookEventName: "PreToolUse",
             permissionDecision: "deny", permissionDecisionReason: "用户取消了工作流" } };
  };
}
```

> 批准后如何从 plan 切到执行?**实现采用的方案(已落地)**:
> - **同一 query 连续流**:`ExitPlanMode` 被审批 hook 返回 `allow` 后,SDK **自动退出 plan 模式并让
>   同一个 query 继续**——主 agent 在同一 query 内开始派发 subagent。无需第二段 query。
> - 实践教训:最初设计的"两段式 resume"(plan query 结束→审批→另起 execute query)**行不通**,
>   因为 ExitPlanMode-allow 不会结束 query,而是让它继续。故改为单 query 连续流:
>   `agents` 在 plan/execute 两阶段都注入(plan 模式只读、批准后才真正派发),
>   `WORKFLOW_PLAN_INSTRUCTIONS` 同时包含"批准后如何执行"的指引。
> - 仅 **pause→resume** 才用 SDK 会话级 `resume` 另起一段 execute query(见 §3.8.2)。

新增 `src/features/workflow/server/workflow-feature.ts`(继承 `StatefulSessionFeature`):
审批门复用 `PendingRequests`(`src/server/interaction/pending-request.ts`),
按 `workflowId` 解析挂起的审批 Promise。

#### (5) query-executor:翻译 SDK 消息为 workflow 事件 `src/server/query-executor.ts`

在现有流式循环里增加分支:

```typescript
// 伪代码:
for await (const message of conversation) {
  // ... 现有 stream_event / result / assistant 分支 ...

  // 子 agent / task 生命周期 → 翻译成 workflow_step 广播
  if (message.type === "task_started")  onMessage({ type:"workflow_step", ..., step:{ status:"in_progress", ... }});
  if (message.type === "task_updated")  onMessage({ type:"workflow_step", ..., step:{ ... }});
  if (message.type === "task_progress") onMessage({ type:"workflow_step", ..., step:{ detail:`${elapsed}s`, ... }});
  // 失败子类型沿用刚加固的"错误一律暴露"逻辑
}
```

> 具体用 hook(`SubagentStart/Stop`、`TaskCreated/Completed`)还是流式消息
> (`SDKTaskStarted/Updated/Progress`)来驱动进度,实现时二选一或并用;
> 两者 sdk.d.ts 均已导出。建议优先用 hook(语义最清晰,且能拿到 `agent_id`)。

#### (6) WebSocket 路由 `src/server/ws-handler.ts`

- 新增处理这些 Client→Server 消息,转给 `WorkflowManager`:
  - `workflow_plan_response` → `respondToWorkflowPlan()`(审批门)
  - `workflow_pause` / `workflow_resume` → `pauseWorkflow()` / `resumeWorkflow()`(§3.8)
  - `workflow_interrupt` / `workflow_step_control` → `stopWorkflow()` / 单步 `StopTask`
  - `workflow_inspect_step` → `getSubagentMessages()` 后回 `workflow_step_transcript`
  - `workflow_status` → 回当前工作流快照(可用一条 `workflow_step` 批量或专用快照消息)
- `workflow_plan` / `workflow_step` / `workflow_step_output` / `workflow_done` 通过现有
  `broadcastToSession` 下发。

#### (7) 前端 `src/client/`

- **命令注册(走 P1 命令注册表,不再改 switch)**:`/workflow` 作为**第一个原生 `CommandModule`**
  实现(见架构提案 `extensible-command-architecture.md` §3.1 / §5.2)。
  即:在 `src/features/workflow/command.ts` 实现 `CommandModule`(`name:"workflow"`、自带 `meta`
  含子命令 `status`/`pause`/`resume`/`stop [<step>]`/`inspect <step>`、`handle()` 把子命令翻译成
  对应的 Client→Server 消息),在 feature 的 `index.ts` 里 `registerCommand(workflowCommand)`。
  **不修改** `commands/index.ts` 的 switch,**不手写** `shared/commands.ts` 的命令数组——
  自动补全/文档从注册表派生。
- `useServerMessages.ts`:新增 `workflow_plan` / `workflow_step` / `workflow_step_output` /
  `workflow_step_transcript` / `workflow_done` 处理;高频的 `workflow_step` / `workflow_step_output`
  按 `stepId` 走 buffer/flush 节流(复用现有机制)。
  > 本期(P1)这些消息可先平铺接入;待 P2/P3(第 2 个同类 feature 出现)再收敛到 feature 信封 +
  > feature 状态切片(见架构提案 §5.3),届时本段逻辑迁出 `useServerMessages.ts`。
- `src/features/workflow/client/PlanReview.tsx`:渲染计划(含并行批次 `batches`)+ [批准]/[修改]/[取消],
  复用 `AskUserQuestion.tsx` 的交互骨架。
- `src/features/workflow/client/WorkflowProgress.tsx`:渲染步骤泳道 + 各步实时指标,
  复用 `ResearchProgress.tsx` 的面板范式。

#### (8) DingTalk bot `src/bot.ts`

- 入口:bot 无斜杠命令,用**文本前缀**等价触发——`workflow <任务>` 唤醒、`workflow pause`/
  `workflow resume`/`workflow stop`/`workflow status` 对应子命令(在 `handleRobotMessage` 里先解析前缀)。
- 计划审批:把 `workflow_plan` 渲染成卡片,用户回复"批准/调整/取消"或点卡片按钮驱动审批门。
- 进度:把 `workflow_step`(各泳道)增量更新到 AI 卡片 blockList(已有 `appendToolBlock` 等能力);
  并行多泳道可折叠展示,避免卡片过长。

### 3.4 子 agent 的上下文与结果传递

- 每个 subagent **独立上下文**(SDK 保证),只拿到自己的 `prompt` + 主 agent 传入的输入,
  **不继承**主 agent 的完整历史 → 天然解决"上下文污染"痛点。
- 结果以**单段文本**回流主 agent;主 agent 据此决定下一步输入。
- 步骤间依赖:计划里**显式声明** `dependsOn`(见 §3.3 协议),由主 agent 据此编排——
  无依赖的步骤并行派发,有依赖的等前置完成。并行机制详见 §3.5。
- 下钻明细:用 `getSubagentMessages(sessionId, agentId)` 可读取任一 subagent 的完整对话(见 §3.6)。

---

### 3.5 并行执行模型(需求①)

#### 3.5.1 并行是怎么发生的

SDK **没有** `maxConcurrentSubagents` 这类配置——**并行由模型驱动**:当主 agent 在**同一个 turn**
里发起多个 `Task` 工具调用时,这些 subagent 就**并发执行**。所以"支持并行"的核心不是写调度器,
而是**让计划带依赖信息 + 用提示词引导主 agent 正确地并行/串行派发**。

```
主 agent 的一个 turn:
  Task(subagent_type=research, prompt=..., description="调研 A")   ┐
  Task(subagent_type=research, prompt=..., description="调研 B")   ├─ 并发执行
  Task(subagent_type=research, prompt=..., description="调研 C")   ┘
        ↓ 三个都返回后,主 agent 下一个 turn:
  Task(subagent_type=implement, prompt=<综合 A/B/C>, description="实施")  ── 依赖前三步
```

#### 3.5.2 依赖 → 执行批次(batches)

规划阶段提示词要求模型为每步标注 `dependsOn`。Molly 据此做一次**拓扑分层**,得到 `batches`:
同一批次内的步骤无相互依赖 → 并行;批次之间串行。审批时把 `batches` 展示给用户("这几步会同时跑")。

> 拓扑分层是纯函数,放 `src/workflow/plan-graph.ts`:输入 `steps[]`,输出 `batches: string[][]`,
> 并校验无环(有环则规划无效,要求模型重排)。

#### 3.5.3 三种并行落地方式(SDK 能力,按复杂度递增)

| 方式 | 机制 | 适用 | 本期 |
|------|------|------|------|
| **A. 单 turn 多 Task** | 主 agent 一个 turn 发多个 `Task`,SDK 天然并发 | 无依赖步骤同时跑,主 agent 阻塞等全部返回 | ✅ M2 默认 |
| **B. 后台任务** | `AgentDefinition.background: true`,派发即返回,完成时发 `task_notification` | 长耗时步骤 fire-and-forget,主 agent 不阻塞、可继续干别的 | ◻ M5 可选 |
| **C. 运行时转后台** | `query.backgroundTasks(toolUseId?)`(Ctrl+B 语义)把在跑的 subagent 推到后台 | 用户手动"这步太久了,转后台" | ◻ M5 可选(依赖 streaming input,见 §3.7) |

本期(M2)用**方式 A**:实现简单、语义清晰(主 agent 编排 + 阻塞汇聚)。B/C 作为增强。

#### 3.5.4 并发上限与防失控

SDK 无硬上限,放任模型可能一次拉起过多 subagent(token/速率风险)。两道闸:
1. **提示词约束**:在 `WORKFLOW_PLAN_INSTRUCTIONS` 里限定"单批次并行不超过 N 个(建议 3~5)";
   超过则模型需拆成多批。
2. **执行期软限**:Molly 侧统计同时 `running` 的 step 数,超阈值时在 UI 给出告警
   (本期只告警不强制 gate;真正的硬 gate 需 `canUseTool` 拦截 `Task`,留作 M5)。

#### 3.5.5 并行下的可中断

- **全部中断**:`workflow_interrupt` → `query.interrupt()`(需 streaming input,§3.7)。
- **单步停止**:`workflow_step_control{action:"stop"}` → 对应 subagent 的 `StopTask`/AbortController。
- 已完成步骤的产物保留;被停步骤标 `killed`,其下游 `dependsOn` 它的步骤标记为受阻并询问用户。

---

### 3.6 子 agent 实时进度与可观测性(需求② + ③)

目标:执行期能**实时**看到每个 subagent「在干什么、用了多少、跑了多久」,并能**下钻**看它的完整过程。

#### 3.6.1 实时进度的数据来源(全部 SDK 原生,已验证)

| 想展示什么 | SDK 消息 / 字段 | 归属键 |
|------------|-----------------|--------|
| 步骤启动 | `SDKTaskStartedMessage`(`task_id`/`subagent_type`/`description`/`prompt`) | `task_id` |
| 步骤指标(token/工具数/耗时/当前工具) | `SDKTaskProgressMessage`(`usage.{total_tokens,tool_uses,duration_ms}`/`last_tool_name`/`summary`) | `task_id` |
| 步骤状态变更(running→completed/failed/killed/paused/backgrounded) | `SDKTaskUpdatedMessage.patch`(`status`/`error`/`end_time`/`is_backgrounded`) | `task_id` |
| 步骤完成(总结+用量) | `SDKTaskNotificationMessage`(`status`/`summary`/`usage`/`output_file`) | `task_id` |
| 子 agent 内某个工具调用的进度 | `SDKToolProgressMessage`(`tool_name`/`elapsed_time_seconds`/`parent_tool_use_id`/`task_id`) | `task_id` / `parent_tool_use_id` |
| 子 agent 的**流式文本**(它正在"说"什么) | `SDKAssistantMessage` / `SDKPartialAssistantMessage`(带 `parent_tool_use_id`) | `parent_tool_use_id` |
| 子 agent 内工具的入参/结果 | `SDKUserMessage`(`tool_use_result`/`parent_tool_use_id`) | `parent_tool_use_id` |

**归属是关键**:并行时多个 subagent 的消息会交错到来,靠 `task_id`(或 `parent_tool_use_id`)
把每条消息归到正确的步骤"泳道",前端按 `stepId` 分别渲染。

#### 3.6.2 query-executor 的翻译逻辑

在现有流式循环里,维护 `taskId → stepId` 映射(`task_started` 时建立),然后:

```typescript
// 伪代码(在 query-executor 的 for await 循环里):
if (m.type === "system" && m.subtype === "task_started") {
  registerStep(m.task_id, m.subagent_type, m.description);
  emit({ type:"workflow_step", step:{ id: stepOf(m.task_id), status:"running",
         subagentType:m.subagent_type, taskId:m.task_id } });
}
if (m.type === "system" && m.subtype === "task_progress") {
  emit({ type:"workflow_step", step:{ id: stepOf(m.task_id), status:"running",
         metrics:{ totalTokens:m.usage.total_tokens, toolUses:m.usage.tool_uses,
                   durationMs:m.usage.duration_ms, lastToolName:m.last_tool_name },
         detail:m.summary } });
}
if (m.type === "system" && m.subtype === "task_updated") {
  emit({ type:"workflow_step", step:{ id: stepOf(m.task_id), status:m.patch.status,
         error:m.patch.error, isBackground:m.patch.is_backgrounded } });
}
if (m.type === "system" && m.subtype === "task_notification") {
  emit({ type:"workflow_step", step:{ id: stepOf(m.task_id),
         status: m.status==="completed" ? "completed" : "failed",
         detail:m.summary, metrics:{ totalTokens:m.usage?.total_tokens, ... } } });
}
// 子 agent 的流式文本(实时"它在说什么"):按 parent_tool_use_id 归属
if ((m.type === "assistant" || m.type === "stream_event") && m.parent_tool_use_id) {
  emit({ type:"workflow_step_output", stepId: stepOfTool(m.parent_tool_use_id),
         delta: extractText(m) });
}
```

> `stepOf(task_id)`:从映射取 stepId。`stepOfTool(parent_tool_use_id)`:`parent_tool_use_id` 是
> 派发该 subagent 的那次 `Task` 工具调用 id,在 `task_started` 时一并记录 `tool_use_id → stepId`。

#### 3.6.3 下钻:看子 agent 的完整 transcript

用户点开某步 → 前端发 `workflow_inspect_step` → 服务端用
`getSubagentMessages(sessionId, step.agentId)` 读出该 subagent 的完整对话 →
`workflow_step_transcript` 返回。`agent_id` 来自 `SubagentStart` hook(带 `agent_id`/`agent_type`)
或 `task_*` 消息记录。

#### 3.6.4 可观测面板(Dashboard 强化,需求③)

复用现有 `Ctrl+P` Dashboard,新增 **Workflow tab**:
- **当前工作流**:步骤泳道图(并行批次可视化)、每步实时指标(token/工具/耗时/当前工具)、整体进度条。
- **聚合用量**:本工作流总 token / 总成本 / 各 subagent 占比(数据来自各步 `metrics` 汇总,
  接入现有 `usage-history.ts` / `recordSessionUsage`)。
- **上下文用量**:主 agent 的 `query.getContextUsage()` 分类用量(系统提示/工具/消息/MCP/记忆),
  实时显示是否接近上限——这是把"可观测"从"看进度"提升到"看资源健康"。
- **历史工作流**:最近 N 次工作流的完成率/纠偏率/耗时(见 §1.6 指标),持久化到
  类似 `usage-history.ts` 的轻量存储。

> 现有 `analyzer.ts` 已有 context 估算与 `recordSessionUsage`,`getContextUsage()` 提供权威分类用量,
> 两者结合即可。无需新建独立可观测服务。

---

### 3.7 前置改造:切换到 streaming input 模式

**为什么必须做**:`Query` 的控制方法(`interrupt()`、`setPermissionMode()`、`backgroundTasks()`、
`getContextUsage()`、`StopTask` 等)**仅在 streaming input 模式可用**(sdk.d.ts:2165)。
Molly 现在 `query({ prompt: <string>, options })` 是非 streaming-input,拿不到这些能力。
并行中断、单步停止、运行时转后台、实时上下文用量都依赖它。

**怎么做**:把 `prompt` 从字符串改为 `AsyncIterable<SDKUserMessage>`(推流式输入),
`query()` 返回的 `Query` 对象即具备上述控制方法。改造点集中在:
- `src/server/query-executor.ts`:构造一个可推送的输入流(用户消息、审批后的"继续"信号都从这里进);
  保留对返回 `Query` 的引用以调用 `interrupt()` / `backgroundTasks()` / `getContextUsage()`。
- `src/bot.ts`:同理(bot 也走 query)。
- 影响面可控:输出侧的 `for await (const message of conversation)` 流式消费**不变**。

> 这是**所有控制类功能的地基**,已最先落地(M0)。规划→执行用单 query 连续流
> (ExitPlanMode-allow 后同一 query 继续,见 §3.3);streaming input 让 `Query` 暴露
> `interrupt()`/`stopTask()`/`getContextUsage()`,支撑全部中断、单步停止、暂停/恢复、实时上下文用量。

---

### 3.8 暂停 / 恢复的落地(`/workflow pause` · `/workflow resume`)

**关键约束:SDK 没有原生的 task 暂停/恢复 API。** SDK 的 task 控制只有
`Interrupt` / `StopTask` / `BackgroundTasks`(已核对 control-request 列表);
`SDKTaskUpdatedMessage.patch.status` 里虽有 `paused`,那是 SDK **内部**状态
(如等待后台任务),**不是外部可主动触发**的。因此 **workflow 级的 pause/resume 由 Molly 在编排层实现**。

#### 3.8.1 pause 语义:硬暂停(立即停、立即释放资源)

**本期采用硬暂停**:`/workflow pause` 立刻停掉**所有正在跑**的 subagent,马上释放资源,
工作流状态置 `PAUSED`。`resume` 时**重跑**被中断的步骤(因为它们没跑完)。

| | 硬暂停(本期) | 软暂停(未来可选) |
|---|---|---|
| 正在跑的 subagent | **立即 `StopTask` 停掉** | 让它跑完 |
| 资源释放 | **立即** | 等在途步骤结束 |
| resume 时被中断步骤 | **重跑**(从 `running`→标回 `pending`) | 无需重跑(已完成) |
| 适用 | "我要马上停下来 / 省钱省算力" | "不浪费在途工作" |

**pause 的执行逻辑**:

```typescript
// 伪代码:WorkflowManager.pauseWorkflow()
async function pauseWorkflow(wf: Workflow, query: Query) {
  wf.state = "PAUSED";
  for (const step of wf.steps) {
    if (step.status === "running") {
      // 硬停:停掉该 subagent 对应的 task
      await stopSubagentTask(query, step.taskId);  // StopTask / AbortController
      step.status = "pending";   // 标回 pending,resume 时重跑
      step.metrics = undefined;  // 清掉本次不完整的指标
      emit({ type:"workflow_step", step });
    }
    // pending / completed / failed 不动
  }
  // 若所有在跑 task 停掉后主 agent 这段 query 自然收尾,resume 时用会话级 resume 重起(§3.8.2)
}
```

> 注意:硬停"正在写文件"的 implement 子 agent 可能留下**半成品产物**(写了一半的文件)。
> 这是硬暂停的固有代价。缓解:① 在 UI 明确提示"暂停可能中断正在进行的写操作";
> ② implement 类 subagent 的提示词要求"尽量原子化地完成单个文件的写入";
> ③ resume 重跑该步时,子 agent 会基于当前(可能半成品)状态继续——必要时它会自行修正。
> 若对产物一致性要求极高,可对 implement 步骤额外做"暂停前先让其到安全点"的增强(留作后续)。

#### 3.8.2 resume 的落地:借 SDK 会话级 `resume`

硬暂停时,停掉所有在跑 task 后,主 agent 这段 query 已被打断/收尾。resume 用 **SDK 会话级 `resume`**
重起一段 query,把"已完成步骤的产物 + 剩余步骤(含被中断而标回 `pending` 的步骤)"喂回去继续:

```typescript
// 伪代码:resume 时
// 注意:pause 已把被中断的 running 步骤标回 pending,所以这里 remaining 自动包含它们(会重跑)
const remaining = workflow.steps.filter(s => s.status === "pending");
const doneSummary = summarizeCompleted(workflow.steps); // 已完成步骤的产物摘要
const prompt = buildResumePrompt(workflow.task, doneSummary, remaining, workflow.batches);
//  ↑ 告诉主 agent:任务是X,已完成A/B(结果见下),请继续派发剩余步骤 C/D(注意依赖/并行)
const q = query({
  prompt: streamingInput(prompt),            // §3.7 streaming input
  options: { ...baseOptions, resume: sessionId }, // 会话级恢复,带上下文
});
workflow.state = "EXECUTING";
```

要点:
- **断点信息存在 `WorkflowManager`**:`steps[]`(含 status/结果摘要)、`batches`、原始 `task`。
  resume 时据此构造"继续"提示词,主 agent 不必从零重规划。
- **被中断步骤会重跑**:硬暂停已把它们从 `running` 标回 `pending`,自然进入 `remaining` 重新派发。
- **已完成步骤不重跑**:靠提示词明确"A/B 已完成,结果如下,只需做 C/D(以及被中断的那步)"。
- **SDK `resume` 提供会话上下文**:`query({ options:{ resume: sessionId }})` 加载该 session 历史,
  主 agent 能"记得"之前的规划与已完成步骤的对话。
- 因为硬暂停会真正打断 query,这里**必然是两段式重起**(不存在"query 还挂着、直接推消息继续"的情况)。

#### 3.8.3 与 stop 的区别

- `pause` → 可 `resume` 接着干;断点信息保留在 `WorkflowManager`。
- `stop` → 终止,回 `IDLE`;产物保留但工作流结束,不能 resume(要继续得重新 `/workflow`)。

> 持久化(可选增强):把 `WorkflowManager` 的工作流状态落盘(类似 `usage-history.ts`),
> 这样**跨会话/重启后也能 resume**。本期可先只在内存里维护(进程存活期间有效);
> 跨会话续跑列入 §6。

---

## 4. 安全与健壮性

- **错误一律暴露**:沿用近期对 bot/query-executor 的加固原则,任何步骤失败都要可见,
  不得静默 finalize 空结果。**并行场景**下尤其重要:某个并行 subagent 失败不能被其他成功步骤淹没,
  每条泳道独立展示状态,失败步骤显式标红并询问 [重试/跳过/终止]。
- **plan 只读保证**:规划阶段 `permissionMode: 'plan'` 由 SDK 强制只读;
  注意 Claude Code 已知"子 agent 在 plan 模式下可能绕过写保护"的坑 —— 规划阶段**不派发会写文件的 subagent**。
- **审批超时**:`workflow-manager` 给审批门设超时(类比 ask-user-manager 的 5 分钟),
  超时按"取消"处理并提示用户。
- **可中断(并行)**:全部中断走 `query.interrupt()`;单步停止走该 subagent 的 `StopTask`/AbortController;
  已完成步骤产物保留,被停步骤标 `killed`,其下游受阻步骤询问用户。
- **并发防失控**:提示词限定单批次并行数(建议 3~5);执行期统计同时 `running` 步骤数并告警
  (硬 gate 用 `canUseTool` 拦 `Task`,留作 M5)。详见 §3.5.4。
- **注入防护**:用户的"修改意见"回灌前,走现有 `wrapUserInput` / `detectInjection`。
- **下钻的读权限**:`getSubagentMessages` / `readFile` 受 SDK 读权限规则约束,不会越权读敏感文件。

---

## 5. 分阶段交付(里程碑)

| 里程碑 | 范围 | 验收 |
|--------|------|------|
| **M0 streaming input 改造(前置)** | 把 `query()` 输入从字符串切到 `AsyncIterable`,持有 `Query` 句柄(§3.7) | 现有单轮对话功能不回归;能调用到 `interrupt()`/`getContextUsage()` |
| **M0.5 架构骨架(P0+P1)** | 抽 `PendingRequests<Req,Res>`(泛化 ask-user-manager)、`StatefulSessionFeature` 基座、`src/features/<name>` 目录约定;client 命令注册表 `CommandModule`(现有命令包 adapter 接入)。详见 `extensible-command-architecture.md` §5.1–5.2 | 审批/暂停/恢复有可复用骨架;加 `/workflow` 不动 client switch、不手写命令数组;现有命令/对话不回归 |
| **M1 命令唤醒 + 规划 + 审批** | `/workflow <任务>`(以 `CommandModule` 实现)+ `status`;plan 模式、ExitPlanMode 审批门(用 `PendingRequests`)、PlanReview UI、`plan-graph` 拓扑分层;`StatefulSessionFeature` 单实例守卫 | 仅命令能唤醒(无自动判断);能出带依赖/并行分组的计划;能批准/修改/取消;`status` 可看 |
| **M2 串行执行 + 实时进度** | 定义 research/implement/verify;`task_*` 消息翻译为 `workflow_step`;WorkflowProgress UI;每步实时指标 | 能看到逐步执行、每步 token/工具/耗时/当前工具;失败可见 |
| **M3 并行执行(需求①)** | 单 turn 多 Task 并发(方式 A);泳道渲染交错消息(按 `task_id` 归属);并发告警 | 无依赖步骤并行跑;UI 正确分泳道;能全部中断 |
| **M4 控制:下钻 + 单步停 + 暂停/恢复(需求②)** | `inspect`→`getSubagentMessages`;`workflow_step_output` 流式;`stop [<step>]`;**`pause`/`resume`**(§3.8 硬暂停 + 会话级 resume) | 能下钻看任一并行步实时输出/transcript;能单独停某步;pause 能立即停掉在跑 subagent 并释放资源,resume 能从断点继续(被中断步骤重跑、已完成步骤不重跑) |
| **M5 可观测面板(需求③)** | Dashboard Workflow tab:泳道图 + 聚合用量 + `getContextUsage` + 历史指标 | 资源健康与历史指标可见;§1.6 指标可量 |
| **M6 bot 适配** | 文本前缀触发各命令;DingTalk 卡片审批 + 并行进度增量(多泳道折叠进卡片) | bot 端走通完整并行工作流(含 pause/resume) |

> 依赖关系:M0(streaming)与 M0.5(架构骨架)是地基,需在 M1 前;M0.5 的 `PendingRequests` /
> `StatefulSessionFeature` 被 M1/M4 直接复用,`CommandModule` 注册表被 M1 的 `/workflow` 命令使用。
> M1→M2→M3 是主链路;M4/M5 是控制与可观测增强;M6 收尾。
> **P2/P3(协议信封 + feature 状态切片)不在本期**——见 `extensible-command-architecture.md` §5.3,
> 待第 2 个有状态多轮命令出现时按既定设计落地。
> 每个里程碑遵循仓库的端到端测试要求:核心流程 + 周边功能 + 集成 + 回归,且 `npx tsc --noEmit` 通过。

## 6. 未来扩展(本期之后)

- 工作流**模板库**:把高频任务的拆解沉淀为可复用模板(对应需求里的"模板驱动"形态)。
- **混合模式**:模板 + 运行时动态修改步骤。
- 步骤级**条件分支 / 循环 / 重试策略**的声明式 DSL。
- **后台并行(方式 B/C)**:`background` agent + 运行时转后台,长任务 fire-and-forget。
- **硬并发 gate**:`canUseTool` 拦截超额 `Task` 调用。
- **可视化编排器**(Dashboard 内拖拽编辑 workflow)。
- 跨会话的工作流**断点续跑**(利用 `resume` + 子 agent transcript)。

---

## 附:涉及的 SDK 能力清单(均已在本仓库 `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` 验证)

**规划 / 审批**
- `Options.permissionMode: 'plan' | 'default' | 'acceptEdits' | ...`
- `Options.planModeInstructions`
- 工具 `ExitPlanMode` → `PermissionRequest`

**子 agent / 并行(需求①)**
- `Options.agents: Record<string, AgentDefinition>`(`description`/`prompt`/`tools`/`model`/`maxTurns`/`permissionMode`/`background`/`effort` 等)
- 工具 `Task`/`Agent`(`subagent_type`/`prompt`/`description`);单 turn 多 `Task` = 并发
- `AgentDefinition.background: true`(后台任务,完成发 `task_notification`)
- `query.backgroundTasks(toolUseId?)`(运行时转后台);`StopTask`(停单个任务)

**实时进度 / 可观测(需求② ③)**
- 流式消息:`SDKTaskStartedMessage` / `SDKTaskUpdatedMessage`(`patch.status`/`error`/`is_backgrounded`)/ `SDKTaskProgressMessage`(`usage`/`last_tool_name`/`summary`)/ `SDKTaskNotificationMessage`
- `SDKToolProgressMessage`(`parent_tool_use_id`/`task_id` → 子 agent 内工具归属)
- `SDKAssistantMessage` / `SDKPartialAssistantMessage` / `SDKUserMessage` 的 `parent_tool_use_id`(文本/工具结果归属)
- Hook 事件:`PreToolUse`(拦 ExitPlanMode)、`SubagentStart`/`SubagentStop`(带 `agent_id`/`agent_type`)、`TaskCreated`/`TaskCompleted`、`PermissionRequest`
- `getSubagentMessages(sessionId, agentId)`(下钻 transcript)、`listSubagents()`

**控制(需 streaming input,§3.7)**
- `Query.interrupt()` / `setPermissionMode()` / `backgroundTasks()` / `getContextUsage()`
- ⚠️ 这些方法**仅 streaming input 模式可用**(sdk.d.ts:2165)→ 需先做 M0 改造
