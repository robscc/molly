#!/usr/bin/env python3
"""火山引擎账单查询工具 - 基于费用中心 OpenAPI (2022-01-01)"""

import argparse
import json
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path

import volcenginesdkcore
import volcenginesdkbilling


def create_client() -> volcenginesdkbilling.BILLINGApi:
    ak = os.environ.get("VOLCENGINE_ACCESS_KEY_ID") or os.environ.get("VOLC_ACCESSKEY")
    sk = os.environ.get("VOLCENGINE_SECRET_ACCESS_KEY") or os.environ.get("VOLC_SECRETKEY")
    if not ak or not sk:
        print("错误: 请设置环境变量 VOLCENGINE_ACCESS_KEY_ID 和 VOLCENGINE_SECRET_ACCESS_KEY", file=sys.stderr)
        sys.exit(1)
    configuration = volcenginesdkcore.Configuration()
    configuration.ak = ak
    configuration.sk = sk
    configuration.region = "cn-north-1"
    return volcenginesdkbilling.BILLINGApi(volcenginesdkcore.ApiClient(configuration))


def list_bill_overview_by_category(bill_period: str, billing_mode: list = None) -> dict:
    """查询账单总览 - 账号汇总"""
    if billing_mode is None:
        billing_mode = ["1", "2"]
    client = create_client()
    request = volcenginesdkbilling.ListBillOverviewByCategoryRequest(
        bill_period=bill_period,
        billing_mode=billing_mode,
    )
    resp = client.list_bill_overview_by_category(request)
    return resp.to_dict()


def list_bill_overview_by_prod(
    bill_period: str,
    product: list = None,
    billing_mode: list = None,
    limit: int = 300,
) -> dict:
    """查询账单总览 - 产品汇总（支持自动分页）"""
    if billing_mode is None:
        billing_mode = ["1", "2"]  # 默认查询包年包月+按量计费
    client = create_client()
    all_items = []
    offset = 0

    while True:
        request = volcenginesdkbilling.ListBillOverviewByProdRequest(
            bill_period=bill_period,
            product=product,
            billing_mode=billing_mode,
            limit=limit,
            offset=offset,
            need_record_num=1,
        )
        resp = client.list_bill_overview_by_prod(request)
        data = resp.to_dict()
        items = data.get("list", [])
        all_items.extend(items)
        total = data.get("total", 0)
        if not items or offset + limit >= total:
            break
        offset += limit

    return {"list": all_items, "total": len(all_items)}


def list_bill_detail(
    bill_period: str,
    product: list = None,
    billing_mode: list = None,
    expense_date: str = None,
    group_period: int = None,
    group_term: int = None,
    instance_no: str = None,
    limit: int = 300,
) -> dict:
    """分页查询账单明细（支持自动分页）"""
    if billing_mode is None:
        billing_mode = ["1", "2"]
    client = create_client()
    all_items = []
    offset = 0

    while True:
        request = volcenginesdkbilling.ListBillDetailRequest(
            bill_period=bill_period,
            product=product,
            billing_mode=billing_mode,
            expense_date=expense_date,
            group_period=group_period,
            group_term=group_term,
            instance_no=instance_no,
            limit=limit,
            offset=offset,
            need_record_num=1,
        )
        resp = client.list_bill_detail(request)
        data = resp.to_dict()
        items = data.get("list", [])
        all_items.extend(items)
        total = data.get("total", 0)
        if not items or offset + limit >= total:
            break
        offset += limit

    return {"list": all_items, "total": len(all_items)}


def list_split_bill_detail(
    bill_period: str,
    product: list = None,
    billing_mode: list = None,
    expense_date: str = None,
    limit: int = 300,
) -> dict:
    """分页查询分账账单（支持自动分页）"""
    if billing_mode is None:
        billing_mode = ["1", "2"]
    client = create_client()
    all_items = []
    offset = 0

    while True:
        request = volcenginesdkbilling.ListSplitBillDetailRequest(
            bill_period=bill_period,
            product=product,
            billing_mode=billing_mode,
            expense_date=expense_date,
            limit=limit,
            offset=offset,
            need_record_num=1,
        )
        resp = client.list_split_bill_detail(request)
        data = resp.to_dict()
        items = data.get("list", [])
        all_items.extend(items)
        total = data.get("total", 0)
        if not items or offset + limit >= total:
            break
        offset += limit

    return {"list": all_items, "total": len(all_items)}


# ── 本地数据管理 ──────────────────────────────────────────────

SCRIPT_DIR = Path(__file__).resolve().parent
DATA_DIR = SCRIPT_DIR / "data"


