---
name: meeting-autopilot
description: >
  会议自动驾驶。基于钉钉日历感知会议日程，自动控制DingTalk A1录音设备，
  会后生成结构化纪要、提取行动项创建待办、机器人推送纪要给A1设备绑定用户。
  每当用户说「会议录音」「自动录音」「开会」「会议纪要」「A1录音」
  「今天有什么会」「帮我记录会议」「会议待办」时应使用本技能。
metadata:
  label: 会议自动驾驶
---

# 会议自动驾驶

日历感知 → 自动录音 → 结构化纪要 → 待办提取 → 消息推送。

让每一场会议从"开了就忘"变成"开完就落地"。

## MCP 服务配置

本技能依赖以下 MCP 服务，运行时**必须**先读取 `mcp-config.json` 获取服务 URL：

| 环境变量名 | MCP 服务 | mcpId | 用途 |
|------------|----------|-------|------|
| `$MCP_CALENDAR_URL` | 钉钉日历 | 1050 | 查询日程、忙闲状态、会议详情与参会人 |
| `$MCP_A1_URL` | DingTalk A1+ | 9717 | 控制录音设备（开始/暂停/恢复/停止）、查询录音文件 |
| `$MCP_DOC_URL` | 钉钉文档 | 9629 | 自动生成会议纪要文档 |
| `$MCP_TODO_URL` | 钉钉待办 | 2034 | 从会议内容提取行动项，创建待办任务 |
| `$MCP_BOT_URL` | 机器人消息 | 9595 | 会前提醒、会后推送纪要给A1设备绑定用户 |

### 配置读取方式

**约束：调用方 agent 必须在执行任何 MCP 调用前，先读取 mcp-config.json 文件**

```bash
python3 scripts/call_mcp.py list "$MCP_CALENDAR_URL"
```

---

## 工作流程

### 第一步：日历感知 — 扫描今日日程

**时间戳校验（重要）**：构造 startTime / endTime 等时间戳参数前，必须先确认当前真实日期和年份，然后反向验证生成的时间戳是否正确（例如用时间戳转回日期确认年/月/日无误）。历史上出现过误用上一年时间戳的问题，务必检查。

```bash
# 发现钉钉日历可用工具
python3 scripts/call_mcp.py list "$MCP_CALENDAR_URL"

# 查询今日日程列表（工具名按 list 返回结果填写）
python3 scripts/call_mcp.py call "$MCP_CALENDAR_URL" <查询日程工具名> \
  --params '{"date": "<今日日期>"}'

# 查询忙闲状态
python3 scripts/call_mcp.py call "$MCP_CALENDAR_URL" <忙闲查询工具名> \
  --params '{"date": "<今日日期>"}'
```

输出今日日程概览：

```
## 今日日程概览

| 时间 | 会议 | 参会人 | 状态 |
|------|------|--------|------|
| 10:00-11:00 | 产品评审会 | 张三、李四、王五 | 即将开始 |
| 14:00-15:30 | 季度复盘 | 全部门 | 待开始 |
| 16:00-16:30 | 1v1 周会 | 老板 | 待开始 |

**忙闲比**：忙 3h / 闲 5h
```

---

### 第二步：会前提醒

会议开始前 10-15 分钟，通过机器人向 A1 设备绑定用户发送提醒：

```bash
# 发现机器人工具
python3 scripts/call_mcp.py list "$MCP_BOT_URL"

# 向 A1 设备绑定用户发送单聊提醒（userId 从 A1 设备查询结果中获取）
python3 scripts/call_mcp.py call "$MCP_BOT_URL" batch_send_oto \
  --params '{
    "robotCode": "<robotCode>",
    "userIds": ["<A1设备绑定用户userId>"],
    "msgKey": "sampleMarkdown",
    "msgParam": "{\"title\":\"会议提醒\",\"text\":\"## 会议即将开始\\n- 会议：产品评审会\\n- 时间：10:00-11:00\\n- A1 录音将自动开启\"}"
  }'
```

---

### 第三步：自动开启 A1 录音

会议开始时，自动控制 A1 设备录音：

```bash
# 1. 查询用户绑定的 A1 设备
python3 scripts/call_mcp.py list "$MCP_A1_URL"
python3 scripts/call_mcp.py call "$MCP_A1_URL" <查询设备工具名> \
  --params '{}'

# 2. 开始录音
python3 scripts/call_mcp.py call "$MCP_A1_URL" <开始录音工具名> \
  --params '{"deviceId": "<设备ID>"}'
```

录音期间支持的操作：

