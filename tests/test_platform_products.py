import unittest,configparser,tempfile,json,hashlib,zlib,copy,datetime as dt,base64,re
from pathlib import Path
from types import SimpleNamespace
from platform_products import make_chunk,assets,packed_query,validate

class ProductTests(unittest.TestCase):
    def setUp(self):
        self.cfg=configparser.ConfigParser();self.build=SimpleNamespace(pf_brand=lambda name,alias:name or '未知')
    def test_daily_identity_and_latest_title(self):
        chunk=make_chunk(self.build,self.cfg,'2026-12',{'天猫':[['2026-12-01','1','旧标题','A',10],['2026-12-02','1','新标题','A',20]],'抖音':[['2026-12-01','1','另平台','B',30]]})
        self.assertEqual(len(chunk['items']),2);self.assertEqual(len(chunk['cube']),3)
        self.assertEqual(chunk['items'][0]['t'],'新标题')
        self.assertEqual(chunk['coverage']['天猫']['gmv'],30)
    def test_duplicate_product_day_rejected(self):
        row=['2026-12-01','1','标题','A',10]
        with self.assertRaises(ValueError):make_chunk(self.build,self.cfg,'2026-12',{'天猫':[row,row],'抖音':[]})
    def test_missing_amount_is_not_zero(self):
        chunk=make_chunk(self.build,self.cfg,'2026-12',{'天猫':[['2026-12-01','1','标题','A',None],['2026-12-02','1','标题','A',0]],'抖音':[]})
        self.assertEqual(chunk['cube'],[[1,0,0]])
        self.assertEqual(chunk['coverage']['天猫']['missing_gmv_dates'],['2026-12-01'])
        self.assertEqual(chunk['coverage']['天猫']['dates'],['2026-12-02'])
    def test_negative_or_wrong_month_rejected(self):
        for day,amount in [('2026-11-30',1),('2026-12-01',-1)]:
            with self.assertRaises(ValueError):make_chunk(self.build,self.cfg,'2026-12',{'天猫':[[day,'1','标题','A',amount]],'抖音':[]})
    def test_asset_integrity(self):
        with tempfile.TemporaryDirectory() as path:
            text='{"version":1}';file=Path(path)/'output/data/pf-products/a.json';file.parent.mkdir(parents=True);file.write_text(text)
            data={'pf_products':{'months':{'2026-12':{'path':'data/pf-products/a.json','sha256':hashlib.sha256(text.encode()).hexdigest()}}}}
            self.assertEqual(len(assets(data,path)),1)
            file.write_text('{}')
            with self.assertRaises(ValueError):assets(data,path)
    def test_compressed_rows_preserve_id_and_null(self):
        raw=json.dumps([['3738758457050923207','标题','A',[['2026-12-01',12.34],['2026-12-02',None]]]]).encode()
        encoded=(len(raw).to_bytes(4,'little')+zlib.compress(raw)).hex()
        db=SimpleNamespace(one=lambda query:[encoded])
        self.assertEqual(packed_query(db,'query'),[['2026-12-01','3738758457050923207','标题','A',12.34],['2026-12-02','3738758457050923207','标题','A',None]])
    def test_series_classification_uses_existing_book(self):
        book=SimpleNamespace(classify=lambda p,i,u,b,t:('S1','','人工') if i=='1' else ('未归类','','未归类'))
        chunk=make_chunk(self.build,self.cfg,'2026-12',{'天猫':[['2026-12-01','1','标题','A',10],['2026-12-01','2','新型号','A',20]],'抖音':[]},book)
        self.assertEqual([i['s'] for i in chunk['items']],['S1','未归类'])
    def test_manifest_validation_detects_coverage_and_amount_drift(self):
        with tempfile.TemporaryDirectory() as path:
            start=dt.date(2026,11,1);days=[(start+dt.timedelta(days=i)).isoformat() for i in range(30)]
            raw={p:[[d,'1','标题','A',100] for d in days] for p in ['天猫','抖音']}
            book=SimpleNamespace(classify=lambda *args:('S1','','规则'))
            chunk=make_chunk(self.build,self.cfg,'2026-11',raw,book)
            text=json.dumps(chunk,ensure_ascii=False);file=Path(path)/'output/data/pf-products/a.json';file.parent.mkdir(parents=True);file.write_text(text,encoding='utf-8')
            info={'path':'data/pf-products/a.json','sha256':hashlib.sha256(text.encode()).hexdigest(),'rows':60,'coverage':chunk['coverage']}
            data={'sources':{'pf':{'cutoff':days[-1]}},'pf_products':{'cutoff':days[-1],'months':{'2026-11':info},'platforms':{p:{'dates':days,'first_day':days[0],'last_day':days[-1],'missing_gmv_dates':[]} for p in raw}}}
            self.assertEqual(validate(data,path)['rows'],60)
            # 最后一天恢复正常不能掩盖同一批次中间的全零日。
            interim=copy.deepcopy(chunk)
            next(row for row in interim['cube'] if row[:2]==[28,0])[2]=0
            interim['coverage']['天猫']['gmv']-=100
            raw_interim=json.dumps(interim,ensure_ascii=False)
            file.write_text(raw_interim,encoding='utf-8')
            mixed=copy.deepcopy(data)
            mixed['pf_products']['months']['2026-11'].update(
                sha256=hashlib.sha256(raw_interim.encode()).hexdigest(),coverage=interim['coverage'])
            with self.assertRaisesRegex(ValueError,'天猫商品榜 2026-11-29'):
                validate(mixed,path,since=days[-2])
            file.write_text(text,encoding='utf-8')
            broken=copy.deepcopy(data);broken['pf_products']['platforms']['天猫']['dates'].pop()
            with self.assertRaises(ValueError):validate(broken,path)
            broken=copy.deepcopy(data);broken['pf_products']['months']['2026-11']['coverage']['天猫']['gmv']+=1
            with self.assertRaises(ValueError):validate(broken,path)
if __name__=='__main__':unittest.main()
