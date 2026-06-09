# 可扩展命令架构:为"有状态多轮命令"做解耦

> 状态:提案 v0.1 ｜ 日期:2026-06-03
>
> 背景:`/workflow` 是第一个"**有状态、跨多轮、有生命周期(规划→审批→执行→暂停/恢复)、
> 需要进度与控制**"的复杂命令。后续会不断新增**同类模式**的命令与尝试。
> 当前命令体系是为**无状态一次性斜杠命令**设计的,直接堆叠这类有状态命令会让代码快速腐化。
> 本文分析腐化点,提出可抽象/解耦的模块,目标:**新增一个同类命令时改动最小、互不干扰**。

---

## 1. 现状:加一个有状态命令要改多少地方?

以 `/workflow` 为例,按现有写法,需要散弹式地改动 **7~8 处**,横跨 client/shared/server 三层:

```
① src/shared/commands.ts        注册命令 + 子命令(自动补全/文档)
② src/shared/protocol.ts        往 ClientMessage / ServerMessage 巨型联合类型里加 N 条
③ src/client/commands/<x>.ts    新建命令 handler,把子命令翻译成 ClientMessage
④ src/client/commands/index.ts  在 switch 里加 case 路由
⑤ src/client/hooks/useServerMessages.ts  在巨型 switch 里加 N 个 case
⑥ src/client/App.tsx (reducer)  在巨型 reducer 里加 N 个 case + State 字段 + INITIAL_*
⑦ src/server/ws-handler.ts      在巨型 switch 里加 N 个 case,转给 manager
⑧ src/server/<x>-manager.ts     新建状态管理器(挂起 Promise / 生命周期 / 持久化)
   (可能还要动 query-executor.ts 把 SDK 消息翻译成该 feature 的 ServerMessage)
```

**问题不在"文件多",而在"耦合在巨型 switch / 巨型联合类型 / 巨型 reducer 里"**:
- `protocol.ts` 的 `ServerMessage`/`ClientMessage` 已是几十个分支的联合类型,每个 feature 继续往里塞,
  谁都得读全量;类型膨胀、合并冲突频发。
- `ws-handler.ts`、`useServerMessages.ts`、`App.tsx` reducer 各有一个**会无限膨胀的 switch**。
  feature 越多,这几个文件越臃肿,且不同 feature 的逻辑物理上交织在一起。
- 没有"feature 自治"边界:一个 feature 的协议、状态、UI、handler 散落四层,
  改一个 feature 要在四层间反复横跳;删一个 feature 几乎不可能干净。
- `ask-user-manager.ts` 已经是"挂起 Promise 等用户响应"的雏形,但它是为单一用途写死的,
  workflow 的审批/暂停/恢复会再写一个几乎一样的 manager → **重复造轮子**。

> 结论:现有架构对**无状态命令**够用(加一个 `/foo` 只动 ①③④ 很轻),
> 但对**有状态多轮命令**会逐个累积耦合。需要在它们泛滥前,抽出可复用的骨架。

---

## 2. 设计目标

1. **新增一个同类命令 = 新增一个"feature 模块",尽量只动该模块自己的目录**,
   不再去改 4 个巨型 switch。
2. **协议、状态、UI、控制**沿 feature 维度内聚,而非沿 layer 维度打散。
3. 复用 `/workflow` 暴露出来的通用能力:**挂起式交互(审批/提问)、生命周期状态机、
   进度广播、控制(暂停/恢复/停止)、命名空间化消息**。
4. **渐进式**:不要求一次性重写;先把骨架抽出来,`/workflow` 作为第一个吃狗粮的样板,
   旧的无状态命令可以原样不动。

---

## 3. 可抽象的模块(核心提案)

### 3.1 抽象一:命令 = 可注册的 `CommandModule`(消灭 client 的路由 switch)

把"命令"从"在 index.ts switch 里加 case"改成"**实现一个接口并注册**"。

