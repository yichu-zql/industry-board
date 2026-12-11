# -*- coding: utf-8 -*-
"""行业竞品看板 · 本机更新脚本

用法（一般直接双击「更新看板.bat」）：
  python build.py            有新数据才重算并生成看板，没有就退出
  python build.py --force    不管有没有新数据都重算（久谦只重拉最近几个月，其余用本地缓存）
  python build.py --full     久谦整段重拉（2023 年至今），一般不需要
  python build.py --check    只看入库情况，不取数
  python build.py --schema   把平台后台两张表的字段和 20 行样例写到 output\\平台后台字段.txt
  python build.py --cates    列出久谦各一级类目最近一个月的 GMV，用来设置 config.ini 的 care_where

数据库只读：除了 ulike_tmp.mkt_ 开头的表，脚本只会执行 SELECT / SHOW。
"""
import argparse
import configparser
import datetime as dt
import gzip
import hashlib
import json
import logging
import math
import os
import pickle
from concurrent.futures import ThreadPoolExecutor
import re
import sys
from collections import defaultdict

from series import INVALID, SeriesBook, brand_short, item_key

ROOT = os.path.dirname(os.path.abspath(__file__))
PLATS = ['天猫', '京东', '抖音']
PLAT_OF = {'tmall': '天猫', 'jd': '京东', 'douyin': '抖音', '天猫': '天猫', '京东': '京东', '抖音': '抖音'}
UNKNOWN = '未识别品牌'
log = logging.getLogger('board')


# ---------------------------------------------------------------- 配置与日志
def load_config():
    cfg = configparser.ConfigParser(interpolation=None)
    cfg.optionxform = str          # 保留键的大小写（品牌别名）
    with open(os.path.join(ROOT, 'config.ini'), encoding='utf-8-sig') as f:
        cfg.read_file(f)
    return cfg


def setup_log(quiet):
    os.makedirs(os.path.join(ROOT, 'logs'), exist_ok=True)
    fn = os.path.join(ROOT, 'logs', dt.date.today().strftime('%Y-%m') + '.log')
    hs = [logging.FileHandler(fn, encoding='utf-8')]
    if not quiet:
        hs.append(logging.StreamHandler(sys.stdout))
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s', datefmt='%m-%d %H:%M:%S', handlers=hs)


def path(*p):
    return os.path.join(ROOT, *p)


# ---------------------------------------------------------------- 数据库（只读保护）
SAFE_WRITE = re.compile(r'^\s*(CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS|TRUNCATE\s+TABLE|INSERT\s+INTO|DELETE\s+FROM)\s+`?ulike_tmp`?\.`?mkt_', re.I)
SAFE_READ = re.compile(r'^\s*(--[^\n]*\n\s*)*(SELECT|SHOW|WITH)\b', re.I)


class Db:
    def __init__(self, cfg):
        import pymysql
        m = cfg['mysql']
        self.pymysql = pymysql
        self.conn = pymysql.connect(host=m['host'], port=int(m.get('port', 3306)), user=m['user'], password=m['password'],
                                    charset='utf8mb4', read_timeout=int(m.get('read_timeout', 3600)), autocommit=True)

    def _guard(self, sql):
        if not (SAFE_READ.match(sql) or SAFE_WRITE.match(sql)):
            raise RuntimeError('拦截了一条非只读语句：' + sql.strip()[:80])

    def rows(self, sql):
        """逐行返回 dict，不把整张结果读进内存。"""
        self._guard(sql)
        cur = self.conn.cursor(self.pymysql.cursors.SSDictCursor)
        cur.execute(sql)
        try:
            for r in cur:
                yield r
        finally:
            cur.close()

    def one(self, sql):
        self._guard(sql)
        with self.conn.cursor() as cur:
            cur.execute(sql)
            return cur.fetchone()

    def write(self, sql, data=None):
        self._guard(sql)
        if not SAFE_WRITE.match(sql):
            raise RuntimeError('只允许写 ulike_tmp.mkt_ 开头的表')
        with self.conn.cursor() as cur:
            if data:
                for i in range(0, len(data), 5000):
                    cur.executemany(sql, data[i:i + 5000])
            else:
                cur.execute(sql)


def read_sql(name, **kw):
    with open(path('sql', name), encoding='utf-8') as f:
        s = f.read()
    for k, v in kw.items():
        s = s.replace('{' + k + '}', str(v))
    return s


def ym(v):
    d = re.sub(r'\D', '', str(v or ''))
    return f'{d[:4]}-{d[4:6]}' if len(d) >= 6 else None


def month_list(a, b):
    out, (y, m) = [], map(int, a.split('-'))
    y2, m2 = map(int, b.split('-'))
    while (y, m) <= (y2, m2):
        out.append(f'{y}-{m:02d}')
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


# ---------------------------------------------------------------- 有没有新数据
def file_hash(*names):
    h = hashlib.md5()
    for n in names:
        p = path(n)
        if os.path.exists(p):
            with open(p, 'rb') as f:
                h.update(f.read())
    return h.hexdigest()


