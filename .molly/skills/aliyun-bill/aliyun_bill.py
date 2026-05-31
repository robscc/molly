#!/usr/bin/env python3
"""阿里云账单查询工具 - 基于 BSS OpenAPI (2017-12-14)"""

import argparse
import json
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path

from alibabacloud_bssopenapi20171214.client import Client as BssOpenApiClient
from alibabacloud_bssopenapi20171214 import models as bss_models
from alibabacloud_tea_openapi import models as open_api_models


def create_client() -> BssOpenApiClient:
    access_key_id = os.environ.get("ALIBABA_CLOUD_ACCESS_KEY_ID")
    access_key_secret = os.environ.get("ALIBABA_CLOUD_ACCESS_KEY_SECRET")
    if not access_key_id or not access_key_secret:
        print("错误: 请设置环境变量 ALIBABA_CLOUD_ACCESS_KEY_ID 和 ALIBABA_CLOUD_ACCESS_KEY_SECRET", file=sys.stderr)
        sys.exit(1)
    config = open_api_models.Config(
        access_key_id=access_key_id,
        access_key_secret=access_key_secret,
    )
    config.endpoint = "business.aliyuncs.com"
    return BssOpenApiClient(config)


def query_bill_overview(billing_cycle: str, product_code: str = None, subscription_type: str = None) -> dict:
    """查询账单总览"""
    client = create_client()
    request = bss_models.QueryBillOverviewRequest(
        billing_cycle=billing_cycle,
        product_code=product_code,
        subscription_type=subscription_type,
    )
    response = client.query_bill_overview(request)
    return response.body.to_map()


def describe_instance_bill(
    billing_cycle: str,
    product_code: str = None,
    granularity: str = "MONTHLY",
    billing_date: str = None,
    instance_id: str = None,
    max_results: int = 300,
) -> dict:
    """查询实例账单明细（支持自动分页）"""
    client = create_client()
    all_items = []
    next_token = None

    while True:
        request = bss_models.DescribeInstanceBillRequest(
            billing_cycle=billing_cycle,
            product_code=product_code,
            granularity=granularity,
            billing_date=billing_date,
            instance_id=instance_id,
            max_results=max_results,
            next_token=next_token,
        )
        response = client.describe_instance_bill(request)
        body = response.body.to_map()

        if not body.get("Success"):
            return body

        data = body.get("Data", {})
        items = data.get("Items", [])
        all_items.extend(items)
        next_token = data.get("NextToken")
        if not next_token:
            break

    return {
        "Success": True,
        "Data": {
            "BillingCycle": billing_cycle,
            "TotalCount": len(all_items),
            "Items": all_items,
        },
    }


def query_account_bill(
    billing_cycle: str,
    product_code: str = None,
    page_num: int = 1,
    page_size: int = 300,
) -> dict:
    """查询账号账单"""
    client = create_client()
    request = bss_models.QueryAccountBillRequest(
        billing_cycle=billing_cycle,
        product_code=product_code,
        page_num=page_num,
        page_size=page_size,
    )
    response = client.query_account_bill(request)
    return response.body.to_map()


def describe_split_item_bill(
    billing_cycle: str,
    product_code: str = None,
    max_results: int = 300,
) -> dict:
    """查询分账账单（支持自动分页）"""
    client = create_client()
    all_items = []
    next_token = None

    while True:
        request = bss_models.DescribeSplitItemBillRequest(
            billing_cycle=billing_cycle,
            product_code=product_code,
            max_results=max_results,
            next_token=next_token,
        )
        response = client.describe_split_item_bill(request)
        body = response.body.to_map()

        if not body.get("Success"):
            return body

        data = body.get("Data", {})
        items = data.get("Items", [])
        all_items.extend(items)
        next_token = data.get("NextToken")
        if not next_token:
            break

    return {
        "Success": True,
        "Data": {
            "BillingCycle": billing_cycle,
            "TotalCount": len(all_items),
            "Items": all_items,
        },
    }


# ── 本地数据管理 ──────────────────────────────────────────────

SCRIPT_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRIPT_DIR / "data"


def resolve_account_name(billing_cycle: str) -> str:
    """通过 overview API 获取账号名"""
    try:
        data = query_bill_overview(billing_cycle)
        if data.get("Success"):
            name = data.get("Data", {}).get("AccountName", "").strip()
            if name:
                return name
    except Exception:
        pass
    ak = os.environ.get("ALIBABA_CLOUD_ACCESS_KEY_ID") or ""
    return f"account_{ak[-8:]}" if len(ak) >= 8 else "unknown"