```bash
# 暂停录音（如中场休息）
python3 scripts/call_mcp.py call "$MCP_A1_URL" <暂停录音工具名> \
  --params '{"deviceId": "<设备ID>"}'

# 恢复录音
python3 scripts/call_mcp.py call "$MCP_A1_URL" <恢复录音工具名> \
  --params '{"deviceId": "<设备ID>"}'

# 停止录音（会议结束）
python3 scripts/call_mcp.py call "$MCP_A1_URL" <停止录音工具名> \
  --params '{"deviceId": "<设备ID>"}'
```

**注意**：A1 工具名需在首次调用时通过 `list` 自动发现，后续调用使用发现的实际工具名。

---

### 第四步：获取录音内容

会议结束后，查询录音文件：

```bash
# 查询最新录音文件列表
python3 scripts/call_mcp.py call "$MCP_A1_URL" <查询录音文件工具名> \
  --params '{"page": 1, "pageSize": 5}'
```

从录音文件中获取可用的转写内容或音频信息。

---

### 第五步：AI 生成结构化会议纪要

基于录音转写内容（或用户手动输入的会议要点），AI 整理为结构化纪要，并创建钉钉文档：

```bash
# 创建会议纪要文档
python3 scripts/call_mcp.py call "$MCP_DOC_URL" create_document \
  --params '{
    "title": "会议纪要-<会议名称>-<日期>",
    "content": "<纪要Markdown内容>"
  }'
```

**会议纪要模板**：

```markdown
# 会议纪要：<会议名称>

**日期**：YYYY-MM-DD HH:MM - HH:MM
**参会人**：<姓名列表>
**录音文件**：<录音文件ID/链接>

## 核心结论
- <结论1>
- <结论2>

## 讨论要点
### 议题一：<议题>
- 讨论内容摘要
- 各方观点

### 议题二：<议题>
- 讨论内容摘要

## 行动项
| # | 任务 | 负责人 | 截止日期 |
|---|------|--------|----------|
| 1 | <具体任务> | <姓名> | <日期> |
| 2 | <具体任务> | <姓名> | <日期> |

## 下次会议
- 时间：<待定/具体时间>
- 议题预告：<如有>
```

---

### 第六步：提取行动项 → 创建待办

从纪要中的行动项自动创建钉钉待办：

```bash
# 为每个行动项创建待办
python3 scripts/call_mcp.py call "$MCP_TODO_URL" create_todo \
  --params '{
    "title": "<任务描述> (来自:<会议名称>)",
    "executorIds": ["<负责人userId>"],
    "dueTime": "<截止时间戳>",
    "priority": "中"
  }'
```

---

### 第七步：推送会议纪要

通过机器人向 A1 设备绑定用户推送纪要：

```bash
# 向 A1 设备绑定用户推送纪要链接（不推送给所有参会人）
python3 scripts/call_mcp.py call "$MCP_BOT_URL" batch_send_oto \
  --params '{
    "robotCode": "<robotCode>",
    "userIds": ["<A1设备绑定用户userId>"],
    "msgKey": "sampleMarkdown",
    "msgParam": "{\"title\":\"会议纪要已生成\",\"text\":\"## 产品评审会 - 会议纪要\\n\\n**核心结论**：\\n- <结论摘要>\\n\\n**你的待办**：\\n- <待办项>\\n\\n[查看完整纪要](<文档链接>)\"}"
  }'
```

---

## 使用场景

### 场景一：用户说"今天有什么会"
执行第一步 → 输出日程概览 → 询问是否需要自动录音

### 场景二：用户说"帮我录下一场会"
执行第一步查询最近的会议 → 第二步提醒 → 第三步启动录音 → 会后走完后续流程

### 场景三：用户说"把刚才的会整理一下"
跳过第一~三步 → 第四步获取最新录音 → 第五~七步生成纪要并推送

### 场景四：用户说"查看我的录音文件"
直接调用 A1 查询录音文件列表 → 展示结果

### 场景五：用户说"帮我暂停/恢复/停止录音"
直接调用 A1 对应的录音控制工具

---

## 注意事项

- A1 设备的工具名需通过 `list` 命令动态发现，不要硬编码
- 会前提醒需要用户配置机器人 robotCode，首次使用时引导配置
- 如果 A1 转写内容不可用，引导用户手动输入会议要点，再走纪要生成流程
- 创建待办时需要参会人的 userId，从日历返回的参会人信息中获取
- 如某个 MCP 调用失败，跳过该步骤继续后续流程，不中断
- 录音控制操作（开始/暂停/恢复/停止）应立即执行，不做额外确认