def signatures(db, cfg):
    sig = {}
    r = db.one("SELECT UPDATE_TIME FROM information_schema.TABLES WHERE TABLE_SCHEMA='spider' AND TABLE_NAME='jq_sale_item_m'")
    last = db.one('SELECT MAX(y_m) FROM spider.jq_sale_item_m')[0]
    cnt = db.one(f"SELECT COUNT(*), ROUND(SUM(gmv)) FROM spider.jq_sale_item_m WHERE y_m = '{last}'")
    sig['_jq_raw_last'] = str(last)    # 久谦 y_m 的原始写法，用来拼增量取数的条件（不参与比较）
    sig['jq'] = {'update_time': str(r[0]) if r and r[0] else '', 'last_month': ym(last), 'rows': cnt[0], 'gmv': float(cnt[1] or 0)}
    if cfg['platform'].get('enabled', 'no').lower() == 'yes':
        for p, f in PF_SQL:
            r = db.one(f'SELECT MAX(dt), COUNT(*) FROM ({pf_sql(cfg, f)}) t')
            sig['pf_' + p] = {'last_day': str(r[0]), 'rows': r[1]}
    sig['files'] = file_hash('config.ini', '系列词典.xlsx', '人工系列清单.xlsx', 'template.html', 'sql/hd_items.sql', 'sql/care_items.sql',
                             'sql/pf_tmall.sql', 'sql/pf_douyin.sql', 'build.py', 'series.py')
    return sig


