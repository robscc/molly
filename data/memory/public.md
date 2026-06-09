## 项目架构与技术栈
- Molly 平台基础架构（Server-Client/Hono+WS/CLI+钉钉/路由模块化/Dashboard/技能系统/记忆系统）保持不变
- **Session 存储架构**：采用三层结构——① SDK 原始记录 (`~/.claude/projects/-Users-.../{id}.jsonl`)；② Molly 镜像 (`data/sessions/{id}/` 下 `transcript.jsonl` & `history.jsonl`)；③ 别名映射 (`data/sessions/mapping.json`)；底层由 `src/session/store.ts` (`FileSessionStore`) 管理
- **API 流式 Tool Call 规范**：Anthropic 通过 `content_block_delta` 流式返回 `input_json_delta`（多轮需客户端拼接完整 JSON 后返回 `tool_result`）；OpenAI 通过 `delta.tool_calls[index].function.arguments` 分片流式返回（多轮回调必须使用 `role: "tool"` 且严格匹配 `tool_call_id`）
- **测试工具链**：已封装 `test-stream-toolcall.sh` (Anthropic)、`test-openai-toolcall.sh` & `test-openai-multiturn.sh` (OpenAI)，内置 SSE 事件解析与完整 Round-trip 验证逻辑

## 云账单管理与成本优化
- **百炼 BSS API 核心限制**：`Usage`、`UsageUnit`、`ListPrice` 等字段恒为空；Token 用量必须基于官方定价反推，或依赖 Langfuse/控制台/专属日志 API
- **折扣计算强制规则**：废弃静态折扣列表记忆；所有模型实际折扣率必须通过账单 `PretaxAmount / PretaxGrossAmount` 动态反算验证（历史曾因遗漏原价字段将 qwen3.7-max 误判为无折扣，实为 5 折）
- **主力模型折扣基线**：qwen3.6-plus (~7折)、qwen3.7-max (~5折)、glm-4.6/MiniMax-M2.5 (~7折)、deepseek-v4-pro/glm-5.1 (9折)、deepseek-v4-flash (95折)；长尾模型（glm-5/qwen3.6-flash/kimi 等）维持原价
- **Token 反推定价 (qwen3.6-plus)**：cache_read (¥0.2/M)、cache_create (¥2.0/M)、input 0-256k (¥2.0/M)、input 256k-1M (¥8.0/M)、output 0-256k (¥12.0/M)、output 256k-1M (¥18.0/M)
- **用量结构特征**：cache_read 占绝对主导 (~81%)，0-256K 区间占 ~94%；日折后费用工作日 ~¥18 万 / 周末低谷 ~¥6.7 万，月度推算 ~¥540 万
- **火山引擎集成阻塞**：方舟账单查询强依赖环境变量 `VOLCENGINE_ACCESS_KEY_ID` / `VOLCENGINE_SECRET_ACCESS_KEY`，当前尚未配置

## 核心工作流与目录规范
- **报告输出与 Obsidian 兼容规范**：日期强制 ISO 8601 格式 (`YYYY-MM-DDTHH:mm:ss+08:00`)；使用标准 Callout 语法 (`> [!type]`)；断裂的 `[[#header\|N]]` 需统一转换为标准 Markdown 引用 `[N]`；写入 `Molly/Raw/` 后需自动校验 YAML Frontmatter 与链接完整性
- **多智能体协作流水线**：复杂任务严格遵循 `Research (并行搜集) → Implement (汇总/生成) → Verify (校验格式/数据/逻辑)` DAG 流程，执行前必须输出带依赖关系的步骤计划
- **知识库沉淀**：`Molly/Raw/` 已标准化归档科技趋势分析、开源项目玩法指南、冷知识合集、全球股市日报及 GPU 推理性能测试报告

## 项目工程与质量基线
- 代码规模、构建状态、测试覆盖现状（含 `inject-wiki` 3 fail）及 P0/P1/P2 优先级列表保持不变
- 已补充 OpenAI/Anthropic 双协议 Tool Call 流式与多轮交互的脚本级验证测试覆盖

## 用户偏好与协作习惯
- 偏好 Obsidian 知识库管理，严格执行 Frontmatter 规范、Callout 标签分类与双向链接校验
- 深度分析高度关注环比趋势、折扣率动态核算、SKU 维度拆解与 ROI 测算
- 坚持安全边界，拒绝未经审查的第三方插件，云厂商凭证统一写入 `.env` 由 Server 启动加载
- 团队协作深度依赖钉钉生态，文档检索、规范对齐与资产沉淀优先指向钉钉组织空间

## 团队知识库与环境上下文
- 钉钉组织已沉淀 20+ 知识库，核心高频资产包括 `AI平台内部/公开知识库`、`顺丰Claude Code官方文档`、`智能体项目组`、`【科技大底盘】项目管理` 及 `大数据中心`
- 涉及 AI 平台架构、Claude Code 开发规范、智能体交付标准或大数据项目管理时，优先以对应钉钉知识库文档为事实依据与检索入口
- 知识库涵盖腾讯文档迁移历史资产、研发质量委员会标准、IT报障知识集、加计扣除申报资料及内部实施沟通群共享内容，可作为跨团队协作与合规审查的上下文依据
- 组织知识库支持关键词定向检索，超出默认列表的特定空间可通过搜索指令调取

## 项目上下文与里程碑
- 已完成：POP MART 商业分析、阿里云 TokenPlan 成本测算基线确立、火山引擎 AgentPlan 迁移可行性验证
- 进行中：云账单动态折扣监控机制优化、火山引擎凭证配置与方舟账单对接、OpenAI/Anthropic 流式 Tool Call 兼容性测试落地