def save_data(account: str, cycle: str, data_type: str, data: dict):
    """保存账单数据到 data/{account}/{cycle}/{type}.json"""
    target = DATA_DIR / account / cycle
    target.mkdir(parents=True, exist_ok=True)
    filepath = target / f"{data_type}.json"
    filepath.write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str), encoding="utf-8")


def load_data(account: str, cycle: str, data_type: str) -> dict:
    """读取本地保存的账单数据"""
    filepath = DATA_DIR / account / cycle / f"{data_type}.json"
    if not filepath.exists():
        print(f"错误: 文件不存在 {filepath}", file=sys.stderr)
        sys.exit(1)
    return json.loads(filepath.read_text(encoding="utf-8"))


def list_saved_accounts() -> dict[str, list[str]]:
    """扫描 data/ 目录，返回 {账号: [月份列表]}"""
    if not DATA_DIR.exists():
        return {}
    result = {}
    for account_dir in sorted(DATA_DIR.iterdir()):
        if account_dir.is_dir():
            months = sorted(
                d.name for d in account_dir.iterdir()
                if d.is_dir() and any(d.glob("*.json"))
            )
            if months:
                result[account_dir.name] = months
    return result


def delete_saved_data(account: str, cycle: str):
    """删除指定账号/月份的数据目录"""
    target = DATA_DIR / account / cycle
    if not target.exists():
        print(f"错误: 目录不存在 {target}", file=sys.stderr)
        sys.exit(1)
    shutil.rmtree(target)
    account_dir = DATA_DIR / account
    if account_dir.exists() and not any(account_dir.iterdir()):
        account_dir.rmdir()
    print(f"已删除: {target.relative_to(SCRIPT_DIR)}")


# ── 格式化输出 ────────────────────────────────────────────────

def format_overview(data: dict) -> str:
    """格式化账单总览输出"""
    if not data.get("Success"):
        return f"查询失败: {data.get('Message', '未知错误')}"

    bill_data = data.get("Data", {})
    items = bill_data.get("Items", {}).get("Item", [])
    if not items:
        return f"账期 {bill_data.get('BillingCycle', '')} 无账单数据"

    lines = [f"## 账单总览 - {bill_data.get('BillingCycle', '')}"]
    lines.append(f"账号: {bill_data.get('AccountName', '')} ({bill_data.get('AccountID', '')})")
    lines.append("")

    total_pretax = sum(item.get("PretaxAmount", 0) or 0 for item in items)
    total_payment = sum(item.get("PaymentAmount", 0) or 0 for item in items)
    lines.append(f"**应付总额: ¥{total_pretax:.2f} | 实付总额: ¥{total_payment:.2f}**")
    lines.append("")
    lines.append("| 产品 | 订阅类型 | 原价 | 优惠 | 应付 | 实付 |")
    lines.append("|------|----------|------|------|------|------|")

    for item in sorted(items, key=lambda x: x.get("PretaxAmount", 0) or 0, reverse=True):
        product = item.get("ProductName", item.get("ProductCode", "未知"))
        sub_type = "预付" if item.get("SubscriptionType") == "Subscription" else "后付"
        gross = item.get("PretaxGrossAmount", 0) or 0
        discount = item.get("InvoiceDiscount", 0) or 0
        pretax = item.get("PretaxAmount", 0) or 0
        payment = item.get("PaymentAmount", 0) or 0
        lines.append(f"| {product} | {sub_type} | ¥{gross:.2f} | ¥{discount:.2f} | ¥{pretax:.2f} | ¥{payment:.2f} |")

    return "\n".join(lines)


def format_instance_bill(data: dict) -> str:
    """格式化实例账单输出"""
    if not data.get("Success"):
        return f"查询失败: {data.get('Message', '未知错误')}"

    bill_data = data.get("Data", {})
    items = bill_data.get("Items", [])
    if not items:
        return f"账期 {bill_data.get('BillingCycle', '')} 无实例账单数据"

    total_pretax = sum(float(i.get("PretaxAmount", 0) or 0) for i in items)
    total_payment = sum(float(i.get("PaymentAmount", 0) or 0) for i in items)

    lines = [f"## 实例账单 - {bill_data.get('BillingCycle', '')}"]
    lines.append(f"共 {bill_data.get('TotalCount', len(items))} 条记录 | **应付总额: ¥{total_pretax:,.2f}** | 实付总额: ¥{total_payment:,.2f}")
    lines.append("")
    lines.append("| 产品 | 实例ID | 实例规格 | 地域 | 应付 | 实付 |")
    lines.append("|------|--------|----------|------|------|------|")

    for item in sorted(items, key=lambda x: float(x.get("PretaxAmount", 0) or 0), reverse=True)[:50]:
        product = item.get("ProductName", item.get("ProductCode", "未知"))
        instance_id = item.get("InstanceID", "-")
        spec = item.get("InstanceSpec", "-")
        region = item.get("Region", "-")
        pretax = float(item.get("PretaxAmount", 0) or 0)
        payment = float(item.get("PaymentAmount", 0) or 0)
        lines.append(f"| {product} | {instance_id} | {spec} | {region} | ¥{pretax:.2f} | ¥{payment:.2f} |")

    if len(items) > 50:
        lines.append(f"\n_（仅显示前 50 条，共 {len(items)} 条）_")

    return "\n".join(lines)