def load_state():
    try:
        with open(path('cache', 'state.json'), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_state(st):
    os.makedirs(path('cache'), exist_ok=True)
    with open(path('cache', 'state.json'), 'w', encoding='utf-8') as f:
        json.dump(st, f, ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- 久谦：取数与汇总
def band_of(v, cuts):
    for i, c in enumerate(cuts):
        if v < c:
            return i
    return len(cuts)


def band_names(cuts):
    n = ['<' + str(cuts[0])] + [f'{cuts[i - 1]}-{cuts[i]}' for i in range(1, len(cuts))] + ['>' + str(cuts[-1])]
    return n


def ind_defs(cfg):
    out = {}
    for k in ('hd', 'hl', 'oil'):
        s = cfg[k]
        cuts = [int(x) for x in s['cuts'].split(',')]
        d = {'name': s['name'], 'subs': [x.strip() for x in s.get('subs', s['name']).split(',')], 'cuts': cuts, 'bands': band_names(cuts), 'band3': None,
             'focus': [x.strip() for x in s['focus'].split(',')] if s.get('focus') else None}
        if s.get('band3'):
            b3 = {}
            for part in s['band3'].split(';'):
                name, rng = part.split(':')
                a, _, b = rng.strip().partition('-')
                b3[name.strip()] = list(range(int(a), int(b or a) + 1))
            d['band3'] = b3
        out[k] = d
    return out


class Collector:
    """把商品 × 月明细汇总成看板要的立方体和商品月度。"""

    def __init__(self, key, ind, months):
        self.key, self.ind, self.months = key, ind, months
        self.mi = {m: i for i, m in enumerate(months)}
        self.brands, self.bi = [], {}
        self.cube = defaultdict(lambda: [0.0, 0.0])
        self.items = {}
        self.brand_id(UNKNOWN)

    def brand_id(self, name):
        if name not in self.bi:
            self.bi[name] = len(self.brands)
            self.brands.append(name)
        return self.bi[name]

    def add(self, r, alias, series_book=None):
        m = self.mi.get(ym(r['y_m']))
        p = PLAT_OF.get(str(r['plat']).strip().lower())
        if m is None or p is None:
            return
        g, q = float(r['gmv'] or 0), float(r['sales_num'] or 0)
        if g <= 0 and q <= 0:
            return
        sub = self.ind['subs'].index(r['sub']) if r['sub'] in self.ind['subs'] else 0
        bname = norm_brand(r['brand_name'], alias)
        b = self.brand_id(bname)
        asp = g / q if q > 0 else float(r.get('asp') or 0)
        band = band_of(asp, self.ind['cuts'])
        pi = PLATS.index(p)
        c = self.cube[(m, pi, sub, b, band)]
        c[0] += g
        c[1] += q
        k = item_key(p, r['item_id'], r['url'])
        it = self.items.get(k)
        if it is None:
            it = self.items[k] = {'k': k, 'p': pi, 'b': b, 'sub': sub, 't': r['item_name'] or '', 'url': r['url'] or '', 'id': str(r['item_id'] or ''),
                                  'g': defaultdict(float), 'q': defaultdict(float), 'last': -1}
        it['g'][m] += g
        it['q'][m] += q
        if m >= it['last']:          # 标题、品牌取最近一个月的
            it['last'], it['t'], it['b'], it['sub'] = m, r['item_name'] or it['t'], b, sub

    def finish(self, series_book, max_items):
        n = len(self.months)
        if series_book:
            for it in self.items.values():
                ser, ver, src = series_book.classify(PLATS[it['p']], it['id'], it['url'], self.brands[it['b']], it['t'])
                it['s'], it['v'], it['src'] = ser, ver, src
        keep = set()
        years = sorted({m[:4] for m in self.months})
        for y in years:                # 每年、每个平台的前 200，加上每个月的前 30
            ids = [i for i, m in enumerate(self.months) if m.startswith(y)]
            for pi in range(3):
                cand = [(sum(it['g'].get(i, 0) for i in ids), k) for k, it in self.items.items() if it['p'] == pi]
                keep.update(k for g, k in sorted(cand, reverse=True)[:200] if g > 0)
        for i in range(n):
            cand = sorted(((it['g'].get(i, 0), k) for k, it in self.items.items()), reverse=True)[:30]
            keep.update(k for g, k in cand if g > 0)
        ranked = sorted(keep, key=lambda k: -sum(self.items[k]['g'].values()))[:max_items]
        items = []
        for k in ranked:
            it = self.items[k]
            items.append({'id': k, 'p': it['p'], 'b': it['b'], 'sub': it['sub'], 's': it.get('s', ''), 'v': it.get('v', ''), 't': it['t'],
                          'g': [round(it['g'].get(i, 0)) for i in range(n)], 'q': [round(it['q'].get(i, 0)) for i in range(n)]})
        cube = [[k[0], k[1], k[2], k[3], k[4], round(v[0]), round(v[1])] for k, v in self.cube.items()]
        return cube, items


def norm_brand(name, alias):
    b = brand_short(name)
    for k, v in alias.items():
        if k.lower() == str(name or '').strip().lower() or k.lower() == b.lower():
            return v
    return b


def pf_brand(name, alias):
    """平台后台品牌名「Dyson/戴森」「Ulike（电器）」→ 和久谦一致的「戴森」「Ulike」。"""
    b = re.sub(r'\s*[（(][^）)]*[）)]\s*$', '', str(name or '').strip())
    if '/' in b:
        parts = [x.strip() for x in b.split('/') if x.strip()]
        zh = [x for x in parts if re.search(r'[一-鿿]', x)]
        b = (zh or parts or [b])[0]
    return norm_brand(b, alias) if b else UNKNOWN


RAW_COLS = ('plat', 'item_id', 'url', 'brand_name', 'item_name', 'y_m', 'gmv', 'sales_num', 'asp', 'sub')


def raw_ym(sample, m):
    """按久谦 y_m 的原始写法（2026-09 / 202609 / 2026-09-01）拼出某个月的值。"""
    x = re.match(r'(\d{4})(\D?)(\d{2})(.*)', sample or '')
    return f'{m[:4]}{x.group(2)}{m[5:7]}{x.group(4)}' if x else m


def shift_month(m, k):
    y, mo = map(int, m.split('-'))
    n = y * 12 + mo - 1 + k
    return f'{n // 12}-{n % 12 + 1:02d}'


def fetch_raw(cfg, last_month, raw_last, full):
    """久谦明细按月缓存在 cache/jq_raw.pkl.gz。久谦只会回刷最近几个月（退款），所以平时只重拉最近 refresh_months 个月，
    两段 SQL（吹风机、防脱控油）各开一个连接同时跑。取数 SQL、起始年份、care_where 改了会自动整段重拉。"""
    start = cfg['build'].get('start_year', '2023')
    care_where = cfg['care'].get('care_where', '1=1')
    refresh = max(1, int(cfg['build'].get('refresh_months', 3)))
    h = hashlib.md5()
    h.update((start + '|' + care_where).encode('utf-8'))
    for f in ('hd_items.sql', 'care_items.sql'):
        h.update(read_sql(f).encode('utf-8'))
    key = h.hexdigest()
    fn = path('cache', 'jq_raw.pkl.gz')
    cache = None
    if not full and os.path.exists(fn):
        try:
            with gzip.open(fn, 'rb') as f:
                cache = pickle.load(f)
        except Exception:
            cache = None
    first = f'{start}-01'
    if cache and cache.get('key') == key and cache.get('rows'):
        frm = max(first, min(shift_month(last_month, 1 - refresh), shift_month(max(cache['rows']), 1)))
        log.info('久谦增量取数：重拉 %s 至 %s，更早的月份用本地缓存', frm, last_month)
    else:
        cache, frm = {'key': key, 'rows': {}}, first
        log.info('久谦整段取数：%s 至 %s（第一次或取数口径变了，会慢一些）', frm, last_month)
    cond = f"y >= '{frm[:4]}' AND y_m >= '{raw_ym(raw_last, frm)}'"

    def run(name, sql):
        db = Db(cfg)
        out = {}
        for r in db.rows(sql):
            m = ym(r['y_m'])
            if m and m >= frm:
                out.setdefault(m, []).append(tuple(r[c] for c in RAW_COLS))
        db.conn.close()
        return name, out

    jobs = [('hd', read_sql('hd_items.sql', START_YEAR=start).replace(f"y >= '{start}'", cond)),
            ('care', read_sql('care_items.sql', START_YEAR=start, CARE_WHERE=care_where).replace(f"y >= '{start}'", cond))]
    for sql in (j[1] for j in jobs):
        if cond not in sql:
            raise RuntimeError("取数 SQL 里找不到 y >= '{START_YEAR}' 条件，没法增量取数")
    t0 = dt.datetime.now()
    with ThreadPoolExecutor(2) as ex:
        res = dict(ex.map(lambda j: run(*j), jobs))
    for m in [m for m in cache['rows'] if m >= frm or m < first]:
        del cache['rows'][m]
    for name, out in res.items():
        for m, rs in out.items():
            cache['rows'].setdefault(m, {})[name] = rs
    log.info('  久谦取数用时 %d 秒（吹风机 %d 行，防脱控油 %d 行）', (dt.datetime.now() - t0).seconds,
             sum(map(len, res['hd'].values())), sum(map(len, res['care'].values())))
    os.makedirs(path('cache'), exist_ok=True)
    with gzip.open(fn + '.tmp', 'wb', compresslevel=3) as f:
        pickle.dump(cache, f, protocol=4)
    os.replace(fn + '.tmp', fn)
    return cache['rows']


def pull_jq(db, cfg, defs, last_month, raw_last='', full=False):
    start = cfg['build'].get('start_year', '2023')
    months = month_list(f'{start}-01', last_month)
    alias = dict(cfg['brand_alias']) if cfg.has_section('brand_alias') else {}
    book = SeriesBook(path('系列词典.xlsx'), path('人工系列清单.xlsx') if os.path.exists(path('人工系列清单.xlsx')) else None)
    cols = {k: Collector(k, defs[k], months) for k in defs}
    sub_ind = {s: k for k in ('hl', 'oil') for s in defs[k]['subs']}
    raw = fetch_raw(cfg, last_month, raw_last, full)
    nh = nc = 0
    for m in sorted(raw):
        if m > last_month:
            continue
        for t in raw[m].get('hd', []):
            cols['hd'].add(dict(zip(RAW_COLS, t)), alias)
            nh += 1
        for t in raw[m].get('care', []):
            r = dict(zip(RAW_COLS, t))
            k = sub_ind.get(r['sub'])
            if k:
                cols[k].add(r, alias)
                nc += 1
    log.info('  吹风机 %d 行，防脱、控油 %d 行', nh, nc)
    max_items = int(cfg['build'].get('max_items', 3000))
    out = {'months': months, 'ind': {}, 'cube': {}, 'items': {}, 'series_rows': [], 'item_rows': []}
    for k, col in cols.items():
        cube, items = col.finish(book if k == 'hd' else None, max_items)
        out['ind'][k] = dict(defs[k], brands=col.brands, unknown=col.bi[UNKNOWN])
        out['cube'][k + '|jq'] = cube
        out['items'][k + '|jq'] = items
        if k == 'hd':
            out['series'] = series_report(col, months)
            out['series_rows'] = [(it['k'], PLATS[it['p']], col.brands[it['b']], it['t'][:250], it['s'], it['v'], it['src']) for it in col.items.values()]
        for it in col.items.values():
            for m, g in it['g'].items():
                q = it['q'].get(m, 0)
                out['item_rows'].append((k, defs[k]['subs'][it['sub']], PLATS[it['p']], it['k'], col.brands[it['b']], it.get('s', ''), it.get('v', ''),
                                         defs[k]['bands'][band_of(g / q if q else 0, defs[k]['cuts'])], months[m], round(g, 2), round(q)))
    return out


def series_report(col, months):
    """系列覆盖率与复核清单：近 12 个月 GMV 前 100 的未归类链接。"""
    recent = set(range(max(0, len(months) - 12), len(months)))
    tot = unc = 0
    cand = []
    for it in col.items.values():
        g = sum(v for m, v in it['g'].items() if m in recent)
        q = sum(v for m, v in it['q'].items() if m in recent)
        tot += g
        if it.get('src') == '未归类':
            unc += g
            cand.append((g, it, q))
    rows = [[PLATS[it['p']], col.brands[it['b']], it['t'], f'¥{g / q:,.0f}' if q else '—', INVALID, '标题里没有可识别的型号', '待确认']
            for g, it, q in sorted(cand, key=lambda x: -x[0])[:100]]
    return {'unclassified': unc / tot if tot else 0, 'review': rows}


# ---------------------------------------------------------------- 平台后台
PF_SQL = (('天猫', 'pf_tmall.sql'), ('抖音', 'pf_douyin.sql'))


def pf_sql(cfg, f):
    c = cfg['platform']
    return read_sql(f, START_DATE=c.get('start_date', '2024-01-01'), TMALL_CATE=c.get('tmall_cate', '吹风'), DOUYIN_CATE=c.get('douyin_cate', '吹风'))


def pull_pf_legacy(db, cfg, hd_brands):
    start = cfg['platform'].get('start_date', '2024-01-01')
    alias = dict(cfg['brand_alias']) if cfg.has_section('brand_alias') else {}
    agg = defaultdict(lambda: [0.0, 0.0])
    first_day = last_day = None
    coverage = {}
    cates = []                                  # 每个平台实际匹配到的类目，写进自检，防止类目关键词匹配错
    diag = defaultdict(lambda: {'list': 0.0, 'resid': 0.0, 'days': set(), 'skip': 0, 'unit': set()})   # (月, 平台) → 核对用明细
    for pi, (p, f) in enumerate(PF_SQL):
        day = defaultdict(lambda: [0.0, 0.0])   # (日, 类目) → [榜单金额合计, 行业占比原始值合计]，用来推算榜单外品牌
        platform_days = set()
        cg = defaultdict(float)
        for r in db.rows(pf_sql(cfg, f)):
            d = str(r['dt'])[:10]
            platform_days.add(d)
            g = float(r['gmv'] or 0)
            a = agg[(d[:7], pi, pf_brand(r['brand'], alias))]
            a[0] += g
            a[1] += float(r['qty'] or 0)
            cg[r['cate']] += g
            x = diag[(d[:7], p)]
            x['list'] += g
            x['days'].add(d)
            if r.get('share'):
                y = day[(d, r['cate'])]
                y[0] += g
                y[1] += float(r['share'])
            first_day = min(first_day or d, d)
            last_day = max(last_day or d, d)
        # 天猫榜单带「行业占比」：行业总额 = 榜单金额 ÷ 占比合计，差额记为榜单外品牌。
        # 占比有的类目存成百分数（25.3），有的存成小数（0.253），按当天合计自动判断；
        # 榜单覆盖不到 30% 的天（占比口径对不上或只抓到零星品牌）不推算，宁可少算也不放大。
        for (d, _), (g, raw) in day.items():
            frac = raw / 100 if raw > 1.5 else raw
            x = diag[(d[:7], p)]
            x['unit'].add('百分数' if raw > 1.5 else '小数')
            if .3 <= frac < 1 and g > 0:
                agg[(d[:7], pi, UNKNOWN)][0] += g / frac - g
                x['resid'] += g / frac - g
            elif g > 0 and frac < .3:
                x['skip'] += 1
        if platform_days:
            coverage[p] = {'first_day': min(platform_days), 'last_day': max(platform_days), 'days': len(platform_days)}
        cates.append((p, sorted(cg.items(), key=lambda x: -x[1])))
    if not agg:
        return {'cates': cates, 'diag': diag, 'coverage': coverage}
    months = month_list(max(start[:7], first_day[:7]), last_day[:7])    # 从真正有数的月份开始，前面不留空月
    mi = {m: i for i, m in enumerate(months)}
    brands = list(hd_brands)
    cube = []
    for (m, pi, b), (g, q) in agg.items():
        if m not in mi:
            continue
        if b not in brands:
            brands.append(b)
        cube.append([mi[m], pi, 0, brands.index(b), -1, round(g), round(q)])
    y, mo, dd = map(int, last_day.split('-'))
    days = (dt.date(y + (mo == 12), mo % 12 + 1, 1) - dt.timedelta(days=1)).day
    partial = {months[-1]: [dd, days]} if dd < days else {}
    return {'months': months, 'cube': cube, 'brands': brands, 'partial': partial, 'range': f'{first_day} 至 {last_day}', 'cates': cates, 'diag': diag, 'coverage': coverage}


def pull_pf(db, cfg, hd_brands):
    import platform_daily
    result = platform_daily.fetch(sys.modules[__name__], cfg, hd_brands, platform_daily.yesterday())
    diag = defaultdict(lambda: {'list': 0.0, 'resid': 0.0, 'days': set(), 'skip': 0, 'unit': set()})
    for row in result['daily_cube']:
        day = result['days'][row[0]]
        key = (day[:7], PF_SQL[row[1]][0])
        x = diag[key]
        x['days'].add(day)
        x['resid' if result['brands'][row[3]] == UNKNOWN else 'list'] += row[5]
    result['diag'] = diag
    return result


def pf_report(data, pf, out_dir):
    """平台后台和久谦逐月对照，写到 output/平台后台核对.txt；同时给自检返回差距最大的月份。"""
    jm = data['sources']['jq']['months']
    jq = defaultdict(float)
    for r in data['cube']['hd|jq']:
        jq[(jm[r[0]], PLATS[r[1]])] += r[5]
    lines = ['平台后台 vs 久谦（吹风机，单位：万元；久谦是退后、平台后台是退前，正常平台后台会高一些，通常在 1~1.4 倍）', '',
             '月份\t平台\t有数天数\t榜单品牌合计\t推算榜单外\t平台后台合计\t久谦\t平台后台÷久谦\t占比口径\t没推算的天数']
    worst = {}
    for (m, p), x in sorted(pf['diag'].items()):
        tot = x['list'] + x['resid']
        j = jq.get((m, p), 0)
        ratio = tot / j if j else None
        lines.append('\t'.join(map(str, [m, p, len(x['days']), round(x['list'] / 1e4), round(x['resid'] / 1e4), round(tot / 1e4), round(j / 1e4),
                                          f'{ratio:.2f}' if ratio else '—', '/'.join(sorted(x['unit'])) or '—', x['skip']])))
        if ratio and (p not in worst or abs(ratio - 1.15) > abs(worst[p][1] - 1.15)):
            worst[p] = (m, ratio)
    lines += ['', '匹配到的类目：'] + [f'{p}：' + ('、'.join(f'{c}（{g / 1e4:,.0f}万）' for c, g in cs) or '没取到数据') for p, cs in pf['cates']]
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, '平台后台核对.txt'), 'w', encoding='utf-8-sig') as f:
        f.write('\n'.join(lines))
    return worst