```typescript
// src/client/commands/types.ts(扩展)
export interface CommandModule {
  /** 主命令名(无斜杠),如 "workflow" */
  name: string;
  /** 别名,如 ["wf"] */
  aliases?: string[];
  /** 自动补全/文档元数据(取代手写进 shared/commands.ts) */
  meta: SlashCommand;
  /** 执行入口 */
  handle(ctx: CommandContext): void | Promise<void>;
}
```

- 每个命令模块**自带 `meta`**(命令名/描述/子命令),注册时自动汇入自动补全与文档,
  **不再手工维护 `SYSTEM_COMMANDS` 大数组**(或由注册表生成它,保持单一事实源)。
- `index.ts` 变成一个**注册表 + 查表分发**,而不是写死的 switch:

```typescript
// src/client/commands/registry.ts
const registry = new Map<string, CommandModule>();
export function registerCommand(m: CommandModule) {
  registry.set(m.name, m);
  m.aliases?.forEach(a => registry.set(a, m));
}
export function dispatchCommand(ctx: CommandContext) {
  const m = registry.get(ctx.command);
  if (m) return m.handle(ctx);
  // fallback:skill command / unknown(保留现有逻辑)
}
```

> 收益:加命令不再动 `index.ts` 的 switch 和 `shared/commands.ts` 的数组——只新增一个模块文件并 `registerCommand`。
> 现有命令可逐步迁移(先包一层 adapter),不强制一次性改完。

### 3.2 抽象二:命名空间化的协议(给巨型联合类型瘦身)

不再为每个 feature 往 `ServerMessage`/`ClientMessage` 里塞十几条平铺类型,
而是**按 feature 命名空间分组**,主联合类型只保留一个"信封"分支:

```typescript
// src/shared/protocol.ts(主类型只加一条"信封")
export type ServerMessage =
  | { ... 现有核心消息 ... }
  | { type: "feature"; feature: string; sessionId: string; payload: unknown };
//      ↑ workflow/未来 feature 的消息都走这条信封,payload 由各 feature 自己定义类型

// src/features/workflow/protocol.ts(feature 自己的消息类型,强类型)
export type WorkflowServerEvent =
  | { kind: "plan"; plan: WorkflowPlan }
  | { kind: "step"; step: WorkflowStep }
  | { kind: "step_output"; stepId: string; delta: string }
  | { kind: "done"; summary: string };
export type WorkflowClientEvent =
  | { kind: "plan_response"; decision: "approve"|"modify"|"cancel"; feedback?: string }
  | { kind: "pause" } | { kind: "resume" } | { kind: "stop"; stepId?: string }
  | { kind: "inspect"; stepId: string } | { kind: "status" };
```

- 主 `protocol.ts` 不再随 feature 数量膨胀;每个 feature 的强类型消息定义在自己目录里。
- 信封里 `feature` 字段做路由键;`payload` 在 feature 边界处用各自的类型守卫收窄。

> 取舍:信封模式牺牲了一点"全局一眼看尽所有消息"的便利,换来**主类型稳定 + feature 自治**。
> 对"会持续新增 feature"的场景,这是值得的。也可折中:核心消息保持平铺,只有 feature 类消息走信封。

### 3.3 抽象三:服务端 feature 注册 + 消息路由(消灭 ws-handler 的 switch)

`ws-handler.ts` 不再为每个 feature 加 case,而是把"feature 信封消息"**路由给注册的 feature handler**:

```typescript
// src/server/features/types.ts
export interface ServerFeature {
  name: string; // "workflow"
  /** 处理来自客户端的该 feature 消息 */
  onClientEvent(ctx: FeatureContext, event: unknown): Promise<void>;
}
// ws-handler 里:
case "feature": {
  const f = featureRegistry.get(message.feature);
  if (f) await f.onClientEvent(featureCtx, message.payload);
  break;
}
```

`FeatureContext` 提供 feature 需要的通用能力(广播、取 session、拿 query 句柄等),
这样 feature handler 不直接依赖 ws-handler 内部细节。

### 3.4 抽象四:通用「挂起式交互」服务(泛化 ask-user-manager)