def resolve_account_name(bill_period: str) -> str:
    """通过 overview API 获取 payer_user_name 作为账号名"""
    try:
        data = list_bill_overview_by_category(bill_period)
        for group in data.get("list", []):
            for item in group.get("list", []):
                name = item.get("payer_user_name", "").strip()
                if name:
                    return name
    except Exception:
        pass
    # fallback: 用 AK 后8位
    ak = os.environ.get("VOLCENGINE_ACCESS_KEY_ID") or os.environ.get("VOLC_ACCESSKEY") or ""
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
    # 清理空的账号目录
    account_dir = DATA_DIR / account
    if account_dir.exists() and not any(account_dir.iterdir()):
        account_dir.rmdir()
    print(f"已删除: {target.relative_to(SCRIPT_DIR)}")


# ── 格式化输出 ────────────────────────────────────────────────

def format_overview(data: dict) -> str:
    """格式化账单总览（账号汇总）输出"""
    outer_list = data.get("list", [])
    if not outer_list:
        return "无账单数据"

    lines = ["## 账单总览 - 账号汇总"]
    for group in outer_list:
        inner_list = group.get("list", []) if isinstance(group, dict) else []
        for item in inner_list:
            owner = item.get("owner_user_name", item.get("owner_id", ""))
            category = item.get("bill_category_parent", "")
            original = float(item.get("original_bill_amount", 0) or 0)
            payable = float(item.get("payable_amount", 0) or 0)
            paid = float(item.get("paid_amount", 0) or 0)
            unpaid = float(item.get("unpaid_amount", 0) or 0)
            lines.append(f"\n**账号: {owner} | 类型: {category}**")
            lines.append(f"原价: ¥{original:.2f} | 应付: ¥{payable:.2f} | 已付: ¥{paid:.2f} | 欠费: ¥{unpaid:.2f}")
    return "\n".join(lines)


def format_prod_overview(data: dict) -> str:
    """格式化账单总览（产品汇总）输出"""
    items = data.get("list", [])
    if not items:
        return "无产品账单数据"

    lines = [f"## 账单总览 - 产品汇总 (共 {len(items)} 项)"]
    lines.append("")

    total_payable = sum(float(i.get("payable_amount", 0) or 0) for i in items)
    lines.append(f"**应付总额: ¥{total_payable:.2f}**")
    lines.append("")
    lines.append("| 产品 | 计费模式 | 原价 | 折后价 | 应付 | 已付 | 欠费 |")
    lines.append("|------|----------|------|--------|------|------|------|")

    billing_mode_map = {"1": "包年包月", "2": "按量计费", "3": "合同计费", "4": "履约计费"}
    for item in sorted(items, key=lambda x: float(x.get("payable_amount", 0) or 0), reverse=True):
        product = item.get("product_zh", item.get("product", "未知"))
        mode = billing_mode_map.get(str(item.get("billing_mode", "")), str(item.get("billing_mode", "-")))
        original = float(item.get("original_bill_amount", 0) or 0)
        discount = float(item.get("discount_bill_amount", 0) or 0)
        payable = float(item.get("payable_amount", 0) or 0)
        paid = float(item.get("paid_amount", 0) or 0)
        unpaid = float(item.get("unpaid_amount", 0) or 0)
        lines.append(f"| {product} | {mode} | ¥{original:.2f} | ¥{discount:.2f} | ¥{payable:.2f} | ¥{paid:.2f} | ¥{unpaid:.2f} |")

    return "\n".join(lines)