# ---------------------------------------------------------------- 自检
def self_check(data):
    checks, critical = [], False
    for k, ind in data['ind'].items():
        rows = data['cube'][k + '|jq']
        n = len(data['sources']['jq']['months'])
        tot = [0.0] * n
        plat = [[0.0] * 3 for _ in range(n)]
        for r in rows:
            tot[r[0]] += r[5]
            plat[r[0]][r[1]] += r[5]
        last, prev = tot[-1], tot[-2] if n > 1 else 0
        chg = last / prev - 1 if prev else None
        zero = [PLATS[i] for i in range(3) if plat[-1][i] <= 0]
        if zero:
            checks.append([f'{ind["name"]} 平台数据', 'warn', f'最新月 {"、".join(zero)} GMV 为 0，可能还没入库完，本次没有覆盖正式看板'])
            critical = True
        elif chg is not None and abs(chg) > .6:
            checks.append([f'{ind["name"]} 月度波动', 'warn', f'最新月环比 {chg:+.0%}，超过 ±60%，请核对'])
        else:
            checks.append([f'{ind["name"]} 月度波动', 'ok', f'最新月环比 {chg:+.0%}，各平台都有数据' if chg is not None else '只有一个月数据'])
    s = data.get('series_cov')
    if s is not None:
        checks.append(['吹风机系列覆盖', 'ok' if s <= .05 else 'warn', f'近 12 个月未归类链接占 GMV {s:.1%}（目标 ≤ 5%），复核清单见下表和 output 文件夹'])
    for p, (m, r) in (data.get('pf_worst') or {}).items():
        checks.append([f'平台后台 {p}对照久谦', 'ok' if .8 <= r <= 1.8 else 'warn',
                       f'差距最大的月份 {m}：平台后台是久谦的 {r:.2f} 倍' + ('' if .8 <= r <= 1.8 else '，超出正常范围（0.8~1.8 倍），逐月明细见 output\\平台后台核对.txt')])
    if data.get('pf_cates') is not None:
        for p, cs in data['pf_cates']:
            if cs:
                checks.append([f'平台后台 {p}类目', 'ok' if len(cs) == 1 else 'warn',
                               '匹配到 ' + '、'.join(f'{c}（¥{g / 1e4:,.0f}万）' for c, g in cs[:5]) + ('' if len(cs) == 1 else '；匹配到多个类目，请确认没有父子类目重复相加')])
            else:
                checks.append([f'平台后台 {p}类目', 'warn', '没取到数据：请检查 config.ini 里 [platform] 的类目关键词'])
    if 'hd|pf' not in data['cube']:
        checks.append(['平台后台', 'na', '未启用：在 config.ini 的 [platform] 把 enabled 改成 yes' if data.get('pf_cates') is None else '没取到数据，看板里暂不显示平台后台'])
    return checks, critical