`ask-user-manager.ts` 的"挂起 Promise、发请求给前端、等响应、超时"是**通用能力**——
审批门、AskUserQuestion、未来任何"问用户一下再继续"的命令都需要。抽成一个泛型服务:

```typescript
// src/server/interaction/pending-request.ts(泛化自 ask-user-manager)
export class PendingRequests<TReq, TRes> {
  request(req: TReq, send: (r: TReq & {requestId:string}) => void, timeoutMs?: number): Promise<TRes>;
  respond(requestId: string, res: TRes): boolean;
  cancelAll(reason: string): void;
}
```

- `AskUserQuestion` 用 `PendingRequests<Question[], Answers>`;
- workflow 审批门用 `PendingRequests<WorkflowPlan, PlanDecision>`;
- 以后任何挂起式交互都复用,不再各写一个 manager。

### 3.5 抽象五:生命周期状态机基座(给"有状态命令"一个共同骨架)

`/workflow` 有 `IDLE→PLANNING→…→PAUSED→DONE` 状态机,会话级单实例、可暂停/恢复/停止。
未来同类命令(比如"多步重构""批量任务")会有**结构相同**的生命周期。抽一个基座:

```typescript
// src/server/session-feature/stateful-session-feature.ts
export abstract class StatefulSessionFeature<TState> {
  protected state: TState;
  abstract start(input: string, ctx: FeatureContext): Promise<void>;
  abstract pause(): Promise<void>;   // 默认实现:停在途任务 + 置 PAUSED
  abstract resume(): Promise<void>;
  abstract stop(): Promise<void>;
  protected emit(event: unknown) { /* 走 feature 信封广播 */ }
}
```

- 提供通用的:**会话级单实例守卫、状态广播、暂停/恢复/停止的骨架、`query` 句柄管理、清理**。
- 具体 feature(WorkflowFeature)继承它,只实现自己的业务步骤。
- 把"streaming input 模式下持有 `Query` 句柄并调 `interrupt()`/`getContextUsage()`"
  (见 workflow 方案 §3.7)也收敛到基座,所有有状态 feature 共享。

### 3.6 抽象六:前端 feature 状态切片(给 App reducer 减负)

App.tsx 的巨型 reducer 不该为每个 feature 持续加 `case` + State 字段。两种做法:
- **轻量**:把 feature 状态收进 `state.features[name]`,feature 自带一个 reducer 片段,
  主 reducer 只在 `type:"feature"` 时委派给对应 feature 的 reducer。
- **彻底**:每个 feature 用独立的 React context/hook 管理自己的状态与 UI,App 只挂载它的面板。

> 配套:`useServerMessages.ts` 也从"巨型 switch"改为"核心消息直接处理 + feature 信封委派给 feature 切片",
> UI 组件(PlanReview/WorkflowProgress)随 feature 模块一起放在 feature 目录。

---

## 4. 目标目录结构(feature 自治)

把"一个 feature 的协议+服务端+客户端 UI+命令"收进**一个目录**,而不是散在四层:

```
src/features/workflow/
  protocol.ts            # WorkflowServerEvent / WorkflowClientEvent + 数据模型
  command.ts             # CommandModule 实现(/workflow 及子命令 + meta)
  server/
    workflow-feature.ts  # 继承 StatefulSessionFeature,业务逻辑
    plan-graph.ts        # 依赖拓扑分层(纯函数)
  client/
    state.ts             # feature 状态切片 + reducer 片段
    PlanReview.tsx
    WorkflowProgress.tsx
  index.ts               # 注册:registerCommand + featureRegistry.register
```

共享基座放在:
```
src/server/interaction/pending-request.ts        # 抽象四
src/server/session-feature/stateful-session-feature.ts  # 抽象五
src/server/features/registry.ts + types.ts       # 抽象三
src/client/commands/registry.ts                  # 抽象一
```

> 新增一个同类命令 `/refactor`:`cp -r` 一份 `features/workflow` 骨架 → 改业务 →
> 在 `index.ts` 注册。**几乎不碰公共文件**(顶多在某个 bootstrap 处 import 一下该 feature 的 index)。

