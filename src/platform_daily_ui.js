/* 日常监测 · 平台退前 V6.2：智能默认对比期、统一可比性计算引擎、Ulike 6格经营态势条、归因式竞争简报、标杆差距与4类竞品异动（含新品线索）、可排序/星标/冻结列品牌竞争榜（支持返回简表）及 Ulike+4竞品交互走势。 */
function pfDayMode(c) { return c.srcKey === 'pf' && D.daily?.pf && S.pfGrain !== 'month'; }
function pfShift(day, n) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
function pfYesterday() {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const get = t => parts.find(p=>p.type===t).value;
  return pfShift(`${get('year')}-${get('month')}-${get('day')}`,-1);
}
function pfDates(a,b) { const out=[]; for(let d=a;d<=b;d=pfShift(d,1)) out.push(d); return out; }
function pfInitialPreset() {
  const cutoff=D.sources?.pf?.cutoff;
  return cutoff && cutoff<pfYesterday() ? 'latest' : 'yesterday';
}
function pfRange() {
  const y=pfYesterday(), preset=S.pfPreset || pfInitialPreset();
  if(preset==='latest') {
    const day=D.sources.pf.cutoff;
    return {start:day,end:day};
  }
  if(preset==='custom') return {start:S.pfStart || y,end:S.pfEnd || y};
  if(preset==='week') {
    const dt=new Date(y+'T00:00:00Z'), wd=(dt.getUTCDay()+6)%7;
    return {start:pfShift(y,-wd),end:y};
  }
  if(preset==='month') return {start:y.slice(0,8)+'01',end:y};
  return {start:pfShift(y,preset==='7'?-6:preset==='14'?-13:preset==='30'?-29:0),end:y};
}
function pfPrior(day) {
  const [y,m,d]=day.split('-').map(Number), end=new Date(Date.UTC(y-1,m,0)).getUTCDate();
  return `${y-1}-${String(m).padStart(2,'0')}-${String(Math.min(d,end)).padStart(2,'0')}`;
}
function pfCmpRange(range) {
  const mode=S.pfCmpMode||'yoy';
  if(mode==='custom'&&S.pfCmpStart&&S.pfCmpEnd) return {start:S.pfCmpStart,end:S.pfCmpEnd};
  if(mode==='prev') {
    const n=pfDates(range.start,range.end).length;
    return {start:pfShift(range.start,-n),end:pfShift(range.start,-1)};
  }
  return {start:pfPrior(range.start),end:pfPrior(range.end)};
}
/* V6.2 智能对比期：用户未手动锁定时，若去年同期缺数（如抖音2026-01-31开录），自动回退为「上个周期」避免首屏满屏“—” */
function pfEnsureCmpMode(c, range) {
  if(!pfDayMode(c) || S.pfCmpUserSet) return;
  const yoyR={start:pfPrior(range.start),end:pfPrior(range.end)};
  const yoyOld=pfSelection(c,yoyR);
  if(yoyOld.complete) {
    S.pfCmpMode='yoy'; S.pfAutoFallbackPrev=false;
  } else {
    S.pfCmpMode='prev'; S.pfAutoFallbackPrev=true;
  }
}
function pfCmpLabel(cmpR) {
  const m=S.pfCmpMode==='prev'?'上个周期':S.pfCmpMode==='custom'?'自定义对比':'去年同期';
  return `${m} ${pfPeriodLabel(cmpR)}`;
}
function pfSelection(c,range=pfRange(),brand=null) {
  const source=D.daily.pf, days=pfDates(range.start,range.end), wanted=new Set(days);
  const coverage=c.src.plats.map((p,pi)=>({p,pi,available:new Set(c.src.coverage[p]?.dates || [])})).filter(x=>c.pIdx.has(x.pi));
  const sums=new Map(), byBrand=new Map(), byDay=new Map(), byBrandPlat=new Map();
  for(const r of source.cube) {
    const day=source.days[r[0]];
    if(!wanted.has(day)||!c.pIdx.has(r[1])||(brand!==null&&r[3]!==brand)) continue;
    const add=(map,key)=>{const v=map.get(key)||[0,0];v[0]+=r[5];v[1]+=r[6];map.set(key,v);};
    add(sums,r[1]);add(byBrand,r[3]);add(byDay,`${day}|${r[1]}`);add(byBrandPlat,`${r[3]}|${r[1]}`);
  }
  const missing=coverage.map(x=>({...x,missing:days.filter(d=>!x.available.has(d))}));
  return {range,days,coverage:missing,sums,byBrand,byDay,byBrandPlat,total:tot(sums),
    any:missing.some(x=>x.missing.length<days.length),complete:missing.every(x=>!x.missing.length)};
}
function pfComparison(c,sel,brand=null) {
  const prior={start:pfPrior(sel.range.start),end:pfPrior(sel.range.end)};
  const old=pfSelection(c,prior,brand);
  return sel.complete && old.complete && sel.days.length===old.days.length && (brand===null || (sel.byBrand.has(brand)&&old.byBrand.has(brand))) ? old : null;
}
/* 统一可比性计算引擎（图2核心修复）：页面、异动、跨平台表、Excel 导出全部共用同一套覆盖校验，绝不把缺失视为 0 */
function pfSafeCmp(c,sel,brand=null) {
  const cmpR=pfCmpRange(sel.range), old=pfSelection(c,cmpR,brand);
  const equalDays=sel.days.length===old.days.length;
  const platOk=pi=>{
    const a=sel.coverage.find(x=>x.pi===pi), b=old.coverage.find(x=>x.pi===pi);
    return !!(equalDays && a && b && !a.missing.length && !b.missing.length);
  };
  const missingPlats=old.coverage.filter(x=>x.missing.length>0).map(x=>x.p);
  const allOk=equalDays && sel.complete && old.complete;
  return {cmpR, old, equalDays, allOk, platOk, missingPlats};
}
function pfSafeYoy(cur,old,ok) { return ok && old>0 ? yoy(cur,old) : null; }
function pfSafeDpp(curG,curTot,oldG,oldTot,ok) { return ok && curTot>0 && oldTot>0 ? (curG/curTot - oldG/oldTot) : null; }
function pfPeriodLabel(range) { return range.start===range.end ? range.start : `${range.start} 至 ${range.end}`; }
function pfCoverageText(sel) { return sel.coverage.map(x=>`${x.p} ${sel.days.length-x.missing.length}/${sel.days.length} 天`).join('；'); }

/* 星标关注品牌持久化 */
const PF_STARS = (() => {
  try { const a=JSON.parse(localStorage.getItem('ind_board_stars')||'null'); if(Array.isArray(a)&&a.length) return new Set(a); } catch(e){}
  return new Set(['徕芬','戴森','松下','追觅','Ulike']);
})();
function pfSaveStars() { try { localStorage.setItem('ind_board_stars', JSON.stringify([...PF_STARS])); } catch(e){} }

function pfDailyBar(c) {
  const errEl=document.getElementById('dayError'); if(errEl) errEl.hidden=true;
  const daily=pfDayMode(c), available=c.srcKey==='pf'&&!!D.daily?.pf;
  document.getElementById('fGrain').hidden=!available;
  document.getElementById('grainSeg').innerHTML=[['day','按日'],['month','按月']].map(([key,name])=>`<button type="button" data-pf-grain="${key}" aria-pressed="${daily===(key==='day')}">${name}</button>`).join('');
  document.getElementById('fMonthMode').hidden=daily;
  document.getElementById('fMonths').hidden=daily;
  document.getElementById('fDates').hidden=!daily;
  if(c.srcKey==='pf') {
    const mode=c.pIdx.size===c.src.plats.length?'all':c.pIdx.has(0)?'tm':'dy';
    document.getElementById('platChips').innerHTML=`<div class="seg" role="group" aria-label="平台筛选">${[['all','全部'],['tm','仅天猫'],['dy','仅抖音']].map(([k,n])=>`<button type="button" data-pf-plat="${k}" aria-pressed="${mode===k}">${n}</button>`).join('')}</div>`;
  }
  if(!daily) {
    if(available) document.getElementById('modeSeg').innerHTML=[['mat','近12个月'],['m','单月'],['custom','自定义月份']].map(([key,name])=>`<button type="button" data-mode="${key}" aria-pressed="${S.mode===key}">${name}</button>`).join('');
    return;
  }
  const range=pfRange(), preset=S.pfPreset||pfInitialPreset();
  pfEnsureCmpMode(c,range);
  const cmpR=pfCmpRange(range), cmpMode=S.pfCmpMode||'yoy';
  const sel=pfSelection(c,range);
  const ps=document.getElementById('presetSel');
  const delayed=c.src.cutoff<pfYesterday();
  const presets=[['yesterday','昨日'],['7','近7日'],['14','近14日'],['30','近30日'],['week','本周'],['month','本月'],['custom','自定义']];
  if(delayed) presets.unshift(['latest','最新可用日']);
  if(ps) ps.innerHTML=presets.map(([k,n])=>`<option value="${k}" ${preset===k?'selected':''}>${n}</option>`).join('');
  for(const [id,value] of [['dayStart',range.start],['dayEnd',range.end]]) {
    const input=document.getElementById(id); if(input){ input.value=value; input.max=pfYesterday(); }
  }
  const cp=document.getElementById('cmpPresetSel');
  if(cp) cp.innerHTML=[['yoy','去年同期'],['prev','上个周期'],['custom','自定义']].map(([k,n])=>`<option value="${k}" ${cmpMode===k?'selected':''}>${n}</option>`).join('');
  for(const [id,value] of [['cmpStart',cmpR.start],['cmpEnd',cmpR.end]]) {
    const input=document.getElementById(id); if(input){ input.value=value; input.max=pfYesterday(); }
  }
  const warn=document.getElementById('cmpDayWarn');
  if(warn) {
    const d1=pfDates(range.start,range.end).length, d2=pfDates(cmpR.start,cmpR.end).length;
    warn.hidden=d1===d2; if(d1!==d2) warn.textContent=`天数不等（${d1}天 vs ${d2}天）`;
  }
  document.getElementById('range').innerHTML=`<span>数据源 <span class="src">日常监测 · 平台退前</span></span><span>截至 <b>${esc(c.src.cutoff)}</b></span><span>选择 <b>${pfPeriodLabel(range)}</b></span><span>对比 <b>${pfCmpLabel(cmpR)}</b></span><span>${pfCoverageText(sel)}</span>`;
  if(delayed) document.getElementById('range').insertAdjacentHTML('beforeend',`<span class="src">昨日（${pfYesterday()}）数据待更新</span>`);
}