# ---------------------------------------------------------------- 写 ulike_tmp
def write_tmp(db, jq):
    db.write("""CREATE TABLE IF NOT EXISTS ulike_tmp.mkt_item_m (
        ind VARCHAR(8), sub VARCHAR(32), plat VARCHAR(8), item_key VARCHAR(64), brand VARCHAR(64), series VARCHAR(64), version VARCHAR(32),
        price_band VARCHAR(16), y_m CHAR(7), gmv DECIMAL(16,2), qty BIGINT, KEY k1 (ind, y_m), KEY k2 (item_key)) DEFAULT CHARSET=utf8mb4""")
    db.write('TRUNCATE TABLE ulike_tmp.mkt_item_m')
    db.write('INSERT INTO ulike_tmp.mkt_item_m VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)', jq['item_rows'])
    db.write("""CREATE TABLE IF NOT EXISTS ulike_tmp.mkt_hd_series_map (
        item_key VARCHAR(64) PRIMARY KEY, plat VARCHAR(8), brand VARCHAR(64), title VARCHAR(255), series VARCHAR(64), version VARCHAR(32),
        source VARCHAR(8), updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) DEFAULT CHARSET=utf8mb4""")
    db.write('TRUNCATE TABLE ulike_tmp.mkt_hd_series_map')
    db.write('INSERT INTO ulike_tmp.mkt_hd_series_map (item_key, plat, brand, title, series, version, source) VALUES (%s,%s,%s,%s,%s,%s,%s)', jq['series_rows'])


