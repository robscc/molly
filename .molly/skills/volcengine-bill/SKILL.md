---
name: volcengine-bill
description: 查询火山引擎（Volcengine）账单数据，支持账号汇总、产品汇总、账单明细、分账账单、按天分摊账单，以及本地数据下载与管理
---

查询火山引擎（Volcengine）账单数据，支持账号汇总、产品汇总、账单明细、分账账单、按天分摊账单，以及本地数据下载与管理。

## 脚本位置

本 skill 脚本位于 skill 目录内，运行时使用 skill 目录下的 `volcengine_bill.py`。

## 参数

用户输入: $ARGUMENTS

支持以下子命令和参数格式:

**实时查询：**
- `/volcengine-bill overview [YYYY-MM]` — 查询账单总览（账号汇总）
- `/volcengine-bill product [YYYY-MM] [产品名称]` — 查询账单总览（产品汇总）
- `/volcengine-bill detail [YYYY-MM] [产品名称]` — 查询账单明细
- `/volcengine-bill split [YYYY-MM] [产品名称]` — 查询分账账单
- `/volcengine-bill daily [YYYY-MM] [--date YYYY-MM-DD] [--product 产品名称]` — 按天分摊账单

**本地数据管理：**
- `/volcengine-bill download [--cycle YYYY-MM]` — 下载全量账单到本地（默认当月）
- `/volcengine-bill list` — 列出已下载的账号和月份
- `/volcengine-bill show --name 账号 --cycle YYYY-MM [--type product]` — 展示本地数据
- `/volcengine-bill delete --name 账号 --cycle YYYY-MM` — 删除本地数据

如果不带参数，默认执行 `product` 查询当月产品汇总。

## daily 子命令详情

使用 `ListAmortizedCostBillDaily` API 查询按天粒度的分摊账单。与 `detail`/`split` 不同，此 API 能返回每天的数据。

**用法：**
- `daily --cycle YYYY-MM --date YYYY-MM-DD` — 查询指定日期
- `daily --cycle YYYY-MM` — 遍历整月所有日期（每天一条请求）
- `daily --cycle YYYY-MM --product "字节跳动大模型服务（豆包大模型）"` — 按产品过滤
- `daily --amortized-type 1|2|3` — 分摊类型：1=当期 2=摊销 3=按量计费分摊（默认 3）

**返回字段：**
- `amortized_day`: 日期
- `product_zh`: 产品名称
- `config_name`: 配置名称（模型名）
- `now_amortized_payable_amount`: 应付金额
- `billing_mode`: 计费模式

## 平台适配

脚本已跨平台兼容（Windows/macOS/Linux），但 shell 命令因平台而异。

环境变量检查：
- **macOS/Linux**: `echo "AK=${VOLCENGINE_ACCESS_KEY_ID:+已设置}"`
- **Windows PowerShell**: `$env:VOLCENGINE_ACCESS_KEY_ID`

运行命令（脚本位于 skill 目录内，查找 `volcengine_bill.py` 执行）：
- **macOS/Linux**: `python3 <skill_dir>/volcengine_bill.py <子命令> [参数]`
- **Windows**: `python <skill_dir>/volcengine_bill.py <子命令> [参数]`

## 执行步骤

1. 检查环境变量 `VOLCENGINE_ACCESS_KEY_ID` 和 `VOLCENGINE_SECRET_ACCESS_KEY` 是否已设置。
   也支持旧版变量名 `VOLC_ACCESSKEY` / `VOLC_SECRETKEY`。
   未设置时提示用户配置：
   - macOS/Linux: `export VOLCENGINE_ACCESS_KEY_ID=xxx`
   - Windows PowerShell: `$env:VOLCENGINE_ACCESS_KEY_ID="xxx"`

2. 确保依赖已安装（首次使用时 `pip install -r <skill_dir>/requirements.txt`）。

3. 解析用户参数并运行对应命令：
   - 第一个词作为子命令，默认 `product`
   - `download`/`show` 需要 `--name`/`--cycle` 时按 argparse 要求传递
   - 脚本路径为 skill 目录下的 `volcengine_bill.py`
   - Python: macOS/Linux 用 `python3`，Windows 用 `python`

4. 将结果以 Markdown 表格形式展示给用户。查询失败时分析错误并给出修复建议。

## 产品名称参考

`--product` 参数需要传**产品代码**（英文），不是中文名称。常用产品代码：

| 产品代码 | 中文名称 |
|----------|----------|
| `ark_bd` | 字节跳动大模型服务（豆包大模型） |
| `ark_open_source_llm` | 开源LLM模型 |
| `aicc_token_oslm` | 开源大模型-AICC版 |
| `aicc_token` | 豆包大模型-AICC版 |
| `Doubao-image-generation` | 豆包图片生成大模型 |
| `Doubao-Seedream` | 豆包图像创作模型 |
| `VDB_KnowledgeBase` | 火山方舟大模型服务平台-知识库 |
| `ECS` | 云服务器 |
| `VPC` | 私有网络 |
| `EBS` | 弹性块存储 |
| `CLB` | 负载均衡 |
| `NAT` | NAT网关 |
| `EIP` | 弹性公网IP |
| `Redis` | 云数据库 Redis 版 |
| `RDS_MySQL` | 云数据库 MySQL 版 |
| `TOS` | 对象存储 |
| `CDN` | CDN |
| `TLS` | 日志服务 |

> **注意**：如果不确定产品代码，可以先用 `overview` 或 `product` 子命令查询，返回结果中的 `product` 字段即为产品代码。

## 常见问题

- AccessKey 未配置：macOS/Linux 用 `export`，Windows 用 `$env:` 或 `set`
- 权限不足：确认子用户/角色已授权费用中心相关权限
- 账期数据为空：当月数据请于次月第2个自然日12点后获取完整账单
- 仅支持近 24 个月账期数据
- QPS 限制为 5QPS，超过会报错