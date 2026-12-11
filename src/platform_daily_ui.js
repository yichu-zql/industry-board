/* 平台日视图：所有指标、图表、品牌和导出共用同一日期及平台筛选。 */
function pfDayMode(c) { return c.srcKey === 'pf' && D.daily?.pf && S.pfGrain !== 'month'; }
function pfShift(day, n) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
function pfYesterday() {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const get = t => parts.find(p=>p.type===t).value;
  return pfShift(`${get('year')}-${get('month')}-${get('day')}`,-1);
}
function pfDates(a,b) { const out=[]; for(let d=a;d<=b;d=pfShift(d,1)) out.push(d); return out; }
function pfRange() {
  const y=pfYesterday(), preset=S.pfPreset || 'yesterday';
  if(preset==='custom') return {start:S.pfStart || y,end:S.pfEnd || y};
  return {start:pfShift(y,preset==='7'?-6:preset==='30'?-29:0),end:y};
}
function pfPrior(day) {
  const [y,m,d]=day.split('-').map(Number), end=new Date(Date.UTC(y-1,m,0)).getUTCDate();
  return `${y-1}-${String(m).padStart(2,'0')}-${String(Math.min(d,end)).padStart(2,'0')}`;
}
function pfSelection(c,range=pfRange(),brand=null) {
  const source=D.daily.pf, days=pfDates(range.start,range.end), wanted=new Set(days);
  const coverage=c.src.plats.map((p,pi)=>({p,pi,available:new Set(c.src.coverage[p]?.dates || [])})).filter(x=>c.pIdx.has(x.pi));
  const sums=new Map(), byBrand=new Map(), byDay=new Map();
  for(const r of source.cube) {
    const day=source.days[r[0]];
    if(!wanted.has(day)||!c.pIdx.has(r[1])||(brand!==null&&r[3]!==brand)) continue;
    const add=(map,key)=>{const v=map.get(key)||[0,0];v[0]+=r[5];v[1]+=r[6];map.set(key,v);};
    add(sums,r[1]);add(byBrand,r[3]);add(byDay,`${day}|${r[1]}`);
  }
  const missing=coverage.map(x=>({...x,missing:days.filter(d=>!x.available.has(d))}));
  return {range,days,coverage:missing,sums,byBrand,byDay,total:tot(sums),
    any:missing.some(x=>x.missing.length<days.length),complete:missing.every(x=>!x.missing.length)};
}
function pfComparison(c,sel,brand=null) {
  const prior={start:pfPrior(sel.range.start),end:pfPrior(sel.range.end)};
  const old=pfSelection(c,prior,brand);
  // 闰日造成天数不等时不比较；任一平台缺日也不推算同比。
  return sel.complete && old.complete && sel.days.length===old.days.length && (brand===null || (sel.byBrand.has(brand)&&old.byBrand.has(brand))) ? old : null;
}
function pfPeriodLabel(range) { return range.start===range.end ? range.start : `${range.start} 至 ${range.end}`; }
function pfCoverageText(sel) { return sel.coverage.map(x=>`${x.p} ${sel.days.length-x.missing.length}/${sel.days.length} 天`).join('；'); }
function pfDailyBar(c) {
  document.getElementById('dayError').hidden=true;
  const daily=pfDayMode(c), available=c.srcKey==='pf'&&!!D.daily?.pf;
  document.getElementById('fGrain').hidden=!available;
  document.getElementById('grainSeg').innerHTML=[['day','按日'],['month','按月']].map(([key,name])=>`<button type="button" data-pf-grain="${key}" aria-pressed="${daily===(key==='day')}">${name}</button>`).join('');
  document.getElementById('fMonthMode').hidden=daily;
  document.getElementById('fMonths').hidden=daily;
  document.getElementById('fDates').hidden=!daily;
  if(!daily) return;
  const range=pfRange(), preset=S.pfPreset||'yesterday', sel=pfSelection(c), old=pfComparison(c,sel);
  document.getElementById('dayPresets').innerHTML=[['yesterday','昨日'],['7','近7日'],['30','近30日'],['custom','自定义日期']].map(([key,name])=>`<button type="button" data-pf-preset="${key}" aria-pressed="${preset===key}">${name}</button>`).join('');
  for(const [id,value] of [['dayStart',range.start],['dayEnd',range.end]]) {
    const input=document.getElementById(id);input.value=value;input.max=pfYesterday();
  }
  document.getElementById('range').innerHTML=`<span>数据源 <span class="src">平台后台（退前）</span> · 品牌 × 日</span><span>数据截至 <b>${esc(c.src.cutoff)}</b></span><span>采集 ${esc(c.src.collected_at)} · 北京时间</span><span>当前统计 <b>${pfPeriodLabel(range)}</b></span><span>${pfCoverageText(sel)}${old?' · 同比 '+pfPeriodLabel(old.range):' · 同比不可比（覆盖不足或天数不同）'}</span>`;
}
function pfDayRows(c,sel,brand=null) {
  return [...sel.days].reverse().flatMap(day=>sel.coverage.map(x=>{
    const found=x.available.has(day), value=sel.byDay.get(`${day}|${x.pi}`);
    // 品牌未进榜与来源缺日均不能解释为真实销售额为零。
    return {day,p:x.p,g:found&&value?value[0]:null,q:found&&value&&x.pi===0?value[1]:null,
      state:!found?'来源缺日':!value?'未进榜或无记录':'已采集榜单'};
  }));
}
function pfDailyTable(c,sel,brand=null) {
  const rows=pfDayRows(c,sel,brand);
  return tbl('pf_days','逐日明细',pfPeriodLabel(sel.range)+' · 与当前筛选一致，金额单位：元',[
    {h:'日期',l:1,html:r=>r.day,v:r=>r.day},
    {h:'平台',l:1,html:r=>esc(r.p),v:r=>r.p},
    {h:'GMV（退前）',html:r=>r.g===null?'—':r.g.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}),v:r=>r.g===null?null:Math.round(r.g*100)/100},
    {h:'数据状态',l:1,html:r=>r.state,v:r=>r.state}
  ],rows,{period:pfPeriodLabel(sel.range)+'_'+sel.coverage.map(x=>x.p).join('-')+(brand===null?'':'_'+c.ind.brands[brand]),note:'空白金额表示来源缺日或无榜单记录；不补零。抖音未提供真实销量。'});
}
function pfBrandTable(c,sel,old) {
  const ranked=[...sel.byBrand].filter(([b])=>b!==c.ind.unknown).sort((a,b)=>b[1][0]-a[1][0]);
  const visible=S.pfAllBrands?ranked:ranked.filter(([b])=>c.ind.focus.includes(c.ind.brands[b]));
  const rows=visible.map(([b,v])=>({b,g:v[0],rank:ranked.findIndex(x=>x[0]===b)+1,prev:old?.byBrand.get(b)?.[0]??null}));
  return tbl('pf_brands','品牌比较',pfPeriodLabel(sel.range)+' · '+(S.pfAllBrands?'全部已采集品牌':'核心竞品'),[
    {h:'排名',html:r=>r.rank,v:r=>r.rank},
    {h:'品牌',l:1,html:r=>`<button class="brand-link" type="button" data-pf-brand="${r.b}">${esc(c.ind.brands[r.b])}</button>`,v:r=>c.ind.brands[r.b]},
    {h:'GMV（退前）',html:r=>money(r.g),v:r=>Math.round(r.g*100)/100},
    {h:'金额占比',html:r=>pct(div(r.g,sel.total[0])),v:r=>p2(div(r.g,sel.total[0])),xh:'金额占比(%)'},
    {h:'同比',html:r=>r.prev===null?'—':delta(yoy(r.g,r.prev)),v:r=>r.prev===null?null:p2(yoy(r.g,r.prev)),xh:'同比(%)'}
  ],rows,{period:pfPeriodLabel(sel.range)+'_'+sel.coverage.map(x=>x.p).join('-'),tools:`<button type="button" data-pf-all="1" class="xbtn">${S.pfAllBrands?'只看核心竞品':'查看全部品牌'}</button>`,note:'排名按当前日期与所选平台的已采集品牌金额计算。占比分母包含天猫推算的榜单外金额；不能视为完整行业份额。点品牌可进入日度深挖。'});
}
function vPfDaily(c) {
  const all=pfSelection(c), ranked=[...all.byBrand].filter(([b])=>b!==c.ind.unknown).sort((a,b)=>b[1][0]-a[1][0]);
  let brand=null, heading='';
  if(S.view==='price') return naCard('平台后台没有价格带数据','日度来源为品牌榜单，价格带分析请切换久谦。');
  if(S.view==='brand') {
    const options=ranked.map(([b])=>b);
    let id=c.ind.brands.indexOf(S.brand);
    if(id<0) id=options[0]??null;
    if(id!==null&&!options.includes(id))options.unshift(id);
    brand=id; if(id!==null) S.brand=c.ind.brands[id];
    heading=`<div class="ctl"><label for="pfBrandSel">查看品牌</label><select id="pfBrandSel" aria-label="日度品牌">${options.map(b=>`<option value="${b}" ${b===brand?'selected':''}>${esc(c.ind.brands[b])}</option>`).join('')}</select><a href="#compete">返回品牌比较</a></div>`;
  }
  const sel=brand===null?all:pfSelection(c,pfRange(),brand), old=pfComparison(c,sel,brand);
  const scope=brand===null?'平台后台':c.ind.brands[brand];
  const coverage=pfCoverageText(sel);
  if(!all.any) return heading+`<div class="empty"><h3>所选日期暂无平台数据</h3><p>${pfPeriodLabel(sel.range)}；${coverage}。当前已更新至 ${esc(c.src.cutoff)}，可修改日期查看已采集数据。</p></div>`;
  if(brand!==null&&!sel.byBrand.has(brand))return heading+`<div class="empty"><h3>所选品牌暂无榜单记录</h3><p>${esc(scope)} · ${pfPeriodLabel(sel.range)}。没有记录不能解释为实际销售额为零，可更改日期或平台继续查看。</p></div>`;
  const metric=(name,value,sub)=>`<div class="kpi"><div class="k">${name}</div><div class="v">${value}</div><div class="d">${sub}</div></div>`;
  const kpis=metric(`${esc(scope)} GMV（退前）`,money(sel.total[0]),old?`同比 ${delta(yoy(sel.total[0],old.total[0]))}`:'同比 — · 同期覆盖不足')+
    sel.coverage.map(x=>{const g=sel.sums.get(x.pi)?.[0];return metric(`${x.p} GMV（退前）`,g===undefined?'—':money(g),`${sel.days.length-x.missing.length}/${sel.days.length} 天有数据`);}).join('')+
    (brand===null?metric('第一品牌',ranked.length?esc(c.ind.brands[ranked[0][0]]):'—',ranked.length?'金额占比 '+pct(ranked[0][1][0]/sel.total[0]):'无记录'):metric('金额占比',pct(div(sel.total[0],all.total[0])),'当前日期与所选平台'));
  const warn=sel.complete?'':'<p class="pf-alert" role="status">所选范围存在缺日，金额仅累计已采集日期，不代表完整时段；同比不计算。</p>';
  const chart=`<section class="mod"><div class="mh"><h2>日度销售趋势</h2><span class="cs">${pfPeriodLabel(sel.range)} · 断点表示无记录</span></div><div class="card"><div id="pfDailyLegend"></div><div class="chart" id="pfDailyChart"></div><p class="note">悬停查看金额；触屏与键盘用户可在下方逐日明细查看同一组数据。</p></div></section>`;
  return heading+`<p class="concl"><span>${esc(scope)} · ${pfPeriodLabel(sel.range)} · ${coverage}</span></p>`+warn+`<div class="kpis pf-kpis">${kpis}</div>`+
    (S.view==='compete'?pfBrandTable(c,all,pfComparison(c,all))+chart:chart+(brand===null?pfBrandTable(c,all,pfComparison(c,all)):''))+
    `<section class="mod pf-detail">${pfDailyTable(c,sel,brand)}</section>`;
}
function drawPfDaily(c) {
  const box=document.getElementById('pfDailyChart');if(!box)return;
  const brand=S.view==='brand'?c.ind.brands.indexOf(S.brand):null,sel=pfSelection(c,pfRange(),brand);
  const series=sel.coverage.map(x=>({name:x.p,color:PLAT_COL[x.p],values:sel.days.map(d=>x.available.has(d)?sel.byDay.get(`${d}|${x.pi}`)?.[0]??null:null)}));
  document.getElementById('pfDailyLegend').innerHTML=legend(series.map(x=>[x.name,x.color]));
  lineChart(box,{labels:sel.days,series,fmt:money,height:240});
  box.querySelector('svg')?.setAttribute('aria-label','所选日期各平台 GMV（退前）日度趋势');
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button');if(!button)return;const d=button.dataset;
  if(d.pfGrain) S.pfGrain=d.pfGrain;
  else if(d.pfPreset) { const r=pfRange();S.pfPreset=d.pfPreset;S.pfStart=r.start;S.pfEnd=r.end; }
  else if(d.pfAll) S.pfAllBrands=!S.pfAllBrands;
  else if(d.pfBrand!==undefined) { S.brand=ctx().ind.brands[+d.pfBrand];S.view='brand';location.hash='brand'; }
  else return;
  render();
});
document.addEventListener('change',e=>{
  const id=e.target.id;
  if(id==='pfBrandSel') { S.brand=ctx().ind.brands[+e.target.value];render();return; }
  if(!['dayStart','dayEnd'].includes(id))return;
  const start=document.getElementById('dayStart').value,end=document.getElementById('dayEnd').value;
  const error=document.getElementById('dayError');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end||end>pfYesterday()||start<'2023-01-01') {
    error.textContent='请选择有效日期：开始日期不晚于结束日期，结束日期最晚为昨日。';error.hidden=false;return;
  }
  error.hidden=true;S.pfPreset='custom';S.pfStart=start;S.pfEnd=end;render();
});
