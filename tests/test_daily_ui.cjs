const fs=require('fs'),vm=require('vm'),assert=require('assert');
const scope={console,Intl,Date,Set,Map,document:{addEventListener(){}},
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
