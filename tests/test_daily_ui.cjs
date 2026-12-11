const fs=require('fs'),vm=require('vm'),assert=require('assert');
const scope={console,Intl,Date,Set,Map,PLAT_COL:{'天猫':'red','抖音':'black'},document:{addEventListener(){}},
  S:{pfPreset:'custom',pfStart:'2026-11-30',pfEnd:'2026-12-01'},
  D:{daily:{pf:{days:['2025-11-30','2025-12-01','2026-11-30','2026-12-01'],cube:[
    [0,0,0,0,-1,10,1],[1,0,0,0,-1,20,2],[2,0,0,0,-1,30,3],[3,0,0,0,-1,40,4],[3,1,0,1,-1,50,0]]}}},
  tot:map=>[...map.values()].reduce((a,b)=>[a[0]+b[0],a[1]+b[1]],[0,0])};
vm.createContext(scope);vm.runInContext(fs.readFileSync(__dirname+'/platform_daily_ui.js','utf8'),scope);
const c={pIdx:new Set([0,1]),src:{plats:['天猫','抖音'],coverage:{'天猫':{dates:scope.D.daily.pf.days},'抖音':{dates:['2026-12-01']}}}};
const sel=scope.pfSelection(c);assert.equal(sel.total[0],120);assert.equal(sel.complete,false);
assert.equal(scope.pfComparison(c,sel),null);
assert.equal(scope.pfDayRows(c,sel).find(r=>r.day==='2026-11-30'&&r.p==='抖音').g,null);
c.pIdx=new Set([0]);const t=scope.pfSelection(c);assert.equal(t.total[0],70);assert.equal(scope.pfComparison(c,t).total[0],30);
const b=scope.pfSelection(c,scope.pfRange(),0);assert.equal(b.total[0],70);
assert.equal(scope.pfDayRows(c,b).reduce((n,r)=>n+(r.g??0),0),70);
assert.equal(scope.pfSelection(c,{start:'2024-01-01',end:'2024-01-02'}).any,false);
assert.equal(scope.pfPrior('2024-02-29'),'2023-02-28');
assert.equal(scope.pfDates('2026-12-31','2027-01-01').length,2);
console.log('PASS: date range, platform scope, missing days, exact YoY, brand scope, detail/export conservation, empty range');
const products=[{days:['2026-12-01','2026-12-02'],items:[{id:'a',p:0,b:'A',t:'甲'},{id:'b',p:0,b:'B',t:'乙'},{id:'c',p:0,b:'A',t:'丙'},{id:'a',p:1,b:'A',t:'抖音甲'}],cube:[[0,0,10],[1,0,20],[0,1,50],[0,2,5],[1,3,100]]}];
const rank=scope.pfProductRank(products,{start:'2026-12-01',end:'2026-12-02'},0,'A');
assert.deepEqual(rank.rows.map(r=>r.rank),[2,3]);assert.deepEqual(rank.rows.map(r=>r.g),[30,5]);
assert.equal(rank.all.reduce((sum,r)=>sum+r.g,0),85);
assert.equal(scope.pfProductRank(products,{start:'2026-12-02',end:'2026-12-02'},1,'A').rows[0].g,100);
assert.equal(scope.pfProductRank(products,{start:'2026-12-01',end:'2026-12-01'},1).rows.length,0);
console.log('PASS: product aggregation, platform isolation, brand filtering retains platform ranks, exact date scope');
products[0].items[0].s='S1';products[0].items[1].s='S2';products[0].items[2].s='未归类';products[0].items[3].s='S1';
const sr=scope.pfSeriesRank(products,{start:'2026-12-01',end:'2026-12-02'},new Set([0]),['A']);
assert.equal(sr.rows.length,1);assert.equal(sr.rows[0].g,30);assert.equal(sr.total,35);assert.equal(sr.classified,30);
assert.equal(scope.pfSeriesRank(products,{start:'2026-12-01',end:'2026-12-02'},new Set([0]),['B'],'A').rows.length,0);
const rankSeries=scope.pfProductRank(products,{start:'2026-12-01',end:'2026-12-02'},0,'A',scope.pfSeriesKey('A','S1'));
assert.equal(rankSeries.rows.length,1);assert.equal(rankSeries.rows[0].rank,2);
c.ind={brands:['A','B']};scope.D.pf_products={platforms:{'天猫':{dates:['2026-12-01','2026-12-02']},'抖音':{dates:['2026-12-02']}}};
const tr=scope.pfTrendData(c,'product',{p:0,id:'a'},{start:'2026-12-01',end:'2026-12-02'},products,false);
assert.deepEqual(tr.series[0].values,[10,20]);
const tm=scope.pfTrendData(c,'series',{b:'A',s:'S1'},{start:'2026-12-01',end:'2026-12-02'},products,true);
assert.equal(tm.series[0].values[0],30);
scope.S.pfTrendMetric='share';const incomplete=scope.pfTrendData(c,'product',{p:0,id:'a'},{start:'2026-12-01',end:'2026-12-02'},products,true);
assert.equal(incomplete.series[0].values[0],null);
console.log('PASS: TOP20 scope for series, unclassified handling, series-product linkage, day/month trends, incomplete share denominator');
c.pIdx=new Set([0,1]);scope.S.pfTrendMetric='gmv';
const platform=scope.pfTrendData(c,'platform',{}, {start:'2026-12-01',end:'2026-12-01'},[],false);
assert.deepEqual(platform.series.map(s=>s.values[0]),[40,50]);
scope.S.pfTrendMetric='share';
const shares=scope.pfTrendData(c,'platform',{}, {start:'2026-12-01',end:'2026-12-01'},[],false);
assert.equal(shares.series[0].values[0],40/90);assert.equal(shares.series[1].values[0],50/90);
const gap=scope.pfTrendData(c,'platform',{}, {start:'2026-11-30',end:'2026-12-01'},[],false);
assert.equal(gap.series[0].values[0],null);assert.equal(gap.series[1].values[0],null);
console.log('PASS: platform totals, selected-platform share denominator, incomplete platform share gaps');
