import copy
import unittest
import configparser
import re
import json
import zlib
from types import SimpleNamespace
from platform_daily import validate, dates_between, signature, fetch

def fixture():
    return {'daily':{'pf':{'days':['2026-11-30','2026-12-01'],
        'cube':[[0,0,0,0,-1,10.12,2],[1,0,0,0,-1,20.24,3],[1,1,0,1,-1,5.5,0]]}},
        'sources':{'pf':{'months':['2026-11','2026-12'],'cutoff':'2026-12-01'}},
        'cube':{'hd|pf':[[0,0,0,0,-1,10.12,2],[1,0,0,0,-1,20.24,3],[1,1,0,1,-1,5.5,0]]},
        'ind':{'hd':{'brands':['A','B']}},'meta':{'built':'before'}}

class DailyTests(unittest.TestCase):
    def test_cross_month_reconciliation(self):self.assertEqual(validate(fixture())['rows'],3)
    def test_duplicate_key_rejected(self):
        d=fixture();d['daily']['pf']['cube'].append(d['daily']['pf']['cube'][0])
        with self.assertRaises(ValueError):validate(d)
    def test_month_amount_mismatch_rejected(self):
        d=fixture();d['cube']['hd|pf'][0][5]+=1
        with self.assertRaises(ValueError):validate(d)
    def test_calendar_leap_and_year_boundary(self):
        self.assertEqual(len(dates_between('2024-02-28','2024-03-01')),3)
        self.assertEqual(dates_between('2026-12-31','2027-01-01'),['2026-12-31','2027-01-01'])
    def test_no_change_does_not_depend_on_generated_time(self):
        a=fixture();b=copy.deepcopy(a);b['meta']['built']='after'
        self.assertEqual(signature(a),signature(b))
    def test_fetch_preserves_brand_ids_and_rounding(self):
        cfg,build=self.source()
        pf=fetch(build,cfg,['existing','A'],'2026-12-10')
        self.assertEqual(pf['brands'][:2],['existing','A'])
        self.assertEqual(len(pf['daily_cube']),60)
        self.assertAlmostEqual(sum(r[5] for r in pf['cube']),600.6)
    def test_source_missing_target_rejected(self):
        cfg,build=self.source(skip='2026-12-10')
        with self.assertRaises(ValueError):fetch(build,cfg,['A'],'2026-12-10')
    def test_compressed_month_batches_preserve_all_days(self):
        cfg,build=self.source();base_db=build.Db
        class PackedDb(base_db):
            def one(self,q):
                records=[[r[k] for k in ('dt','cate','brand','gmv','qty','share')] for r in self.rows(q)]
                raw=json.dumps(records).encode()
                return ((len(raw).to_bytes(4,'little')+zlib.compress(raw)).hex(),)
        build.Db=PackedDb
        pf=fetch(build,cfg,['A'],'2026-12-10')
        self.assertEqual(len(pf['days']),30)
        self.assertEqual(len(pf['daily_cube']),60)
    def test_indexed_discovery_keeps_all_category_ids_in_scope(self):
        cfg,build=self.source();base_db=build.Db;queries=[]
        class IndexedDb(base_db):
            def rows(self,q):
                if q.startswith('SELECT DISTINCT cate_id '):
                    return iter([{'cate_id':'1001'},{'cate_id':'1002'}])
                return super().rows(q)
            def one(self,q):
                queries.append(q)
                a=re.search(r">= '([0-9-]+)'",q)[1];b=re.search(r"<= '([0-9-]+)'",q)[1]
                records=[[d,'电吹风','A',10,1,None] for d in dates_between(a,b)]
                raw=json.dumps(records).encode()
                return ((len(raw).to_bytes(4,'little')+zlib.compress(raw)).hex(),)
        build.Db=IndexedDb
        build.PF_SQL=[('天猫','a'),('抖音','b')]
        build.pf_sql=lambda cfg,f:'SELECT 1 FROM spider.dy_dylp_industry_trends_brand_d WHERE 1=1 GROUP BY dt'
        fetch(build,cfg,['A'],'2026-12-10')
        self.assertTrue(all("cate_id IN ('1001','1002')" in q for q in queries[2:]))
    def test_source_recent_gap_rejected(self):
        cfg,build=self.source(skip='2026-12-02')
        with self.assertRaises(ValueError):fetch(build,cfg,['A'],'2026-12-10')
    def test_incremental_preserves_older_daily_records(self):
        cfg,build=self.source()
        previous={'daily':{'pf':{'days':['2026-01-01'],'cube':[[0,0,0,0,-1,12.34,1],[0,1,0,0,-1,56.78,0]]}},'ind':{'hd':{'brands':['A']}}}
        pf=fetch(build,cfg,['A'],'2026-12-10',previous=previous)
        self.assertEqual(pf['days'][0],'2026-01-01')
        self.assertEqual(len(pf['daily_cube']),62)
        self.assertEqual(pf['daily_cube'][0][5],12.34)
        self.assertAlmostEqual(sum(r[5] for r in pf['cube']),669.72)
    @staticmethod
    def source(skip=None):
        cfg=configparser.ConfigParser();cfg['platform']={'start_date':'2026-11-11'}
        rows=[{'dt':d,'cate':'电吹风','brand':'A','gmv':10.0051,'qty':1,'share':None}
              for d in dates_between('2026-11-11','2026-12-10') if d!=skip]
        class Db:
            def __init__(self,cfg):self.conn=SimpleNamespace(close=lambda:None)
            def rows(self,q):
                a,b=re.findall(r"'([0-9-]+)'",q)
                return iter(copy.deepcopy([r for r in rows if a<=r['dt']<=b]))
        def months(a,b):
            result=[];y,m=map(int,a.split('-'))
            while f'{y:04d}-{m:02d}'<=b:
                result.append(f'{y:04d}-{m:02d}');y,m=(y+1,1) if m==12 else (y,m+1)
            return result
        build=SimpleNamespace(Db=Db,PF_SQL=[('天猫','a'),('抖音','b')],UNKNOWN='unknown',
            pf_sql=lambda cfg,f:'SELECT 1 GROUP BY dt',pf_brand=lambda b,a:b,
            month_list=months)
        return cfg,build
if __name__=='__main__':unittest.main()
