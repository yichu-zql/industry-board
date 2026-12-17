"""平台商品榜：同口径逐日去重、月度静态分片、增量回刷。"""
import datetime as dt
import copy
import gzip
import hashlib
import json
import math
from pathlib import Path
import time
import zlib
from collections import defaultdict
from urllib.parse import urlsplit
from platform_daily import dates_between,TZ,validate_activity

class ProductDb:
    """使用 MySQL 官方协议压缩，避免大结果在当前链路上超时。"""
    def __init__(self,cfg):
        import mysql.connector
        m=cfg['mysql']
        self.conn=mysql.connector.connect(host=m['host'],port=int(m.get('port',3306)),user=m['user'],password=m['password'],charset='utf8mb4',compress=True,connection_timeout=30,read_timeout=90,autocommit=True)
    def rows(self,sql):
        if not sql.lstrip().upper().startswith(('SELECT','SHOW','EXPLAIN')):raise ValueError('商品采集只允许读取')
        cur=self.conn.cursor(dictionary=True)
        try:
            cur.execute(sql)
            return cur.fetchall()
        finally:cur.close()
    def product_rows(self,sql):
        packed=self.rows('SELECT HEX(COMPRESS(JSON_ARRAYAGG(JSON_ARRAY(day,id,title,brand,gmv)))) AS packed FROM ('+sql+') daily_rows')[0]['packed']
        if not packed:return []
        return json.loads(zlib.decompress(bytes.fromhex(packed)[4:]))

def packed_query(db,query):
    # 标题、品牌按商品只传一次；沿用品牌管道已验证的压缩文本传输。
    grouped="SELECT id,SUBSTRING(MAX(CONCAT(day,'|',COALESCE(title,''))),12) AS title,SUBSTRING(MAX(CONCAT(day,'|',COALESCE(brand,''))),12) AS brand,JSON_ARRAYAGG(JSON_ARRAY(day,gmv)) AS points FROM ("+query+") daily_rows GROUP BY id"
    encoded=db.one('SELECT HEX(COMPRESS(JSON_ARRAYAGG(JSON_ARRAY(id,title,brand,points)))) FROM ('+grouped+') records')[0]
    if not encoded:return []
    groups=json.loads(zlib.decompress(bytes.fromhex(encoded)[4:]))
    rows=[]
    for item_id,title,brand,points in groups:
        if isinstance(points,str):points=json.loads(points)
        rows.extend([day,item_id,title,brand,amount] for day,amount in points)
    return rows

