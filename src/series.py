# -*- coding: utf-8 -*-
"""吹风机系列归类：人工清单优先，其余按系列词典的规则从标题识别。

系列词典.xlsx 两个工作表：
  系列映射：人工清单里的写法 → 标准系列、版本（同一型号的多种写法在这里合并）
  识别规则：品牌、系列、版本、匹配正则、排除正则、优先级（数字大的先判断）
"""
import re

import openpyxl

INVALID = '未归类'
VERSION_WORDS = ['敦煌红礼盒版', 'Wiggle联名版', '钢铁侠联名', '星火红限定礼盒', '礼盒版', '礼盒装', '礼盒', '套装版', '组合版', '组合装',
                 '增强版', '标准版', '养护版', '青春版', '版本未标明']
BAD_LABELS = re.compile(r'删链接|链接|错误|下架|待复核|配件|风嘴|搜索不到|疑似')


def brand_short(brand_name):
    """久谦品牌名「戴森 Dyson」→「戴森」；「其他 Other」等视为未识别。"""
    b = (brand_name or '').strip()
    if not b or re.fullmatch(r'(?i)其他\s*other|其他|other|未知|null|none', b):
        return '未识别品牌'
    return b.split(' ')[0] if re.search(r'[一-鿿]', b.split(' ')[0]) else b


