---
name: aliyun-bill
description: 查询阿里云账单数据，支持账单总览、实例账单、账号账单、分账账单，以及本地数据下载与管理
---

查询阿里云账单数据，支持账单总览、实例账单、账号账单、分账账单，以及本地数据下载与管理。

## 脚本位置

本 skill 脚本位于 skill 目录内，运行时使用 skill 目录下的 `aliyun_bill.py`。

## 参数

用户输入: $ARGUMENTS

支持以下子命令和参数格式:

**实时查询：**
- `/aliyun-bill overview [YYYY-MM] [产品代码]` — 查询账单总览
- `/aliyun-bill instance [YYYY-MM] [产品代码]` — 查询实例账单明细
- `/aliyun-bill account [YYYY-MM] [产品代码]` — 查询账号账单
- `/aliyun-bill split [YYYY-MM] [产品代码]` — 查询分账账单

**本地数据管理：**
- `/aliyun-bill download [--cycle YYYY-MM]` — 下载全量账单到本地（默认当月）
- `/aliyun-bill list` — 列出已下载的账号和月份
- `/aliyun-bill show --name 账号 --cycle YYYY-MM [--type overview]` — 展示本地数据
- `/aliyun-bill delete --name 账号 --cycle YYYY-MM` — 删除本地数据

如果不带参数，默认执行 `overview` 查询当月账单。

## 平台适配

脚本已跨平台兼容（Windows/macOS/Linux），但 shell 命令因平台而异。

环境变量检查：
- **macOS/Linux**: `echo "AK=${ALIBABA_CLOUD_ACCESS_KEY_ID:+已设置}"`
- **Windows PowerShell**: `$env:ALIBABA_CLOUD_ACCESS_KEY_ID`

运行命令（脚本位于 skill 目录内）：
- **macOS/Linux**: `python3 <skill_dir>/aliyun_bill.py <子命令> [参数]`
- **Windows**: `python <skill_dir>/aliyun_bill.py <子命令> [参数]`

## 执行步骤

1. 检查环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID` 和 `ALIBABA_CLOUD_ACCESS_KEY_SECRET` 是否已设置。
   未设置时提示用户配置：
   - macOS/Linux: `export ALIBABA_CLOUD_ACCESS_KEY_ID=xxx`
   - Windows PowerShell: `$env:ALIBABA_CLOUD_ACCESS_KEY_ID="xxx"`

2. 确保依赖已安装（首次使用时 `pip install -r <skill_dir>/requirements.txt`）。

3. 解析用户参数并运行对应命令：
   - 第一个词作为子命令，默认 `overview`
   - `download`/`show` 需要 `--name`/`--cycle` 时按 argparse 要求传递
   - 脚本路径为 skill 目录下的 `aliyun_bill.py`
   - Python: macOS/Linux 用 `python3`，Windows 用 `python`

4. 将结果以 Markdown 表格形式展示给用户。查询失败时分析错误并给出修复建议。

## 产品代码参考

常用产品代码: ecs(云服务器 ECS), rds(云数据库 RDS), oss(对象存储), slb(负载均衡), nat(NAT网关), eip(弹性公网IP), vpn(VPN网关), cdn(CDN), nas(文件存储), csk(容器服务)

## 常见问题

- AccessKey 未配置：macOS/Linux 用 `export`，Windows 用 `$env:` 或 `set`
- 权限不足：RAM 用户需授予 `AliyunBSSReadOnlyAccess` 权限。注意不同 API 权限粒度不同——QueryBillOverview 权限较低，DescribeInstanceBill/QueryAccountBill/DescribeSplitItemBill 需要更高权限
- 账期数据为空：当月数据可能延迟 24 小时
- 仅支持近 18 个月账期数据
- download 遇到无权限接口会自动跳过，仅保存有权限的数据