function pfDayRows(c,sel,brand=null) {
  return [...sel.days].reverse().flatMap(day=>sel.coverage.map(x=>{
    const found=x.available.has(day), value=sel.byDay.get(`${day}|${x.pi}`);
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
function pfGmvBar(value,max){
  const width=max>0?Math.max(0,Math.min(100,value/max*100)):0;
  return `<span class="pf-gmv-bar" title="条长相对当前榜单最高 GMV"><span class="pf-gmv-fill" style="width:${width.toFixed(2)}%" aria-hidden="true"></span><span>${money(value)}</span></span>`;
}
function pfProductThumb(pi,row){
  const url=D.pf_products?.images?.[pi+'|'+row.id];
  return `<button class="pf-product-thumb" type="button" data-pf-product="${encodeURIComponent(pi+'|'+row.id)}" aria-label="查看${esc(row.t||row.id)}趋势">${url?`<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:'<span>暂无</span>'}</button>`;
}
function pfLimitControl(id,label,value) {
  return `<select id="${id}" class="pf-rank-limit" aria-label="${label}">${[[20,'TOP20'],[50,'TOP50'],['all','全部']].map(([v,t])=>`<option value="${v}" ${String(value)===String(v)?'selected':''}>${t}</option>`).join('')}</select>`;
}
function pfViewRange(c) {
  if(pfDayMode(c))return pfRange();
  const p=lastP(c),month=c.months[p.e];
  const end=pfShift(month==='9999-12'?'9999-12-31':new Date(Date.UTC(+month.slice(0,4),+month.slice(5),1)).toISOString().slice(0,10),-1);
  return {start:c.months[p.s]+'-01',end:end<c.src.cutoff?end:c.src.cutoff};
}

const PF_PRODUCT_CACHE=new Map();
function pfProductMonths(range) {
  return Object.entries(D.pf_products?.months||{}).filter(([m])=>m>=range.start.slice(0,7)&&m<=range.end.slice(0,7));
}
function pfProductRank(chunks,range,platform,brand=null,series=null) {
  const sums=new Map();
  for(const chunk of chunks)for(const row of chunk.cube) {
    const day=chunk.days[row[0]],item=chunk.items[row[1]];
    if(day<range.start||day>range.end||item.p!==platform||row[2]===null)continue;
    const current=sums.get(item.id)||{...item,g:0,last:'',days:0};
    current.g+=row[2];current.days++;
    if(day>=current.last){current.b=item.b;current.t=item.t;current.s=item.s||'未归类';current.sc=item.sc||'未归类';current.url=item.url||'';current.last=day;}
    sums.set(item.id,current);
  }
  const ranked=[...sums.values()].sort((a,b)=>b.g-a.g||a.id.localeCompare(b.id)).map((r,i)=>({...r,rank:i+1}));
  return {all:ranked,rows:ranked.filter(r=>(brand===null||r.b===brand)&&(series===null||pfSeriesKey(r.b,r.s)===series))};
}
function pfMergedProducts(chunks,range,platforms,brand=null,series=null) {
  const list=[];
  for(const pi of platforms) pfProductRank(chunks,range,pi,brand,series).rows.forEach(r=>list.push({...r,pi}));
  return list.sort((a,b)=>b.g-a.g).map((r,i)=>({...r,rank:i+1}));
}
function pfLoadProducts(c) {
  if(c.srcKey!=='pf'||!D.pf_products)return;
  const missing=pfProductMonths(pfViewRange(c)).filter(([,m])=>!PF_PRODUCT_CACHE.has(m.path));
  if(!missing.length)return;
  for(const [,m]of missing)PF_PRODUCT_CACHE.set(m.path,{loading:true});
  const queue=[...missing];
  const worker=async()=>{while(queue.length){const [,m]=queue.shift();try{
    const response=await fetch(m.path);if(!response.ok)throw Error('HTTP '+response.status);
    const data=await response.json();if(data.version!==1||!Array.isArray(data.cube)||!Array.isArray(data.items))throw Error('商品数据格式异常');
    PF_PRODUCT_CACHE.set(m.path,{data});
  }catch(error){PF_PRODUCT_CACHE.set(m.path,{error:String(error)});}}};
  Promise.all(Array.from({length:Math.min(3,queue.length)},worker)).then(()=>{
    const active=ctx(); if(active.srcKey==='pf') render();
  });
}
function pfSeriesKey(brand,series){return JSON.stringify([brand,series]);}
function pfLoadedProducts(range){
  const entries=pfProductMonths(range).map(([,m])=>PF_PRODUCT_CACHE.get(m.path));
  return {chunks:entries.filter(x=>x?.data).map(x=>x.data),loading:entries.some(x=>!x?.data&&!x?.error),error:entries.some(x=>x?.error)};
}
function pfTopBrandNames(c,sel){return [...sel.byBrand].filter(([b])=>b!==c.ind.unknown).sort((a,b)=>b[1][0]-a[1][0]).slice(0,20).map(([b])=>c.ind.brands[b]);}
function pfSeriesRank(chunks,range,platforms,eligible,brand=null){
  const allowed=new Set(eligible),sums=new Map();let total=0,classified=0;
  for(const chunk of chunks)for(const row of chunk.cube){
    const day=chunk.days[row[0]],item=chunk.items[row[1]];
    if(day<range.start||day>range.end||!platforms.has(item.p)||!allowed.has(item.b))continue;
    total+=row[2];if(!item.s||item.s==='未归类')continue;classified+=row[2];
    const key=pfSeriesKey(item.b,item.s),value=sums.get(key)||{key,b:item.b,s:item.s,g:0,items:new Set()};
    value.g+=row[2];value.items.add(item.p+'|'+item.id);sums.set(key,value);
  }
  const all=[...sums.values()].sort((a,b)=>b.g-a.g||a.key.localeCompare(b.key)).map((r,i)=>({...r,rank:i+1}));
  return {all,rows:brand===null?all:all.filter(r=>r.b===brand),total,classified};
}
function pfTrendData(c,kind,target,range,chunks,monthly){
  const days=pfDates(range.start,range.end),labels=[...new Set(days.map(d=>monthly?d.slice(0,7):d))],sums=new Map(),market=new Map();
  const add=(map,k,v)=>map.set(k,(map.get(k)||0)+v),platforms=kind==='product'&&target?[target.p]:[...c.pIdx];
  const wanted=new Set(days),source=D.daily.pf;
  for(const r of source.cube){const day=source.days[r[0]];if(!wanted.has(day)||!platforms.includes(r[1]))continue;const key=(monthly?day.slice(0,7):day)+'|'+r[1];add(market,key,r[5]);if(kind==='platform'||kind==='brand'&&target&&c.ind.brands[r[3]]===target.b)add(sums,key,r[5]);}
  if(!['brand','platform'].includes(kind)&&target)for(const chunk of chunks)for(const r of chunk.cube){
    const day=chunk.days[r[0]],item=chunk.items[r[1]];if(!wanted.has(day)||!platforms.includes(item.p))continue;
    const match=kind==='product'?item.p===target.p&&item.id===target.id:item.b===target.b&&item.s===target.s;
    if(match)add(sums,(monthly?day.slice(0,7):day)+'|'+item.p,r[2]);
  }
  const grouped=new Map(labels.map(lb=>[lb,days.filter(d=>(monthly?d.slice(0,7):d)===lb)]));
  const series=platforms.map(pi=>{
    const p=c.src.plats[pi],coverage=['brand','platform'].includes(kind)?c.src.coverage[p]:D.pf_products?.platforms[p],known=new Set(coverage?.dates||[]),missing=new Set(coverage?.missing_gmv_dates||[]);
    return {name:p,color:PLAT_COL[p],values:labels.map(lb=>{
      const key=lb+'|'+pi,g=sums.get(key);if(!target||g===undefined||grouped.get(lb).some(d=>!known.has(d)||missing.has(d)))return null;
      if(S.pfTrendMetric==='share'){
        const comparison=kind==='platform'?platforms:[pi];
        if(comparison.some(pj=>{const valid=new Set(c.src.coverage[c.src.plats[pj]]?.dates||[]);return grouped.get(lb).some(d=>!valid.has(d));}))return null;
        const denominator=kind==='platform'?comparison.reduce((n,pj)=>n+(market.get(lb+'|'+pj)||0),0):market.get(key);
        return denominator?g/denominator:null;
      }return g;
    })};
  });
  return {labels,series};
}

function pfChartRange(range,monthly) {
  if(!monthly && range.start===range.end) return {start:pfShift(range.end,-6),end:range.end,isPulse:true};
  return {...range,isPulse:false};
}
function pfChartTools() {
  const ct=S.pfChartType||'stack';
  return `<div class="pf-chart-tools"><div class="seg" role="group" aria-label="图形类型">${[['stack','堆积柱'],['line','折线']].map(([k,n])=>`<button type="button" data-pf-chart-type="${k}" aria-pressed="${ct===k}">${n}</button>`).join('')}</div><button class="xbtn" type="button" data-pf-show-values aria-pressed="${!!S.pfShowValues}">显示数值</button></div>`;
}
function pfDrawSingleChart(boxId,c,kind,target,range,monthly,height=225) {
  const box=document.getElementById(boxId); if(!box) return;
  const cr=pfChartRange(range,monthly), chunks=pfLoadedProducts(cr).chunks;
  const data=pfTrendData(c,kind,target,cr,chunks,monthly);
  const labels=data.labels.map((d,i)=>monthly?d:(d.slice(5)+(cr.isPulse&&i===data.labels.length-1?'★':'')));
  const ct=S.pfChartType||'stack';
  if(ct==='stack' || cr.isPulse) stackedBars(box,{labels,series:data.series,height,fmt:money,share:true,missingAsGap:false,showValues:!!S.pfShowValues,top:S.pfShowValues?money:null,tipHead:i=>data.labels[i]});
  else lineChart(box,{labels,series:data.series,height,fmt:money,showValues:!!S.pfShowValues});
}

/* V6.1 多线竞争走势图（Ulike + 最多 4 个竞品同图对比，支持榜单份额 / 排名倒序 / GMV；未进榜留空不补 0.0%） */
const PF_PEER_COLS=['var(--s1)','var(--s3)','var(--s4)','var(--s7)'];
function pfGetPeers(fallbackName) {
  if(!Array.isArray(S.pfPeerBrands)) S.pfPeerBrands=fallbackName?[fallbackName]:[];
  S.pfPeerBrands=S.pfPeerBrands.filter(n=>n&&!isOwnBrand(n)).slice(0,4);
  if(!S.pfPeerBrands.length && fallbackName && !isOwnBrand(fallbackName)) S.pfPeerBrands=[fallbackName];
  return S.pfPeerBrands;
}
function pfTogglePeer(name) {
  if(!name||isOwnBrand(name)) return;
  const list=pfGetPeers();
  const idx=list.indexOf(name);
  if(idx>=0) { if(list.length>1) list.splice(idx,1); }
  else {
    if(list.length>=4){ const dropped=list.shift(); toast(`最多同时对比 4 个竞品 + Ulike，已替换 ${dropped}`); }
    list.push(name);
  }
  S.pfPeerBrands=list;
}
/* V6.2 竞争走势时间窗：所选时段 ≥14 天时跟随全局筛选范围，不足 14 天时自动展示近 14 日日度追踪 */
function pfDualDays(range) {
  const selDays=pfDates(range.start,range.end);
  if(selDays.length>=14) return selDays;
  return pfDates(pfShift(range.end,-13),range.end);
}
function pfDrawDualCompare(boxId,c,ownId,peerNames,range) {
  const box=document.getElementById(boxId); if(!box) return;
  const days=pfDualDays(range), source=D.daily.pf, wanted=new Set(days);
  const byDayTot=new Map(), byDayBrands=new Map();
  for(const r of source.cube) {
    const d=source.days[r[0]]; if(!wanted.has(d)||!c.pIdx.has(r[1])) continue;
    byDayTot.set(d,(byDayTot.get(d)||0)+r[5]);
    if(r[3]!==c.ind.unknown){
      let m=byDayBrands.get(d); if(!m){m=new Map();byDayBrands.set(d,m);}
      m.set(r[3],(m.get(r[3])||0)+r[5]);
    }
  }
  const metric=S.pfDualMetric||'share';
  const valOf=(d,bid)=>{
    const m=byDayBrands.get(d), t=byDayTot.get(d)||0; if(!m||!t||bid==null||bid<0) return null;
    const g=m.get(bid); if(!(g>0)) return null; // 未进榜或无记录留空，不补 0.0%
    if(metric==='gmv') return g;
    if(metric==='share') return g/t;
    const sorted=[...m].filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]);
    const idx=sorted.findIndex(x=>x[0]===bid);
    return idx>=0?idx+1:null;
  };
  const labels=days.map(d=>d.slice(5));
  const series=[];
  peerNames.forEach((nm,idx)=>{
    const bid=c.ind.brands.indexOf(nm);
    if(bid>=0) series.push({name:nm,color:PF_PEER_COLS[idx%PF_PEER_COLS.length],bold:false,values:days.map(d=>valOf(d,bid))});
  });
  if(ownId!=null&&ownId>=0) series.push({name:'Ulike',color:'var(--own)',bold:true,values:days.map(d=>valOf(d,ownId))});

  const w=Math.max(360,box.clientWidth||460), h=295, pad={l:46,r:16,t:18,b:24};
  const iw=w-pad.l-pad.r, ih=h-pad.t-pad.b;
  const allV=series.flatMap(s=>s.values).filter(v=>v!=null);
  if(!allV.length){ box.innerHTML=`<p class="note">近 ${days.length} 日暂无可绘制的对比走势。</p>`; return; }
  const ymax=metric==='rank'?Math.max(12,Math.max(...allV)+2):niceMax(Math.max(...allV,metric==='share'?0.02:10000)*1.15);
  const X=i=>pad.l+(days.length===1?iw/2:i/(days.length-1)*iw);
  const Y=v=>metric==='rank'?pad.t+((v-1)/(ymax-1))*ih:pad.t+ih-(v/ymax)*ih;
  const fmt=v=>metric==='share'?pct(v,1):metric==='rank'?'#'+Math.round(v):money(v);
  let svg=`<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">`;
  for(let k=0;k<=4;k++){
    const v=metric==='rank'?Math.round(1+(ymax-1)*k/4):ymax*k/4, y=Y(v);
    svg+=`<line x1="${pad.l}" x2="${w-pad.r}" y1="${y}" y2="${y}" stroke="${k?'var(--grid)':'var(--axis)'}" stroke-dasharray="${k?'3 3':''}"/>`;
    svg+=`<text x="${pad.l-6}" y="${y+4}" text-anchor="end" fill="var(--muted)" font-size="10.5" font-family="var(--mono)">${fmt(v)}</text>`;
  }
  svg+=`<line class="pf-xhair" x1="0" x2="0" y1="${pad.t}" y2="${h-pad.b}" stroke="var(--axis)" stroke-width="1.2" stroke-dasharray="3 3" style="display:none"/>`;
  const usedRects=[];
  const dense=days.length>20;
  series.forEach(s=>{
    let dStr='';
    s.values.forEach((v,i)=>{ if(v!=null) dStr+=(dStr&&s.values[i-1]!=null?'L':'M')+`${X(i).toFixed(1)},${Y(v).toFixed(1)} `; });
    if(dStr) svg+=`<path d="${dStr}" fill="none" stroke="${s.color}" stroke-width="${s.bold?2.8:2}" stroke-linejoin="round"/>`;
    s.values.forEach((v,i)=>{
      if(v==null) return;
      svg+=`<circle cx="${X(i)}" cy="${Y(v)}" r="${dense?(s.bold?2.8:2.2):(s.bold?3.6:3)}" fill="${s.color}" stroke="var(--surface)" stroke-width="1.3"/>`;
      if((S.pfShowValues && (!dense || i%Math.ceil(days.length/10)===0)) || i===s.values.length-1){
        const lb=fmt(v), lw=lb.length*6+6, cx=X(i);
        for(const dy of (s.bold?[14,-8]:[-8,14])){
          const cy=Y(v)+dy, rc={l:cx-lw/2,r:cx+lw/2,t:cy-10,b:cy+2};
          if(cy<12||cy>h-pad.b-2||usedRects.some(a=>rc.l<a.r&&rc.r>a.l&&rc.t<a.b&&rc.b>a.t)) continue;
          usedRects.push(rc);
          svg+=`<text x="${cx}" y="${cy}" text-anchor="middle" fill="${s.color}" font-size="10" font-weight="${s.bold?700:600}" font-family="var(--mono)">${lb}</text>`;
          break;
        }
      }
    });
  });
  const step=Math.max(1,Math.ceil(labels.length/6));
  labels.forEach((lb,i)=>{ if(i%step===0||i===labels.length-1) svg+=`<text x="${X(i)}" y="${h-5}" text-anchor="middle" fill="var(--muted)" font-size="10.5" font-family="var(--mono)">${lb}</text>`; });
  const colW=days.length>1?iw/(days.length-1):iw;
  days.forEach((d,i)=>{
    const x0=Math.max(pad.l,X(i)-colW/2), x1=Math.min(w-pad.r,X(i)+colW/2);
    svg+=`<rect class="pf-hit" data-i="${i}" x="${x0.toFixed(1)}" y="${pad.t}" width="${Math.max(4,x1-x0).toFixed(1)}" height="${ih}" fill="transparent" style="cursor:crosshair"/>`;
  });
  box.innerHTML=svg+'</svg>';
  const svgEl=box.querySelector('svg'), xhair=box.querySelector('.pf-xhair');
  const mLabel=metric==='share'?'榜单份额':metric==='rank'?'行业排名':'退前 GMV';
  if(svgEl && xhair) {
    svgEl.addEventListener('mousemove',ev=>{
      const hit=ev.target.closest?.('.pf-hit'); if(!hit) return;
      const i=+hit.dataset.i, x=X(i);
      xhair.setAttribute('x1',x); xhair.setAttribute('x2',x); xhair.style.display='';
      const ordered=[...series].sort((a,b)=>(b.bold?1:0)-(a.bold?1:0));
      const rows=ordered.map(s=>{
        const v=s.values[i];
        return [s.bold?'Ulike（自有）':s.name, v==null?'未进榜':fmt(v), s.color];
      });
      showTT(ev,`${days[i]} · ${mLabel}`,rows);
    });
    svgEl.addEventListener('mouseleave',()=>{ xhair.style.display='none'; hideTT(); });
  }
}

/* 构建全平台品牌汇总对象（统一走 pfSafeCmp 可比性规则） */
function pfBuildBrandStats(c,range) {
  const allCtx={...c,pIdx:new Set([0,1])};
  const curAll=pfSelection(allCtx,range), safe=pfSafeCmp(allCtx,curAll);
  const oldAll=safe.old;
  const curSel=pfSelection(c,range), safeSel=pfSafeCmp(c,curSel);
  const totAll=curAll.total[0], totTm=(curAll.sums.get(0)||[0])[0], totDy=(curAll.sums.get(1)||[0])[0];
  const totAll0=oldAll.total[0], totTm0=(oldAll.sums.get(0)||[0])[0], totDy0=(oldAll.sums.get(1)||[0])[0];
  const tmOk=safe.platOk(0), dyOk=safe.platOk(1), allOk=safe.allOk;

  const ids=new Set([...curAll.byBrand.keys(),...oldAll.byBrand.keys()]);
  ids.delete(c.ind.unknown);
  const list=[...ids].map(b=>{
    const gAll=(curAll.byBrand.get(b)||[0])[0], tm=(curAll.byBrandPlat.get(b+'|0')||[0])[0], dy=(curAll.byBrandPlat.get(b+'|1')||[0])[0];
    const gAll0=(oldAll.byBrand.get(b)||[0])[0], tm0=(oldAll.byBrandPlat.get(b+'|0')||[0])[0], dy0=(oldAll.byBrandPlat.get(b+'|1')||[0])[0];
    const gActive=c.pIdx.size===2?gAll:c.pIdx.has(0)?tm:dy;
    const gActive0=c.pIdx.size===2?gAll0:c.pIdx.has(0)?tm0:dy0;
    return {b,name:c.ind.brands[b],gAll,tm,dy,gAll0,tm0,dy0,gActive,gActive0};
  }).filter(x=>x.gAll>0||x.gAll0>0);

  const rankBy=(arr,fn)=>{ const s=[...arr].filter(x=>fn(x)>0).sort((a,b)=>fn(b)-fn(a)); return new Map(s.map((x,i)=>[x.b,i+1])); };
  const rAll=rankBy(list,x=>x.gAll), rAll0=rankBy(list,x=>x.gAll0), rTm=rankBy(list,x=>x.tm), rTm0=rankBy(list,x=>x.tm0), rDy=rankBy(list,x=>x.dy), rDy0=rankBy(list,x=>x.dy0);
  list.forEach(x=>{
    x.rkAll=rAll.get(x.b)||null; x.rkAll0=allOk?(rAll0.get(x.b)||null):null;
    x.rkTm=rTm.get(x.b)||null; x.rkTm0=tmOk?(rTm0.get(x.b)||null):null;
    x.rkDy=rDy.get(x.b)||null; x.rkDy0=dyOk?(rDy0.get(x.b)||null):null;
  });
  const ranked=list.filter(x=>x.gActive>0).sort((a,b)=>b.gActive-a.gActive);
  return {list,ranked,curAll,oldAll,curSel,safe,safeSel,totAll,totTm,totDy,totAll0,totTm0,totDy0,tmOk,dyOk,allOk};
}

/* 跨平台排名市占总表（冻结左侧品牌列 + 统一可比性规则 + 默认 TOP10 高度 + 支持返回简表） */
function pfCrossMatrix(c,range,st,opts={}) {
  const showAll=c.pIdx.size===2, showTm=c.pIdx.has(0), showDy=c.pIdx.has(1);
  const limit=S.pfBrandLimit||20, visible=limit==='all'?st.ranked:st.ranked.slice(0,+limit);
  const own=st.ranked.find(x=>isOwnBrand(x.name)), ownIn=visible.some(x=>isOwnBrand(x.name));
  const selId=S.pfLinkedBrand!=null?S.pfLinkedBrand:(st.ranked[0]?.b??null);
  S.pfLinkedBrand=selId;

  const grpHead=`<tr class="grp-head"><th rowspan="2" class="l fix-l" style="min-width:130px;z-index:6">品牌（点行联动）</th>
    ${showAll?'<th colspan="5" class="g-all">全平台（天猫 + 抖音）</th>':''}
    ${showTm?'<th colspan="4" class="g-tm">天猫</th>':''}
    ${showDy?'<th colspan="4" class="g-dy">抖音</th>':''}</tr>
    <tr class="sub-head">
    ${showAll?'<th class="sep">排名</th><th>市占率</th><th>份额变动</th><th>GMV（退前）</th><th>较对比</th>':''}
    ${showTm?'<th class="sep">排名</th><th>市占率</th><th>GMV（退前）</th><th>较对比</th>':''}
    ${showDy?'<th class="sep">排名</th><th>市占率</th><th>GMV（退前）</th><th>较对比</th>':''}</tr>`;

  const totRow=`<tr class="total"><td class="l fix-l">行业 Total</td>
    ${showAll?`<td class="n sep">0</td><td class="n">100.0%</td><td class="n">—</td><td class="n">${money(st.totAll)}</td><td class="n">${delta(pfSafeYoy(st.totAll,st.totAll0,st.allOk))}</td>`:''}
    ${showTm?`<td class="n sep">0</td><td class="n">100.0%</td><td class="n">${money(st.totTm)}</td><td class="n">${delta(pfSafeYoy(st.totTm,st.totTm0,st.tmOk))}</td>`:''}
    ${showDy?`<td class="n sep">0</td><td class="n">100.0%</td><td class="n">${money(st.totDy)}</td><td class="n">${delta(pfSafeYoy(st.totDy,st.totDy0,st.dyOk))}</td>`:''}</tr>`;

  const rowHtml=r=>`<tr class="click ${isOwnBrand(r.name)?'own-row':''} ${r.b===selId?'sel':''}" data-pf-row-brand="${r.b}">
    <td class="l fix-l">${brandGoHtml(r.name)}</td>
    ${showAll?`<td class="n sep">${r.rkAll??'—'}</td><td class="n">${pct(div(r.gAll,st.totAll))}</td><td class="n">${delta(pfSafeDpp(r.gAll,st.totAll,r.gAll0,st.totAll0,st.allOk),'pp')}</td><td class="n"><b>${money(r.gAll)}</b></td><td class="n">${delta(pfSafeYoy(r.gAll,r.gAll0,st.allOk))}</td>`:''}
    ${showTm?`<td class="n sep">${r.rkTm??'—'}</td><td class="n">${pct(div(r.tm,st.totTm))}</td><td class="n">${money(r.tm)}</td><td class="n">${delta(pfSafeYoy(r.tm,r.tm0,st.tmOk))}</td>`:''}
    ${showDy?`<td class="n sep">${r.rkDy??'—'}</td><td class="n">${pct(div(r.dy,st.totDy))}</td><td class="n">${money(r.dy)}</td><td class="n">${delta(pfSafeYoy(r.dy,r.dy0,st.dyOk))}</td>`:''}</tr>`;

  EXP.pf_matrix={
    name:`吹风机_跨平台排名市占_${pfPeriodLabel(range)}`,
    header:['品牌','全平台排名','全平台市占(%)','全平台份额变动(pp)','全平台GMV(退前)','全平台较对比(%)','天猫排名','天猫市占(%)','天猫GMV(退前)','天猫较对比(%)','抖音排名','抖音市占(%)','抖音GMV(退前)','抖音较对比(%)'],
    rows:visible.map(r=>[r.name,r.rkAll,p2(div(r.gAll,st.totAll)),p2(pfSafeDpp(r.gAll,st.totAll,r.gAll0,st.totAll0,st.allOk)),Math.round(r.gAll),p2(pfSafeYoy(r.gAll,r.gAll0,st.allOk)),r.rkTm,p2(div(r.tm,st.totTm)),Math.round(r.tm),p2(pfSafeYoy(r.tm,r.tm0,st.tmOk)),r.rkDy,p2(div(r.dy,st.totDy)),Math.round(r.dy),p2(pfSafeYoy(r.dy,r.dy0,st.dyOk))])
  };
  const ownPin=(own&&!ownIn)?`<div class="own-pin-foot" data-pf-row-brand="${own.b}"><div><b>第 ${own.rkAll} 名 · Ulike</b><span class="own-badge">自有 · 榜外置底</span> <span class="note" style="margin:0 0 0 6px">全平台 ${money(own.gAll)} · 天猫#${own.rkTm??'—'} · 抖音#${own.rkDy??'—'}</span></div><div class="num">${delta(pfSafeYoy(own.gAll,own.gAll0,st.allOk))}</div></div>`:'';
  const backBtn=opts.canReturn?'<button type="button" class="xbtn" data-pf-toggle-matrix aria-pressed="true">← 返回竞争简表</button>':'';
  return `<div class="card pf-matrix"><div class="ct">跨平台排名市占总表（默认 TOP10 视口 · 较对比：${esc(pfCmpLabel(st.safe.cmpR))}）<span class="cs">左侧品牌列已冻结，缺失基期不补零</span>${backBtn}${pfLimitControl('pfBrandLimit','品牌数量',limit)}<button class="xbtn" type="button" data-x="pf_matrix">导出 Excel</button></div><div class="tw"><table><thead>${grpHead}</thead><tbody>${totRow}${visible.map(rowHtml).join('')}</tbody></table></div>${ownPin}</div>`;
}

function pfCompactProducts(c,range,brandName,seriesKey=null,opts={}) {
  const loaded=pfLoadedProducts(range);
  const shell=body=>`<div class="card pf-compact"><div class="ct">${esc(opts.title||`${brandName||'全行业'} · TOP20 商品`)}<span class="cs">${opts.sub||'由顶部平台统一筛选'}</span>${opts.tools||''}</div>${body}</div>`;
  if(!D.pf_products) return shell('<p class="note">商品榜数据暂未配置。</p>');
  if(loaded.error) return shell('<p class="pf-alert">商品数据加载失败。<button type="button" class="xbtn" data-pf-retry-products>重试</button></p>');
  if(loaded.loading) return shell('<p class="note">正在加载商品数据…</p>');
  const allRows=pfMergedProducts(loaded.chunks,range,[...c.pIdx],brandName,seriesKey);
  const limit=S.pfProductLimit||20, rows=limit==='all'?allRows:allRows.slice(0,+limit);
  const denom=opts.denom||allRows.reduce((s,r)=>s+r.g,0)||1;
  EXP.pf_products={
    name:`TOP商品_${brandName||'全行业'}_${pfPeriodLabel(range)}`,
    header:['排名','平台','品牌','具体系列','商品标题','GMV（退前）','占比(%)'],
    rows:rows.map(r=>[r.rank,c.src.plats[r.pi],r.b,r.s,r.t,Math.round(r.g),p2(div(r.g,denom))])
  };
  const body=rows.length?`<div class="tw" style="max-height:${opts.maxH||370}px"><table><thead><tr><th style="width:32px;text-align:center">#</th><th class="l">商品标题</th><th class="l">具体系列</th><th>GMV（退前）</th><th>占比</th></tr></thead><tbody>${rows.map(r=>`<tr>
    <td class="n muted" style="text-align:center">${r.rank}</td>
    <td class="l"><div class="pf-product-cell">${pfProductThumb(r.pi,r)}<div class="pf-product-name"><span class="pf-product-link" title="${esc(r.t)}">${esc(r.t||r.id)}</span><small>${esc(c.src.plats[r.pi])} · ${esc(r.b)}</small></div></div></td>
    <td class="l"><b>${esc(r.s||'未归类')}</b></td>
    <td class="n"><b>${money(r.g)}</b></td>
    <td class="n">${pct(div(r.g,denom))}</td>
  </tr>`).join('')}</tbody></table></div>`:'<p class="note">当前筛选条件下暂无商品榜记录。</p>';
  return `<div class="card pf-compact"><div class="ct">${esc(opts.title||`${brandName||'全行业'} · TOP20 商品`)}<span class="cs">共 ${allRows.length} 个商品 · ${opts.sub||'由顶部平台统一筛选'}</span>${opts.tools||''}${pfLimitControl('pfProductLimit','商品数量',limit)}<button class="xbtn" type="button" data-x="pf_products">导出</button></div>${body}</div>`;
}

/* ================= V6.0 三页签视图 ================= */
function pfAmountNotice(c,range) {
  if(!c.pIdx.has(0)) return '';
  const affected=Object.entries(c.src.tmall_zero_amount||{}).filter(([d])=>d>=range.start && d<=range.end);
  if(!affected.length) return '';
  const days=affected.length===1 ? affected[0][0] : `所选时段内 ${affected.length} 天`;
  const rows=affected.reduce((n,[d,v])=>n+v[0],0), units=affected.reduce((n,[d,v])=>n+v[1],0);
  return `<p class="note pf-amount-notice">天猫 ${esc(days)} 按品牌合并后，有 ${rows} 条品牌日记录显示有销量（共 ${units.toLocaleString('zh-CN')} 件），但退前金额为 0。按来源原值汇总，GMV 可能偏低。</p>`;
}
function vPfDaily(c) {
  return pfAmountNotice(c,pfViewRange(c)) + pfDailyContent(c);
}
function pfDailyContent(c) {
  if(S.view==='price') return naCard('价格带仅「月度研究 · 久谦退后」支持','平台后台为品牌级日度监测数据，不含商品件均价，无法划分价格带。');
  const range=pfViewRange(c), st=pfBuildBrandStats(c,range), monthly=!pfDayMode(c);
  if(!st.curSel.any) return `<div class="empty"><h3>所选日期暂无平台数据</h3><p>${pfPeriodLabel(range)}；当前已更新至 ${esc(c.src.cutoff)}，可调整日期继续查看。</p></div>`;

  const own=st.list.find(x=>isOwnBrand(x.name))||{b:null,name:'Ulike',gAll:0,gAll0:0,tm:0,tm0:0,dy:0,dy0:0,rkAll:null,rkAll0:null,rkTm:null,rkTm0:null,rkDy:null,rkDy0:null};
  const top10Item=st.ranked[9]||null, gapTop10=own.rkAll&&own.rkAll<=10?0:top10Item?Math.max(0,top10Item.gAll-own.gAll):null;
  const ownSh=div(own.gAll,st.totAll), ownDpp=pfSafeDpp(own.gAll,st.totAll,own.gAll0,st.totAll0,st.allOk);
  const ownYoy=pfSafeYoy(own.gAll,own.gAll0,st.allOk), mktYoy=pfSafeYoy(st.totAll,st.totAll0,st.allOk);
  const rkDelta=(own.rkAll&&own.rkAll0)?(own.rkAll0-own.rkAll):null;

  /* 1. Ulike 驾驶舱（原 V6.0 决策驾驶舱：Ulike 6格条 + 归因简报 + 标杆差距/4类异动 + 可排序竞争榜/双线走势） */
  if(S.view==='ulike') {
    // 归因式竞争诊断简报（含跑赢/跑输大盘 + 平台贡献占比）
    let brief=`<b>竞争简报（${pfPeriodLabel(range)}）：</b>Ulike 两平台 GMV <b>${money(own.gAll)}</b>（${own.rkAll?`第 <b>${own.rkAll}</b> 名，份额 ${pct(ownSh,2)}`:'暂未进榜'}${gapTop10>0?`，距第 10 名 ${esc(top10Item.name)} <b>${money(gapTop10)}</b>`:''}）。`;
    if(st.allOk && ownYoy!=null) {
      const diffMkt=mktYoy!=null?(ownYoy-mktYoy):null;
      const gDiff=own.gAll-own.gAll0, tmDiff=own.tm-own.tm0, dyDiff=own.dy-own.dy0;
      const mainPlat=Math.abs(tmDiff)>=Math.abs(dyDiff)?{n:'天猫',d:tmDiff}:{n:'抖音',d:dyDiff};
      const shareOfChg=gDiff?Math.min(100,Math.abs(mainPlat.d/gDiff*100)):0;
      brief+=`较对比 <b class="${ownYoy>=0?'up':'down'}">${dtext(ownYoy)}</b>${mktYoy!=null?`（同期大盘 ${dtext(mktYoy)}，${diffMkt>=0?'跑赢大盘':'跑输大盘'}）`:''}，其中 <b>${mainPlat.n}${mainPlat.d>=0?'增加':'减少'} ${money(Math.abs(mainPlat.d))}（占总变动 ${shareOfChg.toFixed(0)}%）</b>，建议优先核查${mainPlat.n}主力商品；`;
    }
    brief+=`天猫第 ${own.rkTm??'—'} 名，抖音第 ${own.rkDy??'—'} 名${own.rkTm&&own.rkDy&&own.rkDy>own.rkTm+3?'（抖音渠道相对偏弱）':''}。`;

    const warnBar=!st.allOk?`<div class="brief-warn"><span>⚠ 统一口径预警：对比时段（${esc(pfCmpLabel(st.safe.cmpR))}）${!st.safe.equalDays?'与选择时段天数不等':`缺少 ${st.safe.missingPlats.join('、')} 完整数据`}，缺失不视为 0，全平台较对比与份额变动暂显示「—」${st.tmOk?'（天猫单平台可比）':''}。</span>${S.pfCmpMode!=='prev'?'<button type="button" data-pf-quick-prev>一键改按「上个周期」对比</button>':''}</div>`
      :(S.pfAutoFallbackPrev&&!S.pfCmpUserSet?`<div class="brief-info"><span>ℹ 去年同期抖音尚未开录，系统已智能切换为按「上个周期（${pfPeriodLabel(st.safe.cmpR)}）」对比，确保全平台指标完整可比。</span><button type="button" data-pf-quick-yoy>仍查看去年同期</button></div>`:'');

    const hero=`<section class="hero-card">
      <div class="own-strip">
        <div class="ocell"><div class="ok hi">Ulike · 榜单排名</div><div class="ov hi">${own.rkAll?`第 ${own.rkAll} 名`:'未进榜'}</div><div class="od">${rkDelta!=null?(rkDelta>0?`<span class="up">↑${rkDelta}名</span> 原第${own.rkAll0}`:rkDelta<0?`<span class="down">↓${Math.abs(rkDelta)}名</span> 原第${own.rkAll0}`:`持平 第${own.rkAll0}`):'对比期不可比'}</div></div>
        <div class="ocell"><div class="ok">榜单份额</div><div class="ov num">${pct(ownSh,2)}</div><div class="od">${ownDpp!=null?delta(ownDpp,'pp'):'—'}</div></div>
        <div class="ocell"><div class="ok">GMV · 退前</div><div class="ov num">${money(own.gAll)}</div><div class="od">${ownYoy!=null?delta(ownYoy):'—'}</div></div>
        <div class="ocell"><div class="ok">距 TOP 10</div><div class="ov num">${gapTop10===0?'已在前十':gapTop10!=null?money(gapTop10):'—'}</div><div class="od">${top10Item?`第 10 名 ${esc(top10Item.name)}`:'—'}</div></div>
        <div class="ocell"><div class="ok" style="color:var(--p0)">天猫排名</div><div class="ov">${own.rkTm?`第 ${own.rkTm} 名`:'—'}</div><div class="od">${own.rkTm&&own.rkTm0?(own.rkTm0>own.rkTm?`<span class="up">↑${own.rkTm0-own.rkTm}名</span>`:own.rkTm0<own.rkTm?`<span class="down">↓${own.rkTm-own.rkTm0}名</span>`:'持平'):'—'} · ${pct(div(own.tm,st.totTm),2)}</div></div>
        <div class="ocell"><div class="ok">抖音排名</div><div class="ov">${own.rkDy?`第 ${own.rkDy} 名`:'—'}</div><div class="od">${own.rkDy&&own.rkDy0?(own.rkDy0>own.rkDy?`<span class="up">↑${own.rkDy0-own.rkDy}名</span>`:own.rkDy0<own.rkDy?`<span class="down">↓${own.rkDy-own.rkDy0}名</span>`:'持平'):'—'} · ${pct(div(own.dy,st.totDy),2)}</div></div>
      </div>
      <div class="brief-bar"><div>${brief}</div>${own.b!=null?`<button type="button" class="xbtn" data-jump-brand="Ulike">查看 Ulike 拆解 ›</button>`:''}</div>
      ${warnBar}
    </section>`;

    // Layer 2: 标杆差距 + 4 类竞品异动
    const benchNames=new Set(['徕芬','戴森','松下']);
    const gapList=S.pfGapTab==='ahead3'?(own.rkAll?st.ranked.filter(x=>x.rkAll>=own.rkAll-3&&x.rkAll<own.rkAll):st.ranked.slice(0,3))
      :S.pfGapTab==='star'?st.ranked.filter(x=>PF_STARS.has(x.name)&&!isOwnBrand(x.name)).slice(0,5)
      :st.ranked.filter(x=>benchNames.has(x.name));

    const fallbackPeer=(gapList[0]||st.ranked.find(x=>!isOwnBrand(x.name)))?.name||null;
    const peers=pfGetPeers(fallbackPeer), peerSet=new Set(peers);

    const gapCard=`<div class="card"><div class="ct">标杆差距<span class="cs">标杆 − Ulike · 点击可多选对比（最多4个）</span><div class="seg" role="group">${[['bench','行业标杆'],['ahead3','前方三名'],['star','关注']].map(([k,n])=>`<button type="button" data-pf-gap-tab="${k}" aria-pressed="${(S.pfGapTab||'bench')===k}">${n}</button>`).join('')}</div></div>
      <div class="tw" style="max-height:210px"><table><thead><tr><th class="l">品牌（点击加入/移出对比）</th><th>排名</th><th>GMV 差</th><th>份额差</th><th>差距变化</th></tr></thead><tbody>${gapList.map(x=>{
        const gDiff=x.gAll-own.gAll, shDiff=(div(x.gAll,st.totAll)-div(own.gAll,st.totAll))*100;
        const shDiff0=st.allOk?(div(x.gAll0,st.totAll0)-div(own.gAll0,st.totAll0))*100:null;
        const chg=shDiff0!=null?(shDiff-shDiff0):null;
        return `<tr class="click ${peerSet.has(x.name)?'sel':''}" data-pf-peer="${esc(x.name)}"><td class="l"><b>${esc(x.name)}</b> ›</td><td class="n">${x.rkAll}</td><td class="n">${gDiff>=0?'+':'−'}${money(Math.abs(gDiff))}</td><td class="n">${shDiff>=0?'+':''}${shDiff.toFixed(2)}</td><td class="n">${chg!=null?`<span class="${chg<0?'up':'down'}">${chg<0?'缩小 '+Math.abs(chg).toFixed(2):'扩大 '+chg.toFixed(2)}</span>`:'—'}</td></tr>`;
      }).join('')}</tbody></table></div></div>`;

    // 4 类真实数据驱动的竞品异动
    const anomalies=[];
    if(st.allOk) {
      const enterTop10=st.ranked.filter(x=>x.rkAll<=10&&x.rkAll0&&x.rkAll0>10&&!isOwnBrand(x.name)).slice(0,2);
      enterTop10.forEach(x=>anomalies.push({type:'top10',tag:'进入前十',b:x.name,txt:`从第 ${x.rkAll0} 名升至第 ${x.rkAll} 名（GMV ${money(x.gAll)}）`}));
      const jump=st.ranked.slice(0,25).filter(x=>!isOwnBrand(x.name)&&x.gAll0>0&&x.gAll-x.gAll0>30000).sort((a,b)=>yoy(b.gAll,b.gAll0)-yoy(a.gAll,a.gAll0))[0];
      if(jump) anomalies.push({type:'jump',tag:'销售跃升',b:jump.name,txt:`GMV 增加 ${money(jump.gAll-jump.gAll0)}，增长 ${dtext(yoy(jump.gAll,jump.gAll0))}`});
      const chan=st.ranked.slice(0,20).filter(x=>!isOwnBrand(x.name)&&x.gAll>100000&&x.gAll0>100000).map(x=>({x,d:div(x.tm,x.gAll)-div(x.tm0,x.gAll0)})).sort((a,b)=>Math.abs(b.d)-Math.abs(a.d))[0];
      if(chan&&Math.abs(chan.d)>=0.08) anomalies.push({type:'chan',tag:'渠道变化',b:chan.x.name,txt:`${chan.d>0?'天猫':'抖音'}占品牌 GMV 比重提升 ${Math.abs(chan.d*100).toFixed(1)} pp`});
    } else if(st.tmOk) {
      const tmJump=st.ranked.slice(0,20).filter(x=>!isOwnBrand(x.name)&&x.tm0>0&&x.tm>x.tm0).sort((a,b)=>yoy(b.tm,b.tm0)-yoy(a.tm,a.tm0)).slice(0,2);
      tmJump.forEach(x=>anomalies.push({type:'jump',tag:'天猫跃升',b:x.name,txt:`天猫 GMV 增加 ${money(x.tm-x.tm0)}（${dtext(yoy(x.tm,x.tm0))}）`}));
    }
    // 第 4 类异动：新品线索（基于已加载商品分片，识别近 7 日首次出现且放量的非自有新品链接）
    const pLoaded=pfLoadedProducts(range);
    if(pLoaded.chunks.length) {
      const firstSeen=new Map(), curG=new Map(), meta=new Map();
      let minChunkDay='9999-12-31';
      for(const ch of pLoaded.chunks) {
        if(ch.days?.length && ch.days[0]<minChunkDay) minChunkDay=ch.days[0];
        for(const row of ch.cube) {
          const day=ch.days[row[0]], it=ch.items[row[1]];
          if(!c.pIdx.has(it.p)||!(row[2]>0)||isOwnBrand(it.b)) continue;
          const k=it.p+'|'+it.id;
          if(!firstSeen.has(k)||day<firstSeen.get(k)) firstSeen.set(k,day);
          if(day>=range.start&&day<=range.end) { curG.set(k,(curG.get(k)||0)+row[2]); meta.set(k,it); }
        }
      }
      const recentFloor=pfShift(range.end,-6);
      const newCands=[...curG.entries()].map(([k,g])=>({k,g,fd:firstSeen.get(k),it:meta.get(k)}))
        .filter(x=>x.g>=30000 && x.fd>=recentFloor && x.fd>minChunkDay)
        .sort((a,b)=>b.g-a.g);
      if(newCands[0]) {
        const x=newCands[0], title=(x.it.s&&x.it.s!=='未归类')?`${x.it.s} 新链`:(x.it.t||'').slice(0,14);
        anomalies.push({type:'new',tag:'新品线索',b:x.it.b,txt:`${c.src.plats[x.it.p]}新见链接（${title}），成交 ${money(x.g)}`});
      }
    }
    const anomCard=`<div class="card"><div class="ct">竞品异动 <span class="tag na">${anomalies.length}</span><span class="cs">点击异动卡片立即对比走势</span></div>
      <div class="anom-list">${anomalies.length?anomalies.map(a=>`<div class="anom-row" data-pf-peer="${esc(a.b)}"><span class="atag ${a.type}">${a.tag}</span><b>${esc(a.b)}</b><span class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(a.txt)}">${esc(a.txt)}</span><span class="muted">›</span></div>`).join(''):'<p class="note">当前对比时段暂无满足条件的跨平台异动（可切换「上个周期」查看短期异动）。</p>'}</div></div>`;

    // Layer 3: 品牌竞争榜（Ulike 永远置顶 + 关注/前方三名/搜索/可排序/可切跨平台总表）+ 双线走势
    const kw=(S.pfSearch||'').trim().toLowerCase();
    let listRows=st.ranked.filter(x=>!isOwnBrand(x.name));
    if(S.pfListTab==='star') listRows=listRows.filter(x=>PF_STARS.has(x.name));
    else if(S.pfListTab==='ahead3'&&own.rkAll) listRows=listRows.filter(x=>x.rkAll>=own.rkAll-3&&x.rkAll<own.rkAll);
    if(kw) listRows=listRows.filter(x=>x.name.toLowerCase().includes(kw));
    const sortKey=S.pfSortKey||'g', sortDir=S.pfSortDir||-1;
    const valSort=x=>sortKey==='g'?x.gAll:sortKey==='inc'?(st.allOk?x.gAll-x.gAll0:-1e15):sortKey==='sh'?div(x.gAll,st.totAll):sortKey==='dpp'?(pfSafeDpp(x.gAll,st.totAll,x.gAll0,st.totAll0,st.allOk)??-99):(x.rkAll0&&x.rkAll?x.rkAll0-x.rkAll:-999);
    listRows.sort((a,b)=>(valSort(a)-valSort(b))*sortDir);
    const showRows=[...(own.b!=null?[own]:[]),...listRows.slice(0,25)];
    const sa=k=>sortKey===k?(sortDir<0?' ↓':' ↑'):' ↕';

    const listCard=S.pfMatrixMode?pfCrossMatrix(c,range,st,{canReturn:true}):`<div class="card"><div class="ct"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span>品牌竞争榜</span><div class="seg" role="group">${[['all','全部'],['star','关注'],['ahead3','前方三名']].map(([k,n])=>`<button type="button" data-pf-list-tab="${k}" aria-pressed="${(S.pfListTab||'all')===k}">${n}</button>`).join('')}</div></div>
      <div style="display:flex;align-items:center;gap:6px"><input id="pfSearchBox" class="search-in" style="width:120px" type="search" placeholder="搜索品牌…" value="${esc(S.pfSearch||'')}"><button type="button" class="xbtn" data-pf-toggle-matrix>跨平台总表</button></div></div>
      <div class="tw" style="max-height:380px"><table><thead><tr><th class="l fix-l" style="min-width:110px">品牌</th><th>排名</th><th class="sort ${sortKey==='g'?'on':''}" data-pf-sort="g">GMV${sa('g')}</th><th class="sort ${sortKey==='inc'?'on':''}" data-pf-sort="inc">增量${sa('inc')}</th><th class="sort ${sortKey==='sh'?'on':''}" data-pf-sort="sh">份额${sa('sh')}</th><th class="sort ${sortKey==='dpp'?'on':''}" data-pf-sort="dpp">变化pp${sa('dpp')}</th><th class="sort ${sortKey==='rk'?'on':''}" data-pf-sort="rk">升降${sa('rk')}</th><th>分析</th></tr></thead><tbody>
        ${showRows.map(r=>{
          const inc=st.allOk?(r.gAll-r.gAll0):null, dppV=pfSafeDpp(r.gAll,st.totAll,r.gAll0,st.totAll0,st.allOk), drk=(r.rkAll&&r.rkAll0)?(r.rkAll0-r.rkAll):null;
          const isSt=PF_STARS.has(r.name);
          return `<tr class="click ${isOwnBrand(r.name)?'own-pin':''} ${peerSet.has(r.name)?'sel':''}" data-pf-peer="${esc(r.name)}">
            <td class="l fix-l"><button type="button" class="star ${isSt?'on':''}" data-pf-star="${esc(r.name)}" title="关注/取消关注">${isSt?'★':'☆'}</button>${esc(r.name)}${isOwnBrand(r.name)?'<span class="own-badge">自有</span>':''}</td>
            <td class="n">${r.rkAll??'—'}</td><td class="n"><b>${money(r.gAll)}</b></td>
            <td class="n ${inc!=null?(inc>=0?'up':'down'):'flat'}">${inc!=null?(inc>=0?'+':'−')+money(Math.abs(inc)):'—'}</td>
            <td class="n">${pct(div(r.gAll,st.totAll),2)}</td>
            <td class="n">${delta(dppV,'pp')}</td>
            <td class="n ${drk!=null?(drk>0?'up':drk<0?'down':'flat'):'flat'}">${drk!=null?(drk>0?'↑'+drk+'名':drk<0?'↓'+Math.abs(drk)+'名':'持平'):'—'}</td>
            <td><button type="button" class="detail-btn" data-jump-brand="${esc(r.name)}">详情</button></td>
          </tr>`;
        }).join('')}
      </tbody></table></div></div>`;

    const dualDaysLen=pfDualDays(range).length;
    const dualSpanText=pfDates(range.start,range.end).length>=14?`近 ${dualDaysLen} 日日度追踪（跟随筛选）`:`近 ${dualDaysLen} 日日度追踪`;
    const peerLegend=peers.map((nm,i)=>`<span class="filter-chip" style="background:var(--chip);color:var(--fg)"><i style="background:${PF_PEER_COLS[i%PF_PEER_COLS.length]};width:8px;height:8px;border-radius:50%;display:inline-block"></i>${esc(nm)}${peers.length>1?`<button type="button" data-pf-rm-peer="${esc(nm)}" aria-label="移出${esc(nm)}">×</button>`:''}</span>`).join('');
    const dualCard=`<div class="card"><div class="ct"><div>竞争走势<span class="cs" style="margin-left:6px">Ulike + 最多 4 个竞品（悬停看明细，点击左侧多选）</span></div>
      <div style="display:flex;gap:5px;align-items:center"><div class="seg" role="group">${[['share','榜单份额'],['rank','排名'],['gmv','GMV']].map(([k,n])=>`<button type="button" data-pf-dual-metric="${k}" aria-pressed="${(S.pfDualMetric||'share')===k}">${n}</button>`).join('')}</div><button type="button" class="xbtn" data-pf-show-values aria-pressed="${!!S.pfShowValues}">数值</button></div></div>
      <div class="pf-trend-legend" style="align-items:center;gap:6px 10px"><span><i style="background:var(--own)"></i><b>Ulike（自有）</b></span>${peerLegend}<span style="margin-left:auto">${(S.pfDualMetric||'share')==='rank'?'纵轴倒序：越靠上排名越前':dualSpanText}</span></div>
      <div class="chart" id="pfDualChart"></div></div>`;

    return hero + `<section class="mod"><div class="grid2e">${gapCard}${anomCard}</div></section>`
      + `<section class="mod">${S.pfMatrixMode?`<div class="stack">${listCard}${dualCard}</div>`:`<div class="grid-cockpit">${listCard}${dualCard}</div>`}</section>`
      + `<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,st.curSel,null)}</details>`;
  }

  /* 1.5 行业大盘（100% 完整保留：大盘 KPI + 行业分平台走势大图与渠道结构 + 当期异动雷达） */
  if(S.view==='overview') {
    const top1=st.ranked[0], totSel=st.curSel.total[0]||1, totSel0=st.safeSel.old.total[0];
    const tmSel=(st.curSel.sums.get(0)||[0])[0], dySel=(st.curSel.sums.get(1)||[0])[0];
    const tmSel0=(st.safeSel.old.sums.get(0)||[0])[0], dySel0=(st.safeSel.old.sums.get(1)||[0])[0];
    const warnBanner=!st.safeSel.allOk?`<div class="brief-warn" style="border-radius:8px;margin-top:12px"><span>⚠ 对比时段（${esc(pfCmpLabel(st.safeSel.cmpR))}）${!st.safeSel.equalDays?'与选择时段天数不等':`缺少 ${st.safeSel.missingPlats.join('、')} 完整数据`}，缺失不视为 0，不可比指标暂显示「—」。</span>${S.pfCmpMode!=='prev'?'<button type="button" data-pf-quick-prev>改按「上个周期」对比</button>':''}</div>`:'';
    const kpis=`<div class="kpis pf-kpis">
      <div class="kpi"><div class="k">行业 GMV（退前）</div><div class="v">${money(st.curSel.total[0])}</div><div class="d">较对比 ${delta(pfSafeYoy(st.curSel.total[0],totSel0,st.safeSel.allOk))}</div><div class="ratio-bar"><i style="width:${(tmSel/totSel*100).toFixed(1)}%;background:var(--p0)"></i><i style="width:${(dySel/totSel*100).toFixed(1)}%;background:var(--p2)"></i></div></div>
      <div class="kpi"><div class="k">天猫大盘 GMV（退前）</div><div class="v">${c.pIdx.has(0)?money(tmSel):'—'}</div><div class="d">占 ${pct(div(tmSel,totSel))} · 较对比 ${delta(pfSafeYoy(tmSel,tmSel0,st.safeSel.platOk(0)))}</div></div>
      <div class="kpi"><div class="k">抖音大盘 GMV（退前）</div><div class="v">${c.pIdx.has(1)?money(dySel):'—'}</div><div class="d">占 ${pct(div(dySel,totSel))} · 较对比 ${delta(pfSafeYoy(dySel,dySel0,st.safeSel.platOk(1)))}</div></div>
      <div class="kpi"><div class="k">TOP1 与 Ulike（自有）</div><div class="v" style="font-size:18px;color:var(--own)">${own.rkAll?`Ulike 第 ${own.rkAll} 名`:'Ulike 暂未进榜'} <small>${own.gAll?money(own.gAll):''}</small></div><div class="d">TOP1 ${top1?esc(top1.name)+' '+pct(div(top1.gActive,totSel)):'—'}</div></div>
    </div>`;
    const platRows=[0,1].filter(pi=>c.pIdx.has(pi)).map(pi=>{
      const g=(st.curSel.sums.get(pi)||[0])[0], g0=(st.safeSel.old.sums.get(pi)||[0])[0], pOk=st.safeSel.platOk(pi);
      return `<tr><td class="l"><span class="dot" style="background:${PLAT_COL[c.src.plats[pi]]}"></span><b>${c.src.plats[pi]}</b></td><td class="n">${money(g)}</td><td class="n">${pct(div(g,totSel))}</td><td class="n">${delta(pfSafeDpp(g,totSel,g0,totSel0,st.safeSel.allOk),'pp')}</td><td class="n">${delta(pfSafeYoy(g,g0,pOk))}</td></tr>`;
    }).join('');
    const movers=st.ranked.slice(0,30).map(x=>({n:x.name,g:x.gActive,rk:x.rkAll,y:pfSafeYoy(x.gActive,x.gActive0,st.safeSel.allOk)})).filter(x=>x.y!=null);
    const upM=[...movers].sort((a,b)=>b.y-a.y).slice(0,4), dnM=[...movers].sort((a,b)=>a.y-b.y).slice(0,2);
    const radar=`<div class="pf-radar">
      ${own.b!=null?`<div class="pf-radar-item own"><div>${brandGoHtml('Ulike')}<div class="note" style="margin:2px 0 0">${own.rkAll?`当前第 ${own.rkAll} 名 · ${money(own.gAll)}（占 ${pct(ownSh)}）`:'当前时段暂未进榜'}</div></div><span class="pf-dpill ${ownYoy!=null&&ownYoy>=0?'up':'down'}">${ownYoy!=null?dtext(ownYoy):'—'}</span></div>`:''}
      ${upM.filter(x=>!isOwnBrand(x.n)).slice(0,3).map(x=>`<div class="pf-radar-item"><div>${brandGoHtml(x.n)} <span class="note" style="margin:0 0 0 4px">第 ${x.rk} 名 · ${money(x.g)}</span></div><span class="pf-dpill up">${dtext(x.y)}</span></div>`).join('')}
      ${dnM.filter(x=>!isOwnBrand(x.n)).map(x=>`<div class="pf-radar-item"><div>${brandGoHtml(x.n)} <span class="note" style="margin:0 0 0 4px">第 ${x.rk} 名 · ${money(x.g)}</span></div><span class="pf-dpill down">${dtext(x.y)}</span></div>`).join('')}
      ${!movers.length?'<p class="note">当前对比时段缺数，可点击上方按钮改按「上个周期」查看短期涨跌异动。</p>':''}
    </div>`;
    return concl(`<b>${pfPeriodLabel(range)}</b> 吹风机行业退前 GMV <b>${money(st.curSel.total[0])}</b>（较对比 ${st.safeSel.allOk?dtext(pfSafeYoy(st.curSel.total[0],totSel0,true)):'—'}），天猫 ${pct(div(tmSel,totSel))} / 抖音 ${pct(div(dySel,totSel))}；${own.rkAll?`自有品牌 <b>Ulike</b> 位列第 <b>${own.rkAll}</b>（${money(own.gAll)}）。`:''}`)
      + warnBanner + kpis + `<section class="mod"><div class="grid2">
        <div class="card"><div class="ct">行业分平台走势<span class="cs">${range.start===range.end&&!monthly?'单日自动展示近 7 日脉冲并高亮当日★':pfPeriodLabel(range)}</span>${pfChartTools()}</div><div class="pf-trend-legend">${[...c.pIdx].map(pi=>`<span><i style="background:${PLAT_COL[c.src.plats[pi]]}"></i>${c.src.plats[pi]}</span>`).join('')}</div><div class="chart" id="pfMainChart"></div>
          <div style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px"><div class="tw"><table><thead><tr><th class="l">平台</th><th>GMV（退前）</th><th>占比</th><th>份额变动</th><th>较对比</th></tr></thead><tbody>${platRows}</tbody></table></div></div>
        </div>
        <div class="card"><div class="ct">当期异动雷达（较对比涨跌）<span class="cs">点击品牌名↗直达「品牌深挖」</span></div>${radar}</div>
      </div></section>`
      + `<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,st.curSel,null)}</details>`;
  }

  /* 2. 竞品格局：TOP10 视口高度跨平台并列总表（冻结品牌列）+ 三层级全联动工作台 */
  if(S.view==='compete') {
    const matrix=pfCrossMatrix(c,range,st);
    const dim=S.pfCpDim||'brand';
    const filterBrand=S.pfCpFilterBrand!=null?c.ind.brands[S.pfCpFilterBrand]:null;
    const loaded=pfLoadedProducts(range), eligible=pfTopBrandNames(c,st.curSel);
    if(!S.pfTrendTarget) {
      const defB=filterBrand||(st.ranked[0]?.name??null);
      if(defB){ S.pfTrendKind='brand'; S.pfTrendTarget={b:defB,label:defB}; }
    }
    const tk=S.pfTrendKind||'brand', tt=S.pfTrendTarget||{};
    const kindLbl={brand:'品牌走势',series:'系列走势',product:'单品走势'}[tk]||'走势';
    let leftTbl='';
    if(dim==='brand') {
      const maxG=st.ranked[0]?.gActive||1;
      leftTbl=`<div class="tw" style="flex:1"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">品牌</th><th>GMV（退前）</th><th>占比</th><th>较对比</th></tr></thead><tbody>${st.ranked.slice(0,20).map((r,i)=>`<tr class="click ${isOwnBrand(r.name)?'own-row':''} ${tk==='brand'&&tt.b===r.name?'sel':''}" data-pf-pick-brand="${r.b}"><td class="n muted" style="text-align:center">${i+1}</td><td class="l">${brandGoHtml(r.name)}</td><td class="n">${pfGmvBar(r.gActive,maxG)}</td><td class="n">${pct(div(r.gActive,st.curSel.total[0]))}</td><td class="n">${delta(pfSafeYoy(r.gActive,r.gActive0,st.safeSel.allOk))}</td></tr>`).join('')}</tbody></table></div>`;
    } else if(dim==='series') {
      if(loaded.loading||loaded.error) leftTbl=`<p class="note">${loaded.error?'系列数据加载失败':'正在加载系列数据…'}</p>`;
      else {
        const sr=pfSeriesRank(loaded.chunks,range,c.pIdx,filterBrand?[...new Set([...eligible,filterBrand])]:eligible,filterBrand);
        const rows=sr.rows.slice(0,20), maxG=rows[0]?.g||1;
        leftTbl=rows.length?`<div class="tw" style="flex:1"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">具体系列</th><th class="l">品牌</th><th>GMV（退前）</th></tr></thead><tbody>${rows.map((r,i)=>`<tr class="click ${tk==='series'&&tt.key===r.key?'sel':''}" data-pf-pick-series="${encodeURIComponent(r.key)}"><td class="n muted" style="text-align:center">${i+1}</td><td class="l"><b>${esc(r.s)}</b></td><td class="l muted">${esc(r.b)}${isOwnBrand(r.b)?'<span class="own-badge">自有</span>':''}</td><td class="n">${pfGmvBar(r.g,maxG)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="note">当前范围暂无已识别具体系列。</p>';
      }
    } else {
      if(loaded.loading||loaded.error) leftTbl=`<p class="note">${loaded.error?'商品数据加载失败':'正在加载商品数据…'}</p>`;
      else {
        const rows=pfMergedProducts(loaded.chunks,range,[...c.pIdx],filterBrand,null).slice(0,20);
        leftTbl=rows.length?`<div class="tw" style="flex:1"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">商品标题（点击看单品走势）</th><th>GMV（退前）</th></tr></thead><tbody>${rows.map(r=>`<tr class="click ${tk==='product'&&tt.id===r.id&&tt.p===r.pi?'sel':''}" data-pf-pick-prod="${encodeURIComponent(JSON.stringify({p:r.pi,id:r.id,t:r.t,b:r.b,s:r.s}))}"><td class="n muted" style="text-align:center">${r.rank}</td><td class="l"><div class="pf-product-cell">${pfProductThumb(r.pi,r)}<div class="pf-product-name"><span class="pf-product-link" title="${esc(r.t)}">${esc(r.t||r.id)}</span><small>${esc(c.src.plats[r.pi])} · ${esc(r.b)} · ${esc(r.s||'未归类')}</small></div></div></td><td class="n"><b>${money(r.g)}</b></td></tr>`).join('')}</tbody></table></div>`:'<p class="note">当前范围暂无商品榜记录。</p>';
      }
    }
    const linkBrand=tk==='series'?tt.b:(filterBrand||(tk==='brand'?tt.b:null));
    const linkSeries=tk==='series'?tt.key:null;
    const subRows=loaded.chunks.length?pfMergedProducts(loaded.chunks,range,[...c.pIdx],linkBrand,linkSeries).slice(0,20):[];
    const subProdHtml=loaded.loading?'<p class="note">正在加载关联商品…</p>':subRows.length?`<div class="tw" style="flex:1"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">关联 TOP20 商品（点行看单品趋势）</th><th class="l">具体系列</th><th>GMV</th></tr></thead><tbody>${subRows.map(r=>`<tr class="click ${tk==='product'&&tt.id===r.id&&tt.p===r.pi?'sel':''}" data-pf-pick-prod="${encodeURIComponent(JSON.stringify({p:r.pi,id:r.id,t:r.t,b:r.b,s:r.s}))}"><td class="n muted" style="text-align:center">${r.rank}</td><td class="l"><div class="pf-product-cell">${pfProductThumb(r.pi,r)}<div class="pf-product-name"><span class="pf-product-link" title="${esc(r.t)}">${esc(r.t||r.id)}</span><small>${esc(c.src.plats[r.pi])} · ${esc(r.b)}</small></div></div></td><td class="l"><b>${esc(r.s||'未归类')}</b></td><td class="n"><b>${money(r.g)}</b></td></tr>`).join('')}</tbody></table></div>`:'<p class="note">当前筛选条件下暂无关联商品。</p>';

    const warnBanner=!st.allOk?`<div class="brief-warn" style="border-radius:8px;margin-top:12px"><span>⚠ 对比时段（${esc(pfCmpLabel(st.safe.cmpR))}）缺少 ${st.safe.missingPlats.join('、')||'部分'} 完整数据，缺失不视为 0，全平台较对比暂显示「—」。</span>${S.pfCmpMode!=='prev'?'<button type="button" data-pf-quick-prev>改按「上个周期」对比</button>':''}</div>`:'';
    return warnBanner + `<section class="mod">${matrix}</section>`
      + `<section class="mod"><div class="pf-cockpit">
        <div class="card pf-compact">
          <div class="ct"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span>TOP20 榜单</span>${filterBrand?`<span class="filter-chip">当前分析品牌：${esc(filterBrand)}<button type="button" data-pf-clear-filter>✕</button></span>`:''}</div><div class="seg" role="group" aria-label="竞品榜单维度">${[['brand','品牌'],['series','系列'],['product','商品']].map(([k,n])=>`<button type="button" data-pf-cp-dim="${k}" aria-pressed="${dim===k}">${n}</button>`).join('')}</div></div>
          ${leftTbl}
        </div>
        <div class="card pf-compact">
          <div style="flex:none;padding-bottom:10px;border-bottom:1px dashed var(--line)">
            <div class="ct"><div style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span class="lvl-badge">${kindLbl}</span>${esc(tt.label||'行业')}</div>${pfChartTools()}</div>
            <div class="pf-trend-legend">${[...c.pIdx].map(pi=>`<span><i style="background:${PLAT_COL[c.src.plats[pi]]}"></i>${c.src.plats[pi]}</span>`).join('')}</div>
            <div class="chart" id="pfMainChart"></div>
          </div>
          <div style="flex:1;min-height:0;display:flex;flex-direction:column;margin-top:10px">
            <div class="ct" style="margin-bottom:6px">${esc(linkBrand||'全行业')} · 关联 TOP20 商品<span class="cs">点击任意商品行查看该单品趋势</span></div>
            ${subProdHtml}
          </div>
        </div>
      </div></section>`
      + `<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,st.curSel,null)}</details>`;
  }

  /* 3. 品牌深挖：单品牌全景（具体真实系列 + 无红底商品表 + 2023-2026 按品去重新品时间线） */
  const options=st.ranked.map(x=>x.b);
  let id=c.ind.brands.indexOf(S.brand);
  if(id<0) id=own.b!=null?own.b:(options[0]??null);
  if(id!==null&&!options.includes(id)) options.unshift(id);
  const bName=id!==null?c.ind.brands[id]:'';
  if(id!==null){ S.brand=bName; S.pfLinkedBrand=id; }
  const sel=pfSelection(c,range,id), bSafe=pfSafeCmp(c,sel,id);
  const bTot=sel.total[0], bTot0=bSafe.old.total[0], bTm=(sel.sums.get(0)||[0])[0], bDy=(sel.sums.get(1)||[0])[0];
  const bTm0=(bSafe.old.sums.get(0)||[0])[0], bDy0=(bSafe.old.sums.get(1)||[0])[0];
  const bRec=st.list.find(x=>x.b===id);
  const loaded=pfLoadedProducts(range), eligible=pfTopBrandNames(c,st.curSel);
  const serRes=loaded.chunks.length?pfSeriesRank(loaded.chunks,range,c.pIdx,[...new Set([...eligible,bName])],bName):{rows:[]};
  if(S.pfLinkedSeries && !serRes.rows.some(r=>r.key===S.pfLinkedSeries)) S.pfLinkedSeries=null;
  const serTbl=serRes.rows.length?`<div class="tw" style="max-height:220px"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">具体系列（点击过滤右侧）</th><th>商品数</th><th>GMV（退前）</th><th>占品牌</th></tr></thead><tbody>${serRes.rows.slice(0,15).map((r,i)=>`<tr class="click ${S.pfLinkedSeries===r.key?'sel':''}" data-pf-series="${encodeURIComponent(r.key)}"><td class="n muted" style="text-align:center">${i+1}</td><td class="l"><b>${esc(r.s)}</b></td><td class="n">${r.items.size}</td><td class="n">${money(r.g)}</td><td class="n">${pct(div(r.g,bTot))}</td></tr>`).join('')}</tbody></table></div>`:`<p class="note">${loaded.loading?'正在加载具体系列数据…':'当前所选时段暂无已识别系列记录。'}</p>`;

  const head=`<div class="focus" style="--fc:${isOwnBrand(bName)?'var(--own)':'var(--amber)'}">
    <div><span class="lab">日常监测 · 单品牌深挖（对比：${esc(pfCmpLabel(bSafe.cmpR))}）</span><select id="pfBrandSel" aria-label="日度品牌">${options.slice(0,60).map((b,idx)=>`<option value="${b}" ${b===id?'selected':''}>${idx<20?`TOP${idx+1} · `:''}${esc(c.ind.brands[b])}${isOwnBrand(c.ind.brands[b])?'（自有）':''}</option>`).join('')}</select></div>
    <span class="hint">${!isOwnBrand(bName)&&own.b!=null?`<button type="button" class="btn-own" data-jump-brand="Ulike" style="margin-right:8px">切至 Ulike（自有）</button>`:''}<button type="button" class="xbtn" data-src="jq">切月度研究看策略报告</button></span>
  </div>`;
  const kpis=`<div class="kpis pf-kpis">
    <div class="kpi"><div class="k">${esc(bName)} GMV（退前）</div><div class="v">${money(bTot)}</div><div class="d">较对比 ${delta(pfSafeYoy(bTot,bTot0,bSafe.allOk))}</div><div class="ratio-bar"><i style="width:${(bTm/(bTot||1)*100).toFixed(1)}%;background:var(--p0)"></i><i style="width:${(bDy/(bTot||1)*100).toFixed(1)}%;background:var(--p2)"></i></div></div>
    <div class="kpi"><div class="k">大盘排名与占比</div><div class="v">${bRec?.rkAll?`第 ${bRec.rkAll} 名`:'—'} <small>${pct(div(bTot,st.curSel.total[0]))}</small></div><div class="d">份额变动 ${delta(pfSafeDpp(bTot,st.curSel.total[0],bTot0,st.safeSel.old.total[0],st.safeSel.allOk),'pp')}</div></div>
    <div class="kpi"><div class="k">天猫 GMV（退前）</div><div class="v">${c.pIdx.has(0)?money(bTm):'—'}</div><div class="d">占品牌 ${pct(div(bTm,bTot))} · 较对比 ${delta(pfSafeYoy(bTm,bTm0,bSafe.platOk(0)))}</div></div>
    <div class="kpi"><div class="k">抖音 GMV（退前）</div><div class="v">${c.pIdx.has(1)?money(bDy):'—'}</div><div class="d">占品牌 ${pct(div(bDy,bTot))} · 较对比 ${delta(pfSafeYoy(bDy,bDy0,bSafe.platOk(1)))}</div></div>
  </div>`;
  const activeSeriesName=S.pfLinkedSeries?JSON.parse(S.pfLinkedSeries)[1]:null;
  const prodCard=pfCompactProducts(c,range,bName,S.pfLinkedSeries,{title:`${bName} · TOP20 商品明细${activeSeriesName?`（${activeSeriesName}）`:''}`,sub:'中性底色紧凑展示，由顶部平台统一筛选',denom:bTot||1,maxH:470,tools:activeSeriesName?'<button type="button" class="xbtn" data-pf-clear-series>全部系列</button>':''});

  let snakeSection='';
  if(D.items?.['hd|jq'] && D.sources?.jq) {
    const jqC={ind:D.ind.hd,srcKey:'jq',src:D.sources.jq,months:D.sources.jq.months,items:D.items['hd|jq'],pIdx:new Set([0,1,2]),subs:new Set([0]),endIdx:D.sources.jq.months.length-1,hasBand:true,hasSeries:true,B:bandsOf(D.ind.hd)};
    snakeSection=`<section class="mod">${renderNewProductSnake(jqC,id,null,{fromPf:true})}</section>`;
  }

  return head + kpis + `<section class="mod"><div class="grid2e">
    <div class="card"><div class="ct">${esc(bName)} · 专属分平台走势<span class="cs">${range.start===range.end&&!monthly?'单日自动展示近 7 日脉冲并高亮当日★':pfPeriodLabel(range)}</span>${pfChartTools()}</div><div class="pf-trend-legend">${[...c.pIdx].map(pi=>`<span><i style="background:${PLAT_COL[c.src.plats[pi]]}"></i>${c.src.plats[pi]}</span>`).join('')}</div><div class="chart" id="pfMainChart"></div>
      <div style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px;flex:1;display:flex;flex-direction:column"><div class="ct" style="margin-bottom:6px">${esc(bName)} · 具体系列结构<span class="cs">按人工清单/词典归类的真实系列</span></div>${serTbl}</div>
    </div>
    ${prodCard}
  </div></section>${snakeSection}<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,sel,id)}</details>`;
}

function drawPfDaily(c) {
  const range=pfViewRange(c), monthly=!pfDayMode(c);
  if(S.view==='ulike') {
    const ownId=c.ind.brands.findIndex(n=>isOwnBrand(n));
    pfDrawDualCompare('pfDualChart',c,ownId>=0?ownId:null,pfGetPeers(),range);
  } else if(S.view==='overview') {
    pfDrawSingleChart('pfMainChart',c,'platform',{t:'行业'},range,monthly,225);
  } else if(S.view==='compete') {
    const tk=S.pfTrendKind||'brand', tt=S.pfTrendTarget;
    if(tt) pfDrawSingleChart('pfMainChart',c,tk,tt,range,monthly,195);
    else pfDrawSingleChart('pfMainChart',c,'platform',{t:'行业'},range,monthly,195);
  } else if(S.view==='brand') {
    pfDrawSingleChart('pfMainChart',c,'brand',{b:S.brand},range,monthly,200);
  }
}

document.addEventListener('click',e=>{
  const starBtn=e.target.closest('button[data-pf-star]');
  if(starBtn){ e.stopPropagation(); const n=starBtn.dataset.pfStar; PF_STARS.has(n)?PF_STARS.delete(n):PF_STARS.add(n); pfSaveStars(); render(); return; }
  const sortTh=e.target.closest('th[data-pf-sort]');
  if(sortTh){ const k=sortTh.dataset.pfSort; if(S.pfSortKey===k) S.pfSortDir=-(S.pfSortDir||-1); else {S.pfSortKey=k;S.pfSortDir=-1;} render(); return; }
  const rmPeer=e.target.closest('button[data-pf-rm-peer]');
  if(rmPeer){ e.stopPropagation(); pfTogglePeer(rmPeer.dataset.pfRmPeer); render(); return; }
  const peerEl=e.target.closest('[data-pf-peer]');
  if(peerEl && !e.target.closest('button')){ pfTogglePeer(peerEl.dataset.pfPeer); render(); return; }
  const rowBrand=e.target.closest('tr[data-pf-row-brand], .own-pin-foot[data-pf-row-brand]');
  if(rowBrand && !e.target.closest('button')) {
    const bid=+rowBrand.dataset.pfRowBrand, bn=ctx().ind.brands[bid];
    S.pfLinkedBrand=bid; S.pfCpFilterBrand=S.pfCpFilterBrand===bid?null:bid;
    S.pfTrendKind='brand'; S.pfTrendTarget={b:bn,label:bn};
    if(!isOwnBrand(bn)) pfTogglePeer(bn);
    render(); return;
  }
  const pickB=e.target.closest('tr[data-pf-pick-brand]');
  if(pickB && !e.target.closest('button')) {
    const bid=+pickB.dataset.pfPickBrand, bn=ctx().ind.brands[bid];
    S.pfLinkedBrand=bid; S.pfTrendKind='brand'; S.pfTrendTarget={b:bn,label:bn}; render(); return;
  }
  const pickS=e.target.closest('tr[data-pf-pick-series]');
  if(pickS) {
    const key=decodeURIComponent(pickS.dataset.pfPickSeries), [b,s]=JSON.parse(key);
    S.pfTrendKind='series'; S.pfTrendTarget={key,b,s,label:`${b} · ${s}`}; render(); return;
  }
  const pickP=e.target.closest('tr[data-pf-pick-prod]');
  if(pickP) {
    const obj=JSON.parse(decodeURIComponent(pickP.dataset.pfPickProd));
    S.pfTrendKind='product'; S.pfTrendTarget={...obj,label:obj.t||obj.id}; render(); return;
  }
  const serRow=e.target.closest('tr[data-pf-series]');
  if(serRow) {
    const key=decodeURIComponent(serRow.dataset.pfSeries);
    S.pfLinkedSeries=S.pfLinkedSeries===key?null:key; render(); return;
  }
  const button=e.target.closest('button'); if(!button)return; const d=button.dataset;
  if(d.pfQuickPrev!==undefined) { S.pfCmpMode='prev'; S.pfCmpUserSet=true; S.pfAutoFallbackPrev=false; }
  else if(d.pfQuickYoy!==undefined) { S.pfCmpMode='yoy'; S.pfCmpUserSet=true; S.pfAutoFallbackPrev=false; }
  else if(d.pfGapTab) { S.pfGapTab=d.pfGapTab; }
  else if(d.pfListTab) { S.pfListTab=d.pfListTab; }
  else if(d.pfToggleMatrix!==undefined) { S.pfMatrixMode=!S.pfMatrixMode; }
  else if(d.pfDualMetric) { S.pfDualMetric=d.pfDualMetric; }
  else if(d.pfGrain) {S.pfGrain=d.pfGrain;if(d.pfGrain==='month'){S.mode='mat';S.end=ctx().src.months.at(-1);}else{S.pfPreset=pfInitialPreset();}}
  else if(d.pfCpDim) { S.pfCpDim=d.pfCpDim; }
  else if(d.pfClearFilter!==undefined) { S.pfCpFilterBrand=null; }
  else if(d.pfPlat) {
    const c=ctx(); S.plats=d.pfPlat==='all'?new Set(c.src.plats):new Set([d.pfPlat==='tm'?c.src.plats[0]:c.src.plats[1]]);
  }
  else if(d.pfClearSeries!==undefined) { S.pfLinkedSeries=null; }
  else if(d.pfChartType) S.pfChartType=d.pfChartType;
  else if(d.pfShowValues!==undefined) S.pfShowValues=!S.pfShowValues;
  else if(d.pfRetryProducts!==undefined) {for(const [key,v] of PF_PRODUCT_CACHE)if(v.error)PF_PRODUCT_CACHE.delete(key);}
  else return;
  render();
});
document.addEventListener('input',e=>{
  if(e.target.id==='pfSearchBox'){ S.pfSearch=e.target.value; render(); const el=document.getElementById('pfSearchBox'); if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);} }
});
document.addEventListener('change',e=>{
  const id=e.target.id;
  if(id==='presetSel') { S.pfPreset=e.target.value; if(S.pfPreset!=='custom'){ const r=pfRange(); S.pfStart=r.start; S.pfEnd=r.end; } render(); return; }
  if(id==='cmpPresetSel') { S.pfCmpMode=e.target.value; S.pfCmpUserSet=true; S.pfAutoFallbackPrev=false; render(); return; }
  if(['pfBrandLimit','pfProductLimit'].includes(id)){S[id]=e.target.value==='all'?'all':+e.target.value;render();return;}
  if(id==='pfBrandSel') { S.brand=ctx().ind.brands[+e.target.value];S.pfLinkedBrand=+e.target.value;S.pfLinkedSeries=null;render();return; }
  if(['dayStart','dayEnd'].includes(id)) {
    const start=document.getElementById('dayStart').value,end=document.getElementById('dayEnd').value,error=document.getElementById('dayError');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end||end>pfYesterday()||start<'2023-01-01') {
      if(error){error.textContent='请选择有效日期：开始不晚于结束，结束最晚为昨日。';error.hidden=false;} return;
    }
    if(error) error.hidden=true; S.pfPreset='custom'; S.pfStart=start; S.pfEnd=end; render(); return;
  }
  if(['cmpStart','cmpEnd'].includes(id)) {
    const start=document.getElementById('cmpStart').value,end=document.getElementById('cmpEnd').value;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end) return;
    S.pfCmpMode='custom'; S.pfCmpUserSet=true; S.pfAutoFallbackPrev=false; S.pfCmpStart=start; S.pfCmpEnd=end; render(); return;
  }
});
document.addEventListener('error',e=>{if(e.target.matches?.('.pf-product-thumb img')){e.target.parentElement.innerHTML='<span>暂无</span>';}},true);
