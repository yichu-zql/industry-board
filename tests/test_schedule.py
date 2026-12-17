import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import daily_refresh as r
import platform_daily as bd
import platform_products as products
import scheduled_daily as job
from test_platform_daily import DailyTests as _Fixture

NOW = dt.datetime(2026,12,12,10,0,tzinfo=bd.TZ)


class ScheduleTests(unittest.TestCase):
    def test_beijing_cutoff(self):
        self.assertEqual(job.target_day(NOW), '2026-12-11')
        self.assertEqual(job.target_day(NOW.replace(hour=9,minute=59)), '2026-12-10')
        self.assertEqual(job.target_day(NOW.astimezone(dt.timezone.utc)), '2026-12-11')
        self.assertEqual(job.target_day(NOW.replace(month=1,day=1)), '2025-12-31')

    def test_missing_then_timeout_then_success_then_skip(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(r,'run',side_effect=[ValueError('数据未到齐'),TimeoutError(),'2026-12-11']) as run:
                for i in (1,2):
                    self.assertEqual(job.execute(root,None,NOW),1)
                    status=job.load(root/'cache/platform-daily-status.json')
                    self.assertEqual((status['status'],status['attempt']),('retry',i))
                self.assertEqual(job.execute(root,None,NOW),0)
                r.atomic_write(root/'cache/platform-daily-success.json',json.dumps({'cutoff':'2026-12-11'}))
                self.assertEqual(job.execute(root,None,NOW),0)
                self.assertEqual(run.call_count,3)

    def test_local_credential_failure_recovers_even_with_old_block(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            failure = 'Windows 凭据操作失败，请使用保存令牌时的 Windows 账号运行。'
            job.record(root, status='blocked', target='2026-12-11', attempt=1, error=failure)
            with patch.object(r,'run',side_effect=[RuntimeError(failure),'2026-12-11']) as run:
                self.assertEqual(job.execute(root,None,NOW),1)
                status=job.load(root/'cache/platform-daily-status.json')
                self.assertEqual((status['status'],status['attempt']),('retry',2))
                self.assertEqual(job.execute(root,None,NOW+dt.timedelta(minutes=15)),0)
                self.assertEqual(run.call_count,2)

    def test_rejected_access_still_stops_same_target(self):
        for failure in (RuntimeError('HTTP 401'),RuntimeError('仓库没有写入权限'),
                        RuntimeError('请先运行「1_保存GitHub令牌.bat」。'),Exception(1045,'denied')):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                with patch.object(r,'run',side_effect=failure) as run:
                    for m in (0,15):
                        self.assertEqual(job.execute(Path(directory),None,NOW+dt.timedelta(minutes=m)),2)
                    run.assert_called_once()

    def test_resume_old_deploy_then_catch_up(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(r,'run',side_effect=['2026-12-10','2026-12-11']) as run:
                self.assertEqual(job.execute(Path(directory),None,NOW),0)
                self.assertEqual(run.call_count,2)

    def test_append_product_updates_metadata_preserves_amounts(self):
        import configparser
        from types import SimpleNamespace
        build=SimpleNamespace(pf_brand=lambda s,alias:s)
        def chunk(day,g):
            return products.make_chunk(build,configparser.ConfigParser(),'2026-12',
              {p:[['2026-12-'+day,'123',day,'A',g]] for p in ['天猫','抖音']})
        result=products.append_days(chunk('10',5),chunk('11',10))
        self.assertEqual(result['cube'],[[0,0,5],[0,1,5],[1,0,10],[1,1,10]])
        self.assertEqual(result['items'][0]['t'],'11')
        self.assertEqual(result['coverage']['天猫']['gmv'],15)
        with self.assertRaises(ValueError):products.append_days(result,chunk('11',10))

    def test_incremental_matches_complete(self):
        cfg,build=fixture()
        a=bd.fetch(build,cfg,['A'],'2026-11-29')
        prev={'sources':{'pf':{'cutoff':a['until']}},'ind':{'hd':{'brands':['A']}},
              'daily':{'pf':{'days':a['days'],'cube':a['daily_cube']}},'pf_cates':a['cates']}
        b=bd.fetch(build,cfg,['A'],'2026-12-10',previous=prev,incremental=True)
        full=bd.fetch(build,cfg,['A'],'2026-12-10')
        self.assertEqual(b['daily_cube'],full['daily_cube'])
        self.assertEqual(b['cube'],full['cube'])
        cfg,build=fixture(skip='2026-12-10')
        with self.assertRaises(ValueError):
            bd.fetch(build,cfg,['A'],'2026-12-10',previous=prev,incremental=True)

    def test_multiple_day_gap_checks_intermediate_day_and_preserves_single_zero(self):
        cfg,build=fixture()
        data={'ind':{'hd':{'brands':['A']}},'cube':{},'meta':{},'sources':{'pf':{'cutoff':'2026-12-07'}}}
        pf=bd.fetch(build,cfg,['A'],'2026-12-10')
        pf['daily_cube'].append([28,0,0,1,-1,0,2])
        pf['brands'].append('B')
        pf['cube'].append([1,0,0,1,-1,0,2])
        result=bd.apply(data,pf)
        self.assertEqual(result['sources']['pf']['tmall_zero_amount'],{'2026-12-09':[1,2]})
        row=next(v for v in pf['daily_cube'] if v[0]==28 and v[1]==0 and v[3]==0)
        next(v for v in pf['cube'] if v[0]==1 and v[1]==0 and v[3]==0)[5]-=row[5]
        row[5]=0
        with self.assertRaisesRegex(ValueError,'天猫品牌榜 2026-12-09'):
            bd.apply(data,pf)

    def test_product_timeout_switches_driver_without_changing_scope(self):
        import configparser, zlib
        from types import SimpleNamespace
        cfg=configparser.ConfigParser()
        cfg['mysql']={}
        cfg['platform']={}
        queries=[]
        raw=json.dumps([['2026-12-11','123','商品','品牌',200]]).encode()
        def one(sql):
            queries.append(sql)
            return ((len(raw).to_bytes(4,'little')+zlib.compress(raw)).hex(),)
        db=SimpleNamespace(one=one,conn=SimpleNamespace(close=lambda:None))
        with patch.object(products,'ProductDb',side_effect=TimeoutError()), patch.object(products.time,'sleep'):
            rows=products.fetch_month(SimpleNamespace(Db=lambda cfg:db),cfg,'天猫','2026-12','2026-12-11',since='2026-12-11')
        self.assertEqual(rows[0][4],200)
        self.assertIn("dateRangeStr = '2026-12-11'",queries[0])
        self.assertIn("sellerType='天猫'",queries[0])

    def test_new_month_no_previous_chunk_required(self):
        import configparser
        from types import SimpleNamespace
        def fake(build,cfg,name,month,until,*args,**kwargs):
            return [[until,'123','标题','品牌',100]]
        with tempfile.TemporaryDirectory() as directory, patch.object(products,'fetch_month',side_effect=fake):
            book=SimpleNamespace(classify=lambda *args:('S','','人工'))
            build=SimpleNamespace(SeriesBook=lambda *args:book,ROOT=directory,
                month_list=lambda a,b:[b],pf_brand=lambda x,a:x)
            raw={name:[[d,'123','标题','品牌',100] for d in bd.dates_between('2026-11-01','2026-11-30')]
                 for name in ('天猫','抖音')}
            data={'sources':{'pf':{'coverage':{'天猫':{'first_day':'2026-11-01'}},'cutoff':'2026-11-30'}}}
            cfg=configparser.ConfigParser()
            with patch.object(products,'fetch_month',side_effect=lambda b,c,name,*args,**kwargs:raw[name]):
                data['pf_products']=products.refresh(build,cfg,data,directory)
            data['sources']['pf']['cutoff']='2026-12-01'
            data['pf_products']=products.refresh(build,cfg,data,directory,since='2026-12-01')
            self.assertEqual(products.validate(data,directory)['rows'],62)

    def test_live_rejects_stale_page_and_inconsistent_product(self):
        with patch.object(r,'fetch_public',return_value=b'old'):
            with self.assertRaisesRegex(RuntimeError,'正式页'):
                r.verify_live('new','id','2026-12-11')
        info={'path':'data/pf-products/test.json','sha256':'bad'}
        data={'pf_products':{'months':{'2026-12':info}}}
        with patch.object(r,'fetch_public',side_effect=[b'new',b'corrupt']), patch.object(r,'read_data',return_value=data), patch.object(r,'check_target'), patch.object(bd,'validate'):
            with self.assertRaisesRegex(RuntimeError,'分片'):
                r.verify_live('new','id','2026-12-11')

    def test_sync_remote_ui_pulls_new_template_and_rejects_regression(self):
        import base64
        def mk_html(cutoff, title):
            payload=json.dumps({'meta':{'demo':False},'sources':{'pf':{'cutoff':cutoff}}})
            return f'<!DOCTYPE html><title>{title}</title><script id="data" type="application/json">{payload}</script>/* PLATFORM_DAILY_UI */'
        local_html=mk_html('2026-12-11','V4')
        remote_html=mk_html('2026-12-11','V6.2')
        remote_tpl='<!DOCTYPE html><script id="data" type="application/json">null</script>/* PLATFORM_DAILY_UI */'
        remote_ui='/* V6.2 UI */'
        blobs={
            'sha_idx':remote_html,
            'sha_tpl':remote_tpl,
            'sha_ui':remote_ui,
        }
        class FakeGH:
            prefix='/repos/test/repo'
            def call(self,method,url,body=None):
                if url==self.prefix: return {'default_branch':'main'}
                if url.endswith('/git/ref/heads/main'): return {'object':{'sha':'abc1234567'}}
                if url.endswith('/git/commits/abc1234567'): return {'tree':{'sha':'tree1'}}
                if '/git/trees/' in url:
                    return {'tree':[
                        {'path':'index.html','sha':'sha_idx'},
                        {'path':'src/template.html','sha':'sha_tpl'},
                        {'path':'src/platform_daily_ui.js','sha':'sha_ui'},
                    ]}
                for k,v in blobs.items():
                    if url.endswith('/git/blobs/'+k):
                        return {'content':base64.b64encode(v.encode('utf-8')).decode('ascii')}
                raise AssertionError(url)
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            base_path=root/'output/行业竞品看板.html'
            r.atomic_write(base_path,local_html)
            r.atomic_write(root/'template.html','old')
            r.atomic_write(root/'platform_daily_ui.js','old')
            new_html,new_data,synced=r.sync_remote_ui(FakeGH(),root,base_path,local_html,r.read_data(local_html))
            self.assertTrue(synced)
            self.assertEqual(new_html,remote_html)
            self.assertEqual((root/'template.html').read_text(encoding='utf-8'),remote_tpl)
            self.assertEqual((root/'platform_daily_ui.js').read_text(encoding='utf-8'),remote_ui)
            self.assertEqual(base_path.read_text(encoding='utf-8'),remote_html)
            # 远端数据日期回退时必须拒绝自动同步
            blobs['sha_idx']=mk_html('2026-12-10','OLD')
            with self.assertRaisesRegex(RuntimeError,'落后于本地'):
                r.sync_remote_ui(FakeGH(),root,base_path,local_html,r.read_data(local_html))


fixture = _Fixture.source
del _Fixture
if __name__=='__main__':
    unittest.main()