def fetch_month(build,cfg,platform,month,until,cache_dir=None,holder=None,*,since=None):
    cache=Path(cache_dir)/(platform+'-'+month+'.json.gz') if cache_dir else None
    if since and cache_dir:
        raise ValueError('增量商品不能复用历史缓存')
    if cache and cache.exists():
        with gzip.open(cache,'rt',encoding='utf-8') as f:return json.load(f)
    first=month+'-01';d=dt.date.fromisoformat(first)
    end=min(until,((d.replace(day=28)+dt.timedelta(days=4)).replace(day=1)-dt.timedelta(days=1)).isoformat())
    if since:
        first=max(first,since)
        if first>end:
            raise ValueError('增量商品范围错误或误用历史缓存')
    shared=holder is not None
    holder=holder if shared else [None]
    db=holder[0]
    if since and db is not None:
        db.conn.close()
        db = holder[0] = None
    retrieved={}
    # 单日增量先用首选驱动，超时后换驱动重试。
    attempts = 3 if since else 5
    for attempt in range(attempts):
        try:
            print('开始商品 '+platform+' '+month,flush=True)
            if db is None:
                connection_cfg=copy.deepcopy(cfg);connection_cfg['mysql']['read_timeout']='30'
                # 两种驱动的重试采用相同 SQL 与日粒度，避免单一连接协议持续超时。
                prefer_native = (platform == '天猫') == (attempt % 2 == 0)
                db = ProductDb(connection_cfg) if not since or prefer_native else build.Db(cfg)
                holder[0]=db
            print('连接就绪 '+platform+' '+month+' '+type(db).__name__,flush=True)
            if platform=='天猫':
                cate=cfg['platform'].get('tmall_cate','吹风').replace("'","''")
                query=f"""SELECT dateRangeStr AS day,itemId AS id,MAX(itemTitle) AS title,MAX(brand) AS brand,
                    MAX(estimate_the_transaction_amount) AS gmv FROM diantoushi.free_analysis_item_v2
                    WHERE dateRangeStr BETWEEN '{first}' AND '{end}' AND sellerType='天猫' AND dateType='day'
                    AND category_name LIKE '%{cate}%' GROUP BY dateRangeStr,itemId"""
            else:
                cate=cfg['platform'].get('douyin_cate','吹风').replace("'","''")
                scope=f"FROM spider.dy_dylp_industry_trends_goods_d WHERE dt BETWEEN '{first}' AND '{end}' AND cate_name LIKE '%{cate}%'"
                ids=sorted({str(r['cate_id']) for r in db.rows('SELECT DISTINCT cate_id '+scope)})
                print('商品类目 '+platform+' '+month+' '+','.join(ids),flush=True)
                if any(not x.isdigit() for x in ids):raise ValueError('商品类目 ID 格式异常')
                days=','.join("'"+day+"'" for day in dates_between(first,end))
                catids=','.join("'"+i+"'" for i in ids)
                indexed=f' AND dt IN ({days}) AND cate_id IN ({catids})' if ids else ' AND 1=0'
                query='SELECT dt AS day,item_id AS id,MAX(item_name) AS title,MAX(brand_name) AS brand,MAX(calculation_deal_amt) AS gmv '+scope+indexed+' GROUP BY dt,item_id'
            # 单日小批次避免整月结果传输中断；完成的日分片可断点续传。
            rows=[]
            day_folder=Path(cache_dir).parent/'product-day-cache' if cache_dir else None
            if day_folder:day_folder.mkdir(exist_ok=True)
            for day in dates_between(first,end):
                day_file=day_folder/(platform+'-'+day+'.json.gz') if day_folder else None
                if day in retrieved:day_rows=retrieved[day]
                elif day_file and day_file.exists():
                    with gzip.open(day_file,'rt',encoding='utf-8') as f:day_rows=json.load(f)
                else:
                    day_query=query.replace(f"BETWEEN '{first}' AND '{end}'",f"= '{day}'")
                    if since and not hasattr(db,"product_rows"):
                        # 每个查询只含一天，无需跨日合并标题。避免对商品大表做二次分组。
                        encoded = db.one('SELECT HEX(COMPRESS(JSON_ARRAYAGG(JSON_ARRAY(day,id,title,brand,gmv)))) FROM ('+day_query+') daily_rows')[0]
                        day_rows = json.loads(zlib.decompress(bytes.fromhex(encoded)[4:])) if encoded else []
                    else:
                        day_rows = db.product_rows(day_query)
                    if since and not day_rows:
                        raise ValueError(platform+' 商品榜未覆盖 '+day)
                    if day_file:
                        with gzip.open(day_file,'wt',encoding='utf-8') as f:json.dump(day_rows,f,ensure_ascii=False)
                    print('商品日 '+platform+' '+day+' '+str(len(day_rows)),flush=True)
                retrieved[day]=day_rows
                rows.extend(day_rows)
            if cache:
                cache.parent.mkdir(parents=True,exist_ok=True)
                with gzip.open(cache,'wt',encoding='utf-8') as f:json.dump(rows,f,ensure_ascii=False)
            print('商品 '+platform+' '+month+' '+str(len(rows))+' 行',flush=True)
            return rows
        except Exception as exc:
            if db is not None:db.conn.close()
            db=None;holder[0]=None
            code=getattr(exc,'errno',None) or (exc.args[0] if exc.args else None)
            if isinstance(exc, ValueError) or attempt==attempts-1 or code in (1044,1045):raise
            print('商品 '+platform+' '+month+' 连接/查询重试 '+str(attempt+1)+' '+type(exc).__name__+' '+str(getattr(exc,'errno','')),flush=True);time.sleep(2)
        finally:
            if db is not None and not shared:db.conn.close()