---

## 5. 渐进式落地

### 5.1 阶段总览

| 阶段 | 做什么 | 价值 | 风险 | 本期? |
|------|--------|------|------|--------|
| **P0** | 抽象四(`PendingRequests` 泛化)+ 抽象五(`StatefulSessionFeature` 基座)+ feature 目录约定 | workflow 直接吃这套骨架,审批/暂停/恢复不重复造轮子 | 低,新增代码为主 | ✅ 本期 |
| **P1** | 抽象一(client 命令注册表 `CommandModule`)+ 让 workflow 用注册表注册 | 加命令不再动 client switch / 不手维护命令大数组 | 低,旧命令包 adapter 过渡 | ✅ 本期 |
| **P2** | 抽象三(server feature 注册 + 信封路由)+ 抽象二(命名空间协议,先只对 feature 类消息) | ws-handler/protocol 不再随 feature 膨胀 | 中,涉及协议,要回归测试 | ⏳ 见 §5.3,**待第 2 个同类 feature** |
| **P3** | 抽象六(前端 feature 状态切片)+ useServerMessages 委派 | App reducer 解耦 | 中,涉及 UI 状态,要回归 | ⏳ 见 §5.3,**待第 2 个同类 feature** |

**本期范围(P0 + P1)**:P0 是 workflow **马上要用**、确定会被复用的骨架;P1 风险低且能立刻让
workflow 的命令注册保持干净(顺手把现有命令用 adapter 接进注册表)。两者一起做。

> 遵循仓库的端到端测试要求:每阶段确保 `npx tsc --noEmit` 通过,且核心对话/现有命令不回归。

### 5.2 P1 落地细节(本期要做)

目标:client 端命令从"在 `index.ts` 的 switch 里加 case + 在 `shared/commands.ts` 数组里手写元数据"
改为"**实现 `CommandModule` 并 `registerCommand`,元数据由模块自带**"。

1. 新增 `src/client/commands/registry.ts`:`registerCommand(m)` / `dispatchCommand(ctx)`(见 §3.1)。
2. `CommandModule.meta` 作为**自动补全与文档的单一事实源**:
   `ALL_COMMANDS` 改为**从注册表派生**(`getRegisteredCommands().map(m => m.meta)`),
   而不是手写大数组——`shared/commands.ts` 退化为类型定义 + 派生器,消除"加命令要改两处"。
3. `src/client/commands/index.ts` 的 `handleCommand` 改为:先查注册表 `dispatchCommand`,
   命中即用;未命中再走现有 fallback(skill command / unknown)。
4. **现有命令渐进迁移(不强制一次性)**:用一个 adapter 把现有 handler 包成 `CommandModule`
   (`{ name, meta, handle: ctx => handleXxx(ctx) }`),逐个注册即可;迁移期内未迁移的命令
   仍走旧 switch,两套并存、互不影响。
5. **workflow 作为第一个原生 `CommandModule`**:`/workflow` 直接以新接口实现(不走旧 switch),
   验证注册表对"带子命令的复杂命令"够用。

> 验收:加 `/workflow` 及其子命令时**不修改** `index.ts` 的 switch、**不手写** `shared/commands.ts` 数组;
> 自动补全/文档自动包含 workflow;现有命令全部不回归。

### 5.3 P2 / P3 设计(将来必做 —— 固化于此,避免遗忘)

> ⚠️ **这是已确定的未来架构方向,不是"可能做"**。本期不实现,是因为只有 workflow 一个样本时
> 共性看不准;**当第 2 个"有状态多轮命令"出现时,必须按下述设计落地 P2/P3**,
> 否则三个巨型 switch(`ws-handler` / `useServerMessages` / `App.tsx reducer`)和两个巨型
> 联合类型(`protocol.ts`)会随 feature 数量持续腐化。触发条件、目标、做法见下,实现时直接照此执行。

#### P2 —— 服务端 feature 注册 + 命名空间化协议

