"""独立平台日更：采集→候选→校验→原子提交→部署复验→保存成功版本。"""
import argparse
import base64
import contextlib
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.request

ROOT=Path(__file__).resolve().parent
PUBLIC='https://yichu-zql.github.io/industry-board/'

def read_data(html):
    m=re.search(r'<script id="data" type="application/json">(.*?)</script>',html,re.S)
    if not m: raise ValueError('基线页面缺少数据')
    data=json.loads(m[1])
    if data.get('meta',{}).get('demo') is not False: raise ValueError('不允许演示数据')
    return data

def render(data,root):
    template=(root/'template.html').read_text(encoding='utf-8')
    ui=(root/'platform_daily_ui.js').read_text(encoding='utf-8')
    marker='<script id="data" type="application/json">null</script>'
    if marker not in template or '/* PLATFORM_DAILY_UI */' not in template:
        raise ValueError('模板缺少数据或日度脚本入口')
    payload=json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')
    return template.replace(marker,'<script id="data" type="application/json">'+payload+'</script>').replace('/* PLATFORM_DAILY_UI */',ui)

def atomic_write(path,content):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_name(path.name+'.tmp')
    with temp.open('w',encoding='utf-8',newline='') as f:
        f.write(content)
    os.replace(temp,path)

def github(publisher_dir):
    spec=importlib.util.spec_from_file_location('existing_publisher',Path(publisher_dir)/'publish.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    try:
        credential=module.token()
    except RuntimeError as exc:
        if not str(exc).startswith('Windows 凭据操作失败'): raise
        print('本机发布凭据暂时未读取，稍后再试一次',flush=True)
        time.sleep(3)
        credential=module.token()
    return module.GitHub('yichu-zql','industry-board',credential)

def fetch_public(path, head):
    request = urllib.request.Request(PUBLIC + path + '?version=' + head,
        headers={'Cache-Control':'no-cache', 'User-Agent':'IndustryBoardVerifier'})
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.read()


def verify_live(html, head, target, previous=None):
    """核对正式 HTML、两平台逐日覆盖、当月及本次变更的商品文件。"""
    import platform_daily
    live = fetch_public('', head)
    if live != html.encode('utf-8'):
        raise RuntimeError('正式页仍未切换到本次版本')
    data = read_data(live.decode('utf-8'))
    check_target(data, target)
    platform_daily.validate(data)
    known = (previous or {}).get('pf_products', {}).get('months', {})
    for month, info in data['pf_products']['months'].items():
        if month != target[:7] and known.get(month) == info:
            continue
        raw = fetch_public(info['path'], head)
        if hashlib.sha256(raw).hexdigest() != info['sha256']:
            raise RuntimeError(month+' 正式商品分片校验值不符')
        chunk = json.loads(raw)
        if chunk['coverage'] != info['coverage'] or len(chunk['cube']) != info['rows']:
            raise RuntimeError(month+' 正式商品明细与清单不一致')
    print('正式版验证通过：'+target+' 天猫、抖音品牌和商品 '+head, flush=True)


def check_target(data, target):
    pf = data['sources']['pf']
    products = data['pf_products']
    daily = data['daily']['pf']
    if not (pf['cutoff'] == daily['days'][-1] == products['cutoff'] == target):
        raise ValueError('品牌榜、商品榜与目标截止日不一致')
    for pi, name in enumerate(('天猫', '抖音')):
        for coverage in (pf['coverage'][name], products['platforms'][name]):
            if coverage['last_day'] != target or target not in coverage['dates']:
                raise ValueError(name+' 未覆盖 '+target)
        if not any(row[0] == len(daily['days'])-1 and row[1] == pi for row in daily['cube']):
            raise ValueError(name+' 目标日无品牌明细')


def blob_sha(value):
    raw=value.encode('utf-8')
    return hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()


def sync_remote_ui(gh, root, base_path, base_html, base_data):
    """远端正式页被界面更新修改时，自动拉取最新 index.html 与模板作为本轮基线。"""
    info=gh.call('GET',gh.prefix)
    branch=info['default_branch']
    head=gh.call('GET',gh.prefix+'/git/ref/heads/'+branch)['object']['sha']
    commit=gh.call('GET',gh.prefix+'/git/commits/'+head)
    tree=gh.call('GET',gh.prefix+'/git/trees/'+commit['tree']['sha']+'?recursive=1')['tree']
    files={x['path']:x for x in tree}
    remote_idx=files.get('index.html')
    if not remote_idx or remote_idx['sha']==blob_sha(base_html):
        return base_html, base_data, False
    def read_blob(entry):
        blob=gh.call('GET',gh.prefix+'/git/blobs/'+entry['sha'])
        return base64.b64decode(blob['content']).decode('utf-8')
    remote_html=read_blob(remote_idx)
    remote_data=read_data(remote_html)
    local_cut=base_data.get('sources',{}).get('pf',{}).get('cutoff','')
    remote_cut=remote_data.get('sources',{}).get('pf',{}).get('cutoff','')
    if local_cut and remote_cut < local_cut:
        raise RuntimeError('远端正式页数据日期落后于本地，停止自动同步')
    for remote_path, local_name in (('src/template.html','template.html'),('src/platform_daily_ui.js','platform_daily_ui.js')):
        entry=files.get(remote_path)
        if not entry: continue
        target_file=root/local_name
        local_text=target_file.read_text(encoding='utf-8') if target_file.exists() else ''
        if entry['sha']==blob_sha(local_text): continue
        new_text=read_blob(entry)
        if local_name=='template.html' and ('<script id="data" type="application/json">null</script>' not in new_text or '/* PLATFORM_DAILY_UI */' not in new_text):
            raise RuntimeError('远端模板缺少必要入口标记，停止自动同步')
        atomic_write(target_file,new_text)
    backup=base_path.parent/'history';backup.mkdir(exist_ok=True)
    old_hash=hashlib.sha256(base_html.encode('utf-8')).hexdigest()[:16]
    if not (backup/(old_hash+'.html')).exists():
        atomic_write(backup/(old_hash+'.html'),base_html)
    atomic_write(base_path,remote_html)
    print('已自动同步远端最新界面与基线 '+head[:7]+'（数据截至 '+remote_cut+'）',flush=True)
    return remote_html, remote_data, True


def publish(gh,html,base_html=None,assets=None,message=None):
    info=gh.call('GET',gh.prefix)
    if not info.get('permissions',{}).get('push'):raise RuntimeError('仓库没有写入权限')
    branch=info['default_branch']
    head=gh.call('GET',gh.prefix+'/git/ref/heads/'+branch)['object']['sha']
    commit=gh.call('GET',gh.prefix+'/git/commits/'+head)
    tree=gh.call('GET',gh.prefix+'/git/trees/'+commit['tree']['sha']+'?recursive=1')['tree']
    files={x['path']:x for x in tree}
    desired={'index.html':html,**(assets or {})}
    if base_html and files.get('index.html',{}).get('sha') not in (blob_sha(base_html),blob_sha(html)):
        raise RuntimeError('正式页已被其他版本修改，停止覆盖并保留候选')
    entries=[]
    for name,content in desired.items():
        if files.get(name,{}).get('sha')==blob_sha(content):continue
        blob=gh.call('POST',gh.prefix+'/git/blobs',{'content':base64.b64encode(content.encode()).decode(),'encoding':'base64'})
        entries.append({'path':name,'mode':'100644','type':'blob','sha':blob['sha']})
    if entries:
        newtree=gh.call('POST',gh.prefix+'/git/trees',{'base_tree':commit['tree']['sha'],'tree':entries})
        new=gh.call('POST',gh.prefix+'/git/commits',{'message':message or 'Refresh platform daily brand and product data','tree':newtree['sha'],'parents':[head]})
        # 再确认分支没有并发修改；不强制推送。
        if gh.call('GET',gh.prefix+'/git/ref/heads/'+branch)['object']['sha']!=head:
            raise RuntimeError('发布期间分支发生变化，停止推送')
        gh.call('PATCH',gh.prefix+'/git/refs/heads/'+branch,{'sha':new['sha'],'force':False})
        head=new['sha']
        print('已提交并推送 '+head,flush=True)
    else:
        print('仓库内容无变化，不创建版本',flush=True)
    # 仅待部署的提交需要触发；无变化且已部署时只读校验。
    latest=gh.call('GET',gh.prefix+'/pages/builds/latest',missing=True)
    if not latest or latest.get('commit')!=head or latest.get('status') not in ('built','building','queued'):
        gh.call('POST',gh.prefix+'/pages/builds',{})
    for attempt in range(40):
        status=gh.call('GET',gh.prefix+'/pages/builds/latest',missing=True)
        if status and status.get('commit')==head:
            if status.get('status')=='errored': raise RuntimeError('GitHub Pages 部署失败，候选已保留')
            if status.get('status')=='built':
                verify_live(html, head, read_data(html)['sources']['pf']['cutoff'],
                            read_data(base_html) if base_html else None)
                return head
        print('等待部署与线上内容验证 '+str(attempt+1),flush=True)
        time.sleep(8)
    raise RuntimeError('部署尚未验证成功，未推进本地成功版本')

@contextlib.contextmanager
def lock(root):
    import msvcrt
    p=root/'cache'/'platform-refresh.lock';p.parent.mkdir(exist_ok=True)
    with p.open('a+b') as f:
        f.seek(0);f.write(b'0');f.flush();f.seek(0)
        try: msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
        except OSError: raise RuntimeError('已有日更运行，本次不并发执行')
        try: yield
        finally: f.seek(0);msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)

