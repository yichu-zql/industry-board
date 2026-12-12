/* 平台日视图 V5：支持选择时段 vs 对比时段、唯一顶部平台筛选、跨平台并列大表、三页签独立视图、Ulike 自有品牌高亮与 S 形新品时间线。 */
function pfDayMode(c) { return c.srcKey === 'pf' && D.daily?.pf && S.pfGrain !== 'month'; }
function pfShift(day, n) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
function pfYesterday() {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const get = t => parts.find(p=>p.type===t).value;
  return pfShift(`${get('year')}-${get('month')}-${get('day')}`,-1);
}
function pfDates(a,b) { const out=[]; for(let d=a;d<=b;d=pfShift(d,1)) out.push(d); return out; }
function pfLatestDay(c) { return c?.src?.cutoff || pfYesterday(); }
function pfRange() {
  const y=pfYesterday(), preset=S.pfPreset || 'yesterday';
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
function pfActiveCmp(c,sel,brand=null) {
  const cmpR=pfCmpRange(sel.range), old=pfSelection(c,cmpR,brand);
  return {cmpR, old, equalDays: sel.days.length===old.days.length, valid: sel.any && old.any};
}
function pfPeriodLabel(range) { return range.start===range.end ? range.start : `${range.start} 至 ${range.end}`; }
function pfCoverageText(sel) { return sel.coverage.map(x=>`${x.p} ${sel.days.length-x.missing.length}/${sel.days.length} 天`).join('；'); }

function pfDailyBar(c) {
  const errEl=document.getElementById('dayError'); if(errEl) errEl.hidden=true;
  const daily=pfDayMode(c), available=c.srcKey==='pf'&&!!D.daily?.pf;
  document.getElementById('fGrain').hidden=!available;
  document.getElementById('grainSeg').innerHTML=[['day','按日'],['month','按月']].map(([key,name])=>`<button type="button" data-pf-grain="${key}" aria-pressed="${daily===(key==='day')}">${name}</button>`).join('');
  document.getElementById('fMonthMode').hidden=daily;
  document.getElementById('fMonths').hidden=daily;
  document.getElementById('fDates').hidden=!daily;
  // 平台后台：顶部唯一平台切换（全部 / 仅天猫 / 仅抖音）
  if(c.srcKey==='pf') {
    const mode=c.pIdx.size===c.src.plats.length?'all':c.pIdx.has(0)?'tm':'dy';
    document.getElementById('platChips').innerHTML=`<div class="seg" role="group" aria-label="平台筛选">${[['all','全部'],['tm','仅天猫'],['dy','仅抖音']].map(([k,n])=>`<button type="button" data-pf-plat="${k}" aria-pressed="${mode===k}">${n}</button>`).join('')}</div>`;
  }
  if(!daily) {
    if(available) document.getElementById('modeSeg').innerHTML=[['mat','近12个月'],['m','单月'],['custom','自定义月份']].map(([key,name])=>`<button type="button" data-mode="${key}" aria-pressed="${S.mode===key}">${name}</button>`).join('');
    return;
  }
  const range=pfRange(), preset=S.pfPreset||'yesterday', cmpR=pfCmpRange(range), cmpMode=S.pfCmpMode||'yoy';
  const sel=pfSelection(c,range);
  const ps=document.getElementById('presetSel');
  if(ps) ps.innerHTML=[['yesterday','昨日'],['7','近7日'],['14','近14日'],['week','本周'],['month','本月'],['custom','自定义']].map(([k,n])=>`<option value="${k}" ${preset===k?'selected':''}>${n}</option>`).join('');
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
  document.getElementById('range').innerHTML=`<span>数据源 <span class="src">平台后台（退前）</span></span><span>数据截至 <b>${esc(c.src.cutoff)}</b></span><span>选择时段 <b>${pfPeriodLabel(range)}</b></span><span>对比时段 <b>${pfCmpLabel(cmpR)}</b></span><span>${pfCoverageText(sel)}</span>`;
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
  for(const pi of platforms) {
    const res=pfProductRank(chunks,range,pi,brand,series);
    res.rows.forEach(r=>list.push({...r,pi}));
  }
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
  if(ct==='stack' || cr.isPulse) {
    stackedBars(box,{labels,series:data.series,height,fmt:money,share:true,missingAsGap:false,showValues:!!S.pfShowValues,top:S.pfShowValues?money:null,tipHead:i=>data.labels[i]});
  } else {
    lineChart(box,{labels,series:data.series,height,fmt:money,showValues:!!S.pfShowValues});
  }
}

/* 跨平台排名市占总表（全平台 / 天猫 / 抖音，默认 TOP20，Ulike 整行高亮 + 榜外置底） */
function pfCrossMatrix(c,range,cmp) {
  const allCtx={...c,pIdx:new Set([0,1])}, curAll=pfSelection(allCtx,range), oldAll=pfSelection(allCtx,cmp.cmpR);
  const showAll=c.pIdx.size===2, showTm=c.pIdx.has(0), showDy=c.pIdx.has(1);
  const brandsAll=[...curAll.byBrand].filter(([b])=>b!==c.ind.unknown).map(([b,v])=>{
    const gAll=v[0], tm=(curAll.byBrandPlat.get(b+'|0')||[0])[0], dy=(curAll.byBrandPlat.get(b+'|1')||[0])[0];
    const gAll0=(oldAll.byBrand.get(b)||[0])[0], tm0=(oldAll.byBrandPlat.get(b+'|0')||[0])[0], dy0=(oldAll.byBrandPlat.get(b+'|1')||[0])[0];
    const gActive=showAll?gAll:showTm?tm:dy;
    return {b,name:c.ind.brands[b],gAll,tm,dy,gAll0,tm0,dy0,gActive};
  });
  const byAll=[...brandsAll].sort((a,b)=>b.gAll-a.gAll), byTm=[...brandsAll].sort((a,b)=>b.tm-a.tm), byDy=[...brandsAll].sort((a,b)=>b.dy-a.dy);
  brandsAll.forEach(x=>{x.rkAll=byAll.indexOf(x)+1;x.rkTm=x.tm>0?byTm.indexOf(x)+1:null;x.rkDy=x.dy>0?byDy.indexOf(x)+1:null;});
  const ranked=[...brandsAll].sort((a,b)=>b.gActive-a.gActive);
  const limit=S.pfBrandLimit||20, visible=limit==='all'?ranked:ranked.slice(0,+limit);
  const totAll=curAll.total[0], totTm=(curAll.sums.get(0)||[0])[0], totDy=(curAll.sums.get(1)||[0])[0];
  const totAll0=oldAll.total[0], totTm0=(oldAll.sums.get(0)||[0])[0], totDy0=(oldAll.sums.get(1)||[0])[0];
  const own=ranked.find(x=>isOwnBrand(x.name)), ownIn=visible.some(x=>isOwnBrand(x.name));
  const selId=S.pfLinkedBrand!=null?S.pfLinkedBrand:(ranked[0]?.b??null);
  S.pfLinkedBrand=selId;

  const grpHead=`<tr class="grp-head"><th rowspan="2" class="l" style="min-width:130px;z-index:4">品牌（点名深挖 / 点行联动）</th>
    ${showAll?'<th colspan="5" class="g-all">全平台（天猫 + 抖音）</th>':''}
    ${showTm?'<th colspan="4" class="g-tm">天猫</th>':''}
    ${showDy?'<th colspan="4" class="g-dy">抖音</th>':''}</tr>
    <tr class="sub-head">
    ${showAll?'<th class="sep">排名</th><th>市占率</th><th>份额变动</th><th>GMV（退前）</th><th>较对比</th>':''}
    ${showTm?'<th class="sep">排名</th><th>市占率</th><th>GMV（退前）</th><th>较对比</th>':''}
    ${showDy?'<th class="sep">排名</th><th>市占率</th><th>GMV（退前）</th><th>较对比</th>':''}</tr>`;

  const totRow=`<tr class="total"><td class="l">行业 Total</td>
    ${showAll?`<td class="n sep">0</td><td class="n">100.0%</td><td class="n">—</td><td class="n">${money(totAll)}</td><td class="n">${delta(yoy(totAll,totAll0))}</td>`:''}
    ${showTm?`<td class="n sep">0</td><td class="n">100.0%</td><td class="n">${money(totTm)}</td><td class="n">${delta(yoy(totTm,totTm0))}</td>`:''}
    ${showDy?`<td class="n sep">0</td><td class="n">100.0%</td><td class="n">${money(totDy)}</td><td class="n">${delta(yoy(totDy,totDy0))}</td>`:''}</tr>`;

  const rowHtml=r=>`<tr class="click ${isOwnBrand(r.name)?'own-row':''} ${r.b===selId?'sel':''}" data-pf-row-brand="${r.b}">
    <td class="l">${brandGoHtml(r.name)}</td>
    ${showAll?`<td class="n sep">${r.rkAll}</td><td class="n">${pct(div(r.gAll,totAll))}</td><td class="n">${delta(dpp(div(r.gAll,totAll),div(r.gAll0,totAll0)),'pp')}</td><td class="n"><b>${money(r.gAll)}</b></td><td class="n">${delta(yoy(r.gAll,r.gAll0))}</td>`:''}
    ${showTm?`<td class="n sep">${r.rkTm??'—'}</td><td class="n">${pct(div(r.tm,totTm))}</td><td class="n">${money(r.tm)}</td><td class="n">${r.tm>0?delta(yoy(r.tm,r.tm0)):'—'}</td>`:''}
    ${showDy?`<td class="n sep">${r.rkDy??'—'}</td><td class="n">${pct(div(r.dy,totDy))}</td><td class="n">${money(r.dy)}</td><td class="n">${r.dy>0?delta(yoy(r.dy,r.dy0)):'—'}</td>`:''}</tr>`;

  EXP.pf_matrix={
    name:`吹风机_跨平台排名市占_${pfPeriodLabel(range)}`,
    header:['品牌','全平台排名','全平台市占(%)','全平台GMV(退前)','全平台较对比(%)','天猫排名','天猫市占(%)','天猫GMV(退前)','天猫较对比(%)','抖音排名','抖音市占(%)','抖音GMV(退前)','抖音较对比(%)'],
    rows:visible.map(r=>[r.name,r.rkAll,p2(div(r.gAll,totAll)),Math.round(r.gAll),p2(yoy(r.gAll,r.gAll0)),r.rkTm,p2(div(r.tm,totTm)),Math.round(r.tm),p2(yoy(r.tm,r.tm0)),r.rkDy,p2(div(r.dy,totDy)),Math.round(r.dy),p2(yoy(r.dy,r.dy0))])
  };
  const ownPin=(own&&!ownIn)?`<div class="own-pin-foot" data-pf-row-brand="${own.b}"><div><b>第 ${own.rkAll} 名 · Ulike</b><span class="own-badge">自有 · 榜外置底</span> <span class="note" style="margin:0 0 0 6px">全平台 ${money(own.gAll)} · 天猫#${own.rkTm??'—'} · 抖音#${own.rkDy??'—'}</span></div><div class="num">${delta(yoy(own.gAll,own.gAll0))}</div></div>`:'';
  return `<div class="card pf-matrix"><div class="ct">跨平台排名市占总表（默认 TOP20 · 较对比：${esc(pfCmpLabel(cmp.cmpR))}）<span class="cs">点击品牌名直接跳转品牌深挖；点击行空白处联动下方走势与商品</span>${pfLimitControl('pfBrandLimit','品牌数量',limit)}<button class="xbtn" type="button" data-x="pf_matrix">导出 Excel</button></div><div class="tw"><table><thead>${grpHead}</thead><tbody>${totRow}${visible.map(rowHtml).join('')}</tbody></table></div>${ownPin}</div>`;
}

/* 紧凑 TOP20 商品表（去除重复平台选择器、单品牌内不标红吓人） */
function pfCompactProducts(c,range,brandName,seriesKey=null,opts={}) {
  const loaded=pfLoadedProducts(range);
  const shell=body=>`<div class="card pf-compact"><div class="ct">${esc(opts.title||`${brandName||'全行业'} · TOP20 商品`)}<span class="cs">${opts.sub||'跟随顶部平台筛选'}</span>${opts.tools||''}</div>${body}</div>`;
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

/* 三页签独立视图：行业大盘 / 竞品格局 / 品牌深挖 */
function vPfDaily(c) {
  if(S.view==='price') return naCard('平台后台没有价格带数据','日度来源为品牌榜单，价格带分析请切换久谦。');
  const range=pfViewRange(c), all=pfSelection(c,range), cmp=pfActiveCmp(c,all), monthly=!pfDayMode(c);
  if(!all.any) return `<div class="empty"><h3>所选日期暂无平台数据</h3><p>${pfPeriodLabel(range)}；当前已更新至 ${esc(c.src.cutoff)}，可调整日期继续查看。</p></div>`;
  const ranked=[...all.byBrand].filter(([b])=>b!==c.ind.unknown).sort((a,b)=>b[1][0]-a[1][0]);
  const ownId=c.ind.brands.findIndex(n=>isOwnBrand(n));
  const ownRk=ownId>=0?ranked.findIndex(([b])=>b===ownId)+1:0, ownG=ownId>=0?(all.byBrand.get(ownId)||[0])[0]:0, ownG0=ownId>=0?(cmp.old.byBrand.get(ownId)||[0])[0]:0;
  const tmG=(all.sums.get(0)||[0])[0], dyG=(all.sums.get(1)||[0])[0], totG=all.total[0]||1;
  const tmG0=(cmp.old.sums.get(0)||[0])[0], dyG0=(cmp.old.sums.get(1)||[0])[0], totG0=cmp.old.total[0];

  /* 1. 行业大盘：总盘 KPI + 左侧分平台走势大图与渠道结构 + 右侧异动雷达与 Ulike 速报 */
  if(S.view==='overview') {
    const top1=ranked[0], movers=ranked.slice(0,30).map(([b,v])=>{const g0=(cmp.old.byBrand.get(b)||[0])[0]; return {b,n:c.ind.brands[b],g:v[0],y:yoy(v[0],g0),rk:ranked.findIndex(x=>x[0]===b)+1};}).filter(x=>x.y!=null);
    const upM=[...movers].sort((a,b)=>b.y-a.y).slice(0,4), dnM=[...movers].sort((a,b)=>a.y-b.y).slice(0,2);
    const kpis=`<div class="kpis pf-kpis">
      <div class="kpi"><div class="k">行业 GMV（退前）</div><div class="v">${money(all.total[0])}</div><div class="d">较对比 ${delta(yoy(all.total[0],totG0))}</div><div class="ratio-bar"><i style="width:${(tmG/totG*100).toFixed(1)}%;background:var(--p0)"></i><i style="width:${(dyG/totG*100).toFixed(1)}%;background:var(--p2)"></i></div></div>
      <div class="kpi"><div class="k">天猫 GMV（退前）</div><div class="v">${c.pIdx.has(0)?money(tmG):'—'}</div><div class="d">占 ${pct(div(tmG,totG))} · 较对比 ${delta(yoy(tmG,tmG0))}</div></div>
      <div class="kpi"><div class="k">抖音 GMV（退前）</div><div class="v">${c.pIdx.has(1)?money(dyG):'—'}</div><div class="d">占 ${pct(div(dyG,totG))} · 较对比 ${delta(yoy(dyG,dyG0))}</div></div>
      <div class="kpi"><div class="k">TOP1 与 Ulike（自有）</div><div class="v" style="font-size:18px;color:var(--own)">${ownRk?`Ulike 第 ${ownRk} 名`:'Ulike 暂未进榜'} <small>${ownG?money(ownG):''}</small></div><div class="d">TOP1 ${top1?esc(c.ind.brands[top1[0]])+' '+pct(top1[1][0]/totG):'—'}</div></div>
    </div>`;
    const platRows=[0,1].filter(pi=>c.pIdx.has(pi)).map(pi=>{const g=(all.sums.get(pi)||[0])[0], g0=(cmp.old.sums.get(pi)||[0])[0]; return `<tr><td class="l"><span class="dot" style="background:${PLAT_COL[c.src.plats[pi]]}"></span><b>${c.src.plats[pi]}</b></td><td class="n">${money(g)}</td><td class="n">${pct(div(g,totG))}</td><td class="n">${delta(yoy(g,g0))}</td></tr>`; }).join('');
    const radar=`<div class="pf-radar">
      ${ownId>=0?`<div class="pf-radar-item own"><div>${brandGoHtml('Ulike')}<div class="note" style="margin:2px 0 0">${ownRk?`当前第 ${ownRk} 名 · ${money(ownG)}（占 ${pct(div(ownG,totG))}）`:'当前时段暂未进榜'}</div></div><span class="pf-dpill ${yoy(ownG,ownG0)>=0?'up':'down'}">${dtext(yoy(ownG,ownG0))}</span></div>`:''}
      ${upM.filter(x=>!isOwnBrand(x.n)).slice(0,3).map(x=>`<div class="pf-radar-item"><div>${brandGoHtml(x.n)} <span class="note" style="margin:0 0 0 4px">第 ${x.rk} 名 · ${money(x.g)}</span></div><span class="pf-dpill up">${dtext(x.y)}</span></div>`).join('')}
      ${dnM.filter(x=>!isOwnBrand(x.n)).map(x=>`<div class="pf-radar-item"><div>${brandGoHtml(x.n)} <span class="note" style="margin:0 0 0 4px">第 ${x.rk} 名 · ${money(x.g)}</span></div><span class="pf-dpill down">${dtext(x.y)}</span></div>`).join('')}
      ${!movers.length?'<p class="note">对比时段暂无完整可比数据，可切换对比时段为「上个周期」查看短期涨跌异动。</p>':''}
    </div>`;
    return concl(`<b>${pfPeriodLabel(range)}</b> 吹风机行业退前 GMV <b>${money(all.total[0])}</b>（较对比 ${dtext(yoy(all.total[0],totG0))}），天猫 ${pct(div(tmG,totG))} / 抖音 ${pct(div(dyG,totG))}；${ownRk?`自有品牌 <b>Ulike</b> 位列第 <b>${ownRk}</b>（${money(ownG)}）。`:''}`)
      + kpis + `<section class="mod"><div class="grid2">
        <div class="card"><div class="ct">行业分平台走势<span class="cs">${range.start===range.end&&!monthly?'单日自动展示近 7 日脉冲并高亮当日★':pfPeriodLabel(range)}</span>${pfChartTools()}</div><div class="pf-trend-legend">${[...c.pIdx].map(pi=>`<span><i style="background:${PLAT_COL[c.src.plats[pi]]}"></i>${c.src.plats[pi]}</span>`).join('')}</div><div class="chart" id="pfMainChart"></div>
          <div style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px"><div class="tw"><table><thead><tr><th class="l">平台</th><th>GMV（退前）</th><th>占比</th><th>较对比</th></tr></thead><tbody>${platRows}</tbody></table></div></div>
        </div>
        <div class="card"><div class="ct">当期异动雷达（较对比涨跌）<span class="cs">点击品牌名直达「品牌深挖」</span></div>${radar}</div>
      </div></section>`
      + `<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,all,null)}</details>`;
  }

  /* 2. 竞品格局：上方跨平台并列大表（TOP10 高度）+ 下方图3式三层级全联动工作台（品牌/系列/商品 TOP20 + 实时联动趋势 + 关联商品） */
  if(S.view==='compete') {
    const matrix=pfCrossMatrix(c,range,cmp);
    const dim=S.pfCpDim||'brand';
    const filterBrand=S.pfCpFilterBrand!=null?c.ind.brands[S.pfCpFilterBrand]:null;
    const loaded=pfLoadedProducts(range), eligible=pfTopBrandNames(c,all);
    // 同步当前右侧趋势锁定目标
    if(!S.pfTrendTarget) {
      const defB=filterBrand||(ranked[0]?c.ind.brands[ranked[0][0]]:null);
      if(defB){ S.pfTrendKind='brand'; S.pfTrendTarget={b:defB,label:defB}; }
    }
    const tk=S.pfTrendKind||'brand', tt=S.pfTrendTarget||{};
    const kindLbl={brand:'品牌走势',series:'系列走势',product:'单品走势'}[tk]||'走势';
    // 左侧三切一榜单（品牌 / 系列 / 商品）
    let leftTbl='';
    if(dim==='brand') {
      const maxG=ranked[0]?.[1][0]||1;
      leftTbl=`<div class="tw" style="flex:1"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">品牌</th><th>GMV（退前）</th><th>占比</th><th>较对比</th></tr></thead><tbody>${ranked.slice(0,20).map(([b,v],i)=>{
        const bn=c.ind.brands[b], g0=(cmp.old.byBrand.get(b)||[0])[0];
        return `<tr class="click ${isOwnBrand(bn)?'own-row':''} ${tk==='brand'&&tt.b===bn?'sel':''}" data-pf-pick-brand="${b}"><td class="n muted" style="text-align:center">${i+1}</td><td class="l">${brandGoHtml(bn)}</td><td class="n">${pfGmvBar(v[0],maxG)}</td><td class="n">${pct(div(v[0],totG))}</td><td class="n">${delta(yoy(v[0],g0))}</td></tr>`;
      }).join('')}</tbody></table></div>`;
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
    // 右下关联商品（跟随所选品牌或系列，点击任一商品可切上方单品走势）
    const linkBrand=tk==='series'?tt.b:(filterBrand||(tk==='brand'?tt.b:null));
    const linkSeries=tk==='series'?tt.key:null;
    const subRows=loaded.chunks.length?pfMergedProducts(loaded.chunks,range,[...c.pIdx],linkBrand,linkSeries).slice(0,20):[];
    const subProdHtml=loaded.loading?'<p class="note">正在加载关联商品…</p>':subRows.length?`<div class="tw" style="flex:1"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">关联 TOP20 商品（点行看单品趋势）</th><th class="l">具体系列</th><th>GMV</th></tr></thead><tbody>${subRows.map(r=>`<tr class="click ${tk==='product'&&tt.id===r.id&&tt.p===r.pi?'sel':''}" data-pf-pick-prod="${encodeURIComponent(JSON.stringify({p:r.pi,id:r.id,t:r.t,b:r.b,s:r.s}))}"><td class="n muted" style="text-align:center">${r.rank}</td><td class="l"><div class="pf-product-cell">${pfProductThumb(r.pi,r)}<div class="pf-product-name"><span class="pf-product-link" title="${esc(r.t)}">${esc(r.t||r.id)}</span><small>${esc(c.src.plats[r.pi])} · ${esc(r.b)}</small></div></div></td><td class="l"><b>${esc(r.s||'未归类')}</b></td><td class="n"><b>${money(r.g)}</b></td></tr>`).join('')}</tbody></table></div>`:'<p class="note">当前筛选条件下暂无关联商品。</p>';

    return concl(`<b>${pfPeriodLabel(range)}</b> 对比 <b>${esc(pfCmpLabel(cmp.cmpR))}</b>：上方跨平台总表默认展示 TOP10 高度，点击品牌名↗直达深挖、点行联动下方；下方支持 <b>品牌 / 系列 / 商品</b> 三层级全联动趋势。`)
      + `<section class="mod">${matrix}</section>`
      + `<section class="mod"><div class="pf-cockpit">
        <div class="card pf-compact">
          <div class="ct"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span>TOP20 榜单</span>${filterBrand?`<span class="filter-chip">仅看：${esc(filterBrand)}<button type="button" data-pf-clear-filter>✕</button></span>`:''}</div><div class="seg" role="group" aria-label="竞品榜单维度">${[['brand','品牌'],['series','系列'],['product','商品']].map(([k,n])=>`<button type="button" data-pf-cp-dim="${k}" aria-pressed="${dim===k}">${n}</button>`).join('')}</div></div>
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
      + `<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,all,null)}</details>`;
  }

  /* 3. 品牌深挖：单品牌全景（具体真实系列 + 无红底商品表 + S 形久谦新品上市时间线） */
  const options=ranked.map(([b])=>b);
  let id=c.ind.brands.indexOf(S.brand);
  if(id<0) id=ownId>=0&&all.byBrand.has(ownId)?ownId:(options[0]??null);
  if(id!==null&&!options.includes(id)) options.unshift(id);
  const bName=id!==null?c.ind.brands[id]:'';
  if(id!==null){ S.brand=bName; S.pfLinkedBrand=id; }
  const sel=pfSelection(c,range,id), bCmp=pfActiveCmp(c,sel,id);
  const bTot=sel.total[0], bTot0=bCmp.old.total[0], bTm=(sel.sums.get(0)||[0])[0], bDy=(sel.sums.get(1)||[0])[0];
  const bTm0=(bCmp.old.sums.get(0)||[0])[0], bDy0=(bCmp.old.sums.get(1)||[0])[0];
  const rk=ranked.findIndex(([x])=>x===id)+1;
  const loaded=pfLoadedProducts(range), eligible=pfTopBrandNames(c,all);
  const serRes=loaded.chunks.length?pfSeriesRank(loaded.chunks,range,c.pIdx,[...new Set([...eligible,bName])],bName):{rows:[]};
  if(S.pfLinkedSeries && !serRes.rows.some(r=>r.key===S.pfLinkedSeries)) S.pfLinkedSeries=null;
  const serTbl=serRes.rows.length?`<div class="tw" style="max-height:220px"><table><thead><tr><th style="width:30px;text-align:center">#</th><th class="l">具体系列（点击过滤右侧）</th><th>商品数</th><th>GMV（退前）</th><th>占品牌</th></tr></thead><tbody>${serRes.rows.slice(0,15).map((r,i)=>`<tr class="click ${S.pfLinkedSeries===r.key?'sel':''}" data-pf-series="${encodeURIComponent(r.key)}"><td class="n muted" style="text-align:center">${i+1}</td><td class="l"><b>${esc(r.s)}</b></td><td class="n">${r.items.size}</td><td class="n">${money(r.g)}</td><td class="n">${pct(div(r.g,bTot))}</td></tr>`).join('')}</tbody></table></div>`:`<p class="note">${loaded.loading?'正在加载具体系列数据…':'当前所选时段暂无已识别系列记录。'}</p>`;

  const head=`<div class="focus" style="--fc:${isOwnBrand(bName)?'var(--own)':'var(--amber)'}">
    <div><span class="lab">平台后台 · 单品牌深挖（对比：${esc(pfCmpLabel(bCmp.cmpR))}）</span><select id="pfBrandSel" aria-label="日度品牌">${options.slice(0,60).map((b,idx)=>`<option value="${b}" ${b===id?'selected':''}>${idx<20?`TOP${idx+1} · `:''}${esc(c.ind.brands[b])}${isOwnBrand(c.ind.brands[b])?'（自有）':''}</option>`).join('')}</select></div>
    <span class="hint">${!isOwnBrand(bName)&&ownId>=0?`<button type="button" class="btn-own" data-jump-brand="Ulike" style="margin-right:8px">切至 Ulike（自有）</button>`:''}<button type="button" class="xbtn" data-src="jq">切久谦看完整策略报告</button></span>
  </div>`;
  const kpis=`<div class="kpis pf-kpis">
    <div class="kpi"><div class="k">${esc(bName)} GMV（退前）</div><div class="v">${money(bTot)}</div><div class="d">较对比 ${delta(yoy(bTot,bTot0))}</div><div class="ratio-bar"><i style="width:${(bTm/(bTot||1)*100).toFixed(1)}%;background:var(--p0)"></i><i style="width:${(bDy/(bTot||1)*100).toFixed(1)}%;background:var(--p2)"></i></div></div>
    <div class="kpi"><div class="k">大盘排名与占比</div><div class="v">${rk?`第 ${rk} 名`:'—'} <small>${pct(div(bTot,totG))}</small></div><div class="d">份额变动 ${delta(dpp(div(bTot,totG),div(bTot0,totG0)),'pp')}</div></div>
    <div class="kpi"><div class="k">天猫 GMV（退前）</div><div class="v">${c.pIdx.has(0)?money(bTm):'—'}</div><div class="d">占品牌 ${pct(div(bTm,bTot))} · 较对比 ${delta(yoy(bTm,bTm0))}</div></div>
    <div class="kpi"><div class="k">抖音 GMV（退前）</div><div class="v">${c.pIdx.has(1)?money(bDy):'—'}</div><div class="d">占品牌 ${pct(div(bDy,bTot))} · 较对比 ${delta(yoy(bDy,bDy0))}</div></div>
  </div>`;
  const activeSeriesName=S.pfLinkedSeries?JSON.parse(S.pfLinkedSeries)[1]:null;
  const prodCard=pfCompactProducts(c,range,bName,S.pfLinkedSeries,{title:`${bName} · TOP20 商品明细${activeSeriesName?`（${activeSeriesName}）`:''}`,sub:'中性底色紧凑展示，由顶部平台统一筛选',denom:bTot||1,maxH:470,tools:activeSeriesName?'<button type="button" class="xbtn" data-pf-clear-series>全部系列</button>':''});

  // 底部挂载久谦 S 形新品上市时间轴（明确备注来源久谦退后 GMV）
  let snakeSection='';
  if(D.items?.['hd|jq'] && D.sources?.jq) {
    const jqC={ind:D.ind.hd,srcKey:'jq',src:D.sources.jq,months:D.sources.jq.months,items:D.items['hd|jq'],pIdx:new Set([0,1,2]),subs:new Set([0]),endIdx:D.sources.jq.months.length-1,hasBand:true,B:bandsOf(D.ind.hd)};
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
  if(S.view==='overview') pfDrawSingleChart('pfMainChart',c,'platform',{t:'行业'},range,monthly,225);
  else if(S.view==='compete') {
    const tk=S.pfTrendKind||'brand', tt=S.pfTrendTarget;
    if(tt) pfDrawSingleChart('pfMainChart',c,tk,tt,range,monthly,195);
    else pfDrawSingleChart('pfMainChart',c,'platform',{t:'行业'},range,monthly,195);
  } else if(S.view==='brand') {
    pfDrawSingleChart('pfMainChart',c,'brand',{b:S.brand},range,monthly,200);
  }
}

document.addEventListener('click',e=>{
  const rowBrand=e.target.closest('tr[data-pf-row-brand], .own-pin-foot[data-pf-row-brand]');
  if(rowBrand && !e.target.closest('button')) {
    const bid=+rowBrand.dataset.pfRowBrand, bn=ctx().ind.brands[bid];
    S.pfLinkedBrand=bid; S.pfCpFilterBrand=S.pfCpFilterBrand===bid?null:bid;
    S.pfTrendKind='brand'; S.pfTrendTarget={b:bn,label:bn}; render(); return;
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
  if(d.pfGrain) {S.pfGrain=d.pfGrain;if(d.pfGrain==='month'){S.mode='mat';S.end=ctx().src.months.at(-1);}else{S.pfPreset='yesterday';}}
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
document.addEventListener('change',e=>{
  const id=e.target.id;
  if(id==='presetSel') { S.pfPreset=e.target.value; if(S.pfPreset!=='custom'){ const r=pfRange(); S.pfStart=r.start; S.pfEnd=r.end; } render(); return; }
  if(id==='cmpPresetSel') { S.pfCmpMode=e.target.value; render(); return; }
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
    S.pfCmpMode='custom'; S.pfCmpStart=start; S.pfCmpEnd=end; render(); return;
  }
});
document.addEventListener('error',e=>{if(e.target.matches?.('.pf-product-thumb img')){e.target.parentElement.innerHTML='<span>暂无</span>';}},true);
