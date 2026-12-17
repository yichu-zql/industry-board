"""平台后台日数据：只读取数、同口径日/月汇总及发布前校验。"""
import copy
import datetime as dt
import hashlib
import json
import math
import gzip
import zlib
import statistics
import time
from pathlib import Path
from collections import defaultdict

TZ = dt.timezone(dt.timedelta(hours=8))

SCHEDULE = '每天 10:00（北京时间）启动，更新至前一日'


def yesterday():
    return (dt.datetime.now(TZ).date() - dt.timedelta(days=1)).isoformat()

def dates_between(start, end):
    a, b = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    return [(a + dt.timedelta(days=n)).isoformat() for n in range((b-a).days+1)]

def fetch(build, cfg, brands, until, cache_dir=None, previous=None, incremental=False):
    dt.date.fromisoformat(until)
    alias = dict(cfg['brand_alias']) if cfg.has_section('brand_alias') else {}
    refresh_start=cfg['platform'].get('start_date','2024-01-01')
    if previous and previous.get('daily',{}).get('pf'):
        if incremental:
            # 日更从最近成功截止日的次日开始，漏跑多天时一次补齐。
            last = dt.date.fromisoformat(previous['sources']['pf']['cutoff'])
            refresh_start = (last + dt.timedelta(days=1)).isoformat()
            if refresh_start > until:
                raise ValueError('增量范围必须晚于上次成功日期')
        else:
            refresh_start=max(refresh_start,(dt.date.fromisoformat(until)-dt.timedelta(days=89)).isoformat())
    def connect():
        for attempt in range(3):
            try:return build.Db(cfg)
            except Exception as exc:
                if attempt==2 or (getattr(exc,'args',[]) and exc.args[0] in (1044,1045)):raise
                print('来源连接暂时中断，重试 '+str(attempt+1),flush=True)
                time.sleep(2)
    def one_platform(pf):
        name, sqlfile = pf
        print('开始读取 '+name,flush=True)
        db = None
        try:
            rows = []
            start=refresh_start
            # 小结果批次避免单次传输全部历史明细时连接中断。
            for month in build.month_list(start[:7],until[:7]):
                a=max(start,month+'-01')
                m=dt.date.fromisoformat(month+'-01')
                b=min(until,((m.replace(day=28)+dt.timedelta(days=4)).replace(day=1)-dt.timedelta(days=1)).isoformat())
                cached=Path(cache_dir)/(name+'-'+month+'.json.gz') if cache_dir else None
                if cached and cached.exists():
                    with gzip.open(cached,'rt',encoding='utf-8') as f:chunk=json.load(f)
                else:
                    if db is None:db=connect()
                    field='dateRangeStr' if name=='天猫' else 'dt'
                    query=build.pf_sql(cfg,sqlfile).replace('GROUP BY',f"AND {field} >= '{a}' AND {field} <= '{b}'\nGROUP BY")
                    if name=='抖音' and 'spider.dy_dylp_industry_trends_brand_d' in query:
                        # 先在完全相同的原类目及日期范围发现 ID，再用日期×类目复合索引。
                        # 不把今日类目 ID 硬编码到历史，避免类目迁移漏数。
                        scope=query[query.index('FROM '):query.index('GROUP BY')]
                        ids=sorted({str(r['cate_id']) for r in db.rows('SELECT DISTINCT cate_id '+scope)})
                        if any(not x.isdigit() for x in ids):raise ValueError('抖音类目 ID 格式异常')
                        indexed_days=','.join("'"+d+"'" for d in dates_between(a,b))
                        category=','.join("'"+x+"'" for x in ids)
                        extra=f'AND dt IN ({indexed_days}) AND cate_id IN ({category})' if ids else 'AND 1=0'
                        query=query.replace('GROUP BY',extra+'\nGROUP BY')
                    if hasattr(db,'one'):
                        for attempt in range(3):
                            try:
                                packed=db.one('SELECT HEX(COMPRESS(JSON_ARRAYAGG(JSON_ARRAY(dt,cate,brand,gmv,qty,share)))) FROM ('+query+') records')[0]
                                break
                            except Exception:
                                db.conn.close()
                                db=None
                                if attempt==2:raise
                                print(name+' '+month+' 传输重试 '+str(attempt+1),flush=True)
                                db=connect()
                        values=json.loads(zlib.decompress(bytes.fromhex(packed)[4:])) if packed else []
                        chunk=[dict(zip(('dt','cate','brand','gmv','qty','share'),r)) for r in values]
                    else:
                        chunk=list(db.rows(query))
                if cached and not cached.exists():
                    cached.parent.mkdir(parents=True,exist_ok=True)
                    with gzip.open(cached,'wt',encoding='utf-8') as f:json.dump(chunk,f,ensure_ascii=False,default=str)
                rows.extend(chunk)
                print(name+' '+month+' '+str(len(chunk))+' 行',flush=True)
            print(name+' 读取完成 '+str(len(rows))+' 行',flush=True)
            return name, rows
        finally:
            if db is not None:db.conn.close()
    # 顺序读取，避免两个历史聚合查询同时占用来源资源。
    raw = [one_platform(pf) for pf in build.PF_SQL]
    daily = defaultdict(lambda: [0.0, 0.0])
    historical_days=defaultdict(set)
    if previous and previous.get('daily',{}).get('pf'):
        old=previous['daily']['pf'];old_names=previous['ind']['hd']['brands']
        for row in old['cube']:
            day=old['days'][row[0]]
            if day<refresh_start:
                daily[(day,row[1],old_names[row[3]])]=list(row[5:7])
                historical_days[row[1]].add(day)
    coverage, cates, diagnostics = {}, [], []
    for pi, (name, rows) in enumerate(raw):
        share = defaultdict(lambda: [0.0, 0.0])
        seen, days, cate_sum = set(), set(historical_days[pi]), defaultdict(float)
        for row in rows:
            day = str(row['dt'])[:10]
            dt.date.fromisoformat(day)
            if day > until:
                raise ValueError('来源日期超过截止日')
            brand = build.pf_brand(row['brand'], alias)
            key = (day, str(row['cate']), str(row['brand']))
            if key in seen:
                # 同名不同 ID 在现有 SQL 中可能出现；它们由品牌归一后相加，保持旧口径。
                diagnostics.append([name, day, '同名不同ID'])
            seen.add(key)
            if row['gmv'] is None:
                raise ValueError(f'{name} {day} 金额缺失，保留上一版')
            g, q = float(row['gmv']), float(row['qty'] or 0)
            if not math.isfinite(g) or not math.isfinite(q) or g < 0 or q < 0:
                raise ValueError(f'{name} {day} 金额或数量异常')
            days.add(day)
            daily[(day, pi, brand)][0] += g
            daily[(day, pi, brand)][1] += q
            cate_sum[str(row['cate'])] += g
            if row.get('share'):
                share[(day, str(row['cate']))][0] += g
                share[(day, str(row['cate']))][1] += float(row['share'])
        for (day, cate), (g, raw_share) in share.items():
            frac = raw_share / 100 if raw_share > 1.5 else raw_share
            if .3 <= frac < 1 and g > 0:
                daily[(day, pi, build.UNKNOWN)][0] += g / frac - g
        if not days or until not in days:
            raise ValueError(f'{name} 未覆盖 {until}（最新 {max(days) if days else "无数据"}），不发布不完整版本')
        recent_start = (dt.date.fromisoformat(until)-dt.timedelta(days=29)).isoformat()
        missing = sorted(set(dates_between(max(min(days), recent_start), until))-days)
        if missing:
            raise ValueError(f'{name} 近30日缺失：{",".join(missing)}，保留上一版')
        coverage[name] = {'first_day':min(days),'last_day':max(days),'days':len(days),
                          'dates':sorted(days),'missing_days':sorted(set(dates_between(min(days),max(days)))-days)}
        if incremental:
            if set(dates_between(refresh_start, until)) - days:
                raise ValueError(name+' 品牌榜补采区间缺日')
            for category, total in dict(previous['pf_cates'])[name]:
                cate_sum[category] += total
        cates.append((name, sorted(cate_sum.items(),key=lambda x:-x[1])))
        if len(cate_sum) != 1:
            raise ValueError(f'{name} 匹配到 {len(cate_sum)} 个类目，需核实范围后发布')
    names = list(brands)
    day_list = sorted({key[0] for key in daily})
    day_index = {day:i for i,day in enumerate(day_list)}
    daily_cube = []
    for (day, pi, brand), (g,q) in sorted(daily.items()):
        if brand not in names:
            names.append(brand)
        daily_cube.append([day_index[day],pi,0,names.index(brand),-1,round(g,2),round(q,2)])
    months = build.month_list(day_list[0][:7], until[:7])
    monthly = defaultdict(lambda:[0.0,0.0])
    for row in daily_cube:
        key = (months.index(day_list[row[0]][:7]),row[1],row[3])
        monthly[key][0] += row[5]; monthly[key][1] += row[6]
    cube = [[m,p,0,b,-1,round(v[0],2),round(v[1],2)] for (m,p,b),v in sorted(monthly.items())]
    end = dt.date.fromisoformat(until)
    month_end = (end.replace(day=28)+dt.timedelta(days=4)).replace(day=1)-dt.timedelta(days=1)
    partial = {until[:7]:[end.day,month_end.day]} if end != month_end else {}
    return {'days':day_list,'daily_cube':daily_cube,'cube':cube,'brands':names,'months':months,
            'partial':partial,'coverage':coverage,'cates':cates,
            'range':day_list[0]+' 至 '+until,'until':until,'diagnostics':len(diagnostics)}