def clean_model(s):
    s = s.strip()
    s = re.sub(r'(?i)^(I?GC|KF|KJ|KS)-?(?=[A-Z0-9])', '', s)   # 康夫 KF-8926、科西 GC-VE2 等型号前缀
    s = re.sub(r'(?i)pro', ' Pro', s)
    s = re.sub(r'(?i)elite', ' Elite', s)
    s = re.sub(r'(?i)\bair\b|(?<=\d)air', ' Air', s)
    s = re.sub(r'(?i)mini', ' Mini', s)
    s = re.sub(r'(?i)(?<!e)lite', ' Lite', s)
    s = re.sub(r'(?i)max', ' MAX', s)
    s = re.sub(r'(?<=[A-Za-z0-9])SE\b', ' SE', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s[:1].upper() + s[1:] if re.match(r'[a-z]\d', s) else s


def normalize_label(brand, label):
    """人工清单的系列写法 → (系列, 版本)。无效标签返回 (未归类, '')。"""
    lab = str(label or '').strip()
    if not lab or BAD_LABELS.search(lab):
        return INVALID, ''
    ver = ''
    for w in VERSION_WORDS:
        if w in lab:
            ver = w.replace('礼盒装', '礼盒').replace('版本未标明', '')
            lab = lab.replace(w, '').strip('（）() -')
            break
    if '+' in lab:                           # 套装：按吹风机主机归类
        lab, ver = lab.split('+')[0], ver or '套装'
    lab = re.sub(r'^(戴森|康夫|科西|小米|徕芬|追觅|松下|美的|飞科)', '', lab).strip()
    lab = re.sub(r'^【[^】]*】', '', lab)
    if '-' in lab and brand in ('飞科', '松下', '美的'):   # 「恒温护发-FH6371」「护发速干-NE6L」：取型号
        parts = lab.split('-')
        models = [x for x in parts if re.search(r'[A-Za-z]+\d', x)]
        lab = models[-1] if models else parts[0]
    if brand == '戴森':
        lab = re.sub(r'(?i)origin$', '', lab).replace('-1', '').replace(' Supersonic', '')
        lab = 'Travel' if lab.lower() == 'travel' else lab.upper()
    if brand == '徕芬':
        lab = lab.replace('SE第二代', 'SE 2').replace('SE Lite 2', 'SE Lite 2')
    if brand == '科西':
        lab = re.sub(r'^(I?GC-)?(FE)-.*$', r'\2', lab)
    if brand == '康夫':
        lab = lab.replace('轻折风', '').replace('Silk3', 'Silk 3').replace('K8Ppro', 'K8 Pro').replace('大风力升级', '大风力')
    if brand == '小米':
        lab = '米家高速吹风机' if lab == '高速吹风机' else lab
        lab = lab.replace('小米高速吹风机', '米家高速吹风机').replace('高速吹风机 Pro', '米家高速吹风机 Pro').replace('高速吹风机pro', '米家高速吹风机 Pro')
        lab = lab.replace('H501SE', 'H501 SE')
    if brand == '松下':
        lab = lab.replace('花芯MAX2.0', '花芯 MAX 2.0').replace('花芯MAX', '花芯 MAX').replace('花芯pro', '花芯 Pro').replace('花芯2.0', '花芯 2.0')
        lab = lab.replace('空气发梳', 'NE6M')
    if brand == '飞科':
        lab = lab.replace('护发速干', '速干护发').replace('星环H6', '星环 H6').replace('星环H5', '星环 H5').replace('常规款（便携）', '常规款')
    if brand != '松下' and brand != '飞科' and brand != '小米':
        lab = clean_model(lab)
    if brand == '美的':
        lab = clean_model(lab)
    lab = re.sub(r'\s+', ' ', lab).strip()
    return (lab or INVALID), ver


def model_regex(series):
    """标准系列名 → 标题里的识别正则（大小写、空格、连字符都放宽）。"""
    parts = re.findall(r'[A-Za-z]+|\d+(?:\.\d+)?|[一-鿿]+|\S', series)
    body = r'[\s\-_]*'.join(re.escape(p) for p in parts)
    # 型号后面不能紧跟数字，避免 FH6371 命中 FH63710、P10 命中 P100
    tail = r'(?!\d)' if re.search(r'\d$', series) else r'(?![A-Za-z])' if re.search(r'[A-Za-z]$', series) else ''
    head = r'(?<![A-Za-z0-9])' if re.match(r'[A-Za-z0-9]', series) else ''
    return '(?i)' + head + body + tail


class SeriesBook:
    def __init__(self, dict_path, manual_path=None):
        wb = openpyxl.load_workbook(dict_path, read_only=True)
        self.label_map = {}
        for r in list(wb['系列映射'].iter_rows(values_only=True))[1:]:
            if r and r[0] and r[1] is not None:
                self.label_map[(str(r[0]).strip(), str(r[1]).strip())] = (str(r[2] or INVALID).strip(), str(r[3] or '').strip())
        self.rules = []
        for r in list(wb['识别规则'].iter_rows(values_only=True))[1:]:
            if not r or not r[0] or not r[3]:
                continue
            brand, ser, ver, pat, excl, prio = (list(r) + [None] * 6)[:6]
            self.rules.append((str(brand).strip(), str(ser).strip(), str(ver or '').strip(), re.compile(str(pat)),
                               re.compile(str(excl)) if excl else None, float(prio or 0)))
        self.rules.sort(key=lambda x: (-x[5], -len(x[1])))
        self.manual = {}
        if manual_path:
            self.load_manual(manual_path)

    def load_manual(self, path):
        """人工清单：按「平台 + 商品ID」；抖音 ID 有 19 位，以链接里的 id 为准，避免 Excel 数字精度丢失。"""
        wb = openpyxl.load_workbook(path, read_only=True)
        ws = wb.active
        rows = ws.iter_rows(values_only=True)
        head = [str(h or '').strip() for h in next(rows)]
        col = {h: i for i, h in enumerate(head)}
        for r in rows:
            plat, brand, iid, url, lab = (r[col['平台']], r[col['品牌名称']], r[col['商品ID']], r[col['商品链接']], r[col['商品所属系列归类']])
            key = item_key(plat, iid, url)
            if not key:
                continue
            b = brand_short(brand)
            self.manual[key] = self.label_map.get((b, str(lab or '').strip())) or normalize_label(b, lab)

    def match_title(self, brand, title):
        t = title or ''
        for b, ser, ver, pat, excl, _ in self.rules:
            if b != brand:
                continue
            if pat.search(t) and not (excl and excl.search(t)):
                return ser, ver or title_version(t)
        return INVALID, ''

    def classify(self, plat, iid, url, brand, title):
        """返回 (系列, 版本, 来源)；来源为 人工 / 规则 / 未归类。"""
        key = item_key(plat, iid, url)
        if key in self.manual and self.manual[key][0] != INVALID:
            return self.manual[key] + ('人工',)
        ser, ver = self.match_title(brand, title)
        return ser, ver, ('规则' if ser != INVALID else '未归类')


VERSION_RX = [('联名', r'联名'), ('礼盒', r'礼盒|礼物|送礼套装'), ('套装', r'套装|组合装|\+'), ('便携', r'便携|旅行')]


def title_version(t):
    for v, rx in VERSION_RX:
        if re.search(rx, t or ''):
            return v
    return ''


PLAT_NAME = {'tmall': '天猫', 'jd': '京东', 'douyin': '抖音', '天猫': '天猫', '京东': '京东', '抖音': '抖音'}


def item_key(plat, iid, url):
    p = PLAT_NAME.get(str(plat or '').strip().lower(), PLAT_NAME.get(str(plat or '').strip(), str(plat)))
    u = str(url or '')
    m = re.search(r'(?:[?&]id=|/item/|/product/|item\.jd\.com/|haohuo[^?]*\?id=)(\d{6,})', u)
    if m:
        return f'{p}|{m.group(1)}'
    if iid is None or iid == '':
        return None
    if isinstance(iid, float):
        iid = format(iid, '.0f')
    return f'{p}|{str(iid).strip()}'