def make_chunk(build,cfg,month,raw,book=None):
    alias=dict(cfg['brand_alias']) if cfg.has_section('brand_alias') else {}
    days=sorted({str(r[0])[:10] for rows in raw.values() for r in rows});di={d:i for i,d in enumerate(days)}
    items=[];item_ids={};cube=[];seen=set();coverage={}
    for pi,name in enumerate(['天猫','抖音']):
        valid_days=set();missing_days=set();amount=0
        for day,item_id,title,brand,gmv in sorted(raw[name],key=lambda r:str(r[0])):
            day=str(day)[:10];dt.date.fromisoformat(day);item_id=str(item_id or '').strip()
            if not item_id:raise ValueError(name+' 商品缺少稳定 ID')
            if day[:7]!=month:raise ValueError('商品日期超出月份')
            key=(day,pi,item_id)
            if key in seen:raise ValueError('商品日记录重复')
            seen.add(key)
            if gmv is None:missing_days.add(day);continue
            value=float(gmv)
            if not math.isfinite(value) or value<0:raise ValueError('商品 GMV 异常')
            valid_days.add(day);amount+=round(value,2)
            stable=str(pi)+'|'+item_id
            item={'id':item_id,'p':pi,'b':build.pf_brand(brand,alias),'t':str(title or '').strip()}
            if stable not in item_ids:item_ids[stable]=len(items);items.append(item)
            else:items[item_ids[stable]]=item
            cube.append([di[day],item_ids[stable],round(value,2)])
        coverage[name]={'dates':sorted(valid_days),'missing_gmv_dates':sorted(missing_days),'gmv':round(amount,2)}
    if book:
        for item in items:
            item['s'],item['v'],item['sc']=book.classify(['天猫','抖音'][item['p']],item['id'],'',item['b'],item['t'])
    return {'version':1,'month':month,'days':days,'items':items,'cube':sorted(cube),'coverage':coverage}

def append_days(old, new):
    """按平台和商品 ID 合并同月分片，保留历史金额并采用最新商品信息。"""
    if old['month'] != new['month'] or old['days'][-1] >= new['days'][0]:
        raise ValueError('商品增量月份错误或日期重叠')
    offset = len(old['days'])
    old['days'].extend(new['days'])
    positions = {(v['p'], v['id']): i for i, v in enumerate(old['items'])}
    remap = {}
    for i, item in enumerate(new['items']):
        key = (item['p'], item['id'])
        if key not in positions:
            positions[key] = len(old['items'])
            old['items'].append(item)
        dest = positions[key]
        old['items'][dest] = item
        remap[i] = dest
    old['cube'].extend(sorted([offset+d, remap[i], g] for d,i,g in new['cube']))
    for platform, added in new['coverage'].items():
        cov = old['coverage'][platform]
        for field in ('dates', 'missing_gmv_dates'):
            cov[field].extend(added[field])
        cov['gmv'] = round(cov['gmv'] + added['gmv'], 2)
    return old


def refresh(build,cfg,data,root,cache_dir=None,full=False,*,since=None):
    root=Path(root);until=data['sources']['pf']['cutoff'];prior=data.get('pf_products',{})
    first=min(v['first_day'] for v in data['sources']['pf']['coverage'].values())[:7]
    start=first if full or not prior else max(first,(dt.date.fromisoformat(until)-dt.timedelta(days=29)).isoformat()[:7])
    manifest=dict(prior.get('months',{}))
    if since:
        if full or not manifest or since != (dt.date.fromisoformat(prior['cutoff']) + dt.timedelta(days=1)).isoformat():
            raise ValueError('商品增量起点与上次成功版本不一致')
        start = since[:7]
        previous_files = assets(data, root)
    dictionary=Path(build.ROOT)/'系列词典.xlsx';manual=Path(build.ROOT)/'人工系列清单.xlsx'
    book=build.SeriesBook(str(dictionary),str(manual) if manual.exists() else None)
    holder=[None]
    try:
        for month in reversed(build.month_list(start,until[:7])):
            raw={name:fetch_month(build,cfg,name,month,until,cache_dir,holder,since=since) for name in ['天猫','抖音']}
            chunk=make_chunk(build,cfg,month,raw,book)
            if since:
                for name,cov in chunk['coverage'].items():
                    if cov['missing_gmv_dates']:
                        raise ValueError(name+' 商品增量金额缺失')
                if month in manifest:
                    saved = json.loads(previous_files[manifest[month]['path']])
                    chunk = append_days(saved, chunk)
            text=json.dumps(chunk,ensure_ascii=False,separators=(',',':'));digest=hashlib.sha256(text.encode()).hexdigest()
            path='data/pf-products/'+month+'-'+digest[:16]+'.json'
            file=root/'output'/path;file.parent.mkdir(parents=True,exist_ok=True);file.write_text(text,encoding='utf-8',newline='')
            manifest[month]={'path':path,'sha256':digest,'rows':len(chunk['cube']),'coverage':chunk['coverage']}
    finally:
        if holder[0] is not None:holder[0].conn.close()
    platforms={}
    for name in ['天猫','抖音']:
        days=sorted({day for m in manifest.values() for day in m['coverage'][name]['dates']})
        missing=sorted({day for m in manifest.values() for day in m['coverage'][name]['missing_gmv_dates']})
        if until not in days or until in missing:raise ValueError(name+' 商品榜未完整覆盖目标日，保留上一版')
        recent=dates_between((dt.date.fromisoformat(until)-dt.timedelta(days=29)).isoformat(),until)
        if set(recent)-set(days):raise ValueError(name+' 商品榜近30日缺日，保留上一版')
        platforms[name]={'dates':days,'first_day':days[0],'last_day':days[-1],'missing_gmv_dates':missing}
    result={'version':1,'cutoff':until,'months':manifest,'platforms':platforms,'collected_at':dt.datetime.now(TZ).strftime('%Y-%m-%d %H:%M')}
    if prior.get('history_pending') and not full:result['history_pending']=prior['history_pending']
    result['images']=prior.get('images',{})
    if prior.get('images_updated_until'):result['images_updated_until']=prior['images_updated_until']
    if manifest==prior.get('months') and platforms==prior.get('platforms'):return prior
    return result

