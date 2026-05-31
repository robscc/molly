---
name: volcengine-bill
description: 查询火山引擎（Volcengine）账单数据，支持账号汇总、产品汇总、账单明细、分账账单，以及本地数据下载与管理
---

查询火山引擎（Volcengine）账单数据，支持账号汇总、产品汇总、账单明细、分账账单，以及本地数据下载与管理。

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

**本地数据管理：**
- `/volcengine-bill download [--cycle YYYY-MM]` — 下载全量账单到本地（默认当月）
- `/volcengine-bill list` — 列出已下载的账号和月份
- `/volcengine-bill show --name 账号 --cycle YYYY-MM [--type product]` — 展示本地数据
- `/volcengine-bill delete --name 账号 --cycle YYYY-MM` — 删除本地数据

如果不带参数，默认执行 `product` 查询当月产品汇总。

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

常用产品英文名称: ECS(云服务器), VPC(私有网络), EBS(弹性块存储), CLB(负载均衡), NAT(NAT网关), EIP(弹性公网IP), Redis, RDS_MySQL, TOS(对象存储), CDN, Ark(火山方舟)

## 常见问题

- AccessKey 未配置：macOS/Linux 用 `export`，Windows 用 `$env:` 或 `set`
- 权限不足：确认子用户/角色已授权费用中心相关权限
- 账期数据为空：当月数据请于次月第2个自然日12点后获取完整账单
- 仅支持近 24 个月账期数据
- QPS 限制为 5QPS，超过会报错