def format_account_bill(data: dict) -> str:
    """格式化账号账单输出"""
    if not data.get("Success"):
        return f"查询失败: {data.get('Message', '未知错误')}"

    bill_data = data.get("Data", {})
    items = bill_data.get("Items", {}).get("Item", [])
    if not items:
        return "无账号账单数据"

    lines = [f"## 账号账单 - {bill_data.get('BillingCycle', '')}"]
    lines.append(f"账号: {bill_data.get('AccountName', '')} ({bill_data.get('AccountID', '')})")
    lines.append("")

    total_payment = sum(item.get("PaymentAmount", 0) or 0 for item in items)
    lines.append(f"**实付总额: ¥{total_payment:.2f}**")
    lines.append("")
    lines.append("| 产品 | 原价 | 应付 | 实付 |")
    lines.append("|------|------|------|------|")

    for item in sorted(items, key=lambda x: x.get("PretaxAmount", 0) or 0, reverse=True):
        product = item.get("ProductName", item.get("ProductCode", "未知"))
        pretax = item.get("PretaxAmount", 0) or 0
        payment = item.get("PaymentAmount", 0) or 0
        gross = item.get("PretaxGrossAmount", 0) or 0
        lines.append(f"| {product} | ¥{gross:.2f} | ¥{pretax:.2f} | ¥{payment:.2f} |")

    return "\n".join(lines)