- **触发条件**:出现第 2 个 `StatefulSessionFeature` 子类(即第二个有状态多轮命令)。
- **要解决**:`ws-handler.ts` 的 `handleMessage` switch 与 `protocol.ts` 的
  `ClientMessage`/`ServerMessage` 联合类型,会随每个 feature 增加 N 条分支而无限膨胀。
- **做法(对应抽象二 §3.2 + 抽象三 §3.3)**:
  1. **协议信封**:`ServerMessage`/`ClientMessage` 各加**一条** `{ type:"feature"; feature:string;
     sessionId:string; payload:unknown }` 分支;feature 自己的强类型事件(如 `WorkflowServerEvent`)
     定义在 `src/features/<name>/protocol.ts`,在 feature 边界用类型守卫收窄 `payload`。
     **核心消息(stream_delta/tool_*/usage 等)保持平铺不动**,只有 feature 类消息走信封。
  2. **服务端 feature 注册表**:`src/server/features/registry.ts` + `types.ts`,定义 `ServerFeature`
     接口(`name` / `onClientEvent(ctx, event)`)。`ws-handler` 的 switch 里**只加一个**
     `case "feature"` → 查注册表 → `f.onClientEvent(featureCtx, payload)`。
  3. `FeatureContext` 封装 feature 所需通用能力(广播 `broadcastToSession`、取 session、
     拿 `Query` 句柄等),让 feature handler 不直依赖 ws-handler 内部。
- **迁移**:把 workflow 的 client→server 消息从(P1 时可能临时平铺的)分支收敛到信封;
  workflow 服务端逻辑实现 `ServerFeature` 并注册。回归:协议变更需跑端到端 + `tsc`。
- **验收**:再加 feature 时,`ws-handler.ts` 与主 `protocol.ts` **零改动**(只在 feature 目录内新增)。

#### P3 —— 前端 feature 状态切片 + useServerMessages 委派

- **触发条件**:同 P2(通常与 P2 同批做,因为信封协议是前端委派的前提)。
- **要解决**:`App.tsx` 的巨型 reducer 与 `useServerMessages.ts` 的巨型 switch,
  会随每个 feature 增加 `case` + State 字段 + `INITIAL_*` 而膨胀,且各 feature 状态交织。
- **做法(对应抽象六 §3.6)**:
  1. **前端 feature 切片**:每个 feature 在 `src/features/<name>/client/state.ts` 自带 reducer 片段
     与初始状态;主 `App.tsx` State 增加 `features: Record<string, unknown>`,主 reducer 在收到
     `type:"feature"`(或 feature 专用 action)时**委派**给对应 feature 的 reducer 片段,
     不再为每个 feature 加具体 `case`。
  2. **消息委派**:`useServerMessages.ts` 改为"核心消息直接处理 + feature 信封消息按 `feature`
     字段委派给对应 feature 的处理器";高频 feature 消息(进度/流式)仍复用现有 buffer/flush 节流。
  3. **UI 自治**:feature 的 UI 组件(如 `PlanReview`/`WorkflowProgress`)放在
     `src/features/<name>/client/`,App 只负责挂载 feature 暴露的面板。
     可选更彻底:feature 用独立 React context/hook 管理自身状态,App 完全不持有 feature state。
- **验收**:再加 feature 时,`App.tsx` reducer 与 `useServerMessages.ts` **零(或极小)改动**。

---

## 6. 不做什么(避免过度工程)

- **不引入插件市场/动态加载**:feature 还是编译进主程序、显式注册即可;远程插件是另一个量级的复杂度,无必要。
- **不为无状态命令套有状态骨架**:`/model`、`/clear` 这类继续保持现状(P1 里它们只是被 adapter 包进注册表,
  不套 `StatefulSessionFeature`)。强行套 feature 模块是负优化。
- **不一次性重写四个 switch**:按 P0→P3 渐进,每步可独立验证、可回退。
- **不在只有 workflow 一个样本时就实现 P2/P3**:设计已固化于 §5.3,等第 2 个同类 feature 触发时照此执行。