# ---------------------------------------------------------------- 生成页面
def render(data, out_dir, critical):
    with open(path('template.html'), encoding='utf-8') as f:
        html = f.read()
    if '/* PLATFORM_DAILY_UI */' in html:
        with open(path('platform_daily_ui.js'), encoding='utf-8') as f:
            html = html.replace('/* PLATFORM_DAILY_UI */', f.read())
    tag = '<script id="data" type="application/json">null</script>'
    if tag not in html:
        raise RuntimeError('template.html 里找不到数据占位，请用原版模板')
    js = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    html = html.replace(tag, '<script id="data" type="application/json">' + js + '</script>')
    os.makedirs(out_dir, exist_ok=True)
    end = data['sources']['jq']['months'][-1]
    dated = os.path.join(out_dir, f'行业竞品看板_{end}{"_待核对" if critical else ""}.html')
    with open(dated, 'w', encoding='utf-8') as f:
        f.write(html)
    if not critical:
        with open(os.path.join(out_dir, '行业竞品看板.html'), 'w', encoding='utf-8') as f:
            f.write(html)
    return dated


def write_review(rows, out_dir):
    try:
        import openpyxl
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = '复核清单'
        ws.append(['平台', '品牌', '商品标题', '件均价（近12个月）', '规则结果', '说明', '状态', '你认为的系列（填这里）', '版本'])
        for r in rows:
            ws.append(r + ['', ''])
        ws.column_dimensions['C'].width = 70
        wb.save(os.path.join(out_dir, '系列复核清单.xlsx'))
    except Exception as e:      # 复核清单写不出来不影响看板
        log.warning('系列复核清单没有写出：%s', e)