def format_split_bill(data: dict) -> str:
    """格式化分账账单输出"""
    if not data.get("Success"):
        return f"查询失败: {data.get('Message', '未知错误')}"

    bill_data = data.get("Data", {})
    items = bill_data.get("Items", [])
    if not items:
        return "无分账账单数据"

    lines = [f"## 分账账单 - {bill_data.get('BillingCycle', '')}"]
    lines.append(f"共 {bill_data.get('TotalCount', len(items))} 条记录")
    lines.append("")
    lines.append("| 产品 | 实例ID | 分拆项 | 应付 | 实付 |")
    lines.append("|------|--------|--------|------|------|")

    for item in sorted(items, key=lambda x: x.get("PretaxAmount", 0) or 0, reverse=True)[:50]:
        product = item.get("ProductName", item.get("ProductCode", "未知"))
        instance = item.get("InstanceID", "-")
        split_item = item.get("SplitItemName", "-")
        pretax = item.get("PretaxAmount", 0) or 0
        payment = item.get("PaymentAmount", 0) or 0
        lines.append(f"| {product} | {instance} | {split_item} | ¥{pretax:.2f} | ¥{payment:.2f} |")

    if len(items) > 50:
        lines.append(f"\n_（仅显示前 50 条，共 {len(items)} 条）_")

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="阿里云账单查询工具")
    subparsers = parser.add_subparsers(dest="command", help="子命令")

    # overview
    p_overview = subparsers.add_parser("overview", help="账单总览")
    p_overview.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM (默认当月)")
    p_overview.add_argument("--product", default=None, help="产品代码 (如 ecs, rds)")
    p_overview.add_argument("--type", dest="subscription_type", default=None, choices=["Subscription", "PayAsYouGo"], help="订阅类型")
    p_overview.add_argument("--json", action="store_true", help="输出原始 JSON")

    # instance
    p_instance = subparsers.add_parser("instance", help="实例账单明细")
    p_instance.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM")
    p_instance.add_argument("--product", default=None, help="产品代码")
    p_instance.add_argument("--granularity", default="MONTHLY", choices=["MONTHLY", "DAILY"], help="粒度")
    p_instance.add_argument("--date", default=None, help="账单日期 YYYY-MM-DD (DAILY 粒度时必填)")
    p_instance.add_argument("--instance-id", default=None, help="实例 ID")
    p_instance.add_argument("--json", action="store_true", help="输出原始 JSON")

    # account
    p_account = subparsers.add_parser("account", help="账号账单")
    p_account.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM")
    p_account.add_argument("--product", default=None, help="产品代码")
    p_account.add_argument("--json", action="store_true", help="输出原始 JSON")

    # split
    p_split = subparsers.add_parser("split", help="分账账单")
    p_split.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM")
    p_split.add_argument("--product", default=None, help="产品代码")
    p_split.add_argument("--json", action="store_true", help="输出原始 JSON")

    # download - 下载并保存全量账单
    p_download = subparsers.add_parser("download", help="下载并保存全量账单到本地")
    p_download.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM (默认当月)")

    # list - 列出已保存数据
    p_list = subparsers.add_parser("list", help="列出已下载的账号和月份")

    # show - 展示本地已保存数据
    p_show = subparsers.add_parser("show", help="展示本地已保存的账单数据")
    p_show.add_argument("--name", required=True, help="账号名")
    p_show.add_argument("--cycle", required=True, help="账期 YYYY-MM")
    p_show.add_argument("--type", default="overview", choices=["overview", "instance", "account", "split"],
                        help="数据类型 (默认 overview)")

    # delete - 删除本地数据
    p_delete = subparsers.add_parser("delete", help="删除本地保存的账单数据")
    p_delete.add_argument("--name", required=True, help="账号名")
    p_delete.add_argument("--cycle", required=True, help="账期 YYYY-MM")

    args = parser.parse_args()

    if not args.command:
        parser.print_help()
        sys.exit(1)

    try:
        if args.command == "overview":
            result = query_bill_overview(args.cycle, args.product, args.subscription_type)
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2))
            else:
                print(format_overview(result))

        elif args.command == "instance":
            if args.date:
                args.granularity = "DAILY"
            if args.granularity == "DAILY" and not args.date:
                print("错误: DAILY 粒度需要指定 --date 参数", file=sys.stderr)
                sys.exit(1)
            result = describe_instance_bill(args.cycle, args.product, args.granularity, args.date, args.instance_id)
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2))
            else:
                print(format_instance_bill(result))

        elif args.command == "account":
            result = query_account_bill(args.cycle, args.product)
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2))
            else:
                print(format_account_bill(result))

        elif args.command == "split":
            result = describe_split_item_bill(args.cycle, args.product)
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2))
            else:
                print(format_split_bill(result))

        elif args.command == "download":
            print(f"正在下载 {args.cycle} 账单数据...")
            account = resolve_account_name(args.cycle)
            print(f"账号: {account}")

            downloads = [
                ("overview", "账单总览", lambda: query_bill_overview(args.cycle)),
                ("instance", "实例账单", lambda: describe_instance_bill(args.cycle)),
                ("account", "账号账单", lambda: query_account_bill(args.cycle)),
                ("split", "分账账单", lambda: describe_split_item_bill(args.cycle)),
            ]

            saved = 0
            for i, (dtype, label, fn) in enumerate(downloads, 1):
                print(f"  [{i}/4] {label}...", end=" ", flush=True)
                try:
                    data = fn()
                    save_data(account, args.cycle, dtype, data)
                    print("OK")
                    saved += 1
                except Exception as e:
                    msg = str(e)
                    if "NotAuthorized" in msg:
                        print("跳过 (无权限)")
                    else:
                        print(f"失败: {msg[:60]}")

            target = DATA_DIR / account / args.cycle
            print(f"\n已保存到: {target.relative_to(SCRIPT_DIR)}/ ({saved} 项)")
            for f in sorted(target.glob("*.json")) if target.exists() else []:
                print(f"  {f.name}")

        elif args.command == "list":
            accounts = list_saved_accounts()
            if not accounts:
                print("暂无本地数据")
            else:
                for acct, months in accounts.items():
                    print(f"\n{acct}/")
                    for m in months:
                        target = DATA_DIR / acct / m
                        files = sorted(f.name for f in target.glob("*.json"))
                        sizes = sum((target / f).stat().st_size for f in files)
                        print(f"  {m}/  ({len(files)} 文件, {sizes:,} bytes)")

        elif args.command == "show":
            result = load_data(args.name, args.cycle, args.type)
            if args.type == "overview":
                print(format_overview(result))
            elif args.type == "instance":
                print(format_instance_bill(result))
            elif args.type == "account":
                print(format_account_bill(result))
            else:
                print(format_split_bill(result))

        elif args.command == "delete":
            delete_saved_data(args.name, args.cycle)

    except Exception as e:
        print(f"错误: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