def assets(data,root):
    out={}
    for info in data.get('pf_products',{}).get('months',{}).values():
        path=info['path']
        if not path.startswith('data/pf-products/') or '..' in path:raise ValueError('商品资源路径异常')
        text=(Path(root)/'output'/path).read_text(encoding='utf-8')
        if hashlib.sha256(text.encode()).hexdigest()!=info['sha256']:raise ValueError('商品分片校验不符')
        out[path]=text
    return out

def fetch_images(build,cfg,data,root):
    """仅按平台商品 ID 关联原始主图，不按相似标题或系列猜图。"""
    from collections import Counter
    cutoff=data['sources']['pf']['cutoff'];start=(dt.date.fromisoformat(cutoff)-dt.timedelta(days=89)).isoformat()
    amounts=[Counter(),Counter()];brands={};by_brand=defaultdict(Counter)
    for info in data['pf_products']['months'].values():
        chunk=json.loads((Path(root)/'output'/info['path']).read_text(encoding='utf-8'))
        for di,ii,g in chunk['cube']:
            if chunk['days'][di]<start:continue
            item=chunk['items'][ii];p=item['p'];item_id=item['id'];amounts[p][item_id]+=g;by_brand[(p,item['b'])][item_id]+=g
    selected=[]
    for p in (0,1):
        ids={i for i,g in amounts[p].most_common(100)}
        top=sorted(((sum(v.values()),v) for (pi,b),v in by_brand.items() if pi==p),key=lambda x:-x[0])[:20]
        for total,values in top:ids.update(i for i,g in values.most_common(20))
        if any(not i.isdigit() for i in ids):raise ValueError('商品图片关联 ID 格式异常')
        selected.append(ids)
    images=dict(data.get('pf_products',{}).get('images',{}));db=ProductDb(cfg)
    try:
        for pi,ids in enumerate(selected):
            if not ids:continue
            quoted=','.join("'"+i+"'" for i in sorted(ids))
            if pi==0:
                q=f"SELECT itemId AS id,SUBSTRING(MAX(CONCAT(dateRangeStr,'|',itemPictureUrl)),12) AS image FROM diantoushi.free_analysis_item_v2 WHERE dateRangeStr BETWEEN '{start}' AND '{cutoff}' AND sellerType='天猫' AND dateType='day' AND itemId IN ({quoted}) AND itemPictureUrl IS NOT NULL AND itemPictureUrl<>'' GROUP BY itemId"
            else:
                q=f"SELECT item_id AS id,SUBSTRING(MAX(CONCAT(dt,'|',cover)),12) AS image FROM spider.dy_dabo_items_sale_list WHERE dt BETWEEN '{start}' AND '{cutoff}' AND item_id IN ({quoted}) AND cover IS NOT NULL AND cover<>'' GROUP BY item_id"
            for row in db.rows(q):
                url=str(row['image'] or '').strip()
                if url.startswith('//'):url='https:'+url
                if url.startswith('http://'):url='https://'+url[7:]
                parsed=urlsplit(url)
                if parsed.scheme=='https' and parsed.hostname and not parsed.username and not parsed.password:images[str(pi)+'|'+str(row['id'])]=url
    finally:db.conn.close()
    return images

