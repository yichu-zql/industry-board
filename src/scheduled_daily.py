"""Windows 每 15 分钟触发。已通过正式站校验的业务日不会重复采集。"""
import argparse
import datetime as dt
import json
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from types import SimpleNamespace

import daily_refresh as refresh
from platform_daily import TZ

START_HOUR = 10
LOCAL_CREDENTIAL_ERROR = 'Windows 凭据操作失败'


def target_day(now):
    # 00:00 到 09:59 仍补上一轮，避免跨午夜就跳过延迟的数据。
    business_day = (now.astimezone(TZ) - dt.timedelta(hours=START_HOUR)).date()
    return (business_day - dt.timedelta(days=1)).isoformat()


def load(path):
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding='utf-8'))


def record(root, **fields):
    fields['at'] = dt.datetime.now(TZ).isoformat()
    refresh.atomic_write(root/'cache/platform-daily-status.json',
                         json.dumps(fields, ensure_ascii=False, indent=2))


def execute(root, publisher, now, verify=False):
    target = target_day(now)
    cache = root/'cache'
    pending = cache/'platform-pending.json'
    success = load(cache/'platform-daily-success.json')
    last = success.get('cutoff', '')
    if not pending.exists() and last >= target and not verify:
        return 0
    if verify:
        import platform_products
        import platform_daily
        html = (root/'output/行业竞品看板.html').read_bytes().decode()
        data = refresh.read_data(html)
        if last < target or platform_daily.signature(data) != success['signature']:
            raise ValueError('本地成功版本与目标不一致')
        platform_products.validate(data, root)
        refresh.verify_live(html, success['commit'], last, data)
        return 0
    status = load(cache/'platform-daily-status.json')
    # 旧版把本机凭据读取异常也锁到次日。仅放行这类旧状态，明确拒绝授权仍暂停。
    if (status.get('status') == 'blocked' and status.get('target') == target
            and not status.get('error', '').startswith(LOCAL_CREDENTIAL_ERROR)):
        return 2
    attempt = 1 + (status.get('attempt', 0) if status.get('target') == target else 0)
    print(now.isoformat(), '目标', target, '第', attempt, '轮', flush=True)
    record(root, status='running', target=target, attempt=attempt)
    args = SimpleNamespace(root=root, publisher_dir=publisher, until=target, scheduled=True,
        incremental=True, full_platform=False, include_source=False, prepare_only=False,
        baseline=None, candidate_data=None, message='Refresh daily brand and product rankings')
    try:
        done = refresh.run(args)
        if done < target:
            # 若前一天发布未验证，先完成其验证，再补到当前目标。
            done = refresh.run(args)
        if done != target:
            raise RuntimeError('目标日尚未完成')
        return 0
    except Exception as exc:
        code = getattr(exc, 'errno', None) or (exc.args[0] if exc.args else None)
        denied = code in (1044, 1045) or any(t in str(exc) for t in
            ('HTTP 401', '仓库没有写入权限', '保存GitHub令牌'))
        # 不将数据库连接参数或访问令牌写入日志。
        reason = str(exc)[:180] if isinstance(exc,(ValueError, RuntimeError)) else type(exc).__name__
        if str(exc).startswith(LOCAL_CREDENTIAL_ERROR):
            reason = '本机读取发布凭据失败，下次触发时重新读取'
        elif isinstance(code, int) and not isinstance(exc, (ValueError, RuntimeError)):
            reason += ' (' + str(code) + ')'
        state = 'blocked' if denied else 'retry'
        record(root, status=state, target=target, attempt=attempt, error=reason)
        print(dt.datetime.now(TZ).isoformat(), state, reason, flush=True)
        return 2 if denied else 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--publisher-dir', required=True)
    parser.add_argument('--verify-only', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    now = dt.datetime.now(TZ)
    log = root/'logs'/('platform-'+now.strftime('%Y-%m')+'.log')
    log.parent.mkdir(exist_ok=True)
    with log.open('a', encoding='utf-8') as handle, redirect_stdout(handle), redirect_stderr(handle):
        try:
            return execute(root, args.publisher_dir, now, args.verify_only)
        except Exception as exc:
            print(now.isoformat(), '检查失败', type(exc).__name__, str(exc)[:160], flush=True)
            return 1


if __name__ == '__main__':
    raise SystemExit(main())