def run(args):
    import platform_daily
    import platform_products
    root=Path(args.root).resolve()
    sys.path.insert(0,str(Path(args.publisher_dir)/'python-deps'))
    import build
    build.ROOT=str(root)
    out=root/'output';out.mkdir(exist_ok=True)
    with lock(root):
        base_path=Path(args.baseline) if args.baseline else out/'行业竞品看板.html'
        base_html=base_path.read_bytes().decode('utf-8');base=read_data(base_html)
        pending = root/'cache'/'platform-pending.json'
        gh_client=None
        if not args.prepare_only and not args.baseline and not args.candidate_data and getattr(args,'publisher_dir',None):
            gh_client=github(args.publisher_dir)
            base_html,base,synced=sync_remote_ui(gh_client,root,base_path,base_html,base)
            if synced and pending.exists():
                pending.unlink(missing_ok=True)
        scheduled = getattr(args, 'scheduled', False)
        incremental = getattr(args, 'incremental', False)
        target = args.until or platform_daily.yesterday()
        if scheduled and pending.exists():
            # 推送后断网也必须复用原候选，重建时间戳会触发并发覆盖保护。
            saved = json.loads(pending.read_text(encoding='utf-8'))
            data = saved['data']
            if saved['cutoff'] > target:
                raise ValueError('待验证版本日期超出本轮范围')
            target = saved['cutoff']
            print('恢复未验证候选 '+target, flush=True)
        elif args.candidate_data:
            data=json.loads(Path(args.candidate_data).read_text(encoding='utf-8'))
        else:
            cfg=build.load_config();cfg['mysql']['read_timeout']='180' if incremental else '600'
            until=target
            since = None
            if incremental:
                last = dt.date.fromisoformat(base['sources']['pf']['cutoff'])
                since = (last + dt.timedelta(days=1)).isoformat()
            print('采集天猫、抖音至 '+until,flush=True)
            pf=platform_daily.fetch(build,cfg,base['ind']['hd']['brands'],until,previous=None if args.full_platform else base,incremental=incremental)
            data=platform_daily.apply(base,pf)
            data['pf_products']=platform_products.refresh(build,cfg,data,root,full=args.full_platform,since=since)
            if data['pf_products'].get('images_updated_until')!=until:
                try:
                    data['pf_products']['images']=platform_products.fetch_images(build,cfg,data,root)
                    data['pf_products']['images_updated_until']=until
                except Exception as exc:
                    print('商品图片刷新未完成，保留既有主图：'+type(exc).__name__,flush=True)
            if base.get('daily') and platform_daily.signature(data)==platform_daily.signature(base):
                # 保留真实上次成功采集、生成时间，不产生空更新。
                data=base
        if data.get('meta',{}).get('demo') is not False:
            raise ValueError('拒绝发布开发样本或演示数据')
        check_target(data, target if scheduled or args.until else data['sources']['pf']['cutoff'])
        data['sources']['pf']['refresh_schedule'] = platform_daily.SCHEDULE
        added_from=platform_daily.next_after(base)
        report=platform_daily.validate(data,since=added_from)
        report['products']=platform_products.validate(data,root,since=added_from)
        # 已确认的源日期不能回退；近期大幅变动作为异常留给人工复核。
        for p,old in base.get('sources',{}).get('pf',{}).get('coverage',{}).items():
            if data['sources']['pf']['coverage'][p]['last_day']<old['last_day']:
                raise ValueError(p+' 数据截止日回退')
        html=render(data,root)
        candidate=out/'平台日度候选.html'
        atomic_write(candidate,html)
        atomic_write(out/'平台日度校验.json',json.dumps(report,ensure_ascii=False,indent=2))
        print('候选校验通过 '+json.dumps(report,ensure_ascii=False),flush=True)
        if args.prepare_only:return
        assets=platform_products.assets(data,root)
        if args.include_source:
            for name in ['scheduled_daily.py','daily_refresh.py','platform_daily.py','platform_products.py','platform_daily_ui.js','template.html','build.py','series.py']:
                assets['src/'+name]=(root/name).read_text(encoding='utf-8')
            for name in ['pf_tmall.sql','pf_douyin.sql']:
                assets['src/sql/'+name]=(root/'sql'/name).read_text(encoding='utf-8')
            for name in ['test_platform_daily.py','test_platform_products.py','test_schedule.py','test_daily_ui.cjs']:
                if (root/name).exists():assets['tests/'+name]=(root/name).read_text(encoding='utf-8')
            if (root/'DAILY_UPDATE.md').exists():assets['DAILY_UPDATE.md']=(root/'DAILY_UPDATE.md').read_text(encoding='utf-8')
        if scheduled:
            fingerprint = hashlib.sha256(html.encode()).hexdigest()
            if pending.exists() and saved['digest'] != fingerprint:
                raise RuntimeError('待验证候选与当前模板不一致')
            atomic_write(pending,json.dumps({'cutoff':target,'data':data,'digest':fingerprint},ensure_ascii=False))
        sha=publish(gh_client or github(args.publisher_dir),html,base_html,assets,args.message)
        backup=out/'history';backup.mkdir(exist_ok=True)
        old_hash=hashlib.sha256(base_html.encode()).hexdigest()[:16]
        if not (backup/(old_hash+'.html')).exists():atomic_write(backup/(old_hash+'.html'),base_html)
        atomic_write(out/'行业竞品看板.html',html)
        atomic_write(root/'cache'/'platform-daily-success.json',json.dumps({'cutoff':report['cutoff'],'commit':sha,'verified_at':dt.datetime.now(platform_daily.TZ).isoformat(),'signature':platform_daily.signature(data)},ensure_ascii=False,indent=2))
        atomic_write(root/'cache'/'platform-daily-status.json',json.dumps({'status':'success','cutoff':report['cutoff'],'commit':sha},ensure_ascii=False))

        if scheduled:
            pending.unlink(missing_ok=True)
        return report['cutoff']


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root',default=str(ROOT));p.add_argument('--publisher-dir',required=True)
    p.add_argument('--until');p.add_argument('--baseline');p.add_argument('--candidate-data')
    p.add_argument('--prepare-only',action='store_true');p.add_argument('--include-source',action='store_true')
    p.add_argument('--message',help='本次发布的提交说明')
    p.add_argument('--full-platform',action='store_true',help='重拉平台全部历史；默认回刷最近90天')
    args=p.parse_args()
    try:run(args)
    except Exception as exc:
        message=str(exc)
        atomic_write(Path(args.root)/'cache'/'platform-daily-status.json',json.dumps({'status':'failed','error':message,'at':dt.datetime.now(dt.timezone.utc).isoformat()},ensure_ascii=False))
        print('平台日更失败，保留上一成功版本：'+message,file=sys.stderr,flush=True)
        sys.exit(1)