# ---------------------------------------------------------------- 主流程
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--full', action='store_true')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--cates', action='store_true')
    ap.add_argument('--schema', action='store_true')
    ap.add_argument('--quiet', action='store_true')
    a = ap.parse_args()
    setup_log(a.quiet)
    cfg = load_config()
    db = Db(cfg)

    if a.schema:                    # 平台后台两张表的结构和样例，写到 output\平台后台字段.txt 发给 Claude
        lines = []
        for t, dcol in (('diantoushi.free_analysis_brand_v2', None), ('spider.dy_dylp_industry_trends_brand_d', None)):
            lines.append('=' * 20 + ' ' + t)
            try:
                lines.append(db.one(f'SHOW CREATE TABLE {t}')[1])
                rs = list(db.rows(f'SELECT * FROM {t} LIMIT 20'))
                if rs:
                    lines.append('\t'.join(rs[0].keys()))
                    lines += ['\t'.join(str(v) for v in r.values()) for r in rs]
            except Exception as e:
                lines.append(f'读取失败：{e}')
        # 各类目最近 90 天的行数和金额，用来核对 config.ini 里的类目关键词
        for t, q in (('天猫类目', "SELECT sellerType AS plat, category_name AS cate, dateType AS dtype, MAX(dateRangeStr) AS last_day, COUNT(*) AS n, ROUND(SUM(estimate_the_transaction_amount)) AS amt "
                                 "FROM diantoushi.free_analysis_brand_v2 WHERE dateRangeStr >= CURDATE() - INTERVAL 90 DAY GROUP BY 1, 2, 3 ORDER BY 6 DESC"),
                     ('抖音类目', "SELECT rank_type AS plat, cate_name AS cate, business_type AS dtype, MAX(dt) AS last_day, COUNT(*) AS n, ROUND(SUM(calculation_deal_amt)) AS amt "
                                 "FROM spider.dy_dylp_industry_trends_brand_d WHERE dt >= CURDATE() - INTERVAL 90 DAY GROUP BY 1, 2, 3 ORDER BY 6 DESC")):
            lines.append('=' * 20 + ' ' + t + '（近 90 天）')
            try:
                lines += ['\t'.join(str(v) for v in r.values()) for r in db.rows(q)]
            except Exception as e:
                lines.append(f'读取失败：{e}')
        os.makedirs(path('output'), exist_ok=True)
        fn = path('output', '平台后台字段.txt')
        with open(fn, 'w', encoding='utf-8') as f:
            f.write('\n'.join(lines))
        print('已写出', fn)
        return 0

    if a.cates:
        last = db.one('SELECT MAX(y_m) FROM spider.jq_sale_item_m')[0]
        for r in db.rows(f"SELECT jq_cate1, ROUND(SUM(gmv)/1e8, 2) AS gmv_yi, COUNT(*) AS n FROM spider.jq_sale_item_m WHERE y_m = '{last}' GROUP BY jq_cate1 ORDER BY 2 DESC"):
            print(f"{r['jq_cate1']}\t{r['gmv_yi']} 亿\t{r['n']} 个商品")
        return 0

    sig = signatures(db, cfg)
    st = load_state()
    log.info('久谦最新月份 %s，入库时间 %s', sig['jq']['last_month'], sig['jq']['update_time'] or '取不到')
    jq_changed = a.force or a.full or st.get('sig', {}).get('jq') != sig['jq'] or not os.path.exists(path('cache', 'jq.json.gz'))
    pf_keys = [k for k in sig if k.startswith('pf_')]
    pf_changed = any(st.get('sig', {}).get(k) != sig[k] for k in pf_keys)
    files_changed = st.get('sig', {}).get('files') != sig['files']
    if a.check:
        log.info('久谦%s；平台后台%s；配置文件%s', '有更新' if jq_changed else '无变化', '有更新' if pf_changed else '无变化或未启用', '有改动' if files_changed else '无改动')
        return 0
    if not (jq_changed or pf_changed or files_changed):
        log.info('没有新数据，直接退出')
        return 0

    defs = ind_defs(cfg)
    if jq_changed or files_changed:
        jq = pull_jq(db, cfg, defs, sig['jq']['last_month'], sig.get('_jq_raw_last', ''), a.full)
        if jq_changed and cfg['build'].get('write_tmp', 'yes').lower() == 'yes':   # 只改了配置/模板时不重写 ulike_tmp
            try:
                write_tmp(db, jq)
                log.info('已写入 ulike_tmp.mkt_item_m（%d 行）、mkt_hd_series_map（%d 行）', len(jq['item_rows']), len(jq['series_rows']))
            except Exception as e:
                log.warning('写 ulike_tmp 没有成功（不影响看板）：%s', e)
        jq.pop('item_rows', None)
        jq.pop('series_rows', None)
        os.makedirs(path('cache'), exist_ok=True)
        with gzip.open(path('cache', 'jq.json.gz'), 'wt', encoding='utf-8') as f:
            json.dump(jq, f, ensure_ascii=False)
    else:
        with gzip.open(path('cache', 'jq.json.gz'), 'rt', encoding='utf-8') as f:
            jq = json.load(f)

    now = dt.datetime.now().strftime('%Y-%m-%d %H:%M')
    loaded = (sig['jq']['update_time'] or now)[:10]
    data = {'meta': {'demo': False, 'built': now},
            'sources': {'jq': {'name': '久谦', 'plats': PLATS, 'months': jq['months'], 'partial': {}, 'range': f"{jq['months'][0]} 至 {jq['months'][-1]}",
                               'grain': '商品 × 月', 'loaded': loaded, 'table': 'spider.jq_sale_item_m', 'amt': '退后'}},
            'ind': jq['ind'], 'cube': dict(jq['cube']), 'items': dict(jq['items']), 'series_cov': jq['series']['unclassified'], 'review': jq['series']['review']}
    if pf_keys:
        pf = pull_pf(db, cfg, data['ind']['hd']['brands'])
        data['pf_cates'] = pf['cates']
        data['pf_worst'] = pf_report(data, pf, path(cfg['build'].get('output_dir', 'output')))
        if 'cube' in pf:
            data['ind']['hd']['brands'] = pf['brands']
            data['cube']['hd|pf'] = pf['cube']
            data['daily'] = {'pf': {'days': pf['days'], 'cube': pf['daily_cube']}}
            data['sources']['pf'] = {'name': '平台后台', 'plats': ['天猫', '抖音'], 'months': pf['months'], 'partial': pf['partial'], 'range': pf['range'],
                                     'grain': '品牌 × 日，按月汇总', 'loaded': now[:10], 'amt': '退前', 'coverage': pf.get('coverage', {}), 'noqty': [1],
                                     'table': '天猫 diantoushi.free_analysis_brand_v2；抖音 spider.dy_dylp_industry_trends_brand_d'}
            data['sources']['pf'].update(grain='品牌 × 日', cutoff=pf['until'], collected_at=now, timezone='Asia/Shanghai', schema_version=2)
    checks, critical = self_check(data)
    data['checks'] = checks
    out_dir = path(cfg['build'].get('output_dir', 'output'))
    fn = render(data, out_dir, critical)
    write_review(data['review'], out_dir)
    for c in checks:
        log.info('自检 %s：%s', c[0], c[2])
    log.info('已生成 %s%s', fn, '（自检未通过，没有覆盖「行业竞品看板.html」）' if critical else '')
    st['sig'] = sig
    st['built'] = now
    save_state(st)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:
        logging.getLogger('board').exception('运行失败：%s', e)
        sys.exit(1)