def apply(base, pf):
    data = copy.deepcopy(base)
    now = dt.datetime.now(TZ).strftime('%Y-%m-%d %H:%M')
    data['ind']['hd']['brands'] = pf['brands']
    data['cube']['hd|pf'] = pf['cube']
    data['daily'] = {'pf':{'days':pf['days'],'cube':pf['daily_cube']}}
    data['pf_cates'] = pf['cates']
    data['sources']['pf'].update(months=pf['months'],partial=pf['partial'],range=pf['range'],
        coverage=pf['coverage'],grain='品牌 × 日',loaded=now[:10],collected_at=now,
        cutoff=pf['until'],timezone='Asia/Shanghai',refresh_schedule=SCHEDULE,schema_version=2)
    data['meta'].update(built=now,platform_daily_version='2026.12.11.1')
    # 上一版本的跨源倍数不用于新日数据，久谦自检原样保留。
    data['checks']=[c for c in data.get('checks',[]) if not c[0].startswith('平台后台')]
    for name, detail in pf['coverage'].items():
        data['checks'].append(['平台后台 '+name+' 日度覆盖','ok',f"截至 {detail['last_day']}，近30日连续；历史缺日 {len(detail['missing_days'])} 天"])
    # 原值保留。明确区分“金额为零但有销量”和来源未给出金额。
    warnings=defaultdict(lambda: [0, 0])
    for d, pi, _, _, _, g, q in pf['daily_cube']:
        if pi == 0 and g == 0 and q > 0:
            warning=warnings[pf['days'][d]]
            warning[0]+=1
            warning[1]+=q
    data['sources']['pf']['tmall_zero_amount'] = dict(warnings)
    validate(data, since=next_after(base))
    return data