def format_bill_detail(data: dict) -> str:
    """格式化账单明细输出"""
    items = data.get("list", [])
    if not items:
        return "无账单明细数据"

    lines = [f"## 账单明细 (共 {data.get('total', len(items))} 条)"]
    lines.append("")
    lines.append("| 产品 | 实例ID | 配置 | 地域 | 原价 | 应付 | 已付 |")
    lines.append("|------|--------|------|------|------|------|------|")

    for item in sorted(items, key=lambda x: float(x.get("payable_amount", 0) or 0), reverse=True)[:50]:
        product = item.get("product_zh", item.get("product", "未知"))
        instance = item.get("instance_no", "-")
        config = item.get("config_name", "-")
        region = item.get("region", "-")
        original = float(item.get("original_bill_amount", 0) or 0)
        payable = float(item.get("payable_amount", 0) or 0)
        paid = float(item.get("paid_amount", 0) or 0)
        lines.append(f"| {product} | {instance} | {config} | {region} | ¥{original:.2f} | ¥{payable:.2f} | ¥{paid:.2f} |")

    if len(items) > 50:
        lines.append(f"\n_（仅显示前 50 条，共 {len(items)} 条）_")

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="火山引擎账单查询工具")
    subparsers = parser.add_subparsers(dest="command", help="子命令")

    # overview - 账号汇总
    p_overview = subparsers.add_parser("overview", help="账单总览 - 账号汇总")
    p_overview.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM (默认当月)")
    p_overview.add_argument("--mode", default=None, help="计费模式: 1=包年包月 2=按量计费 3=合同计费 4=履约计费")
    p_overview.add_argument("--json", action="store_true", help="输出原始 JSON")

    # product - 产品汇总
    p_product = subparsers.add_parser("product", help="账单总览 - 产品汇总")
    p_product.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM")
    p_product.add_argument("--product", default=None, help="产品名称 (如 ECS)")
    p_product.add_argument("--mode", default=None, help="计费模式")
    p_product.add_argument("--json", action="store_true", help="输出原始 JSON")

    # detail - 账单明细
    p_detail = subparsers.add_parser("detail", help="账单明细")
    p_detail.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM")
    p_detail.add_argument("--product", default=None, help="产品名称")
    p_detail.add_argument("--mode", default=None, help="计费模式")
    p_detail.add_argument("--date", default=None, help="账单日期 YYYY-MM-DD")
    p_detail.add_argument("--group-period", type=int, default=None, choices=[0, 1, 2], help="统计周期: 0=账期 1=按天 2=明细")
    p_detail.add_argument("--group-term", type=int, default=None, choices=[0, 1, 2, 3], help="统计项: 0=计费项 1=实例 2=产品 3=账号")
    p_detail.add_argument("--instance", default=None, help="实例 ID")
    p_detail.add_argument("--json", action="store_true", help="输出原始 JSON")

    # split - 分账账单
    p_split = subparsers.add_parser("split", help="分账账单")
    p_split.add_argument("--cycle", default=datetime.now().strftime("%Y-%m"), help="账期 YYYY-MM")
    p_split.add_argument("--product", default=None, help="产品名称")
    p_split.add_argument("--mode", default=None, help="计费模式")
    p_split.add_argument("--date", default=None, help="账单日期 YYYY-MM-DD")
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
    p_show.add_argument("--type", default="product", choices=["overview", "product", "detail", "split"],
                        help="数据类型 (默认 product)")

    # delete - 删除本地数据
    p_delete = subparsers.add_parser("delete", help="删除本地保存的账单数据")
    p_delete.add_argument("--name", required=True, help="账号名")
    p_delete.add_argument("--cycle", required=True, help="账期 YYYY-MM")

    args = parser.parse_args()

    if not args.command:
        parser.print_help()
        sys.exit(1)

    def parse_mode(mode_str):
        return [mode_str] if mode_str else None

    def parse_product(prod_str):
        return [prod_str] if prod_str else None

    try:
        if args.command == "overview":
            result = list_bill_overview_by_category(args.cycle, parse_mode(args.mode))
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
            else:
                print(format_overview(result))

        elif args.command == "product":
            result = list_bill_overview_by_prod(args.cycle, parse_product(args.product), parse_mode(args.mode))
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
            else:
                print(format_prod_overview(result))

        elif args.command == "detail":
            result = list_bill_detail(
                args.cycle,
                parse_product(args.product),
                parse_mode(args.mode),
                args.date,
                args.group_period,
                args.group_term,
                args.instance,
            )
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
            else:
                print(format_bill_detail(result))

        elif args.command == "split":
            result = list_split_bill_detail(
                args.cycle,
                parse_product(args.product),
                parse_mode(args.mode),
                args.date,
            )
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
            else:
                print(json.dumps(result, ensure_ascii=False, indent=2, default=str))

        elif args.command == "download":
            print(f"正在下载 {args.cycle} 账单数据...")
            account = resolve_account_name(args.cycle)
            print(f"账号: {account}")

            print("  [1/4] 账号汇总...")
            overview = list_bill_overview_by_category(args.cycle)
            save_data(account, args.cycle, "overview", overview)

            print("  [2/4] 产品汇总...")
            product = list_bill_overview_by_prod(args.cycle)
            save_data(account, args.cycle, "product", product)

            print("  [3/4] 账单明细...")
            detail = list_bill_detail(args.cycle)
            save_data(account, args.cycle, "detail", detail)

            print("  [4/4] 分账账单...")
            split = list_split_bill_detail(args.cycle)
            save_data(account, args.cycle, "split", split)

            target = DATA_DIR / account / args.cycle
            print(f"\n已保存到: {target.relative_to(SCRIPT_DIR)}/")
            print(f"  overview.json  product.json  detail.json  split.json")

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
            elif args.type == "product":
                print(format_prod_overview(result))
            elif args.type == "detail":
                print(format_bill_detail(result))
            else:
                print(json.dumps(result, ensure_ascii=False, indent=2, default=str))

        elif args.command == "delete":
            delete_saved_data(args.name, args.cycle)

    except Exception as e:
        print(f"错误: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