def validate(data,root,*,since=None):
    manifest=data.get('pf_products',{})
    cutoff=data['sources']['pf']['cutoff']
    if manifest.get('cutoff')!=cutoff or not manifest.get('months'):
        raise ValueError('商品清单缺失或与品牌截止日不一致')
    files=assets(data,root);totals=defaultdict(float);counts=defaultdict(int)
    known={p:set() for p in ['天猫','抖音']};missing={p:set() for p in known}
    rows=0
    for month,info in manifest['months'].items():
        chunk=json.loads(files[info['path']]);days=chunk['days'];items=chunk['items']
        if chunk.get('version')!=1 or chunk.get('month')!=month or days!=sorted(set(days)):
            raise ValueError('商品分片版本、月份或日期异常')
        for day in days:
            dt.date.fromisoformat(day)
            if day[:7]!=month or day>cutoff:raise ValueError('商品日期超出版本范围')
        ids=set()
        for item in items:
            key=(item['p'],item['id'])
            if item['p'] not in (0,1) or not isinstance(item['id'],str) or not item['id'] or key in ids:
                raise ValueError('商品稳定 ID 异常或重复')
            if not all(isinstance(item.get(k),str) for k in ['b','t','s','sc']):
                raise ValueError('商品品牌、标题或系列归类缺失')
            ids.add(key)
        seen=set();month_days={p:set() for p in known};month_gmv=defaultdict(float)
        for row in chunk['cube']:
            if len(row)!=3 or not isinstance(row[0],int) or not isinstance(row[1],int) or not 0<=row[0]<len(days) or not 0<=row[1]<len(items):
                raise ValueError('商品日记录索引异常')
            di,ii,g=row;key=(di,ii)
            if key in seen:raise ValueError('商品日记录重复')
            if not isinstance(g,(int,float)) or not math.isfinite(g) or g<0:raise ValueError('商品日金额异常')
            seen.add(key);p=['天猫','抖音'][items[ii]['p']];day=days[di]
            month_days[p].add(day);month_gmv[p]+=g;totals[(p,day)]+=g;counts[(p,day)]+=1
        if len(seen)!=info['rows'] or info['coverage']!=chunk['coverage']:
            raise ValueError('商品清单与分片不一致')
        rows+=len(seen)
        for p in known:
            cov=chunk['coverage'][p]
            if sorted(month_days[p])!=cov['dates'] or abs(month_gmv[p]-cov['gmv'])>.011:
                raise ValueError('商品日月金额或覆盖对账不一致')
            if not set(cov['missing_gmv_dates'])<=set(days):raise ValueError('商品缺失日期异常')
            known[p].update(month_days[p]);missing[p].update(cov['missing_gmv_dates'])
    recent=dates_between((dt.date.fromisoformat(cutoff)-dt.timedelta(days=29)).isoformat(),cutoff)
    for p in known:
        cov=manifest['platforms'][p];days=sorted(known[p])
        if not days or cov['dates']!=days or cov['missing_gmv_dates']!=sorted(missing[p]) or cov['first_day']!=days[0] or cov['last_day']!=days[-1]:
            raise ValueError('商品全局覆盖与分片不一致')
        if set(recent)-known[p] or set(recent)&missing[p]:raise ValueError(p+' 商品近30日缺日或金额缺失')
        for day in dates_between(min(since or cutoff,cutoff),cutoff):
            if day not in known[p] or day in missing[p]:
                raise ValueError(p+' 商品榜未完整覆盖 '+day)
            start=(dt.date.fromisoformat(day)-dt.timedelta(days=14)).isoformat()
            prior=dates_between(start,day)[:-1]
            history=[(totals[p,d],counts[p,d]) for d in prior if d in known[p]]
            validate_activity(p+'商品榜',day,totals[p,day],counts[p,day],history)
    return {'months':len(manifest['months']),'rows':rows,'cutoff':cutoff,'platforms':{p:{'first_day':min(known[p]),'last_day':max(known[p]),'days':len(known[p])} for p in known}}
