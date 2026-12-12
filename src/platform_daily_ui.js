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
  const y=pfYesterday(), preset=S.pfPreset || '14';
  if(preset==='custom') return {start:S.pfStart || y,end:S.pfEnd || y};
  return {start:pfShift(y,preset==='7'?-6:preset==='14'?-13:preset==='30'?-29:0),end:y};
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
  if(!daily) {if(available)document.getElementById('modeSeg').innerHTML=[['mat','近12个月'],['m','单月'],['custom','自定义月份']].map(([key,name])=>`<button type="button" data-mode="${key}" aria-pressed="${S.mode===key}">${name}</button>`).join('');return;}
  const range=pfRange(), preset=S.pfPreset||'14', sel=pfSelection(c), old=pfComparison(c,sel);
  document.getElementById('dayPresets').innerHTML=[['yesterday','昨日'],['7','近7日'],['14','近14日'],['30','近30日'],['custom','自定义日期']].map(([key,name])=>`<button type="button" data-pf-preset="${key}" aria-pressed="${preset===key}">${name}</button>`).join('');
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
  const limit=S.pfBrandLimit||20,visible=limit==='all'?ranked:ranked.slice(0,+limit);
  const rows=visible.map(([b,v])=>({b,g:v[0],rank:ranked.findIndex(x=>x[0]===b)+1,prev:old?.byBrand.get(b)?.[0]??null}));
  return tbl('pf_brands','品牌比较',`全部 ${ranked.length} 个品牌 · 展示 ${visible.length} 个`,[
    {h:'排名',html:r=>r.rank,v:r=>r.rank},
    {h:'品牌',l:1,html:r=>`<button class="brand-link" type="button" data-pf-brand="${r.b}" aria-pressed="${S.pfLinkedBrand===r.b}" title="查看${esc(c.ind.brands[r.b])}的商品">${esc(c.ind.brands[r.b])}</button>`,v:r=>c.ind.brands[r.b]},
    {h:'GMV（退前）',html:r=>pfGmvBar(r.g,ranked[0]?.[1][0]),v:r=>Math.round(r.g*100)/100},
    {h:'金额占比',html:r=>pct(div(r.g,sel.total[0])),v:r=>p2(div(r.g,sel.total[0])),xh:'金额占比(%)'},
    {h:'同比',html:r=>r.prev===null?'—':delta(yoy(r.g,r.prev)),v:r=>r.prev===null?null:p2(yoy(r.g,r.prev)),xh:'同比(%)'}
  ],rows,{period:pfPeriodLabel(sel.range)+'_'+sel.coverage.map(x=>x.p).join('-')+'_'+(limit==='all'?'全部':'TOP'+limit),tools:pfLimitControl('pfBrandLimit','品牌展示数量',limit),rowCls:r=>S.pfLinkedBrand===r.b?'sel':'',note:'全部已采集品牌参与排名；点击品牌联动右侧商品，再次点击取消。金额占比分母含天猫榜单外推算金额，非完整行业份额。'});
}
function pfGmvBar(value,max){
  const width=max>0?Math.max(0,Math.min(100,value/max*100)):0;
  return `<span class="pf-gmv-bar" title="条长相对当前榜单最高 GMV"><span class="pf-gmv-fill" style="width:${width.toFixed(2)}%" aria-hidden="true"></span><span>${money(value)}</span></span>`;
}
function pfProductThumb(pi,row){
  const url=D.pf_products?.images?.[pi+'|'+row.id];
  return `<button class="pf-product-thumb" type="button" data-pf-product="${encodeURIComponent(pi+'|'+row.id)}" aria-label="查看${esc(row.t||row.id)}趋势">${url?`<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:'<span>暂无图</span>'}</button>`;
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
function pfRankPanels(c,sel=pfSelection(c,pfViewRange(c)),old=pfComparison(c,sel)) {
  const mode=S.pfAnalysisMode||'brand';
  const tabs=`<div class="seg" role="group" aria-label="平台分析维度">${[['brand','品牌'],['series','系列'],['product','商品']].map(([key,name])=>`<button type="button" data-pf-analysis="${key}" aria-pressed="${mode===key}">${name}</button>`).join('')}</div>`;
  return `<section class="mod pf-rank-section" id="pfRankings" aria-label="品牌系列商品排行榜"><div class="mh"><h2>竞品排行榜</h2>${tabs}<button class="xbtn" type="button" data-pf-jump="pfTrends">查看趋势</button></div><p class="pf-rank-period">${pfPeriodLabel(sel.range)} · ${sel.coverage.map(x=>x.p).join(' / ')} · 点击名称联动商品与趋势</p><div class="pf-rank-grid ${mode==='product'?'pf-product-only':''}">${mode==='product'?'':`<div class="pf-brands">${mode==='series'?pfSeriesTable(c,sel):pfBrandTable(c,sel,old)}</div>`}<div id="pfProducts" class="pf-products" aria-live="polite">${pfProductTable(c,sel.range)}</div></div></section>`;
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
function pfProductTable(c,range) {
  const available=[...c.pIdx];
  if(!available.includes(S.pfProductPlatform))S.pfProductPlatform=available[0];
  const pi=S.pfProductPlatform,name=c.src.plats[pi],brand=S.pfLinkedBrand==null?null:c.ind.brands[S.pfLinkedBrand];
  const tabs=`<div class="seg" role="group" aria-label="商品榜平台">${c.src.plats.map((p,i)=>`<button type="button" data-pf-product-platform="${i}" aria-pressed="${i===pi}" ${c.pIdx.has(i)?'':'disabled title="该平台未在全局筛选中选中"'}>${p}</button>`).join('')}</div>`;
  const series=S.pfLinkedSeries?JSON.parse(S.pfLinkedSeries)[1]:null;
  const selection=`<div class="pf-product-scope">${tabs}<span>${brand===null?'全部品牌':esc(brand)}${series?' / '+esc(series):''}</span>${series?'<button class="xbtn" type="button" data-pf-clear-series>清除系列</button>':''}${brand===null?'':`<button class="xbtn" type="button" data-pf-clear-brand>清除品牌</button>`}</div>`;
  const shell=body=>`<div class="card"><div class="ct">TOP商品<span class="cs">${esc(name)}</span></div>${selection}${body}</div>`;
  if(!D.pf_products)return shell('<p class="empty">商品榜数据暂未配置。</p>');
  const months=pfProductMonths(range),entries=months.map(([,m])=>PF_PRODUCT_CACHE.get(m.path));
  if(entries.some(x=>x?.error))return shell('<p class="pf-alert">商品数据加载失败，请重试。<button type="button" class="xbtn" data-pf-retry-products>重新加载</button></p>');
  if(entries.some(x=>!x?.data))return shell('<p class="empty" role="status">正在加载所选时段的商品榜…</p>');
  const chunks=entries.map(x=>x.data),result=pfProductRank(chunks,range,pi,brand,S.pfLinkedSeries||null);
  const limit=S.pfProductLimit||20,rows=limit==='all'?result.rows:result.rows.slice(0,+limit);
  const source=D.pf_products.platforms[name],wanted=pfDates(range.start,range.end),covered=new Set(source?.dates||[]);
  const n=wanted.filter(d=>covered.has(d)).length,denom=pfSelection({...c,pIdx:new Set([pi])},range);
  const missingAmounts=new Set(source?.missing_gmv_dates||[]),incomplete=wanted.some(d=>missingAmounts.has(d));
  const comparable=n===wanted.length&&!incomplete&&denom.complete&&denom.total[0]>0;
  const controls=pfLimitControl('pfProductLimit','商品展示数量',limit);
  const info=`${name} · ${result.rows.length} 个商品 · 展示 ${rows.length} 个`;
  const note=`商品数据截至 ${esc(source?.last_day||'暂无')}；所选时段覆盖 ${n}/${wanted.length} 天${n<wanted.length||incomplete?'，存在缺日或缺失金额，仅累计有效记录，市占暂不计算':''}。排名为所选平台同期已采集商品的整体排名，筛选品牌后不重新编号。商品市占＝商品 GMV ÷ 所选平台同期品牌榜金额${pi===0?'（含榜单外推算）':''}，不是品牌内占比或完整平台市占。`;
  const table=tbl('pf_products','TOP商品',info,[
    {h:'排名',html:r=>r.rank,v:r=>r.rank},
    {h:'商品',l:1,html:r=>`<div class="pf-product-cell">${pfProductThumb(pi,r)}<div class="pf-product-name"><button type="button" class="pf-product-link" data-pf-product="${encodeURIComponent(pi+'|'+r.id)}" aria-pressed="${S.pfSelectedProduct===pi+'|'+r.id}" title="${esc(r.t)}">${esc(r.t||r.id)}</button><small>${esc(r.b)} · ${esc(r.s)} · ${esc(r.id)}</small></div></div>`,v:r=>r.t},
    {h:'GMV（退前）',html:r=>pfGmvBar(r.g,result.rows[0]?.g),v:r=>Math.round(r.g*100)/100},
    {h:'商品市占',html:r=>comparable?pct(r.g/denom.total[0]):'—',v:r=>comparable?p2(r.g/denom.total[0]):null,xh:'商品市占(%)'}
  ],rows,{period:pfPeriodLabel(range)+'_'+name+'_'+(brand||'全部品牌')+'_'+(series||'全部系列')+'_'+(limit==='all'?'全部':'TOP'+limit),tools:controls,note,rowCls:r=>S.pfSelectedProduct===pi+'|'+r.id?'sel':'',
    rowAttr:r=>`data-product-id="${esc(r.id)}"`});
  EXP.pf_products.header=['排名','平台','商品ID','品牌','系列','商品','GMV（退前）','商品市占(%)'];
  EXP.pf_products.rows=rows.map(r=>[r.rank,name,r.id,r.b,r.s,r.t,Math.round(r.g*100)/100,comparable?p2(r.g/denom.total[0]):null]);
  return table.replace('<div class="tw">',selection+(rows.length?'':`<p class="empty">${n===0?'所选时段暂无商品榜数据':brand===null?'所选平台暂无可排名商品':'所选品牌在该平台和时段暂无商品榜记录'}。</p>`)+ '<div class="tw">');
}
function pfLoadProducts(c) {
  if(c.srcKey!=='pf'||!document.getElementById('pfProducts')||!D.pf_products)return;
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
    const box=document.getElementById('pfProducts'),active=ctx();
    if(box&&active.srcKey==='pf')render();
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
function pfSeriesTable(c,sel){
  const loaded=pfLoadedProducts(sel.range),brand=S.pfLinkedBrand==null?null:c.ind.brands[S.pfLinkedBrand];
  if(loaded.loading||loaded.error)return `<div class="card"><div class="ct">系列比较<span class="cs">仅当前 TOP20 品牌</span></div><p class="empty">${loaded.error?'系列所需商品数据加载失败，请在右侧重试。':'正在加载系列数据…'}</p></div>`;
  const eligible=pfTopBrandNames(c,sel),result=pfSeriesRank(loaded.chunks,sel.range,c.pIdx,eligible,brand),limit=S.pfSeriesLimit||20;
  if(S.pfLinkedSeries&&!result.all.some(r=>r.key===S.pfLinkedSeries))S.pfLinkedSeries=null;
  const rows=limit==='all'?result.rows:result.rows.slice(0,+limit);
  return tbl('pf_series','系列比较',`仅 TOP20 品牌 · ${brand?esc(brand)+' · ':''}${result.rows.length} 个已识别系列`,[
    {h:'排名',html:r=>r.rank,v:r=>r.rank},
    {h:'系列',l:1,html:r=>`<button class="brand-link" type="button" data-pf-series="${encodeURIComponent(r.key)}" aria-pressed="${S.pfLinkedSeries===r.key}">${esc(r.s)}</button><small class="pf-series-brand">${esc(r.b)}</small>`,v:r=>r.b+' '+r.s},
    {h:'商品数',html:r=>r.items.size,v:r=>r.items.size},
    {h:'GMV（退前）',html:r=>pfGmvBar(r.g,result.rows[0]?.g),v:r=>Math.round(r.g*100)/100}
  ],rows,{tools:pfLimitControl('pfSeriesLimit','系列展示数量',limit)+(brand?'<button type="button" class="xbtn" data-pf-clear-brand>全部TOP20品牌</button>':''),period:pfPeriodLabel(sel.range)+'_'+(brand||'TOP20品牌')+'_'+limit,rowCls:r=>S.pfLinkedSeries===r.key?'sel':'',note:`系列由既有人工清单和词典识别；TOP20品牌商品金额识别覆盖 ${result.total?pct(result.classified/result.total):'—'}。未归类商品不猜测系列，仍计入商品榜。${brand&&!eligible.includes(brand)?'当前选中品牌不在 TOP20，系列不统计。':''}`});
}
function pfTrendTargets(c,range,chunks){
  const sel=pfSelection(c,range),eligible=pfTopBrandNames(c,sel);
  const b=S.pfLinkedBrand==null?eligible[0]:c.ind.brands[S.pfLinkedBrand];
  const series=pfSeriesRank(chunks,range,c.pIdx,eligible,b||null);
  const chosenSeries=series.rows.find(r=>r.key===S.pfLinkedSeries)||series.rows[0]||null;
  const pi=c.pIdx.has(S.pfProductPlatform)?S.pfProductPlatform:[...c.pIdx][0];
  const products=pfProductRank(chunks,range,pi,S.pfLinkedBrand==null?null:b,S.pfLinkedSeries||null).rows;
  let product=products[0]||null;
  if(S.pfSelectedProduct&&S.pfSelectedProduct.startsWith(pi+'|')){
    const id=S.pfSelectedProduct.slice(2);
    product=products.find(r=>r.id===id)||chunks.flatMap(x=>x.items).find(item=>item.p===pi&&item.id===id)||{p:pi,id,t:'商品 '+id,b:'',s:'未归类'};
  }
  return {platform:{t:[...c.pIdx].map(i=>c.src.plats[i]).join(' / ')},brand:b?{b}:null,series:chosenSeries,product};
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
    const p=c.src.plats[pi],coverage=['brand','platform'].includes(kind)?c.src.coverage[p]:D.pf_products?.platforms[p],known=new Set(coverage?.dates||[]),missing=new Set(coverage?.missing_gmv_dates||[]),marketKnown=new Set(c.src.coverage[p]?.dates||[]);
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
function pfTrends(c){
  const range=pfViewRange(c),loaded=pfLoadedProducts(range),targets=pfTrendTargets(c,range,loaded.chunks),monthly=!pfDayMode(c);
  const cards=['platform','brand','series','product'].map(kind=>{
    const target=targets[kind],name={platform:'平台趋势',brand:'品牌趋势',series:'系列趋势',product:'商品趋势'}[kind];
    const label=!target?'暂无可用对象':kind==='brand'?target.b:kind==='series'?target.b+' · '+target.s:target.t;
    const waiting=['series','product'].includes(kind)&&(loaded.loading||loaded.error),data=pfTrendData(c,kind,target,range,loaded.chunks,monthly);
    const rows=data.labels.flatMap((day,i)=>data.series.map(s=>[day,s.name,s.values[i]===null?null:S.pfTrendMetric==='share'?p2(s.values[i]):Math.round(s.values[i]*100)/100]));
    const id='pf_trend_'+kind,metric=S.pfTrendMetric==='share'?'市占(%)':'GMV（退前）';
    EXP[id]={name:name+'_'+label.replace(/[\\/:*?"<>|]/g,'').slice(0,50)+'_'+pfPeriodLabel(range),header:[monthly?'月份':'日期','平台',metric],rows};
    const tableView=S.pfTrendViews?.[kind]==='table',detail=pfTrendTable(data,monthly);
    const legend=`<div class="pf-trend-legend">${data.series.map(s=>`<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
    const controls=`<div class="pf-chart-tools"><button class="xbtn" type="button" data-pf-trend-view="${kind}">${tableView?'切换成图':'切换成表'}</button><button class="xbtn" type="button" data-pf-fullscreen="${kind}" ${waiting?'disabled':''}>全屏</button><button class="xbtn" type="button" data-x="${id}" ${waiting?'disabled':''}>导出</button></div>`;
    return `<div class="card pf-trend-card" id="pfTrend_${kind}"><div class="ct">${name}${controls}</div><div class="pf-trend-object" title="${esc(label)}">${esc(label)}</div>${waiting?`<p class="empty">${loaded.error?'商品数据加载失败':'正在加载…'}</p>`:!target?`<p class="empty">${kind==='series'?'当前范围暂无已识别系列，仅统计 TOP20 品牌。':'点击榜单名称查看对应趋势。'}</p>`:tableView?detail:`${legend}<div class="chart" id="pfTrendChart_${kind}"></div>`}</div>`;
  }).join('');
  const chartType=S.pfTrendMetric==='share'?'line':S.pfChartType||'line';
  return `<section class="mod" id="pfTrends"><div class="mh"><h2>趋势分析</h2><span class="cs">${pfPeriodLabel(range)} · ${monthly?'按月':'按日'}</span><div class="seg" role="group" aria-label="趋势图类型">${[['line','折线图'],['stack','堆积柱状图']].map(([k,n])=>`<button type="button" data-pf-chart-type="${k}" aria-pressed="${chartType===k}" ${k==='stack'&&S.pfTrendMetric==='share'?'disabled title="市占按平台分别计算，使用折线展示"':''}>${n}</button>`).join('')}</div><div class="seg" role="group" aria-label="趋势指标">${[['gmv','GMV'],['share','市占']].map(([k,n])=>`<button type="button" data-pf-trend-metric="${k}" aria-pressed="${(S.pfTrendMetric||'gmv')===k}">${n}</button>`).join('')}</div><button class="xbtn" type="button" data-pf-show-values aria-pressed="${!!S.pfShowValues}">显示数值</button></div><div class="pf-trend-grid">${cards}</div><p class="note">点击下方名称更新趋势，未选择时展示榜首；缺失记录留空，数值过密时可全屏或切换成表。平台市占以所选平台总额为分母，其余市占以同平台同期品牌榜金额为分母；系列仅统计 TOP20 品牌。</p></section>`;
}
function pfTrendTable(data,monthly){
  return `<div class="tw pf-trend-table"><table><thead><tr><th class="l">${monthly?'月份':'日期'}</th>${data.series.map(s=>`<th>${esc(s.name)} ${S.pfTrendMetric==='share'?'市占':'GMV（退前）'}</th>`).join('')}</tr></thead><tbody>${data.labels.map((day,i)=>`<tr><td class="l">${day}</td>${data.series.map(s=>`<td class="n">${s.values[i]===null?'—':S.pfTrendMetric==='share'?pct(s.values[i]):money(s.values[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function pfDrawTrend(box,data,monthly,height=210){
  if(!box)return;
  const options={labels:data.labels.map(d=>monthly?d:d.slice(5)),series:data.series,height,fmt:S.pfTrendMetric==='share'?pct:money,showValues:!!S.pfShowValues};
  if(S.pfChartType==='stack'&&S.pfTrendMetric!=='share')stackedBars(box,{...options,share:false,missingAsGap:true,top:S.pfShowValues?money:null});else lineChart(box,options);
}
function pfOpenTrend(kind){
  if(!['platform','brand','series','product'].includes(kind))return;
  let dialog=document.getElementById('pfTrendDialog');
  if(!dialog){dialog=document.createElement('dialog');dialog.id='pfTrendDialog';dialog.className='pf-trend-dialog';document.body.append(dialog);dialog.addEventListener('close',()=>{document.body.style.overflow=S.pfBodyOverflow||'';S.pfZoomKind=null;});}
  const c=ctx(),range=pfViewRange(c),loaded=pfLoadedProducts(range),target=pfTrendTargets(c,range,loaded.chunks)[kind],monthly=!pfDayMode(c),data=pfTrendData(c,kind,target,range,loaded.chunks,monthly);
  const name={platform:'平台趋势',brand:'品牌趋势',series:'系列趋势',product:'商品趋势'}[kind],label=!target?'暂无可用对象':kind==='brand'?target.b:kind==='series'?target.b+' · '+target.s:target.t;
  if(S.pfZoomKind!==kind)S.pfZoomView=S.pfTrendViews?.[kind]||'chart';S.pfZoomKind=kind;
  const table=S.pfZoomView==='table',type=S.pfTrendMetric==='share'?'line':S.pfChartType||'line';
  dialog.innerHTML=`<div class="pf-zoom-head"><div><h2>${name} · ${esc(label)}</h2><p>${pfPeriodLabel(range)} · ${monthly?'按月':'按日'} · ${S.pfTrendMetric==='share'?'市占':'GMV（退前）'}</p></div><button class="xbtn" type="button" data-pf-zoom-close autofocus>退出全屏</button></div><div class="pf-zoom-controls"><div class="seg" role="group" aria-label="全屏图形类型">${[['line','折线图'],['stack','堆积柱状图']].map(([k,n])=>`<button type="button" data-pf-zoom-type="${k}" aria-pressed="${type===k}" ${k==='stack'&&S.pfTrendMetric==='share'?'disabled':''}>${n}</button>`).join('')}</div><button class="xbtn" type="button" data-pf-zoom-values aria-pressed="${!!S.pfShowValues}">显示数值</button><button class="xbtn" type="button" data-pf-zoom-view>${table?'切换成图':'切换成表'}</button><button class="xbtn" type="button" data-x="pf_trend_${kind}">导出</button></div><div class="pf-trend-legend">${data.series.map(s=>`<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div><div class="pf-zoom-content">${table?pfTrendTable(data,monthly):'<div id="pfZoomChart" class="chart"></div>'}</div>`;
  if(!dialog.open){S.pfBodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden';dialog.showModal();}
  if(!table)requestAnimationFrame(()=>{const box=document.getElementById('pfZoomChart');pfDrawTrend(box,data,monthly,Math.max(280,dialog.querySelector('.pf-zoom-content').clientHeight-10));box?.querySelector('svg')?.setAttribute('aria-label',name+' · '+label);});
}
function drawPfTrends(c){
  const range=pfViewRange(c),chunks=pfLoadedProducts(range).chunks,targets=pfTrendTargets(c,range,chunks),monthly=!pfDayMode(c);
  for(const kind of ['platform','brand','series','product']){
    const box=document.getElementById('pfTrendChart_'+kind);if(!box)continue;
    const data=pfTrendData(c,kind,targets[kind],range,chunks,monthly);
    pfDrawTrend(box,data,monthly);
    box.querySelector('svg')?.setAttribute('aria-label',({platform:'平台',brand:'品牌',series:'系列',product:'商品'}[kind])+'所选时段趋势');
  }
}
function vPfDaily(c) {
  const range=pfViewRange(c),all=pfSelection(c,range), ranked=[...all.byBrand].filter(([b])=>b!==c.ind.unknown).sort((a,b)=>b[1][0]-a[1][0]);
  if(S.pfLinkedSeries&&!pfTopBrandNames(c,all).includes(JSON.parse(S.pfLinkedSeries)[0]))S.pfLinkedSeries=null;
  let brand=null, heading='';
  if(S.view==='price') return naCard('平台后台没有价格带数据','日度来源为品牌榜单，价格带分析请切换久谦。');
  if(S.view==='brand') {
    const options=ranked.map(([b])=>b);
    let id=c.ind.brands.indexOf(S.brand);
    if(id<0) id=options[0]??null;
    if(id!==null&&!options.includes(id))options.unshift(id);
    brand=id; if(id!==null) {S.brand=c.ind.brands[id];S.pfLinkedBrand=id;}
    heading=`<div class="focus" style="--fc:var(--amber)"><div><span class="lab">平台后台 · 查看品牌</span><select id="pfBrandSel" aria-label="日度品牌">${options.slice(0,60).map((b,idx)=>`<option value="${b}" ${b===brand?'selected':''}>${idx<20?`TOP${idx+1} · `:''}${esc(c.ind.brands[b])}</option>`).join('')}</select></div><span class="hint"><a href="#compete" class="brand-link" style="margin-right:12px">返回品牌比较</a><button type="button" class="xbtn" data-src="jq">切久谦看策略与新品轴</button></span></div>`;
  }
  const sel=brand===null?all:pfSelection(c,range,brand), old=pfComparison(c,sel,brand);
  const scope=brand===null?'平台后台':c.ind.brands[brand];
  const coverage=pfCoverageText(sel);
  if(!all.any) return heading+`<div class="empty"><h3>所选日期暂无平台数据</h3><p>${pfPeriodLabel(sel.range)}；${coverage}。当前已更新至 ${esc(c.src.cutoff)}，可修改日期查看已采集数据。</p></div>`;
  if(brand!==null&&!sel.byBrand.has(brand))return heading+`<div class="empty"><h3>所选品牌暂无榜单记录</h3><p>${esc(scope)} · ${pfPeriodLabel(sel.range)}。没有记录不能解释为实际销售额为零，可更改日期或平台继续查看。</p></div>`;
  const metric=(name,value,sub)=>`<div class="kpi"><div class="k">${name}</div><div class="v">${value}</div><div class="d">${sub}</div></div>`;
  const kpis=metric(`${esc(scope)} GMV（退前）`,money(sel.total[0]),old?`同比 ${delta(yoy(sel.total[0],old.total[0]))}`:'同比 — · 同期覆盖不足')+
    sel.coverage.map(x=>{const g=sel.sums.get(x.pi)?.[0];return metric(`${x.p} GMV（退前）`,g===undefined?'—':money(g),`${sel.days.length-x.missing.length}/${sel.days.length} 天有数据`);}).join('')+
    (brand===null?metric('第一品牌',ranked.length?esc(c.ind.brands[ranked[0][0]]):'—',ranked.length?'金额占比 '+pct(ranked[0][1][0]/sel.total[0]):'无记录'):metric('金额占比',pct(div(sel.total[0],all.total[0])),'当前日期与所选平台'));
  const warn=sel.complete?'':'<p class="pf-alert" role="status">所选范围存在缺日，金额仅累计已采集日期，不代表完整时段；同比不计算。</p>';
  const productHistory=D.pf_products?.history_pending?`<p class="note">商品历史已取得：${Object.entries(D.pf_products.platforms).map(([p,v])=>`${esc(p)} ${v.first_day} 至 ${v.last_day}`).join('；')}。更早历史尚待补齐，系列与商品趋势不补零；品牌和平台趋势沿用完整的已采集品牌历史。</p>`:'';
  const chart=productHistory+pfTrends(c);
  const rankings=pfRankPanels(c,all,pfComparison(c,all));
  return heading+`<p class="concl"><span>${esc(scope)} · ${pfPeriodLabel(sel.range)} · ${coverage}</span></p>`+warn+`<div class="kpis pf-kpis">${kpis}</div>`+
    (S.view==='compete'?rankings+chart:chart+rankings)+
    `<details class="mod pf-market-detail"><summary>平台逐日明细与导出</summary>${pfDailyTable(c,sel,brand)}</details>`;
}
function drawPfDaily(c) {
  drawPfTrends(c);
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button');if(!button)return;const d=button.dataset;
  if(d.pfGrain) {S.pfGrain=d.pfGrain;if(d.pfGrain==='month'){S.mode='mat';S.end=ctx().src.months.at(-1);}else{S.pfPreset='14';}}
  else if(d.pfPreset) { const r=pfRange();S.pfPreset=d.pfPreset;S.pfStart=r.start;S.pfEnd=r.end; }
  else if(d.pfBrand!==undefined) { S.pfLinkedBrand=S.pfLinkedBrand===+d.pfBrand?null:+d.pfBrand;S.pfLinkedSeries=null;S.pfSelectedProduct=null;S.pfProductLimit=20; }
  else if(d.pfClearBrand!==undefined) {S.pfLinkedBrand=null;S.pfLinkedSeries=null;S.pfSelectedProduct=null;}
  else if(d.pfClearSeries!==undefined) {S.pfLinkedSeries=null;S.pfSelectedProduct=null;}
  else if(d.pfSeries!==undefined) {const key=decodeURIComponent(d.pfSeries),[brand]=JSON.parse(key);S.pfLinkedSeries=S.pfLinkedSeries===key?null:key;S.pfLinkedBrand=ctx().ind.brands.indexOf(brand);S.pfSelectedProduct=null;S.pfProductLimit=20;}
  else if(d.pfProduct!==undefined) S.pfSelectedProduct=decodeURIComponent(d.pfProduct);
  else if(d.pfProductPlatform!==undefined) {S.pfProductPlatform=+d.pfProductPlatform;S.pfProductLimit=20;S.pfSelectedProduct=null;}
  else if(d.pfAnalysis) S.pfAnalysisMode=d.pfAnalysis;
  else if(d.pfTrendMetric) S.pfTrendMetric=d.pfTrendMetric;
  else if(d.pfChartType) S.pfChartType=d.pfChartType;
  else if(d.pfShowValues!==undefined) S.pfShowValues=!S.pfShowValues;
  else if(d.pfTrendView){S.pfTrendViews||={};S.pfTrendViews[d.pfTrendView]=S.pfTrendViews[d.pfTrendView]==='table'?'chart':'table';}
  else if(d.pfFullscreen){pfOpenTrend(d.pfFullscreen);return;}
  else if(d.pfZoomClose!==undefined){document.getElementById('pfTrendDialog').close();return;}
  else if(d.pfZoomType||d.pfZoomValues!==undefined||d.pfZoomView!==undefined){const kind=S.pfZoomKind;if(d.pfZoomType)S.pfChartType=d.pfZoomType;else if(d.pfZoomValues!==undefined)S.pfShowValues=!S.pfShowValues;else S.pfZoomView=S.pfZoomView==='table'?'chart':'table';render();pfOpenTrend(kind);return;}
  else if(d.pfJump){document.getElementById(d.pfJump)?.scrollIntoView({behavior:'smooth',block:'start'});return;}
  else if(d.pfRetryProducts!==undefined) {for(const [key,v] of PF_PRODUCT_CACHE)if(v.error)PF_PRODUCT_CACHE.delete(key);}
  else return;
  render();
});
document.addEventListener('change',e=>{
  const id=e.target.id;
  if(['pfBrandLimit','pfProductLimit','pfSeriesLimit'].includes(id)){S[id]=e.target.value==='all'?'all':+e.target.value;render();return;}
  if(id==='pfBrandSel') { S.brand=ctx().ind.brands[+e.target.value];S.pfLinkedSeries=null;S.pfSelectedProduct=null;render();return; }
  if(!['dayStart','dayEnd'].includes(id))return;
  const start=document.getElementById('dayStart').value,end=document.getElementById('dayEnd').value;
  const error=document.getElementById('dayError');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end||end>pfYesterday()||start<'2023-01-01') {
    error.textContent='请选择有效日期：开始日期不晚于结束日期，结束日期最晚为昨日。';error.hidden=false;return;
  }
  error.hidden=true;S.pfPreset='custom';S.pfStart=start;S.pfEnd=end;render();
});
document.addEventListener('error',e=>{if(e.target.matches?.('.pf-product-thumb img')){e.target.parentElement.innerHTML='<span>暂无图</span>';}},true);