def next_after(base):
    last=base.get('sources',{}).get('pf',{}).get('cutoff')
    if last:
        return (dt.date.fromisoformat(last)+dt.timedelta(days=1)).isoformat()

def validate_activity(name, day, amount, count, history):
    if len(history)<7: return
    typical_g=statistics.median(x[0] for x in history)
    typical_n=statistics.median(x[1] for x in history)
    if count<typical_n*.25 or (typical_g>0 and not typical_g*.05<=amount<=typical_g*10):
        raise ValueError(f'{name} {day} 金额或覆盖异常，需核实后发布')

def validate(data, *, since=None):
    daily = data['daily']['pf']; days = daily['days']
    if len(days)!=len(set(days)) or days!=sorted(days):
        raise ValueError('日历重复或乱序')
    seen=set(); monthly=defaultdict(lambda:[0.0,0.0]); day_totals=defaultdict(float); day_counts=defaultdict(int)
    months=data['sources']['pf']['months']
    for row in daily['cube']:
        if len(row)!=7 or not 0<=row[0]<len(days) or row[1] not in (0,1) or not 0<=row[3]<len(data['ind']['hd']['brands']):
            raise ValueError('日记录索引或字段异常')
        if any(not isinstance(v,(int,float)) or not math.isfinite(v) or v<0 for v in row[5:7]):
            raise ValueError('日记录数值异常')
        key=tuple(row[:5])
        if key in seen: raise ValueError('日数据稳定键重复')
        seen.add(key)
        day_totals[(days[row[0]],row[1])]+=row[5]
        day_counts[(days[row[0]],row[1])]+=1
        m=months.index(days[row[0]][:7]); k=(m,row[1],row[3])
        for j in (0,1): monthly[k][j]+=row[5+j]
    reported={(r[0],r[1],r[3]):r[5:7] for r in data['cube']['hd|pf']}
    if monthly.keys()!=reported.keys(): raise ValueError('日/月键不一致')
    for key,v in monthly.items():
        if any(abs(v[i]-reported[key][i])>.011 for i in (0,1)):
            raise ValueError('日/月汇总不一致')
    cutoff=data['sources']['pf']['cutoff']
    for day in dates_between(min(since or cutoff,cutoff),cutoff):
        for pi,name in enumerate(('天猫','抖音')):
            history=[(g,day_counts[(d,pi)]) for (d,p),g in day_totals.items() if p==pi and pf_recent(d,day)]
            validate_activity(name+'品牌榜',day,day_totals.get((day,pi),0),day_counts.get((day,pi),0),history)
    return {'rows':len(seen),'days':len(days),'cutoff':data['sources']['pf']['cutoff']}

def pf_recent(day,cutoff):
    return (dt.date.fromisoformat(cutoff)-dt.timedelta(days=14)).isoformat()<=day<cutoff

def signature(data):
    payload = {'daily':data['daily']['pf'],'brands':data['ind']['hd']['brands'],
               'products':data.get('pf_products',{}).get('months'),'product_images':data.get('pf_products',{}).get('images')}
    return hashlib.sha256(json.dumps(payload,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
