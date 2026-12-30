/* Shared local presentation helpers. Derived values only; no model calculations. */
(function(root){
 const valid=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
 const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'');
 function compileQuery(query){
  const exact=query.normalize('NFKC').trim();
  if(/^\d{6}(?:\.(?:OF|SH|SZ))?$/i.test(exact)){
    const code=new RegExp('(^|[^0-9])'+exact.slice(0,6)+'(?:\\.(?:OF|SH|SZ))?(?![0-9])','i');
    return text=>code.test(String(text||'').normalize('NFKC'));
  }
  const tokens=query.trim().split(/\s+/).map(normalize).filter(Boolean);
  if(!tokens.length)return ()=>true;
  const [token]=tokens,parts=[];
  if(tokens.length===1)for(let i=2;i<=token.length-2;i++)parts.push([token.slice(0,i),token.slice(i)]);
  return text=>{
    const source=normalize(text);
    if(tokens.length>1)return tokens.every(t=>source.includes(t));
    return source.includes(token)||parts.some(([left,right])=>source.includes(left)&&source.includes(right));
  };
 }
 let lastQuery, lastMatcher;
 function matches(text,query){
   const value=String(query||'');
   if(value!==lastQuery){lastQuery=value;lastMatcher=compileQuery(value);}
   return lastMatcher(text);
 }
 function scale(values,{zero=true,steps=4}={}){
  const data=values.filter(valid).map(Number);let low=Math.min(...data,0),high=Math.max(...data,0);
  if(!zero&&data.length){low=Math.min(...data);high=Math.max(...data);}
  if(high===low){if(high===0)high=1;else{low-=Math.abs(high)*.1;high+=Math.abs(high)*.1;}}
  const rough=(high-low)/steps,power=10**Math.floor(Math.log10(rough));
  const step=[1,2,2.5,5,10].find(x=>x*power>=rough)*power;
  const min=Math.floor(low/step)*step,max=Math.ceil(high/step)*step;
  const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>Number((min+i*step).toPrecision(12)));
  return {min,max,step,ticks};
 }
 function dateLabel(date,spanDays){
  if(spanDays>1000)return date.slice(0,7);
  if(spanDays>160)return `${date.slice(0,7)} · Q${Math.ceil(Number(date.slice(5,7))/3)}`;
  return date.slice(5,10);
 }
 function quarterSlots(dates) {
  if (!dates.length) return [];
  const groups = new Map();
  dates.forEach((date, index) => {
   const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
   if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== date || (index && date <= dates[index-1])) throw Error('季度图报告日须有效、唯一且递增');
   const quarter = Number(date.slice(0,4)) * 4 + Math.floor((Number(date.slice(5,7)) - 1) / 3);
   if (!groups.has(quarter)) groups.set(quarter, []);
   groups.get(quarter).push(index);
  });
  const quarters = [...groups.keys()], first = quarters[0], count = quarters.at(-1) - first + 1;
  const slots = [];
  for (let offset = 0; offset < count; offset++) {
   const quarter = first + offset, label = Math.floor(quarter / 4) + ' Q' + (quarter % 4 + 1);
   const indices = groups.get(quarter) || [null];
   indices.forEach((index, i) => slots.push({index, label,
    start:(offset + i / indices.length) / count, end:(offset + (i + 1) / indices.length) / count}));
  }
  return slots;
 }
 // Report snapshots are separate columns: null is never an interpolated zero.
 function stackColumns(dates,values,{left=0,right=1,maxWidth=18}={}){
  if(dates.length!==values.length)throw Error('堆积图日期与数值行数不一致');
  const times=dates.map(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')?Date.parse(d):NaN);
  if(times.some((t,i)=>!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==dates[i]||(i&&t<=times[i-1])))throw Error('堆积图报告日期须有效、唯一且递增');
  const xs=times.map(t=>left+(times.at(-1)===times[0]?.5:(t-times[0])/(times.at(-1)-times[0]))*(right-left));
  return values.map((row,i)=>{
   const neighbours=[xs[i]-xs[i-1],xs[i+1]-xs[i]].filter(v=>Number.isFinite(v)&&v>0);
   const half=Math.min(maxWidth/2,neighbours.length?Math.min(...neighbours)*.4:maxWidth/2);
   const x=Math.max(left,xs[i]-half),end=Math.min(right,xs[i]+half),missing=[],bands=[];
   let total=0;const invalid=row.some(v=>typeof v==='number'&&Number.isFinite(v)&&v<0);
   row.forEach((value,j)=>{
    if(typeof value!=='number'||!Number.isFinite(value)){missing.push(j);return;}
    if(invalid)return;
    bands.push({layer:j,value,lower:total,upper:total+value});total+=value;
   });
   return {index:i,date:dates[i],center:xs[i],x,width:end-x,bands,missing,total,
    status:invalid?'invalid':!bands.length?'unavailable':missing.length?'partial':total===0?'zero':'available'};
  });
 }
 // Each band depends only on its own value and the availability of lower
 // bands. A missing upper component cannot invalidate a known lower area.
 // Explicit empty observations break the series; calendar distance alone is
 // not evidence of a missing report (some sources are semiannual/annual).
 function stackAreas(dates,values,{left=0,right=1,maxGapDays=Infinity,orderByCoverage=false}={}){
  if(!(right>left)||!(maxGapDays>0))throw Error('堆积面积图坐标或日期间隔无效');
  const count=Math.max(0,...values.map(r=>r.length));
  const order=Array.from({length:count},(_,i)=>i);
  if(orderByCoverage)order.sort((a,b)=>values.filter(r=>Number.isFinite(r[b])).length-values.filter(r=>Number.isFinite(r[a])).length||a-b);
  const rank=new Map(order.map((layer,i)=>[layer,i]));
  const reports=stackColumns(dates,values.map(r=>order.map(i=>r[i])),{left,right}),segments=[];
  reports.forEach(r=>{r.bands.forEach(b=>{b.layer=order[b.layer];});r.missing=r.missing.map(i=>order[i]);});
  for(const layer of order){
   let current=null;
   reports.forEach(r=>{
    const band=r.bands.find(b=>b.layer===layer);
    if(!band){current=null;return;}
    const signature=r.bands.filter(b=>rank.get(b.layer)<=rank.get(layer)).map(b=>b.layer).join(',');
    const previous=current?.reports.at(-1);
    if(!current||current.signature!==signature||(Date.parse(r.date)-Date.parse(previous.date))/86400000>maxGapDays){
     current={index:segments.length,signature,reports:[],bands:[{layer,points:[]}]};segments.push(current);
    }
    current.reports.push(r);
    current.bands[0].points.push({date:r.date,x:r.center,...band});
   });
  }
  segments.forEach(s=>{s.start=s.reports[0].date;s.end=s.reports.at(-1).date;});
  return {reports,segments,order};
 }
 root.ReviewCore={matches,normalize,scale,dateLabel,quarterSlots,stackColumns,stackAreas};
 if(typeof module!=='undefined')module.exports=root.ReviewCore;
})(typeof window==='undefined'?globalThis:window);
(function(root){
 const MIN_CORRELATION_RETURNS=12;
 function navSeries(points=[]){
  const values=new Map();
  for(const row of points){
   const date=Array.isArray(row)?row[0]:row?.date,value=Array.isArray(row)?row[1]:row?.fund;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||typeof value!=='number'||!Number.isFinite(value)||value<=0)continue;
   if(values.has(date)&&values.get(date)!==value)throw Error(`${date}存在冲突净值，暂不计算`);
   values.set(date,value);
  }
  return [...values].sort(([a],[b])=>a.localeCompare(b));
 }
 function monthlyReturns(points=[]){
  const nav=navSeries(points),ends=[];
  for(const point of nav){
   const month=point[0].slice(0,7);
   if(ends.at(-1)?.month===month)ends[ends.length-1]={month,point};
   else ends.push({month,point});
  }
  return ends.map((item,i)=>{
   const base=i?ends[i-1].point:nav[0],end=item.point;
   const value=end[0]>base[0]?end[1]/base[1]-1:null;
   const monthIndex=date=>Number(date.slice(0,4))*12+Number(date.slice(5,7));
   return {year:Number(item.month.slice(0,4)),month:Number(item.month.slice(5,7)),
    return:Number.isFinite(value)?value:null,start:base[0],end:end[0],partial:!i,
    crossMonth:Boolean(i&&monthIndex(end[0])-monthIndex(base[0])>1)};
  });
 }
function sliderYearTicks(dates) {
  if (dates.length < 2) return '';
  const first = Number(dates[0].slice(0, 4)), last = Number(dates.at(-1).slice(0, 4)), years = [];
  for (let year = first + 1; year <= last; year++) {
    const index = dates.findIndex(day => day >= `${year}-01-01`);
    if (index >= 0) years.push({year, position:index / (dates.length - 1) * 100});
  }
  const every = Math.max(1, Math.ceil(years.length / 7));
  return `<div class="performance-slider-years" aria-hidden="true">${years.filter((p,i)=>i % every === 0 && p.position > 2 && p.position < 98).map(p=>`<span style="left:${p.position}%">${p.year}</span>`).join('')}${years.map(p=>`<i style="left:${p.position}%"></i>`).join('')}</div>`;
}
 function scanValues(values){
   if(values.length<2)return null;
   let high=0, peak=null, trough=null, drawdown=0;
   for(let i=1;i<values.length;i++){
     if(values[i]>values[high])high=i;
     const loss=values[i]/values[high]-1;
     if(loss<drawdown){drawdown=loss;peak=high;trough=i;}
   }
   return {stats:{return:values.at(-1)/values[0]-1,drawdown},peak,trough};
 }
 function stats(values){return scanValues(values)?.stats ?? null;}
 // navSeries supplies the sorted, validated native NAVs. Only the two boundaries are shared.
 function navWindow(nav,start,end){
   const rows=nav.filter(([day])=>day>=start&&day<=end);
   const result=scanValues(rows.map(([,value])=>value));
   return {rows,stats:result?.stats ?? null,peakDate:rows[result?.peak]?.[0] ?? null,troughDate:rows[result?.trough]?.[0] ?? null};
 }
 function correlationSummary(a,b){
   if(a.length!==b.length)return {correlation:null,observations:0,invalidObservations:0,status:'unaligned',reason:'收益序列未按相同区间配对'};
   const pairs=a.flatMap((x,i)=>Number.isFinite(x)&&Number.isFinite(b[i])?[[x,b[i]]]:[]),n=pairs.length,invalid=a.length-n;
   const result={correlation:null,observations:n,invalidObservations:invalid,status:'available',reason:''};
   if(!n)return {...result,status:invalid?'nonfinite':'empty',reason:invalid?'共同收益区间均为非有限值':'没有有效共同收益区间'};
   if(n<MIN_CORRELATION_RETURNS)return {...result,status:'insufficient',reason:`仅${n}个有效共同收益区间，至少需要${MIN_CORRELATION_RETURNS}个${invalid?`；另排除${invalid}个非有限区间`:''}`};
   if(pairs.every(v=>v[0]===pairs[0][0])||pairs.every(v=>v[1]===pairs[0][1]))return {...result,status:'zero_variance',reason:'至少一只基金的区间收益无变化，相关性无定义'};
   const x=pairs.reduce((s,v)=>s+v[0]/n,0),y=pairs.reduce((s,v)=>s+v[1]/n,0);
   const dx=pairs.map(v=>v[0]-x),dy=pairs.map(v=>v[1]-y),sx=Math.max(...dx.map(Math.abs)),sy=Math.max(...dy.map(Math.abs));
   if(!sx||!sy)return {...result,status:'zero_variance',reason:'至少一只基金的区间收益无变化，相关性无定义'};
   let xx=0,yy=0,xy=0;for(let i=0;i<n;i++){const u=dx[i]/sx,v=dy[i]/sy;xx+=u*u;yy+=v*v;xy+=u*v;}
   const value=xy/Math.sqrt(xx*yy);
   if(!Number.isFinite(value))return {...result,status:'nonfinite',reason:'相关性计算得到非有限值'};
   return {...result,correlation:Math.max(-1,Math.min(1,value))};
 }
 function correlation(a,b){return correlationSummary(a,b).correlation;}
 function pairedNavCorrelation(left,right,start='0000-01-01',end='9999-12-31'){
   // Keep each fund's original consecutive intervals; intersect BOTH endpoints.
   // Intersecting NAV dates first would turn one-day and multi-day returns into a false pair.
   const intervals=points=>{
    const nav=navSeries(points),out=new Map();
    for(let i=1;i<nav.length;i++)if(nav[i-1][0]>=start&&nav[i][0]<=end)out.set(`${nav[i-1][0]}|${nav[i][0]}`,nav[i][1]/nav[i-1][1]-1);
    return out;
   };
   const a=intervals(left),b=intervals(right),keys=[...a.keys()].filter(k=>b.has(k));
   return {...correlationSummary(keys.map(k=>a.get(k)),keys.map(k=>b.get(k))),matchedIntervals:keys.length};
 }
 function compare(details,start='0000-01-01',end='9999-12-31'){
   const navs=details.map(d=>navSeries(d.nav)),maps=navs.map(nav=>new Map(nav));
  if(!maps.length)return {dates:[],series:[],correlations:[]};
  const common=[...maps[0].keys()].filter(day=>day<=end&&maps.every(m=>m.has(day))).sort();
  const i=common.findIndex(day=>day>=start);const dates=i<0?[]:common.slice(Math.max(0,i-1));
  if(dates.length<2)return {dates,series:[],correlations:[]};
   const series=maps.map((m,i)=>{const values=dates.map(d=>m.get(d));return {code:details[i].fund?.code,name:details[i].fund?.name,nav:navs[i],stats:navWindow(navs[i],dates[0],dates.at(-1)).stats,points:dates.map((d,j)=>[d,values[j]/values[0]-1]),returns:values.slice(1).map((v,j)=>v/values[j]-1)};});
   const correlationResults=series.map(a=>series.map(b=>pairedNavCorrelation(a.nav,b.nav,dates[0],dates.at(-1))));
   return {dates,series,correlationResults,correlations:correlationResults.map(row=>row.map(r=>r.correlation))};
 }
 Object.assign(root.ReviewCore,{compare,stats,sliderYearTicks,navWindow,correlation,correlationSummary,pairedNavCorrelation,MIN_CORRELATION_RETURNS,navSeries,monthlyReturns});
})(typeof window==='undefined'?globalThis:window);

;
/* Local lifecycle overlay. Historical state cells are derived by lifecycle_rules.py. */
(function (root) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const normalize = code => String(code || '').toUpperCase().replace(/^(\d{6})$/, '$1.OF');
  let rankPromise = null;
  function data() {
    const d = root.FUND_LIFECYCLE_DATA;
    if (d?.schema_version !== 1 || !d.records || !d.aliases) throw Error('基金状态资料未加载，请刷新重试。');
    return d;
  }
  function record(subject) {
    const d = data(), code = normalize(typeof subject === 'string' ? subject : subject?.code);
    return d.records[subject?.id] || d.records[d.aliases[code]] || null;
  }
  function canonicalCode(subject) {
    return record(subject)?.code || normalize(typeof subject === 'string' ? subject : subject?.code);
  }
  function status(subject, options = {}) {
    const d = data(), asOf = options.asOf || d.as_of, knownOn = options.knownOn || d.known_on;
    if (![asOf, knownOn].every(value => /^\d{4}-\d{2}-\d{2}$/.test(value))) throw Error('基金状态日期格式不正确。');
    const r = record(subject);
    if (r) {
      const cells = r.cells.filter(c => c.as_from <= asOf && c.known_from <= knownOn)
        .sort((a, b) => b.as_from.localeCompare(a.as_from) || b.known_from.localeCompare(a.known_from));
      if (!cells.length) throw Error('该历史日期的基金状态资料未生成。');
      return {...cells[0].status, as_of: asOf, known_on: knownOn};
    }
    const inception = typeof subject === 'object' ? subject?.inception_date : null;
    const eligible = !inception || inception <= asOf;
    return {state: eligible ? 'unverified_active' : 'not_established', as_of: asOf, known_on: knownOn,
      default_pool_eligible: eligible, filter_eligible: eligible, current_compare_eligible: eligible,
      history_available: true, verification: 'supplier_only_unverified', source_ids: [], reasons: []};
  }
  let lastEligibilityDates;
  function currentFlag(subject, key) {
    const d = data();
    if (!lastEligibilityDates || lastEligibilityDates.asOf !== d.as_of || lastEligibilityDates.knownOn !== d.known_on) {
      if (![d.as_of,d.known_on].every(v => /^\d{4}-\d{2}-\d{2}$/.test(v))) return status(subject)[key];
      lastEligibilityDates = {asOf:d.as_of,knownOn:d.known_on};
    }
    // Verified portfolios retain the complete point-in-time state calculation.
    // For unverified portfolios both current flags depend solely on the inception date.
    if (record(subject)) return status(subject)[key];
    return !subject?.inception_date || subject.inception_date <= d.as_of;
  }
  const currentEligible = subject => currentFlag(subject, 'default_pool_eligible');
  const currentCompareEligible = subject => currentFlag(subject, 'current_compare_eligible');
  function exitEvent(subject) {
    const s = status(subject);
    return record(subject)?.events.find(e => ['liquidation_start','contract_terminated','merger_exit','share_closed'].includes(e.kind) && e.effective_on === s.exit_effective_on) || null;
  }
  function label(subject) {
    return {liquidating: '清算中', terminated: '已终止', merged_out: '已合并退出', share_closed: '份额已关闭',
      not_established: '尚未成立', unverified_active: '存续待核', risk: '存续 · 已有风险公告'}[status(subject).state] || '状态待核';
  }
  function badge(subject) {
    return currentEligible(subject) ? '' : `<span class="lifecycle-badge">${esc(label(subject))}</span>`;
  }
  function notice(subject, requestedCode) {
    const s = status(subject), e = exitEvent(subject), r = record(subject);
    const alias = requestedCode && normalize(requestedCode) !== canonicalCode(subject)
      ? `<span>所选 ${esc(normalize(requestedCode))} 与 ${esc(canonicalCode(subject))} 为同一组合，以下保留代表份额资料。</span>` : '';
    if (!e) return `<details class="lifecycle-note" data-lifecycle-state="${esc(s.state)}"><summary>基金状态：${esc(label(subject))}</summary><p>目录观察日 ${esc(s.as_of)}；状态沿用供应商目录，合同与公告尚待逐只核实。</p>${alias}</details>`;
    const source = data().sources[e.source_id];
    return `<aside class="lifecycle-notice" data-lifecycle-state="${esc(s.state)}"><strong>${esc(r.name)} · ${esc(label(subject))}</strong><p>${e.last_operation_date?`最后运作日 ${esc(e.last_operation_date)} · `:'最后运作日待核 · '}${e.kind==="liquidation_start"?"清算开始":"状态生效"} ${esc(e.effective_on)} · 公告日 ${esc(e.published_on)}。</p><p>已退出当前筛选、排名和对比，历史净值与披露资料保留。<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">查看公告</a> · <a href="${esc(historicalComparisonLink(canonicalCode(subject)))}">历史净值对比</a></p>${!e.last_operation_date ? `<p>${e.verified && e.kind === 'liquidation_start' && validDate(e.effective_on) ? '历史净值按已核清算开始日前保留。' : '截断日期待核，保留可得历史净值。'}</p>` : ''}${alias}</aside>`;
  }
  function historicalComparisonLink(code) {
    const source = new URLSearchParams(root.location?.search || ''), params = new URLSearchParams({codes:code, mode:'history'});
    const cutoff = source.get('navDate') || new URLSearchParams(source.get('list') || '').get('navDate');
    if (validDate(cutoff)) params.set('navDate', cutoff);
    if (source.has('list')) params.set('list', source.get('list'));
    return `compare.html?${params}`;
  }
  function comparisonGroup(fund) {
    if (!fund) return null;
    const subtypeGroup = {
      '中长期纯债': 'pure_bond_long', '短期纯债': 'pure_bond_short',
      '一级债基': 'primary_bond', '二级债基': 'secondary_bond',
    };
    const bondGroups = Object.values(subtypeGroup);
    if (bondGroups.includes(fund.internal_category)) return fund.internal_category;
    if (Object.hasOwn(subtypeGroup,fund.subtype)) return subtypeGroup[fund.subtype];
    return ['active-equity', 'convertible-bond'].includes(fund.category) ? fund.category : null;
  }
  function comparisonCodes(codes, historical = false) {
    for (const code of codes) {
      if (!historical && !currentCompareEligible(code)) {
        const e = exitEvent(code);
        throw Error(`${normalize(code)} 已退出当前基金池${e ? `（${e.effective_on}开始清算）` : ''}；请改用“历史资料对比”。`);
      }
    }
    return [...new Set(codes.map(canonicalCode))];
  }
  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.length !== 10) return false;
    const year=Number(value.slice(0,4)), month=Number(value.slice(5,7)), day=Number(value.slice(8,10));
    if (month<1 || month>12 || day<1) return false;
    if (month===2) return day <= (year%4===0 && (year%100!==0 || year%400===0) ? 29 : 28);
    return day <= ([4,6,9,11].includes(month) ? 30 : 31);
  }
  function historicalNav(detail) {
    const e = exitEvent(detail.fund || detail.code);
    if (!e) return detail;
    if (validDate(e.last_operation_date)) return {...detail, nav: detail.nav.filter(row => row[0] <= e.last_operation_date)};
    // A verified liquidation start is a separate bound, never a fabricated last operation date.
    if (e.verified && e.kind === 'liquidation_start' && validDate(e.effective_on)) {
      return {...detail, nav: detail.nav.filter(row => row[0] < e.effective_on)};
    }
    return detail;
  }
  // A whole-directory threshold uses the same NAV date and period for thousands of funds.
  let lastWindowDate, lastWindowMonths, lastWindowStart;
  function windowValidity(firstDate, lastDate, months, inceptionDate = null) {
    const n = Number(months), label = n % 12 === 0 ? `${n / 12}年` : `${n}月`;
    if (!validDate(firstDate) || !Number.isInteger(n) || n <= 0) return {complete:false,requestedStart:null,label:`不足${label}`};
    if (lastDate !== lastWindowDate || n !== lastWindowMonths) {
      if (!validDate(lastDate)) return {complete:false,requestedStart:null,label:`不足${label}`};
      const date = new Date(lastDate + 'T00:00:00Z'), day = date.getUTCDate();
      date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() - n);
      const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth()+1,0)).getUTCDate();
      date.setUTCDate(Math.min(day,monthEnd));
      lastWindowStart = date.toISOString().slice(0,10);
      lastWindowDate = lastDate;
      lastWindowMonths = n;
    }
    const requestedStart = lastWindowStart;
    const complete = firstDate <= requestedStart && (firstDate===inceptionDate || !validDate(inceptionDate) || inceptionDate <= requestedStart);
    return {complete,requestedStart,label:complete ? `近${label}` : `不足${label}`};
  }
  function loadRanks() {
    if (root.FUND_LIFECYCLE_RANKS?.catalog_generated_at === data().catalog_generated_at) return Promise.resolve(root.FUND_LIFECYCLE_RANKS);
    if (!rankPromise) rankPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      let ended = false;
      const finish = error => {
        if (ended) return;
        ended = true;
        clearTimeout(timer); script.remove();
        if (error) reject(error);
        else if (root.FUND_LIFECYCLE_RANKS?.catalog_generated_at !== data().catalog_generated_at) reject(Error('同类排名版本与目录不一致。'));
        else resolve(root.FUND_LIFECYCLE_RANKS);
      };
      const timer = setTimeout(() => finish(Error('同类排名加载超时，请刷新重试。')), 15000);
      script.src = 'https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_lifecycle_ranks.js?v='+encodeURIComponent(data().catalog_generated_at)+'-annual-v1';
      script.onload = () => finish(); script.onerror = () => finish(Error('同类排名未能加载，请刷新重试。'));
      document.head.append(script);
    }).catch(error => { rankPromise = null; throw error; });
    return rankPromise;
  }
  function ranks(subject) {
    const d = root.FUND_LIFECYCLE_RANKS;
    if (!d || d.catalog_generated_at !== data().catalog_generated_at || !currentEligible(subject)) return [];
    const rows = d.ranks[canonicalCode(subject)] || [];
    return d.periods.flatMap(([key, label, start, anchor], i) => {
      const r = rows[i];
      return r ? [{key, label, start, anchor, end: d.as_of, rank: r[0], n: r[1], beaten: r[2] / (r[1] - 1), median: r[3], return: r[4]}] : [];
    });
  }
  function rankSummary(subject) {
    const r = ranks(subject).find(x => x.key === '1y');
    const dd = root.FUND_LIFECYCLE_RANKS?.drawdown1y[canonicalCode(subject)];
    return {return_top_pct: r ? r.rank / r.n : null, return_top_pct_n: r?.n || null,
      drawdown_top_pct: r && dd ? dd[0] / dd[1] : null};
  }
  root.FundLifecycle = {data, status, canonicalCode, currentEligible, currentCompareEligible, exitEvent, label, badge, notice, comparisonGroup, comparisonCodes, historicalNav, validDate, windowValidity, loadRanks, ranks, rankSummary};
  if (typeof module !== 'undefined') module.exports = root.FundLifecycle;
})(typeof window === 'undefined' ? globalThis : window);

;
/* Native research components adapted from the colleague bond / convertible modules. */
(function(root){
 'use strict';
 const finite=x=>typeof x==='number'&&Number.isFinite(x);
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const num=(x,n=2)=>finite(x)?x.toFixed(n):'—';
 const pct=(x,n=2)=>finite(x)?(x*100).toFixed(n)+'%':'—';
 const pp=(x,n=2)=>finite(x)?x.toFixed(n)+'%':'—';
 const table=(headers,rows)=>renderTable(headers,rows,'fusion-table-wrap',12);
 const section=(title,subtitle,body)=>`<article class="subpanel fusion-section"><div class="subpanel-heading"><div><h3>${esc(title)}</h3><span>${esc(subtitle)}</span></div></div>${body}</article>`;
 const empty=text=>`<p class="empty-copy">${esc(text)}</p>`;
 const cache=new Map();
 function adaptFund(fund,knownOn=root.BOND_CB_FUSION_INDEX?.as_of){
  const points=(root.BOND_CB_FUSION_INDEX?.duration_overrides?.[fund.code]||[]).filter(p=>p.announcement_date<=knownOn);
  const asset=root.BOND_CB_FUSION_INDEX?.asset_overrides?.[fund.code];
  const updateAsset=asset&&asset.announcement_date<=knownOn&&asset.report_date>=(fund.asset?.report_date||'');
  if(!points.length&&!updateAsset)return fund;
  const latest=points.at(-1);
  return {...fund,...(latest?{duration:{...fund.duration,...latest,basis:'利率敏感性／基金净资产',verified:true}}:{}),...(updateAsset?{asset:{...fund.asset,...asset,verified_allocation:true}}:{})};
 }
 function adaptDetail(detail){
  if(!detail?.fund)return detail;
  const fund=adaptFund(detail.fund);if(fund===detail.fund)return detail;
  const audited=root.BOND_CB_FUSION_INDEX.duration_overrides[fund.code]||[];
  const history=(detail.duration_history||[]).map(x=>{const a=audited.find(p=>p.report_date===x.date&&p.announcement_date<=root.BOND_CB_FUSION_INDEX.as_of);return a?{...x,duration:a.value,source:'audited_nav_sensitivity'}:x;});
  for(const a of audited)if(a.announcement_date<=root.BOND_CB_FUSION_INDEX.as_of&&!history.some(x=>x.date===a.report_date))history.push({date:a.report_date,duration:a.value,source:'audited_nav_sensitivity'});
  const asset_history=(detail.asset_history||[]).map(x=>fund.asset.verified_allocation&&x.date===fund.asset.report_date?{...x,stock:fund.asset.stock_weight,bond:fund.asset.bond_weight,convertible_bond:fund.asset.convertible_bond_weight,leverage:fund.asset.leverage}:x);
  return {...detail,fund,asset_history,duration_history:history.sort((a,b)=>a.date.localeCompare(b.date))};
 }
 function assets(fund){
  const a=fund.asset||{},ordinary=finite(a.bond_weight)&&finite(a.convertible_bond_weight)?a.bond_weight-a.convertible_bond_weight:null;
  return {stock:a.stock_weight,convertible:a.convertible_bond_weight,ordinary,cash:a.cash_weight,leverage:a.leverage,date:a.report_date};
 }
 function weighted(rows,key){
  const valid=rows.filter(r=>finite(r.weight)&&r.weight>0&&finite(r[key]));const w=valid.reduce((s,r)=>s+r.weight,0);
  return {value:w?valid.reduce((s,r)=>s+r.weight*r[key],0)/w:null,weight:w,count:valid.length};
 }
 function bridge(period){
  const keys=['actual_return','market','allocation','selection','residual'];
  return keys.every(k=>finite(period?.[k]))?period.actual_return-period.market-period.allocation-period.selection-period.residual:null;
 }
 function isEligible(fund){return ['hybrid-bond','convertible-bond'].includes(fund.category);}
 async function load(fund){
  if(cache.has(fund.code))return cache.get(fund.code);
  const promise=(async()=>{
   if(root.BOND_CB_FUSION_INDEX.shards.includes(fund.code)){
    if(!root.BOND_CB_FUSION?.[fund.code])await loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/bond_fusion/${encodeURIComponent(fund.code)}.js`,'债券与转债分析',()=>root.BOND_CB_FUSION?.[fund.code]);
    return root.BOND_CB_FUSION[fund.code];
   }
   await Promise.all(['bond_holdings.js','bond_characteristics.js','convertible_characteristics.js'].map(loadDashboardAsset));
   const h=root.FUND_BOND_HOLDINGS?.funds?.[fund.code];
   return {code:fund.code,as_of:root.BOND_CB_FUSION_INDEX.as_of,holdings:h,
    convertibles:root.FUND_CONVERTIBLE_CHARACTERISTICS?.funds?.[fund.code]||[],
    bond_features:Object.fromEntries((h?.top_holdings||[]).map(r=>[r.code,root.FUND_BOND_CHARACTERISTICS?.bonds?.[r.code]||{}])),
    archive:null,gaps:root.BOND_CB_FUSION_INDEX.gaps,duration_verified:[]};
  })().catch(error=>{cache.delete(fund.code);throw error;});cache.set(fund.code,promise);return promise;
 }
 function riskPanel(fund,detail,d){
  const a=assets(fund),h=d.holdings,cb=d.convertibles||[];
  const rows=[['直接股票',pct(a.stock),'不含转债正股映射'],['可转债',pct(a.convertible),'已包含在债券仓位内'],['普通债券',pct(a.ordinary),'债券合计扣除转债'],['现金',pct(a.cash),'占基金净资产'],['杠杆',finite(a.leverage)?num(a.leverage,4)+'倍':'—','基金总资产／净资产']];
  const duration={...fund.duration,...root.FundResearch.durationInfo(fund)};
  const basis=duration.verification;
  const durationBody=`<p class="fusion-duration"><strong>${num(duration.value,5)} 年</strong><span>${esc(duration.report_date||'无可用报告期')} · ${esc(basis)}</span></p>${duration.source_url?`<a href="${esc(duration.source_url)}" target="_blank" rel="noopener noreferrer">原报告敏感性表</a>`:''}<p class="method-note">${duration.verified?'利率情景损益÷基金净资产÷利率冲击。':'保留现有来源字段及其报告期，分母待核。'}剩余期限与Delta分别展示。</p>`;
  const securities=(h?.top_holdings||[]).map(r=>{const b=d.bond_features?.[r.code]||{};return [esc(r.name),esc(r.code),pct(r.weight),esc(b.bond_rating||b.issuer_rating||'未覆盖'),num(b.remaining_years)+' 年',num(b.modified_duration)+' 年',esc(b.as_of||'未覆盖')];});
  return `<div class="fusion-date-strip"><span>净值 ${esc(fund.performance?.latest_date)}</span><span>配置汇总 ${esc(a.date)}</span><span>逐券持仓 ${esc(h?.report_date||'未覆盖')}</span><span>转债特征 ${esc(cb[0]?.as_of||'未覆盖')}</span></div><div class="research-grid two-column-grid">${section('股票、转债与普通债',a.date||'无配置报告期',table(['资产','占净值／倍数','口径'],rows))}${section('利率敏感性折算',duration.report_date||'无可用报告期',durationBody)}</div>${section('普通债与转债逐券信息',`披露 ${h?.report_date||'未覆盖'} · 特征使用各自行日期`,securities.length?table(['债券','代码','占净值','评级','剩余期限','修正久期','特征日期'],securities):empty('未取得逐券持仓，保留上方配置汇总。'))}`;
 }
 function currentConvertible(fund,d){
  const rows=d.convertibles||[],a=assets(fund),h=d.holdings;
  const specs=[['conversion_premium_ratio','转股溢价率','%'],['bond_premium_ratio','纯债溢价率','%'],['underlying_pe_ttm','正股PE(TTM)','倍'],['underlying_pb_mrq','正股PB(MRQ)','倍'],['underlying_volatility_12m','正股12月波动率','%']];
  const metrics=specs.map(([k,label,unit])=>{const x=weighted(rows,k);return [label,num(x.value)+(x.value===null?'':unit),pct(x.weight),x.count];});
  const dataRows=rows.map(r=>[`${esc(r.name)}<small>${esc(r.code)}</small>`,pct(r.weight),`${esc(r.underlying_name||'未映射')}<small>${esc(r.underlying_code||'')}</small>`,num(r.conversion_price),pp(r.conversion_premium_ratio),pp(r.bond_premium_ratio),num(r.underlying_pe_ttm),num(r.underlying_pb_mrq),esc(r.as_of||'未覆盖')]);
  return `<div class="fusion-date-strip"><span>配置 ${esc(a.date)}：直接股 ${pct(a.stock)}，转债 ${pct(a.convertible)}</span><span>逐券持仓 ${esc(h?.report_date||'未覆盖')}</span><span>特征 ${esc(rows[0]?.as_of||'未覆盖')}</span></div>${section('转债与对应正股','转债名义权重与直接股票分列',dataRows.length?table(['转债','转债占净值','对应正股','转股价','转股溢价率','纯债溢价率','正股PE','正股PB','特征日期'],dataRows):empty(`配置报告转债仓位为${pct(a.convertible)}；该基金尚无可用逐券转债特征。`))}${section('转债与正股估值','按有效字段所覆盖的转债净值权重加权',table(['指标','加权值','有效权重占净值','有效只数'],metrics))}<p class="method-note">正股映射沿用转债名义权重，不加到直接股票仓位。当前未取得逐券Delta，股票等价敞口保留缺值。持仓与特征日期不同，表格用于当前资料核对。</p>`;
 }
 function archiveControls(d){
  const cb=d.archive?.cb;if(!cb)return empty('此基金暂无转债历史明细；最新已披露资料见上方。');
  const items=[...Object.entries(cb.features||{}).map(([k,v])=>['cb:'+k,v.label]),...Object.entries(cb.stock_factors||{}).map(([k,v])=>['stock:'+k,v.label])];
  return `<div class="fusion-date-strip">历史持仓／特征至 ${esc(d.archive.source_holding_date)} · 对应净值截止 ${esc(d.archive.source_as_of)}</div><label class="fusion-control">历史指标<select data-fusion-feature>${items.map(([k,label])=>`<option value="${esc(k)}">${esc(label)}</option>`).join('')}</select></label><div data-fusion-feature-output>${featureBody(d,items[0]?.[0])}</div>`;
 }
 function featureBody(d,key){
  const [group,name]=String(key||'').split(':'),source=(group==='stock'?d.archive?.cb.stock_factors:d.archive?.cb.features)?.[name];
  if(!source)return empty('该历史指标未覆盖。');
  const points=source.points||[];
  const sourcePercent=name.startsWith('S_FA_');
  const chartPoints=points.map(([date,value,coverage])=>({date,report_date:date,value:sourcePercent&&finite(value)?value/100:value,coverage}));
  const percentKeys=new Set(['BondYTM','BondCZYJL','BondZGYJL','BondPJDJYJL','BondYHBDL','BondMomentum10','BondTurnover20','EP','BP']);
  const percent=percentKeys.has(name),format=percent||sourcePercent?'percent':'number';
  const unit={BondClose:'元',BondCZJZ:'元',BondZHJZ:'元',BondYE:'亿元',BondEndterm:'年',S_DQ_MV:'亿元'}[name]||'';
  return `${name==='BondTurnover20'?'<p class="method-note">成交额单位待核，此项保留为换手代理。</p>':''}${renderMiniLineChart(chartPoints,[{key:'value',label:source.label+(unit?'（'+unit+'）':''),color:'#B01625',width:2.6,format}],source.label+'历史')}<details><summary>历史数值与覆盖</summary>${table(['报告期',esc(source.label)+(unit?'（'+unit+'）':''),'覆盖权重'],points.slice().reverse().map(([date,value,coverage])=>[esc(date),percent?pct(value):sourcePercent?pp(value):num(value,4),pct(coverage)]))}</details>`;
 }
 function industryArchive(d,level='l1',date){
  if(root.BondVisualCB)return root.BondVisualCB.view(d,level,date);
  const periods=d.archive?.cb.industry?.[level]||[];
  const last=periods.find(p=>p.dt===date)||periods.at(-1);if(!last)return empty('没有可用的转债正股行业历史。');
  return `<p class="method-note">${esc(last.dt)} · 转债正股名义映射 · 原包覆盖标志 ${last.full===true?'完整':'未核完整'}。此处只列转债，与“行业分析”中的直接股票分别查看。</p>${table(['正股行业／板块','转债名义占净值'],last.rows.map(r=>[esc(r.name),pp(r.wt)]))}`;
 }
 function positionArchive(d){
  const cb=d.archive?.cb;if(!cb)return '';
  const rows=cb.position?.alloc||[],hhi=new Map(cb.concentration?.hhi||[]),single=new Map(cb.concentration?.turnover_single||[]),rolling=new Map(cb.concentration?.turnover_roll4q||[]);
  const history=rows.map(x=>[x.dt,pp(x.stk),pp(x.cb),pp(x.pure_bond),num(hhi.get(x.dt),4),pp(single.get(x.dt)),pp(rolling.get(x.dt))]);
  const mkt=cb.mkt_prem||[];
  return section('转债仓位、集中度与换手',`历史截至 ${rows.at(-1)?.dt||'未覆盖'}`,`<details><summary>逐期名义权重、HHI与换手代理</summary>${table(['报告期','直接股占净值','转债占净值','普通债占净值','HHI','单期换手代理','滚动4期'],history.slice().reverse())}</details>`)+
   (mkt.length?section('转债市场溢价','转债市场历史 · '+mkt[0][0]+' 至 '+mkt.at(-1)[0],renderMiniLineChart(mkt.map(([date,value,n])=>({date,report_date:date,value,n})),[{key:'value',label:'市场转股溢价率',color:'#B98B4F',format:'percent'}],'转债市场转股溢价率')+`<p class="method-note">最后一期 ${mkt.at(-1)[2]}只有效转债；市场日频序列与本基金季度持仓特征分别保留。</p>`):'');
 }
 function clauseBody(d){
  const records=d.archive?.cb.clause?.rows||[],last=records.at(-1);
  if(!last)return empty('该基金暂无条款画像明细；需要逐券条款版本、上市日及连续日行情。');
  return `<p class="method-note">${esc(last.dt)} · 共${last.n}只转债 · 覆盖 ${pct(last.sh_cov)}。价格条件观察采用原包定义；发行人强赎决定需对应公告。</p>${table(['观察项','值','口径'],[
   ['加权上市时间',num(last.age_wavg,0)+'天','有效样本转债权重加权'],['上市180天内',pp(last.w_new180),'占基金净值'],['距强赎价格线较近',pp(last.w_sh_near),'距触发线≤10个百分点的名义权重'],['超过强赎价格线',pp(last.w_sh_over),'仅价格条件，未核连续日计数'],['达到下修价格条件',pp(last.w_xz_hit),'仅价格条件，未核发行人选择']])}${table(['评级','占净值','占已覆盖转债'],(last.rating_buckets||[]).map(x=>[esc(x.k),pp(x.w),pp(x.share)]))}<details><summary>逐期条款与评级观察</summary>${table(['报告期','只数','次新占净值','强赎价格线以上','下修价格条件','覆盖'],records.slice().reverse().map(x=>[x.dt,x.n,pp(x.w_new180),pp(x.w_sh_over),pp(x.w_xz_hit),pct(x.sh_cov)]))}</details>`;
 }
 function convertiblePanel(fund,d){
  if(!isEligible(fund))return empty('此基金不在当前一级、二级债基或转债分类中。');
  const archive=d.archive;
  return currentConvertible(fund,d)+section('转债与正股历史特征','指标按各自实际日期展示',archiveControls(d))+
   (archive?section('转债正股行业',`历史报告 ${archive.source_holding_date}`,`<label class="fusion-control">行业层级<select data-fusion-industry>${[['l1','一级行业'],['l2','二级行业'],['l3','三级行业'],['sector','产业板块'],['chain','上下游产业链'],['style','风格板块']].map(([key,label])=>`<option value="${key}"${key==='l1'?' selected':''}>${label}</option>`).join('')}</select></label><label class="fusion-control">报告期<select data-fusion-industry-period>${(archive.cb.industry?.l1||[]).slice().reverse().map(p=>`<option value="${p.dt}">${p.dt}</option>`).join('')}</select></label><div data-fusion-industry-output>${industryArchive(d)}</div>`):'')+
   positionArchive(d)+
   section('条款、次新与评级','历史价格条件与发行人公告分开',clauseBody(d));
 }
 function ipoPanel(fund,d){
  const ipo=d.archive?.ipo;
  if(!ipo)return section('打新获配与价差','当前缺少本组合的逐笔获配记录',empty('现有库未匹配到该组合的获配、发行价和开板卖出记录，打新贡献暂不记零，持仓法归因残差保持原值。'));
  if(!ipo.trades?.length)return section('打新获配记录',`历史记录截至 ${d.archive.source_as_of}`,empty('现有资料未匹配到获配记录，尚无逐笔覆盖证明；本页保留未覆盖，不把“未匹配”改写为实际打新收益为零。'));
  const trades=ipo.trades;
  return section('网下获配与开板估算',`历史记录截至 ${d.archive.source_as_of}`,table(['股票','上市日','估算卖出日','获配股数','发行价','开板均价','锁定比例','估算价差金额'],trades.map(r=>[`${esc(r.name)}<small>${esc(r.stock)}</small>`,r.list_dt,r.sell_dt,num(r.shares,0),num(r.issue),num(r.avgp),pct(r.lock),num(r.spread)])))+section('价差贡献','销售回款与收益分别展示',table(['口径','金额／收益','覆盖'],[['卖出回款',num(ipo.total?.amount),'包含认购成本'],['估算价差',num(ipo.total?.spread_amount),'(开板估算价−发行价)×非锁定获配数量'],['估算价差贡献',pp(ipo.total?.spread_ret),'历史平均净资产分母，非逐日TWR']]))+'<p class="method-note">开板均价为估算卖出价格；交易费用及实际卖出成交未覆盖。打新表不重复加到现有净值桥。</p>';
 }
 function attributionAudit(data,d){
  if(!data?.periods?.length)return '';
  const rows=data.periods.map(p=>[p.start+' → '+p.end,pct(p.actual_return),pct(p.market),pct(p.allocation),pct(p.selection),pct(p.residual),finite(bridge(p))?bridge(p).toExponential(1):'缺字段']);
  const a=d?.archive;
  const prior=a?`<details><summary>历史口径对照</summary><p class="method-note">区间截止 ${esc(a.baseline_A.at(-1)?.d1)}；B只修纯债收益重复除100，现站C另用自身输入。此对照不计作模型准确率提升。</p>${table(['区间','实际收益','原A选券贡献','纠错B选券贡献','原A残差','纠错B残差'],a.baseline_A.map((x,i)=>[x.d0+' → '+x.d1,pp(x.actual),pp(x.sel),pp(a.baseline_B[i].sel),pp(x.resid),pp(a.baseline_B[i].resid)]))}</details>`:'';
  return section('收益桥核对',`现有持仓法区间至 ${data.periods.at(-1).end}`,`<p class="method-note">实际收益＝市场＋配置＋证券选择＋残差。各项为同一净值分母的小数收益，显示时转换为百分比；打新尚未另行剥离。</p><details><summary>逐期贡献与闭合</summary>${table(['区间','实际收益','市场','配置','选择','残差','闭合差'],rows)}</details>${prior}`);
 }
 function bind(host,d){
  host.querySelector('[data-fusion-feature]')?.addEventListener('change',event=>{host.querySelector('[data-fusion-feature-output]').innerHTML=featureBody(d,event.target.value);bindMiniLineCharts();});
  const updateIndustry=()=>{const level=host.querySelector('[data-fusion-industry]').value,select=host.querySelector('[data-fusion-industry-period]'),periods=d.archive?.cb.industry?.[level]||[],selected=periods.some(p=>p.dt===select.value)?select.value:periods.at(-1)?.dt;select.innerHTML=periods.length?periods.slice().reverse().map(p=>`<option value="${p.dt}"${p.dt===selected?' selected':''}>${p.dt}</option>`).join(''):'<option value="">暂无可得日期</option>';select.disabled=!periods.length;host.querySelector('[data-fusion-industry-output]').innerHTML=industryArchive(d,level,selected);};
  host.querySelector('[data-fusion-industry]')?.addEventListener('change',updateIndustry);
  host.querySelector('[data-fusion-industry-period]')?.addEventListener('change',updateIndustry);
  bindMiniLineCharts();
 }
 root.BondCBFusion={finite,assets,weighted,bridge,isEligible,adaptFund,adaptDetail,load,riskPanel,convertiblePanel,ipoPanel,attributionAudit,bind};
 if(typeof module!=='undefined')module.exports=root.BondCBFusion;
})(typeof window==='undefined'?globalThis:window);

;
/* Two-window display comparison. Uses existing exported results, never fits a model. */
(function (root) {
  'use strict';
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = (x, n = 2) => finite(x) ? x.toFixed(n) : '—';
  const periods = [['1w','最近一周'],['2w','最近两周'],['1m','最近一个月'],['3m','最近三个月'],['6m','最近六个月'],['1y','最近一年']];
  const names = ['Q1 · 涨幅前列','Q2','Q3','Q4','Q5 · 涨幅末列'];
  const colors = ['#3b7d78','#b38a46'];
  function median(values) {
    if (!values.length) return null;
    const v = values.slice().sort((a,b) => a-b), n = v.length, i = n >> 1;
    return n % 2 ? v[i] : (v[i-1]+v[i])/2;
  }
  function ranks(values) {
    const order = values.map((value,i) => ({value,i})).sort((a,b) => a.value-b.value), result = [];
    for (let i=0;i<order.length;) {
      let j=i+1; while(j<order.length && order[j].value===order[i].value) j++;
      for(let k=i;k<j;k++) result[order[k].i]=(i+j-1)/2+1;
      i=j;
    }
    return result;
  }
  function spearman(rows) {
    if (rows.length < 3) return null;
    const a=ranks(rows.map(r=>r.return)), b=ranks(rows.map(r=>r.duration)), mean=(a.length+1)/2;
    let ab=0,aa=0,bb=0;
    a.forEach((v,i)=>{ab+=(v-mean)*(b[i]-mean);aa+=(v-mean)**2;bb+=(b[i]-mean)**2;});
    return aa>0&&bb>0 ? ab/Math.sqrt(aa*bb) : null;
  }
  function summarize(data, window, type='all', moment='initial', statistic='median') {
    const durationIndex=moment==='initial'?1:2;
    const counts={pool:0,nav_start_missing:0,nav_end_missing:0,return_pairs:0,duration_missing:0,eligible:0};
    const rows=[];
    data.funds.forEach((f,i)=>{
      if(type!=='all' && f[2]!==type) return;
      counts.pool++;
      const record=window.rows[i] || [null,null,null,0], mask=record[3];
      if(!(mask&1))counts.nav_start_missing++;
      if(!(mask&2))counts.nav_end_missing++;
      if(!finite(record[0]))return;
      counts.return_pairs++;
      if(!finite(record[durationIndex])){counts.duration_missing++;return;}
      rows.push({code:f[0],name:f[1],type:f[2],return:record[0],duration:record[durationIndex]});
    });
    rows.sort((a,b)=>b.return-a.return || a.code.localeCompare(b.code));
    const groups=Array.from({length:5},(_,i)=>({label:names[i],rows:[]}));
    // Preserve tied returns together; consequently a group may contain other than 20%.
    let first=0;
    rows.forEach((r,i)=>{if(!i||r.return!==rows[i-1].return)first=i;groups[Math.min(4,Math.floor(first/Math.max(1,rows.length)*5))].rows.push(r);});
    groups.forEach(g=>{
      g.n=g.rows.length;
      g.duration=statistic==='mean' ? (g.n?g.rows.reduce((s,r)=>s+r.duration,0)/g.n:null) : median(g.rows.map(r=>r.duration));
      g.return=median(g.rows.map(r=>r.return));
    });
    counts.eligible=rows.length;
    return {groups,counts,rho:spearman(rows),difference:finite(groups[0].duration)&&finite(groups[4].duration)?groups[0].duration-groups[4].duration:null};
  }
  let loading;
  function load() {
    if(root.FUND_BOND_MARKET_COMPARISON)return Promise.resolve(root.FUND_BOND_MARKET_COMPARISON);
    if(loading)return loading;
    loading=new Promise((resolve,reject)=>{
      const s=document.createElement('script');let done=false;
      const finish=error=>{if(done)return;done=true;clearTimeout(timer);s.remove();error?reject(error):resolve(root.FUND_BOND_MARKET_COMPARISON);};
      const timer=setTimeout(()=>finish(new Error('两期对比数据加载超时')),20000);
      s.src='https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/bond_market_comparison.js?v=m2-12f';
      s.onload=()=>finish(Array.isArray(root.FUND_BOND_MARKET_COMPARISON?.funds)?null:new Error('两期对比数据缺失'));
      s.onerror=()=>finish(new Error('两期对比数据加载失败'));
      document.head.append(s);
    }).catch(error=>{loading=null;throw error;});
    return loading;
  }
  function options(selected) {return periods.map(([v,t])=>`<option value="${v}"${v===selected?' selected':''}>${t}</option>`).join('');}
  function label(key) {return periods.find(p=>p[0]===key)?.[1] || key;}
  function svgChart(host, results, labels, durationLabel) {
    const W=Math.max(620,Math.min(1120,Math.round(host.getBoundingClientRect().width || 920))), H=320, L=44,R=12,T=32,B=84;
    const values=results.flatMap(r=>r.groups.map(g=>g.duration)).filter(finite),maximum=Math.max(0,...values),minimum=Math.min(0,...values);
    const rawStep=(maximum-minimum || 1)/4, power=10**Math.floor(Math.log10(rawStep));
    const step=([1,2,2.5,5,10].find(v=>v*power>=rawStep) || 10)*power;
    const tickDigits=Math.max(0,-Math.floor(Math.log10(step))+(Math.abs(step/power-2.5)<1e-8?1:0));
    const lo=Math.floor(minimum/step)*step, hi=Math.ceil((maximum || 1)/step)*step;
    const Y=v=>T+(hi-v)/(hi-lo)*(H-T-B), span=(W-L-R)/5, bw=Math.min(48,span*.25), zero=Y(0);
    let html=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(labels.join('与'))}的五组${esc(durationLabel)}对比" class="market-comparison-chart"><text x="${L}" y="14">久期 · 年</text>`;
    for(let v=lo;v<=hi+step*.01;v+=step)html+=`<line x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}" class="comparison-grid"/><text x="${L-8}" y="${Y(v)+4}" text-anchor="end">${fmt(v,tickDigits)}</text>`;
    for(let i=0;i<5;i++){
      const center=L+span*(i+.5);
      for(let j=0;j<2;j++){
        const g=results[j].groups[i], x=center+(j===0?-bw-4:4), valid=finite(g.duration), y=valid?Y(g.duration):zero;
        const text=`${labels[j]} · ${names[i]}：${valid?fmt(g.duration)+'年':'暂无可比值'}；${g.n}只；收益中位数${finite(g.return)?fmt(g.return*100,3)+'%':'—'}`;
        html+=`<g role="button" tabindex="0" data-window="${j}" data-group="${i}" aria-label="${esc(text)}"><title>${esc(text)}</title><rect x="${x}" y="${Math.min(y,zero)}" width="${bw}" height="${valid?Math.max(Math.abs(y-zero),1):0}" rx="3" fill="${colors[j]}"/><rect x="${x-3}" y="${T-8}" width="${bw+6}" height="${H-T-B+16}" fill="transparent" class="comparison-hit"/><text x="${x+bw/2}" y="${valid?Math.max(T-7,Math.min(y,zero)-8):zero-8}" text-anchor="middle" class="comparison-value">${valid?fmt(g.duration):'—'}</text></g>`;
      }
      html+=`<text x="${center}" y="${H-B+24}" text-anchor="middle" class="comparison-group">${esc(names[i])}</text><text x="${center}" y="${H-B+44}" text-anchor="middle">主 ${results[0].groups[i].n}只 ／ 对 ${results[1].groups[i].n}只</text><text x="${center}" y="${H-B+63}" text-anchor="middle">${fmt(results[0].groups[i].return==null?null:results[0].groups[i].return*100,3)}% ／ ${fmt(results[1].groups[i].return==null?null:results[1].groups[i].return*100,3)}%</text>`;
    }
    host.innerHTML=html+'</svg>';
  }
  function render(host, data) {
    const method=root.FundResearch?.durationM2;
    const m2=method?.matches(data),carry=method?.carry(data,data.date),inputs=method?.inputCarry(data,data.date);
    host.innerHTML=`<div class="market-panel-head"><div><h3>涨幅靠前的基金久期更长吗</h3><p class="method-note">两窗口各自按复权净值涨幅分为五组，并排比较${m2?'M2 估计久期':'久期'}。</p></div></div>
      <div class="comparison-controls">
        <label>收益窗口<select data-comparison-main aria-label="主收益窗口">${options('1w')}</select></label>
        <label>对比窗口<select data-comparison-other aria-label="对比收益窗口">${options('2w')}</select></label>
        <label>时间口径<select data-comparison-basis aria-label="比较时间口径"><option value="calendar">自然日口径</option><option value="trading">交易日口径</option></select></label>
        <label>基金类型<select data-comparison-type aria-label="比较基金类型"><option value="all">全部纯债基金</option>${data.types.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select></label>
        <label>久期时点<select data-comparison-moment aria-label="比较久期时点"><option value="initial">期初：收益区间起点</option><option value="final">期末：收益区间终点</option></select></label>
        <label>汇总统计<select data-comparison-statistic aria-label="久期汇总统计"><option value="median">中位数</option><option value="mean">平均数</option></select></label>
      </div><div data-comparison-dates class="comparison-dates"></div><div data-comparison-summaries class="comparison-summaries"></div>
      <div data-comparison-legend class="comparison-legend"></div><div data-comparison-chart class="comparison-chart-scroll"></div>
      <p class="method-note comparison-group-note">每组依次列出主／对窗口只数与收益中位数。相同涨幅不拆组，五组人数可能不等；点柱形可看该组基金。</p>
      <details class="comparison-quality"><summary>样本与计算口径</summary><div data-comparison-quality></div>${carry?'<p data-duration-carry>'+esc(carry)+'</p>':''}${inputs?'<p data-duration-input-carry>'+esc(inputs)+'</p>':''}<p>两个窗口独立选取可比基金、独立排序，不取强制交集。期初、期末均取相应起止日的现有估计；净值或久期端点缺失则排除，不向前补值。</p><p>${esc(data.history_scope)}；各窗口结束日为 ${esc(data.date)}。自然日口径下，月、年区间从目标日前一个交易日收盘算起，周区间回推 7 天或 14 天，遇休市向前取最近交易日。期初值为历史序列读数，历史修订采用当前缓存版本。</p><p>收益为期末复权净值／期初复权净值−1；组内久期按所选平均数或中位数汇总，秩相关使用相同有效样本。样本未按基金规模筛选。</p></details>
      <details class="comparison-details"><summary>基金明细</summary><div class="comparison-detail-controls"><label>窗口<select data-detail-window aria-label="明细窗口"><option value="0">主窗口</option><option value="1">对比窗口</option></select></label><label>分组<select data-detail-group aria-label="明细涨幅分组">${names.map((n,i)=>`<option value="${i}">${n}</option>`).join('')}</select></label></div><div data-comparison-table></div></details>`;
    let results=[], labels=[], selectedWindows=[], page=0;
    const q=s=>host.querySelector(s), value=key=>q('[data-comparison-'+key+']').value;
    const details=q('.comparison-details');
    function detailRows() {
      if(!details.open)return;
      const j=Number(q('[data-detail-window]').value), i=Number(q('[data-detail-group]').value), rows=results[j].groups[i].rows;
      const pages=Math.max(1,Math.ceil(rows.length/50));page=Math.min(page,pages-1);const w=selectedWindows[j];
      q('[data-comparison-table]').innerHTML=`<p class="method-note">${esc(labels[j])} · ${esc(w.start)}—${esc(w.end)} · ${esc(names[i])} · ${rows.length}只</p><div class="comparison-table-scroll"><table><thead><tr><th>基金</th><th>区间收益</th><th>${value('moment')==='initial'?'期初':'期末'}久期</th><th>类型</th></tr></thead><tbody>${rows.slice(page*50,(page+1)*50).map(r=>`<tr><td><a href="fund.html?code=${encodeURIComponent(r.code)}&tab=alloc">${esc(r.name)}</a><small>${esc(r.code)}</small></td><td>${fmt(r.return*100,3)}%</td><td>${fmt(r.duration,3)}年</td><td>${esc(r.type)}</td></tr>`).join('') || '<tr><td colspan="4">本组没有可比基金。</td></tr>'}</tbody></table></div><div class="comparison-paging"><button type="button" data-page="prev" ${page?'':'disabled'}>上一页</button><span>${page+1} / ${pages} · 每页50只</span><button type="button" data-page="next" ${page+1<pages?'':'disabled'}>下一页</button></div>`;
      q('[data-page="prev"]').addEventListener('click',()=>{page--;detailRows();});q('[data-page="next"]').addEventListener('click',()=>{page++;detailRows();});
    }
    function update() {
      const keys=[value('main'),value('other')], basis=value('basis'),moment=value('moment'),stat=value('statistic'),type=value('type');
      selectedWindows=keys.map(k=>data.windows[basis][k]);
      results=selectedWindows.map(w=>summarize(data,w,type,moment,stat));
      labels=keys.map((k,i)=>(i?'对比窗口 · ':'主窗口 · ')+label(k));
      const durationLabel=(moment==='initial'?'期初':'期末')+'久期'+(stat==='mean'?'平均数':'中位数');
      q('[data-comparison-dates]').innerHTML=selectedWindows.map((w,i)=>`<p><b>${esc(labels[i])}</b><span>${esc(w.start)} → ${esc(w.end)} · ${w.intervals}个交易日区间 · 可比 ${results[i].counts.eligible} / ${results[i].counts.pool}只${basis==='calendar'&&w.start!==w.requested_start?' · 自然日目标 '+esc(w.requested_start):''}</span></p>`).join('');
      q('[data-comparison-summaries]').innerHTML=results.map((r,i)=>`<section style="--comparison-color:${colors[i]}"><h4>${esc(labels[i])}</h4><p>涨幅前列 <strong>${fmt(r.groups[0].duration,3)}年</strong><span>涨幅末列 <b>${fmt(r.groups[4].duration,3)}年</b></span></p><div>${esc(durationLabel)} · 首尾差 <b>${fmt(r.difference,3)}年</b> · 秩相关 <b>${fmt(r.rho,3)}</b></div></section>`).join('');
      q('[data-comparison-legend]').innerHTML=labels.map((l,i)=>`<span><i style="background:${colors[i]}"></i>${esc(l)} · ${results[i].counts.eligible}只</span>`).join('');
      q('[data-comparison-quality]').innerHTML=results.map((r,i)=>{const c=r.counts;return `<p><b>${esc(labels[i])}</b>：所选类型 ${c.pool}只；起点净值缺失 ${c.nav_start_missing}只、终点净值缺失 ${c.nav_end_missing}只（可能重叠）；净值两端齐全 ${c.return_pairs}只，其中所选时点久期缺失 ${c.duration_missing}只，最终可比 ${c.eligible}只。</p>`;}).join('');
      svgChart(q('[data-comparison-chart]'),results,labels,durationLabel);page=0;detailRows();
    }
    host.querySelectorAll('.comparison-controls select').forEach(s=>s.addEventListener('change',update));
    q('[data-detail-window]').addEventListener('change',()=>{page=0;detailRows();});q('[data-detail-group]').addEventListener('change',()=>{page=0;detailRows();});
    details.addEventListener('toggle',detailRows);
    const choose=event=>{
      if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
      const bar=event.target.closest('[data-window][data-group]');if(!bar)return;
      event.preventDefault();q('[data-detail-window]').value=bar.dataset.window;q('[data-detail-group]').value=bar.dataset.group;page=0;details.open=true;detailRows();
    };
    q('[data-comparison-chart]').addEventListener('click',choose);q('[data-comparison-chart]').addEventListener('keydown',choose);
    update();
    let lastWidth=host.getBoundingClientRect().width;
    if(typeof ResizeObserver==='function')new ResizeObserver(()=>{const width=host.getBoundingClientRect().width;if(width>0&&Math.abs(width-lastWidth)>8){lastWidth=width;const moment=value('moment'),stat=value('statistic');svgChart(q('[data-comparison-chart]'),results,labels,(moment==='initial'?'期初':'期末')+'久期'+(stat==='mean'?'平均数':'中位数'));}}).observe(host);
  }
  async function mount(host) {
    if(!host||host.dataset.comparisonMounted||host.dataset.comparisonLoading)return;
    host.dataset.comparisonLoading='true';host.innerHTML='<p role="status">正在加载两期比较…</p>';
    try{const data=await load();render(host,data);host.dataset.comparisonMounted='true';}
    catch(error){host.innerHTML=`<p role="status">${esc(error.message)}</p><button type="button" data-comparison-retry>重试</button>`;host.querySelector('button').addEventListener('click',()=>mount(host));}
    finally{delete host.dataset.comparisonLoading;}
  }
  const api={mount,summarize,median,spearman};root.FundMarketComparison=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);

;
/* Shared presentation semantics. No data fetches, model predictions or dependencies. */
(function (root) {
  const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const monthStart = (iso, months) => {
    const [y, m, d] = iso.split('-').map(Number);
    const target = new Date(Date.UTC(y, m - 1 - months, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, last));
    return target.toISOString().slice(0, 10);
  };
  // Same convention as update_cached_dashboard_nav.period_metric: last point BEFORE the boundary.
  const range = (points, start, end = '9999-12-31') => {
    const rows = points.filter(p => p.date <= end);
    const index = rows.findIndex(p => p.date >= start);
    return index < 0 ? [] : rows.slice(Math.max(0, index - 1));
  };
  const weekly = rows => {
    const weeks = new Map();
    for (const row of rows) {
      const date = new Date(row.date + 'T00:00:00Z');
      date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
      weeks.set(date.toISOString().slice(0, 10), row);
    }
    return [...weeks.values()];
  };
  const uniquePeriods = rows => {
    const periods = new Map();
    for (const row of rows || []) {
      const date = row.report_date || row.d;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) continue;
      const key = `${row.report_type || ''}|${date}`;
      const previous = periods.get(key);
      if (!previous || (row.announcement_date || row.a || '') >= (previous.announcement_date || previous.a || '')) periods.set(key, row);
    }
    return [...periods.values()].sort((a, b) => (a.report_date || a.d).localeCompare(b.report_date || b.d));
  };
  // Exchange-qualified comparison keys. HKEX numeric tickers use five digits;
  // exchange suffixes are retained, so an A share never merges into its H share.
  const securityKey = value => {
    const code=String(value || '').trim().toUpperCase(),hk=code.match(/^(\d{1,5})\.HK$/);
    return hk ? `${hk[1].padStart(5,'0')}.HK` : code;
  };
  const securityAliases = value => {
    const raw=String(value || '').trim().toUpperCase(),key=securityKey(raw),hk=key.match(/^(\d{5})\.HK$/);
    return [...new Set([raw,key,...(hk?[`${String(Number(hk[1])).padStart(4,'0')}.HK`]:[])])];
  };
  const securityValue = (values,code) => securityAliases(code).map(k=>values?.[k]).find(v=>v!==undefined);
  const normalizeHoldingPeriods = rows => {
    const names=new Map();
    for(const p of rows || [])for(const h of p.holdings || [])if(h.name && securityKey(h.name)!==securityKey(h.code) && !/\.(SH|SZ|BJ|HK)$/i.test(h.name))names.set(securityKey(h.code),h.name);
    let previous=null,previousScope=null;
    return selectReportVersions(rows).map(p=>{
      const groups=new Map();
      for(const h of p.holdings || []){
        const key=securityKey(h.code),row={...h,source_code:h.source_code || h.code,code:key,name:names.get(key) || h.name};
        if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);
      }
      const conflicts=[],holdings=[];
      for(const [key,sourceRows] of groups){
        const first=sourceRows[0],same=sourceRows.every(h=>['weight','quantity','position_market_value_cny','float_share_percent'].every(k=>(h[k]??null)===(first[k]??null)));
        if(!same){conflicts.push({key,source_codes:sourceRows.map(h=>h.source_code)});holdings.push(...sourceRows.map(h=>({...h,security_key:key,security_conflict:true})));}
        else holdings.push({...first,source_codes:[...new Set(sourceRows.flatMap(h=>h.source_codes || [h.source_code]))]});
      }
      const sourceState=p.source_comparison_state || {comparison_status:p.comparison_status || null,comparable:typeof p.comparable==='boolean'?p.comparable:null};
      const sourceBlocked=sourceState.comparable===false || Boolean(sourceState.comparison_status && !['comparable','available'].includes(sourceState.comparison_status));
      const validWeights=holdings.length>0 && holdings.every(h=>typeof h.weight==='number' && Number.isFinite(h.weight) && h.weight>=0);
      const explicitZero=holdings.length===0 && (p.zero_stock_verified===true || p.equity_meta?.status==='not_applicable_zero_stock' || p.equity_meta?.stock_weight_nav===0);
      const totalStatus=conflicts.length?'security_conflict':validWeights?'available':explicitZero?'confirmed_zero':holdings.length?'missing_or_invalid_weights':'unverified_empty';
      const totalWeight=conflicts.length?null:validWeights?holdings.reduce((sum,h)=>sum+h.weight,0):explicitZero?0:null;
      const usable=!conflicts.length && (validWeights || explicitZero) && !sourceBlocked;
      const scope=p.scope || p.disclosure_scope || 'same_input_series';
      const comparable=Boolean(previous && usable && previousScope===scope),current=new Map(holdings.map(h=>[securityKey(h.code),h]));
      const entered=comparable?[...current].filter(([k])=>!previous.has(k)).map(([,h])=>({code:h.code,name:h.name})):[];
      const exited=comparable?[...previous].filter(([k])=>!current.has(k)).map(([,h])=>({code:h.code,name:h.name})):[];
      const status=conflicts.length?'not_computed_security_conflict':sourceBlocked?(sourceState.comparison_status || 'not_computed_incomparable_disclosure'):!usable?'not_computed_'+totalStatus:previous && previousScope!==scope?'not_computed_scope_changed':comparable?'comparable':'not_computed_no_previous';
      const result={...p,holdings,holding_count:groups.size,total_weight:totalWeight,total_weight_status:totalStatus,holdings_usable:usable,security_conflicts:conflicts,entered,exited,source_comparison_state:{...sourceState},comparison_status:status,comparable,change_counts:{entered:comparable?entered.length:null,exited:comparable?exited.length:null}};
      previous=usable?current:null;previousScope=usable?scope:null;return result;
    });
  };
  // Same selection tuple as scripts/report_semantics.py. Keep original ledgers.
  const selectReportVersions = (rows=[],knownOn=null) => {
    const groups=new Map(),cutoff=knownOn?knownOn+'T23:59:59.999999':null;
    for(const row of rows){
      const date=row.date || row.report_date || row.d;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date || ''))continue;
      const parsed=Date.parse(date+'T00:00:00Z');if(!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==date)continue;
      const available=row.available_at || row.announcement_date || row.a || date;
      if(knownOn && (date>knownOn || available>cutoff))continue;
      if(!groups.has(date))groups.set(date,[]);groups.get(date).push(row);
    }
    const key=row=>{const available=row.available_at || row.announcement_date || row.a || row.date || row.report_date || row.d;return [available,row.acquired_at || available,row.content_sha256 || row.selected_version || ''].join('|');};
    return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([date,versions])=>{
      const ordered=[...versions].sort((a,b)=>key(a).localeCompare(key(b)));
      const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
      for(let i=1;i<ordered.length;i++)if(key(ordered[i])===key(ordered[i-1])&&JSON.stringify(stable(ordered[i]))!==JSON.stringify(stable(ordered[i-1])))throw new Error('同一报告版本凭据存在冲突，待核：'+date);
      const row=ordered.at(-1);
      return {...row,report_date:date,version_count:Math.max(row.version_count || 1,versions.length),selected_version:row.content_sha256 || row.selected_version || null,version_source:row.source || row.version_source || '既有历史缓存（未附版本凭据）'};
    });
  };
  const durationInfo = fund => {
    const d=fund?.duration || {};
    const fromChoice=d.source==='choice_sensitivity_net_assets';
    const verified=d.verified===true||fromChoice||d.source==='verified_report_net_assets';
    return {value:finite(d.value)?Number(d.value):null,report_date:d.report_date || null,source:d.source || null,verified,verification:fromChoice?'Choice 双向敏感性 · 基金净资产反推':verified?'已核净资产分母 · 原报告利率敏感性':'现有披露字段 · 分母待逐只核验',comparable:verified};
  };
  const bondChangeCounts = period => {
    const comparable=period?.comparison_status==='comparable';
    return {comparable,entered:comparable?(period.holdings || []).filter(h=>h.change==='新进').length:null,added:comparable?(period.holdings || []).filter(h=>h.change==='加仓').length:null,reduced:comparable?(period.holdings || []).filter(h=>h.change==='减仓').length:null,exited:comparable?(period.exited || []).length:null};
  };
  // Transformation date is verified; each predecessor-period amount is not.
  const predecessorInfo = fund => fund?.code==='025154.OF'?{code:'970072.OF',name:'华安证券合赢添利债券型集合资产管理计划',transition_date:'2025-10-21',status:'transition_verified_amounts_pending',source_url:'https://pdf.dfcfw.com/pdf/H2_AN202608311828782846_1.pdf',source_label:'2026年中报第17–18页（6.4.1）',source_sha256:'4eb4246dda763e5fd6b86dcfe83f4c72dd41dd1e3490b9a1f4157c357d505ca2'}:null;
  const assetPhase = (fund,date) => {const p=predecessorInfo(fund);return p?(date<p.transition_date?'前身阶段 · '+p.code:'当前合同阶段 · '+fund.code):null;};
  const quarterLag = (date, reference) => {
    if (!date || !reference) return null;
    const q = s => Number(s.slice(0, 4)) * 4 + Math.floor((Number(s.slice(5, 7)) - 1) / 3);
    return Math.max(0, q(reference) - q(date));
  };
  const peerWindow = campisi => ['all', '5y', '3y', '1y', 'ytd'].map(k => campisi.windows?.[k]).find(Boolean);
  const shareInfo = fund => root.FUND_LIFECYCLE_DATA?.share_classes?.[fund?.code] || null;
  const portfolioName = fund => shareInfo(fund)?.display_name || fund?.name || fund?.code || '';
  const representativeShare = fund => {
    const label=shareInfo(fund)?.representative_class;
    return `${label ? label+'类' : '代表份额'}（${fund?.code || '—'}）`;
  };
  const shareSearchText = fund => (shareInfo(fund)?.aliases || []).map(a =>
    [a.code,a.name,a.full_name,a.share_class ? a.full_name+a.share_class : ''].join(' ')).join(' ');
  const profileAvailability = profile => {
    if (!profile) return {label:'画像资料待补',reason:'还没有当前基金经理组合的画像资料。'};
    const status=profile.reliability || profile.status;
    if (status==='mature_3plus') return {label:'画像样本较充足',reason:''};
    if (status==='usable_2') return {label:'行为画像已可用',reason:''};
    if (profile.regime_status==='regime_change') return {label:'经理组合尚未稳定',reason:'完整持仓披露期间发生了经理变更，正在积累新经理组合的连续数据。'};
    if (profile.current_manager_match===false) return {label:'经理任期资料待核实',reason:'最近完整持仓的经理名单与现任经理尚未核对一致，当前经理的行为画像待补。'};
    if (!(profile.manager_names || profile.managers)?.length) return {label:'基金经理信息待补',reason:'当前基金经理名单尚未核实。'};
    if (!profile.regime_start) return {label:'经理任期资料待补',reason:'还没有匹配到现任经理组合的连续完整持仓记录。'};
    const reports=Number.isFinite(profile.full_disclosure_count)?profile.full_disclosure_count:(profile.history || []).filter(r=>r.date>=profile.regime_start).length;
    const comparisons=profile.completed_transition_count ?? profile.completed_transitions ?? 0;
    if (comparisons>=2) return {label:'现任经理画像资料待核实',reason:'已有至少2段完整持仓比较记录，画像所需的其余数据仍待核实。'};
    return {label:'行为画像数据待积累',reason:'当前经理组合的数据还不够，暂时不能生成稳定的行为画像。',sample:`现任经理组合已有${reports}次完整持仓披露、${comparisons}段可比较的持仓变化。`,detail:'行为画像需要同一经理组合至少2段有效的完整持仓比较记录。完整持仓来自半年报和年报，季度前十大不计入完整持仓。'};
  };
  // Display-only helpers shared by list, details, comparison and side charts.
  const percentDigits = step => Math.min(12, Math.max(2, Math.ceil(-Math.log10(Math.abs(step || 1) * 100)) + 1));
  function percent(value, digits = 2, signed = false, { preserveSmall = false } = {}) {
    if (!finite(value)) return '—';
    const number = Number(value) * 100;
    if (number === 0) return '0%';
    let precision = Math.min(12, Math.max(0, digits));
    if (preserveSmall) while (precision < 12 && Number(number.toFixed(precision)) === 0) precision++;
    if (Number(number.toFixed(precision)) === 0) return preserveSmall ? `${number < 0 ? '−' : signed ? '+' : ''}<0.000000000001%` : '0%';
    return `${signed && number > 0 ? '+' : ''}${number.toFixed(precision)}%`;
  }
  function displayAxis(values, { includeZero = false, floor = null, steps = 4 } = {}) {
    const data = values.filter(finite).map(Number);
    if (!data.length) return { min: 0, max: 1, ticks: [], step: 1, digits: 2 };
    const low = Math.min(...data, ...(includeZero ? [0] : [])), high = Math.max(...data, ...(includeZero ? [0] : [])), center = (low + high) / 2;
    const span = high > low ? Math.max(high - low, Math.abs(center) * 1e-8, 1e-10) : Math.max(Math.abs(center) * 0.002, 0.0001);
    const min = floor === null ? center - span * 0.6 : Math.max(floor, center - span * 0.6);
    const max = Math.max(center + span * 0.6, min + span * 0.1);
    const rough = (max - min) / steps, power = 10 ** Math.floor(Math.log10(rough));
    const multiple = [1, 2, 2.5, 5, 10].find(value => value * power >= rough), step = multiple * power;
    const digits = Math.min(12, Math.max(2, -Math.floor(Math.log10(step)) + (multiple === 2.5 ? 1 : 0)));
    const ticks = [];
    for (let i = Math.ceil(min / step); i * step <= max + step * 1e-9; i++) ticks.push(Number((i * step).toPrecision(12)));
    return { min, max, ticks, step, digits };
  }
  // The metadata travels with the series. Do not infer its model from the page version.
  const durationM2 = {
    matches(item){
      return ['M2_12F_DynD_SNR_ConstA','m2-12f-v2'].includes(item?.durationModel ?? item?.model);
    },
    // Return plain text, escaped by callers rendering HTML. A historical point
    // before the last original quote is unaffected by the current tail.
    carry(item,end){
      if(!durationM2.matches(item))return '';
      const rows=Object.entries(item.durationCarry ?? item.carriedFactors ?? {})
        .filter(([,day])=>typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&(!end||day<end));
      if(!rows.length)return '';
      const grouped=new Map();
      for(const [code,day] of rows){
        if(!grouped.has(day))grouped.set(day,[]);
        grouped.get(day).push(code);
      }
      const list=Array.from(grouped,([day,codes])=>codes.join('、')+' 行情至 '+day).join('，');
      return list+'。后续估计沿用该日收盘价，最多 10 个交易日。行情补齐后，估计可能修订。';
    },
    // Price and modified-duration inputs have different sources and freshness.
    // Earlier snapshots froze the CSI legs before the incremental feed was connected.
    inputCarry(item,end){
      if(!durationM2.matches(item)||!end)return '';
      const parts=[],days=new Map();
      for(const [code,day] of Object.entries(item.durationInputCarry??{})){
        if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>=end)continue;
        if(/^9308(?:29|30)\.CSI$/.test(code)){
          parts.push('中证中票（'+code+'）沿用 '+day+' 的实测值');
          continue;
        }
        if(!/^CBA\d{5}\.CS$/.test(code))continue;
        if(code==='CBA23301.CS')parts.push('中债同业存单（CBA23301.CS）沿用 '+day+' 的实测值');
        else days.set(day,(days.get(day)||0)+1);
      }
      for(const [day,count] of days)parts.push(count+' 条中债指数沿用 '+day+' 的实测值');
      return parts.length?'指数修正久期与收盘价分开更新。'+parts.join('，')+'。':'';
    },
    details(item,end){
      const inputs=durationM2.inputCarry(item,end);
      return `<details data-duration-method><summary>${inputs?'M2 估计方法、指数久期沿用与披露核验':'M2 久期估计方法与披露核验'}</summary>
        ${inputs?'<p class="detailscopy method-note" data-duration-input-carry>'+inputs+'</p>':''}
        <p class="detailscopy method-note">本站按现有基金分类和代表份额，使用站内复权净值与 12 条债券财富指数估计利率敏感度，单位为年。指数涵盖国债及政策性金融债、中票、商业银行债、二级资本债和同业存单。</p>
        <p class="detailscopy method-note">至少需要 65 个有效日收益，前 60 个用于初始化。缺失净值不补，单日涨跌幅绝对值达到 5% 的观测不参与更新。卡尔曼滤波按指数修正久期和前一日利率波动调整，降低异常收益的影响。估计权重非负，合计不超过 140%。</p>
        <p class="detailscopy method-note">历史重建　2026 年 1 月 5 日前的 5 条利率指数久期用同期限国债指数换算，比例取自 2026 年 1 月 5 日至 10 月 16 日的重叠期。早期曲线不能视作当时可得的实时预测。非利率指数末段缺价时，最多沿用 10 个交易日的前值。</p>
        <p class="detailscopy method-note">披露核验　半年报和年报仅用于事后对照。本站取报告期末当日或此前 4 个自然日内最近的估计，与披露的利率敏感性反推久期比较。单只基金的平均绝对误差只统计通过核验的配对，明细见该基金的资产配置页。</p>
      </details>`;
    },
  };
  const api = { durationM2, percent, percentDigits, displayAxis, finite, monthStart, range, weekly, uniquePeriods, quarterLag, peerWindow, shareInfo, portfolioName, representativeShare, shareSearchText, profileAvailability, securityKey, securityAliases, securityValue, normalizeHoldingPeriods, selectReportVersions, durationInfo, bondChangeCounts, predecessorInfo, assetPhase };
  root.FundResearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* One shared freshness request for all category market panels. */
(function(root){
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let pending;
  function load(){
    if(root.FUND_MARKET_UPDATE_STATUS)return Promise.resolve(root.FUND_MARKET_UPDATE_STATUS);
    if(pending)return pending;
    pending=new Promise((resolve,reject)=>{
      const script=document.createElement('script');let done=false;
      const finish=error=>{if(done)return;done=true;clearTimeout(timer);script.remove();error?reject(error):resolve(root.FUND_MARKET_UPDATE_STATUS);};
      const timer=setTimeout(()=>finish(new Error('市场更新时间暂未加载')),12000);
      script.src='https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/market_update_status.js';
      script.onload=()=>finish(root.FUND_MARKET_UPDATE_STATUS?.categories?null:new Error('市场更新时间暂未加载'));
      script.onerror=()=>finish(new Error('市场更新时间暂未加载'));
      document.head.append(script);
    }).catch(error=>{pending=null;throw error;});
    return pending;
  }
  function text(item){
    if(!item)return '更新时间暂未加载';
    const parts=Object.entries(item.data_dates||{}).map(([label,date])=>esc(label)+' '+esc(date||'暂无数据'));
    parts.push('生成时间 '+esc(item.generated_at?item.generated_at.slice(0,19).replace('T',' '):'未记录'));
    if(item.status==='failed')parts.push('本轮更新失败，保留上次结果');
    return parts.join(' · ');
  }
  async function mount(host,category){
    if(!host)return;
    host.textContent='正在读取更新时间…';
    try{const data=await load();if(host.isConnected)host.innerHTML=text(data.categories?.[category]);}
    catch(error){if(host.isConnected)host.textContent=error.message;}
  }
  root.FundMarketStatus={load,mount,text};
})(typeof window!=='undefined'?window:globalThis);

/* Category overview: one small cached payload, no per-fund downloads or fitting. */
(function(root){
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=(x,n=2)=>Number.isFinite(x)?x.toFixed(n):'—';
  let promise;
  function load(){
    if(root.FUND_BOND_MARKET)return Promise.resolve(root.FUND_BOND_MARKET);
    if(promise)return promise;
    promise=new Promise((resolve,reject)=>{
      const s=document.createElement('script');let done=false;
      const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);s.remove();error?reject(error):resolve(root.FUND_BOND_MARKET);};
      const timer=setTimeout(()=>finish(new Error('市场概览加载超时')),20000);
      s.src='https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/bond_market_overview.js?v=m2-12f';
      s.onload=()=>finish(Array.isArray(root.FUND_BOND_MARKET?.aggregate)?null:new Error('市场概览数据缺失'));
      s.onerror=()=>finish(new Error('市场概览加载失败'));
      document.head.append(s);
    }).catch(e=>{promise=null;throw e;});
    return promise;
  }
  const chartObservers=new WeakMap();
  function chart(host,series,options={}){
    chartObservers.get(host)?.disconnect();
    let width=-1;
    function draw(){
      const next=Math.round(host.getBoundingClientRect().width);
      if(next===width || (next===0 && width>0))return;
      width=next;
      drawChart(host,series,options,width||920);
    }
    draw();
    if(typeof ResizeObserver==='function'){
      const observer=new ResizeObserver(draw);
      chartObservers.set(host,observer);
      observer.observe(host);
    }
  }
  function drawChart(host,series,{dual=false,rightUnit=null,comparison=false}={},width){
    series=series.map((s,i)=>({...s,axis:dual?(s.axis??Math.min(i,1)):0})).filter(s=>s.points.some(p=>Number.isFinite(p[1])));
    dual=dual&&series.some(s=>s.axis===0)&&series.some(s=>s.axis===1);
    if(!dual)series=series.map(s=>({...s,axis:0}));
    const points=series.flatMap(s=>s.points).filter(p=>Number.isFinite(p[1]));
    if(!points.length){host.innerHTML='<p class="method-note">暂无可用曲线。</p>';return;}
    const W=Math.max(180,Math.min(1200,width)), narrow=W<520;
    const H=narrow?220:260,L=narrow&&!dual?42:54,R=dual?54:14,T=23,B=31;
    const days=[...new Set(points.map(p=>p[0]))].sort(),x0=Date.parse(days[0]),x1=Date.parse(days.at(-1));
    const X=d=>L+(Date.parse(d)-x0)/(x1-x0||1)*(W-L-R);
    const scales=(dual?[0,1]:[0]).map(axis=>{
      const v=series.filter(s=>s.axis===axis).flatMap(s=>s.points).map(p=>p[1]).filter(Number.isFinite);const a=root.ReviewCore.scale(v);return [a.min,a.max];
    });
    const tickDigits=scales.map(([min,max])=>Math.min(12,Math.max(2,Math.ceil(-Math.log10(Math.abs((max-min)/4)||1))+1)));
    const tickLabel=(value,axis)=>{const rounded=Number(value.toFixed(tickDigits[axis]));return comparison?String(rounded===0?0:rounded):(rounded===0?0:rounded).toFixed(tickDigits[axis]);};
    const Y=(v,i)=>T+(1-(v-scales[i][0])/(scales[i][1]-scales[i][0]))*(H-T-B);
    let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s=>s.label).join('与'))}" tabindex="0">`;
    for(let i=0;i<=4;i++){
      const y=T+(H-T-B)*i/4;
      svg+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="#e3eaf1"/><text x="${L-8}" y="${y+4}" text-anchor="end">${tickLabel(scales[0][1]-(scales[0][1]-scales[0][0])*i/4,0)}</text>`;
      if(dual)svg+=`<text x="${W-R+8}" y="${y+4}">${tickLabel(scales[1][1]-(scales[1][1]-scales[1][0])*i/4,1)}</text>`;
    }
    svg+=`<text x="${L}" y="14">${esc(series[0].unit)}</text>${dual?`<text x="${W-R}" y="14" text-anchor="end">${esc(rightUnit||series.find(s=>s.axis===1).unit)}</text>`:''}`;
    const dateTicks=Math.min(days.length,W<600?3:5);
    const dateIndexes=[...new Set(Array.from({length:dateTicks},(_,i)=>Math.round((days.length-1)*i/Math.max(1,dateTicks-1))))];
    dateIndexes.forEach((n,i)=>{const d=days[n];svg+=`<text x="${X(d)}" y="${H-9}" text-anchor="${i===0?'start':i===dateIndexes.length-1?'end':'middle'}">${esc(narrow?d.slice(2).replaceAll('-','/'):d)}</text>`;});
    series.forEach((s,i)=>{let path='',last=null;s.points.forEach(([d,v])=>{
      if(!Number.isFinite(v)){last=null;return;}const gap=last&&(Date.parse(d)-Date.parse(last)>12*86400000);
      path+=`${last&&!gap?'L':'M'}${X(d).toFixed(2)},${Y(v,s.axis).toFixed(2)} `;last=d;
    });svg+=`<path d="${path}" fill="none" stroke="${s.color}" stroke-width="2"${s.dashed?' stroke-dasharray="5 3"':''} vector-effect="non-scaling-stroke"/>`;});
    svg+=`<line data-cursor y1="${T}" y2="${H-B}" stroke="#8497a9" stroke-dasharray="3 3" visibility="hidden"/></svg>`;
    host.innerHTML=`<div class="market-chart">${svg}<div class="market-tooltip" role="status"></div></div>${comparison?'':`<div class="market-chart-legend">${series.map(s=>`<span><i style="background:${s.color}"></i>${esc(s.label)}${dual?' · '+esc(s.unit):''}</span>`).join('')}</div>`}`;
    const graphic=host.querySelector('svg'),tip=host.querySelector('.market-tooltip'),cursor=host.querySelector('[data-cursor]');
    const maps=series.map(s=>new Map(s.points.map(p=>[p[0],p])));let pos=days.length-1;
    const show=i=>{pos=Math.max(0,Math.min(days.length-1,i));const day=days[pos];cursor.setAttribute('x1',X(day));cursor.setAttribute('x2',X(day));cursor.setAttribute('visibility','visible');tip.innerHTML=`<b>${esc(day)}</b> `+series.map((s,j)=>{const p=maps[j].get(day);
      if(comparison){
        const value=p?.[1], numeric=Number.isFinite(value);
        const label=numeric?`${value>0?'+':''}${fmt(value)}${esc(s.unit)}`:'—';
        return `<span class="compare-reading"><i aria-hidden="true" style="border-color:${s.color};border-top-style:${s.dashed?'dashed':'solid'}"></i><span>${esc(s.label)}</span><b>${label}</b></span>`;
      }
      return `<span>${esc(s.label)} ${fmt(Number.isFinite(p?.[1])?p[1]*(s.displayScale||1):null)}${esc(s.unit)}${p?.[2]!=null?' · '+p[2]+'只':''}</span>`;}).join('');};
    const locate=e=>{const r=graphic.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*W,time=x0+(x-L)/(W-L-R)*(x1-x0);let lo=0,hi=days.length-1;while(lo<hi){const m=(lo+hi)>>1;Date.parse(days[m])<time?lo=m+1:hi=m;}if(lo&&Math.abs(Date.parse(days[lo-1])-time)<Math.abs(Date.parse(days[lo])-time))lo--;show(lo);};
    graphic.addEventListener('pointermove',locate);
    graphic.addEventListener('pointerdown',locate);
    graphic.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();show(e.key==='Home'?0:e.key==='End'?days.length-1:pos+(e.key==='ArrowLeft'?-1:1));}});
    show(pos);
  }
  function durationHistorySeries(d){
    const clean=rows=>rows.filter(p=>/^\d{4}-\d{2}-\d{2}$/.test(p[0])&&Number.isFinite(p[1])&&p[0]<=d.date).sort((a,b)=>a[0].localeCompare(b[0]));
    const model=clean(d.aggregate||[]), yields=clean((d.yields?.points||[]).map(p=>[p[0],p[2]])), spreads=clean((d.yields?.points||[]).map(p=>[p[0],p[5]]));
    const first=model[0]?.[0],last=d.date;
    if(!first)return {days:[],series:[],first:null,last};
    const series=[{key:'duration',label:'聚合估计久期中位数',unit:'年',color:'#9c7642',axis:'duration',points:model},{key:'yield',label:'10Y国债收益率（反向）',unit:'%',color:'#b35342',axis:'yield',points:yields},{key:'spread',label:'10Y−1Y期限利差',unit:'bp',color:'#527fa1',axis:'spread',dash:'7 3 2 3',points:spreads},{key:'spread2',label:'10Y−2Y期限利差',unit:'bp',color:'#8a6dad',axis:'spread',dash:'6 4',points:clean((d.yields?.points||[]).map(p=>[p[0],p[3]]))}];
    const days=[...new Set(series.flatMap(s=>s.points.filter(p=>p[0]>=first).map(p=>p[0])))].sort();
    return {days,series,first,last,modelFirst:first,modelLast:model.at(-1)?.[0],yieldFirst:yields[0]?.[0],yieldLast:yields.at(-1)?.[0]};
  }
  function durationHistorySvg(data,start,end,width,visible={duration:true,yield:true,spread:true,spread2:false}){
    const W=Math.max(340,Math.min(1400,Math.round(width||900))),H=290,L=43,R=W<600?104:136,T=29,B=29,pw=W-L-R,ph=H-T-B,x0=Date.parse(start),x1=Date.parse(end);
    const rows=data.series.map(s=>({...s,points:s.points.filter(p=>p[0]>=start&&p[0]<=end)}));
    const ranges=Object.fromEntries(['duration','yield','spread'].map(axis=>{const v=rows.filter(s=>s.axis===axis&&visible[s.key]).flatMap(s=>s.points.map(p=>p[1]));let lo=v.length?Math.min(...v):null,hi=v.length?Math.max(...v):null;if(lo!==null){const pad=(hi-lo)*.08||.1;lo-=pad;hi+=pad;if(axis==='duration')lo=Math.max(0,lo);}return [axis,{lo,hi}];}));
    const X=day=>L+(Date.parse(day)-x0)/(x1-x0||1)*pw,Y=(v,axis)=>{const r=ranges[axis];return axis==='yield'?T+(v-r.lo)/(r.hi-r.lo||1)*ph:T+(1-(v-r.lo)/(r.hi-r.lo||1))*ph;};
    let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="聚合久期、反向10年国债收益率及10Y减1Y期限利差；左右方向键查看日期" data-market-history-chart data-range-start="${start}" data-range-end="${end}" data-yield-axis="reversed" data-spread-axis="normal"><text x="${L}" y="12" fill="#9c7642">久期（年）</text><text x="${W-R+7}" y="12" fill="#b35342">10Y（%）↓</text><text x="${W-2}" y="12" text-anchor="end" fill="#527fa1">利差（bp）↑</text>`;
    for(let i=0;i<=4;i++){
      const y=T+i/4*ph,number=(axis,reversed=false)=>{const r=ranges[axis];return r.lo===null?'—':fmt(reversed?r.lo+(r.hi-r.lo)*i/4:r.hi-(r.hi-r.lo)*i/4,axis==='spread'?0:2);};
      svg+=`<line x1="${L}" x2="${W-R}" y1="${y}" y2="${y}" stroke="#e3dfd8"/><text x="${L-6}" y="${y+4}" text-anchor="end">${number('duration')}</text><text x="${W-R+8}" y="${y+4}" fill="#b35342" data-axis="yield">${number('yield',true)}</text><text x="${W-2}" y="${y+4}" text-anchor="end" fill="#527fa1" data-axis="spread">${number('spread')}</text>`;
    }
    for(const s of rows){if(!visible[s.key])continue;let path='',lastDate=null;for(const p of s.points){const split=lastDate===null||Date.parse(p[0])-Date.parse(lastDate)>12*86400000;path+=`${split?'M':'L'}${X(p[0]).toFixed(2)},${Y(p[1],s.axis).toFixed(2)} `;lastDate=p[0];}svg+=`<path data-history-series="${s.key}" d="${path}" fill="none" stroke="${s.color}" stroke-width="${s.key==='duration'?2.3:1.8}"${s.dash?` stroke-dasharray="${s.dash}"`:''}/>`;}
    const ticks=W<600?2:4;for(let i=0;i<=ticks;i++){const day=new Date(x0+(x1-x0)*i/ticks).toISOString().slice(0,10);svg+=`<text x="${L+pw*i/ticks}" y="${H-7}" text-anchor="${i===0?'start':i===ticks?'end':'middle'}">${day}</text>`;}
    svg+=`<line data-history-cursor x1="${L}" x2="${L}" y1="${T}" y2="${H-B}" stroke="#8a99a8" stroke-dasharray="3 3" visibility="hidden"/></svg>`;
    return {svg,W,L,R,x0,x1,X,rows};
  }
  function mountDurationHistory(host,d){
    const data=durationHistorySeries(d);if(!data.days.length){host.innerHTML='<p>暂无有效日频久期。</p>';return;}
    let left=0,right=data.days.length-1,position=right;const visible={duration:true,yield:true,spread:true,spread2:false};
    const legend=data.series.map(s=>`<button type="button" data-history-toggle="${s.key}" aria-pressed="${visible[s.key]}"><i style="border-top:2px ${s.dash?'dashed':'solid'} ${s.color}"></i>${esc(s.label)}</button>`).join('');
    host.innerHTML=`<div class="market-history" data-model-first="${data.modelFirst}" data-model-last="${data.modelLast}"><div class="market-history-legend" aria-label="走势曲线开关">${legend}</div><div data-history-plot></div><div class="market-history-readout" role="status" aria-live="off"></div><div class="market-history-nav"><div class="market-history-overview" aria-hidden="true"></div><div class="market-history-sliders"><input type="range" min="0" max="${right}" value="0" data-history-start aria-label="拖动起始日期"><input type="range" min="0" max="${right}" value="${right}" data-history-end aria-label="拖动结束日期"></div></div><div class="market-history-dates"><label>开始<input type="date" data-history-date-start min="${data.first}" max="${data.last}" value="${data.first}"></label><span>—</span><label>结束<input type="date" data-history-date-end min="${data.first}" max="${data.last}" value="${data.days[right]}"></label><button type="button" data-history-reset>重置区间</button></div><p class="market-history-coverage">日频久期：${data.modelFirst}—${data.modelLast}；国债：${data.yieldFirst||'—'}—${data.yieldLast||'—'}。聚合使用当日有效基金，每个产品一票。<span data-history-spread2-coverage hidden> 10Y−2Y：${data.series.find(s=>s.key==='spread2').points[0]?.[0]||'—'}—${data.series.find(s=>s.key==='spread2').points.at(-1)?.[0]||'—'}。</span></p></div>`;
    const plot=host.querySelector('[data-history-plot]'),tip=host.querySelector('.market-history-readout'),start=host.querySelector('[data-history-start]'),end=host.querySelector('[data-history-end]'),dateStart=host.querySelector('[data-history-date-start]'),dateEnd=host.querySelector('[data-history-date-end]'),nav=host.querySelector('.market-history-sliders');
    const maps=data.series.map(s=>new Map(s.points.map(p=>[p[0],p])));
    let geometry;
    const show=index=>{position=Math.max(left,Math.min(right,index));const day=data.days[position],cursor=plot.querySelector('[data-history-cursor]');if(!cursor)return;const x=geometry.X(day);cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);cursor.setAttribute('visibility','visible');tip.innerHTML=`<b>${day}</b>`+data.series.map((s,i)=>{if(!visible[s.key])return '';const p=maps[i].get(day);return `<span><i style="background:${s.color}"></i>${esc(s.label)}：<strong>${p?fmt(p[1],s.axis==='spread'?1:2)+s.unit:'当日无值'}</strong>${s.key==='duration'&&p?.[2]!=null?` · ${p[2]}只`:''}</span>`;}).join('');};
    const draw=()=>{host.querySelector('[data-history-spread2-coverage]').hidden=!visible.spread2;geometry=durationHistorySvg(data,data.days[left],data.days[right],plot.getBoundingClientRect().width,visible);plot.innerHTML=geometry.svg;start.value=left;end.value=right;dateStart.value=data.days[left];dateEnd.value=data.days[right];nav.style.setProperty('--history-left',`${left/(data.days.length-1||1)*100}%`);nav.style.setProperty('--history-right',`${(1-right/(data.days.length-1||1))*100}%`);const svg=plot.querySelector('svg');svg.addEventListener('pointermove',e=>{const rect=svg.getBoundingClientRect(),time=geometry.x0+((e.clientX-rect.left)/rect.width*geometry.W-geometry.L)/(geometry.W-geometry.L-geometry.R)*(geometry.x1-geometry.x0);let lo=left,hi=right;while(lo<hi){const mid=(lo+hi)>>1;Date.parse(data.days[mid])<time?lo=mid+1:hi=mid;}if(lo>left&&Math.abs(Date.parse(data.days[lo-1])-time)<Math.abs(Date.parse(data.days[lo])-time))lo--;show(lo);});svg.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();show(e.key==='Home'?left:e.key==='End'?right:position+(e.key==='ArrowLeft'?-1:1));}});show(position);};
    const closest=(value,last=false)=>{let lo=0,hi=data.days.length-1;while(lo<hi){const m=(lo+hi)>>1;data.days[m]<value?lo=m+1:hi=m;}return last&&data.days[lo]>value?Math.max(0,lo-1):lo;};
    const syncSelect=()=>{const selector=host.closest('.subpanel')?.querySelector('[data-market-range]');if(selector)selector.value='custom';};
    start.addEventListener('input',()=>{left=Math.min(Number(start.value),right-1);left=Math.max(0,left);syncSelect();draw();});end.addEventListener('input',()=>{right=Math.max(Number(end.value),left+1);right=Math.min(data.days.length-1,right);syncSelect();draw();});
    dateStart.addEventListener('change',()=>{if(dateStart.value){left=Math.min(closest(dateStart.value),Math.max(0,right-1));syncSelect();draw();}});dateEnd.addEventListener('change',()=>{if(dateEnd.value){right=Math.max(closest(dateEnd.value,true),Math.min(data.days.length-1,left+1));syncSelect();draw();}});
    host.querySelector('[data-history-reset]').addEventListener('click',()=>{left=0;right=data.days.length-1;position=right;const selector=host.closest('.subpanel')?.querySelector('[data-market-range]');if(selector)selector.value='all';draw();});
    host.querySelectorAll('[data-history-toggle]').forEach(button=>button.addEventListener('click',()=>{const key=button.dataset.historyToggle;visible[key]=!visible[key];button.setAttribute('aria-pressed',String(visible[key]));draw();}));
    const selector=host.closest('.subpanel')?.querySelector('[data-market-range]');selector?.addEventListener('change',()=>{if(selector.value==='custom')return;left=selector.value==='all'?0:closest(root.FundResearch.monthStart(data.last,{'1y':12,'6m':6,'3m':3}[selector.value]));right=data.days.length-1;position=right;draw();});
    const model=data.series[0].points,min=Math.min(...model.map(p=>p[1])),max=Math.max(...model.map(p=>p[1])),x0=Date.parse(data.first),x1=Date.parse(data.last);host.querySelector('.market-history-overview').innerHTML=`<svg viewBox="0 0 900 42" preserveAspectRatio="none"><path d="${model.map((p,i)=>`${i?'L':'M'}${((Date.parse(p[0])-x0)/(x1-x0||1)*900).toFixed(2)},${(38-(p[1]-min)/(max-min||1)*34).toFixed(2)}`).join(' ')}" fill="none" stroke="#b9a17c" stroke-width="1"/></svg>`;
    draw();let previousWidth=plot.getBoundingClientRect().width;if(typeof ResizeObserver==='function')new ResizeObserver(()=>{const w=plot.getBoundingClientRect().width;if(w>0&&Math.abs(w-previousWidth)>5){previousWidth=w;draw();}}).observe(plot);
  }
  function marketReading(d){
    const history=durationHistorySeries(d),last=key=>history.series.find(s=>s.key===key)?.points.at(-1);
    const duration=last('duration'),yield10=last('yield'),spread=last('spread');
    const card=(label,point,digits,unit)=>`<div><small>${label}</small><strong>${point?fmt(point[1],digits):'—'}<em>${unit}</em></strong><span>${esc(point?.[0]||'暂无数据')}</span></div>`;
    const m2=root.FundResearch.durationM2.matches(d);
    const carry=root.FundResearch.durationM2.carry(d,duration?.[0]);
    return `<p class="market-reading-intro">先看纯债基金对利率变化的敏感程度，再看国债利率与长短端利差，最后比较不同涨幅基金的久期。</p><div class="market-rate-facts">${card('纯债估计久期中位数',duration,3,'年')}${card('10年期国债收益率',yield10,4,'%')}${card('10年−1年期限利差',spread,2,'bp')}</div><p class="market-reading-guide">久期越长，通常对利率变化越敏感；国债收益率与债券价格通常反向变动。期限利差是长、短期国债收益率之差，100bp等于1个百分点。${m2?'M2 估计的':''}久期中位数使用当日有结果的基金，每个产品一票。</p>${carry?'<p class="method-note" data-duration-carry>'+esc(carry)+'</p>':''}${m2?root.FundResearch.durationM2.details(d,duration?.[0]):''}`;
  }
  function render(host,d){
    const size=d.classes.reduce((a,c)=>a+c.size,0),sc=d.classes.reduce((a,c)=>a+c.size_count,0);
    host.innerHTML=`<div class="market-overview"><div class="section-heading"><div><p class="eyebrow">纯债基金</p><h2>纯债基金的市场概览</h2></div><p>${esc(d.date)} · 产品口径，A/C等份额合并</p></div>
      <p class="method-note" data-market-status></p>${marketReading(d)}<details class="market-coverage"><summary>基金覆盖与规模范围</summary><div class="market-facts"><div><small>纯债组合</small><strong>${d.total.toLocaleString()}<em>只</em></strong></div><div><small>${esc(d.report_date)} 披露规模 · ${sc}只</small><strong>${fmt(size/1e12)}<em>万亿元</em></strong></div><div><small>日频久期可用</small><strong>${d.available.toLocaleString()}<em>只</em></strong></div><div><small>久期至 ${esc(d.date)}</small><strong>${d.current.toLocaleString()}<em>只</em></strong></div></div></details>
      <div class="market-grid market-comparison-layout"><article class="subpanel"><h3>市场规模与分类结构</h3><p class="method-note">${esc(d.report_date)} · 净资产合计</p><div class="market-class-bars">${d.classes.map(c=>`<div><span>${esc(c.name)}</span><div><i style="width:${size?c.size/size*100:0}%"></i></div><b>${fmt(c.size/1e8,0)}亿元</b><small>${c.count}只 · 同期规模${c.size_count}只</small></div>`).join('')}</div><p class="method-note">${d.unavailable}只日频估计暂无可用结果 · ${d.available-d.current}只保留较早日期</p></article>
      <article class="subpanel market-comparison" data-market-comparison></article></div>
      <article class="subpanel"><div class="market-panel-head"><h3>走势对照：聚合久期、10Y 国债与10Y−1Y期限利差</h3><select data-market-range aria-label="市场走势区间"><option value="all">可得历史</option><option value="custom">自选区间</option><option value="1y">近1年</option><option value="6m">近6月</option><option value="3m">近3月</option></select></div><div data-market-trend></div></article></div>`;
    void root.FundMarketStatus.mount(host.querySelector('[data-market-status]'),'pure-bond');
    root.FundMarketComparison.mount(host.querySelector('[data-market-comparison]'));
    mountDurationHistory(host.querySelector('[data-market-trend]'),d);
  }

  async function mount(host){
    if(!host||host.dataset.marketMounted||host.dataset.marketLoading)return;
    host.dataset.marketLoading='true';host.innerHTML='<p role="status">正在加载纯债市场概览…</p>';
    try{const d=await load();render(host,d);host.dataset.marketMounted='true';}
    catch(e){host.innerHTML=`<p class="method-note">${esc(e.message)}</p><button type="button" data-market-retry>重试</button>`;host.querySelector('[data-market-retry]').addEventListener('click',()=>mount(host));}
    finally{delete host.dataset.marketLoading;}
  }
  root.FundMarket={mount,chart,durationHistorySeries,durationHistorySvg,mountDurationHistory};
})(typeof window!=='undefined'?window:globalThis);

;
/* Independent candidate API. Does not change navigation, shared page functions or models. */
(function(root){
 'use strict';
 const ok=x=>typeof x==='number'&&Number.isFinite(x),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const pct=x=>ok(x)?(x*100).toFixed(2)+'%':'—',num=(x,n=2)=>ok(x)?x.toLocaleString('zh-CN',{minimumFractionDigits:n,maximumFractionDigits:n}):'—';
 const note=x=>`<p class="bap-note">${esc(x)}</p>`,section=(title,body)=>`<section class="bap-section"><h3>${esc(title)}</h3>${body}</section>`;
 const table=(heads,rows)=>`<div class="bap-table"><table><thead><tr>${heads.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(r=>'<tr>'+r.map(x=>`<td>${x}</td>`).join('')+'</tr>').join(''):`<tr><td colspan="${heads.length}">暂无披露明细。</td></tr>`}</tbody></table></div>`;
 const unit=x=>({fraction:'百分比',percent:'百分比'}[x]||x);
 const field=x=>x.unit==='fraction'?pct(x.value):x.unit==='percent'?(ok(x.value)?num(x.value)+'%':'—'):num(x.value);
 function contextKey(f){if(f.category==='active-equity')return 'active-equity';if(f.category==='convertible-bond')return 'convertible-bond';if(f.category==='hybrid-bond')return f.internal_category==='primary_bond'||f.subtype==='一级债基'?'primary-bond':'secondary-bond';return null;}
 function features(p,selection='latest'){
  if(selection==='latest'&&!p.latest_quotes_on_last_disclosure&&p.periods?.length)selection=p.periods.at(-1).report_date;
  const current=selection==='latest'?p.latest_quotes_on_last_disclosure:(p.periods||[]).find(x=>x.report_date===selection);
  const opts=(p.latest_quotes_on_last_disclosure?[['latest','最近披露权重 × 最新可得行情']]:[]).concat((p.periods||[]).slice().reverse().map(x=>[x.report_date,x.report_date]));
  const controls=`<label>数据视图<select data-bap-feature-period>${opts.map(([k,v])=>`<option value="${esc(k)}"${k===selection?' selected':''}>${esc(v)}</option>`).join('')}</select></label>`;
  if(!current)return section('转债高级特征',controls+note('该视图缺少可用持仓或对应日期行情。'));
  const dates=current.view_kind?`持仓报告 ${current.holdings_report_date}；行情 ${current.quote_date}。按最近披露的原权重计算，并非当前真实仓位，也未按价格漂移估计仓位。`:`持仓与特征报告期 ${current.report_date}。默认只使用7个自然日内可得的源观察值，旧报价不计入本期均值。`;
  const dated=!!current.feature_observation_dates;
  const rows=Object.entries(current.features||{}).map(([key,x])=>{const row=[esc(x.label),field(x),esc(unit(x.unit)),pct(x.coverage_disclosed),pct(x.coverage_all_CB)];if(dated){const ds=ok(x.value)?(current.feature_observation_dates[key]||[]):[];row.push(esc(ds.length===1?ds[0]:ds.length?ds[0]+' ～ '+ds.at(-1):'—'));}return row;});
  const under=Object.values(current.underlying||{}).map(x=>[esc(x.label),field(x),esc(unit(x.unit)),pct(x.coverage_disclosed),pct(x.coverage_all_CB)]);
  return section('转债高级特征',controls+note(dates)+note(`披露转债占净资产 ${pct(current.disclosed_cb_weight_nav)}；资产表全部转债 ${pct(current.asset_cb_weight_nav)}；可定价权重覆盖 ${pct(current.priced_weight_coverage)}。`)+table(['特征','市值加权均值','单位','有该项数据的转债占已披露转债比例','有该项数据的转债占全部转债比例',...(dated?['实际行情日']:[])],rows))+section('转债对应正股特征',table(['特征','市值加权均值','单位','有该项数据的转债占已披露转债比例','有该项数据的转债占全部转债比例'],under))+note('直接股票、转债名义正股映射和Delta敞口分别处理；无Delta输入，不生成股票等价仓位。同事BS边界参数与可复算隐波分列；条款和映射的完整历史生效版本尚未核实。');
 }
 function ownFunds(p,selection){
  const all=p.periods||[],selected=all.find(x=>x.report_date===selection)||all.at(-1),history=p.asset_history||[],latest=history.at(-1);
  const summary=latest?table(['最新资产报告期','基金投资金额（元）','占总资产','占净资产'],[[esc(latest.report_date),num(latest.fund_value_cny),pct(latest.fund_weight_total),pct(latest.fund_weight_nav)]]):note('尚无可核对的基金投资资产表。');
  const trend=root.BondComplete?.line?root.BondComplete.line(history.map(x=>[x.report_date,ok(x.fund_weight_nav)?x.fund_weight_nav*100:null]),'基金投资占净资产',{suffix:'%',points:true}):'';
  const historyTable=`<details class="bap-coverage"><summary>基金投资历史</summary>${table(['报告期','基金投资金额（元）','占总资产','占净资产'],history.slice().reverse().map(x=>[esc(x.report_date),num(x.fund_value_cny),pct(x.fund_weight_total),pct(x.fund_weight_nav)]))}</details>`;
  let body=section('基金投资仓位',summary+trend+historyTable);
  if(!selected)return body+section('持有基金／ETF明细',note('当前未取得可核对的明细；以资产表基金投资金额判断仓位，不能把缺明细当作零投资。'));
  const opts=all.slice().reverse().map(x=>`<option value="${x.report_date}"${x===selected?' selected':''}>${x.report_date}${x.detail_scope==='all'?' · 全部':x.detail_scope==='top10'?' · 前十大':x.detail_scope==='aggregate_only'?' · 仅汇总':' · 已取得明细'}</option>`).join('');
  const scope=selected.detail_scope==='all'?'全部明细':selected.detail_scope==='top10'?'前十大明细':'已取得明细';
  const stale=p.latest_asset_date&&selected.report_date<p.latest_asset_date?note(`所选明细为${selected.report_date}，最新资产期为${p.latest_asset_date}。`):'';
  const amount=ok(selected.asset_fund_value_cny)?`；基金投资总额 ${num(selected.asset_fund_value_cny)}元`:'';
  const aggregateOnly=selected.details_status==='aggregate_only';
  const content=`<label>明细报告期<select data-bap-fund-period>${opts}</select></label>`+stale+(aggregateOnly?note(`基金投资总额 ${num(selected.asset_fund_value_cny)}元。`):note(`${scope} ${selected.rows.length}项；明细合计 ${num(selected.disclosed_value_cny)}元${amount}；金额覆盖 ${pct(selected.coverage_of_asset_funds)}。`));
  const related=x=>x===true?'是':x===false?'否':typeof x==='string'?esc(x):'—';
  const rows=selected.rows.map(r=>[esc(r.held_fund_code),esc(r.held_fund_name),num(r.quantity_shares),num(r.market_value_cny),pct(r.weight_nav),esc(r.held_fund_manager||'—'),esc(r.operation_type||'—'),related(r.related_party)]);
  const details=aggregateOnly?note('本期原报告只列出基金投资合计，未列逐只明细。'):selected.details_status==='confirmed_zero'?note('本期资产表可核对基金投资为零。'):table(['基金代码','名称','持有份额（份）','公允价值（元）','占净资产','管理人','运作方式','关联方基金'],rows);
  return body+section('持有基金／ETF明细 · '+(aggregateOnly?'仅汇总':scope+' '+selected.rows.length+'项 · 金额覆盖 '+pct(selected.coverage_of_asset_funds)),content+details+(selected.source_pdf_url?`<p class="bap-note"><a href="${esc(selected.source_pdf_url)}" target="_blank" rel="noopener">查看本期原报告</a></p>`:''));
 }
 const lockLabel=x=>({'explicit_no_lock':'原文明确无锁定','explicit_locked_percentage':'原文明确锁定比例','duration_only; colleague_assumes_all_locked':'仅有锁定期限；情景按全部锁定','missing_lock_text; explicit10pct_scenario_only':'锁定文本缺失；情景假设10%','unrecognized_text; explicit10pct_scenario_only':'锁定文本待核；情景假设10%'}[x]||x);
 function ipo(p,mode='strict',limit=50){
  const rows=(p.allocations||[]).slice().sort((a,b)=>(a.allocation_date||'').localeCompare(b.allocation_date||'')),key=mode==='scenario'?'colleague_lock_scenario':'strict_lock_estimate';const valid=rows.filter(r=>ok(r[key]?.estimated_gross_spread_cny));const shown=limit==='all'?rows.length:Math.min(rows.length,Number(limit)||50);
  const controls=`<label>锁定口径<select data-bap-ipo-mode><option value="strict"${mode==='strict'?' selected':''}>仅锁定比例有明确依据</option><option value="scenario"${mode==='scenario'?' selected':''}>同事锁定假设情景（逐笔标明）</option></select></label><label>显示记录<select data-bap-ipo-count>${[[50,"最近50笔"],[100,"最近100笔"],["all","全部"]].map(([v,t])=>`<option value="${v}"${String(v)===String(limit)?" selected":""}>${t}</option>`).join("")}</select></label>`;
  return section('打新获配事实与估算',controls+note(`已匹配 ${rows.length} 笔获配（${rows[0]?.allocation_date||'无可用日期'} 至 ${rows.at(-1)?.allocation_date||'无可用日期'}）；当前口径可估算 ${valid.length} 笔。开板日均价是假设卖价，回款不是利润；实际成交与费用未知，净收益保持空缺。`)+table(['获配日','证券','获配股数','发行价','锁定依据','假设卖出日','假设均价','回款（元）','毛价差（元）'],rows.slice(-shown).reverse().map(r=>[esc(r.allocation_date),esc(r.stock_code)+' '+esc(r.stock_name),num(r.allocated_shares,0),num(r.issue_price_cny),esc(lockLabel(r.lock.basis)),esc(r.opening_price.assumed_sale_date||'未识别'),num(r.opening_price.assumed_sale_vwap),num(r[key]?.sale_proceeds_cny),num(r[key]?.estimated_gross_spread_cny)]))+note(`当前显示${shown}笔；选择“全部”查看所有获配记录。无匹配记录不等于未打新；缺锁定文本的10%和仅期限文本的全锁定均属于假设。`))+section('历史区间估算',table(['区间','平均净资产（元）','已匹配笔数','明确锁定的毛价差贡献','情景毛价差贡献','P35回款率（不是收益）'],(p.bridge_intervals||[]).slice().reverse().map(x=>[esc(x.start+' → '+x.end),num(x.average_NAV_cny),String(x.observed_allocation_rows),pct(x.strict_lock_gross_spread_rate_allocated_in_period),pct(x.colleague_scenario_gross_spread_rate_allocated_in_period),pct(x.colleague_P35_proceeds_rate_allocated_in_period)])))+note('毛价差按获配日或假设卖出日分别统计；实际成交、费用、融资成本及部分获配记录尚缺，净收益暂缺。');
 }
 function windowStats(points,start,end){
  const rows=points.filter(x=>x[0]>=start&&x[0]<=end&&ok(x[1])&&x[1]>0);if(rows.length<2)return {n:rows.length,value:null,first:rows[0]?.[0],last:rows.at(-1)?.[0]};let peak=rows[0][1],dd=0;for(const[d,v]of rows){peak=Math.max(peak,v);dd=Math.min(dd,v/peak-1);}return {n:rows.length,value:rows.at(-1)[1]/rows[0][1]-1,first:rows[0][0],last:rows.at(-1)[0],maxDrawdown:dd,points:rows};
 }
 const colors=['#9a2034','#b68945','#376a80','#687c4b','#916e92','#758395'];
 function multiChart(lines,label){
  const valid=lines.filter(x=>x.points?.length>1);if(!valid.length)return note('当前区间缺少可比较曲线，不填充或延长缺失序列。');
  const dates=valid.flatMap(x=>x.points.map(p=>Date.parse(p[0]))),values=valid.flatMap(x=>x.points.map(p=>p[1]));const x0=Math.min(...dates),x1=Math.max(...dates),lo=Math.min(...values),hi=Math.max(...values);
  const paths=valid.map((s,i)=>`<path d="${s.points.map(([d,v],j)=>(j?'L':'M')+(50+(Date.parse(d)-x0)/(x1-x0||1)*680).toFixed(2)+','+(145-(v-lo)/(hi-lo||1)*115).toFixed(2)).join('')}" fill="none" stroke="${colors[i%colors.length]}" stroke-width="2"/>`).join('');
  return `<div class="bap-legend">${valid.map((s,i)=>`<span style="color:${colors[i%colors.length]}">● ${esc(s.name)}</span>`).join('')}</div><svg width="100%" height="180" class="bap-chart" role="img" tabindex="0" data-bap-chart-lines="${esc(JSON.stringify(valid))}" aria-label="${esc(label)}；悬停或用左右方向键查看数值"><title>${esc(label)}：按实际观察日期绘制，不补零</title><svg data-bap-plot x="50" width="calc(100% - 62px)" height="180" viewBox="50 0 680 180" preserveAspectRatio="none" overflow="visible"><path d="M50 20V145H730" fill="none" stroke="#cfd6db"/>${paths}<line data-bap-rule hidden y1="20" y2="145" stroke="#736b60" stroke-dasharray="3 3"/></svg><text x="42" text-anchor="end" y="25">${num(hi)}</text><text x="42" text-anchor="end" y="145">${num(lo)}</text><text x="50" y="171">${new Date(x0).toISOString().slice(0,10)}</text><text x="100%" dx="-12" text-anchor="end" y="171">${new Date(x1).toISOString().slice(0,10)}</text></svg><output class="bap-chart-readout"></output>`;
 }
 function marketWindow(p,key,start,end,label,compact=false){
  const context=p.contexts[key];if(!context)return note('该类别未配置市场概览。');if(!start||!end||start>end)return note('请选择有效起止日期。');
  const series=context.indices.map(c=>p.indices[c]).filter(Boolean),rows=[],lines=[];
  for(const s of series){const stat=windowStats(s.series,start,end),covered=stat.points&&Math.abs(Date.parse(stat.first)-Date.parse(start))<=14*86400000&&Math.abs(Date.parse(end)-Date.parse(stat.last))<=14*86400000;rows.push([esc(s.name),s.kind==='bond_wealth'?'财富回报（含票息再投资）':'价格回报',esc(stat.first||'—'),esc(stat.last||'—'),String(stat.n),pct(stat.value),pct(stat.maxDrawdown),covered?'区间有足够起止覆盖':'起止覆盖不足/无数据']);if(covered)lines.push({name:s.name,points:stat.points.map(([d,v])=>[d,v/stat.points[0][1]*100])});}
  const stats=table(['指数','回报口径','实际开始','实际结束','观察数','区间回报','最大回撤','覆盖'],rows);return section(label+'：指数市场表现',multiChart(lines,'实际指数区间走势（期初100）')+(compact?'<details class="bap-coverage"><summary>查看区间数据</summary>'+stats+'</details>':stats)+note(compact?'各指数实际起点为100；转债、股票用价格回报，普通债用含票息再投资的财富回报。':'只对起止覆盖相近的序列绘制比较图，其他系列保留实际可得统计；价格与财富回报口径分别标明，不据此宣称同风险收益排名。历史指数回看不是完整成分股PIT。'));
 }
 function marketCard(label,value,caption){return `<div class="bap-market-card"><span>${esc(label)}</span><strong>${value}</strong><small>${esc(caption)}</small></div>`;}
 function convertibleSummary(p,start,end){
  const index=p.indices['000832.SH'],stat=windowStats(index?.series||[],start,end),sample=p.convertible_sample_market,prices=sample?.series||[],price=prices.at(-1),premium=p.convertible_sample_premium,pr=premium?.series?.at(-1),beta=p.convertible_stock_beta?.series?.filter(x=>ok(x[1])&&x[0]<=end).at(-1);
  const cards=[marketCard('中证转债 · 区间涨跌',pct(stat.value),stat.n>1?`${stat.first} 至 ${stat.last}`:'当前区间数据不足'),marketCard('中证转债 · 最大回撤',pct(stat.maxDrawdown),`${stat.n}个实际价格观察日`),marketCard('样本最新价格中位数',price?num(price[1])+'<i>元</i>':'—',price?`${price[0]} · 固定${sample.fixed_price_count}只`:'样本行情待补'),marketCard('样本最新转股溢价中位数',pr?pct(pr[1]):'—',pr?`${pr[0]} · 固定${premium.sample_size}只`:'样本行情待补')].join('');
  const sentence=stat.n>1?`从${stat.first}到${stat.last}，中证转债${stat.value<0?'下跌':'上涨'}${pct(Math.abs(stat.value))}，区间最大回撤${pct(Math.abs(stat.maxDrawdown))}。`:'当前观察区间没有足够的转债指数价格。';
  return `<div class="bap-market-cards">${cards}</div><p class="bap-market-readout">${esc(sentence)}${beta?` 截至${esc(beta[0])}，最近${beta[2]}个共同收益观察的股市联动β为${num(beta[1])}。`:''}</p>`;
 }
 function convertibleSample(p){
  const m=p.convertible_sample_market,s=p.convertible_sample_premium,last=m?.latest;
  if(!last)return section('价格、估值与交易活跃度',note('可得转债样本的价格与交易统计正在补齐；指数表现仍可查看。'));
  const price=m.series?.at(-1),priceText=price?`截至${price[0]}，固定${m.fixed_price_count}只样本的价格中位数为${num(price[1])}元，在${m.first}至${m.last}的${m.dates}个观察日中处于${pct(m.price_percentile_in_sample_history)}分位。`:'';
  const priceChart=section('样本价格处在什么位置',multiChart([{name:'转债全价中位数（元/百元面值）',points:(m.series||[]).map(x=>[x[0],x[1]])}],'固定持券样本价格中位数')+note(priceText));
  const bands=section('相近平价的券，溢价多高',table(['平价区间','转股溢价中位数','有效券数'],(last.parity_bands||[]).map(b=>[esc(b.label),pct(b.premium_median),String(b.count)]))+note(`${last.date} · ${last.parity_count}只有同日价格与平价。平价是按当日转股条件换成股票后的价值；溢价是转债价格高于平价的比例。`)+`<details class="bap-coverage"><summary>查看样本溢价历史</summary>${multiChart([{name:'固定样本转股溢价中位数（%）',points:(s?.series||[]).map(x=>[x[0],x[1]*100])}],'固定持券样本转股溢价历史')}${note(`固定${s?.sample_size||0}只、${s?.dates||0}个观察日；最新溢价中位数在该段样本历史中处于${pct(s?.latest_percentile_in_own_sample_history)}分位。`)}</details>`);
  const activity=section('样本成交是否集中',`<div class="bap-market-cards bap-market-cards-three">${marketCard('当日成交额',ok(last.amount_cny)?num(last.amount_cny/1e8)+'<i>亿元</i>':'—',`${last.amount_count}只成交额有效`)}${marketCard('剩余规模',ok(last.balance_cny)?num(last.balance_cny/1e8)+'<i>亿元</i>':'—',`${last.positive_balance_count}只余额大于零`)}${marketCard('成交额前十集中度',pct(last.top10_amount_share),'前十券成交额 / 样本成交额')}</div>`+note(`${last.date} · ${last.zero_amount_count}只成交额为零；${last.missing_amount_count}只缺成交额。集中度越高，样本交易越集中在少数券上。`));
  return `<div class="bap-market-two">${priceChart}${bands}</div>${activity}<details class="bap-coverage"><summary>样本范围与尚缺指标</summary><p>持券来源共${m.source_bonds}只，${last.date}有${last.positive_balance_count}只余额大于零、${last.quote_count}只价格有效；${last.zero_balance_count}只余额为零，${last.missing_balance_count}只余额缺失。价格历史使用整段均有有效价格的固定${m.fixed_price_count}只；分位窗口仅为${m.first}至${m.last}，共${m.dates}日。</p><p>价格为每百元面值的全价；估值使用同日平价。强赎公告状态、完整历史上市名单和停牌标记尚缺；零成交量与停牌分别处理。上述成交与估值统计范围均为可得持券样本。</p></details>`;
 }
 function convertibleMarket(p,start,end,year){
  const dateInput=(key,label,value)=>`<label>${label}<input type="date" aria-label="${label}" data-bap-${key} value="${value}"></label>`;
  return section('可转债市场',`<p class="bap-market-intro">先看转债指数的涨跌，再看样本价格、转股溢价和成交集中度。转股溢价反映转债价格高于按当日条件转换成股票后价值的比例；样本范围和实际日期分别标明。</p><div class="bap-controls">${dateInput('a-start','观察开始',start)}${dateInput('a-end','观察结束',end)}<button type="button" data-bap-window-reset>近三个月</button></div><div data-bap-cb-summary>${convertibleSummary(p,start,end)}</div><div data-bap-market-a>${marketWindow(p,'convertible-bond',start,end,'当前观察区间',true)}</div><details class="bap-comparison"><summary>增加一个对比区间</summary><div class="bap-controls">${dateInput('b-start','对比开始',year)}${dateInput('b-end','对比结束',end)}</div><div data-bap-market-b>${marketWindow(p,'convertible-bond',year,end,'对比区间',true)}</div></details>`)+convertibleSample(p)+`<div data-bap-cb-beta>${convertibleBeta(p,start,end)}</div>`;
 }
 function convertibleBeta(p,start,end){
  const beta=p.convertible_stock_beta,points=(beta?.series||[]).filter(x=>ok(x[1])&&x[0]>=start&&x[0]<=end);
  return section('转债与股市的联动',multiChart([{name:'转债相对中证800的滚动β',points:points.map(x=>[x[0],x[1]])}],'转债与中证800的历史收益联动')+note('β衡量转债指数日收益随股票指数变化的幅度；使用最近60个共同收益观察，至少40个才展示。β上升表示这段时间对股市变化更敏感。'));
 }
 function bindMarketCharts(host){
  host.querySelectorAll('svg[data-bap-chart-lines]').forEach(svg=>{
   if(svg.dataset.bapChartReady)return;svg.dataset.bapChartReady='1';
   const lines=JSON.parse(svg.dataset.bapChartLines),dates=[...new Set(lines.flatMap(s=>s.points.map(p=>p[0])))].sort(),lo=Date.parse(dates[0]),hi=Date.parse(dates.at(-1)),output=svg.nextElementSibling;let selected=dates.length-1;
   function show(i){
    selected=Math.max(0,Math.min(dates.length-1,i));const date=dates[selected],x=50+(Date.parse(date)-lo)/(hi-lo||1)*680,rule=svg.querySelector('[data-bap-rule]');rule.setAttribute('x1',x);rule.setAttribute('x2',x);rule.removeAttribute('hidden');
    output.textContent=date+' · '+lines.map(s=>{const point=s.points.find(p=>p[0]===date);return s.name+' '+(point?num(point[1],3):'该日无值');}).join('；');
   }
   svg.addEventListener('pointermove',event=>{const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;const matrix=svg.querySelector('[data-bap-plot]').getScreenCTM();if(!matrix)return;const local=point.matrixTransform(matrix.inverse()),time=lo+Math.max(0,Math.min(1,(local.x-50)/680))*(hi-lo);let best=0;for(let i=1;i<dates.length;i++)if(Math.abs(Date.parse(dates[i])-time)<Math.abs(Date.parse(dates[best])-time))best=i;show(best);});
   svg.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();show(event.key==='Home'?0:event.key==='End'?dates.length-1:selected+(event.key==='ArrowLeft'?-1:1));}});show(selected);
  });
 }

 // Display the same window statistics already used by the index detail table.
 function marketBrief(p,key,start,end){
  if(!start||!end||start>end)return note('请选择有效起止日期。');
  const selections={
   'active-equity':[['000300.SH','沪深300 · 大盘股票'],['000905.SH','中证500 · 中盘股票'],['000852.SH','中证1000 · 小盘股票'],['000906.SH','中证800 · 沪深主要股票']],
   'primary-bond':[['CBA00101.CS','中债综合 · 普通债'],['CBA00601.CS','中债国债 · 利率债'],['CBA02001.CS','中债企业债 · 信用债'],['000832.SH','中证转债 · 可转债']],
   'secondary-bond':[['CBA00101.CS','中债综合 · 普通债'],['CBA02001.CS','中债企业债 · 信用债'],['000906.SH','中证800 · 股票'],['000832.SH','中证转债 · 可转债']]
  };
  const rows=(selections[key]||[]).map(([code,label])=>{const index=p.indices[code],stat=windowStats(index?.series||[],start,end);return {code,label,index,stat};});
  return `<div class="bap-market-cards">${rows.map(({code,label,index,stat})=>`<div class="bap-market-card" data-market-brief-code="${esc(code)}"><span>${esc(label)} · 区间涨跌</span><strong>${pct(stat.value)}</strong><small>${index?.kind==='bond_wealth'?'含票息再投资':'价格回报'} · 最大回撤 ${pct(stat.maxDrawdown)}<br>${esc(stat.first||'—')} 至 ${esc(stat.last||'—')}</small></div>`).join('')}</div>`;
 }
 function marketReading(key){
  return {
   'active-equity':'先看大盘、中盘、小盘指数的涨跌，了解市场风格；再看最大回撤，了解期间曾经历多深的下跌。',
   'primary-bond':'先看普通债与信用债的表现，再看转债带来的市场变化。债券财富指数包含票息再投资，转债指数展示价格回报；基金的实际表现还取决于仓位和持券。',
   'secondary-bond':'把普通债、股票和转债分开观察，了解各类市场的涨跌。债券财富指数包含票息再投资，股票和转债展示价格回报；各基金的实际配置比例不同。'
  }[key]||'';
 }
 function market(p,key='active-equity'){
  const c=p.contexts[key];if(!c)return note('该类别暂无市场概览。');const end=p.latest_observation,dt=new Date(end+'T00:00:00Z'),prior=new Date(dt);prior.setUTCMonth(prior.getUTCMonth()-3);const start=prior.toISOString().slice(0,10),year=end.slice(0,4)+'-01-01';
  if(key==='convertible-bond')return convertibleMarket(p,start,end,year);
  const dateInput=(key,label,value)=>`<label>${label}<input type="date" aria-label="${label}" data-bap-${key} value="${value}"></label>`;
  return section(c.name,`<p class="bap-market-intro">${esc(marketReading(key))}</p><div class="bap-controls">${dateInput('a-start','观察开始',start)}${dateInput('a-end','观察结束',end)}<button type="button" data-bap-window-reset>近三个月</button></div><div data-bap-market-brief>${marketBrief(p,key,start,end)}</div><p class="bap-market-readout">区间涨跌看这段时间涨了多少、跌了多少；最大回撤看期间从此前高点向下跌得最多的幅度。每项实际起止日期分别标明。</p><div data-bap-market-a>${marketWindow(p,key,start,end,'当前观察区间',true)}</div><details class="bap-comparison"><summary>增加一个对比区间</summary><div class="bap-controls">${dateInput('b-start','对比开始',year)}${dateInput('b-end','对比结束',end)}</div><div data-bap-market-b>${marketWindow(p,key,year,end,'对比区间',true)}</div></details>`)+`<details class="bap-coverage"><summary>指数范围、回报口径与数据覆盖</summary>${note(c.scope+'。各指数按自身真实截至日展示；当前缓存最长观察日至'+end+'，不代表所有序列均已更新到该日。')}${note('只对起止覆盖相近的序列绘制比较图；起止日期、观察数及覆盖状态见各图的区间数据。无可靠成交额、指数估值或全市场转债溢价输入时保持缺项；新行情与报告由原更新流程刷新。')}${note('价格与财富回报口径分别标明，不据此宣称同风险收益排名。历史指数回看不是完整成分股PIT。')}</details>`;
 }
 function bind(host,p,kind,key){
  if(kind==='features')host.querySelector('[data-bap-feature-period]')?.addEventListener('change',e=>{host.innerHTML=features(p,e.target.value);bind(host,p,kind,key);});
  if(kind==='ownFunds')host.querySelector('[data-bap-fund-period]')?.addEventListener('change',e=>{host.innerHTML=ownFunds(p,e.target.value);bind(host,p,kind,key);});
  if(kind==='ipo'){const draw=()=>{const mode=host.querySelector('[data-bap-ipo-mode]').value,limit=host.querySelector('[data-bap-ipo-count]').value;host.innerHTML=ipo(p,mode,limit);bind(host,p,kind,key);};host.querySelectorAll('[data-bap-ipo-mode],[data-bap-ipo-count]').forEach(x=>x.addEventListener('change',draw));}
  if(kind==='market'){
   bindMarketCharts(host);
   const draw=()=>{const v=x=>host.querySelector(`[data-bap-${x}]`).value;host.querySelector('[data-bap-market-a]').innerHTML=marketWindow(p,key,v('a-start'),v('a-end'),'当前观察区间',true);host.querySelector('[data-bap-market-b]').innerHTML=marketWindow(p,key,v('b-start'),v('b-end'),'对比区间',true);if(key!=='convertible-bond')host.querySelector('[data-bap-market-brief]').innerHTML=marketBrief(p,key,v('a-start'),v('a-end'));if(key==='convertible-bond'){host.querySelector('[data-bap-cb-summary]').innerHTML=convertibleSummary(p,v('a-start'),v('a-end'));host.querySelector('[data-bap-cb-beta]').innerHTML=convertibleBeta(p,v('a-start'),v('a-end'));}bindMarketCharts(host);};
   host.querySelectorAll('input[type=date]').forEach(x=>x.addEventListener('change',draw));host.querySelector('[data-bap-window-reset]')?.addEventListener('click',()=>{host.innerHTML=market(p,key);bind(host,p,kind,key);});
  }
 }
 const cache=new Map();
 function termAt(p,code,cutoff,strict=true){
  const snapshots=(p.bonds?.[code]||[]).filter(x=>x.observed_date&&x.observed_date<=cutoff).sort((a,b)=>a.observed_date.localeCompare(b.observed_date));
  if(strict){const valid=snapshots.filter(x=>x.verified_effective_interval&&x.effective_from<=cutoff&&(!x.effective_to||cutoff<x.effective_to));return valid.at(-1)||{status:'no_verified_historical_effective_interval',fields:null};}
  const fields={};for(const s of snapshots)for(const[k,v]of Object.entries(s.fields||{}))fields[k]={value:v,observed_date:s.observed_date,effective_interval_verified:false};
  return {status:snapshots.length?'observed_snapshots_only':'no_snapshot_known_by_cutoff',fields,snapshots:snapshots.length};
 }
 async function load(index,kind,code,loader){
  const module=index.modules[kind],entry=module?.path?module:module?.funds?.[code];if(!entry)throw new Error('该模块或基金没有登记载荷');const hash=entry.content_hash;if(!hash)throw new Error('载荷缺内容版本，请先更新数据索引');const key=kind+':'+code+':'+hash;
  if(cache.has(key))return cache.get(key);const promise=(async()=>{const get=()=>module.path?root[module.global_name]:root[module.global_name]?.[code];let p=get();if(p?._content_hash!==hash){await loader(entry.path+'?v='+entry.file_sha256.slice(0,16),kind,get);p=get();}if(p?._content_hash!==hash||(!module.path&&p.code!==code))throw new Error('载荷身份或版本不符，保留旧有效结果并重试');return p;})().catch(e=>{cache.delete(key);throw e;});cache.set(key,promise);return promise;
 }
 const api={convertibleSummary,convertibleSample,convertibleMarket,bindMarketCharts,features,ownFunds,ipo,market,marketWindow,windowStats,multiChart,contextKey,termAt,load,bind};root.BondAdvancedPack=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);

;
/* Small adapter: use the existing bounded loaders and the validated local API. */
(function(root){
 'use strict';
 const base='https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/',prefix=['data','fund_dashboard',''].join('/');
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let indexPromise;
 function dataURL(path){
  if(!path.startsWith(prefix))throw new Error('补充数据路径无效');
  const rel=path.slice(prefix.length);
  if(!/^(?:(?:own_fund_investments|cb_advanced_inputs|ipo_inputs)\/\d{6}\.(?:OF|SH|SZ)|applicable_market_context|cb_term_snapshots|bond_advanced_pack_index)\.js(?:\?v=[a-f0-9]+)?$/.test(rel))throw new Error('补充数据路径未登记');
  return base+rel;
 }
 function loader(path,label,get){
  const url=dataURL(path);
  if(typeof loadDataScript==='function')return loadDataScript(url,label,get);
  if(typeof loadHomepageScript==='function')return loadHomepageScript(url,label,get);
  return Promise.reject(new Error('网页数据加载器未准备好'));
 }
 function index(){
  if(root.BOND_ADVANCED_PACK_INDEX?.schema_version==='bond_advanced_pack_index.v1'&&root.BOND_ADVANCED_PACK_INDEX?.modules)return Promise.resolve(root.BOND_ADVANCED_PACK_INDEX);
  if(!indexPromise){
   const value=typeof DASHBOARD_DATA_VERSION!=='undefined'?DASHBOARD_DATA_VERSION:typeof catalog!=='undefined'?catalog?.generated_at:null;
   const version=String(value||'1').replace(/[^a-f0-9]/gi,'').slice(0,32);
   indexPromise=loader(prefix+'bond_advanced_pack_index.js?v='+version,'债基补充资料',()=>{
    const p=root.BOND_ADVANCED_PACK_INDEX;if(p?.schema_version!=='bond_advanced_pack_index.v1'||!p.modules)throw new Error('债基补充资料索引不完整');return p;
   }).catch(e=>{indexPromise=null;throw e;});
  }
  return indexPromise;
 }
 async function payload(kind,code){return root.BondAdvancedPack.load(await index(),kind,code,loader);}
 async function mount(host,kind,code){
  if(!host)return false;
  const kinds={features:'cb_advanced_inputs',ownFunds:'own_fund_investments',ipo:'ipo_inputs'};
  if(!kinds[kind])throw new Error('补充资料类型无效');
  if(host.dataset.advancedReady===code+':'+kind)return true;
  host.setAttribute('aria-busy','true');if(!host.hasChildNodes())host.innerHTML='<p class="method-note" data-advanced-loading>正在加载补充资料…</p>';
  try{
   const p=await payload(kinds[kind],code);if(!host.isConnected)return false;
   host.innerHTML=root.BondAdvancedPack[kind](p);root.BondAdvancedPack.bind(host,p,kind);host.dataset.advancedReady=code+':'+kind;if(kind==='ownFunds')host.parentElement?.querySelector?.('[data-bc-own-fallback]')?.remove?.();return true;
  }catch(e){
   if(host.isConnected){host.querySelector('[data-advanced-loading]')?.remove();let message=host.querySelector('[data-advanced-error]');if(!message){message=document.createElement('div');message.dataset.advancedError='';host.append(message);}message.innerHTML=`<p class="method-note">补充资料暂未加载：${esc(e.message)}</p><button type="button" data-advanced-retry>重试</button>`;message.querySelector('button').addEventListener('click',()=>{message.remove();void mount(host,kind,code);});}
   return false;
  }finally{host.removeAttribute('aria-busy');}
 }
 async function mountMarket(host,category,subtype='all'){
  if(!host)return;
  const supported=['active-equity','hybrid-bond','convertible-bond'];host.hidden=!supported.includes(category);if(host.hidden)return;
  const hybrid=category==='hybrid-bond',key=hybrid?(subtype==='primary_bond'?'primary-bond':'secondary-bond'):category;
  const selection=category+':'+subtype;
  if(host.dataset.advancedCategory===selection)return;
  host.dataset.advancedCategory=selection;
  try{
   const p=await payload('market','');if(host.hidden||host.dataset.advancedCategory!==selection)return;
   host.innerHTML=(hybrid&&subtype==='all'?'<div class="bap-market-switch" role="group" aria-label="债基市场类型"><button type="button" data-bap-context="secondary-bond" aria-pressed="true">二级债基市场</button><button type="button" data-bap-context="primary-bond" aria-pressed="false">一级债基市场</button></div>':'')+'<div data-advanced-market-body></div>';
   const body=host.querySelector('[data-advanced-market-body]');
   const headerStatus=host.closest('#home-market-research')?.querySelector('#home-market-date');
   const show=k=>{body.innerHTML=(headerStatus?'':'<p class="method-note" data-market-status></p>')+root.BondAdvancedPack.market(p,k);root.FundMarketStatus?.mount(headerStatus||body.querySelector('[data-market-status]'),k);root.BondAdvancedPack.bind(body,p,'market',k);host.querySelectorAll('[data-bap-context]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.bapContext===k)));};
   host.querySelectorAll('[data-bap-context]').forEach(b=>b.addEventListener('click',()=>show(b.dataset.bapContext)));show(key);
  }catch(e){if(host.dataset.advancedCategory!==selection)return;delete host.dataset.advancedCategory;host.innerHTML=`<p class="method-note">市场概览暂未加载：${esc(e.message)}</p><button type="button" data-advanced-market-retry>重试</button>`;host.querySelector('button').addEventListener('click',()=>mountMarket(host,category,subtype));}
 }

 root.BondAdvancedUI={mount,mountMarket,payload,dataURL};
 if(typeof module!=='undefined')module.exports=root.BondAdvancedUI;
})(typeof window!=='undefined'?window:globalThis);

;
/* Full disclosed weights, loaded only for visible rows. No model calculation. */
(function () {
  const labels = {sector:'板块',level1:'中信一级',level2:'中信二级',level3:'中信三级'};
  const requested = new Map(), failures = new Map();
  let level = new URLSearchParams(location.search).get('industryView') || 'level1';
  if (!labels[level]) level = 'level1';
  const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const percent = n => `${(n*100).toFixed(n>0 && n<.001 ? 2 : 1)}%`;
  const palette = ['#ac674c','#537d8d','#8b8b52','#a47b9c','#c49a50','#629286','#b87779','#727fa1','#9d785b','#83a4a0','#ad9b77','#7f8563','#bb8070','#6f99b0','#b19bc1','#c3ad66'];
  const fixed = {'科技':'#537d8d','消费':'#ac674c','制造':'#8b8b52','金融':'#a47b9c','周期':'#c49a50','医疗':'#629286','电子':'#537d8d','通信':'#ac674c','基础化工':'#8b8b52','电力设备及新能源':'#c49a50','医药':'#629286','港股':'#7f8563','未映射':'#a29b91','UNKNOWN':'#a29b91'};
  function color(name) { let hash=0; for(const c of name) hash=(hash*31+c.charCodeAt(0))>>>0; return fixed[name] || palette[hash%palette.length]; }
  function entries(record, selected) {
    const weights = selected==='sector' ? record?.sector_weights : record?.industry_weights?.[selected];
    return Object.entries(weights || {}).filter(([,v])=>typeof v==='number' && Number.isFinite(v) && v>0).sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0],'zh-CN'));
  }
  function markup(record, selected, stockWeight, assetDate="") {
    if(stockWeight===0 && assetDate) return `<span class="industry-empty">无股票持仓</span><small class="industry-date">${escape(assetDate)} · 资产配置披露</small>`;
    if(!record?.report_date) return '<span class="industry-empty">暂无完整行业披露</span>';
    const rows=entries(record,selected), total=rows.reduce((s,[,v])=>s+v,0), scale=Math.max(1,total);
    if(!rows.length) return `<span class="industry-empty">${record.disclosed_stock_weight==null || record.disclosed_stock_weight===0?'该报告期暂无可用股票明细':'该层级暂无行业映射'}</span>`;
    const segment=([name,value],grouped=false)=>`<span class="industry-segment${grouped?' industry-other':''}" tabindex="0" style="width:${value/scale*100}%;background:${grouped?'#a8a097':color(name)}" aria-label="${escape(name)}，占净值${percent(value)}" title="${escape(name)} · 占净值 ${percent(value)}"><span class="industry-tooltip">${escape(name)} ${percent(value)}</span></span>`;
    const legend=([name,value])=>`<span class="industry-key"><i style="background:${color(name)}"></i><span>${escape(name)}</span><b>${percent(value)}</b></span>`;
    const main=rows.slice(0,3), tail=rows.slice(3);
    const other=tail.length ? segment([`其他${tail.length}个已披露${selected==='sector'?'板块':'行业'}`,tail.reduce((sum,row)=>sum+row[1],0)],true) : '';
    const uncovered=total<1 ? `其余净值比例 ${percent(1-total)}` : '';
    return `<div class="industry-stack" aria-label="${labels[selected]}分布，占净值，合计${percent(total)}">${main.map(row=>segment(row)).join('')}${other}${total<1?`<span class="industry-remainder" style="width:${(1-total)*100}%" tabindex="0" role="img" aria-label="${uncovered}" title="${uncovered}"></span>`:''}</div><div class="industry-top">${rows.slice(0,3).map(legend).join('')}</div><details class="industry-breakdown"><summary>全部 ${rows.length} 项 · 合计 ${percent(total)}</summary><div>${rows.map(legend).join('')}${uncovered?`<small class="industry-uncovered">${uncovered}</small>`:''}</div></details><small class="industry-date">${escape(record.report_date || '报告期未提供')} · ${labels[selected]} · 占净值${total>1?' · 条长按合计缩放':''}</small>`;
  }
  function placeholder(fund) {
    return `<div class="industry-composition" data-industry-code="${escape(fund.code)}" data-asset-date="${escape(fund.asset?.report_date || '')}" data-stock-weight="${typeof fund.asset?.stock_weight==='number'?fund.asset.stock_weight:''}"><span class="industry-empty">${fund.asset?.stock_weight===0 && fund.asset?.report_date?'无股票持仓':'行业分布加载中…'}</span></div>`;
  }
  function load(prefix) {
    if(window.INDUSTRY_BAR_SHARDS?.[prefix]) return Promise.resolve();
    if(requested.has(prefix)) return requested.get(prefix);
    const task=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      const finish=error=>{clearTimeout(timer);script.remove();error?reject(error):resolve();};
      const timer=setTimeout(()=>finish(new Error('行业分布加载超时')),20000);
      script.src=`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/industry_bars/${prefix}.js`;
      script.onload=()=>finish(window.INDUSTRY_BAR_SHARDS?.[prefix]?null:new Error('行业分布内容缺失'));
      script.onerror=()=>finish(new Error('行业分布暂未载入'));
      document.head.append(script);
    }).catch(error=>{requested.delete(prefix);failures.set(prefix,error.message);throw error;});
    requested.set(prefix,task); return task;
  }
  function paint(node) {
    if(!node.isConnected) return;
    const code=node.dataset.industryCode, prefix=code.slice(0,3), stock=node.dataset.stockWeight===''?null:Number(node.dataset.stockWeight);
    const record=window.FUND_STOCK_CLASSIFICATION?.funds?.[code] || window.INDUSTRY_BAR_SHARDS?.[prefix]?.[code];
    if(stock!==0 && !record && failures.has(prefix)) {node.innerHTML=`<span class="industry-empty">${escape(failures.get(prefix))}</span> <button type="button" data-industry-retry>重试</button>`;return;}
    node.innerHTML=markup(record,level,stock,node.dataset.assetDate);node.dataset.industryLevel=level;
  }
  function hydrate(root=document) {
    root.querySelectorAll('[data-industry-code]').forEach(node=>{
      const code=node.dataset.industryCode,prefix=code.slice(0,3);
      if((node.dataset.stockWeight==='0' && node.dataset.assetDate)||window.FUND_STOCK_CLASSIFICATION?.funds?.[code]||window.INDUSTRY_BAR_SHARDS?.[prefix]) return paint(node);
      load(prefix).then(()=>paint(node),()=>paint(node));
    });
  }
  function controls(category,hasIndustryCells) {
    const el=document.querySelector('#industry-bar-controls');if(!el)return;
    el.hidden=category==='all'||category==='pure-bond'||!hasIndustryCells;
    el.querySelectorAll('button[data-industry-level]').forEach(b=>{const active=b.dataset.industryLevel===level;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
  }
  function setLevel(value) {
    if(!labels[value])return;level=value;
    document.querySelectorAll('button[data-industry-level]').forEach(b=>{const active=b.dataset.industryLevel===level;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
    const url=new URL(location.href);url.searchParams.set('industryView',level);try{history.replaceState(null,'',url);}catch(_){}
    hydrate();
  }
  document.addEventListener('click',event=>{
    const b=event.target.closest('button[data-industry-level]');if(b){setLevel(b.dataset.industryLevel);return;}
    const retry=event.target.closest('[data-industry-retry]');if(retry){const node=retry.closest('[data-industry-code]');failures.delete(node.dataset.industryCode.slice(0,3));node.innerHTML='<span class="industry-empty">重新加载中…</span>';hydrate(node.parentElement);}
  });
  window.IndustryBars={get level(){return level;},entries,markup,placeholder,hydrate,controls,setLevel};
})();

;
/* Historical NAV calculations for the desktop fund list. */
(function (root) {
  'use strict';
  const MONTHS = { '1m': 1, '3m': 3, '6m': 6, '1y': 12, '3y': 36, '5y': 60 };
  const PERIODS = [...Object.keys(MONTHS), 'ytd'];
  const DAY = 86400000;
  const loaded = new Map();
  const prepared = new Map();
  const failedDetails = new Set();

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const time = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  }

  function monthStart(iso, months) {
    const [year, month, day] = iso.split('-').map(Number);
    const target = new Date(Date.UTC(year, month - 1 - months, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    return target.toISOString().slice(0, 10);
  }

  function pointsBefore(raw, cutoff) {
    const values = new Map();
    for (const point of raw || []) {
      const date = Array.isArray(point) ? point[0] : point.date;
      const rawValue = Array.isArray(point) ? point[1] : point.value ?? point.fund;
      if (!validDate(date) || date > cutoff || rawValue === null || rawValue === undefined || rawValue === '') continue;
      const value = Number(rawValue);
      if (Number.isFinite(value) && value > 0) values.set(date, value);
    }
    return [...values].sort((a, b) => a[0].localeCompare(b[0]));
  }

  function maximumDrawdown(rows, valueIndex = 1) {
    if (rows.length < 2) return null;
    let peak = rows[0][valueIndex], drawdown = 0;
    for (const point of rows) {
      peak = Math.max(peak, point[valueIndex]);
      drawdown = Math.min(drawdown, point[valueIndex] / peak - 1);
    }
    return drawdown;
  }

  function windowStart(end, key) {
    return key === 'ytd' ? end.slice(0, 4) + '-01-01' : monthStart(end, MONTHS[key]);
  }

  // Matches the absolute-return boundary convention in research-core.js.
  function periodMetric(rows, start) {
    if (rows.length < 2 || !validDate(start) || rows[0][0] > start) return null;
    const next = rows.findIndex(point => point[0] >= start);
    if (next < 0) return null;
    const selected = rows.slice(Math.max(0, next - 1));
    if (selected.length < 2) return null;
    return {
      return: selected.at(-1)[1] / selected[0][1] - 1,
      drawdown: maximumDrawdown(selected),
      start: selected[0][0], end: selected.at(-1)[0], observations: selected.length,
    };
  }

  function emptyRelative() {
    return {
      status: 'unavailable', latest_date: null, observations: 0,
      excess_returns: Object.fromEntries(PERIODS.map(key => [key, null])),
      excess_drawdowns: Object.fromEntries(PERIODS.map(key => [key, null])),
      fund_returns: Object.fromEntries(PERIODS.map(key => [key, null])),
      benchmark_returns: Object.fromEntries(PERIODS.map(key => [key, null])),
      period_observations: Object.fromEntries(PERIODS.map(key => [key, 0])),
      tracking_error: null, information_ratio: null,
      tracking_error_window: '1y_daily',
    };
  }

  // Existing index metrics start on the first common day inside each window.
  // They intentionally differ from the absolute-return boundary convention.
  function relativeMetrics(nav, rawBenchmark, cutoff, trackingIndex) {
    const result = emptyRelative();
    result.tracking_index = trackingIndex || null;
    const benchmark = new Map(pointsBefore(rawBenchmark, cutoff));
    const aligned = nav.filter(point => benchmark.has(point[0]))
      .map(point => [point[0], point[1], benchmark.get(point[0])]);
    if (aligned.length < 2) return result;
    const end = aligned.at(-1)[0];
    result.latest_date = end;
    result.observations = aligned.length;
    result.status = 'success';
    for (const key of PERIODS) {
      const start = windowStart(cutoff, key);
      if (aligned[0][0] > start) continue;
      const rows = aligned.filter(point => point[0] >= start);
      if (rows.length < 2) continue;
      const fundReturn = rows.at(-1)[1] / rows[0][1] - 1;
      const benchmarkReturn = rows.at(-1)[2] / rows[0][2] - 1;
      result.fund_returns[key] = fundReturn;
      result.benchmark_returns[key] = benchmarkReturn;
      result.excess_returns[key] = fundReturn - benchmarkReturn;
      result.excess_drawdowns[key] = maximumDrawdown(rows.map(point => [point[0], point[1] / point[2]]));
      result.period_observations[key] = rows.length;
      if (key === '1y' && rows.length > 2) {
        const excess = rows.slice(1).map((point, i) => point[1] / rows[i][1] - point[2] / rows[i][2]);
        const mean = excess.reduce((sum, value) => sum + value, 0) / excess.length;
        const variance = excess.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (excess.length - 1);
        result.tracking_error = Math.sqrt(variance * 252);
        result.information_ratio = result.tracking_error > 0 ? mean * 252 / result.tracking_error : null;
      }
    }
    return result;
  }

  function emptyResult(cutoff) {
    const returns = Object.fromEntries(PERIODS.map(key => [key, null]));
    const drawdowns = Object.fromEntries(PERIODS.map(key => [key, null]));
    return {
      requestedDate: cutoff, actualDate: null,
      performance: { latest_date: null, returns, drawdowns, calendar: { [cutoff.slice(0, 4)]: { return: null, drawdown: null } } },
      relative_metrics: emptyRelative(), current_drawdown: null, underwater_days: null,
      return_top_pct: null, return_top_pct_n: null, drawdown_top_pct: null,
      tenure: null, windows: {},
    };
  }

  function calculate(detail, cutoff, options = {}) {
    if (!validDate(cutoff)) throw new Error('请选择有效的截止日期');
    const result = emptyResult(cutoff);
    const nav = pointsBefore(detail?.nav, cutoff);
    if (!nav.length) return result;
    const end = nav.at(-1)[0];
    result.actualDate = end;
    result.performance.latest_date = end;
    for (const key of PERIODS) {
      const metric = periodMetric(nav, windowStart(cutoff, key));
      result.performance.returns[key] = metric?.return ?? null;
      result.performance.drawdowns[key] = metric?.drawdown ?? null;
      result.windows[key] = metric ? { start: metric.start, end: metric.end, observations: metric.observations } : null;
    }
    result.performance.calendar = {
      [cutoff.slice(0, 4)]: { return: result.performance.returns.ytd, drawdown: result.performance.drawdowns.ytd },
    };
    let high = nav[0][1], highDate = nav[0][0];
    for (const point of nav) if (point[1] >= high) { high = point[1]; highDate = point[0]; }
    result.current_drawdown = nav.at(-1)[1] / high - 1;
    result.underwater_days = Math.round((Date.parse(end) - Date.parse(highDate)) / DAY);
    if (detail?.fund?.category === 'index-enhanced' || options.category === 'index-enhanced') {
      result.relative_metrics = relativeMetrics(nav, detail.benchmark || options.benchmark || [], cutoff, detail.benchmark_code);
    }
    const existingTenure = options.tenure;
    if (existingTenure) {
      const start = existingTenure.start;
      const selected = validDate(start) ? nav.filter(point => point[0] >= start) : [];
      const metric = start <= end && selected.length >= 2 ? {return:selected.at(-1)[1]/selected[0][1]-1,drawdown:maximumDrawdown(selected),start:selected[0][0]} : null;
      result.tenure = {
        ...existingTenure, start, end,
        return: metric?.return ?? null, drawdown: metric?.drawdown ?? null,
        nav_start: metric?.start ?? null,
      };
      if (metric) delete result.tenure.reason;
      else result.tenure.reason = start > end ? '该日尚未进入现任团队任期' : '任期净值不足';
    }
    return result;
  }

  function cachedLoad(key, task) {
    if (!loaded.has(key)) loaded.set(key, Promise.resolve().then(task).catch(error => { loaded.delete(key); throw error; }));
    return loaded.get(key);
  }

  async function mapLimited(items, limit, task) {
    const results = new Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const index = next++;
        results[index] = await task(items[index], index);
      }
    }
    await Promise.all(Array.from({length:Math.min(limit,items.length)}, worker));
    return results;
  }
  function clearFailures() {
    for (const code of failedDetails) loaded.delete('detail:' + code);
    failedDetails.clear();
    prepared.clear();
  }

  async function prepare(funds, cutoff, loadScript) {
    if (!validDate(cutoff)) throw new Error('请选择有效的截止日期');
    const key = cutoff + '|' + funds.map(fund => fund.code).join(',');
    if (prepared.has(key)) return prepared.get(key);
    const pending = (async () => {
      let metrics = root.FUND_VIEW_METRICS;
      if (funds.some(fund => fund.category === 'active-equity') && !metrics) {
        try {
          metrics = await cachedLoad('view-metrics', () => loadScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_view_metrics.js', '任期资料', () => root.FUND_VIEW_METRICS || null));
        } catch (_) { metrics = null; }
      }
      const entries = await mapLimited(funds, 4, async fund => {
        try {
          const detail = root.FUND_DETAIL_DATA?.[fund.code] || await cachedLoad('detail:' + fund.code,
            () => loadScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/funds/' + encodeURIComponent(fund.code) + '.js', '历史净值', () => root.FUND_DETAIL_DATA?.[fund.code] || null));
          let benchmark = detail?.benchmark;
          if (fund.category === 'index-enhanced' && !benchmark?.length && detail?.benchmark_code) {
            const common = root.FUND_COMMON_BENCHMARKS || await cachedLoad('benchmarks',
              () => loadScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/common_benchmarks.js', '指数行情', () => root.FUND_COMMON_BENCHMARKS || null));
            benchmark = common?.benchmarks?.[detail.benchmark_code]?.series;
          }
          failedDetails.delete(fund.code);
          return [fund.code, calculate(detail, cutoff, { category: fund.category, benchmark, tenure: metrics?.funds?.[fund.code]?.tenure })];
        } catch (error) {
          failedDetails.add(fund.code);
          return [fund.code, { ...emptyResult(cutoff), error: error.message || '净值数据暂不可用' }];
        }
      });
      const result = Object.fromEntries(entries);
      if (entries.some(([, value]) => value.error)) prepared.delete(key);
      return result;
    })();
    prepared.set(key, pending);
    try { return await pending; }
    catch (error) { prepared.delete(key); throw error; }
  }

  const api = { prepare, clearFailures, mapLimited, calculate, relativeMetrics, periodMetric, maximumDrawdown, monthStart, pointsBefore, validDate };
  root.DesktopNav = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

;
/* A compact directory for the default list. The full catalog handles the other views. */
(function (root) {
  'use strict';
  if (/\/fund\.html$/.test(location.pathname)) {
    const code = new URLSearchParams(location.search).get('code')?.toUpperCase();
    if (/^\d{6}\.(?:OF|SH|SZ)$/.test(code || '')) {
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'script';
      link.href = 'https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/funds/' + encodeURIComponent(code) + '.js?v=history-v4';
      document.head.append(link);
    }
    return;
  }

  function unpackDirectory(packet) {
    const {wire_format, wire_scope, columns, shares, extra_shares, ...payload} = packet;
    const codes = columns?.[0], names = columns?.[1];
    if (wire_format !== 1 || !Array.isArray(codes) || !Array.isArray(shares) ||
        columns.length !== payload.fields?.length || shares.length !== codes.length ||
        !columns.every(col => Array.isArray(col) && col.length === codes.length)) {
      throw Error('基金筛选目录的列或份额数据不完整');
    }
    const shareClasses = {...extra_shares};
    for (let i=0; i<shares.length; i++) {
      const item = shares[i];
      if (item == null) continue;
      const code = codes[i], name = names[i];
      if (!Array.isArray(item)) { shareClasses[code] = item; continue; }
      const [displayName, representativeClass, entries] = item;
      const aliases = entries.map(([aliasCode, aliasName, fullName, shareClass]) => ({
        code:aliasCode === 0 ? code : aliasCode, name:aliasName === 0 ? name : aliasName,
        full_name:fullName === 0 ? entries[0][2] : fullName, share_class:shareClass
      }));
      shareClasses[code] = {display_name:displayName === 0 ? name : displayName,
        representative_class:representativeClass, aliases};
    }
    return {...payload, rows:codes.map((_, i) => columns.map(col => col[i])),
      lifecycle:{...payload.lifecycle, share_classes:shareClasses}};
  }

  function open(payload) {
    if (payload?.schema_version !== 1 || !payload.ready || !payload.rows?.length ||
        !payload.lifecycle?.records || payload.lifecycle.catalog_generated_at !== payload.generated_at ||
        !payload.fusion || payload.fields?.at(-1) !== 'managers') throw Error('轻量目录尚未就绪');
    const funds = payload.rows.map(row => {
      const [code, name, category, category_label, internal_category, subtype, broad_type, manager,
        inception_date, fund_company, benchmark, latest_date, annualReturn, annualDrawdown, report_date,
        net_asset, stock_weight, convertible_bond_weight, durationDate, durationValue, rankDate,
        rank, drawdown, managerDate, managers] = row;
      return {code, name, category, category_label, internal_category, subtype, broad_type, manager,
        inception_date, fund_company, benchmark,
        performance:{latest_date, returns:{'1y':annualReturn}, drawdowns:{'1y':annualDrawdown}},
        asset:{report_date, net_asset, stock_weight, convertible_bond_weight},
        duration:{report_date:durationDate, value:durationValue},
        listFacts:{rankDate, rank, drawdown, managerDate, managers}};
    });
    root.FUND_LIFECYCLE_DATA = payload.lifecycle;
    root.BOND_CB_FUSION_INDEX = payload.fusion;
    return {homePerformance:true, directoryScope:payload.directory_scope, firstGroups:payload.groups, codeKeys:payload.codeKeys, exactMatches:payload.exactMatches, globalVisibleCount:payload.global_visible_count, generated_at:payload.generated_at, as_of:payload.as_of,
      source:payload.source, counts:payload.counts, funds};
  }
  const routes = {
    'all':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_performance.js', 'FUND_HOME_PERFORMANCE'],
    'active-equity':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_active_equity.js', 'FUND_HOME_ACTIVE_EQUITY'],
    'pure-bond':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_pure_bond.js', 'FUND_HOME_PURE_BOND'],
    'hybrid-bond':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_hybrid_bond.js', 'FUND_HOME_HYBRID_BOND'],
    'convertible-bond':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_convertible_bond.js', 'FUND_HOME_CONVERTIBLE_BOND'],
  };
  function loadFilterAsset(src, version, label, check, loader, timeout) {
    const options = {timeout,retry:false};
    // The preload and every visit share the same HTTP cache entry. The reader
    // checks against the first directory before this data can reach the list.
    return loader(src+'?v=filter-v1',label,check,options)
      .catch(()=>loader(src+'?v='+encodeURIComponent(version),label,check,options));
  }
  const requests = new Map();
  function directory(scope, version, loader) {
    if (!Object.hasOwn(routes,scope)) scope = 'all';
    const key = scope + '/' + version;
    if (!requests.has(key)) {
      const [src, variable] = routes[scope];
      const slug = scope.replaceAll('-','_');
      const packed = 'https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_filter_'+slug+'.js';
      const read = value => {
        if (!value?.ready || value.generated_at !== version) throw Error('目录版本已经变化，请刷新页面。');
        return value;
      };
      const check = () => {
        const packet = read(root['FUND_HOME_FILTER_'+slug.toUpperCase()]);
        if (packet.wire_scope !== scope) throw Error('基金检索目录分类不一致');
        return unpackDirectory(packet);
      };
      const request = loadFilterAsset(packed,version,'基金检索目录',check,loader,45000)
        .catch(() => loader(src+'?v='+encodeURIComponent(version),'基金检索目录',()=>read(root[variable]),{timeout:45000,retry:false}));
      requests.set(key,request);
      request.catch(()=>requests.delete(key));
    }
    return requests.get(key);
  }
  function codeNumber(keyword) {
    const match = /^(\d{6})(?:\.(?:OF|SH|SZ))?$/i.exec(keyword.normalize('NFKC').trim());
    return match ? match[1] : null;
  }
  function codeKey(keyword) {
    const digits=codeNumber(keyword);
    return digits ? String(Number(digits.slice(-2)) % 32).padStart(2,'0') : null;
  }

  const codePages = new WeakMap();
  function addCodePage(first, part, digits) {
    let cache = codePages.get(first);
    if (!cache) {
      cache = {keys:new Set(), matches:new Map(), rows:new Map(), shares:{...first.lifecycle.share_classes}};
      codePages.set(first,cache);
    }
    if (!cache.keys.has(part.key) && !cache.matches.has(digits)) {
      const exact = digits && part.exact && !Array.isArray(part.exact) && typeof part.exact==='object';
      const indices = exact ? (part.exact[digits] ?? []) : null;
      const sparse = Array.isArray(indices) && indices.every(i=>Number.isInteger(i) && i>=0 && i<part.rows.length);
      const selected = sparse ? indices.map(i=>part.rows[i]) : part.rows;
      for (const [ordinal,row] of selected) {
        cache.rows.set(ordinal,row);
        if (part.shares[row[0]]) cache.shares[row[0]]=part.shares[row[0]];
      }
      if (sparse) cache.matches.set(digits,new Set(selected.map(pair=>pair[1][0])));
      else cache.keys.add(part.key);
    }
    // Keep active header and list queries together, including matches found by alternate shares.
    const ordered = [...cache.rows].sort((a,b)=>a[0]-b[0]).map(pair=>pair[1]);
    const codes = new Set(ordered.map(row=>row[0]));
    return {...first, rows:ordered.concat(first.rows.filter(row=>!codes.has(row[0]))),
      codeKeys:new Set(cache.keys), exactMatches:new Map(cache.matches), lifecycle:{...first.lifecycle,share_classes:cache.shares}};
  }
  const codeParts = new WeakMap();
  function codePage(key, first, loader, digits) {
    let parts = codeParts.get(first);
    if (!parts) { parts=new Map(); codeParts.set(first,parts); }
    if (!parts.has(key)) {
      const check = () => {
        const part = root['FUND_HOME_CODE_'+key];
        if (!part?.ready || part.key!==key || part.generated_at!==first.generated_at ||
            !Array.isArray(part.rows) || !part.shares) throw Error('代码检索目录版本不一致');
        return part;
      };
      const pending = loadFilterAsset('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_code_'+key+'.js',first.generated_at,'基金代码检索',check,loader,30000);
      parts.set(key,pending);
      pending.catch(()=>parts.delete(key));
    }
    return parts.get(key).then(part=>addCodePage(first,part,digits));
  }
  root.HomePerformance = {open, directory, codeNumber, codeKey, codePage};
})(window);

;
/* Category market dashboard. Sources and dates are supplied by the published data slice. */
window.CategoryMarket=(()=>{
const keys={'active-equity':'equity','pure-bond':'pure','hybrid-bond':'hybrid','primary-bond':'first','secondary-bond':'second','convertible-bond':'cb'};
const marketLayout = `
/* Stock exposure uses the market chart's palette and controls, scoped to this shadow panel. */
.sm-shortcut{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 16px;padding:9px 0;border-bottom:1px solid var(--line,#e3dfd8);font-size:13px}
.sm-shortcut b{color:var(--ink,#253247);font-weight:600}
.sm-shortcut .linkbtn{margin-left:auto;font-weight:550}
#stock-monitor{scroll-margin-top:calc(var(--desktop-top-height,104px) + 12px);--sm-line:var(--line,#e3dfd8);--sm-sub:var(--muted,#625b55);--sm-blue:#39587c;--sm-bg:#f7f6f2}
#stock-monitor button,#stock-monitor summary,#stock-cross{scroll-margin-block:calc(var(--desktop-top-height,104px) + 8px) 36px}
#stock-monitor [hidden]{display:none}
#stock-monitor [tabindex="-1"]:focus{outline:none}
#stock-monitor h3{margin:0;font-size:16px;font-weight:600}
#stock-monitor .sm-title,#stock-monitor .sm-nav,#stock-monitor .sm-subhead,#stock-monitor .sm-chart-menu,#stock-monitor .sm-when{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px}
#stock-monitor .sm-title{align-items:flex-start}
.sm-surface{container:stock / inline-size;min-width:0}
.sm-title .caption{margin:3px 0 0}
.sm-title .caption,.sm-result{display:flex;flex-wrap:wrap;gap:1px 0}
.sm-title .caption>span,.sm-result>span{display:inline-block;white-space:nowrap}
.sm-title .caption>span+span::before,.sm-result>span+span::before{content:"·";margin-inline:6px}
.sm-metrics button,.sm-compare button{cursor:pointer}
#stock-monitor :is(button,summary,select):focus-visible{outline:2px solid #496d81;outline-offset:1px}
.sm-nav .sm-result{min-width:0}
.sm-title .kicker{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}
.sm-title .kicker span{letter-spacing:normal;color:var(--sm-sub);font-weight:400}
.sm-title button{font-size:13px;font-weight:550;border-radius:3px;padding:6px 11px}
.sm-nav{padding:13px 0;margin:0;border-bottom:1px solid var(--sm-line)}
.sm-choice{min-width:0;display:flex;flex-wrap:wrap;gap:4px 14px}
.sm-choice button{font-size:14px;border:0;border-bottom:2px solid transparent;padding:4px 0;color:var(--sm-sub);background:transparent;border-radius:0;white-space:nowrap}
.sm-choice button[aria-pressed=true]{color:var(--market-accent);font-weight:600;border-color:currentColor}
.sm-choice button:hover{color:var(--market-accent)}
.sm-choice.sm-weight{gap:2px;background:var(--sm-bg);border:1px solid var(--sm-line);border-radius:4px;padding:2px}
.sm-choice.sm-weight button{border:1px solid transparent;padding:5px 12px;font-size:13px;border-radius:3px}
.sm-choice.sm-weight button[aria-pressed=true]{background:white;border-color:var(--sm-line);color:var(--ink,#253247)}
.sm-columns{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(484px,.92fr);align-items:start;gap:0 24px;padding:16px 0}
.sm-columns>*{min-width:0}
.sm-summary{border-left:1px solid var(--sm-line);padding-left:22px}
.sm-title h2,.sm-summary h3{overflow-wrap:anywhere}
.sm-metrics{margin:10px 0 0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;border-block:1px solid var(--sm-line)}
.sm-metrics button{display:grid;gap:2px;justify-items:start;border:0;border-radius:0;border-bottom:2px solid transparent;text-align:left;padding:8px 10px;color:var(--ink,#253247);min-width:0;line-height:1.4}
.sm-metrics button[aria-pressed=true]{border-color:var(--metric);background:#f6f8fa}
.sm-metrics .sm-name,.sm-metrics .sm-change,.sm-when,.sm-result,.sm-definition{font-size:13px}
.sm-name{display:flex;align-items:center;gap:6px}
.sm-name::before{content:"";height:3px;width:12px;background:var(--metric)}
.sm-metrics strong{font-size:clamp(18px,4.1cqi,26px);line-height:1.3;font-weight:600;white-space:nowrap;letter-spacing:-.02em}
.sm-metrics .sm-change{line-height:1.4;display:flex;flex-wrap:wrap;align-items:baseline;column-gap:4px}
.sm-metrics .sm-change span{white-space:nowrap}
.sm-when{color:var(--sm-sub);padding:9px 0 7px}
.sm-when strong{color:var(--ink,#253247)}
.sm-when time{white-space:nowrap}
.sm-chart-menu .sm-choice button{font-size:13px;padding-block:4px}
.sm-chart-menu strong{font-size:16px;font-weight:600}
.sm-legend{display:inline-flex;align-items:center;gap:6px;color:var(--sm-sub)}
.sm-legend::before{content:"";width:17px;border-top:2px dashed #ad7337}
.sm-elbow{padding-top:7px;min-width:0;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;justify-content:space-between;font-size:12px;color:var(--sm-sub)}
#stock-monitor .sm-elbow button{font-size:13px;padding:5px 9px;border-radius:3px}
.sm-elbow button:disabled{cursor:default;color:#777;background:#f7f6f2;border-color:var(--sm-line)}
.sm-elbow .sm-steps{display:flex;gap:4px}
#stock-cross{display:block;width:100%;height:215px;touch-action:pan-y;cursor:crosshair;overflow:visible;color:var(--sm-sub);font-size:12px}
#stock-cross:focus-visible{outline:2px solid #496d81;outline-offset:2px}
#stock-cross text{font-size:12px;fill:currentColor}
#stock-cross .sm-guide line{stroke:#625b55;stroke-width:1;stroke-dasharray:4 3}
#stock-cross .sm-guide rect{fill:#253247}
#stock-cross .sm-guide text{fill:#fff;font-size:11px}
.sm-accuracy{font-size:13px;line-height:1.7;background:var(--sm-bg);padding:9px 12px;color:var(--sm-sub)}
.sm-accuracy strong,.sm-accuracy b{color:var(--ink,#253247);font-weight:600}
.sm-accuracy strong{white-space:nowrap;margin-right:6px}
.sm-accuracy .linkbtn{white-space:nowrap;font-size:13px}
.sm-notice{padding:9px 12px;border-left:3px solid #ba843d;background:#fff6e8;color:#774510;margin:10px 0 2px;line-height:1.6;font-size:13px}
.sm-period-note{padding:12px 0 0;font-size:13px;color:var(--sm-sub)}
.sm-compare{font-size:13px;margin:10px 0 0}
.sm-compare-head,.sm-compare button{display:grid;grid-template-columns:minmax(95px,1.22fr) repeat(4,minmax(0,1fr));column-gap:4px;align-items:center;text-align:right;width:100%;padding:10px 7px;line-height:1.5}
.sm-compare-head{padding-block:7px;background:var(--sm-bg);font-size:12px;color:var(--sm-sub)}
.sm-compare-head span:first-child,.sm-compare .sm-group{text-align:left}
.sm-compare button{border:0;border-bottom:1px solid var(--sm-line);border-radius:0;color:var(--ink,#253247);font-size:13px}
.sm-compare button[aria-pressed=true]{background:#f6f8fa;box-shadow:inset 3px 0 var(--sm-blue)}
.sm-compare button[aria-pressed=true] .sm-group{font-weight:650}
.sm-compare b{font-weight:600}
.sm-compare .sm-mobile{display:none}
.sm-compare button>span,.sm-compare b{white-space:nowrap}
.sm-group small{display:block;font-size:12px;color:var(--sm-sub);font-weight:400}
.sm-anchor{margin-top:14px;padding:12px 14px;background:var(--sm-bg);border-left:3px solid #ad7337}
.sm-anchor-line{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 16px;font-size:13px}
.sm-anchor-line b{margin-left:5px;font-size:16px;white-space:nowrap;font-weight:600}
.sm-anchor p{margin:5px 0 0;font-size:12px;color:var(--sm-sub)}
.sm-definition{color:var(--sm-sub);line-height:1.65;margin:7px 0 0}
.sm-lower{border-top:1px solid var(--sm-line);padding:14px 0 0}
.sm-lower+.sm-lower{margin-top:14px}
.sm-lower .sm-definition{margin:3px 0}
.sm-leaders{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 18px;margin:12px 0}
.sm-leaders .sm-leader-name{display:flex;align-items:baseline;justify-content:space-between;gap:4px 8px;flex-wrap:wrap}
.sm-leaders small{display:block;font-size:12px}
.sm-track{height:5px;background:#efeeea;margin:6px 0}
.sm-track span{display:block;height:100%;background:var(--sm-blue)}
.sm-subhead label{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--sm-sub)}
.sm-subhead select{font-size:13px}
.sm-table{margin-top:9px;min-width:0}
.sm-table table{font-size:13px;text-align:right;font-variant-numeric:tabular-nums}
.sm-table :is(td,th){white-space:nowrap;text-align:right;padding:8px 10px;font-weight:400}
.sm-table tr>th:first-child{text-align:left;color:var(--ink,#253247);font-weight:550}
.sm-table thead th{color:var(--sm-sub);font-weight:550;background:#f7f5f1}
.sm-table tbody tr:hover{background:#f7f9fa}
.sm-table .sm-tdname{display:none}
.sm-table caption{text-align:left;font-size:14px;font-weight:600;color:var(--ink,#253247);padding:5px 0}
.sm-table .sm-range{font-size:12px}
.sm-terms>summary{font-size:14px}
.sm-terms+details{border-top:1px solid var(--sm-line);padding-top:10px}
@container stock (max-width:1000px){
  .sm-columns{grid-template-columns:minmax(0,1fr);gap:16px}
  .sm-summary{padding:14px 0 0;border-block-start:1px solid var(--sm-line);border-inline-start:0}
  .sm-chart-menu .sm-choice button{padding-block:6px}
  .sm-metrics strong{font-size:clamp(20px,4cqi,25px)}
}
@container stock (max-width:1075px){
  .sm-table.sm-errors :is(table,tbody){display:block;min-width:0}
  .sm-table.sm-errors caption{display:block}
  .sm-table.sm-errors thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .sm-table.sm-errors tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:10px;row-gap:6px;border-top:1px solid var(--sm-line);padding:8px 0}
  .sm-table.sm-errors :is(th,td){white-space:normal;text-align:left;border:0;padding:0;overflow-wrap:anywhere}
  .sm-table.sm-errors th{grid-column:1/-1}
  .sm-table.sm-errors .sm-tdname{display:block;color:var(--sm-sub);font-size:12px}
  .sm-table.sm-errors td:last-child{grid-column:1/-1}
}
@container stock (max-width:600px){
  .sm-table.sm-sectors :is(table,tbody){display:block;min-width:0}
  .sm-table.sm-sectors caption{display:block}
  .sm-table.sm-sectors thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .sm-table.sm-sectors tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 8px;border-top:1px solid var(--sm-line);padding:9px 0}
  .sm-table.sm-sectors :is(th,td){white-space:normal;text-align:left;border:0;padding:0;overflow-wrap:anywhere}
  .sm-table.sm-sectors .sm-tdname{display:block;color:var(--sm-sub);font-size:12px}
  .sm-table.sm-sectors th{align-self:center}
  .sm-table.sm-sectors tbody tr:nth-child(2n){background:#fafafa}
  .sm-leaders{grid-template-columns:1fr}
  .sm-leaders .sm-leader-name{font-size:13px}
  .sm-track{margin:4px 0}
  .sm-metrics button{padding:8px 6px}
  .sm-nav .sm-choice{gap:4px 10px}
  .sm-title .caption,.sm-result{display:grid;gap:1px}
  .sm-title .caption>span+span::before,.sm-result>span+span::before{content:none}
  .sm-title .caption>span,.sm-result>span{white-space:normal}
  .sm-result b{white-space:nowrap}
}
@container stock (max-width:475px){
  .sm-metrics .sm-change{font-size:12px;display:grid}
  .sm-metrics button{padding:8px 3px}
  .sm-metrics strong{font-size:clamp(15px,5.2cqi,21px)}
  .sm-name{font-size:12px;gap:4px}
  .sm-name::before{width:9px}
  .sm-compare-head{display:none}
  .sm-compare button{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 4px;padding:9px 7px}
  .sm-compare button .sm-group{grid-column:1/3;display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px}
  .sm-compare .sm-mobile{display:block;font-size:12px;color:var(--sm-sub)}
  .sm-compare button>span:not(.sm-group){text-align:left}
  .sm-compare b{font-size:15px}
  .sm-compare-head+button{border-top:1px solid var(--sm-line)}
  .sm-elbow .sm-steps{margin-left:auto}
  .sm-chart-menu .sm-choice button,.sm-weight button{min-height:36px}
  .sm-title .caption,.sm-accuracy,.sm-definition,.sm-period-note{font-size:12px}
  .sm-accuracy strong{display:block}
  #stock-cross{height:190px}
  .sm-anchor{padding:10px}
  .sm-table.sm-errors tbody tr{grid-template-columns:repeat(2,minmax(0,1fr))}
  .sm-table.sm-errors .sm-range{font-size:12px}
}


.period-picker{display:flex;align-items:center;gap:8px}.period-label{display:none}
#dates .date-status:not(:empty)::before{content:" · "}
.holding-choice,.holding-group-size{display:none}
@media(max-width:680px){
  #stock-monitor{scroll-margin-top:6px}
  .period{display:grid;grid-template-columns:minmax(0,1fr);justify-content:stretch;gap:4px}
  .period-picker{grid-row:1;min-width:0;justify-content:space-between;flex-wrap:wrap}
  .period-label{display:inline;font-weight:600}
  .period #dates{display:grid;gap:2px;white-space:normal;text-align:left;font-size:12px;line-height:1.5}
  #dates .date-window{color:var(--ink,#253247);font-size:13px}
  #dates .date-status:empty{display:none}
  #dates .date-status:not(:empty)::before{content:none}
  .holding-choice{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0;font-size:13px}
  .holding-choice select{min-height:38px;max-width:100%}
  .holdings-table,.smalltbl.holdings-table{min-width:0;width:100%}
  .holdings-table th,.holdings-table td{padding-inline:4px}
  .holdings-table th:first-child,.holdings-table td:first-child{padding-inline-start:0}
  .holdings-table th:last-child,.holdings-table td:last-child{padding-inline-end:0}
  .holdings-table .holding-group-size{display:block;font-size:12px;font-weight:400;color:var(--muted,#625b55)}
  .holdings-table .holding-group-column,.holdings-table [data-mobile-omit]{display:none}
  .holdings-table .holding-sample{white-space:normal}
}
`;
const shell="<style>\n:host{--paper:#f7f6f2;--market-accent:var(--accent,#b01625);--up:#a02b39;--down:#27715c}*{box-sizing:border-box}:host{display:block;margin:0;background:var(--paper);color:var(--ink,#253247);font:inherit;font-size:14px;line-height:1.55;font-variant-numeric:tabular-nums}button,input,select{font:inherit}button,select,summary{cursor:pointer}button,a,select,input,summary{touch-action:manipulation}button:focus-visible,a:focus-visible,select:focus-visible,summary:focus-visible,input:focus-visible{outline:3px solid var(--market-accent);outline-offset:2px}button{border:1px solid #ccc5ba;border-radius:6px;background:#fff;color:var(--market-accent);padding:7px 13px}button:hover{background:#f7f4f0}a{color:var(--market-accent);text-underline-offset:3px}.shell{width:min(1220px,100%);margin:auto;padding:0 32px}.top{background:var(--nav);color:#edf5ef}.top .shell{min-height:52px;display:flex;align-items:center;justify-content:space-between}.brand{font-weight:650;letter-spacing:.05em}.status{font-size:13px;color:#cee0d7}.tabs{display:flex;gap:24px;overflow:auto;scrollbar-width:thin;padding-block:0}.tabwrap{background:#fff;border-bottom:1px solid var(--line,#e3dfd8)}.tabs button{border:0;border-bottom:3px solid transparent;border-radius:0;padding:12px 2px 10px;white-space:nowrap;color:#625b55}.tabs button[aria-pressed=true]{border-color:var(--market-accent);color:var(--ink,#253247);font-weight:700}.mast{margin:25px 0 14px;display:flex;justify-content:space-between;align-items:center;gap:15px}.mast h1{font-size:clamp(26px,4vw,39px);margin:0;letter-spacing:-.05em;font-family:\"Songti SC\",\"STSong\",serif}.period{display:flex;align-items:center;gap:12px}.period small,.muted,.caption,small{color:var(--muted,#625b55)}.seg{display:inline-flex;white-space:nowrap}.seg button{border-radius:0;padding:5px 10px}.seg button:first-child{border-radius:5px 0 0 5px}.seg button:last-child{border-left:0;border-radius:0 5px 5px 0}.seg button[aria-pressed=true]{background:var(--market-accent);color:white}.summary{margin:0 0 12px;font-size:16px;font-weight:500}.cards{display:grid;grid-template-columns:repeat(3,1fr);background:#fff;border:1px solid var(--line,#e3dfd8);border-radius:4px;overflow:hidden}.card{padding:14px 20px;border-left:1px solid var(--line,#e3dfd8)}.card:first-child{border-left:0}.card strong{font-weight:550;font-size:clamp(22px,2.3vw,29px);line-height:1.2;display:block;margin:4px 0;letter-spacing:-.04em}.card .cap{font-weight:600}.up{color:var(--up)}.down{color:var(--down)}.lookup{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:12px 0 16px}.lookup label{font-weight:650}.lookup input{width:min(245px,100%);border:1px solid #c9c2b8;border-radius:5px;background:white;padding:6px 10px;color:var(--ink,#253247)}.linkbtn{background:transparent;border:0;text-decoration:underline;text-underline-offset:3px;padding:3px 0}.result{display:none;margin:-5px 0 15px;border-left:3px solid #b01625;padding:8px 12px;background:#f7f4f0}.result.show{display:block}.result button{margin:3px 6px 3px 0}.grid{display:grid;grid-template-columns:1.1fr 1fr;gap:14px;align-items:start}.box{min-width:0;background:#fff;border:1px solid var(--line,#e3dfd8);border-radius:4px;padding:17px 20px;margin-bottom:14px}.box h2{margin:0 0 4px;font-size:18px;font-weight:600;letter-spacing:0}.box h3{margin:8px 0 0;font-size:16px}.caption{margin:0 0 9px;font-size:13px}.legend{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:13px}.legend b{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:4px}.chart{width:100%;display:block;max-height:200px}.chart text{font:11px sans-serif;fill:#625b55}.marketlist{margin-top:6px;border-top:1px solid var(--line,#e3dfd8)}.r{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px solid #eeeae4}.r:last-child{border:0}.r b{white-space:nowrap}.sectorrow{width:100%;border:0;border-radius:0;display:grid;grid-template-columns:minmax(75px,1fr) minmax(50px,1.2fr) 71px;align-items:center;gap:8px;text-align:left;padding:4px;color:var(--ink,#253247);background:none}.sectorrow:hover,.sectorrow[aria-pressed=true]{background:#f7f4f0}.sectorrow strong{text-align:right}.track{height:9px;background:linear-gradient(90deg,transparent 49.6%,#c9c2b8 49.6%,#c9c2b8 50.4%,transparent 50.4%);position:relative}.track i{position:absolute;height:6px;top:2px;border-radius:2px}.pos{left:50%;background:#b66b5c}.neg{right:50%;background:#75a58e}details{margin-top:10px}summary{color:var(--market-accent);font-weight:550}.detailscopy{font-size:14px;color:var(--muted,#625b55);margin:7px 0}.fofhead{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:end}.fofhead label{font-size:13px;color:var(--muted,#625b55)}select{padding:5px 8px;border:1px solid #ccc5ba;border-radius:4px;background:white;color:var(--ink,#253247)}table{border-collapse:collapse;text-align:left;width:100%;font-size:14px}th{color:#4b625c;font-size:13px}td,th{border-bottom:1px solid #e4e9e3;padding:7px 5px}td:first-child,th:first-child{padding-left:0}.tablewrap{max-width:100%;overflow-x:auto}.smalltbl{min-width:530px}.tip{background:#edf3ed;border-radius:5px;padding:9px 12px;margin:9px 0}.peek{max-width:100%;height:auto;display:block;margin-top:12px;border:1px solid var(--line,#e3dfd8)}.tail{margin:10px 0 34px}.tail details{border-top:1px solid var(--line,#e3dfd8);padding:10px 0}.rail{display:flex;gap:12px;flex-wrap:wrap}.chip{display:inline-block;font-size:13px;margin-right:12px;color:var(--muted,#625b55)}.mono{font-variant-numeric:tabular-nums}.kicker{color:var(--market-accent);font-size:12px;letter-spacing:.08em;font-weight:650;margin-bottom:2px}.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}.two>div{min-width:0}.endnote{font-size:13px;color:var(--muted,#625b55);margin:8px 0 0}.rule{height:1px;border:0;background:var(--line,#e3dfd8);margin:9px 0}.tail img{max-width:100%}.subfoot{font-size:13px;margin:4px 0 0;color:var(--muted,#625b55)}\n@media(max-width:820px){.shell{padding:0 18px}.grid{grid-template-columns:1fr 1fr}.period{flex-direction:column-reverse;gap:2px;align-items:flex-end}.card{padding:11px 12px}.box{padding:14px}.tabs{gap:20px}}@media(max-width:680px){.shell{padding:0 14px}.tabs{gap:15px}.mast{align-items:flex-start;gap:6px;margin:19px 0 8px}.summary{font-size:16px}.cards{grid-template-columns:repeat(3,minmax(0,1fr))}.card{padding:10px 7px}.card .cap,.card small{font-size:12px;line-height:1.35;display:block}.card strong{font-size:23px}.grid{grid-template-columns:1fr;gap:0}.box{margin-bottom:10px}.lookup{gap:6px 10px}.lookup input{flex:1;min-width:120px;width:125px}.lookup label,.lookup button{font-size:13px}.caption{margin-bottom:6px}.two{grid-template-columns:1fr}.period small{font-size:11px}.status{font-size:12px}.fofhead{align-items:start}.chart{max-height:185px}.smalltbl{min-width:490px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}\n.range{font-size:.72em;white-space:normal}.range em{font-size:.65em;font-weight:500;font-style:normal;color:var(--muted,#625b55)}@media(max-width:680px){.range{line-height:1.45;display:block}} @media(max-width:680px){.mast{display:block}.period{flex-direction:row-reverse;align-items:center;justify-content:space-between;margin-top:7px}.period small{white-space:nowrap;font-size:12px}.range{font-size:.66em}.cards .cap{min-height:2.7em}} \n.eqhead{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;margin-bottom:4px}\n.eqhead h2{margin:0}\n.eqhead .add-index{white-space:nowrap}\n#market-cross{width:100%;display:block;touch-action:pan-y;cursor:crosshair;overflow:visible}\n#market-cross:focus-visible{outline:2px solid #496d81;outline-offset:2px}\n#market-cross text{font:12px -apple-system,sans-serif;fill:#625b55}\n#cross-guides line{stroke:#625b55;stroke-width:1;stroke-dasharray:4 3}\n#cross-guides rect{fill:#253247}\n#cross-guides text{fill:white;font-size:11px}\n.eqread{margin:10px 0 7px}\n.eqdate{display:flex;align-items:baseline;justify-content:space-between;gap:8px;color:var(--muted,#625b55);font-size:12px}\n.eqvalues{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,125px),1fr));gap:6px 0;list-style:none;margin:4px 0 0;padding:6px 0;border-block:1px solid var(--line,#e3dfd8)}\n.eqvalues li{display:flex;min-width:0;flex-direction:column;justify-content:space-between;padding:0 8px;border-inline-start:1px solid var(--line,#e3dfd8)}\n.eqvalues li:first-child{border-inline-start:0}\n.eqvalues span{font-size:13px;line-height:1.4;overflow-wrap:anywhere}\n.eqvalues .index-qualifier{display:inline-block;white-space:nowrap}.eqvalues i{display:inline-block;vertical-align:middle;width:12px;height:3px;margin-inline-end:5px}\n.eqvalues b{margin-top:3px;font-size:16px;line-height:1.25;white-space:nowrap;font-variant-numeric:tabular-nums}\n.seg button+button{border-left:0}\n@media(max-width:680px){.eqhead h2{font-size:18px}.period{gap:6px}.period small{font-size:11px}.seg button{padding:5px 7px}}\n@media(max-width:680px){#market-cross text{font-size:15px}#cross-guides text{font-size:12px}} .mixed-nav{display:flex;gap:4px;margin:16px 0 0}.mixed-nav[hidden]{display:none}.mixed-nav button{font-size:14px;padding:6px 14px}.mixed-nav button[aria-pressed=true]{background:var(--market-accent);color:#fff;border-color:var(--market-accent)}.mixed-choices{display:grid;grid-template-columns:1fr 1fr;gap:16px}.mixed-choice .choice-ret{font-size:28px}.mixed-choice button{margin-top:10px;background:var(--market-accent);color:#fff;border:1px solid var(--market-accent)}.mixed-choice .caption{margin-bottom:4px}.mixed-choice{margin-bottom:0}.mixed-choices{margin-bottom:16px}.add-index{font-size:13px;color:var(--muted,#625b55);display:inline-flex;align-items:center;gap:5px;cursor:pointer}.add-index input{accent-color:var(--market-accent)}.mixed-nav+.mast{margin-top:16px}#title:focus{outline:0}#body>.eqmarket #market-cross{max-height:250px} @media(max-width:680px){.mixed-choices{grid-template-columns:1fr;gap:8px}.mixed-choice{padding:11px 13px}.mixed-choice button{margin-top:5px}.mixed-nav{margin:10px 0 0}.mixed-choice .choice-ret{font-size:24px}}  .shell{max-width:none;width:100%;padding:0}.mast{margin-top:6px}.mast h1{display:none}:host{background:transparent}\n/* Follow the workbench navigation and table controls inside the shadow root. */\n.mast{justify-content:flex-end;margin:10px 0 12px}\n.period{align-items:center}\n.seg,.mixed-nav{gap:6px}\n.seg button,.seg button:first-child,.seg button:last-child,.mixed-nav button{\n  color:var(--muted,#625b55);background:transparent;border:0;border-radius:0;\n  border-bottom:2px solid transparent;padding:5px 8px;font-size:13px\n}\n.seg button[aria-pressed=true],.mixed-nav button[aria-pressed=true]{\n  background:transparent;color:var(--market-accent);border-color:var(--market-accent);font-weight:600\n}\n.cards{border:0;border-radius:0;border-block:1px solid var(--line,#e3dfd8);padding-block:10px}\n.card{padding:2px 16px}.card:first-child{padding-left:0}.card strong{font-variant-numeric:tabular-nums}\n.lookup input,select{border-radius:3px}\n.box{padding:16px}.smalltbl th{color:var(--muted,#625b55);background:#f7f5f1}\n.seg button:focus-visible,.mixed-nav button:focus-visible{outline-offset:-2px}\n@media(max-width:680px){.mast{display:block}.period{align-items:center;flex-wrap:wrap}.card{padding:2px 7px}.box{padding:12px}.cards .cap{min-height:2.7em}}\n@media(max-width:480px){\n  .eqvalues{grid-template-columns:repeat(2,minmax(0,1fr))}\n  .eqvalues li:nth-child(odd){border-inline-start:0}\n  .cards{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:8px;padding-block:8px}\n  .cards .cap{min-height:0}\n  .cards .card:last-child{grid-column:1/-1;display:grid;grid-template-columns:auto 1fr;align-items:baseline;gap:2px 8px;border-left:0;border-top:1px solid var(--line,#e3dfd8);padding:6px 0 0}\n  .card:last-child strong{white-space:nowrap;text-align:right;margin:0}\n  .card:last-child small{grid-column:1/-1}\n  .card:last-child .range{font-size:17px}\n}\n:host, :host *{font-family:var(--dashboard-font,sans-serif)!important}:host h2{font-size:var(--dashboard-card-size,18px);font-weight:600;line-height:1.45}.holding-value,.holding-sample{display:block;font-variant-numeric:tabular-nums;white-space:nowrap}.holding-sample{font-size:12px;color:var(--muted,#625b55);line-height:1.45;margin-top:2px}.holding-low{font-weight:600;color:var(--ink,#253247)}.holdings-table th:not(:first-child),.holdings-table td:not(:first-child){text-align:right}.holdings-table td{vertical-align:top}@media(max-width:680px){.holdings-table th,.holdings-table td{padding-inline:7px}.holdings-table th{white-space:normal}.holdings-table td:first-child{white-space:normal}.holding-sample{font-size:12px}}" + marketLayout + "</style><main class=\"shell\"><nav id=\"mixed-nav\" class=\"mixed-nav\" aria-label=\"混合债基子类\" hidden></nav><div class=\"mast\"><h1 id=\"title\" tabindex=\"-1\"></h1><div class=\"period\"><small id=\"dates\"><span class=\"date-window\"></span><span class=\"date-status\"></span></small><div class=\"period-picker\"><span class=\"period-label\">观察区间</span><span class=\"seg\" role=\"group\" aria-label=\"全页观察区间\"></span></div></div></div><div id=\"body\"></div></main>";
function render(host,root,data,initial,previousPeriod,carry,onSubtype,pureScope){
const names={equity:'主动权益',pure:'纯债',hybrid:'混合债基',first:'一级债基',second:'二级债基',cb:'转债基金'};
const funds={equity:'主动权益基金',pure:'纯债基金',first:'一级债基',second:'二级债基',cb:'转债基金',hybrid:'混合债基'};
const groupLabels=['收益前20%','前20%～40%','中间20%','后20%～40%','收益后20%'];
const lookupExamples={equity:'000541',pure:'000015',first:'000014',hybrid:'000014'};
const bonds='CBA00101.CS',cb='000832.SH',large='000300.SH',small='000852.SH',red='000922.CSI';
const categories={equity:[large,small,red,'000001.SH'],pure:[bonds,'CBA00601.CS','CBA02001.CS'],first:[bonds,cb],second:[bonds,cb,large],hybrid:[bonds,cb,large],cb:[cb,'000906.SH',bonds]};
const color=['#39587c','#ad7337','#756790','#a23445'];
let k=initial, industry='', chosen=carry;
let period=previousPeriod;
const holdingSelection={};
const shanghai='000001.SH';
const showShanghai={pure:false,first:false,second:true,hybrid:true,cb:true};
const mixed=()=>['hybrid','first','second'].includes(k);
const plottedCodes=()=>k==='equity'||!showShanghai[k]?categories[k]:[...categories[k],shanghai];
const chartTitle={equity:'上证、大小盘与红利走势',pure:'综合债市、国债与企业债走势',hybrid:'一级、二级共同面对的市场',first:'普通债与转债走势',second:'普通债、转债与股票走势',cb:'转债、股票与普通债走势'};
const extraIndices=()=>k==='equity'?['000905.SH','399006.SZ','000688.SH','HSI.HI']:k==='cb'?[]:['CBA07501.CS','CBA01201.CS','CBA00601.CS','CBA02001.CS'].filter(c=>!categories[k].includes(c));
const $=s=>root.querySelector(s),w=()=>data.windows[period],g=()=>w().groups[k],idx=c=>w().baseline[c],T=n=>Number(n).toLocaleString('zh-CN'),valid=Number.isFinite;
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const pc=(v,sign=true,dp=2)=>valid(v)?((v<0?'−':sign&&v>0?'+':'')+Math.abs(v*100).toFixed(dp)+'%'):'暂无';
const pp=v=>(v<0?'−':v>0?'+':'')+Math.abs(v*100).toFixed(2)+' 个百分点';
const tint=v=>v<0?'down':v>0?'up':'';
const ink=v=>`<b class="${tint(v)}">${pc(v)}</b>`;
const row=(a,b)=>`<div class="r"><span>${a}</span><b>${b}</b></div>`;
const note=s=>`<p class="endnote">${s}</p>`;
const card=(cap,value,sub,cls='')=>`<div class="card"><span class="cap">${cap}</span><strong class="${cls}">${value}</strong><small>${sub}</small></div>`;
const box=(h,desc,inner)=>`<section class="box"><h2>${h}</h2><p class="caption">${desc}</p>${inner}</section>`;
const date=d=>d.slice(5);
const focusIndustry=()=>Object.entries(g().bins[0].industries).sort(([a,x],[b,y])=>Math.abs(y-g().bins[4].industries[b])-Math.abs(x-g().bins[4].industries[a]))[0]?.[0]||'银行';
function chart(series){
 const pts=series.flatMap(q=>q.points),v=pts.map(x=>x[1]*100),min=Math.floor(Math.min(0,...v)*10)/10,max=Math.ceil(Math.max(0,...v)*10)/10,h=max-min||1;
 const start=Date.parse(w().start),end=Date.parse(data.end),x=d=>49+451*(Date.parse(d)-start)/(end-start),y=n=>11+120*(max-n)/h;
 const ticks=[max,(max+min)/2,min];
 return `<div class="legend">${series.map((s,i)=>`<span><b style="background:${color[i]}"></b>${esc(s.name)}</span>`).join('')}</div><svg class="chart" viewBox="0 0 525 155" role="img" aria-label="所选区间累计涨跌幅，起点为零。区间结果见数据表"><title>${series.map(s=>s.name+' '+pc(s.points.at(-1)[1])).join('，')}</title>${ticks.map(a=>`<line x1="49" x2="500" y1="${y(a)}" y2="${y(a)}" stroke="#dce4de"/><text x="1" y="${y(a)+4}">${a.toFixed(1)}%</text>`).join('')}${series.map((s,i)=>`<polyline fill="none" stroke="${color[i]}" stroke-width="2.8" stroke-linejoin="round" points="${s.points.map(([d,n])=>x(d)+','+y(n*100)).join(' ')}"/>`).join('')}<text x="49" y="151">${date(w().start)}</text><text x="465" y="151">${date(data.end)}</text></svg>`;
}
function market(){
 const more=extraIndices();
 const series=plottedCodes().map(code=>({...idx(code),name:code==='000001.SH'?'上证指数':idx(code).name}));
 const prices=series.flatMap(s=>s.points.map(p=>p[1]));
 const lo=Math.min(0,...prices),hi=Math.max(0,...prices);
 const raw=(hi-lo||.01)/4,unit=10**Math.floor(Math.log10(raw));
 const step=([1,2,2.5,5,10].find(v=>v>=raw/unit)||10)*unit;
 const bottom=Math.floor(lo/step)*step,top=Math.max(bottom+step,Math.ceil(hi/step)*step);
 const width=540,left=53,right=515,upper=13,lower=174;
 const dates=series[0].points.map(p=>p[0]),n=dates.length;
 const x=i=>left+(right-left)*i/(n-1),y=v=>lower-(v-bottom)/(top-bottom)*(lower-upper);
 const grid=[];
 for(let i=0;i<=Math.round((top-bottom)/step);i++){
   const val=bottom+i*step,yy=y(val);
   grid.push(`<line x1="${left}" x2="${right}" y1="${yy}" y2="${yy}" stroke="${Math.abs(val)<1e-9?'#bcb6ac':'#e8e4de'}"/><text x="${left-6}" y="${yy+4}" text-anchor="end">${Math.abs(val)<1e-9?'0':Number((val*100).toFixed(2))}%</text>`);
 }
 const ticks=[0,Math.round((n-1)/3),Math.round((n-1)*2/3),n-1].map(i=>`<text x="${x(i)}" y="195" text-anchor="middle">${date(dates[i])}</text>`);
 const lines=series.map((s,j)=>`<polyline class="index-line" points="${s.points.map((p,i)=>x(i).toFixed(2)+','+y(p[1]).toFixed(2)).join(' ')}" fill="none" stroke="${color[j]}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
 const indexName=name=>esc(name).replace(/（[^（）]+）$/,qualifier=>`<wbr><span class="index-qualifier">${qualifier}</span>`);
 const readout=series.map((s,j)=>`<li><span><i aria-hidden="true" style="background:${color[j]}"></i>${indexName(s.name)}</span><b class="${tint(s.ret)}">${pc(s.ret)}</b></li>`).join('');
 const shanghaiToggle=k==='equity'?'':`<label class="add-index"><input type="checkbox" id="with-shanghai" ${showShanghai[k]?'checked':''}> 对照上证指数</label>`;
 const markers=series.map((s,j)=>`<circle r="4" fill="${color[j]}" stroke="white" stroke-width="1.5"/>`).join('');
 return `<section class="box eqmarket" id="market-chart"><div class="eqhead"><h2>${chartTitle[k]}</h2>${shanghaiToggle}</div>
   <p class="caption">${dates[0]} 至 ${dates[n-1]} · 从起点收盘起累计涨跌</p>
   <div class="eqread"><div class="eqdate"><strong id="read-title">区间收盘</strong><time id="read-date">${dates[n-1]}</time></div>
     <ul class="eqvalues" role="list" aria-label="所选日期各指数累计涨跌">${readout}</ul></div>
   <svg id="market-cross" viewBox="0 0 ${width} 200" tabindex="0" role="slider" aria-label="指数走势，逐交易日查看" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${n}" aria-describedby="cross-hint" data-plot="${[left,right,upper,lower,bottom,top].join(',')}">${grid.join('')}${lines}${ticks.join('')}<g id="cross-guides" display="none" pointer-events="none"><line class="cross-v" y1="${upper}" y2="${lower}"/><line class="cross-h" x1="${left}" x2="${right}"/>${markers}<g class="cross-x-label"><rect x="-32" y="0" width="64" height="17" rx="3"/><text text-anchor="middle" y="12"/></g><g class="cross-y-label"><rect x="0" y="-8" width="51" height="16" rx="3"/><text x="48" y="4" text-anchor="end"/></g></g></svg>
   <p class="endnote" id="cross-hint">移动鼠标、在图中横向拖动或使用 ← → 键，查看同一天的累计涨跌。</p>${more.length?`<details><summary>更多${k==='equity'?'宽基、板块与港股':'债券指数'}</summary>${more.map(c=>row(esc(idx(c).name)+' · 区间收盘',ink(idx(c).ret))).join('')}</details>`:''}</section>`;
}
function wireMarket(){
 const svg=$('#market-cross');if(!svg)return;
 const codes=plottedCodes(),series=codes.map(idx), dates=series[0].points.map(p=>p[0]),last=dates.length-1;
 const [left,right,upper,lower,min,max]=svg.dataset.plot.split(',').map(Number);
 const x=i=>left+(right-left)*i/last,y=v=>lower-(v-min)/(max-min)*(lower-upper);
 const clamp=(z,a,b)=>Math.max(a,Math.min(b,z));
 const guides=$('#cross-guides'),vertical=guides.querySelector('.cross-v'),horizontal=guides.querySelector('.cross-h');
 const dots=[...guides.querySelectorAll('circle')], values=[...root.querySelectorAll('.eqvalues b')];
 const axisTicks=[...svg.querySelectorAll(':scope > text')];
 const xLabel=guides.querySelector('.cross-x-label'),yLabel=guides.querySelector('.cross-y-label');
 let selected=last,activePointer=null;
 function show(i,py,active=true){
   selected=clamp(i,0,last);
   const xx=x(selected),ys=series.map(s=>y(s.points[selected][1]));
   const nearest=py==null?0:ys.reduce((best,v,j)=>Math.abs(v-py)<Math.abs(ys[best]-py)?j:best,0);
   const yy=ys[nearest];
   const day=dates[selected];
   guides.setAttribute('display',active?'inline':'none');
   for(const attr of ['x1','x2'])vertical.setAttribute(attr,xx);
   for(const attr of ['y1','y2'])horizontal.setAttribute(attr,yy);
   xLabel.setAttribute('transform',`translate(${clamp(xx,left+6,right-8)},179)`);
   xLabel.querySelector('text').textContent=date(day);
   yLabel.setAttribute('transform',`translate(0,${yy})`);
   yLabel.querySelector('text').textContent=pc(series[nearest].points[selected][1]);
   for(const tick of axisTicks){
     const xTick=tick.getAttribute('text-anchor')==='middle';
     const intersects=xTick?Math.abs(Number(tick.getAttribute('x'))-clamp(xx,left+6,right-8))<54:Math.abs(Number(tick.getAttribute('y'))-4-yy)<16;
     tick.style.visibility=active&&intersects?'hidden':'visible';
   }
   $('#read-title').textContent=active?'十字线读数':'区间收盘';
   $('#read-date').textContent=day;
   const spoken=[];
   series.forEach((s,j)=>{
     const ret=s.points[selected][1];
     dots[j].setAttribute('cx',xx);dots[j].setAttribute('cy',ys[j]);dots[j].setAttribute('r',j===nearest?5.4:4);
     values[j].textContent=pc(ret);values[j].className=tint(ret);
     spoken.push((codes[j]===shanghai?'上证指数':s.name)+' '+pc(ret));
   });
   svg.setAttribute('aria-valuenow',String(selected+1));
   svg.setAttribute('aria-valuetext',day+'，'+spoken.join('，'));
 }
 function point(e){
   const matrix=svg.getScreenCTM();if(!matrix)return;
   const st=svg.createSVGPoint();st.x=e.clientX;st.y=e.clientY;
   const p=st.matrixTransform(matrix.inverse());
   const i=Math.round(clamp((p.x-left)/(right-left),0,1)*last);
   show(i,p.y);
 }
 svg.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0)return;
   activePointer=e.pointerId;svg.setPointerCapture(e.pointerId);point(e);
 });
 svg.addEventListener('pointermove',e=>{
   if(e.isPrimary&&(e.pointerType==='mouse'||e.pointerId===activePointer))point(e);
 });
 svg.addEventListener('pointerup',e=>{
   if(e.pointerId===activePointer){point(e);activePointer=null;}
 });
 svg.addEventListener('pointercancel',()=>{activePointer=null;show(last,null,false);});
 svg.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&activePointer===null)show(last,null,false);});
 svg.addEventListener('focus',()=>show(selected));
 svg.addEventListener('blur',()=>show(last,null,false));
 svg.addEventListener('keydown',e=>{
   const keys={Home:0,End:last,ArrowLeft:selected-1,ArrowRight:selected+1};
   if(Object.hasOwn(keys,e.key)){e.preventDefault();show(keys[e.key]);}
   if(e.key==='Escape')show(last,null,false);
 });
 show(last,null,false);
}

function sectors(){
 const list=Object.entries(w().industries).sort((a,b)=>b[1].ret-a[1].ret),limit=Math.max(...list.map(a=>Math.abs(a[1].ret)))||1;
 const r=([n,o])=>`<button class="sectorrow" data-ind="${esc(n)}" aria-pressed="${industry===n}"><span>${esc(n)}</span><span class="track"><i class="${o.ret<0?'neg':'pos'}" style="width:${Math.abs(o.ret)/limit*49}%"></i></span><strong class="${tint(o.ret)}">${pc(o.ret)}</strong></button>`;
 return box('哪些行业收益靠前，哪些靠后？',`30 个中信一级行业的 A 股等权样本 · ${list.filter(a=>a[1].ret>0).length} 个上涨`,list.slice(0,3).map(r).join('')+'<hr class="rule">'+list.slice(-3).map(r).join('')+`<details id="sectorMore"><summary>展开中间 24 个行业</summary>${list.slice(3,-3).map(r).join('')}</details>`+note('点行业可联动下方走势与基金持仓。行业涨跌按可得成分股等权计算。'));
}
function holdingView(columns){
 const selected=columns.some(([key])=>holdingSelection[k]===key)?holdingSelection[k]:columns[0]?.[0];
 const attrs=key=>`data-holding-metric="${esc(key)}"${key===selected?'':' data-mobile-omit'}`;
 const picker=columns.length>1?`<label class="holding-choice">持仓指标<select id="holding-metric">${columns.map(([key,label])=>`<option value="${esc(key)}"${key===selected?' selected':''}>${esc(label)}</option>`).join('')}</select></label>`:'';
 return {attrs,picker};
}
function holdingCell(value, known, total, asYears=false){
 const enoughData=known>0&&valid(value);
 const label=!enoughData?'暂无数据':asYears?value.toFixed(2)+' 年':pc(value,false);
 const lowCoverage=known>0&&known*2<total;
 return `<span class="holding-value">${label}</span><small class="holding-sample${lowCoverage?' holding-low':''}">有效 ${T(known)} / ${T(total)} 只${lowCoverage?'<br>覆盖不足半数':''}</small>`;
}
function equityEvidence(){
 const b=g().bins,n=industry,o=w().industries[n];
 const view=holdingView([['industry',n+'重仓占净资产'],['conc','前十大集中度']]);
 return `<section class="box" id="evidence"><div class="fofhead"><div><div class="kicker">基金持仓</div><h2>收益靠前和靠后的基金，此前重仓什么？</h2></div><label>查看行业 <select id="chooseInd">${Object.keys(w().industries).sort((a,b)=>a.localeCompare(b,'zh')).map(s=>`<option ${s===n?'selected':''}>${esc(s)}</option>`).join('')}</select></label></div><div class="tip">${esc(n)}股票样本同期 ${pc(o.ret)}。收益前、后两组此前披露的${esc(n)}重仓分别占基金净资产 <b>${pc(b[0].industries[n],false)}</b> 和 <b>${pc(b[4].industries[n],false)}</b>。</div><p class="caption">按全部有效基金区间收益排序。行业重仓占基金净资产，取组内均值。前十大集中度取组内中位数。持仓报告期 ${w().period}。</p>${view.picker}<div class="tablewrap" tabindex="0" aria-label="收益分组与披露持仓"><table class="smalltbl holdings-table"><thead><tr><th>收益分组</th><th>收益中位数</th><th ${view.attrs('industry')}>${esc(n)}重仓占净资产</th><th ${view.attrs('conc')}>前十大集中度</th></tr></thead><tbody>${b.map((v,i)=>`<tr><td>${groupLabels[i]}</td><td>${ink(v.mid)}</td><td ${view.attrs('industry')}>${holdingCell(v.industries[n],v.known,v.n)}</td><td ${view.attrs('conc')}>${holdingCell(v.metrics.conc.v,v.metrics.conc.n,v.n)}</td></tr>`).join('')}</tbody></table></div><details id="stockproof"><summary>两端组最常见的重仓股</summary><div class="two">${[0,4].map(i=>`<div><h3>${groupLabels[i]}</h3>${b[i].common.map(s=>row(esc(s.name),T(s.n)+' / '+T(b[i].known)+' 只持有')).join('')}</div>`).join('')}</div></details><details id="sectortrend"><summary>看${esc(n)}的逐日走势与样本覆盖</summary>${chart([{name:n+'等权样本',points:o.points},idx(large)])}<p class="endnote">各日可得成分股比例最低 ${pc(o.minCoverage,false,1)}。季报只列前十大，未列某行业时仅在披露重仓中计零；基金可能在报告期之后调仓。持仓差异提供核查线索，实际收益贡献还取决于区间持仓和交易。</p></details></section>`;
}
function subtype(){
 const explain={first:'债券为主，先看普通债底仓与转债带来的波动。',second:'可直接配置股票，除了债券和转债，还要看股市波动。'};
 return '<div class="mixed-choices">'+['first','second'].map(id=>{
   const group=w().groups[id];return `<section class="box mixed-choice"><h2>${names[id]}</h2><p class="caption">${explain[id]}</p><strong class="choice-ret ${tint(group.mid)}">${pc(group.mid)}</strong> <span class="caption">收益中位数</span>${row('中间六成基金收益',pc(group.lo)+' 至 '+pc(group.hi))}${row('取得正收益',group.up+' / '+T(group.n)+' 只')}<small>有效收益样本 ${T(group.n)} / 目录 ${T(group.total)} 只</small><br><button data-jump="${id}">进入${names[id]} →</button></section>`;
 }).join('')+'</div>';
}
function debtMarket(){
 const d=w(),a=g();
 if(k==='pure'){
   if(!d.yields?.every(r=>Number.isFinite(r?.[2])&&Number.isFinite(r?.[4])))return box('国债收益率','本窗口缺少可比收益率。','');const [y,z]=d.yields;return box('短债和中长期纯债都这样吗？','基金按正式站子类分别统计。',Object.entries(a.sub).map(([n,s])=>row(n,ink(s.mid)+' · '+s.up+'/'+s.n+' 只上涨')).join('')+'<hr class="rule">'+row('1 年国债收益率',z[4].toFixed(3)+'%')+row('10 年国债收益率',z[2].toFixed(3)+'%')+note(`10 年期收益率从 ${y[2].toFixed(3)}% 变至 ${z[2].toFixed(3)}%，变动 ${((z[2]-y[2])*100).toFixed(2)} 个基点。其他条件相同时，利率上行对久期长的债券价格影响更大。`));
 }
 if(k==='cb'){
   if(!d.cbPrice?.every(Boolean)||!d.cbPremium?.every(Boolean))return box('转债价格与溢价','本窗口缺少可核对的期初或期末样本。','');const [p,q]=d.cbPrice,[u,v]=d.cbPremium;return box('转债价格和溢价怎么变？',`固定样本 ${v[2]} 只转债，区间内持续有行情。`,row('价格中位数',p[1].toFixed(2)+' → '+q[1].toFixed(2)+' 元')+row('转股溢价率中位数',pc(u[1],false)+' → '+pc(v[1],false))+row('溢价率变化',pp(v[1]-u[1]))+note('转股溢价表示买入转债比按当日正股价值换股多付的比例。样本按全段行情可得性固定，覆盖范围小于全部上市转债。'));
 }
 const refs=k==='first'?[bonds,cb]:[bonds,cb,large];
 return box(k==='first'?'一级债基与普通债、转债表现如何？':'股票、转债的波动传到了基金吗？','对照同一窗口的基金收益分布和市场回报。',row('基金收益中位数',ink(a.mid))+row('中间六成基金的收益',pc(a.lo)+' 至 '+pc(a.hi))+row('获得正收益',T(a.up)+' / '+T(a.n)+' 只')+note(refs.map(c=>idx(c).name+' '+pc(idx(c).ret)).join('，')+'。各基金持有的资产比例会影响净值反应。'));
}
function debtEvidence(){
 const s=g(),b=s.bins;
 const spec=k==='pure'?[['duration','期初估计久期']]:k==='first'?[['conv','转债占净资产']]:[['conv','转债占净资产'],['stock','股票占净资产']];
 const cols=spec.filter(([key])=>b.some(v=>v.metrics[key].n));
 const view=holdingView(cols);
 const title={pure:'收益靠前的纯债基金，期初久期有多长？',first:'哪些收益组在期初披露了更多转债？',second:'两端基金的股票和转债暴露差多少？',cb:'不同收益组的转债基金，期初持仓有何差异？'}[k];
 const detail=cols.length?(k==='pure'?'久期为区间起点的净值模型估计，单位为年。':`仓位报告期 ${w().bondPeriod}，按期初可核对的披露统计。`)+' 每格显示中位数，下方为有效只数 / 组内总数。':`本窗口起点 ${w().start} 。当前样本缺少可核验的同期资产记录，以下展示净值分布。`;
 return box(title,detail,view.picker+`<div class="tablewrap" tabindex="0" aria-label="收益分组与持仓指标"><table class="holdings-table"><thead><tr><th>收益分组</th><th class="holding-group-column">组内只数</th><th>收益中位数</th>${cols.map(([key,label])=>`<th ${view.attrs(key)}>${label}</th>`).join('')}</tr></thead><tbody>${b.map((v,i)=>`<tr><td>${groupLabels[i]}<small class="holding-group-size">组内 ${T(v.n)} 只</small></td><td class="holding-group-column">${T(v.n)}</td><td>${ink(v.mid)}</td>${cols.map(([key])=>{const m=v.metrics[key];return `<td ${view.attrs(key)}>${holdingCell(m.v,m.n,v.n,key==='duration')}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`+note(k==='pure'?'净值对利率的敏感程度可用于解释不同基金为何涨跌有别。估计久期与实际持仓久期可能有差异。':'缺失仓位不按零处理。覆盖较少的组尤其需要回到单基金报告复核。'));
}
function top(){
 const scoped=k==='pure'&&pureScope?g().sub?.[pureScope]:null;
 const a=scoped||g(), share=a.n>0?a.up/a.n:null;
 const code=k==='equity'?large:k==='cb'?cb:bonds;
 const base=idx(code)?.ret;
 const label=k==='equity'?'沪深300':k==='cb'?'中证转债':'中债新综合财富（总值）';
 const secondary=k==='equity'?['中证1000',small]:k==='cb'?['中证800','000906.SH']:mixed()?['中证转债',cb]:null;
 let line=`${label} ${pc(base)}`;
 if(secondary) line+=`，${secondary[0]} ${pc(idx(secondary[1])?.ret)}`;
 if(valid(a.mid)&&valid(base)){
   const difference=a.mid-base, gap=Math.abs(difference*100).toFixed(2);
   line+=Number(gap)===0?`。同类基金收益中位数与${label}基本持平。`:
     `。同类基金收益中位数比${label}${difference>0?'高':'低'} ${gap} 个百分点。`;
 } else line+='。';
 const cards=card('同类基金收益中位数',pc(a.mid),`有效 ${T(a.n)}${scoped?'':' / '+T(a.total)} 只`,tint(a.mid))+card('正收益基金占比',pc(share,false,1),`${T(a.up)} 只取得正收益`)+card('中间六成基金的收益',`<span class="range">${pc(a.lo)} <em>至</em> ${pc(a.hi)}</span>`,'排除两端各 20% 后的范围');
 const scopeText=scoped?pureScope:'全部纯债';
 const scope=k==='pure'?`<p class="caption">基金概况范围 <strong>${esc(scopeText)}</strong>${scoped?' · 下方定位、收益分组与久期仍覆盖全部纯债':''}</p>`:'';
 return scope+`<p class="summary">${line}</p><div class="cards">${cards}</div>`;
}
function searchBox(){
 const members=k==='hybrid'?data.hybridDirectory:g().members;
 const example=lookupExamples[k]||g().lookupExample||members?.[Math.floor(members.length/2)]?.[0]?.slice(0,6)||'';
 return `<div class="lookup"><label for="lookup">${k==='hybrid'?'我的基金属于哪一类？':'我的基金在什么位置？'}</label><input type="search" id="lookup" placeholder="输入基金名称或代码" autocomplete="off"><button class="linkbtn" id="example" data-q="${esc(example)}">试查 ${esc(example)}</button></div><div id="result" class="result" aria-live="polite"></div>`;
}
let lookupData=null;
function showSearch(query){
 const out=$('#result'),members=k==='hybrid'?data.hybridDirectory:(g().members||lookupData?.windows?.[period]?.[k]);
 if(!query.trim()){out.className='result';out.innerHTML='';return;}
 if(!Array.isArray(members)){
   const input=$('#lookup');
   out.className='result show';out.textContent='正在读取同类基金位置…';
   loadLookup(data.lookup_version).then(value=>{
     lookupData=value;
     if($('#lookup')===input && input.value===query)showSearch(query);
   }).catch(error=>{
     if($('#lookup')!==input || input.value!==query)return;
     out.textContent=error.message+' ';
     const retry=document.createElement('button');retry.type='button';retry.textContent='重试基金定位';
     retry.onclick=()=>showSearch(input.value);out.append(retry);
   });
   return;
 }
 const matches=members.filter(r=>r[0].toLowerCase().includes(query.trim().toLowerCase())||r[1].includes(query.trim()));
 out.className='result show';
 if(!matches.length){
   if(k==='first'||k==='second'){
     const exact=data.hybridDirectory.find(r=>r[2]===k&&(r[0]===query.toUpperCase()||r[0].split('.')[0]===query||r[1]===query));
     if(exact){out.innerHTML=`<strong>${esc(exact[1])}</strong> · ${names[k]}。本窗口缺少有效起止净值，同类分组暂无。 <a href="fund.html?code=${encodeURIComponent(exact[0])}">查看基金详情 →</a>`;return;}
   }
   if(k==='hybrid'){out.textContent='混合债基当前目录中没有匹配基金。可尝试基金简称或代表份额代码。';return;}
   out.textContent='当前分类、所选区间的有效样本中没有匹配基金。可尝试简称、六位代码或切换分类。';return;}
 if(matches.length>1){out.innerHTML=`匹配 ${T(matches.length)} 只。${matches.slice(0,6).map(r=>`<button data-find="${esc(r[0])}">${esc(r[1])} · ${esc(r[0])}</button>`).join('')}`;return;}
 const r=matches[0];
 if(k==='hybrid'){
   out.innerHTML=`<strong>${esc(r[1])}</strong> · ${esc(r[0])} · ${names[r[2]]}　<button data-jump="${r[2]}" data-carry="${esc(r[0])}">进入${names[r[2]]}查看这只基金 →</button>`;return;
 }
 const diff=r[2]-g().mid;
 out.innerHTML=`<strong>${esc(r[1])}</strong> · ${esc(r[0])}　区间收益 ${ink(r[2])}，位于<strong>${groupLabels[r[3]]}</strong>。比${funds[k]}中位数${diff>=0?'高':'低'} ${Math.abs(diff*100).toFixed(2)} 个百分点。${r[4]?.length?`<br>${w().period} 披露重仓中，占净资产较高的行业为 ${r[4].map(([n,v])=>esc(n)+' '+pc(v,false)).join('、')}。`:''} <a href="fund.html?code=${encodeURIComponent(r[0])}">查看基金详情 →</a>`;
}
// This panel has its own valuation dates. Never pair an index close with a later fund estimate.
const monitor=data.stockMonitor;
const smPeriods={'1w':'近一周','1m':'近一月','3m':'近三月'};
const smGroups=['all','stock','tilt','flex'];
const smMetrics=['总股票','A 股','港股'];
const smWeights={asset:'规模加权',equal:'基金等权'};
const smOrders={end:'期末权重',total:'总变化',residual:'剩余变化',passive:'价格推动'};
const smTrace=data.disclosureEvidence?.stockEvidence;
const sm={group:smGroups.includes(host.dataset.stockGroup)?host.dataset.stockGroup:'all',
 weight:host.dataset.stockWeight==='equal'?'equal':'asset',metric:0,order:'end'};
const smWin=()=>monitor.windows[period],smGroup=()=>smWin().groups[sm.group],smPair=()=>smGroup()[sm.weight];
const smSub=(id,win=period)=>monitor.windows[win].groups[id][sm.weight];
const smChange=series=>series.points.at(-1)[1]-series.points[0][1];
const smScope=()=>smGroup().name+' · '+smWeights[sm.weight];
const smPeriodText=()=>smWin().start+' 至 '+smWin().end;
const smLatest=()=>smPair().points.at(-1)[1];
const smHistory=()=>smTrace?.periods?.length&&smTrace.algorithm===monitor.algorithm?smTrace.periods:[];
const smTestKey=()=>sm.weight==='asset'?'size':'equal';
const smAlerts=()=>(monitor.alertDetails||monitor.alerts||[]).filter(v=>v.window===period&&v.group===sm.group&&v.weight===sm.weight);
const smReady=()=>monitor?.algorithm&&monitor.classification&&smPeriods[period]&&smGroups.every(id=>Object.keys(smPeriods).every(term=>{
 const block=monitor.windows?.[term],g=block?.groups?.[id];
 return block?.end===monitor.end&&g?.n>0&&Object.keys(smWeights).every(key=>{
   const m=g[key],a=m?.points;
   return m?.rows?.length===30&&a?.length>=2&&a[0][0]===block.start&&a.at(-1)[0]===block.end&&
     a.every(r=>r.length===4&&valid(r[1])&&valid(r[2])&&valid(r[3]));
 });
}));
const smNum=(v,sign=false,digits=2)=>{
 if(!valid(v))return '—';
 const x=Math.abs(v),dp=x>0&&x<.01?Math.min(5,Math.max(3,-Math.floor(Math.log10(x)))):digits;
 if(x>0&&x<.000005)return '≈0';
 const t=x.toFixed(dp);
 return (v<0?'−':v>0&&sign?'+':'')+t;
};
const smPct=v=>valid(v)?smNum(v*100)+'%':'—';
const smMove=v=>valid(v)?smNum(v*100,true):'—';
const smSummary=()=>k==='equity'&&smReady()?`<div class="sm-shortcut"><span>股票总仓估计 <b>${smPct(smLatest())}</b> · ${esc(smScope())}</span><span class="muted">${esc(monitor.end)} · ${smPeriods[period]}固定样本</span><button type="button" class="linkbtn" data-stock-jump>查看仓位与行业 ↓</button></div>`:'';
function smCompare(){
 const name=smWin().groups;
 const changes=Object.keys(smPeriods),header=changes.map(p=>`<span>${smPeriods[p]}</span>`).join('');
 const buttons=smGroups.map(id=>{
   const value=smSub(id).points.at(-1)[1],g=name[id],selected=id===sm.group;
   const diff=changes.map(p=>{
     const x=smChange(smSub(id,p));
     return `<span class="${tint(x)}" data-stock-delta="${p}" data-value="${x}"><span class="sm-mobile">${smPeriods[p]}</span>${smMove(x)}</span>`;
   }).join('');
   const spoken=changes.map(p=>smPeriods[p]+'变化 '+smMove(smChange(smSub(id,p)))+' 个百分点');
   return `<button type="button" aria-pressed="${selected}" data-stock-group="${id}" aria-label="${esc(g.name)}，${T(g.n)}只，期末总仓${smPct(value)}，${spoken.join('，')}">
     <span class="sm-group">${esc(g.name)}<small>${T(g.n)} 只</small></span><b data-value="${value}"${selected?' data-stock-current':''}>${smPct(value)}</b>${diff}</button>`;
 }).join('');
 return `<section class="sm-summary">
   <div class="sm-subhead"><h3>各类基金股票总仓</h3><small>变化单位为百分点</small></div>
   <div class="sm-compare" role="group" aria-label="选择基金类型，联动走势与行业">
     <div class="sm-compare-head" aria-hidden="true"><span>选择类型</span><span>本窗期末</span>${header}</div>${buttons}
   </div><div class="sm-period-note">点击分类查看走势与行业。期末总仓和只数取${smPeriods[period]}固定样本。各列变化用对应区间的固定样本${sm.weight==='asset'?'和期初规模':''}，切换区间后，即使在同一天，估计值也可能不同。</div>
   ${smAnchor()}
 </section>`;
}
function smAnchor(){
 const g=smGroup(),pair=smPair();
 if(!g.anchorN||!valid(pair.anchor)||!valid(pair.anchorEstimate))return `<div class="sm-anchor">当前样本暂无可配对的季报仓位。</div>`;
 return `<div class="sm-anchor" data-stock-anchor>
   <div class="sm-anchor-line"><span>季报披露<b data-stock-disclosed>${smPct(pair.anchor)}</b></span><span>同组期末估计<b>${smPct(pair.anchorEstimate)}</b></span></div>
   <p>${esc(g.anchorPeriod)} 期末 · ${T(g.anchorN)} 只可比，最晚于 ${esc(g.anchorKnown)} 可得。按同一组权重重新归一。日期不同，两值之差不能用来评估模型误差。</p>
 </div>`;
}
function smChart(){
 const q=smPair(),a=q.points.at(-1),d=q.points[0];
 const controls=Object.entries(smPeriods).map(([id,n])=>`<button type="button" data-stock-period="${id}" aria-pressed="${period===id}">${n}</button>`).join('');
 const metrics=smMetrics.map((label,i)=>{
   const diff=a[i+1]-d[i+1];
   return `<button type="button" data-stock-metric="${i}" aria-pressed="${sm.metric===i}" style="--metric:${color[i]}"><span class="sm-name">${label}</span>
     <strong data-stock-read="${i}">${smPct(a[i+1])}</strong><span class="sm-change ${tint(diff)}"><span>${smMove(diff)}</span><span>个百分点</span></span></button>`;
 }).join('');
 return `<section class="sm-trend">
   <div class="sm-chart-menu"><strong>${esc(smGroup().name)} · ${smMetrics[sm.metric]}仓位</strong>
    <div class="sm-choice" role="group" aria-label="切换全页观察区间">${controls}</div>
   </div><div class="sm-metrics" role="group" aria-label="选择曲线，变化均相对区间起点">${metrics}</div>
   <div class="sm-when"><span><strong data-stock-tracking>${smPeriods[period]}期末估计</strong> · <time data-stock-day>${esc(a[0])}</time></span>
    ${sm.metric===0&&valid(q.anchor)?`<span class="sm-legend">季报披露均值 ${smPct(q.anchor)}</span>`:''}
   </div>
   <svg id="stock-cross" role="slider" tabindex="0" aria-label="${esc(smGroup().name)}${smMetrics[sm.metric]}每日仓位" aria-valuemin="1" aria-valuemax="${q.points.length}" aria-valuenow="${q.points.length}" aria-describedby="sm-hint"></svg>
   <div class="sm-elbow"><span id="sm-hint">点选指标切换曲线。拖动或用方向键读数，变化相对期初。</span>
    <div class="sm-steps"><button type="button" data-stock-step="-1">上一日</button><button type="button" data-stock-step="1">下一日</button><button type="button" data-stock-step="0">最新</button></div>
   </div>
 </section>`;
}
function smTable(headers,rows,caption,kind){
 const head=headers.map(label=>`<th scope="col">${label}</th>`).join('');
 const body=rows.map(cells=>`<tr>${cells.map((s,j)=>j===0?`<th scope="row">${s}</th>`:`<td><span class="sm-tdname" aria-hidden="true">${headers[j]}</span>${s}</td>`).join('')}</tr>`).join('');
 return `<div class="sm-table ${kind}"><table><caption>${caption}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const smRank=key=>smPair().rows.slice().sort((a,b)=>b[key]-a[key]||a.name.localeCompare(b.name,'zh-CN'));
function smSectorTable(){
 const diff=v=>`<span class="${tint(v)}">${smMove(v)}</span>`;
 return smTable(['中信一级行业','期初','期末','价格推动','剩余变化','总变化'],
   smRank(sm.order).map(s=>[esc(s.name),smPct(s.start),smPct(s.end),diff(s.passive),diff(s.residual),diff(s.total)]),
   esc(smScope())+' · '+smPeriods[period]+' · 按'+smOrders[sm.order]+'降序','sm-sectors');
}
function smSectors(){
 const top=smRank('end').slice(0,3);
 const leaders=top.map(v=>`<div><div class="sm-leader-name"><span>${esc(v.name)}</span><strong>${smPct(v.end)}</strong></div>
   <div class="sm-track" aria-hidden="true"><span style="width:${top[0].end?100*v.end/top[0].end:0}%"></span></div>
   <small>较期初 <b class="${tint(v.total)}">${smMove(v.total)}</b> 个百分点</small></div>`).join('');
 return `<section class="sm-lower">
   <div class="sm-subhead"><h3>30 行业配置变化</h3><small>${esc(smScope())} · ${smPeriods[period]}</small></div>
   <p class="sm-definition">期末前三行业占已映射 A 股的比例，横条相对第一名。行业权重合计 100%，分母与股票总仓不同。</p>
   <div class="sm-leaders">${leaders}</div>
   <details data-stock-sectors data-sm-expand="sectors"><summary>查看全部 30 个行业及变化分解</summary>
     <div class="sm-subhead"><p class="sm-definition">变化单位为百分点。价格推动按期初行业权重随行情漂移估算。剩余变化含调仓、样本内结构变动与模型误差，无法据此确认交易。</p>
     <label>排序<select data-stock-sort>${Object.entries(smOrders).map(([key,v])=>`<option value="${key}"${key===sm.order?' selected':''}>${v}</option>`).join('')}</select></label></div>
     <div data-stock-rows>${smSectorTable()}</div>
   </details>
 </section>`;
}
function smAccuracy(){
 const rows=smHistory(),key=smTestKey();
 if(!rows.length)return '';
 const mean=field=>rows.every(r=>valid(r[key]?.[field]))?rows.reduce((sum,r)=>sum+r[key][field],0)/rows.length:null;
 const error=mean('absError'),single=mean('individual'),baseline=mean('latestKnownError');
 if(!valid(error)||!valid(single))return '';
 const compare=ref=>smNum(error)===smNum(ref)?'接近':error<ref?'低于':'高于';
 const base=valid(baseline)?`，沿用估计日已披露的最近一期为 <b data-stock-baseline>${smNum(baseline)}</b> 个百分点`:'';
 const result=valid(baseline)?`聚合误差${compare(single)}单只均值，${compare(baseline)}沿用披露的误差。`:'';
 return `<aside class="sm-accuracy"><strong>全市场回看 · ${smWeights[sm.weight]}</strong>
   近 ${T(rows.length)} 期总仓平均绝对误差 <b data-stock-mae>${smNum(error)}</b> 个百分点${base}。${result}
   收盘后估计，历史首发时间未完整核实。<button type="button" class="linkbtn" data-stock-check>逐期核验 ↓</button></aside>`;
}
function smHistoryTables(){
 const rows=smHistory().slice().reverse(),key=smTestKey();
 if(!rows.length)return note('当前模型版本尚无匹配的全市场披露核对。');
 const ci=d=>`<span class="sm-range">[${smNum(d.ci[0],false,3)}, ${smNum(d.ci[1],false,3)}]</span>`;
 const last=rows[0],d=last[key];
 const sector=rows.filter(v=>v.industry?.[key]);
 const mean=(items,read)=>smNum(items.reduce((sum,r)=>sum+read(r),0)/items.length,false,3);
 const full='各期等权平均，'+rows.length+' 期总仓绝对误差 '+mean(rows,r=>r[key].absError)+' 个百分点，同组单只平均绝对误差 '+mean(rows,r=>r[key].individual)+' 个百分点。';
 const industries=sector.length?sector.length+' 期行业平均绝对误差 '+mean(sector,r=>r.industry[key].mae)+' 个百分点，同组单只为 '+mean(sector,r=>r.industry[key].individual)+' 个百分点。':'';
 const back=smTable(['报告期','样本数','总仓估计','实际披露','有向偏差','绝对误差','沿用披露误差','单只平均绝对误差','误差缩小','缩小量 95% 区间'],
  rows.map(v=>{const r=v[key];return [esc(v.date),T(v.n),smNum(r.estimate)+'%',smNum(r.actual)+'%',smNum(r.bias,true),smNum(r.absError),smNum(r.latestKnownError),smNum(r.individual),smNum(r.gain,true),ci(r)]}),
  '总股票仓位 · 全部主动权益 · '+smWeights[sm.weight],'sm-errors');
 const ind=sector.length?smTable(['报告期','样本数','行业 MAE','单只均 MAE','误差缩小','缩小量 95% 区间'],
  sector.map(v=>{const r=v.industry[key];return [esc(v.date),T(v.industry.n),smNum(r.mae,false,3),smNum(r.individual,false,3),smNum(r.gain,true,3),ci(r)]}),
  '30 行业占净值的平均绝对误差 · 全部主动权益 · '+smWeights[sm.weight],'sm-errors'):'';
 return `<details data-stock-history data-sm-expand="history" class="sm-terms">
   <summary>全市场历史披露核验 · ${T(rows.length)} 期 · ${smWeights[sm.weight]}</summary>
   <p class="sm-definition">${esc(last.date)} 总仓绝对误差 ${smNum(d.absError)} 个百分点，同组单只平均绝对误差 ${smNum(d.individual)} 个百分点。此处始终为全部主动权益，随权重口径切换。</p>
   <p class="sm-definition">${full}${industries}</p>
   <p class="sm-definition">${esc(smTrace.algorithm)} 历史快照回放。规模按当时公告日期回溯，未完整核实历史首发时间。估计采用收盘后数据，不代表事前预测。偏差为估计减披露，误差单位为百分点。</p>
   <p class="sm-definition">“沿用披露误差”取同样本、同权重，沿用估计日已披露的最近一期仓位，计算它与本期实际披露之差的绝对值。</p>
   ${back}${ind}
   <p class="sm-definition">行业按基金净值计算每格绝对误差后在 30 个行业平均，仅在有完整披露的报告期核对。与上方按已映射行业归一的配置变化口径不同。</p>
   <p class="sm-definition">误差缩小量为同样本、同权重的单只平均绝对误差减去聚合后的绝对误差。按基金组合聚类重抽 ${T(smTrace.bootstrap)} 次，区间跨零时不能确认改善。不同基金的正负偏差相互抵消，聚合误差下降不能证明模型预测能力提升。</p>
 </details>`;
}
function smLegacy(periods){
 if(!periods.length)return '';
 return `<details data-sm-expand="legacy" class="sm-terms"><summary>原行业配置回放 · 归一权重偏差（至 ${esc(periods.at(-1).date)}）</summary>
   ${smTable(['报告期','配对基金','全市场配置偏差','单只平均偏差'],
     periods.slice().reverse().map(v=>[esc(v.date),T(v.equityN),smNum(v.totalVariation),smNum(v.fundMean)]),
     '已映射 A 股行业 · 规模加权 · 单位为百分点','sm-errors sm-legacy')}
   <p class="sm-definition">此表沿用原核验方法。将 30 个已映射 A 股行业权重归一后，与半年报或年报完整持仓比较。配置偏差为各行业权重差绝对值之和的一半，正负偏差可在不同基金间抵消。各期使用同一组可配对基金与规模权重，可能遗漏已退出目录的基金。</p>
 </details>`;
}
function smPanel(previous){
 const group=smGroup(),dateMismatch=monitor.end!==data.end;
 const warn=smAlerts();
 const weights=Object.entries(smWeights).map(([id,label])=>`<button type="button" data-stock-weight="${id}" aria-pressed="${sm.weight===id}">${label}</button>`).join('');
 const version=esc(monitor.algorithm);
 const classification=monitor.classification;
 const caution=warn.length?`<div class="sm-notice" data-stock-alert>单日总仓变化幅度达到 2 个百分点，待核查${warn.length>1?'（'+T(warn.length)+' 次）':''}。${warn.map(w=>esc(w.date)+' '+smMove(w.change)+' 个百分点'+(w.comparable===group.n&&w.updated?'，其中 '+T(w.updated)+' 只基金当天更新了模型所用的披露信息，合计贡献 '+smMove(w.contribution)+' 个百分点':'')).join('。')}。变化可能受模型更新影响，不能据此认定基金集中调仓。</div>`:'';
 return `<section id="stock-monitor" class="box" aria-labelledby="stock-title"><div class="sm-surface">
   <div class="sm-title"><div><div class="kicker">模型监测 <span>${version} · 收盘后估计</span></div>
     <h2 id="stock-title" tabindex="-1">公募主动权益股票总仓位监测</h2>
     <p class="caption" data-stock-range><span>${esc(smPeriodText())}</span>${dateMismatch?'<span>上方收益与指数截至 '+esc(data.end)+'</span>':''}</p></div>
     <button type="button" data-stock-export>导出明细 ↓</button>
   </div>
   <div class="sm-nav"><div class="sm-choice sm-weight" role="group" aria-label="选择汇总权重">${weights}</div>
     <span class="sm-result" data-stock-sample><span>${esc(group.name)} · 固定样本 <b>${T(group.n)} / ${T(group.pool)} 只</b></span><span>${sm.weight==='asset'?esc(group.period)+' 期末净资产':'每只基金权重相同'}</span></span>
   </div>${smAccuracy()}${caution}
   <div class="sm-columns">${smChart()}${smCompare()}</div>
   ${smSectors()}
   <div class="sm-lower">${smHistoryTables()}${previous}
     <details class="sm-terms" data-sm-expand="method"><summary>样本、权重与数据日期</summary>
       <p class="sm-definition">${esc(smScope())}。共 ${T(group.pool)} 只，${T(group.known)} 只具备期初可得的 ${esc(group.period)} 期末规模。仅保留期初与期末均符合条件、窗口内每天都有净值和估计的 ${T(group.n)} 只。两种权重口径共用相同样本，规模权重不随行情变动。</p>
       <p class="sm-definition">总股票仓位为 A 股与港股相加，占基金净资产。${valid(smPair().endUnmapped)?`A 股估计含未映射项及未知残余，期末两项合计占净资产 ${smPct(smPair().endUnmapped)}。`:''}季度披露均值为事后参照，虚线从可比样本披露齐备后的首个可用交易日起展示。模型使用当日收盘净值，可能漏掉大幅调仓。</p>
       <p class="sm-definition">${esc(classification.label)} · 分类截至 ${esc(classification.asof)}。另有 ${T(smWin().other??classification.other)} 只未纳入三个子类，仍保留在全部主动权益池。当前目录回看存在存续偏差。模型池含因名称带“量化”“多因子”等字样未进入上方收益分组的基金。</p>
       <p class="sm-definition">仓位监测按独立交易日区间计算，起止日期见本面板。切换窗口会同步改变上方市场图的观察区间，两个模块的数据截止日可能不同。</p>
     </details>
   </div>
 </div></section>`;
}


function smExport(){
 const g=smGroup(),series=smPair(),key=smTestKey(),classify=monitor.classification;
 const records=[
  ['仓位模型','范围','观察起点','观察终点','权重口径','对应规模报告期','固定样本','有效规模','候选只数','分类日','分类依据'],
  [monitor.algorithm,g.name,smWin().start,smWin().end,smWeights[sm.weight],g.period,g.n,g.known,g.pool,classify.asof,classify.label],
  ['使用限制','收盘后估计，当前目录回看，季报均值为事后参照，不作为事前预测。'],
  ['期末 A 股中的未映射及未知残余占净资产%',smPcValue(series.endUnmapped)],
  ...smAlerts().map(v=>['单日总仓变化',v.date,'更新披露信息的基金数',v.updated,'该组贡献百分点',smPcValue(v.contribution)]),
  [],['季报日期','最晚可得日','可比基金数','披露总仓均值%','同样本最新估计%'],
  [g.anchorPeriod,g.anchorKnown,g.anchorN,smPcValue(series.anchor),smPcValue(series.anchorEstimate)],
  [],['估计日期','总股票仓位%','A 股仓位%','港股仓位%','单日变化待核查'],
  ...series.points.map(([d,t,a,h])=>[d,t*100,a*100,h*100,smAlerts().some(v=>v.date===d)?'是':'否']),
  [],['范围','区间','起点','终点','期初规模报告期','候选只数','可配对只数','期初总仓%','期末总仓%','变化百分点'],
  ...smGroups.flatMap(id=>Object.keys(smPeriods).map(term=>{
   const win=monitor.windows[term],group=win.groups[id],pair=group[sm.weight];
   return [group.name,smPeriods[term],win.start,win.end,group.period,group.pool,group.n,
     pair.points[0][1]*100,pair.points.at(-1)[1]*100,smChange(pair)*100];
  })),
  [],['中信一级行业','期初占映射行业%','期末占映射行业%','价格推动百分点','剩余变化百分点','总变化百分点'],
  ...smRank(sm.order).map(row=>[row.name,...['start','end','passive','residual','total'].map(p=>row[p]*100)])
 ];
 function smPcValue(x){return valid(x)?x*100:null}
 const periods=smHistory();
 if(periods.length){
   records.push([],['全市场披露核验','全部主动权益',smWeights[sm.weight],smTrace.algorithm,'历史快照回放，未完整核实历史首发时间。'],
     ['报告期','实际估计日','起始日','期初可得规模报告期','配对只数','估计%','披露%','有向偏差百分点','绝对误差百分点','沿用估计日最近披露误差百分点','沿用期初最近披露误差百分点','单只平均绝对误差百分点','误差缩小百分点','95% 下限','95% 上限'],
     ...periods.map(p=>{const r=p[key];return [p.date,p.estimateDay,p.start,p.weightReport,p.n,r.estimate,r.actual,r.bias,r.absError,r.latestKnownError,r.staticError,r.individual,r.gain,...r.ci]}),
     [],['报告期','行业配对只数','30 行业净值口径 MAE 百分点','单只平均 MAE 百分点','误差缩小百分点','95% 下限','95% 上限'],
     ...periods.filter(p=>p.industry?.[key]).map(p=>{const r=p.industry[key];return [p.date,p.industry.n,r.mae,r.individual,r.gain,...r.ci]}));
 }
 const cell=v=>{
   if(v==null)return '';
   if(typeof v==='number')return valid(v)?String(v):'';
   const s=String(v);
   return '"'+(/^\s*[=+\-@]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
 };
 const csv=records.map(row=>row.map(cell).join(',')).join('\r\n');
 const a=document.createElement('a');
 const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8;'}));
 a.href=url;a.download=[g.name,monitor.algorithm,smWeights[sm.weight],period,monitor.end].join('-')+'.csv';
 a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
let disconnectStock=()=>{};
function wireStock(){
 disconnectStock();
 const svg=$('#stock-cross');if(!svg)return;
 const series=smPair(),points=series.points,last=points.length-1,pos=sm.metric+1;
 const values=points.map(r=>r[pos]),anchor=pos===1&&valid(series.anchor)?series.anchor:null;
 const firstKnown=anchor===null?-1:points.findIndex(row=>row[0]>=smGroup().anchorKnown);
 const extrema=firstKnown<0?values:[...values,anchor];
 const low=Math.min(...extrema),high=Math.max(...extrema),band=Math.max(.001,high-low);
 const raw=band/4,unit=10**Math.floor(Math.log10(raw)),step=unit*([1,2,2.5,5,10].find(x=>x>=raw/unit)||10);
 const bottom=Math.max(0,Math.floor((low-band*.07)/step)*step),top=Math.ceil((high+band*.07)/step)*step;
 const [left,upper]=[63,15],clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 let at=last,pinned=last,capture=null,renderedWidth=0,renderedHeight=0;
 let lower,right,gridLayer,hair,vert,flat,dot,xBadge,yBadge;
 const x=i=>left+i*(right-left)/last,y=v=>lower-(v-bottom)*(lower-upper)/(top-bottom);
 const steps=[...root.querySelectorAll('[data-stock-step]')];
 const show=(i,active)=>{
   at=clamp(i,0,last);
   const row=points[at],xx=x(at),yy=y(row[pos]);
   const badgeX=clamp(xx,left+30,right-6),badgeY=clamp(yy,upper,lower);
   hair.setAttribute('display',active?'inline':'none');
   for(const key of ['x1','x2'])vert.setAttribute(key,xx);
   for(const key of ['y1','y2'])flat.setAttribute(key,yy);
   dot.setAttribute('cx',xx);dot.setAttribute('cy',yy);
   xBadge.setAttribute('transform',`translate(${badgeX},${lower+22})`);
   yBadge.setAttribute('transform',`translate(0,${badgeY})`);
   xBadge.querySelector('text').textContent=date(row[0]);yBadge.querySelector('text').textContent=smPct(row[pos]);
   gridLayer.querySelectorAll('text').forEach(t=>{
     const collide=t.dataset.tick==='x'?Math.abs(Number(t.getAttribute('x'))-badgeX)<57:Math.abs(Number(t.getAttribute('y'))-4-badgeY)<18;
     t.style.visibility=active&&collide?'hidden':'visible';
   });
   $('[data-stock-day]').textContent=row[0];
   $('[data-stock-tracking]').textContent=active?'十字线读数':smPeriods[period]+'期末估计';
   const spoken=smMetrics.map((label,j)=>{
     const val=smPct(row[j+1]),delta=row[j+1]-points[0][j+1];
     const b=$('[data-stock-read="'+j+'"]'),d=b.nextElementSibling;
     b.textContent=val;d.firstElementChild.textContent=smMove(delta);d.className='sm-change '+tint(delta);
     return label+' '+val;
   });
   svg.setAttribute('aria-valuenow',String(at+1));
   svg.setAttribute('aria-valuetext',row[0]+'，'+spoken.join('，'));
   steps.forEach(b=>{b.disabled=Number(b.dataset.stockStep)<0?at===0:at===last});
 };
 function layout(){
   const width=svg.clientWidth||540,height=svg.clientHeight||215;
   if(renderedWidth===width&&renderedHeight===height)return;
   renderedWidth=width;renderedHeight=height;right=width-25;lower=height-36;
   svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
   const grid=[],n=Math.round((top-bottom)/step);
   for(let i=0;i<=n;i++){
     const val=bottom+i*step,yy=y(val);
     grid.push(`<line x1="${left}" x2="${right}" y1="${yy}" y2="${yy}" stroke="#e8e4de"/><text data-tick="y" x="${left-7}" y="${yy+4}" text-anchor="end">${Number((val*100).toFixed(3))}%</text>`);
   }
   const groups=Math.min(4,Math.max(1,Math.floor((right-left)/82)),last);
   for(let i=0;i<=groups;i++){
     const j=Math.round(last*i/groups);
     grid.push(`<text data-tick="x" x="${x(j)}" y="${lower+26}" text-anchor="middle">${date(points[j][0])}</text>`);
   }
   const marks=pos===1?smAlerts().map(evt=>{
     const i=points.findIndex(row=>row[0]===evt.date);
     return i<0?'':`<circle data-stock-warning cx="${x(i)}" cy="${y(points[i][pos])}" r="5" stroke="#a75a13" stroke-width="2" fill="#fff6e8"/>`;
   }).join(''):'';
   const line=points.map((r,j)=>x(j).toFixed(2)+','+y(r[pos]).toFixed(2)).join(' ');
   svg.innerHTML=`<g class="sm-grid">${grid.join('')}</g>
    ${firstKnown>=0?`<line data-stock-reference x1="${x(firstKnown)}" x2="${right}" y1="${y(anchor)}" y2="${y(anchor)}" stroke="#ad7337" stroke-width="1.6" stroke-dasharray="6 4"/>`:''}
    <polyline data-stock-line points="${line}" stroke="${color[sm.metric]}" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
    ${marks}<g class="sm-guide" display="none" pointer-events="none"><line y1="${upper}" y2="${lower}"/><line x1="${left}" x2="${right}"/>
     <g class="sm-x"><rect x="-30" y="-9" width="60" height="18" rx="3"/><text text-anchor="middle" y="4"/></g>
     <g class="sm-y"><rect x="0" y="-9" width="60" height="18" rx="3"/><text text-anchor="end" x="55" y="4"/></g>
    </g>
    <circle class="sm-dot" r="4.5" fill="${color[sm.metric]}" stroke="white" stroke-width="1.5"/>`;
   gridLayer=svg.querySelector('.sm-grid');hair=svg.querySelector('.sm-guide');dot=svg.querySelector('.sm-dot');
   [vert,flat]=hair.querySelectorAll('line');xBadge=hair.querySelector('.sm-x');yBadge=hair.querySelector('.sm-y');
   show(at,at!==last);
 }
 layout();
 const observer=new ResizeObserver(()=>{if(svg.isConnected)layout();else observer.disconnect()});
 observer.observe(svg);
 disconnectStock=()=>observer.disconnect();
 function point(e){
   const box=svg.getBoundingClientRect();
   return Math.round((e.clientX-box.left-left)/(right-left)*last);
 }
 function select(i){pinned=clamp(i,0,last);show(pinned,pinned!==last)}
 svg.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0)return;
   capture=e.pointerId;svg.setPointerCapture(e.pointerId);show(point(e),true);
 });
 svg.addEventListener('pointermove',e=>{if(e.isPrimary&&(e.pointerType==='mouse'||capture===e.pointerId))show(point(e),true)});
 svg.addEventListener('pointerup',e=>{if(capture===e.pointerId){select(point(e));capture=null;}});
 svg.addEventListener('pointercancel',()=>{capture=null;select(pinned)});
 svg.addEventListener('pointerleave',e=>{if(capture===null&&e.pointerType==='mouse')select(pinned)});
 svg.addEventListener('keydown',e=>{
   const next={Home:0,End:last,ArrowLeft:at-1,ArrowRight:at+1,ArrowDown:at-1,ArrowUp:at+1,Escape:last};
   if(Object.hasOwn(next,e.key)){e.preventDefault();select(next[e.key]);}
 });
 steps.forEach(b=>b.addEventListener('click',()=>{
   const inc=Number(b.dataset.stockStep);select(inc?at+inc:last);
   if(b.disabled)svg.focus({preventScroll:true});
 }));
}
function smAction(b){
 if(b.hasAttribute('data-stock-jump')){
   $('#stock-title')?.focus({preventScroll:true});$('#stock-monitor')?.scrollIntoView({block:'start'});return;
 }
 if(b.hasAttribute('data-stock-check')){
   const details=$('[data-stock-history]');
   if(details){details.open=true;const summary=details.querySelector('summary');summary.focus({preventScroll:true});summary.scrollIntoView({block:'start'});}
   return;
 }
 if(b.hasAttribute('data-stock-export')){smExport();return;}
 const area=$('#stock-monitor');if(!area)return;
 const key=['weight','period','group','metric'].find(t=>b.hasAttribute('data-stock-'+t));
 if(!key)return;
 const value=b.getAttribute('data-stock-'+key);
 if(b.getAttribute('aria-pressed')==='true')return;
 const position=b.getBoundingClientRect().top;
 const expanded=[...area.querySelectorAll('details[open]')].map(d=>d.dataset.smExpand).filter(Boolean);
 if(key==='period')setWindow(value);
 else{
   if(key==='group')host.dataset.stockGroup=sm.group=value;
   if(key==='weight')host.dataset.stockWeight=sm.weight=value;
   if(key==='metric')sm.metric=Number(value);
   area.outerHTML=modelOverview();
   $('.sm-shortcut').outerHTML=smSummary();
   wireStock();
 }
 for(const id of expanded){const d=$('[data-sm-expand="'+id+'"]');if(d)d.open=true}
 const next=$('[data-stock-'+key+'="'+value+'"]');
 if(next){
   next.focus({preventScroll:true});
   const drift=next.getBoundingClientRect().top-position;
   if(Math.abs(drift)>1)window.scrollBy({top:drift,behavior:'instant'});
 }
}


function modelOverview(){
 const equity=k==='equity', win=w();
 if(!(equity?win.equityModels||monitor:win.bondModels))return '';
 const e=win.equityModels, bond=win.bondModels;
 const table=(headers,rows)=>`<div class="tablewrap" tabindex="0" aria-label="可横向滚动的数据表"><table><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(cells=>`<tr>${cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
 const unit=v=>valid(v)?v.toFixed(2)+' 年':'—';
 const durationWindow=win.bondModelWindow;
 const scope=((!equity && durationWindow ? durationWindow.period : win.bondPeriod)||'暂无')+' 报告期、期初已知净资产加权。当前目录回看，两端使用同一组基金。';
 const periods=data.disclosureEvidence?.periods || [];
 const method=window.FundResearch?.durationM2;
 const m2=!equity&&method?.matches(data);
 const carry=m2&&method.carry(data,durationWindow?.end);
 // Archived bondBias fields measure the previous model only.
 const backtest=m2?method.details(data,durationWindow?.end):periods.length?`<details><summary>估算与实际披露相差多少？（至 ${esc(periods.at(-1).date)}）</summary>${equity?
  table(['报告期','配对基金','全市场配置偏差','单只平均偏差'],periods.slice().reverse().map(v=>[esc(v.date),T(v.equityN),v.totalVariation.toFixed(2)+' 个百分点',v.fundMean.toFixed(2)+' 个百分点'])):
  table(['报告期','原报告复核只数','久期偏差','扩展字段只数','扩展字段偏差'],periods.slice().reverse().map(v=>[esc(v.date),T(v.bondN),unit(v.bondBias),T(v.extendedN),unit(v.extendedBias)]))}
  ${note(equity?'30 个已映射 A 股行业权重归一后，与半年报或年报完整持仓比较。配置偏差为各行业权重差绝对值之和的一半。市场汇总会抵消不同基金的偏差。':'偏差为模型估算减披露参照，以年计。原报告组核过双向利率敏感性；扩展组含仅有披露参考字段的基金。样本较少时，市场代表性有限。')}${note('历史核验采用当期可配对样本及同一组规模权重，可能遗漏已退出目录的基金。')}</details>`:'';
 if(equity){
  if(monitor){
    const prior=smLegacy(periods);
    return smReady()?smPanel(prior):box('公募主动权益股票总仓位监测','本批仓位数据不完整，暂不展示估计。',prior);
  }
  const rows=e.rows.map(x=>[esc(x.name),pc(x.start,false),pc(x.end,false),pp(x.passive),pp(x.residual),pp(x.total)]);
  const leaders=e.rows.slice(0,3).map(r=>esc(r.name)+' '+pc(r.end,false)).join('、');
  return box('主动权益基金的行业配置怎样变化？',leaders?'占已映射 A 股行业的期末模型权重前三为'+leaders+'。':'本窗口缺少两端均可核验的模型样本。',
   row('模型样本 / 主动权益全池',T(e.n)+' / '+T(e.pool)+' 只')+
   (rows.length?`<details><summary>查看全部 ${rows.length} 个行业</summary>${table(['中信一级行业','期初','期末','价格推动','剩余变化','总变化'],rows)}</details>`:'')+
   note(scope+' 模型池涵盖当前有效的主动权益基金，含因名称带“量化”“多因子”等字样而未进入收益分组的基金。价格推动按期初持仓随行业行情漂移估算，剩余变化含模型误差，无法据此确认基金买卖。')+backtest);
 }
 const periodText=durationWindow?('久期区间 '+durationWindow.start+' 至 '+durationWindow.end+(durationWindow.end!==data.end?' · 后续交易日的久期估计待补，自动更新会在数据齐备后续算。':'。')):'';
 return box('纯债基金的久期拉长还是缩短？',(m2?'M2 日频估计 · ':'')+periodText+scope,
   table(['基金范围','期初久期','期末久期','变化','有效 / 候选'],bond.map(r=>[esc(r.type),unit(r.start),unit(r.end),unit(valid(r.start)&&valid(r.end)?r.end-r.start:null),T(r.n)+' / '+T(r.pool)]))+
   (carry?`<p class="endnote" data-duration-carry>${esc(carry)}</p>`:'')+
   note('久期越长，利率变动对净值的影响通常越大。数值来自每日净值模型，缺少规模或任一端估算的基金不参与均值。')+backtest);
}
function methods(){
 return `<details><summary>数据来源、样本与计算方法</summary><p class="detailscopy">目录截至 ${data.asof}。同类收益使用列表当前可见且有效的代表份额，按产品 ID 去重。近一月、近三月按日历回推，取对应日期前一个交易日收盘为起点，计入对应日的涨跌。基金、指数和行业共用图上标注的起止日。基金任一端缺少有效复权净值时不纳入分组。各基金等权，当前名单回看，含存续偏差。分组按收益从高到低均分五组，同收益按代码排序；中间六成显示第20与第80百分位。</p><p class="detailscopy">市场使用本站行情缓存。股票指数为价格涨跌，普通债为财富回报；恒生指数按港元。行业按历史中信一级行业归属，逐日对有复权行情的 A 股等权后复利。季报行业统计仅覆盖披露重仓股，以基金净资产为分母；已披露组内按基金等权。本窗口权益重仓报告期 ${w().period}，债券基金仓位报告期 ${w().bondPeriod}。按期初已公告或已入库数据统计。持仓、市场行情与净值均来自本项目，股票仓位只在适用的分组研究中出现。${k==='equity'&&smReady()?'仓位监测的日期与样本另见对应面板。':''}</p></details>`;
}
function draw(){
 const d=w(); if(k==='equity'&&!industry)industry=focusIndustry();
 $('#mixed-nav').hidden=!mixed();
 $('#mixed-nav').innerHTML=mixed()?['hybrid','first','second'].map(id=>`<button data-sub="${id}" aria-pressed="${k===id}">${id==='hybrid'?'两类总览':names[id]}</button>`).join(''):'';
 root.querySelector('.seg').innerHTML=Object.entries({'1w':'近一周','1m':'近一月','3m':'近三月'}).map(([id,label])=>`<button data-win="${id}" aria-pressed="${id===period}">${label}</button>`).join('');
 $('#title').textContent=k==='hybrid'?'混合债基 · 选择研究类别':funds[k]+'市场概览';const catalogDate=window.FUND_DASHBOARD_CATALOG?.as_of || window.FUND_HOME_FIRST_PAGE?.as_of || window.FUND_HOME_PERFORMANCE?.as_of || data.asof;
 $('#dates .date-window').textContent=d.start+' 至 '+data.end;
 $('#dates .date-status').textContent=[catalogDate>data.end?(k==='equity'&&smReady()?'目录截至 '+catalogDate+'，仓位监测截至 '+monitor.end:'目录截至 '+catalogDate+'，概览等待同期数据'):'',k==='pure'&&d.bondModelWindow?.end<data.end?'久期至 '+d.bondModelWindow.end+'，等待因子数据':'',k==='pure'&&window.FundResearch?.durationM2?.carry(data,d.bondModelWindow?.end)?'久期部分指数沿用前值':''].filter(Boolean).join(' · ');
 if(k==='hybrid'){
   $('#body').innerHTML=searchBox()+subtype()+market()+methods();
 }else{
   const companion=k==='equity'?sectors():debtMarket();
   const list='';
   $('#body').innerHTML=top()+smSummary()+searchBox()+`<div class="grid">${market()}${companion}</div>`+(k==='equity'?equityEvidence():debtEvidence())+((k==='equity'||k==='pure')?modelOverview():'')+list+methods();
 }
 wireMarket();wireStock();
 if(chosen){$('#lookup').value=chosen;showSearch(chosen);}
}
function setWindow(next){
 period=next; host.dataset.period=next;
 const url=new URL(location.href);url.searchParams.set('marketPeriod',next);
 history.replaceState(history.state,'',url);host.dispatchEvent(new CustomEvent('market-period'));
 draw();
}
function updateIndustry(n,source){
 industry=n;const keepTrend=source==='rank'||$('#sectortrend').open;
 $('#evidence').outerHTML=equityEvidence();
 $('#sectortrend').open=keepTrend;
 root.querySelectorAll('[data-ind]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ind===n));
 if(source==='rank')$('#evidence').scrollIntoView({block:'start'});else $('#chooseInd').focus({preventScroll:true});
}
root.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.closest('#stock-monitor,.sm-shortcut')){smAction(b);return;}
 const id=b.dataset.tab||b.dataset.sub||b.dataset.jump;
 if(id){
   if(id!==k){onSubtype({first:'primary_bond',second:'secondary_bond',hybrid:'all'}[id], b.dataset.carry||'');return;}
   k=id;industry='';chosen=b.dataset.carry||'';draw();
   if(b.dataset.jump||b.dataset.sub){$('#title').focus({preventScroll:true});}
 }
 else if(b.dataset.win){setWindow(b.dataset.win);root.querySelector('[data-win="'+period+'"]').focus({preventScroll:true});}
 else if(b.dataset.ind)updateIndustry(b.dataset.ind,'rank');
 else if(b.id==='example'||b.dataset.find){chosen=b.dataset.q||b.dataset.find;$('#lookup').value=chosen;showSearch(chosen);}
});
root.addEventListener('change',e=>{
 if(e.target.hasAttribute('data-stock-sort')){sm.order=e.target.value;$('[data-stock-rows]').innerHTML=smSectorTable();return;}
 if(e.target.id==='holding-metric'){
   holdingSelection[k]=e.target.value;
   root.querySelectorAll('[data-holding-metric]').forEach(cell=>cell.toggleAttribute('data-mobile-omit',cell.dataset.holdingMetric!==e.target.value));
 }else if(e.target.id==='with-shanghai'){showShanghai[k]=e.target.checked;$('#market-chart').outerHTML=market();wireMarket();$('#with-shanghai').focus({preventScroll:true});}else if(e.target.id==='chooseInd')updateIndustry(e.target.value,'select')});
root.addEventListener('input',e=>{if(e.target.id==='lookup'){chosen=e.target.value;showSearch(chosen);}});

draw();
}
let marketVersion, marketRequest, lookupVersion, lookupRequest;
function loadLookup(version) {
 if(!lookupRequest||lookupVersion!==version){
  lookupVersion=version;
  const check=()=>window.FUND_HOME_MARKET_LOOKUP?.version===version?window.FUND_HOME_MARKET_LOOKUP:null;
  const request=loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_market_lookup.js?v='+encodeURIComponent(version),'市场基金位置',check);
  lookupRequest=request;
  request.catch(()=>{if(lookupRequest===request)lookupRequest=null;});
 }
 return lookupRequest;
}
function loadMarket(version) {
 if (!marketRequest || marketVersion !== version) {
  marketVersion = version;
  const query = '?v='+encodeURIComponent(version||'')+'-m2-12f';
  const request = loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_market_charts.js'+query,'分类市场行情',()=>window.FUND_HOME_MARKET_CHARTS?.lookup_version?window.FUND_HOME_MARKET_CHARTS:null,{timeout:30000,retry:false})
   .catch(()=>loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/category_market.js'+query,'分类市场行情',()=>window.FUND_CATEGORY_MARKET));
  marketRequest = request;
  request.catch(()=>{if(marketRequest===request)marketRequest=null;});
 }
 return marketRequest;
}
function keepListPosition(){
 const list=document.getElementById('samples');
 if(!list || !window.scrollY)return;
 const rect=list.getBoundingClientRect();
 if(rect.bottom<=0 || rect.top>=window.innerHeight || (rect.top>window.innerHeight/2 && !list.contains(document.activeElement)))return;
 const previous=rect.top;
 return ()=>{
   const dy=list.getBoundingClientRect().top-previous;
   if(Math.abs(dy)>1)window.scrollBy({top:dy,behavior:'instant'});
 };
}
function update(host,key,cutoff,version,change,pureScope){
 const view=keys[key];if(!view)return;
 const token=JSON.stringify([view,cutoff,version,pureScope]);
 if(host.dataset.request===token)return;
 host.dataset.request=token;
 const shadow=host.shadowRoot||host.attachShadow({mode:'open'});
 const panel=document.createElement('div');shadow.replaceChildren(panel);
 delete host.dataset.state;
 if(cutoff){host.dataset.state='historical';panel.textContent='当前按 '+cutoff+' 回看净值。分类市场概览可切回最新净值日查看。';return;}

 loadMarket(version)
 .then(data=>{
   if(host.dataset.request!==token)return;
   const restore=keepListPosition();
   host.dataset.state='ready';
   panel.innerHTML=shell;
   const carry=host.dataset.carry||'';delete host.dataset.carry;
   render(host,panel,data,view,host.dataset.period||(['1w','1m','3m'].includes(new URLSearchParams(location.search).get('marketPeriod'))?new URLSearchParams(location.search).get('marketPeriod'):'3m'),carry,(v,query)=>{host.dataset.carry=query;change(v);},pureScope);
   restore?.();
 }).catch(error=>{
   if(host.dataset.request!==token)return;
   const restore=keepListPosition();
   host.dataset.state='error';
   panel.textContent=error.message+' ';const retry=document.createElement('button');retry.textContent='重新加载市场概览';
   retry.onclick=()=>{delete host.dataset.request;update(host,key,cutoff,version,change,pureScope);};panel.append(retry);restore?.();
 });
}
return {update};
})();

;
const selectedComparisonCodes = new Set();
const grid = document.querySelector("#fund-grid");
const search = document.querySelector("#fund-search");
const filter = document.querySelector("#fund-filter");
const subtypeTabs = document.querySelector("#fund-subtype-tabs");
const resultCount = document.querySelector("#search-result-count");
const listHead = document.querySelector("#fund-list-head");
const suggestionList = document.querySelector("#fund-search-suggestions");
const pagination = document.querySelector("#fund-pagination");
const listTitle = document.querySelector("#fund-list-title");
const workspaceTitle = document.querySelector("#workspace-category-title");
const dataNotes = document.querySelector("#notes");
const dataNotesLink = document.querySelector('.sidebar-note a[href="#notes"]');
const listDescription = document.querySelector("#fund-list-description");
const methodologyNote = document.querySelector("#fund-list-methodology");

const CATEGORY_LABELS = {
  all: "基金总览",
  "active-equity": "主动权益基金",
  "pure-bond": "纯债基金",
  "hybrid-bond": "混合债基",
  "convertible-bond": "转债基金",
};

const HIDDEN_WEBSITE_CATEGORIES = new Set(["index-enhanced"]);
const QUANTITATIVE_FUND_NAME_PATTERN = /量化|多因子|数据挖掘|智选|智胜|智航|智投|对冲|阿尔法/;

function isVisibleWebsiteFund(fund) {
  if (HIDDEN_WEBSITE_CATEGORIES.has(fund.category)) return false;
  return !(
    fund.category === "active-equity"
    && QUANTITATIVE_FUND_NAME_PATTERN.test(String(fund.name || ""))
  );
}

function displayCategoryLabel(fund) {
  return CATEGORY_LABELS[fund.category] || fund.category_label;
}

const PERIOD_SETS = {
  short: [["1m", "近1月"], ["3m", "近3月"], ["6m", "近6月"], ["1y", "近1年"]],
  long: [["1y", "近1年"], ["3y", "近3年"], ["5y", "近5年"]],
};

const FUND_SIZE_FILTERS = [
  ["all", "全部规模"],
  ["lt1", "1亿以下"],
  ["1to10", "1–10亿"],
  ["10to50", "10–50亿"],
  ["50to100", "50–100亿"],
  ["gte100", "100亿以上"],
  ["missing", "规模缺失"],
];

let PAGE_SIZE = window.matchMedia('(max-width: 720px)').matches ? 10 : 25;
const DEFAULT_LIST_VIEW = 'performance';
let listView = DEFAULT_LIST_VIEW;
let hiddenDecisionColumns = new Set();
let ageFilter = 'all';
let dataFilter = 'all';
let navDateScope = 'latest';
let lifecyclePoolScope = 'current';
let funds = [];
let catalog = null;
let legacyFunds = [];
let analysisFunds = {};
let jointInputTimer;
let activeCategory = "all";
let listPeriodMode = "short";
let currentPage = 1;
let sortState = { key: null, metric: "return", direction: "desc" };
let fundSizeFilterState = "all";
let jointFilterPeriod = "1y";
let minimumReturnFilter = "";
let maximumDrawdownFilter = "";
let classificationRankState = { level: "sector", industryLevel: "level1", name: "", direction: "desc" };
let classificationNameCache = {};
let suggestedFunds = [];
let listSearchCandidates = [];
let activeSuggestionIndex = -1;
let searchEditedBeforeCatalog = Boolean(search.value || search.dataset?.editedBeforeApp);
let stockClassificationPromise = null;
let stockClassificationError = null;
let classificationSummaryPromise = null;
let classificationSummaryError = null;
let activeEquityProfilesPromise = null;
let activeEquityProfilesError = null;
let catalogPromise = null;
let activeEquityProfileFilter = "all";
let researchSummaryPromise = null;
let researchSummaryError = null;
let listRenderRequest = 0;
const initialListQuery = new URLSearchParams(window.location.search);

// Only the active-equity page has a second market tab. Its assets are fetched on first use.
window.EquityIndustryTabs = (() => {
  const section=document.getElementById('home-market-research');
  const tabs=document.getElementById('equity-market-switch');
  const market=document.getElementById('category-market-content');
  const view=document.getElementById('industry-allocation-view');
  if(!tabs||!section||!market||!view)return null;
  const buttons=[...tabs.querySelectorAll('button')];
  let selected=initialListQuery.get('category')==='active-equity'&&initialListQuery.get('view')==='industries';
  if(selected)initialListQuery.set('view',initialListQuery.get('fundView')||'performance');
  const lazy=(src,label,read)=>{
    let pending,attempt=0;
    return ()=>pending||(pending=loadHomepageScript(src+(attempt++?'&_retry='+Date.now():''),label,read,{timeout:30000,retry:false})
      .catch(error=>{pending=null;throw error}));
  };
  const moduleReady=lazy('industry-allocation.js?v=8d9f54fbc1f7','行业全景组件',
    ()=>typeof window.IndustryAllocation?.mount==='function'&&window.IndustryAllocation);
  const dataReady=lazy('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/industry-allocation-data.js?v='+new Date().toISOString().replace(/\D/g,'').slice(0,12),'行业配置数据',
    ()=>{
      const value=window.FUND_INDUSTRY_ALLOCATION;
      const stock=(window.FUND_HOME_MARKET_CHARTS||window.FUND_CATEGORY_MARKET)?.stockMonitor;
      if (!value || value.schema!==1 || !value.algorithm || !/^[a-f0-9]{64}$/.test(value.inputSignature) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(value.end) || value.names?.length!==30 ||
          !['1w','1m','3m'].every(k=>value.windows?.[k]?.dates?.at(-1)===value.end)) return null;
      if (stock && ['end','algorithm','inputSignature'].some(key=>stock[key]!==value[key])) return null;
      return value;
    });
  let cleanup=null;
  function dispose(){
    if(cleanup){try{cleanup()}catch(error){console.warn('行业全景清理未完成',error)}cleanup=null}
    view.replaceChildren();
    view.removeAttribute('aria-busy');
    delete view.dataset.state;
  }
  async function enter(){
    if(view.dataset.state)return;
    const slot=document.createElement('div'),status=document.createElement('p');
    slot.id='industry-allocation-host';
    status.className='industry-load';status.setAttribute('role','status');
    status.textContent='正在读取行业配置…';
    view.dataset.state='loading';view.setAttribute('aria-busy','true');
    view.replaceChildren(status,slot);
    try{
      const [api,payload]=await Promise.all([moduleReady(),dataReady()]);
      if(!slot.isConnected)return;
      status.remove();
      const release=api.mount(slot,payload);
      cleanup=typeof release==='function'?release:null;
      if(!slot.shadowRoot?.querySelector('.i'))throw new Error('行业全景初始化未完成');
      view.dataset.state='ready';
      view.setAttribute('aria-busy','false');
    }catch(error){
      if(!slot.isConnected)return;
      slot.remove();view.dataset.state='error';view.setAttribute('aria-busy','false');
      status.textContent='行业全景暂时无法显示，可重试或切回市场概览。';
      const retry=document.createElement('button');
      retry.type='button';retry.textContent='重新加载';retry.id='industry-retry';
      retry.addEventListener('click',()=>{
        buttons[1].focus({preventScroll:true});dispose();enter();
      });
      view.replaceChildren(status,retry);
    }
  }
  function refresh(enabled){
    if(!enabled)selected=false;
    tabs.hidden=!enabled;
    section.toggleAttribute('data-equity-tabs',enabled);
    section.toggleAttribute('data-industry-view',selected);
    if(enabled){
      market.setAttribute('role','tabpanel');
      market.setAttribute('aria-labelledby',buttons[0].id);
    }else{
      market.removeAttribute('role');
      market.removeAttribute('aria-labelledby');
    }
    buttons.forEach((b,i)=>{
      const current=selected===(i===1);
      b.setAttribute('aria-selected',String(current));
      b.tabIndex=current?0:-1;
    });
    market.hidden=selected;
    view.hidden=!selected;
    if(selected)enter();
    else if(view.dataset.state)dispose();
    return selected;
  }
  function choose(i){
    if(tabs.hidden||selected===(i===1))return;
    selected=i===1;
    updateViewPanels();saveListQuery();
  }
  buttons.forEach((button,i)=>button.addEventListener('click',()=>choose(i)));
  tabs.addEventListener('keydown',event=>{
    const i=buttons.indexOf(event.target);
    if(i<0||event.altKey||event.metaKey||event.ctrlKey)return;
    const next={Home:0,End:1,ArrowLeft:1-i,ArrowRight:1-i}[event.key];
    if(!Number.isInteger(next))return;
    event.preventDefault();buttons[next].focus();choose(next);
  });
  function write(values){
    if(selected&&activeCategory==='active-equity'&&!isHistoricalDate()){
      if(values.view!=='performance')values.fundView=values.view;
      values.view='industries';
    }
  }
  return {refresh,write};
})();


const searchTextByCode = new Map();
let searchLifecycleData = null;
const searchAliasesByCode = new Map();
const historicalNavCache = new Map();
const historicalNavPending = new Map();
const historicalNavErrors = new Map();

function latestNavDate() { return catalog?.source?.nav_latest || catalog?.as_of || ''; }
function chosenNavDate() { return navDateScope === 'latest' || navDateScope === 'all' ? latestNavDate() : navDateScope; }
function isHistoricalDate() { return navDateScope !== 'latest' && navDateScope !== 'all' && navDateScope !== latestNavDate(); }
function historicalMetric(fund) { return isHistoricalDate() && fund ? historicalNavCache.get(navDateScope)?.[fund.code] : null; }
function performanceFor(fund) { return isHistoricalDate() ? historicalMetric(fund)?.performance || {} : fund.performance; }
function validCutoff(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value && value <= latestNavDate();
}
function clearSort() {
  sortState = {key:null,metric:'return',direction:'desc'};
  classificationRankState.name = '';
  classificationRankState.direction = 'desc';
}
function cycleMetricSort(key, metric) {
  const same = !classificationRankState.name && sortState.key === key && sortState.metric === metric;
  if (same && sortState.direction === 'asc') clearSort();
  else {
    sortState = {key,metric,direction:same ? 'asc' : 'desc'};
    classificationRankState.name = '';
    classificationRankState.direction = 'desc';
  }
}
function cycleClassificationSort() {
  sortState = {key:null,metric:'return',direction:'desc'};
  if (classificationRankState.direction === 'desc') classificationRankState.direction = 'asc';
  else { classificationRankState.name = ''; classificationRankState.direction = 'desc'; }
}
function resetFilter(key) {
  if (key === 'search') { search.value = ''; closeSuggestions(); }
  else if (key === 'size') fundSizeFilterState = 'all';
  else if (key === 'return') minimumReturnFilter = '';
  else if (key === 'drawdown') maximumDrawdownFilter = '';
  else if (key === 'date') navDateScope = 'latest';
  else if (key === 'pool') { lifecyclePoolScope = 'current'; updateSubtypeFilter(); updateListCopy(); }
  else if (key === 'age') ageFilter = 'all';
  else if (key === 'data') dataFilter = 'all';
  else if (key === 'subtype') { filter.value = 'all'; syncSubtypeButtons(); }
  else if (key === 'profile') activeEquityProfileFilter = 'all';
  else if (key === 'industry' || key === 'sort') clearSort();
  currentPage = 1;
}
function resetFilters() {
  ['search','size','return','drawdown','date','pool','age','data','subtype','profile','sort'].forEach(resetFilter);
}
function resetDisplaySettings() {
  listView = DEFAULT_LIST_VIEW; listPeriodMode = 'short'; hiddenDecisionColumns.clear();
  IndustryBars.setLevel('level1');
  PAGE_SIZE = window.matchMedia('(max-width: 720px)').matches ? 10 : 25;
  clearSort(); currentPage = 1;
  document.querySelectorAll('[data-list-period]').forEach(button => {
    const active = button.dataset.listPeriod === listPeriodMode;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  });
}

function navSortKey(key = sortState.key, metric = sortState.metric) {
  return ['return','drawdown'].includes(metric) || ['1y','risk1y','current_drawdown','tenure'].includes(key);
}
function historicalSortReady(items) {
  if (!isHistoricalDate()) return true;
  const cache = historicalNavCache.get(navDateScope) || {};
  const dates = new Set();
  for (const fund of items) {
    if (!Object.hasOwn(cache, fund.code) || cache[fund.code].error || !cache[fund.code].actualDate) return false;
    dates.add(cache[fund.code].actualDate);
  }
  return items.length > 0 && dates.size === 1;
}
function renderHistoricalNote(visible) {
  const note = document.querySelector('#historical-date-note');
  if (!note) return;
  note.hidden = !isHistoricalDate();
  if (note.hidden) { note.textContent = ''; return; }
  if (hasJointPerformanceFilters()) {
    note.textContent = `净值截止 ${navDateScope}已保留。收益/回撤联合条件在历史日尚未应用；清除这两项条件后，按页读取历史净值。基金范围来自当前目录，规模和持仓沿用页面标注的披露日。`;
    return;
  }
  const results = historicalNavCache.get(navDateScope) || {};
  const covered = visible.filter(fund => results[fund.code]?.actualDate && !results[fund.code]?.error).length;
  const failures = visible.filter(fund => results[fund.code]?.error).length;
  note.textContent = `净值截至 ${navDateScope}，历史净值已载入 ${covered}/${visible.length} 只；按页读取。非净值日使用此前最近有效净值，表内标注实际日期。区间不足显示“—”。历史同类排名显示“—”；覆盖不全或实际日期不一致时，历史业绩排序暂不可用。规模、持仓和资产配置使用各自披露日。`;
  if (failures) note.insertAdjacentHTML('beforeend', ` <button type="button" id="retry-historical-nav">重试 ${failures} 只</button>`);
}

function escapeHtml(value) {
  const text = String(value ?? "");
  if (!/[&<>"']/.test(text)) return text;
  return text.replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatPercent(value, digits = 1, signed = false, options = {}) {
  return FundResearch.percent(value, digits, signed, options);
}

function returnClass(value, digits=1, {preserveSmall=false}={}) {
  if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return 'value-missing';
  const rounded=preserveSmall?Number(value):Number((Number(value)*100).toFixed(digits));
  return rounded===0?'value-zero':rounded<0?'negative':'positive';
}

function formatMoney(value) {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  if (Math.abs(number) >= 1e8) return `${(number / 1e8).toFixed(1)}亿元`;
  if (Math.abs(number) >= 1e4) return `${(number / 1e4).toFixed(0)}万元`;
  return `${number.toFixed(0)}元`;
}

function matchesFundSize(fund) {
  if (fundSizeFilterState === "all") return true;
  const rawValue = fund.asset?.net_asset;
  const value = rawValue === null || rawValue === undefined || rawValue === "" ? NaN : Number(rawValue);
  if (!Number.isFinite(value)) return fundSizeFilterState === "missing";
  if (fundSizeFilterState === "lt1") return value < 1e8;
  if (fundSizeFilterState === "1to10") return value >= 1e8 && value < 1e9;
  if (fundSizeFilterState === "10to50") return value >= 1e9 && value < 5e9;
  if (fundSizeFilterState === "50to100") return value >= 5e9 && value < 1e10;
  if (fundSizeFilterState === "gte100") return value >= 1e10;
  return false;
}

function numericFilterValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function hasJointPerformanceFilters() { return minimumReturnFilter !== '' || maximumDrawdownFilter !== ''; }
function matchesJointPerformance(fund, thresholds = {}) {
  if (minimumReturnFilter === '' && maximumDrawdownFilter === '') return true;
  // Parse the user's thresholds once per pass, not for every candidate fund.
  const {minReturn, maxDrawdown, compactAnnual} = thresholds.values ??= {
    minReturn:numericFilterValue(minimumReturnFilter), maxDrawdown:numericFilterValue(maximumDrawdownFilter),
    compactAnnual:typeof catalog !== 'undefined' && catalog?.homePerformance && jointFilterPeriod === '1y' && !isHistoricalDate()
  };
  const value = metric => numericFilterValue(compactAnnual
    ? fund.performance?.[metric === 'return' ? 'returns' : 'drawdowns']?.['1y']
    : performanceMetric(fund, jointFilterPeriod, metric));
  if (minReturn !== null) {
    const result = value('return');
    if (result === null || result < minReturn / 100) return false;
  }
  if (maxDrawdown !== null) {
    const drawdown = value('drawdown');
    if (drawdown === null || Math.abs(drawdown) > maxDrawdown / 100) return false;
  }
  // Both thresholds refer to one NAV period. Check its actual coverage once for a surviving row.
  return !compactAnnual || hasFullReturnPeriod(fund, '1y');
}
function matchesNavDate(fund) {
  return isHistoricalDate()
    ? !fund.inception_date || fund.inception_date <= chosenNavDate()
    : navDateScope === 'all' || lifecyclePoolScope === 'history' || !latestNavDate() || fund.performance?.latest_date === latestNavDate();
}
function listResultCountText(visible) {
  // The derived first-page directory also carries totals for the full contemporaneous pool.
  const first = window.HomePerformance?.first;
  const group = catalog?.homePerformance && first?.generated_at === catalog.generated_at &&
    lifecyclePoolScope === 'current' && navDateScope === 'latest' ? first?.groups?.[activeCategory] : null;
  const page = group?.pages?.[filter.value || 'all'];
  if (page) return `范围共 ${group.current.toLocaleString('zh-CN')}只 · 净值可用 ${page.count.toLocaleString('zh-CN')}只 · 筛选后 ${visible.length.toLocaleString('zh-CN')}只`;

  const scope = categoryFunds();
  const subtype = filter.value;
  const available = scope.filter(fund => (subtype === 'all' || fund.internal_category === subtype) && matchesNavDate(fund));
  if (isHistoricalDate()) {
    const cache = historicalNavCache.get(navDateScope) || {};
    const unknownInception = available.filter(fund => !fund.inception_date).length;
    const loaded = available.filter(fund => cache[fund.code]?.actualDate && !cache[fund.code]?.error).length;
    const pending = available.filter(fund => !Object.hasOwn(cache, fund.code)).length;
    const failed = available.filter(fund => cache[fund.code]?.error).length;
    const unavailable = available.length - loaded - pending - failed;
    return `范围共 ${scope.length.toLocaleString('zh-CN')}只 · 按成立日可纳入 ${available.length - unknownInception}只${unknownInception ? `，成立日未知 ${unknownInception}只` : ''} · 历史净值已载入有效 ${loaded}只 / 待载入 ${pending}只 / 无有效值 ${unavailable}只 / 加载失败 ${failed}只 · 当前候选 ${visible.length.toLocaleString('zh-CN')}只`;
  }
  return `范围共 ${scope.length.toLocaleString('zh-CN')}只 · 净值可用 ${available.length.toLocaleString('zh-CN')}只 · 筛选后 ${visible.length.toLocaleString('zh-CN')}只`;
}

let categoryScopeCache;

function categoryFunds() {
  const lifecycle = window.FUND_LIFECYCLE_DATA;
  if (categoryScopeCache?.funds !== funds || categoryScopeCache.lifecycle !== lifecycle) {
    categoryScopeCache = {funds, lifecycle, current: new Map(), history: new Map()};
  }
  const current = lifecyclePoolScope !== 'history';
  const scope = current ? categoryScopeCache.current : categoryScopeCache.history;
  if (!scope.has('all')) scope.set('all', current ? funds.filter(FundLifecycle.currentEligible) : funds);
  if (!scope.has(activeCategory)) scope.set(activeCategory, scope.get('all').filter(fund => fund.category === activeCategory));
  return scope.get(activeCategory);
}

function searchableText(fund) {
  const lifecycle = FundLifecycle.data();
  if (searchLifecycleData !== lifecycle) {
    searchTextByCode.clear();
    searchAliasesByCode.clear();
    for (const alias of Object.keys(lifecycle.aliases)) {
      const code = FundLifecycle.canonicalCode(alias);
      if (!searchAliasesByCode.has(code)) searchAliasesByCode.set(code, []);
      searchAliasesByCode.get(code).push(alias);
    }
    searchLifecycleData = lifecycle;
  }
  if (searchTextByCode.has(fund.code)) return searchTextByCode.get(fund.code);
  const value = [
    fund.name,
    FundResearch.portfolioName?.(fund) || fund.name,
    FundResearch.shareSearchText?.(fund) || '',
    fund.code,
    ...(searchAliasesByCode.get(fund.code) || []),
    displayCategoryLabel(fund),
    fund.subtype,
    fund.broad_type,
    fund.fund_company,
    fund.benchmark,
    ...(fund.manager || []),
  ].join(" ").toLowerCase();
  searchTextByCode.set(fund.code, value);
  return value;
}

function legacyAnalysis(fund) {
  return analysisFunds[fund.code] || null;
}

function topWeight(weights, excludeMarketBuckets = false) {
  const entries = Object.entries(weights || {})
    .filter(([name, value]) => Number(value) > 0 && (!excludeMarketBuckets || !["港股", "未映射", "UNKNOWN"].includes(name)))
    .sort((left, right) => Number(right[1]) - Number(left[1]));
  if (!entries.length) return null;
  return `${entries[0][0].replace("(中信)", "")} ${formatPercent(entries[0][1])}`;
}

function classificationSummary(fund) {
  if (fund.asset?.stock_weight === 0 && fund.asset?.report_date) return {sector:'无股票持仓 / 不适用', industry:'无股票持仓 / 不适用', date:fund.asset.report_date};
  const fullMarket = window.FUND_STOCK_CLASSIFICATION?.funds?.[fund.code]
    || window.FUND_STOCK_CLASSIFICATION_SUMMARY?.funds?.[fund.code];
  if (fullMarket) {
    if (!fullMarket.report_date) return {sector:'暂无完整披露', industry:'暂无完整披露', date:null};
    return {
      sector: topWeight(fullMarket.sector_weights) || "未映射",
      industry: topWeight(fullMarket.industry_weights?.[classificationRankState.industryLevel], true) || "暂无A股行业数据",
      date: fullMarket.report_date,
    };
  }
  const analysis = legacyAnalysis(fund);
  const classification = analysis?.home_classification || {};
  const level1 = topWeight(classification.industry_weights?.[classificationRankState.industryLevel]);
  const sector = topWeight(classification.sector_weights);
  const unavailable = !validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)
    && !validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION_SUMMARY);
  const loadingNote = classificationSummaryError ? "摘要未载入" : "摘要加载中";
  return {
    sector: sector || (unavailable ? `板块${loadingNote}` : "暂无板块映射"),
    industry: level1 || (unavailable ? `行业${loadingNote}` : "暂无行业映射"),
    date: classification.report_date || null,
  };
}

function classificationWeights(fund, level) {
  const fullMarket = window.FUND_STOCK_CLASSIFICATION?.funds?.[fund.code]
    || window.FUND_STOCK_CLASSIFICATION_SUMMARY?.funds?.[fund.code];
  if (fullMarket) return level === "sector" ? fullMarket.sector_weights || {} : fullMarket.industry_weights?.[level] || {};
  const classification = legacyAnalysis(fund)?.home_classification || {};
  return level === "sector" ? classification.sector_weights || {} : classification.industry_weights?.[level] || {};
}

function selectedClassificationWeight(fund, level = classificationRankState.level, name = classificationRankState.name) {
  if (!name) return null;
  const raw = classificationWeights(fund, level)?.[name];
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function classificationNames(level) {
  if (!validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) return [];
  if (!Object.prototype.hasOwnProperty.call(classificationNameCache, level)) {
    classificationNameCache[level] = [...new Set(
      funds
        .filter((fund) => fund.category === "active-equity")
        .flatMap((fund) => Object.keys(classificationWeights(fund, level)).filter(name => level === "sector" || name !== "港股")),
    )].sort((left, right) => left.localeCompare(right, "zh-CN"));
  }
  return classificationNameCache[level];
}

function fundSizeHeader() {
  const options = FUND_SIZE_FILTERS.map(([value, label]) => `<option value="${value}"${value === fundSizeFilterState ? " selected" : ""}>${label}</option>`).join("");
  return `<th class="table-filter-heading size-filter-heading"><span>合计规模</span><select id="fund-size-filter" class="table-header-select" aria-label="筛选合计规模">${options}</select></th>`;
}

function classificationDirectionButton(level) {
  const active = classificationRankState.level === level && Boolean(classificationRankState.name);
  const label = classificationRankState.direction === "desc" ? "高→低" : "低→高";
  return `<button type="button" class="table-filter-direction" data-classification-direction-level="${level}" aria-label="权重${label}，点击切换排序方向" title="权重${label}，点击切换方向"${active ? "" : " disabled"}>${active ? (classificationRankState.direction === 'desc' ? '↓' : '↑') : '↕'}</button>`;
}

function classificationHeader(kind) {
  if (!validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) {
    const label = kind === "sector" ? "板块权重" : "行业权重";
    const loading = Boolean(stockClassificationPromise);
    const action = loading ? "正在载入…" : stockClassificationError ? "重试载入排序" : "载入权重排序";
    const note = stockClassificationError ? `<small>${escapeHtml(stockClassificationError.message)}</small>` : "";
    return `<th class="table-filter-heading"><span>${label}</span><button type="button" class="table-header-select" data-load-classification${loading ? " disabled" : ""}>${action}</button>${note}</th>`;
  }
  if (kind === "sector") {
    const selectedName = classificationRankState.level === "sector" ? classificationRankState.name : "";
    const names = classificationNames("sector");
    const options = `<option value="">全部板块</option>${names.map((name) => `<option value="${escapeHtml(name)}"${name === selectedName ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}`;
    return `<th class="table-filter-heading sector-filter-heading${selectedName ? " is-active" : ""}"><span>板块权重</span><div class="table-header-filter-row"><select id="header-sector-name" class="table-header-select" aria-label="选择板块，按权重排序">${options}</select>${classificationDirectionButton("sector")}</div></th>`;
  }
  const industryLevel = classificationRankState.industryLevel;
  const selectedName = classificationRankState.level === industryLevel ? classificationRankState.name : "";
  const options = `<option value="">全部行业</option>${classificationNames(industryLevel).map((name) => `<option value="${escapeHtml(name)}"${name === selectedName ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}`;
  return `<th class="table-filter-heading industry-filter-heading${selectedName ? " is-active" : ""}"><span>行业权重</span><div class="table-header-filter-row"><select id="header-industry-level" class="table-header-select table-header-level-select" aria-label="选择行业层级"><option value="level1"${industryLevel === "level1" ? " selected" : ""}>中信一级</option><option value="level2"${industryLevel === "level2" ? " selected" : ""}>中信二级</option><option value="level3"${industryLevel === "level3" ? " selected" : ""}>中信三级</option></select><select id="header-industry-name" class="table-header-select table-header-name-select" aria-label="选择行业，按权重排序">${options}</select>${classificationDirectionButton(industryLevel)}</div></th>`;
}

function activeEquityProfile(fund) {
  return window.FUND_ACTIVE_EQUITY_PROFILES?.funds?.[fund.code] || null;
}

function matchesActiveEquityProfile(fund) {
  if (activeCategory !== "active-equity" || activeEquityProfileFilter === "all") return true;
  if (!validHomepageFundMap(window.FUND_ACTIVE_EQUITY_PROFILES)) return false;
  const profile = activeEquityProfile(fund);
  if (activeEquityProfileFilter === "status:cold_start") return !profile || profile.status === "cold_start";
  if (!profile) return false;
  const [dimension, label] = activeEquityProfileFilter.split(":");
  const keys = { turnover: "turnover_activity", concentration: "concentration", persistence: "holding_persistence", industry: "industry_stability" };
  return profile.groups?.[keys[dimension]] === label;
}

function matchedShareAlias(fund, keyword = search.value.trim()) {
  if (!keyword || ReviewCore.matches([fund.name,fund.code].join(' '),keyword)) return null;
  return (FundResearch.shareInfo?.(fund)?.aliases || []).find(a => a.code!==fund.code && ReviewCore.matches([a.code,a.name,a.full_name,a.share_class ? a.full_name+a.share_class : ''].join(' '),keyword)) || null;
}

function shareAliasNotice(fund, keyword) {
  const alias=matchedShareAlias(fund, keyword);
  if (!alias) return '';
  const representative=FundResearch.shareInfo?.(fund)?.representative_class;
  return `<small class="share-match-note">匹配${escapeHtml(alias.share_class ? alias.share_class+'份额' : alias.name)}（${escapeHtml(alias.code)}） · 研究代表${escapeHtml(representative ? representative+'份额' : fund.name)}</small>`;
}

function fundHref(fund, keyword) {
  const alias=matchedShareAlias(fund, keyword);
  return `fund.html?code=${encodeURIComponent(fund.code)}&id=${encodeURIComponent(fund.code.split(".")[0])}${alias ? '&share='+encodeURIComponent(alias.code) : ''}&list=${encodeURIComponent(window.location.search)}`;
}

function hasFullReturnPeriod(fund, key) {
  const months = {"1m":1,"3m":3,"6m":6,"1y":12,"3y":36,"5y":60}[key];
  if (!months) return true;
  const latest = performanceFor(fund)?.latest_date;
  return FundLifecycle.windowValidity(fund.inception_date, latest, months, fund.inception_date).complete;
}

function performanceMetric(fund, key, metric) {
  if(key === "tenure")return viewMetric(fund)?.tenure?.[metric === "return" ? "return" : "drawdown"];
  if (!hasFullReturnPeriod(fund, key)) return null;
  return performanceFor(fund)?.[metric === "return" ? "returns" : "drawdowns"]?.[key];
}

function relativeMetrics(fund) {
  if (isHistoricalDate()) return historicalMetric(fund)?.relative_metrics || {};
  return window.INDEX_ENHANCED_METRICS?.funds?.[fund.code] || fund.relative_metrics || {};
}

function periodCell(fund, key, relative = false) {
  if (isHistoricalDate() && !historicalMetric(fund)) return '<td class="period-cell pending-cell"><strong>—</strong><small>正在读取历史净值</small></td>';
  if(key === "tenure"){const t=viewMetric(fund)?.tenure;return `<td class="period-cell"><strong class="${returnClass(t?.return)}">${formatPercent(t?.return,1,true)}</strong><small class="${returnClass(t?.drawdown, 2, {preserveSmall:true})}">回撤 ${formatPercent(t?.drawdown, 2, false, {preserveSmall:true})}</small><small>${escapeHtml(t?.start? t.start+"起" : t?.reason || "任职日期待加载")}</small>${t?.reason?`<small>${escapeHtml(t.reason)}</small>`:""}</td>`;}
  if (!hasFullReturnPeriod(fund, key)) return `<td class="period-cell pending-cell"><strong>—</strong><small>${FundLifecycle.windowValidity(fund.inception_date, performanceFor(fund)?.latest_date, {"1m":1,"3m":3,"6m":6,"1y":12,"3y":36,"5y":60}[key], fund.inception_date).label}</small></td>`;
  if (relative) {
    const relativeData = relativeMetrics(fund);
    const value = relativeData?.excess_returns?.[key];
    const drawdown = relativeData?.excess_drawdowns?.[key];
    if (!FundResearch.finite(value)) {
      return '<td class="period-cell pending-cell"><strong>待计算</strong><small>基准行情缺失</small></td>';
    }
    return `<td class="period-cell"><strong class="${returnClass(value)}">${formatPercent(value, 1, true)}</strong><small class="${returnClass(drawdown, 2, {preserveSmall:true})}">超额回撤 ${formatPercent(drawdown, 2, false, {preserveSmall:true})}</small></td>`;
  }
  const value = performanceMetric(fund, key, "return");
  const drawdown = performanceMetric(fund, key, "drawdown");
  return `<td class="period-cell"><strong class="${returnClass(value)}">${formatPercent(value, 1, true)}</strong><small class="${returnClass(drawdown, 2, {preserveSmall:true})}">回撤 ${formatPercent(drawdown, 2, false, {preserveSmall:true})}</small></td>`;
}

function bondStructureCell(asset, showLeading = false) {
  const structure=asset?.bond_structure||{};
  const entries=[['国债','government'],['金融债','financial'],['企业债','corporate'],['转债','convertible'],['资产支持证券','abs'],['其他债券','other']].filter(([,key])=>FundResearch.finite(structure[key]));
  if(!entries.length)return '暂无券种披露';
  entries.sort((a,b)=>structure[b[1]]-structure[a[1]]);
  const weights = entries.map(([label,key])=>`${label} ${formatPercent(structure[key])}`);
  if (!showLeading) return weights.join('<br>');
  const leading = structure[entries[0][1]] > 0 ? weights[0] : '已披露券种均无正权重';
  return `<strong class="mobile-bond-leading">${leading}</strong><span class="all-bond-weights">${weights.join('<br>')}</span>`;
}

function commonCells(fund) {
  return `
    <td class="fund-name-cell"><a href="${fundHref(fund)}"><strong>${escapeHtml(FundResearch.portfolioName?.(fund) || fund.name)}</strong>${FundLifecycle.badge(fund)}<small title="${escapeHtml(fund.name)}">${escapeHtml(fund.subtype)} · 净值及收益：${escapeHtml(FundResearch.representativeShare?.(fund) || fund.code)}</small>${shareAliasNotice(fund)}</a></td>
    <td><strong>${escapeHtml((fund.manager || []).join("、") || "—")}</strong><small>${escapeHtml(fund.fund_company || "")}</small></td>
    <td>${escapeHtml(fund.inception_date || "—")}</td>
    <td><strong>${formatMoney(fund.asset?.net_asset)}</strong><small>${escapeHtml(fund.asset?.report_date || "无配置披露")}</small></td>
    <td class="benchmark-cell">${escapeHtml(fund.benchmark || "—")}</td>`;
}

function activeEquityOverviewCells(fund) {
  const managers = (fund.manager || []).join('、') || '暂无经理信息';
  const name = classificationRankState.name;
  const weight = name ? selectedClassificationWeight(fund) : null;
  const selected = name ? `<small class="equity-selected-weight">所选权重 · ${escapeHtml(name)} ${weight === null ? '未披露' : formatPercent(weight)}</small>` : '';
  return `<td class="fund-name-cell equity-overview-cell">
    <a href="${fundHref(fund)}"><strong>${escapeHtml(FundResearch.portfolioName?.(fund) || fund.name)}</strong>${FundLifecycle.badge(fund)}<small title="${escapeHtml(fund.name)} · 净值与收益按下列份额计算">${escapeHtml(fund.subtype)} · ${escapeHtml(FundResearch.representativeShare?.(fund) || fund.code)}</small>${shareAliasNotice(fund)}</a>
    ${managerDates(fund)}
    <details class="fund-row-details"><summary>资料与基准</summary><dl>
      <dt>基金名称</dt><dd>${escapeHtml(FundResearch.portfolioName?.(fund) || fund.name)}</dd>
      <dt>基金经理</dt><dd>${escapeHtml(managers)}</dd>
      <dt>基金公司</dt><dd>${escapeHtml(fund.fund_company || '—')}</dd>
      <dt>成立日期</dt><dd>${escapeHtml(fund.inception_date || '—')}</dd>
      <dt>业绩基准</dt><dd>${escapeHtml(fund.benchmark || '—')}</dd>
      <dt>净值截至</dt><dd>${escapeHtml(performanceFor(fund)?.latest_date || '—')}</dd>
    </dl></details>
  </td><td class="equity-industry-cell">${selected}${IndustryBars.placeholder(fund)}</td>
  <td><strong>${formatMoney(fund.asset?.net_asset)}</strong><small>${escapeHtml(fund.asset?.report_date || '无配置披露')}</small></td>`;
}

function equityPeriodHeader(key, label) {
  return `<th class="sortable-period-heading"><span>${label}</span><div class="metric-sort-controls"><button type="button" data-sort-key="${key}" data-sort-metric="return" aria-label="${label}收益排序">收益 ↕</button><button type="button" data-sort-key="${key}" data-sort-metric="drawdown" aria-label="${label}回撤排序">回撤 ↕</button></div></th>`;
}

function allFundOverviewCell(fund) {
  return `
    <td class="fund-name-cell all-fund-overview-cell">
      <a href="${fundHref(fund)}"><strong>${escapeHtml(FundResearch.portfolioName?.(fund) || fund.name)}</strong>${FundLifecycle.badge(fund)}<small title="${escapeHtml(fund.name)}">${escapeHtml(fund.subtype)} · 净值及收益：${escapeHtml(FundResearch.representativeShare?.(fund) || fund.code)}</small>${shareAliasNotice(fund)}</a>
      <div class="all-fund-overview-meta">
        <span><b>基金经理</b>${escapeHtml((fund.manager || []).join("、") || "—")}</span>
        <span><b>成立时间</b>${escapeHtml(fund.inception_date || "—")}</span>
        <span><b>基金公司</b>${escapeHtml(fund.fund_company || "—")}</span>
      </div>
    </td>`;
}

function coreMetric(label, value, note = "") {
  return `<span><small>${escapeHtml(label)}</small><strong>${value}</strong>${note ? `<em>${escapeHtml(note)}</em>` : ""}</span>`;
}

function leverageText(asset) {
  return asset?.leverage !== null && asset?.leverage !== undefined && FundResearch.finite(asset.leverage) ? `${Number(asset.leverage).toFixed(2)}x` : "—";
}

function leverageNote(asset, fallback = "") {
  if (asset?.leverage_status === "extreme_reconciled") {
    return `${fallback ? `${fallback} · ` : ""}特殊报告期`;
  }
  return fallback;
}

function durationPresentation(fund) {
  const value = fund.duration?.value, rawDate = fund.duration?.report_date;
  const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(+date) && date.toISOString().slice(0,10) === value;
  };
  const date = validDate(rawDate) ? rawDate : null;
  if (value === null || value === undefined || value === '' || !FundResearch.finite(value)) {
    return {text:'—', note:date ? `久期暂缺 · 截至 ${date}` : '久期暂缺', state:'missing', applicablePeriod:null};
  }
  const text = `${Number(value).toFixed(2)}年`;
  const status = FundLifecycle.status(fund).state;
  if (['liquidating','terminated','merged_out','share_closed'].includes(status)) {
    return {text:`${text} · 历史久期`, note:`已退出当前池 · ${date ? `截至 ${date}` : '截止日不详'}`, state:'exited', applicablePeriod:null};
  }
  const report = fund.asset?.report_date;
  let applicablePeriod = null;
  if (validDate(report)) {
    const year = Number(report.slice(0,4));
    applicablePeriod = report >= `${year}-12-31` ? `${year}-12-31`
      : report >= `${year}-06-30` ? `${year}-06-30` : `${year - 1}-12-31`;
  }
  if (!date || !applicablePeriod) {
    return {text:`${text} · 历史久期`, note:`${date ? `截至 ${date}` : '截止日不详'} · 近期有效性待核`, state:'unknown', applicablePeriod};
  }
  if (date < applicablePeriod) {
    return {text:`${text} · 历史久期`, note:`截至 ${date} · 近期估计暂缺`, state:'historical', applicablePeriod};
  }
  return {text, note:`截至 ${date}`, state:'current', applicablePeriod};
}

function durationCellContent(fund) {
  const value = durationPresentation(fund);
  return `<strong>${escapeHtml(value.text)}</strong><small>${escapeHtml(value.note)}</small>`;
}

function allFundCoreCell(fund) {
  const duration = durationPresentation(fund);
  const assetDate = fund.asset?.report_date || "";
  if (fund.category === "active-equity") {
    const classification = classificationSummary(fund);
    return `${coreMetric("股票仓位", formatPercent(fund.asset?.stock_weight), assetDate)}${coreMetric("完整持仓板块", escapeHtml(classification.sector), classification.date || "")}${IndustryBars.placeholder(fund)}`;
  }
  if (fund.category === "index-enhanced") {
    const metrics = relativeMetrics(fund);
    return `${coreMetric("跟踪指数", escapeHtml(fund.tracking_index || "—"))}${coreMetric("跟踪误差", formatPercent(metrics.tracking_error), "近1年")}${coreMetric("信息比率", FundResearch.finite(metrics.information_ratio) ? Number(metrics.information_ratio).toFixed(2) : "—")}`;
  }
  if (fund.category === "pure-bond") {
    return `${coreMetric("杠杆", leverageText(fund.asset), leverageNote(fund.asset, assetDate))}${coreMetric("久期", escapeHtml(duration.text), duration.note)}${coreMetric("券种结构", bondStructureCell(fund.asset))}`;
  }
  if (fund.category === "hybrid-bond") {
    return `${coreMetric("杠杆 / 久期", `${FundResearch.finite(fund.asset?.leverage) ? `${Number(fund.asset.leverage).toFixed(2)}x` : "—"} / ${escapeHtml(duration.text)}`, duration.note)}${coreMetric("股票 / 转债仓位", `${formatPercent(fund.asset?.stock_weight)} / ${formatPercent(fund.asset?.convertible_bond_weight)}`, assetDate)}${coreMetric("券种结构", bondStructureCell(fund.asset))}${fund.asset?.stock_weight === 0 ? "" : IndustryBars.placeholder(fund)}`;
  }
  const classification = classificationSummary(fund);
  return `${coreMetric("转债仓位", formatPercent(fund.asset?.convertible_bond_weight), assetDate)}${coreMetric("股票仓位", formatPercent(fund.asset?.stock_weight))}${IndustryBars.placeholder(fund)}`;
}

function fundRow(fund) {
  if (listView !== 'complete') return decisionFundRow(fund);
  const periods = visiblePeriods();
  const annual = performanceFor(fund)?.calendar?.[(performanceFor(fund)?.latest_date || chosenNavDate()).slice(0, 4)];
  if (activeCategory === "all") {
    return `<tr data-fund-code="${escapeHtml(fund.code)}">${allFundOverviewCell(fund)}
      <td><strong>${formatMoney(fund.asset?.net_asset)}</strong><small>${escapeHtml(fund.asset?.report_date || "无配置披露")}</small></td>
      ${periods.map(([key]) => periodCell(fund, key)).join("")}
      <td class="period-cell"><strong class="${returnClass(annual?.return)}">${formatPercent(annual?.return, 1, true)}</strong><small class="${returnClass(annual?.drawdown, 2, {preserveSmall:true})}">年度回撤 ${formatPercent(annual?.drawdown, 2, false, {preserveSmall:true})}</small></td>
      <td><strong>${escapeHtml(displayCategoryLabel(fund))}</strong><small>${escapeHtml(fund.subtype)}</small></td>
      <td class="all-fund-core-cell"><div class="all-fund-core-grid">${allFundCoreCell(fund)}</div></td>
      <td class="benchmark-cell">${escapeHtml(fund.benchmark || "—")}</td>
      <td><strong>${performanceFor(fund)?.latest_date || "—"}</strong><small>净值截止日</small></td></tr>`;
  }
  const relative = activeCategory === "index-enhanced";
  let extras = "";
  if (activeCategory === "active-equity") {
    const metric = viewMetric(fund);
    const rank = Number.isFinite(metric?.return_top_pct) ? `同类前${Math.ceil(metric.return_top_pct * 100)}%` : '样本不足';
    extras = `<td class="equity-risk-cell"><strong>${formatPercent(metric?.current_drawdown, 2, false, {preserveSmall:true})}</strong><small>近1年收益 · ${rank}</small></td>
      <td class="equity-stock-cell"><strong>${formatPercent(fund.asset?.stock_weight)}</strong><small>${escapeHtml(fund.asset?.report_date || "—")}</small></td>`;
  } else if (activeCategory === "index-enhanced") {
    extras = `
      <td><strong>${escapeHtml(fund.tracking_index || "—")}</strong><small>跟踪指数</small></td>
      <td><strong>${formatPercent(relativeMetrics(fund).tracking_error)}</strong><small>近1年日频</small></td>
      <td><strong>${FundResearch.finite(relativeMetrics(fund).information_ratio) ? Number(relativeMetrics(fund).information_ratio).toFixed(2) : "—"}</strong></td>`;
  } else if (activeCategory === "pure-bond") {
    extras = `
      <td title="${escapeHtml(fund.asset?.leverage_note || "总资产/净资产")}"><strong>${leverageText(fund.asset)}</strong><small>${escapeHtml(leverageNote(fund.asset, fund.asset?.report_date || ""))}</small></td>
      <td>${durationCellContent(fund)}</td>
      <td class="bond-structure-cell">${bondStructureCell(fund.asset)}</td>`;
  } else if (activeCategory === "hybrid-bond") {
    const classification = classificationSummary(fund);
    extras = `
      <td title="${escapeHtml(fund.asset?.leverage_note || "总资产/净资产")}"><strong>${leverageText(fund.asset)}</strong>${fund.asset?.leverage_status === "extreme_reconciled" ? "<small>特殊报告期</small>" : ""}</td>
      <td>${durationCellContent(fund)}</td>
      <td class="bond-structure-cell">${bondStructureCell(fund.asset)}</td>
      <td><strong>${formatPercent(fund.asset?.stock_weight)}</strong></td>
      <td><strong>${formatPercent(fund.asset?.convertible_bond_weight)}</strong></td>
      <td><strong>${escapeHtml(classification.sector)}</strong><small>${escapeHtml(classification.date || "完整持仓")}</small></td>
      <td>${IndustryBars.placeholder(fund)}</td>`;
  } else if (activeCategory === "convertible-bond") {
    const classification = classificationSummary(fund);
    extras = `
      <td><strong>${formatPercent(fund.asset?.convertible_bond_weight)}</strong><small>转债仓位</small></td>
      <td><strong>${formatPercent(fund.asset?.stock_weight)}</strong><small>股票仓位</small></td>
      <td title="${escapeHtml(fund.asset?.leverage_note || "总资产/净资产")}"><strong>${leverageText(fund.asset)}</strong>${fund.asset?.leverage_status === "extreme_reconciled" ? "<small>特殊报告期</small>" : ""}</td>
      <td><strong>${escapeHtml(classification.sector)}</strong><small>${escapeHtml(classification.date || "完整持仓")}</small></td>
      <td>${IndustryBars.placeholder(fund)}</td>`;
  } else {
    extras = `<td><strong>${escapeHtml(displayCategoryLabel(fund))}</strong><small>${escapeHtml(fund.subtype)}</small></td><td><strong>${performanceFor(fund)?.latest_date || "—"}</strong></td>`;
  }
  return `<tr data-fund-code="${escapeHtml(fund.code)}">${activeCategory === 'active-equity' ? activeEquityOverviewCells(fund) : commonCells(fund)}${periods.map(([key]) => periodCell(fund, key, relative)).join("")}<td class="period-cell"><strong class="${returnClass(annual?.return)}">${formatPercent(annual?.return, 1, true)}</strong><small class="${returnClass(annual?.drawdown, 2, {preserveSmall:true})}">年度回撤 ${formatPercent(annual?.drawdown, 2, false, {preserveSmall:true})}</small></td>${extras}</tr>`;
}

function extraHeaders() {
  if (activeCategory === "active-equity") return `<th class="equity-stock-heading">股票仓位</th>`;
  if (activeCategory === "index-enhanced") return "<th>跟踪指数</th><th>跟踪误差</th><th>信息比率</th>";
  if (activeCategory === "pure-bond") return "<th>杠杆</th><th>久期</th><th>券种结构</th>";
  if (activeCategory === "hybrid-bond") return "<th>杠杆</th><th>久期</th><th>券种结构</th><th>股票仓位</th><th>转债仓位</th><th>板块权重</th><th>行业权重</th>";
  if (activeCategory === "convertible-bond") return "<th>转债仓位</th><th>股票仓位</th><th>杠杆</th><th>板块权重</th><th>行业权重</th>";
  return "<th>基金分类</th><th>净值日期</th>";
}

function renderListHead() {
  listHead.closest("table").querySelector("colgroup[data-complete-widths]")?.remove();
  renderClassificationSummaryStatus();
  document.body.dataset.listView = listView;
  listHead.closest('table').classList.toggle('active-equity-mode', activeCategory === 'active-equity' && listView === 'complete');
  if (listView !== 'complete') {
    listHead.closest('table').classList.remove('all-fund-mode');
    listHead.innerHTML = `<tr><th>基金 / 经理</th>${decisionColumns().map(([key, label, metric]) => key==='industry' && activeCategory==='active-equity' ? classificationHeader('industry') : `<th data-column-key="${key}">${metric ? `<button data-sort-key="${key}" data-sort-metric="${metric}">${label} ↕</button>` : label}</th>`).join('')}</tr>`;
    return;
  }
  const periods = visiblePeriods();
  const relative = activeCategory === "index-enhanced";
  const table = listHead.closest("table");
  table?.classList.toggle("all-fund-mode", activeCategory === "all");
  if (activeCategory === 'active-equity') {
    // Budget for two lines (return and drawdown), the longer annual label and the year rank.
    const widths = [240, 300, 108, ...periods.map(([key]) => key === 'tenure' ? 120 : 112), 136, 164, 100];
    const columns = document.createElement('colgroup');
    columns.dataset.completeWidths = 'true';
    columns.innerHTML = widths.map(width=>`<col style="width:${width}px">`).join('');
    table.prepend(columns);
    table.style.setProperty('--complete-table-width',`${widths.reduce((sum,width)=>sum+width,0)}px`);
    listHead.innerHTML = `<tr><th>基金 / 经理</th><th class="table-filter-heading equity-industry-heading${classificationRankState.name ? ' is-active' : ''}"><span>行业权重</span><button type="button" class="equity-sort-link" data-open-weight-sort>按权重排序</button></th>${fundSizeHeader()}${periods.map(([key, label]) => equityPeriodHeader(key, label)).join('')}${equityPeriodHeader('ytd', '今年以来')}<th>当前回撤<small>近1年收益排名</small></th>${extraHeaders()}</tr>`;
    return;
  }
  if (activeCategory === "all") {
    // Complete metrics have a wider composition cell than the compact list.
    const widths = [280, 140, ...periods.map(() => 135), 135, 120, 320, 310, 120];
    const columns = document.createElement('colgroup');
    columns.dataset.completeWidths = 'true';
    columns.innerHTML = widths.map(width => `<col style="width:${width}px">`).join('');
    table.prepend(columns);
    table.style.setProperty('--complete-table-width', `${widths.reduce((sum, width) => sum + width, 0)}px`);
    listHead.innerHTML = `<tr><th>基金概况</th>${fundSizeHeader()}${periods.map(([key, label]) => `<th class="sortable-period-heading"><button data-sort-key="${key}" data-sort-metric="return">${label} ↕</button></th>`).join("")}<th class="sortable-period-heading"><button data-sort-key="ytd" data-sort-metric="return">今年以来 ↕</button></th><th>基金分类</th><th>分类核心指标</th><th>业绩比较基准</th><th>净值日期</th></tr>`;
    return;
  }
  listHead.innerHTML = `<tr><th>基金名称</th><th>基金经理</th><th>成立时间</th>${fundSizeHeader()}<th>业绩比较基准</th>${periods.map(([key, label]) => equityPeriodHeader(key, relative ? label + "超额" : label)).join("")}${equityPeriodHeader("ytd", relative ? "今年以来超额" : "今年以来")}${extraHeaders()}</tr>`;
}

function filteredFunds(candidates = categoryFunds()) {
  const keyword = search.value.trim().toLowerCase();
  const subtype = filter.value;
  const cutoff = ageFilter !== 'all' && chosenNavDate() ? new Date(chosenNavDate()) : null;
  const thresholds = {};
  const visible = candidates.filter(fund => {
    if (!matchesNavDate(fund) || (subtype !== 'all' && fund.internal_category !== subtype)
        || !matchesFundSize(fund) || !matchesActiveEquityProfile(fund)) return false;
    if (keyword && !ReviewCore.matches(searchableText(fund), keyword)) return false;
    if (ageFilter !== 'all') {
      const years = cutoff && fund.inception_date ? (cutoff - new Date(fund.inception_date)) / (365.25 * 86400000) : null;
      if (years === null || !(years >= Number(ageFilter))) return false;
    }
    if (dataFilter !== 'all') {
      const summary = decisionSummary(fund);
      if (dataFilter === 'summary' ? !summary : !(fund.asset?.report_date && summary?.full_date && summary.full_date >= fund.asset.report_date)) return false;
    }
    return matchesJointPerformance(fund, thresholds);
  });
  const classificationSort = activeCategory === 'active-equity' && classificationRankState.name;
  if (!classificationSort && (!sortState.key || isHistoricalDate() && navSortKey() && !historicalSortReady(visible))) return visible;

  // Compute each fund's metric once, including its period-coverage check.
  const sortValue = fund => {
    if (classificationSort) return selectedClassificationWeight(fund);
    if (sortState.metric === 'decision') return decisionSortValue(fund, sortState.key);
    if (activeCategory === 'index-enhanced') {
      return relativeMetrics(fund)[sortState.metric === 'drawdown' ? 'excess_drawdowns' : 'excess_returns']?.[sortState.key];
    }
    return performanceMetric(fund, sortState.key, sortState.metric);
  };
  const direction = (classificationSort ? classificationRankState.direction : sortState.direction) === 'asc' ? 1 : -1;
  return visible.map(fund => {
    const value = sortValue(fund);
    return {fund, value: FundResearch.finite(value) ? Number(value) : null};
  }).sort((left, right) => {
    if (left.value === null) return right.value === null ? 0 : 1;
    if (right.value === null) return -1;
    return (left.value - right.value) * direction;
  }).map(item => item.fund);
}

function updateClassificationRankControl(resetName = false) {
  if (resetName) classificationRankState.name = "";
  if (activeCategory !== "active-equity" || !classificationRankState.name || !validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) return;
  if (!classificationNames(classificationRankState.level).includes(classificationRankState.name)) classificationRankState.name = "";
}

function renderPagination(total) {
  if (!pagination) return;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  currentPage = Math.min(currentPage, pageCount);
  pagination.innerHTML = `
    <button data-page="prev" ${currentPage === 1 ? "disabled" : ""}>上一页</button>
    <form class="page-jump" data-page-jump data-page-count="${pageCount}" novalidate>
      <label>第 <input name="page" type="text" inputmode="numeric" autocomplete="off" maxlength="6" value="${currentPage}" aria-label="跳转页码" title="输入1至${pageCount}页，按回车跳转"> / ${pageCount} 页</label>
      <button type="submit">跳转</button>
    </form>
    <button data-page="next" ${currentPage === pageCount ? "disabled" : ""}>下一页</button>`;
  document.querySelector('#fund-pagination-top').innerHTML = pagination.innerHTML;
}

function mobileHeaderLabel(header) {
  const directSpan = [...header.children].find((child) => child.tagName === "SPAN");
  const source = directSpan || header.querySelector("button") || header;
  return String(source.textContent || "指标").replace(/[↕↑↓]/g, "").replace(/\s+/g, " ").trim();
}

function prepareMobileFundCards(mobile = true) {
  if (!mobile && !isHistoricalDate()) {
    bindFundComparisonSelection();
    IndustryBars.controls(activeCategory,Boolean(grid.querySelector?.('[data-industry-code]')));
    IndustryBars.hydrate(grid);
    return;
  }
  const headers = [...listHead.querySelectorAll("th")];
  headers.forEach((header) => header.classList.toggle("mobile-control-heading", Boolean(header.querySelector("button, select"))));
  const labels = headers.map(mobileHeaderLabel);
  const primaryLabels = listView !== 'complete' ? ['近1年', '当前回撤', '股票 / 转债', '主要行业', '规模变化', '仓位变化'] : listPeriodMode === "long"
    ? ["合计规模", "近1年", "近3年", "近5年"]
    : ["合计规模", "近1月", "近1年", "今年以来"];
  if (activeCategory === "active-equity" && listView === 'complete') primaryLabels.push("行业权重");
  const portfolioKeys = {
    'pure-bond': ['bond_structure', 'duration'],
    'active-equity': ['industry', 'exposure', 'concentration'],
    'hybrid-bond': ['exposure', 'concentration', 'duration'],
    'convertible-bond': ['exposure', 'concentration']
  };
  grid.querySelectorAll("tr[data-fund-code]").forEach((row) => {
    const cells = [...row.children];
    cells.forEach((cell, index) => {
      const label = labels[index] || labels.at(-1) || '指标';
      cell.dataset.mobileLabel = label;
      let primary = primaryLabels.some((name) => label.startsWith(name));
      if (listView === 'performance') primary = index === 1 || index === 2;
      if (listView === 'portfolio' && portfolioKeys[activeCategory]) {
        const key = cell.dataset.columnKey;
        primary = portfolioKeys[activeCategory].includes(key);
        if (key === 'concentration' && activeCategory !== 'active-equity') cell.dataset.mobileLabel = '杠杆';
      }
      cell.classList.toggle("mobile-secondary", index !== 0 && !primary);
    });
    const firstCell = cells[0];
    if (isHistoricalDate() && firstCell) { const item = historicalMetric(funds.find(fund => fund.code === row.dataset.fundCode)); firstCell.insertAdjacentHTML('beforeend', `<small class="historical-row-date">${item?.actualDate ? '实际净值日 '+escapeHtml(item.actualDate) : item?.error ? '历史净值读取失败' : '历史净值读取中…'}</small>`); }
    if (!firstCell || firstCell.querySelector(".mobile-card-toggle")) return;
    firstCell.insertAdjacentHTML(
      "beforeend",
      '<button type="button" class="mobile-card-toggle" aria-expanded="false" aria-label="展开更多指标">更多</button>',
    );
  });
  bindFundComparisonSelection();
  IndustryBars.controls(activeCategory,Boolean(grid.querySelector?.('[data-industry-code]')));
  IndustryBars.hydrate(grid);
}

function needsResearchSummary() {
  return listView !== 'complete' || dataFilter !== 'all' || sortState.metric === 'decision';
}

// Retry transient failures once, then leave an explicit manual retry to the user.
function loadHomepageScript(src, label, readPayload, {timeout = 30000, retry = true} = {}) {
  // Same stable URL as detail pages; keep server freshness/ETag validation.
  if (!src.includes('?')) src += '?v=history-v4';
  const attempt = (number) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.onload = script.onerror = null;
      script.remove();
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`${label}加载超时，请重试`)), timeout);
    script.src = number === 0 ? src : `${src}${src.includes('?') ? '&' : '?'}_retry=${Date.now()}`;
    script.onload = () => {
      try {
        const value = readPayload();
        finish(value ? null : new Error(`${label}未生成有效内容，请重试`), value);
      } catch (error) { finish(error); }
    };
    script.onerror = () => finish(new Error(`${label}加载失败，请检查网络后重试`));
    document.head.appendChild(script);
  });
  return retry ? attempt(0).catch(() => attempt(1)) : attempt(0);
}

function validHomepageFundMap(value) {
  return Boolean(value?.funds && typeof value.funds === 'object' && !Array.isArray(value.funds));
}

// The lightweight display summary must never delay the catalog or substitute
// for the complete weights required by a restored industry ranking.
function ensureClassificationSummary() {
  if (validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) return Promise.resolve(window.FUND_STOCK_CLASSIFICATION);
  if (validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION_SUMMARY)) return Promise.resolve(window.FUND_STOCK_CLASSIFICATION_SUMMARY);
  if (classificationSummaryPromise) return classificationSummaryPromise;
  classificationSummaryPromise = loadHomepageScript(
    'https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/stock_classification_summary.js', '板块/行业摘要',
    () => validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION_SUMMARY) ? window.FUND_STOCK_CLASSIFICATION_SUMMARY : null,
  ).catch((error) => {
    classificationSummaryPromise = null;
    throw error;
  });
  return classificationSummaryPromise;
}

function renderClassificationSummaryStatus() {
  const status = document.querySelector('#classification-summary-status');
  if (!status) return;
  const visible = listView === 'complete' && ['all', 'active-equity', 'hybrid-bond', 'convertible-bond'].includes(activeCategory);
  status.hidden = !visible || validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)
    || validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION_SUMMARY);
  if (status.hidden) { status.innerHTML = ''; return; }
  status.innerHTML = classificationSummaryError
    ? `板块/行业摘要暂不可用：${escapeHtml(classificationSummaryError.message)}。其他指标仍可查看。 <button type="button" id="retry-classification-summary">重试摘要</button>`
    : '板块/行业摘要正在后台加载；基金目录、搜索和收益指标可先使用。';
}

function requestClassificationSummary() {
  if (classificationSummaryPromise) return classificationSummaryPromise;
  classificationSummaryError = null;
  const loading = ensureClassificationSummary();
  renderClassificationSummaryStatus();
  const refresh = () => {
    renderClassificationSummaryStatus();
    // Use the current controls, not those captured before the request finished.
    if (['complete','portfolio'].includes(listView) && ['all', 'active-equity', 'hybrid-bond', 'convertible-bond'].includes(activeCategory)) renderFunds();
  };
  loading.then(refresh, (error) => {
    classificationSummaryError = error;
    refresh();
  });
  return loading;
}

function ensureResearchSummary() {
  const readPayload = () => {
    const value = window.FUND_RESEARCH_SUMMARY;
    if (value && value.catalog_generated_at !== catalog?.generated_at) {
      throw new Error('摘要与目录版本不一致，请稍后刷新页面');
    }
    return validHomepageFundMap(value) ? value : null;
  };
  if (validHomepageFundMap(window.FUND_RESEARCH_SUMMARY) && window.FUND_RESEARCH_SUMMARY.catalog_generated_at === catalog?.generated_at) return Promise.resolve(window.FUND_RESEARCH_SUMMARY);
  if (researchSummaryPromise) return researchSummaryPromise;
  researchSummaryPromise = loadHomepageScript(
    `https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/research_summary.js?v=${encodeURIComponent(catalog?.generated_at || '')}`,
    '研究摘要', readPayload,
  ).catch(error => { researchSummaryPromise = null; throw error; });
  return researchSummaryPromise;
}

let fullCatalogRequest = null;
let fullCatalogError = null;

function expandPerformanceCatalog() {
  const selected = filter.value;
  saveListQuery();
  resultCount.textContent = fullCatalogError ? '完整指标暂未载入' : '正在载入所选指标…';
  grid.innerHTML = fullCatalogError
    ? `<tr><td class="empty-state">${escapeHtml(fullCatalogError.message)} <button type="button" id="retry-full-catalog">重试完整指标</button></td></tr>`
    : '<tr><td class="empty-state">正在载入完整指标，已保留筛选条件。</td></tr>';
  listSearchCandidates = [];
  pagination.replaceChildren();
  document.querySelector('#fund-pagination-top')?.replaceChildren();
  if (fullCatalogRequest || fullCatalogError) return;
  fullCatalogRequest = window.HomePerformance.standard().then(full => {
    if (full.generated_at !== catalog.generated_at) throw Error('目录已换版，请刷新页面以读取同一批数据。');
    const subtype = filter.value || selected;
    const detailedFunds = full.funds.map(fund => BondCBFusion.adaptFund(fund)).filter(isVisibleWebsiteFund);
    catalog = full;
    funds = detailedFunds;
    searchTextByCode.clear();
    updateSubtypeFilter();
    if ([...filter.options].some(option => option.value === subtype)) filter.value = subtype;
    syncSubtypeButtons();
    updateListCopy();
    renderFunds();
    const activeInput = document.activeElement;
    if (activeInput?.matches('#fund-search, #header-fund-search') && activeInput.value.trim()) renderSuggestions(activeInput);
  }).catch(error => {
    fullCatalogError = error;
    renderFunds();
  }).finally(() => { fullCatalogRequest = null; });
}

let homeDirectoryRequest = null;
const codeRequests = new Map();
const unavailableCodes = new Set();
const pendingDigits = new WeakMap();

function waitForMoreDigits(input, resume) {
  const value = input.value.trim().normalize('NFKC');
  const prior = pendingDigits.get(input);
  if (prior?.value === value) return !prior.ready;
  if (prior) { clearTimeout(prior.timer); pendingDigits.delete(input); }
  if (document.activeElement !== input || !/^(?:\d{1,5}|\d{6}\.[os]?)$/i.test(value)) return false;
  const item = {value, ready:false};
  item.timer = setTimeout(() => {
    item.ready = true;
    if (input.value.trim().normalize('NFKC') === value && (input === search || document.activeElement === input)) resume();
  }, 650);
  pendingDigits.set(input,item);
  return true;
}

function requestCodePage(key, keyword) {
  const first = window.HomePerformance.first;
  const digits = window.HomePerformance.codeNumber(keyword);
  const id = first.generated_at + '/' + digits;
  if (codeRequests.has(id)) return;
  const relevant = () => catalog?.firstGroups && first.generated_at === catalog.generated_at &&
    (window.HomePerformance.codeNumber(search.value) === digits ||
      (document.activeElement?.id === 'header-fund-search' && window.HomePerformance.codeNumber(document.activeElement.value) === digits));
  const request = window.HomePerformance.codePage(key,first,loadHomepageScript,digits).then(page => {
    if (relevant()) adoptHomeDirectory(page);
  }).catch(error => {
    console.warn('代码检索转用完整目录：' + error.message);
    unavailableCodes.add(first.generated_at + '/' + key);
  }).finally(() => {
    codeRequests.delete(id);
    if (!relevant()) return;
    renderFunds(false);
    const input = document.activeElement;
    if (input?.matches('#fund-search, #header-fund-search') && input.value.trim()) renderSuggestions(input);
  });
  codeRequests.set(id,request);
}

function adoptHomeDirectory(payload) {
  const subtype = filter.value;
  catalog = window.HomePerformance.open(payload);
  funds = catalog.funds.map(fund => BondCBFusion.adaptFund(fund)).filter(isVisibleWebsiteFund);
  searchTextByCode.clear();
  updateSubtypeFilter();
  if ([...filter.options].some(option => option.value === subtype)) filter.value = subtype;
  syncSubtypeButtons();
  updateListCopy();
}

// An initial page contains exact, pre-ranked-in-catalog-order rows and full population counts.
// Only use it for the query that produced those rows. All other queries use the complete scope.
function firstPageForControls() {
  const group = catalog?.firstGroups?.[activeCategory];
  const page = group?.pages?.[filter.value || 'all'];
  if (!page || listView !== 'performance' || lifecyclePoolScope !== 'current' || navDateScope !== 'latest'
      || classificationRankState.name || activeEquityProfileFilter !== 'all' || dataFilter !== 'all'
      || (selectedComparisonCodes.size && [...selectedComparisonCodes].some(code=>!funds.some(f=>f.code===code)))) return null;
  if (search.value.trim()) {
    const key = window.HomePerformance.codeKey(search.value);
    if (!key || unavailableCodes.has(catalog.generated_at + '/' + key)) return null;
    const hits = catalog.exactMatches?.get(window.HomePerformance.codeNumber(search.value));
    if (hits) {
      const candidates = funds.filter(f=>hits.has(f.code) && (activeCategory==='all' || f.category===activeCategory) && FundLifecycle.currentEligible(f));
      return {page,group,matches:filteredFunds(candidates)};
    }
    if (!catalog.codeKeys?.has(key)) return {pendingCode:key};
    return {page,group,matches:filteredFunds()};
  }
  if (sortState.key || ageFilter !== 'all' || fundSizeFilterState !== 'all' || hasJointPerformanceFilters()) return null;
  if (currentPage > Math.max(1,Math.ceil(page.count / PAGE_SIZE)) || Math.min(currentPage * PAGE_SIZE, page.count) > page.codes.length) return null;
  return {page, group};
}

function showPendingDirectory() {
  saveListQuery();
  resultCount.textContent = '正在查找符合当前条件的基金…';
  grid.innerHTML = '<tr><td class="empty-state">正在查找基金，筛选条件已保留。</td></tr>';
  listSearchCandidates = [];
  pagination.replaceChildren();
  document.querySelector('#fund-pagination-top')?.replaceChildren();
}

// Decode the already hinted packet while the user fills the two fields. Keep the
// visible directory untouched until the normal version-checked render adopts it.
document.addEventListener('toggle', ({target}) => {
  if (!target.open || !target.classList?.contains('joint-filter-controls') || !catalog?.firstGroups ||
      listView !== 'performance' || jointFilterPeriod !== '1y' || isHistoricalDate() ||
      window.HomePerformance.codeKey(search.value)) return;
  window.HomePerformance.directory(activeCategory, catalog.generated_at, loadHomepageScript)
    .catch(error => console.warn('筛选目录预读失败，将在筛选时重试：' + error.message));
}, true);

function requestHomeScope(scope, headerSearch = false) {
  if (!headerSearch) showPendingDirectory();
  if (fullCatalogError || fullCatalogRequest) { expandPerformanceCatalog(); return; }
  if (homeDirectoryRequest?.scope === scope) return;
  const intent = {scope};
  homeDirectoryRequest = intent;
  const relevant = () => homeDirectoryRequest === intent && catalog?.homePerformance && !fullCatalogRequest && (scope === 'all' || activeCategory === scope);
  window.HomePerformance.directory(scope, catalog.generated_at, loadHomepageScript).then(payload => {
    if (!relevant()) return;
    adoptHomeDirectory(payload);
    renderFunds();
    const input = document.activeElement;
    if (input?.matches('#fund-search, #header-fund-search') && input.value.trim()) renderSuggestions(input);
  }).catch(error => {
    if (relevant()) { console.warn('检索分组切回完整目录：' + error.message); expandPerformanceCatalog(); }
  }).finally(() => { if (homeDirectoryRequest === intent) homeDirectoryRequest = null; });
}

function renderFunds(refreshOpenSuggestions = true) {
  if (search.dataset?.fundComposing) return;
  // Preserve a real link until the browser completes its pending click.
  if (window.openingFundPress) {
    window.openingFundPress.resume = () => renderFunds(refreshOpenSuggestions);
    return;
  }
  if (!catalog) return;
  const request = ++listRenderRequest;
  if (catalog.homePerformance && (listView !== 'performance' || dataFilter !== 'all' || isHistoricalDate()
      || (sortState.key && !['1y','size','risk1y'].includes(sortState.key))
      || (hasJointPerformanceFilters() && jointFilterPeriod !== '1y'))) {
    expandPerformanceCatalog();
    return;
  }
  if (catalog.directoryScope && !catalog.firstGroups && catalog.directoryScope !== activeCategory) {
    if (window.HomePerformance.first?.generated_at === catalog.generated_at) adoptHomeDirectory(window.HomePerformance.first);
    else { requestHomeScope(activeCategory); return; }
  }
  if (catalog.firstGroups && waitForMoreDigits(search, () => renderFunds())) { showPendingDirectory(); return; }
  const firstPage = catalog.firstGroups ? firstPageForControls() : null;
  if (firstPage?.pendingCode) {
    homeDirectoryRequest = null;
    showPendingDirectory();
    requestCodePage(firstPage.pendingCode,search.value);
    return;
  }
  if (catalog.firstGroups && !firstPage) { requestHomeScope(activeCategory); return; }
  listSearchCandidates = [];
  // A restored weight sort needs complete weights; the homepage summary only
  // contains each fund's largest category and cannot produce a valid ranking.
  if (activeCategory === 'active-equity' && classificationRankState.name && !validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) {
    if (!stockClassificationError) requestStockClassification();
    saveListQuery();
    renderListHead();
    renderDecisionControls();
    resultCount.textContent = stockClassificationError ? '权重排序暂不可用，可重试或切换收益排序' : '正在载入权重排序…';
    const message = stockClassificationError ? `${escapeHtml(stockClassificationError.message)} <button type="button" data-load-classification>重试</button>` : '正在载入完整板块、行业权重，随后恢复所选排序…';
    grid.innerHTML = `<tr><td colspan="${listHead.querySelectorAll('th').length}" class="empty-state fund-search-empty">${message}</td></tr>`;
    pagination.innerHTML = '';
    document.querySelector('#fund-pagination-top').innerHTML = '';
    return;
  }
  if (!catalog.homePerformance && needsResearchSummary() && (!validHomepageFundMap(window.FUND_RESEARCH_SUMMARY) || window.FUND_RESEARCH_SUMMARY?.catalog_generated_at !== catalog?.generated_at)) {
    const canShowCatalog = listView === 'performance' && dataFilter === 'all'
      && (sortState.metric !== 'decision' || ['size', 'risk1y'].includes(sortState.key));
    if (!researchSummaryError) ensureResearchSummary().then(() => { if (request === listRenderRequest) renderFunds(); }).catch(error => {
      if (request === listRenderRequest) { researchSummaryError = error; renderFunds(); }
    });
    if (canShowCatalog) {
      const status = document.querySelector('#summary-load-state');
      if (status) {
        status.hidden = false;
        status.firstElementChild.textContent = researchSummaryError ? '补充指标暂未取得，收益和最大回撤仍可使用。' : '正在补充同类排名与当前回撤…';
        status.lastElementChild.hidden = !researchSummaryError;
      }
    } else {
      saveListQuery();
      renderListHead();
      renderDecisionControls();
      resultCount.textContent = researchSummaryError ? '研究摘要暂不可用' : '正在加载研究摘要…';
      grid.innerHTML = `<tr><td colspan="${listHead.querySelectorAll('th').length}" class="empty-state fund-search-empty">${researchSummaryError ? `${escapeHtml(researchSummaryError.message)} <button type="button" id="retry-research-summary">重试</button>` : '正在载入当前视图所需的数据…'}</td></tr>`;
      pagination.innerHTML = '';
      document.querySelector('#fund-pagination-top').innerHTML = '';
      return;
    }
  } else {
    const status = document.querySelector('#summary-load-state');
    if (status) status.hidden = true;
  }
  if (activeCategory === 'active-equity' && activeEquityProfileFilter !== 'all' && !validHomepageFundMap(window.FUND_ACTIVE_EQUITY_PROFILES)) {
    if (!activeEquityProfilesError) requestActiveEquityProfiles();
    saveListQuery();
    renderListHead();
    renderDecisionControls();
    resultCount.textContent = activeEquityProfilesError ? '画像筛选暂不可用，基础列表仍可使用' : '正在载入画像筛选…';
    const message = activeEquityProfilesError ? `${escapeHtml(activeEquityProfilesError.message)} <button type="button" data-retry-profiles>重试画像</button>` : '正在读取画像，随后恢复所选筛选…';
    grid.innerHTML = `<tr><td colspan="${listHead.querySelectorAll('th').length}" class="empty-state fund-search-empty">${message} <button type="button" data-clear-profile-filter>查看基础列表</button></td></tr>`;
    pagination.innerHTML = '';
    document.querySelector('#fund-pagination-top').innerHTML = '';
    return;
  }
  if (isHistoricalDate() && hasJointPerformanceFilters()) {
    saveListQuery(); renderListHead(); renderDecisionControls();
    resultCount.textContent = '历史净值按页读取，当前无法进行全分类的联合业绩筛选';
    grid.innerHTML = `<tr><td colspan="${listHead.querySelectorAll('th').length}" class="empty-state">请恢复最新净值日以应用收益/回撤条件，或 <button type="button" data-clear-joint-performance>清除收益/回撤条件，查看历史列表</button>。规模筛选会保留。</td></tr>`;
    pagination.innerHTML = ''; document.querySelector('#fund-pagination-top').innerHTML = ''; return;
  }
  let visible;
  if (firstPage?.matches) visible = firstPage.matches;
  else if (firstPage) {
    const byCode = fundCodeIndex();
    visible = firstPage.page.codes.map(code => byCode.get(code));
  } else visible = filteredFunds();
  const total = firstPage?.matches?.length ?? firstPage?.page.count ?? visible.length;
  listSearchCandidates = visible;
  currentPage = Math.max(1, Math.min(currentPage, Math.max(1, Math.ceil(total / PAGE_SIZE))));
  saveListQuery();
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = visible.slice(start, start + PAGE_SIZE);
  queueHistoricalPage(pageItems);
  resultCount.textContent = firstPage
    ? `范围共 ${firstPage.group.current.toLocaleString('zh-CN')}只 · 净值可用 ${firstPage.page.count.toLocaleString('zh-CN')}只 · 筛选后 ${total.toLocaleString('zh-CN')}只`
    : listResultCountText(visible);
  const focused = document.activeElement;
  const focusedSort = focused?.dataset?.sortKey && listHead.contains(focused) ? focused.dataset : null;
  renderListHead();
  listHead.querySelectorAll('th').forEach(header => header.setAttribute('aria-sort', 'none'));
  const historicalSortUnavailable = isHistoricalDate() && !historicalSortReady(visible);
  listHead.querySelectorAll('[data-sort-key]').forEach(button => {
    const selected = button.dataset.sortKey === sortState.key && button.dataset.sortMetric === sortState.metric && !classificationRankState.name;
    if (selected) button.closest('th').setAttribute('aria-sort', sortState.direction === 'asc' ? 'ascending' : 'descending');
    const unavailable = historicalSortUnavailable && navSortKey(button.dataset.sortKey, button.dataset.sortMetric);
    button.disabled = unavailable;
    if (unavailable) button.title = '历史净值覆盖全部当前筛选基金且实际日期一致后可排序';
    button.setAttribute('aria-pressed', String(selected));
    button.textContent = button.textContent.replace('↕', selected ? (sortState.direction === 'asc' ? '↑' : '↓') : '↕');
    if (!unavailable && focusedSort?.sortKey === button.dataset.sortKey && focusedSort.sortMetric === button.dataset.sortMetric) {
      button.focus({preventScroll:true});
    }
  });
  if (activeCategory === 'active-equity' && classificationRankState.name) {
    listHead.querySelector('.table-filter-heading.is-active')?.setAttribute('aria-sort', classificationRankState.direction === 'asc' ? 'ascending' : 'descending');
  }
  const columnCount = listHead.querySelectorAll("th").length;
  const query = encodeURIComponent(search.value.trim());
  const searchAll = query && activeCategory !== 'all' && lifecyclePoolScope === 'current'
    ? `<a href="index.html?navDate=latest&amp;q=${query}#samples">在全部当前基金中查找</a>` : '';
  const searchHistory = lifecyclePoolScope === 'current'
    ? `<a href="index.html?pool=history&amp;navDate=latest&amp;q=${query}#samples">查看含已退出基金的历史目录</a>` : '';
  const openingFocus = document.activeElement?.closest?.('[data-opening-row]')?.dataset.fundCode;
  grid.innerHTML = pageItems.length
    ? pageItems.map(fundRow).join("")
    : `<tr><td colspan="${columnCount}" class="empty-state fund-search-empty">没有找到匹配的基金。${searchAll || searchHistory ? `<div class="fund-search-empty-actions">${searchAll}${searchHistory}</div>` : ''}</td></tr>`;
  prepareMobileFundCards(window.matchMedia?.('(max-width:620px)')?.matches ?? true);
  window.refreshHomeDistribution?.();
  if (openingFocus) {
    const row = grid.querySelector(`tr[data-fund-code="${openingFocus}"]`);
    row?.querySelector('a[href^="fund.html?"]')?.focus({preventScroll:true});
  }
  renderPagination(total);
  renderDecisionControls(visible);
  if (refreshOpenSuggestions && document.activeElement === search && search.value.trim() && !suggestionList.hidden) renderSuggestions(search);
  requestAnimationFrame(syncTopScrollbar);
}

function queueHistoricalPage(items) {
  if (!isHistoricalDate()) return;
  const cutoff = navDateScope;
  const cache = historicalNavCache.get(cutoff) || {};
  historicalNavCache.set(cutoff, cache);
  const missing = items.filter(fund => !Object.hasOwn(cache, fund.code));
  if (!missing.length || historicalNavPending.has(cutoff)) return;
  const pending = window.DesktopNav.prepare(missing, cutoff, loadHomepageScript)
    .then(results => Object.assign(cache, results))
    .catch(error => missing.forEach(fund => { cache[fund.code] = {error:error.message}; }))
    .finally(() => { historicalNavPending.delete(cutoff); if (navDateScope === cutoff) renderFunds(); });
  historicalNavPending.set(cutoff, pending);
}

function saveListQuery() {
  if (!catalog) return;
  const params = new URLSearchParams();
  const values = {marketPeriod:document.querySelector('#category-market-content')?.dataset?.period || (typeof initialListQuery!=='undefined' && ['1w','1m','3m'].includes(initialListQuery.get('marketPeriod')) ? initialListQuery.get('marketPeriod') : ''),compare:[...selectedComparisonCodes].join(','),pool:lifecyclePoolScope,industryView:IndustryBars.level,q:search.value.trim(), category:activeCategory, period:listPeriodMode, page:String(currentPage), size:fundSizeFilterState, filterPeriod:jointFilterPeriod, minReturn:minimumReturnFilter, maxDrawdown:maximumDrawdownFilter, subtype:filter.value, profile:activeEquityProfileFilter, sort:sortState.key||"", metric:sortState.metric, dir:classificationRankState.name?classificationRankState.direction:sortState.direction, industry:classificationRankState.name, level:classificationRankState.level, view:listView, perPage:String(PAGE_SIZE), columns:[...hiddenDecisionColumns].join(','), age:ageFilter, data:dataFilter, navDate:navDateScope};
  window.EquityIndustryTabs?.write(values);
  for (const [key,value] of Object.entries(values)) if(value && (value!=="all" || key==="navDate") && !(key==="page"&&value==="1")) params.set(key,value);
  try { if (window.location.search !== '?'+params) history.replaceState(null,"",`${window.location.pathname}?${params}${window.location.hash}`); } catch (_) { /* file-only viewers may forbid history changes */ }
}

function restoreListQuery() {
  const q=initialListQuery;
  if (HIDDEN_WEBSITE_CATEGORIES.has(q.get('category'))) {
    // Old category bookmarks return to the overview without stale category filters.
    for (const key of ['category','q','subtype','profile','industry','level','page','sort','metric','dir','size','age','data','scroll','columns','filterPeriod','minReturn','maxDrawdown']) q.delete(key);
    q.set('notice','category-updated');
  }
  const categoryNotice=document.querySelector('#category-update-notice');
  if (categoryNotice) categoryNotice.hidden=q.get('notice')!=='category-updated';
  navDateScope=validCutoff(q.get('navDate')) && q.get('navDate') !== latestNavDate() ? q.get('navDate') : 'latest';
  lifecyclePoolScope=q.get("pool")==="history"?"history":"current";
  selectedComparisonCodes.clear();
  for (const code of (q.get('compare') || '').split(',').slice(0,4)) {
    if (/^\d{6}\.(OF|SH|SZ)$/.test(code) && (catalog?.firstGroups || funds.some(fund => fund.code === code)) && FundLifecycle.currentCompareEligible(code)) selectedComparisonCodes.add(code);
  }
  if (['performance','portfolio','changes','complete'].includes(q.get('view'))) listView=q.get('view');
  if ([10,25,50].includes(Number(q.get('perPage')))) PAGE_SIZE=Number(q.get('perPage'));
  hiddenDecisionColumns=new Set((q.get('columns')||'').split(',').filter(x=>Object.values(DECISION_COLUMNS).flat().some(c=>c[0]===x)));
  if (['1','3','5'].includes(q.get('age'))) ageFilter=q.get('age');
  if (['summary','holdings'].includes(q.get('data'))) dataFilter=q.get('data');
  if (Object.hasOwn(CATEGORY_LABELS,q.get('category')) && !HIDDEN_WEBSITE_CATEGORIES.has(q.get('category'))) activeCategory=q.get('category');
  if (search.dataset?.fundComposing) searchEditedBeforeCatalog = true;
  if (!searchEditedBeforeCatalog) search.value=(q.get('q')||'').slice(0,200);
  listPeriodMode=q.get('period')==='long'?'long':'short';
  currentPage=Math.max(1,Math.floor(Number(q.get('page'))||1));
  if(FUND_SIZE_FILTERS.some(([key])=>key===q.get('size'))) fundSizeFilterState=q.get('size');
  if (['1m','3m','6m','1y','3y','5y','ytd'].includes(q.get('filterPeriod'))) jointFilterPeriod=q.get('filterPeriod');
  minimumReturnFilter=numericFilterValue(q.get('minReturn')) === null ? '' : String(Number(q.get('minReturn')));
  maximumDrawdownFilter=numericFilterValue(q.get('maxDrawdown')) === null || Number(q.get('maxDrawdown')) < 0 ? '' : String(Number(q.get('maxDrawdown')));
  const sortKey = q.get('sort'), sortMetric = q.get('metric');
  if (['1m','3m','6m','1y','3y','5y','ytd','tenure'].includes(sortKey)) {
    sortState = {key:sortKey, metric:sortMetric === 'drawdown' ? 'drawdown' : 'return', direction:q.get('dir') === 'asc' ? 'asc' : 'desc'};
  } else if (Object.values(DECISION_COLUMNS).flat().some(c => c[0] === sortKey && c[2] === sortMetric)) {
    sortState = {key:sortKey, metric:sortMetric, direction:q.get('dir') === 'asc' ? 'asc' : 'desc'};
  }
  if(['sector','level1','level2','level3'].includes(q.get('level'))) classificationRankState={...classificationRankState,level:q.get('level'),industryLevel:q.get('level')==='sector'?'level1':q.get('level'),name:q.get('industry')||'',direction:q.get('dir')==='asc'?'asc':'desc'};
  activeEquityProfileFilter=q.get('profile')||'all';
  document.querySelectorAll('[data-category]').forEach(b=>{const active=b.dataset.category===activeCategory;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;});
  document.querySelectorAll('[data-list-period]').forEach(b=>b.classList.toggle('active',b.dataset.listPeriod===listPeriodMode));
}

function updateSubtypeFilter() {
  const counts = new Map();
  const subtypeOrder = { pure_bond_long: 0, pure_bond_short: 1, primary_bond: 0, secondary_bond: 1 };
  const first = window.HomePerformance?.first;
  const firstCounts = (catalog?.firstGroups || (catalog?.homePerformance && first && first.generated_at === catalog.generated_at ? first.groups : null))?.[activeCategory]?.subtypes;
  if (firstCounts && lifecyclePoolScope === 'current') {
    for (const [key,value] of Object.entries(firstCounts)) counts.set(key,value);
  } else categoryFunds().forEach((fund) => counts.set(fund.internal_category, { label: fund.subtype, count: (counts.get(fund.internal_category)?.count || 0) + 1 }));
  filter.innerHTML = '<option value="all">全部子类</option>' + [...counts.entries()]
    .sort((left, right) => (subtypeOrder[left[0]] ?? 99) - (subtypeOrder[right[0]] ?? 99) || left[1].label.localeCompare(right[1].label, "zh-CN"))
    .map(([value, item]) => `<option value="${escapeHtml(value)}">${escapeHtml(item.label)}（${item.count}）</option>`)
    .join("");
  if (subtypeTabs) {
    const items = [...counts.entries()].sort((left, right) => (subtypeOrder[left[0]] ?? 99) - (subtypeOrder[right[0]] ?? 99) || left[1].label.localeCompare(right[1].label, "zh-CN"));
    const showSubtypeTabs = ["pure-bond", "hybrid-bond"].includes(activeCategory) && items.length > 1;
    subtypeTabs.innerHTML = showSubtypeTabs
      ? `<button class="active" data-subtype="all">全部</button>${items.map(([value, item]) => `<button data-subtype="${escapeHtml(value)}">${escapeHtml(item.label)}（${item.count}）</button>`).join("")}`
      : "";
    subtypeTabs.hidden = !showSubtypeTabs;
  }
  filter.hidden = true;
}

function updateListCopy() {
  const label = CATEGORY_LABELS[activeCategory];
  const first = window.HomePerformance?.first;
  const counts = catalog?.firstGroups || (catalog?.homePerformance && first && first.generated_at === catalog.generated_at ? first.groups : null);
  const scopeSize = lifecyclePoolScope === 'current' && counts?.[activeCategory] ? counts[activeCategory].current : categoryFunds().length;
  const title = activeCategory === "all" ? label : `${label}列表`;
  if (dataNotes) dataNotes.hidden = activeCategory !== "all";
  if (dataNotesLink) dataNotesLink.hidden = activeCategory !== "all";
  if (workspaceTitle) workspaceTitle.textContent = label;
  if (listTitle) listTitle.textContent = title;
  if (listDescription) listDescription.textContent = activeCategory === "active-equity"
    ? `按基金主体合并份额，当前主动权益范围共 ${scopeSize.toLocaleString("zh-CN")} 只；已移除量化策略产品。`
    : `按基金主体合并份额，当前分类共 ${scopeSize.toLocaleString("zh-CN")} 只；点击基金进入对应研究模块。`;
  if (methodologyNote) methodologyNote.textContent = activeCategory === "active-equity"
      ? "主动权益按所列产品范围展示。任期按现任团队最后一位经理加入日计算；同类位置按相同净值日、同一子类排名。"
    : activeCategory === "pure-bond"
      ? "券种权重占基金净资产；规模、持仓与久期分别标注报告日期。"
      : "净值、资产配置和持仓使用各自最新可得日期；季度前十大与半年报/年报完整持仓严格分开。";
}

function closeSuggestions() {
  suggestedFunds = [];
  activeSuggestionIndex = -1;
  suggestionList.hidden = true;
  suggestionList.innerHTML = "";
  document.querySelectorAll('#fund-search, #header-fund-search').forEach(input => {
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  });
}

function renderSuggestions(input = search) {
  if (input.dataset?.fundComposing) return closeSuggestions();
  const keyword = input.value.trim().toLowerCase();
  if (!keyword) return closeSuggestions();
  const codeKey = input !== search && catalog?.firstGroups ? window.HomePerformance.codeKey(keyword) : null;
  if (input !== search && catalog?.firstGroups && waitForMoreDigits(input, () => renderSuggestions(input))) return closeSuggestions();
  const hasCode = codeKey && (catalog.codeKeys?.has(codeKey) || catalog.exactMatches?.has(window.HomePerformance.codeNumber(keyword)));
  if (codeKey && !hasCode && !unavailableCodes.has(catalog.generated_at + '/' + codeKey)) {
    closeSuggestions();
    requestCodePage(codeKey,keyword);
    return;
  }
  if (input !== search && catalog?.directoryScope && !hasCode) {
    closeSuggestions();
    requestHomeScope('all', true);
    return;
  }
  if (input === search) {
    suggestedFunds = listSearchCandidates.slice(0, 10);
  } else {
    suggestedFunds = [];
    for (const fund of funds) {
      if (ReviewCore.matches(searchableText(fund), keyword)) suggestedFunds.push(fund);
      if (suggestedFunds.length === 10) break;
    }
  }
  if (!suggestedFunds.length) return closeSuggestions();
  activeSuggestionIndex = -1;
  document.querySelectorAll('#fund-search, #header-fund-search').forEach(input => input.removeAttribute("aria-activedescendant"));
  suggestionList.innerHTML = suggestedFunds.map((fund, index) => `<a id="fund-search-suggestion-${index}" class="fund-search-suggestion" href="${fundHref(fund, keyword)}" role="option" tabindex="-1" aria-selected="false"><span class="fund-search-suggestion-main"><strong>${escapeHtml(FundResearch.portfolioName?.(fund) || fund.name)}</strong>${FundLifecycle.badge(fund)}<small title="${escapeHtml(fund.name)}">${escapeHtml(displayCategoryLabel(fund))} · 净值及收益：${escapeHtml(FundResearch.representativeShare?.(fund) || fund.code)}</small>${shareAliasNotice(fund, keyword)}</span><span class="fund-search-suggestion-meta">${escapeHtml((fund.manager || []).join("、") || fund.fund_company || "")}</span></a>`).join("");
  suggestionList.hidden = false;
  document.querySelectorAll('#fund-search, #header-fund-search').forEach(field => {
    field.setAttribute('aria-expanded', String(field === input));
  });
}

function moveSuggestion(direction) {
  const options = [...suggestionList.querySelectorAll('[role="option"]')];
  if (!options.length) return;
  activeSuggestionIndex = activeSuggestionIndex < 0
    ? (direction > 0 ? 0 : options.length - 1)
    : (activeSuggestionIndex + direction + options.length) % options.length;
  options.forEach((option, index) => {
    const active = index === activeSuggestionIndex;
    option.classList.toggle("active", active);
    option.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll('#fund-search, #header-fund-search').forEach(input => {
    if (input.getAttribute('aria-expanded') === 'true') input.setAttribute("aria-activedescendant", options[activeSuggestionIndex].id);
  });
  const selected = options[activeSuggestionIndex];
  const top = selected.offsetTop, bottom = top + selected.offsetHeight;
  if (top < suggestionList.scrollTop) suggestionList.scrollTop = top;
  else if (bottom > suggestionList.scrollTop + suggestionList.clientHeight) suggestionList.scrollTop = bottom - suggestionList.clientHeight;
}

search.addEventListener("input", event => {
  if (event.isComposing || search.dataset?.fundComposing) {
    if (!suggestionList.hidden) closeSuggestions();
    return;
  }
  if (!catalog) searchEditedBeforeCatalog = true;
  currentPage = 1;
  renderFunds(false);
  renderSuggestions(search);
});
search.addEventListener("focus", () => renderSuggestions(search));
search.addEventListener("keydown", (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Escape") { event.preventDefault(); return closeSuggestions(); }
  if (event.key === "Tab") return closeSuggestions();
  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && suggestionList.hidden) renderSuggestions();
  if (event.key === "ArrowDown") { event.preventDefault(); moveSuggestion(1); }
  if (event.key === "ArrowUp") { event.preventDefault(); moveSuggestion(-1); }
});
document.addEventListener("pointerdown", (event) => { if (!event.target.closest(".home-search-box")) closeSuggestions(); });
function syncSubtypeButtons() {
  subtypeTabs?.querySelectorAll("[data-subtype]").forEach((button) => {
    const active = button.dataset.subtype === filter.value;
    button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active));
  });
}

filter.addEventListener("change", () => { currentPage = 1; syncSubtypeButtons(); renderFunds(); });
subtypeTabs?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-subtype]");
  if (!button) return;
  filter.value = button.dataset.subtype;
  currentPage = 1;
  syncSubtypeButtons();
  renderFunds();
});

document.querySelectorAll("[data-list-period]").forEach((button) => button.addEventListener("click", () => {
  listPeriodMode = button.dataset.listPeriod;
  if (listView !== 'complete') { listView = 'complete'; hiddenDecisionColumns.clear(); clearSort(); }
  if (sortState.key && !visiblePeriods().some(([key]) => key === sortState.key) && sortState.key !== 'ytd') clearSort();
  currentPage = 1;
  document.querySelectorAll("[data-list-period]").forEach((item) => { item.classList.toggle("active", item === button); item.setAttribute('aria-pressed', String(item === button)); });
  renderFunds();
}));

listHead.addEventListener("click", (event) => {
  const directionButton = event.target.closest("[data-classification-direction-level]");
  if (directionButton && !directionButton.disabled) {
    cycleClassificationSort();
    currentPage = 1;
    renderFunds();
    return;
  }
  const button = event.target.closest("[data-sort-key]");
  if (!button || button.disabled) return;
  cycleMetricSort(button.dataset.sortKey, button.dataset.sortMetric);
  currentPage = 1;
  renderFunds();
});

document.addEventListener("change", (event) => {
  const target = event.target;
  if (target.id === "fund-size-filter") {
    fundSizeFilterState = target.value;
  } else if (target.id === "header-sector-name") {
    if (target.value || classificationRankState.level === "sector") {
      classificationRankState.level = "sector";
      classificationRankState.name = target.value;
      classificationRankState.direction = 'desc';
    }
    sortState = { key: null, metric: "return", direction: "desc" };
  } else if (target.id === "header-industry-level") {
    const wasIndustryActive = classificationRankState.level !== "sector";
    classificationRankState.industryLevel = target.value;
    IndustryBars.setLevel(target.value);
    if (wasIndustryActive) {
      classificationRankState.level = target.value;
      classificationRankState.name = "";
    }
  } else if (target.id === "header-industry-name") {
    if (target.value || classificationRankState.level !== "sector") {
      classificationRankState.level = classificationRankState.industryLevel;
      classificationRankState.name = target.value;
      classificationRankState.direction = 'desc';
    }
    sortState = { key: null, metric: "return", direction: "desc" };

  } else {
    return;
  }
  currentPage = 1;
  renderFunds();
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-page]");
  if (!button || button.disabled) return;
  currentPage += button.dataset.page === "next" ? 1 : -1;
  renderFunds();
  document.querySelector("#samples")?.scrollIntoView({ block: "start" });
});

// Both pagination bars share the same page state and preserve existing filters.
document.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-page-jump]");
  if (!form) return;
  event.preventDefault();
  const input = form.querySelector('input[name="page"]');
  const value = input.value.trim();
  const pageCount = Number(form.dataset.pageCount);
  if (!/^\d+$/.test(value)) {
    input.setCustomValidity(`请输入1至${pageCount}之间的整数页码`);
    input.reportValidity();
    return;
  }
  currentPage = Math.max(1, Math.min(Number(value), pageCount));
  renderFunds();
  document.querySelector("#samples")?.scrollIntoView({ block: "start" });
});
document.addEventListener("input", (event) => {
  if (event.target.matches('.page-jump input')) event.target.setCustomValidity('');
});

function ensureStockClassification() {
  if (validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) return Promise.resolve(window.FUND_STOCK_CLASSIFICATION);
  if (stockClassificationPromise) return stockClassificationPromise;
  stockClassificationPromise = loadHomepageScript(
    'https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/stock_classification.js', '股票分类数据',
    () => validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION) ? window.FUND_STOCK_CLASSIFICATION : null,
  ).catch((error) => {
    stockClassificationPromise = null;
    throw error;
  });
  return stockClassificationPromise;
}

function requestStockClassification() {
  if (stockClassificationPromise) return stockClassificationPromise;
  stockClassificationError = null;
  const loading = ensureStockClassification();
  loading.then(() => {
    classificationNameCache = {};
    if (activeCategory === "active-equity") {
      updateClassificationRankControl();
      renderFunds();
    }
  }, (error) => {
    stockClassificationError = error;
    if (activeCategory === "active-equity") renderFunds();
  });
  return loading;
}

function ensureActiveEquityProfiles() {
  if (validHomepageFundMap(window.FUND_ACTIVE_EQUITY_PROFILES)) return Promise.resolve(window.FUND_ACTIVE_EQUITY_PROFILES);
  if (activeEquityProfilesPromise) return activeEquityProfilesPromise;
  activeEquityProfilesError = null;
  activeEquityProfilesPromise = loadHomepageScript(
    'https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/active_equity_profiles.js', '基金画像数据',
    () => validHomepageFundMap(window.FUND_ACTIVE_EQUITY_PROFILES) ? window.FUND_ACTIVE_EQUITY_PROFILES : null,
  ).catch((error) => {
    activeEquityProfilesPromise = null;
    activeEquityProfilesError = error;
    throw error;
  });
  return activeEquityProfilesPromise;
}

function requestActiveEquityProfiles() {
  if (activeEquityProfilesPromise) return activeEquityProfilesPromise;
  const loading = ensureActiveEquityProfiles();
  loading.then(() => {
    if (activeCategory === 'active-equity') renderFunds();
  }, () => {
    if (activeCategory === 'active-equity') renderFunds();
  });
  return loading;
}

document.querySelectorAll("[data-category]").forEach((button) => button.addEventListener("click", () => {
  activeCategory = button.dataset.category;
  initialListQuery.delete('notice');
  const categoryNotice = document.querySelector('#category-update-notice');
  if (categoryNotice) categoryNotice.hidden = true;
  if (!catalog) {
    initialListQuery.set('category', activeCategory);
    for (const key of ['q','page','subtype','compare','industry','profile']) initialListQuery.delete(key);
  }
  activeEquityProfileFilter = "all";
  currentPage = 1;
  search.value = "";
  document.querySelectorAll("[data-category]").forEach((item) => {
    const active = item === button;
    item.classList.toggle("active", active);
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll("[data-active-equity-section]").forEach((section) => { section.hidden = activeCategory !== "active-equity"; });
  updateSubtypeFilter();
  updateClassificationRankControl(true);
  updateListCopy();
  renderFunds();

  const marketOverview = document.querySelector('#home-market-research');
  if (marketOverview && !marketOverview.hidden) requestAnimationFrame(() => marketOverview.scrollIntoView({block:'start'}));
}));

document.querySelector('.category-tabs')?.addEventListener('keydown', event => {
  const tabs = Array.from(event.currentTarget.querySelectorAll('[role="tab"]'));
  let index = tabs.indexOf(event.target);
  if (index < 0) return;
  switch (event.key) {
    case 'ArrowLeft': index = (index + tabs.length - 1) % tabs.length; break;
    case 'ArrowRight': index = (index + 1) % tabs.length; break;
    case 'Home': index = 0; break;
    case 'End': index = tabs.length - 1; break;
    default: return;
  }
  event.preventDefault();
  tabs[index].focus();
  tabs[index].click();
});

async function optionalJson(url, fallback) {
  try {
    const response = await fetch(url);
    return response.ok ? response.json() : fallback;
  } catch (_error) {
    return fallback;
  }
}

let lifecycleRequest = null;

function loadCatalogLifecycle() {
  const read = () => {
    const value = window.FUND_LIFECYCLE_DATA;
    return value?.schema_version === 1 && !value.home_partial && value.records && value.aliases ? value : null;
  };
  if (read()) return Promise.resolve(read());
  if (!lifecycleRequest) {
    lifecycleRequest = loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_lifecycle_overlay.js?v=share-search-20261029', '基金存续状态', read)
      .finally(() => { lifecycleRequest = null; });
  }
  return lifecycleRequest;
}

function loadCatalog() {
  const readPayload = () => {
    const value = window.FUND_DASHBOARD_CATALOG;
    return Array.isArray(value?.funds) && value.funds.length > 0 ? value : null;
  };
  const embedded = readPayload();
  if (embedded) return Promise.resolve(embedded);
  // The public release contains catalog.js; catalog.json is not published.
  return loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_catalog.js', '全量基金目录', readPayload);
}

async function ensureHomepageHelpers() {
  const jobs = [
    ['review-core.js', '搜索与图表工具', () => window.ReviewCore?.matches && window.ReviewCore?.scale ? window.ReviewCore : null],
    ['research-core.js', '指标工具', () => window.FundResearch?.finite ? window.FundResearch : null],
    ['desktop-nav.js', '历史净值工具', () => window.DesktopNav?.prepare ? window.DesktopNav : null],
  ];
  await Promise.all(jobs.map(([src,label,read]) => read() || loadHomepageScript(src,label,read)));
}

function renderCoverageDates(sourceFunds) {
  const body=document.querySelector('#coverage-sample-dates');
  if(!body) return;
  const codes=['000001.OF','000032.OF','000005.OF','000118.OF','000297.OF'];
  const byCode=new Map((sourceFunds || []).map(f=>[f.code,f]));
  const rows=codes.map(code=>byCode.get(code)).filter(Boolean);
  body.innerHTML=rows.map(f=>`<tr><td>${escapeHtml(f.subtype || f.category_label || '—')}</td><td>${escapeHtml(FundResearch.portfolioName?.(f) || f.name)}</td><td>${escapeHtml(f.code)}</td><td>${escapeHtml(f.performance?.latest_date || '—')}</td><td>${escapeHtml(f.asset?.report_date || '—')}</td><td>${escapeHtml(f.duration?.report_date || '—')}</td></tr>`).join('') || '<tr><td colspan="6">暂无代表基金的数据日期。</td></tr>';
}

function initializeCatalog() {
  if (catalogPromise) return catalogPromise;
  if (!grid.querySelector?.('[data-opening-row]')) {
    resultCount.textContent = '正在加载基金目录…';
    grid.innerHTML = '<tr><td class="empty-state fund-search-empty">正在加载基金目录…</td></tr>';
  }
  const standard = () => {
    const lifecycle = loadCatalogLifecycle();
    const fusion = window.HomePerformance && !window.BOND_CB_FUSION_INDEX
      ? loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/bond_fusion_index.js', '债基披露校正', () => window.BOND_CB_FUSION_INDEX)
      : null;
    const catalogLoading = Promise.all([loadCatalog(), lifecycle, fusion, ensureHomepageHelpers()]).then(([value]) => value);
    lifecycle.then(() => Promise.resolve(window.FundRankReady).then(()=>FundLifecycle.loadRanks()).then(()=>{
      document.querySelector('#rank-load-state')?.remove?.();
      if(catalog && !catalog.homePerformance && funds.length) renderFunds();
    }).catch(error=>{
      console.warn('同类排名暂未载入：'+error.message);
      const slot=document.querySelector('#rank-load-state')||document.createElement('p');slot.id='rank-load-state';slot.className='method-note';slot.textContent='同类排名暂未载入，净值与基金数据照常展示。 ';
      const retry=document.createElement('button');retry.type='button';retry.textContent='重试排名';retry.addEventListener('click',()=>FundLifecycle.loadRanks().then(()=>{slot.remove();renderFunds();}).catch(e=>{slot.firstChild.textContent='同类排名暂未载入：'+e.message+' ';}));slot.append(retry);document.querySelector('.list-toolbar')?.insertAdjacentElement('afterend',slot);
    }), () => {}); // The catalog already handles a missing lifecycle file.
    requestClassificationSummary();
    return catalogLoading;
  };
  let catalogLoading;
  if (window.HomePerformance && !window.FUND_DASHBOARD_CATALOG) {
    window.HomePerformance.standard = standard;
    const first = () => {
      const payload = window.FUND_HOME_FIRST_PAGE;
      if (!payload?.ready || !payload.groups?.all) throw Error('第一页目录暂未生成');
      window.HomePerformance.first = payload;
      return window.HomePerformance.open(payload);
    };
    const earlyDirectory = window.homeFirstPageReady;
    const primary = earlyDirectory
      ? earlyDirectory.then(first).finally(() => { if (window.homeFirstPageReady === earlyDirectory) delete window.homeFirstPageReady; })
      : loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_first_page.js?v=first-v1', '第一页基金目录', first, {timeout:30000, retry:false});
    catalogLoading = Promise.all([primary, ensureHomepageHelpers()]).then(([value]) => value).catch(error => {
      console.warn('第一页目录切换至完整检索数据：' + error.message);
      const read = () => window.HomePerformance.open(window.FUND_HOME_PERFORMANCE);
      return Promise.all([loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_performance.js?v=home-v1', '收益风险目录', read, {timeout:45000,retry:false}), ensureHomepageHelpers()])
        .then(([value]) => value).catch(() => standard());
    });
  } else {
    catalogLoading = standard();
  }
  catalogPromise = catalogLoading.then((catalogData) => {
    catalog = catalogData;
    funds = (catalogData.funds || []).map(fund => BondCBFusion.adaptFund(fund)).filter(isVisibleWebsiteFund);
    searchTextByCode.clear();
    classificationNameCache = {};
    legacyFunds = [];
    analysisFunds = {};
    const totalVisible = catalogData.globalVisibleCount ?? funds.length;
    document.querySelector("#fund-count").textContent = totalVisible.toLocaleString("zh-CN");
    const visibleScopeNote=document.querySelector('#visible-scope-note');
    if (visibleScopeNote) visibleScopeNote.textContent=`四类目录收录 ${totalVisible.toLocaleString("zh-CN")} 个基金主体，覆盖主动权益、纯债、混合债基和转债；列表按基金范围与实际净值日期筛选。下表列出代表基金的数据日期，具体日期以各基金页面为准。`;
    renderCoverageDates(funds);
    document.querySelector("#update-date").textContent = catalogData.source?.nav_latest || catalogData.as_of || '待更新';
    document.querySelector("#catalog-published-date").textContent = catalogData.generated_at?.slice(0, 10) || '—';
    const completion = document.querySelector("#completed-category-label");
    if (completion) completion.textContent = "四类目录";
    const completionNote = document.querySelector("#completed-category-note");
    if (completionNote) completionNote.textContent = `${totalVisible.toLocaleString("zh-CN")}个基金主体`;
    document.querySelectorAll("[data-active-equity-section]").forEach((section) => { section.hidden = true; });
    for (const [key,value] of window.pendingFundFilters || []) initialListQuery.set(key,value);
    restoreListQuery();
    updateSubtypeFilter();
    if ([...filter.options].some(o=>o.value===initialListQuery.get('subtype'))) filter.value=initialListQuery.get('subtype');
    syncSubtypeButtons();
    updateListCopy();
    renderFunds();
    if (document.activeElement?.matches('#fund-search, #header-fund-search')) renderSuggestions(document.activeElement);
    if (initialListQuery.has('scroll') && !window.location.hash && !window.scrollY) requestAnimationFrame(() => window.scrollTo({top:Math.max(0, Math.min(20000, Number(initialListQuery.get('scroll'))||0)), behavior:'instant'}));
  }).catch((error) => {
    const pending = document.querySelector('#category-market-content');
    if (pending?.dataset && !pending.dataset.request) {
      pending.dataset.state = 'error';
      pending.textContent = '市场概览等待基金目录恢复。';
    }
    resultCount.textContent = '基金列表尚未载入。重试后会保留当前筛选。';
    grid.innerHTML = `<tr><td class="empty-state fund-search-empty">${escapeHtml(error.message)} <button type="button" id="retry-fund-catalog">重试目录</button></td></tr>`;
  }).finally(() => { catalogPromise = null; });
  return catalogPromise;
}

initializeCatalog();
window.matchMedia?.('(max-width:620px)')?.addEventListener?.('change', event => {
  if (event.matches && catalog) renderFunds();
});
window.addEventListener('online', () => {
  if (!catalogPromise && document.querySelector('#retry-fund-catalog')) initializeCatalog();
});

const DECISION_COLUMNS = {
  performance: [['1y','近1年收益 / 同类位置','return'], ['risk1y','近1年最大回撤','decision'], ['size','合计规模','decision'], ['risk_exposure','主要风险暴露']],
  portfolio: [['size','合计规模','decision'], ['exposure','股票 / 转债'], ['industry','主要行业'], ['concentration','前十大 / 杠杆'], ['duration','久期 / 持仓日期']],
  changes: [['size_change','规模变化','decision'], ['stock_change','仓位变化','decision'], ['industry_change','行业变化','decision'], ['entries','完整持仓名单变化']],
};

function decisionSummary(fund) {
  if (fund.listFacts && !isHistoricalDate()) {
    const {rankDate, rank, drawdown} = fund.listFacts;
    if (rankDate !== (fund.asset?.report_date || null)) return null;
    return {return_top_pct:rank ? rank[0] / rank[1] : null, return_top_pct_n:rank?.[1],
      drawdown_top_pct:drawdown ? drawdown[0] / drawdown[1] : null};
  }
  if (catalog && window.FUND_RESEARCH_SUMMARY?.catalog_generated_at !== catalog.generated_at) return null;
  const value = window.FUND_RESEARCH_SUMMARY?.funds?.[fund.code];
  const valid = value && value.nav_date === fund.performance?.latest_date && value.asset_date === (fund.asset?.report_date || null) ? {...value, ...FundLifecycle.rankSummary(fund)} : null;
  if (!valid || !isHistoricalDate()) return valid;
  const historical = historicalMetric(fund);
  return {...valid, nav_date:historical?.actualDate || null, '1y':historical?.performance?.returns?.['1y'] ?? null,
    current_drawdown:historical?.current_drawdown ?? null, underwater_days:historical?.underwater_days ?? null,
    return_top_pct:null, return_top_pct_n:null, drawdown_top_pct:null};
}

function decisionColumns() {
  return categoryDecisionColumns().filter(([key]) => !hiddenDecisionColumns.has(key));
}

function decisionSortValue(fund, key) {
  if (key === 'size') return fund.asset?.net_asset;
  if (key === 'risk1y') return performanceMetric(fund, '1y', 'drawdown');
  return decisionSummary(fund)?.[key];
}

function decisionFundRow(fund) {
  const s = decisionSummary(fund), a = fund.asset || {};
  const change = value => FundResearch.finite(value) ? `${value > 0 ? '+' : ''}${(value * 100).toFixed(1)}个百分点` : '待比较';
  const signed = value => `<strong class="${returnClass(value)}">${formatPercent(value, 1, true)}</strong>`;
  const cell = (main, note = '') => `${main}<small>${escapeHtml(note)}</small>`;
  const rank = FundResearch.finite(s?.return_top_pct) ? `同类前${Math.max(1, Math.ceil(s.return_top_pct * 100))}% · ${s.return_top_pct_n}只` : '同日可比样本不足';
  const fields = {
    '1y': () => cell(signed(performanceMetric(fund, '1y', 'return')), rank),
    current_drawdown: () => cell(formatPercent(s?.current_drawdown, 2, false, {preserveSmall:true}), FundResearch.finite(s?.current_drawdown) ? (s.current_drawdown < -1e-8 ? `未修复 · 距高点${s.underwater_days}天` : '已修复 / 新高') : '—'),
    risk1y: () => cell(formatPercent(performanceMetric(fund, '1y', 'drawdown'), 2, false, {preserveSmall:true}), FundResearch.finite(s?.drawdown_top_pct) ? `回撤由小到大 · 前${Math.max(1, Math.ceil(s.drawdown_top_pct * 100))}%` : isHistoricalDate() ? '历史同类排名 —' : '排名待计算'),
    size: () => cell(formatMoney(a.net_asset), a.report_date || '暂无披露'),
    risk_exposure: () => fund.category==='pure-bond' ? cell(FundResearch.finite(fund.duration?.value) ? Number(fund.duration.value).toFixed(2)+' 年' : '—', '披露久期 · '+(fund.duration?.report_date || '—')) : cell(fund.category==='active-equity'?('股票 '+formatPercent(a.stock_weight)):('股票 '+formatPercent(a.stock_weight)+' / 转债 '+formatPercent(a.convertible_bond_weight)), (a.report_date||'—')+' · 占净值'),
    exposure: () => cell(fund.category==='active-equity'?formatPercent(a.stock_weight):`${formatPercent(a.stock_weight)} / ${formatPercent(a.convertible_bond_weight)}`, `${a.report_date || '—'} · 占净值`),
    industry: () => IndustryBars.placeholder(fund),
    bond_structure: () => cell(bondStructureCell(a, true),`${a.report_date||'—'} · 占净值`),
    bond_change: () => cell(`债券合计 ${change(s?.bond_change)}<br>`+(viewMetric(fund)?.bonds||[]).map(([label,v])=>`${escapeHtml(label)} ${change(v)}`).join('<br>') + (!(viewMetric(fund)?.bonds||[]).length?escapeHtml(viewMetric(fund)?.bond_change_reason||'暂无可比券种明细'):''), `${viewMetric(fund)?.previous_asset_date||'—'} → ${a.report_date||'—'}`),
    leverage_change: () => cell(FundResearch.finite(viewMetric(fund)?.leverage_change)?`${viewMetric(fund).leverage_change>0?'+':''}${viewMetric(fund).leverage_change.toFixed(3)}倍`:'暂无可比杠杆',`${viewMetric(fund)?.previous_asset_date||'—'} → ${a.report_date||'—'}`),
    duration_change: () => cell(FundResearch.finite(viewMetric(fund)?.duration_change)?`${viewMetric(fund).duration_change>0?'+':''}${viewMetric(fund).duration_change.toFixed(2)}年`:'暂无可比久期',`${viewMetric(fund)?.previous_duration_date||'—'} → ${viewMetric(fund)?.duration_date||'—'}`),
    concentration: () => cell(fund.category === 'active-equity' ? formatPercent(s?.top10_weight) : leverageText(a), fund.category === 'active-equity' ? `${s?.full_date || '—'} · 完整披露中前十大` : `${a.report_date || '—'} · 总资产/净资产`),
    duration: () => fund.category === 'active-equity' ? cell(escapeHtml(s?.full_date || '暂无完整披露'), '半年报 / 年报') : durationCellContent(fund),
    size_change: () => cell(formatPercent(s?.size_change, 1, true), `${s?.previous_asset_date || '—'} → ${a.report_date || '—'}`),
    stock_change: () => cell(`股票 ${change(s?.stock_change)}`, `债券 ${change(s?.bond_change)} · 转债 ${change(s?.convertible_bond_change)}`),
    industry_change: () => cell(s?.industry ? `${escapeHtml(s.industry)} ${change(s.industry_change)}` : '无可比行业披露', `${s?.previous_full_date || '—'} → ${s?.full_date || '—'}`),
    entries: () => cell(s?.previous_full_date ? `新出现 ${s.entry_count} · 不再出现 ${s.exit_count}` : '不足两期完整披露', `${s?.previous_full_date || '—'} → ${s?.full_date || '—'}`),
  };
  return `<tr data-fund-code="${escapeHtml(fund.code)}"><td class="fund-name-cell"><a href="${fundHref(fund)}" title="${escapeHtml(fund.benchmark || '业绩基准未提供')}"><strong>${escapeHtml(FundResearch.portfolioName?.(fund) || fund.name)}</strong>${FundLifecycle.badge(fund)}<small title="${escapeHtml(fund.name)}">${escapeHtml(fund.subtype)} · 净值及收益：${escapeHtml(FundResearch.representativeShare?.(fund) || fund.code)}</small>${shareAliasNotice(fund)}</a>${fund.category==='active-equity'?managerDates(fund):`<small>${escapeHtml((fund.manager || []).join('、') || '暂无经理信息')}</small>`}</td>${decisionColumns().map(([key]) => `<td data-column-key="${key}">${fields[key]?.() || '—'}</td>`).join('')}</tr>`;
}

function sortSummaryText() {
  if (activeCategory === 'active-equity' && classificationRankState.name) {
    return `按${classificationRankState.name}权重 · ${classificationRankState.direction === 'desc' ? '高→低' : '低→高'} · 缺失置后`;
  }
  if (!sortState.key) return '默认顺序 · 点击表头可排序';
  const period = [...PERIOD_SETS.short, ...PERIOD_SETS.long, ['tenure','现任经理任期'], ['ytd', '今年以来']].find(([key]) => key === sortState.key);
  const field = Object.values(DECISION_COLUMNS).flat().find(([key]) => key === sortState.key);
  const label = period ? `${period[1]}${sortState.metric === 'drawdown' ? '回撤' : '收益'}` : (field?.[1] || sortState.key).split(' / ')[0];
  const drawdown = sortState.metric === 'drawdown' || ['risk1y', 'current_drawdown'].includes(sortState.key);
  const direction = drawdown ? (sortState.direction === 'desc' ? '损失较小优先' : '损失较大优先') : (sortState.direction === 'desc' ? '高→低' : '低→高');
  return `${label} · ${direction} · 缺失置后`;
}

function renderDecisionControls(visible) {
  updateViewPanels();
  const target = document.querySelector('#decision-filters');
  const convert = html => html.replace(/^<th[^>]*>/, '<label>').replace(/<\/th>$/, '</label>');
  const moreFiltersOpen = Boolean(target.querySelector('.compact-more-filters')?.open);
  const jointFiltersOpen = Boolean(target.querySelector('.joint-filter-controls')?.open);
  const moreFilterCount = Number(lifecyclePoolScope === 'history') + Number(ageFilter !== 'all') + Number(dataFilter !== 'all') + Number(activeEquityProfileFilter !== 'all') + Number(Boolean(classificationRankState.name));
  const joint = target.querySelector('.joint-filter-controls');
  const markup = `${listView === 'complete' ? '' : convert(fundSizeHeader())}
    <details class="joint-filter-controls"${jointFiltersOpen?' open':''}><summary>收益 / 回撤 / 规模${hasJointPerformanceFilters() || fundSizeFilterState !== 'all' ? ' · 已设' : ''}</summary><div class="joint-filter-panel">
    <label>收益与回撤区间<select id="joint-filter-period"${isHistoricalDate()?' disabled':''}>${[...PERIOD_SETS.short,...PERIOD_SETS.long.filter(([key])=>key!=='1y'),['ytd','今年以来']].map(([key,label])=>`<option value="${key}"${jointFilterPeriod===key?' selected':''}>${label}</option>`).join('')}</select></label>
    <label>收益至少（%）<input id="joint-min-return"${isHistoricalDate()?' disabled':''} type="number" step="any" inputmode="decimal" value="${escapeHtml(minimumReturnFilter)}" placeholder="不限"></label>
    <label>最大回撤不超过（%）<input id="joint-max-drawdown"${isHistoricalDate()?' disabled':''} type="number" step="any" min="0" inputmode="decimal" value="${escapeHtml(maximumDrawdownFilter)}" placeholder="不限"></label>
    <label>${isHistoricalDate()?'合计规模（最新披露）':'合计规模'}<select id="joint-size-filter">${FUND_SIZE_FILTERS.map(([key,label])=>`<option value="${key}"${fundSizeFilterState===key?' selected':''}>${label}</option>`).join('')}</select></label>
    <p>${isHistoricalDate()?'历史净值仅按页读取，收益/回撤条件暂不可用；请恢复最新日期后使用。':''}条件同时生效；回撤输入损失幅度（如5表示不超过5%）。缺失或区间不足不会当作0。收益与回撤采用净值截止日；规模采用各基金披露日。</p>
    <button type="button" data-clear-joint-performance>清除收益 / 回撤条件</button>
    </div></details>
    <label class="nav-date-control">净值截止日<span class="nav-date-inputs"><input type="date" id="decision-navdate" aria-label="净值截止日" value="${escapeHtml(chosenNavDate())}" max="${escapeHtml(latestNavDate())}" min="1900-01-01"><button type="button" id="reset-nav-date"${navDateScope==='latest'?' disabled':''}>恢复最新</button></span></label>
    <details class="compact-more-filters"${moreFiltersOpen?' open':''}><summary>更多筛选${moreFilterCount ? `（${moreFilterCount}）` : ''}</summary><div class="compact-filter-panel">
    <label>基金范围<select id="decision-pool"><option value="current"${lifecyclePoolScope === "current" ? " selected" : ""}>当前基金</option><option value="history"${lifecyclePoolScope === "history" ? " selected" : ""}>含已退出 · 历史资料</option></select></label>
    <label>成立年限<select id="decision-age"><option value="all">不限</option>${[1,3,5].map(n => `<option value="${n}"${ageFilter === String(n) ? ' selected' : ''}>满${n}年</option>`).join('')}</select></label>
    <label>数据范围<select id="decision-data"><option value="all">不限</option><option value="summary"${dataFilter === 'summary' ? ' selected' : ''}>有可用摘要</option><option value="holdings"${dataFilter === 'holdings' ? ' selected' : ''}>完整股票持仓与资产配置同报告期</option></select></label>
    ${activeCategory === 'active-equity' ? `<div class="compact-profile-filters">${convert(classificationHeader('sector'))}${listView === 'portfolio' || !validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION) ? '' : convert(classificationHeader('industry'))}</div>` : ''}
    </div></details>`;
  if (joint) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    const next = template.content.querySelector('.joint-filter-controls');
    joint.querySelector('summary').textContent = next.querySelector('summary').textContent;
    joint.querySelector('.joint-filter-panel p').textContent = next.querySelector('.joint-filter-panel p').textContent;
    joint.querySelector('#joint-size-filter').previousSibling.textContent = next.querySelector('#joint-size-filter').previousSibling.textContent;
    for (const input of next.querySelectorAll('input, select')) {
      const existing = joint.querySelector(`#${input.id}`);
      existing.disabled = input.disabled;
      if (existing !== document.activeElement && existing.value !== input.value) existing.value = input.value;
    }
    // Keep the controls mounted so native Tab can advance after applying a value.
    while (joint.previousElementSibling) joint.previousElementSibling.remove();
    while (joint.nextElementSibling) joint.nextElementSibling.remove();
    if (next.previousElementSibling) joint.before(next.previousElementSibling);
    while (next.nextElementSibling) target.append(next.nextElementSibling);
  } else {
    target.innerHTML = markup;
  }
  document.querySelector('#page-size').value = String(PAGE_SIZE);
  document.querySelector('#mobile-category').value = activeCategory;
  const sortColumns = listView === 'complete' ? [...visiblePeriods(), ['ytd', '今年以来']].flatMap(([key,label]) => [[key, `${label}收益`, 'return'], [key, `${label}回撤`, 'drawdown']]) : decisionColumns().filter(c=>c[2]);
  const classificationSorted = activeCategory === 'active-equity' && Boolean(classificationRankState.name);
  const historicalFunds = isHistoricalDate() ? (visible ?? filteredFunds()) : [];
  const historicalSortUnavailable = isHistoricalDate() && !historicalSortReady(historicalFunds);
  document.querySelector('#mobile-sort').innerHTML = (classificationSorted ? `<option value="classification" disabled selected>${escapeHtml(sortSummaryText())}</option>` : '') + '<option value="">默认排序</option>' + sortColumns.flatMap(([key,label,metric])=>['desc','asc'].map(dir=>`<option${historicalSortUnavailable && navSortKey(key,metric) ? ' disabled' : ''} value="${key}:${metric}:${dir}"${!classificationSorted&&sortState.key===key&&sortState.metric===metric&&sortState.direction===dir?' selected':''}>${escapeHtml(label.split(' / ')[0])} ${metric==='drawdown'||['risk1y','current_drawdown'].includes(key) ? (dir==='desc'?'损失较小优先':'损失较大优先') : (dir==='desc'?'高→低':'低→高')}</option>`)).join('');
  const sortLabel = document.querySelector('#list-sort-state');
  if (sortLabel) sortLabel.textContent = sortSummaryText() + ` · 净值截止日 ${chosenNavDate()}`;
  renderHistoricalNote(historicalFunds);
  document.querySelectorAll('[data-view]').forEach(b => { const active = b.dataset.view === listView; b.classList.toggle('active', active); b.setAttribute('aria-pressed', String(active)); });
  document.querySelector('#decision-columns').innerHTML = categoryDecisionColumns().map(([key,label]) => `<label><input type="checkbox" data-column="${key}"${hiddenDecisionColumns.has(key) ? '' : ' checked'}>${label}</label>`).join('');
  document.querySelectorAll('[data-list-period]').forEach(button => {
    const active = listView === 'complete' && button.dataset.listPeriod === listPeriodMode;
    button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
  });
  const selected = [
    ['search',search.value.trim()],
    ['pool',lifecyclePoolScope === 'history' ? '含已退出基金' : ''],
    ['size',fundSizeFilterState !== 'all' ? FUND_SIZE_FILTERS.find(([key])=>key===fundSizeFilterState)?.[1] : ''],
    ['return',minimumReturnFilter !== '' ? `${[...PERIOD_SETS.short,...PERIOD_SETS.long,['ytd','今年以来']].find(([k])=>k===jointFilterPeriod)?.[1]}收益≥${minimumReturnFilter}%` : ''],
    ['drawdown',maximumDrawdownFilter !== '' ? `${[...PERIOD_SETS.short,...PERIOD_SETS.long,['ytd','今年以来']].find(([k])=>k===jointFilterPeriod)?.[1]}回撤幅度≤${maximumDrawdownFilter}%` : ''],
    ['date',navDateScope !== 'latest' ? `截至 ${navDateScope}` : ''],
    ['age',ageFilter !== 'all' ? `满${ageFilter}年` : ''],
    ['data',dataFilter === 'summary' ? '有可用摘要' : dataFilter === 'holdings' ? '完整股票持仓与资产配置同报告期' : ''],
    ['industry',classificationRankState.name ? `${classificationRankState.name} ${classificationRankState.direction === 'desc' ? '↓' : '↑'}` : ''],
    ['profile',activeEquityProfileFilter !== 'all' ? activeEquityProfileFilter.split(':')[1] : ''],
    ['subtype',filter.value !== 'all' ? filter.selectedOptions[0]?.textContent : ''],
    ['sort',!classificationRankState.name && sortState.key ? '自选排序' : '']
  ].filter(([,label])=>label);
  const selectedHost = document.querySelector('#selected-filters');
  selectedHost.hidden = !selected.length;
  selectedHost.innerHTML = selected.length ? `<span>已选</span>${selected.map(([key,label]) => `<button type="button" class="filter-chip" data-reset-filter="${key}" aria-label="取消${escapeHtml(label)}">${escapeHtml(label)} <span aria-hidden="true">×</span></button>`).join('')}` : '';
}

function syncTopScrollbar() {
  const top = document.querySelector('#table-top-scroll'), wrap = document.querySelector('.fund-list-wrap');
  const width = wrap.scrollWidth, visibleWidth = wrap.clientWidth;
  if (top.firstElementChild.style.width !== width+'px') top.firstElementChild.style.width = width+'px';
  const hasOverflow = width > visibleWidth + 1;
  top.hidden = !hasOverflow;
  document.querySelector('.table-scroll-hint')?.classList?.toggle('has-table-overflow', hasOverflow);
}

document.querySelector('#table-top-scroll').addEventListener('scroll', event => { document.querySelector('.fund-list-wrap').scrollLeft = event.target.scrollLeft; });
document.querySelector('.fund-list-wrap').addEventListener('scroll', event => { document.querySelector('#table-top-scroll').scrollLeft = event.target.scrollLeft; });
window.addEventListener('resize', syncTopScrollbar);
function isJointThreshold(input) {
  return input.id === 'joint-min-return' || input.id === 'joint-max-drawdown';
}

function editJointThreshold(input, reportError = false) {
  const isReturn = input.id === 'joint-min-return';
  const value = numericFilterValue(input.value);
  const invalid = input.validity.badInput || (input.value !== '' && value === null) || (!isReturn && value !== null && value < 0);
  input.setCustomValidity(invalid ? '请输入有效数值；回撤幅度不能为负。' : '');
  if (invalid) {
    if (reportError) input.reportValidity();
    return;
  }
  const next = value === null ? '' : String(value);
  if (next === (isReturn ? minimumReturnFilter : maximumDrawdownFilter)) return;
  if (isReturn) minimumReturnFilter = next;
  else maximumDrawdownFilter = next;
  currentPage = 1;
  // Allow Tab into the next empty field without rebuilding the table mid-keystroke.
  clearTimeout(jointInputTimer);
  const renderAtInput = listRenderRequest;
  jointInputTimer = setTimeout(() => {
    if (listRenderRequest === renderAtInput) renderFunds();
  }, isReturn && maximumDrawdownFilter === '' ? 350 : 160);
}

document.addEventListener('input', event => {
  if (!event.isComposing && isJointThreshold(event.target)) editJointThreshold(event.target);
});
document.addEventListener('change', event => {
  const target = event.target;
  if (target.id === 'mobile-category') { document.querySelector(`[data-category="${target.value}"]`)?.click(); return; }
  if (target.id === 'mobile-sort') { const [key,metric,direction]=target.value.split(':');sortState={key:key||null,metric:metric||'return',direction:direction||'desc'};classificationRankState.name='';currentPage=1;renderFunds();return; }
  if (target.id === 'joint-filter-period') jointFilterPeriod = target.value;
  else if (target.id === 'joint-size-filter') fundSizeFilterState = target.value;
  else if (isJointThreshold(target)) { editJointThreshold(target, true); return; }
  else if (target.id === 'page-size') PAGE_SIZE = Number(target.value);
  else if (target.id === 'decision-pool') { lifecyclePoolScope = target.value; updateSubtypeFilter(); updateListCopy(); }
  else if (target.id === 'decision-navdate') {
    if (!target.value) navDateScope = 'latest';
    else {
      target.setCustomValidity(validCutoff(target.value) ? '' : '请选择不晚于最新净值日的有效日期。');
      if (!target.reportValidity()) return;
      navDateScope = target.value === latestNavDate() ? 'latest' : target.value;
      if (navSortKey()) clearSort();
    }
  }
  else if (target.id === 'decision-age') ageFilter = target.value;
  else if (target.id === 'decision-data') dataFilter = target.value;
  else if (target.dataset.column) { if (target.checked) hiddenDecisionColumns.delete(target.dataset.column); else { hiddenDecisionColumns.add(target.dataset.column); if (sortState.key === target.dataset.column) clearSort(); } }
  else return;
  currentPage = 1; renderFunds();
});
document.addEventListener('click', event => {
  if (event.target.closest('[data-clear-joint-performance]')) { minimumReturnFilter = ''; maximumDrawdownFilter = ''; currentPage = 1; renderFunds(); return; }
  const reset = event.target.closest('[data-reset-filter]');
  if (reset) { resetFilter(reset.dataset.resetFilter); renderFunds(); return; }
  if (event.target.closest('#reset-nav-date')) { resetFilter('date'); renderFunds(); return; }
  if (event.target.closest('#reset-display-settings')) { resetDisplaySettings(); renderFunds(); return; }
  if (event.target.closest('#retry-historical-nav')) { historicalNavErrors.delete(navDateScope); const cache = historicalNavCache.get(navDateScope); if (cache) for (const [code, item] of Object.entries(cache)) if (item.error) delete cache[code]; window.DesktopNav.clearFailures(); renderFunds(); return; }
  if (event.target.closest('[data-open-weight-sort]')) {
    const panel = document.querySelector('#decision-filters .compact-more-filters');
    if (!panel.getClientRects().length) document.querySelector('#mobile-filter-toggle')?.click();
    panel.open = true;
    if (validHomepageFundMap(window.FUND_STOCK_CLASSIFICATION)) {
      panel.querySelector('#header-industry-name')?.focus();
    } else {
      requestStockClassification();
      renderDecisionControls();
      document.querySelector('#decision-filters .compact-more-filters summary')?.focus();
    }
    return;
  }
  const classificationLoad = event.target.closest('[data-load-classification]');
  if (classificationLoad && !classificationLoad.disabled) { requestStockClassification(); renderFunds(); return; }
  if (event.target.closest('[data-retry-profiles]')) { requestActiveEquityProfiles(); renderFunds(); return; }
  if (event.target.closest('[data-clear-profile-filter]')) { activeEquityProfileFilter = 'all'; renderFunds(); return; }
  if (event.target.id === 'retry-classification-summary') { requestClassificationSummary(); renderFunds(); return; }
  if (event.target.id === 'retry-full-catalog') { fullCatalogError = null; renderFunds(); return; }
  if (event.target.id === 'retry-fund-catalog') { initializeCatalog(); return; }
  if (event.target.id === 'retry-research-summary' || event.target.closest('[data-summary-retry]')) { researchSummaryError = null; renderFunds(); return; }
  if (event.target.id === 'mobile-filter-toggle') { const open=document.body.classList.toggle('mobile-filters-open');event.target.setAttribute('aria-expanded',String(open)); }
  const view = event.target.closest('[data-view]');
  if (view || event.target.id === 'show-complete') { listView = view?.dataset.view || 'complete'; hiddenDecisionColumns.clear(); clearSort(); currentPage=1; renderFunds(); }
  if (event.target.closest('#clear-decision-filters')) { resetFilters(); renderFunds(); }
  const direction = event.target.closest('#decision-filters [data-classification-direction-level]');
  if (direction && !direction.disabled) { cycleClassificationSort(); currentPage=1; renderFunds(); }
}, false);
document.addEventListener('click', event => {
  const link = event.target.closest('a[href*="fund.html?"]');
  if (!link) return;
  const url = new URL(link.href, window.location.href), saved = new URLSearchParams(window.location.search);
  saved.set('scroll', String(Math.round(window.scrollY)));
  url.searchParams.set('list', saved.toString()); link.setAttribute('href', `fund.html?${url.searchParams}`);
}, true);

grid.addEventListener("click", (event) => {
  const button = event.target.closest(".mobile-card-toggle");
  if (!button) return;
  const row = button.closest("tr");
  const expanded = !row.classList.contains("mobile-expanded");
  row.classList.toggle("mobile-expanded", expanded);
  button.setAttribute("aria-expanded", String(expanded));
  button.setAttribute("aria-label", expanded ? "收起更多指标" : "展开更多指标");
  button.textContent = expanded ? "收起" : "更多";
});


function visiblePeriods(){return activeCategory==='active-equity'?[...PERIOD_SETS[listPeriodMode],['tenure','现任经理任期']]:PERIOD_SETS[listPeriodMode];}
function categoryDecisionColumns(){
  if(activeCategory==='active-equity'&&listView==='portfolio')return [['size','合计规模','decision'],['exposure','股票仓位'],['industry','主要行业'],['concentration','前十大权重'],['duration','完整持仓日期']];
  if(activeCategory==='pure-bond'){
    if(listView==='portfolio')return [['size','合计规模','decision'],['bond_structure','券种分布'],['concentration','杠杆'],['duration','披露久期']];
    if(listView==='changes')return [['size_change','规模变化','decision'],['bond_change','券种权重变化'],['leverage_change','杠杆变化'],['duration_change','披露久期变化']];
  }
  return DECISION_COLUMNS[listView]||[];
}
function viewMetric(fund){
  const data=window.FUND_VIEW_METRICS,v=data?.funds?.[fund.code];
  const valid=data?.catalog_generated_at===catalog?.generated_at&&v?.nav_date===fund.performance?.latest_date&&v?.asset_date===(fund.asset?.report_date||null)?{...v,...FundLifecycle.rankSummary(fund)}:null;
  if (!isHistoricalDate()) return valid;
  const historical=historicalMetric(fund);
  return {...(valid || {}), tenure:historical?.tenure || null, current_drawdown:historical?.current_drawdown ?? null, return_top_pct:null, drawdown_top_pct:null};
}
function managerDates(fund){
  const t = fund.listFacts && !isHistoricalDate()
    ? {managers: fund.listFacts.managerDate === (fund.asset?.report_date || null) ? fund.listFacts.managers : null}
    : viewMetric(fund)?.tenure;
  return t?.managers?.length ? `<small class="manager-tenure-dates">${t.managers.map(m=>`${escapeHtml(m.name)} ${escapeHtml(m.start||'暂无任职日期')}`).join('<br>')}</small>` : `<small class="manager-tenure-dates">${escapeHtml((fund.manager || []).join('、') || '暂无经理信息')} · 任职日期待加载</small>`;
}
let viewMetricsPromise=null,viewMetricsError=null;
// Supplementary charts have their own downloads and only start when expanded.
function updateMarketSpecialist(more, marketKey) {
  const expanded = more.open && !more.hidden;
  const pure = document.querySelector('#bond-market-overview');
  if (pure) pure.hidden = more.hidden || activeCategory !== 'pure-bond';
  const advanced = document.querySelector('#applicable-market-overview');
  if (advanced) advanced.hidden = more.hidden || activeCategory === 'pure-bond';
  const selection = activeCategory + ':' + filter.value;
  let panel = advanced?.firstElementChild;
  if (panel && (advanced.hidden || panel.dataset.selection !== selection)) {
    // A late response belongs to the previous panel, including its retry button.
    panel.hidden = true;
    panel.remove();
    panel = null;
  }
  if (!expanded) return;
  if (more.dataset.statusCategory !== marketKey) {
    more.dataset.statusCategory = marketKey;
    const oldStatus = document.querySelector('#home-market-date');
    if (oldStatus) {
      // A pending date request only writes to its still-connected target.
      const status = oldStatus.cloneNode(false);
      oldStatus.replaceWith(status);
      if (window.FundMarketStatus) void FundMarketStatus.mount(status, marketKey);
    }
  }
  if (pure && !pure.hidden) void FundMarket.mount(pure);
  if (advanced && !advanced.hidden && window.BondAdvancedUI) {
    if (!panel) {
      panel = document.createElement('div');
      panel.dataset.selection = selection;
      advanced.append(panel);
    }
    void BondAdvancedUI.mountMarket(panel, activeCategory, filter.value);
  }
}

document.querySelector('#market-specialist')?.addEventListener('toggle', event => {
  if (event.currentTarget.open && catalog) updateViewPanels();
});

function updateViewPanels(){
  const marketKey = activeCategory === 'hybrid-bond' ? (filter.value === 'primary_bond' ? 'primary-bond' : filter.value === 'secondary_bond' ? 'secondary-bond' : 'hybrid-bond') : activeCategory;
  const disclosure = document.querySelector('#home-market-research');
  if (disclosure) {
    disclosure.hidden = !['pure-bond','hybrid-bond','convertible-bond','active-equity'].includes(activeCategory);
    disclosure.dataset.pendingGroup = marketKey === 'hybrid-bond' ? 'mixed' : 'funds';
    const context = document.querySelector('#category-market-content');
    const onIndustry = window.EquityIndustryTabs?.refresh(marketKey==='active-equity'&&!isHistoricalDate());
    if (context && !disclosure.hidden && !onIndustry) CategoryMarket.update(context, marketKey, isHistoricalDate() ? chosenNavDate() : '', catalog?.generated_at, value => {
      filter.value = value;
      filter.dispatchEvent(new Event('change', {bubbles:true}));
    }, activeCategory === 'pure-bond' ? {pure_bond_long:'中长期纯债',pure_bond_short:'短期纯债'}[filter.value] : null);
    const more = document.querySelector('#market-specialist');
    if (more) {
      more.hidden = disclosure.hidden || marketKey === 'hybrid-bond' || isHistoricalDate() || Boolean(onIndustry);
      updateMarketSpecialist(more, marketKey);
    }
    if (!disclosure.hidden && disclosure.dataset.category !== marketKey) {
      disclosure.dataset.category = marketKey;
      const title = activeCategory === 'hybrid-bond' && filter.value === 'all' ? '混合债基市场（一级 / 二级）' : marketKey === 'primary-bond' ? '一级债基市场' : marketKey === 'secondary-bond' ? '二级债基市场' : `${CATEGORY_LABELS[activeCategory]}市场`;
      document.querySelector('#home-market-summary').textContent = window.EquityIndustryTabs&&marketKey==='active-equity'?'主动权益基金':`${title}概览`;
    }
  }
  if(catalog?.homePerformance || viewMetricsPromise||viewMetricsError||window.FUND_VIEW_METRICS?.catalog_generated_at===catalog?.generated_at)return;
  viewMetricsPromise=loadHomepageScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_view_metrics.js?v=${encodeURIComponent(catalog?.generated_at||'')}`,'任期与披露变化',()=>window.FUND_VIEW_METRICS?.catalog_generated_at===catalog?.generated_at?window.FUND_VIEW_METRICS:null)
    .then(()=>renderFunds()).catch(e=>{viewMetricsError=e;const status=document.querySelector('#view-metrics-status');if(status){status.hidden=false;status.innerHTML=`${escapeHtml(e.message)} <button type="button" data-view-metrics-retry>重试</button>`;status.querySelector('button').addEventListener('click',()=>{viewMetricsError=null;viewMetricsPromise=null;status.hidden=true;updateViewPanels();});}});
}

let indexedFunds, indexByCode;
function fundCodeIndex() {
  if (funds !== indexedFunds) {
    indexByCode = new Map();
    for (const fund of funds) indexByCode.set(fund.code,fund);
    indexedFunds = funds;
  }
  return indexByCode;
}

function bindFundComparisonSelection() {
  const toolbar=document.querySelector('#pagination-comparison-slot');if(!toolbar)return;
  if(activeCategory==='all'){
    selectedComparisonCodes.clear();
    toolbar.replaceChildren();
    grid.querySelectorAll('.fund-compare-select').forEach(label=>label.remove());
    saveListQuery();return;
  }
  const byCode = fundCodeIndex();
  let group = null;
  for (const code of selectedComparisonCodes) {
    const fund=byCode.get(code);
    const candidate=FundLifecycle.comparisonGroup(fund);
    if(fund?.category!==activeCategory || !candidate || (group && candidate!==group) || !FundLifecycle.currentCompareEligible(code)) {
      selectedComparisonCodes.delete(code);
    } else {
      group=candidate;
    }
  }
  if(!toolbar.querySelector('[data-list-compare]')){
    toolbar.insertAdjacentHTML('beforeend','<span class="list-compare-actions" data-list-compare hidden><button type="button" data-list-compare-run disabled>比较已选</button><button type="button" data-list-compare-clear>清空选择</button><span data-list-compare-status role="status"></span></span>');
    toolbar.querySelector('[data-list-compare-run]').addEventListener('click',()=>{if(selectedComparisonCodes.size>=2){const saved=new URLSearchParams(window.location.search);saved.set('scroll',String(Math.round(window.scrollY)));window.location.href='compare.html?codes='+encodeURIComponent([...selectedComparisonCodes].join(','))+'&navDate='+encodeURIComponent(navDateScope)+'&list='+encodeURIComponent(saved.toString());}});
    toolbar.querySelector('[data-list-compare-clear]').addEventListener('click',()=>{selectedComparisonCodes.clear();bindFundComparisonSelection();});
  }
  saveListQuery();
  const box=toolbar.querySelector('[data-list-compare]');box.hidden=!selectedComparisonCodes.size;
  const run=box.querySelector('[data-list-compare-run]');run.disabled=selectedComparisonCodes.size<2;run.textContent=`比较已选（${selectedComparisonCodes.size}）`;
  box.querySelector('[data-list-compare-status]').textContent=[...selectedComparisonCodes].map(code=>byCode.get(code)?.name||code).join('、')+(selectedComparisonCodes.size===1?' · 再选一只同类基金':'');
  grid.querySelectorAll('tr[data-fund-code]').forEach(row=>{
    let input=row.querySelector('[data-compare-select]');
    if(!input){
      const name=row.querySelector('strong')?.textContent || row.dataset.fundCode;
      row.children[0].insertAdjacentHTML('afterbegin',`<label class="fund-compare-select" title="加入基金比较"><input type="checkbox" data-compare-select aria-label="选择${escapeHtml(name)}参与比较"></label>`);
      input=row.querySelector('[data-compare-select]');
      input.addEventListener('change',()=>{if(input.checked&&selectedComparisonCodes.size<4)selectedComparisonCodes.add(row.dataset.fundCode);else selectedComparisonCodes.delete(row.dataset.fundCode);bindFundComparisonSelection();});
    }
    const fundLink = row.querySelector('a[href^="fund.html?"]');
    const fund = byCode.get(row.dataset.fundCode);
    if (fundLink && fund) {
      const next = fundHref(fund);
      if (fundLink.getAttribute('href') !== next) fundLink.href = next;
    }
    const candidate=FundLifecycle.comparisonGroup(fund);
    input.checked=selectedComparisonCodes.has(row.dataset.fundCode);
    input.disabled=!candidate||!FundLifecycle.currentCompareEligible(row.dataset.fundCode)||!input.checked&&(selectedComparisonCodes.size>=4||Boolean(group&&group!==candidate));
    input.closest('label').title=group&&candidate!==group?'可比较同一分类的基金':'加入基金比较';
  });
}

;
(function () {
  'use strict';
  const root = document.body;
  if (!root.classList.contains('desktop-home')) return;
  const header = document.querySelector('.site-header');
  const categories = document.querySelector('.research-sidebar');
  const toolbar = document.querySelector('.list-toolbar');
  const pagination = document.querySelector('.desktop-pagination-bar');
  const samples = document.querySelector('#samples');
  const tableWrap = document.querySelector('.fund-list-wrap');
  const topScroll = document.querySelector('#table-top-scroll');
  const tableHead = document.querySelector('#fund-list-head');
  const table = tableHead?.closest('table');
  const desktop = window.matchMedia('(min-width:761px)');
  if (!header || !toolbar) return;
  const sortHelp = toolbar.querySelector('.sort-help');
  const sortTrigger = document.querySelector('#sort-help-trigger');
  const sortTooltip = document.querySelector('#sort-rules-tooltip');
  if (sortHelp && sortTrigger && sortTooltip) {
    let pinned = false;
    let hovered = false;
    const show = () => {
      sortTooltip.hidden = false;
      sortTrigger.setAttribute('aria-expanded', 'true');
    };
    const hide = () => {
      pinned = false;
      sortTooltip.hidden = true;
      sortTrigger.setAttribute('aria-expanded', 'false');
    };
    sortHelp.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      hovered = true;
      show();
    });
    sortHelp.addEventListener('pointerleave', () => {
      hovered = false;
      if (!pinned && document.activeElement !== sortTrigger) hide();
    });
    sortTrigger.addEventListener('focus', show);
    sortTrigger.addEventListener('blur', () => {
      if (!pinned && !hovered) hide();
    });
    sortTrigger.addEventListener('click', () => {
      pinned = !pinned;
      if (pinned) show();
      else hide();
    });
    document.addEventListener('click', event => {
      if (!sortHelp.contains(event.target)) hide();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') hide();
    });
  }
  let scheduled = false;
  let headShift = 0;
  let scrollShift = 0;
  function setPixels(name, value) {
    const next = `${Math.ceil(value)}px`;
    if (root.style.getPropertyValue(name) === next) return false;
    root.style.setProperty(name, next);
    return true;
  }
  function positionTableHead() {
    if (!tableHead || !table || !tableWrap) return;
    if (!desktop.matches) {
      tableHead.style.removeProperty('transform');
      tableHead.classList.remove('is-frozen');
      headShift = 0;
      if (topScroll) {
        topScroll.style.removeProperty('transform');
        topScroll.classList.remove('is-frozen');
      }
      scrollShift = 0;
      setPixels('--desktop-scrollbar-space', 0);
      return;
    }
    const headRect = tableHead.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    // Keep the real header in its original table so column widths and controls stay aligned.
    // Subtract the preceding transform to prevent accumulated movement between frames.
    const naturalTop = headRect.top - headShift;
    const scrollRect = topScroll?.getBoundingClientRect();
    const showScroll = Boolean(topScroll && !topScroll.hidden && scrollRect.height > 0 && scrollRect.width > 0);
    const scrollNaturalTop = showScroll ? scrollRect.top - scrollShift : naturalTop;
    // Move the real upper scrollbar and header as one group. Their natural gap
    // includes the scrollbar itself and the table border, so the header cannot
    // paint over the drag target. Clamp the whole group to the table's end.
    const groupTop = showScroll ? Math.min(scrollNaturalTop, naturalTop) : naturalTop;
    const maxShift = Math.max(0, tableRect.bottom - headRect.height - naturalTop);
    const nextShift = Math.min(maxShift, Math.max(0, toolbar.getBoundingClientRect().bottom - groupTop));
    setPixels('--desktop-table-head-height', headRect.height);
    setPixels('--desktop-scrollbar-space', showScroll ? naturalTop - groupTop : 0);
    if (nextShift !== headShift) {
      tableHead.style.transform = nextShift ? `translateY(${nextShift}px)` : '';
      headShift = nextShift;
    }
    tableHead.classList.toggle('is-frozen', headShift > 0);
    if (topScroll) {
      const nextScrollShift = showScroll ? nextShift : 0;
      if (nextScrollShift !== scrollShift || !showScroll) {
        if (nextScrollShift) topScroll.style.transform = `translateY(${nextScrollShift}px)`;
        else topScroll.style.removeProperty('transform');
        scrollShift = nextScrollShift;
      }
      topScroll.classList.toggle('is-frozen', scrollShift > 0);
    }
  }
  function measure() {
    scheduled = false;
    // Read every box before changing inherited dimensions on the entire page.
    const dimensions = [
      ['--desktop-header-height', header], ['--desktop-category-height', categories],
      ['--desktop-toolbar-height', toolbar], ['--desktop-pagination-height', pagination]
    ].filter(([,node]) => node).map(([key,node]) => [key,node.getBoundingClientRect().height]);
    positionTableHead();
    let changed = false;
    for (const [key,height] of dimensions) if (setPixels(key,height)) changed=true;
    if (changed) schedule();
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(measure);
  }
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(schedule);
    observer.observe(header);
    if (categories) observer.observe(categories);
    observer.observe(toolbar);
    if (pagination) observer.observe(pagination);
    if (tableHead) observer.observe(tableHead);
    if (table) observer.observe(table);
    if (tableWrap) observer.observe(tableWrap);
  }
  if (samples && typeof MutationObserver === 'function') {
    const observer = new MutationObserver(schedule);
    observer.observe(samples, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  tableWrap?.addEventListener('scroll', schedule, { passive: true });
  desktop.addEventListener?.('change', schedule);
  schedule();
})();

;
/* Shared search popover, overview positioning, and data sources. */
(function(){
 'use strict';
 if(!document.body.classList.contains('desktop-home'))return;
 const top=document.querySelector('.research-sidebar'), original=document.querySelector('#fund-search'), toolbar=document.querySelector('.list-toolbar');
 if(!top||!original||!toolbar)return;
 const levels=document.querySelector('#industry-bar-controls');if(levels)toolbar.querySelector('.decision-view-switch')?.insertAdjacentElement('afterend',levels);
 const box=document.createElement('div');box.className='header-fund-search home-search-box';
 box.innerHTML='<label class="sr-only" for="header-fund-search">全站搜索基金，含历史基金</label><input id="header-fund-search" type="search" placeholder="全站搜索 · 含历史基金" aria-expanded="false" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="fund-search-suggestions"><button type="button" aria-label="清空搜索关键词">×</button>';
 top.append(box);const quick=box.querySelector('input');let anchor=original;
 const list=document.querySelector('#fund-search-suggestions');
 if(list){document.body.append(list);list.classList.add('shared-search-suggestions','home-search-box');}
 function position(){
  if(!list||list.hidden)return;
  const r=anchor.getBoundingClientRect(),h=document.querySelector('.site-header').getBoundingClientRect().height;
  if(r.bottom<h||r.top>innerHeight){
   if(document.activeElement===anchor){list.style.visibility='hidden';return;}
   closeSuggestions();return;
  }
  list.style.visibility='';
  const width=Math.min(Math.max(r.width,340),innerWidth-24);
  Object.assign(list.style,{position:'fixed',zIndex:'1200',left:Math.min(Math.max(12,r.left),innerWidth-width-12)+'px',top:r.bottom+4+'px',width:width+'px',maxHeight:Math.max(90,innerHeight-r.bottom-20)+'px',overflow:'auto'});
 }
 const priorSuggestions=renderSuggestions;
 renderSuggestions=function(input=original){
  anchor=input;
  priorSuggestions(input);
  position();
 };
 quick.addEventListener('input',event=>{
  if(event.isComposing || quick.dataset.fundComposing){if(!list.hidden)closeSuggestions();return;}
  renderSuggestions(quick);
 });
 quick.addEventListener('focus',()=>renderSuggestions(quick));
 function openHighlighted(e){
  if(e.isComposing || e.keyCode===229 || e.key!=='Enter' || list.hidden) return;
  const item=list.querySelector('.active') || list.querySelector('[role=option]');
  if(item){e.preventDefault();item.click();}
 }
 quick.addEventListener('keydown',e=>{
  if(e.isComposing || e.keyCode===229) return;
  if(e.key==='Escape'){e.preventDefault();closeSuggestions();}
  else if(e.key==='Tab') closeSuggestions();
  else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   if(list.hidden) renderSuggestions(quick);
   moveSuggestion(e.key==='ArrowDown'?1:-1);
  } else openHighlighted(e);
 });
 original.addEventListener('keydown',openHighlighted);
 box.querySelector('button').addEventListener('click',()=>{quick.value='';closeSuggestions();quick.focus();});
 window.addEventListener('scroll',position,{passive:true,capture:true});window.addEventListener('resize',position,{passive:true});
 const snapshotKey='fund.overview.return.v2',routeKey='fund.overview.route.v2';
 const read=k=>{try{return JSON.parse(sessionStorage.getItem(k)||'null');}catch{return null;}};
 const store=(k,v)=>sessionStorage.setItem(k,JSON.stringify(v));
 let route=read(routeKey),highlight=route?.action==='locate'?route.code:null,scrolled=false,restored=false;
 const oldCore=allFundCoreCell;
 allFundCoreCell=function(f){const holder=document.createElement('div');holder.innerHTML=oldCore(f);holder.querySelectorAll('[data-industry-code]').forEach(x=>x.remove());return holder.innerHTML+(activeCategory==='all'?`<a class="locate-fund-category" href="index.html?category=${encodeURIComponent(f.category)}" data-locate-code="${f.code}">定位到分类列表 ↗</a>`:'');};
 const back=document.createElement('button');back.type='button';back.className='overview-return-button';back.textContent='返回基金总览';back.hidden=true;
 (toolbar.querySelector('.column-settings')||toolbar.querySelector('#clear-decision-filters'))?.insertAdjacentElement('afterend',back);
 function snapshot(){const wrap=document.querySelector('.fund-list-wrap');return {query:window.location.search,page:currentPage,scroll:window.scrollY,left:wrap?.scrollLeft||0};}
 document.addEventListener('click',e=>{
  const link=e.target.closest('[data-locate-code]');if(!link)return;
  const f=funds.find(x=>x.code===link.dataset.locateCode);if(!f)return;e.preventDefault();store(snapshotKey,snapshot());store(routeKey,{action:'locate',code:f.code});
  const url=new URL(window.location.href);url.pathname=url.pathname.replace(/[^/]*$/,'index.html');url.searchParams.set('category',f.category);url.searchParams.set('page','1');
  for(const k of ['q','size','subtype','profile','age','data'])url.searchParams.delete(k);
  url.hash='samples';window.location.assign(url.pathname+url.search+url.hash);
 });
 back.addEventListener('click',()=>{const saved=read(snapshotKey);if(!saved)return;store(routeKey,{action:'return',saved});window.location.assign('index.html'+saved.query);});
 let changing=false;
 function synchronize(){
  back.hidden=activeCategory==='all'||!read(snapshotKey);
  if(changing||!funds.length)return;
  if(route?.action==='return'&&!restored){const saved=route.saved;restored=true;changing=true;currentPage=saved.page;renderFunds();changing=false;requestAnimationFrame(()=>{const wrap=document.querySelector('.fund-list-wrap');if(wrap)wrap.scrollLeft=saved.left;window.scrollTo(0,saved.scroll);});sessionStorage.removeItem(routeKey);sessionStorage.removeItem(snapshotKey);route=null;}
  if(highlight){
   const rows=filteredFunds(),i=rows.findIndex(x=>x.code===highlight);
   if(i<0){
    const fund=funds.find(f=>f.code===highlight),cutoff=chosenNavDate();
    let notice=document.querySelector('#locate-fund-status');
    if(!notice){notice=document.createElement('p');notice.id='locate-fund-status';notice.className='method-note';notice.setAttribute('role','status');document.querySelector('.list-status-row')?.insertAdjacentElement('afterend',notice);}
    notice.textContent=fund?.inception_date&&cutoff<fund.inception_date
     ? `${FundResearch.portfolioName?.(fund)||fund.name}于${fund.inception_date}成立；截止${cutoff}尚未成立，无该时点净值。已保留截止日。`
     : '目标基金不在当前截止日及筛选条件的候选列表中；已保留当前条件。';
    return;
   }
   document.querySelector('#locate-fund-status')?.remove();
   const wanted=Math.floor(i/PAGE_SIZE)+1;
   if(currentPage!==wanted){changing=true;currentPage=wanted;renderFunds();changing=false;}
   const link=document.querySelector('#fund-grid a[href*="code='+highlight+'"]'),row=link?.closest('tr');
   if(row){row.classList.add('located-fund-row');if(!scrolled){scrolled=true;requestAnimationFrame(()=>row.scrollIntoView({block:'center'}));}}
   sessionStorage.removeItem(routeKey);
  }
 }
 document.addEventListener('click',e=>{if(e.target.closest('[data-page],[data-sort-key],[data-classification-direction-level],#clear-decision-filters')){highlight=null;document.querySelectorAll('.located-fund-row').forEach(x=>x.classList.remove('located-fund-row'));}});
 document.addEventListener('change',e=>{if(e.target.closest('.list-toolbar,#fund-list-head'))highlight=null;});
 new MutationObserver(synchronize).observe(document.querySelector('#fund-grid'),{childList:true});
 synchronize();
})();

;
/* Additional facts use only saved disclosure records, never model inference. */
(function(){
 'use strict';if(!document.body.classList.contains('desktop-detail'))return;
 const root=document.querySelector('#fund-page');if(!root)return;
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const finite=x=>typeof x==='number'&&Number.isFinite(x);
 const percent=x=>{if(!finite(x))return '—';const n=Number((x*100).toFixed(2));return n===0?'0%':n.toFixed(2)+'%';};
 const difference=x=>finite(x)?(Math.abs(x)<.00005?'0':(x>0?'+':'')+(x*100).toFixed(2)):'—';
 const known=name=>!/(未知|未映射|未分类|unknown|unmapped)/i.test(name);
 if(typeof renderPairProfileComparison==='function'){
  const previous=renderPairProfileComparison;
  renderPairProfileComparison=function(left,right,key,base,peer,errors){
   let html=previous(left,right,key,base,peer,errors),a=left?.windows?.[key]?.industry,b=right?.windows?.[key]?.industry;
   if(!a||!b)return html;
   const labels=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(known),common=labels.filter(k=>(a[k]||0)>0&&(b[k]||0)>0).sort((x,y)=>Math.min(b[y]||0,a[y]||0)-Math.min(b[x]||0,a[x]||0)).slice(0,3),differences=labels.map(k=>({k,d:(a[k]||0)-(b[k]||0)})).sort((x,y)=>Math.abs(y.d)-Math.abs(x.d)).slice(0,3);
   const unknown=[a,b].map(v=>Object.entries(v).filter(([k])=>!known(k)).reduce((s,[,v])=>s+v,0));
   const facts=`<div class="profile-source-strip"><span>共同较重行业：<strong>${common.length?common.map(esc).join('、'):'暂无共同较重行业'}</strong></span><span>A股内部行业占比差：${differences.map(x=>`${esc(x.k)} ${difference(x.d)}个百分点`).join('；')}</span>${unknown.some(x=>x>0)?`<span>未映射行业：${percent(unknown[0])} ／ ${percent(unknown[1])}；共同点只列已识别行业。</span>`:''}</div>`;
   return facts+html;
  };
 }
 function mount(){
  const host=root.querySelector('[data-historical-profile]');if(!host||host.querySelector('[data-custom-profile-facts]'))return;
  const code=host.dataset.historicalProfile,r=window.FUND_PROFILE_DETAILS?.[code];if(!r?.history?.length)return;
  const dates=r.history.map(x=>x.date).sort(),panel=document.createElement('details');panel.className='subpanel profile-comparison-diagnostics';panel.dataset.customProfileFacts=code;
  panel.innerHTML=`<summary>自选区间 · 单基金完整披露记录</summary><p>筛选已有完整披露日期；此区间独立于上方相似基金的预设比较窗口。</p><div class="compare-controls"><label>开始日期 <input type="date" data-profile-from min="${dates[0]}" max="${r.as_of}" value="${dates[0]}"></label><label>结束日期 <input type="date" data-profile-to min="${dates[0]}" max="${r.as_of}" value="${dates.at(-1)}"></label></div><div data-custom-profile-output></div><div data-profile-change-output></div>`;
  host.append(panel);
  function update(){
   const from=panel.querySelector('[data-profile-from]').value,to=panel.querySelector('[data-profile-to]').value,out=panel.querySelector('[data-custom-profile-output]');
   if(!from||!to||from>to||to>r.as_of){out.textContent='请选择有效日期区间，结束日不晚于'+r.as_of+'。';return;}
   const rows=r.history.filter(p=>p.date>=from&&p.date<=to),fields=[['market_cap','持仓公司市值'],['pb','市净率'],['roe','持仓公司净资产收益率'],['concentration','前十大A股占A股比例'],['persistence','持股留存']];
   const value=(p,k)=>typeof profilePairMetricValue==='function'?profilePairMetricValue(k,p.values?.[k]):String(p.values?.[k]??'—');
   out.innerHTML=`<p class="method-note">实际纳入 ${rows.length} 期${rows.length?' · '+rows[0].date+' 至 '+rows.at(-1).date:''}。</p><div class="table-scroll"><table class="research-table"><thead><tr><th>完整披露</th><th>公告日期</th>${fields.map(([,n])=>'<th>'+n+'</th>').join('')}</tr></thead><tbody>${rows.map(p=>`<tr><td>${p.date}</td><td>${esc(p.announcement||'—')}</td>${fields.map(([k])=>'<td>'+esc(value(p,k))+'</td>').join('')}</tr>`).join('')||'<tr><td colspan="7">所选区间没有完整披露。</td></tr>'}</tbody></table></div>`;
  }
  panel.querySelectorAll('input').forEach(e=>e.addEventListener('change',update));update();
  const load=()=>{
   const out=panel.querySelector('[data-profile-change-output]');out.textContent='正在加载披露变化记录…';
   loadDataScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/profile_changes/'+encodeURIComponent(code)+'.js','披露变化记录',()=>window.FUND_PROFILE_CHANGES?.[code]).then(data=>{
    const e=data.latest_change;if(!e){out.textContent='目前仅有一期或没有可比完整披露，保留当期事实。';return;}
    out.innerHTML=`<h4>最新完整披露变化（独立于上方自选区间） · ${esc(e.previous_date)} → ${esc(e.report_date)}</h4><p>${e.manager_changed?'期间经理结构变化；':''}以下为两期行业占净值比例之差；例如20%减10%=+10个百分点，并非相对增长10%。</p><div class="table-scroll"><table class="research-table"><thead><tr><th>行业</th><th>上期</th><th>本期</th><th>权重之差（百分点）</th></tr></thead><tbody>${e.industries.map(x=>`<tr><td>${esc(x.name)}</td><td>${percent(x.previous)}</td><td>${percent(x.current)}</td><td>${difference(x.change)}</td></tr>`).join('')}</tbody></table></div><p class="method-note">按已披露组合计算，包含价格与资产规模影响。事件版本 ${esc(e.id.slice(0,12))}。</p>`;
   }).catch(error=>{out.textContent='披露变化记录尚未加载：'+error.message+'。';const b=document.createElement('button');b.textContent='重试';b.onclick=load;out.append(b);});
  };
  let loaded=false;panel.addEventListener('toggle',()=>{if(panel.open&&!loaded){loaded=true;load();}});
 }
 new MutationObserver(mount).observe(root,{childList:true,subtree:true});mount();
})();

;
/* Shared navigation, data coverage and the compact category overview. */
(function () {
  'use strict';
  const $ = (s,el=document) => el.querySelector(s);
  const esc = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const count = x => Number.isFinite(x)?x.toLocaleString('zh-CN'):'—';
  const rate = (x,signed=false,digits=2) => Number.isFinite(x)?(signed && x>0 ? '+' : '')+(100*x).toFixed(digits)+'%':'—';
  const status=$('[data-wb-status]'), pulse=$('#wb-pulse');
  const source='https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/research_coverage.js?v=m2-12f';
  const label={equity:'主动权益',pure:'纯债基金',first:'一级债基',second:'二级债基',cb:'转债基金'};
  const destination={equity:'active-equity',pure:'pure-bond',first:'hybrid-bond',second:'hybrid-bond',cb:'convertible-bond'};
  const periods={'1w':'近一周','1m':'近一月','3m':'近三月'};
  if(!status)return;
  const getPeriod=()=>new URL(location.href).searchParams.get('marketPeriod');
  let period=Object.hasOwn(periods,getPeriod())?getPeriod():'1m', pending=null, data=null;
  const modal=document.createElement('dialog');
  modal.className='wb-dialog';modal.setAttribute('aria-labelledby','wb-dialog-title');
  modal.innerHTML=`<header><h2 id="wb-dialog-title">数据更新进度</h2><button type="button" data-dismiss aria-label="关闭数据更新进度">×</button></header><div data-wb-body></div>`;
  const body=$('[data-wb-body]',modal);
  document.body.append(modal);
  function load() {
    if(pending)return pending;
    pending=new Promise((resolve,reject)=>{
      const early=window.homeCoverageRequest;
      if(early)delete window.homeCoverageRequest;
      const element=early||document.createElement('script');
      let done=false;
      function complete(ok){
        if(done)return;done=true;
        clearTimeout(timer);element.remove();
        const value=window.FUND_RESEARCH_COVERAGE;
        if(ok && value?.schema===1 && value.layers && value.windows){
          data=value;resolve(value);
        }else {pending=null;reject(new Error('数据进度暂时无法加载。'));}
      }
      const timer=setTimeout(()=>complete(false),11000);
      if(early?.dataset.loaded) {
        queueMicrotask(()=>complete(early.dataset.loaded==='yes'));
        return;
      }
      element.onload=()=>complete(true);element.onerror=()=>complete(false);
      if(!early){
        element.async=true;element.src=source;
        document.head.append(element);
      }
    });
    window.WorkbenchCoverageReady=pending.catch(()=>null);
    return pending;
  }
  function statusContent(d) {
    const modules=d.modules||{},reports=modules.disclosures||{};
    const labels={assets:'季度资产配置',top10:'季度前十大',full:'半年报及年报完整持仓'};
    const disclosureRows=Object.keys(labels).filter(key=>reports[key]).map(key=>{
      const item=reports[key];
      const n=x=>Number.isInteger(x)?count(x):'待核';
      return `<div><b>${labels[key]}</b><span>${esc(item.report||'日期待核')}</span>
        <span>处理 ${n(item.completed)} / ${n(item.total)}</span>
        <small>${item.waiting?`已退出 ${n(item.exited)} · 最后运作期 ${n(item.final)} · `:''}仍待核 ${n(item.unresolved)}</small></div>`;
    }).join('');
    const method=window.FundResearch?.durationM2;
    const m2=method?.matches(d),carry=method?.carry(d,d.layers.duration?.end),inputs=method?.inputCarry(d,d.layers.duration?.end);
    const lines=[
      ['visible','列表净值','默认可见基金'],
      ['nav','全目录净值','含未在列表展示的类别'],
      ['brinson','Brinson','主动权益全研究池'],
      ['filter','卡尔曼仓位','主动权益全研究池'],
      ['holdings','个股估计','已匹配日期与模型版本'],
      ['duration','纯债久期',m2?'M2 · 纯债全研究池':'纯债全研究池']
    ];
    const missing=Object.keys(d.missingFactors||{});
    const market=d.windows['1m']?.end;
    const latest=(name,date)=>`<div><span>${name}</span><b class="${date && date<d.asOf?'wb-behind':''}">${esc(date||'待核')}</b></div>`;
    return `<p class="wb-dialog-intro">净值目标日 <b>${esc(d.asOf)}</b>。下表按各模块的实际末日统计，分母为该行的完整研究范围。</p>
      <div class="wb-coverage">
        <div class="wb-coverage-line wb-legend"><span>研究范围</span><span>最新末日</span><span>到该日 / 总数</span></div>
        ${lines.map(([key,name,scope])=>{
          const s=d.layers[key];const delayed=s.end<d.asOf;
          return `<div class="wb-coverage-line"><span><b>${name}</b><small>${scope}</small></span>
            <span class="${delayed?'wb-behind':''}">${esc(s.end||'待核')}</span>
            <span><b>${count(s.atEnd)} / ${count(s.total)}</b>
              <i><em style="width:${s.total?s.atEnd/s.total*100:0}%"></em></i>
              <small>较早 ${count(s.available-s.atEnd)} · 暂无 ${count(s.total-s.available)}</small></span></div>`;
        }).join('')}
      </div>
      <div class="wb-secondary">${latest('分类市场概览',market)}${latest('基金优选共同日',d.selection)}
      ${latest('纯债五因子归因',d.bondAttribution)}${latest(m2?'久期指数收盘价共同日':'纯债因子共同日',d.factorThrough)}
      ${latest('持股走势行情',modules.priceAt)}${latest('基金披露画像',modules.profileAt)}</div>
      ${disclosureRows?`<details class="wb-reports"><summary>查看披露进度${reports.assets?.unresolved?' · 季度资产配置仍待核 '+count(reports.assets.unresolved):''}</summary>
        ${disclosureRows}<p>各模块的适用范围不同。已处理含经核实无持仓、无需查询等情形，不等同于实际有持仓的基金数量。</p></details>`:''}
      ${carry?`<p class="wb-caution" data-duration-carry>纯债久期估计至 ${esc(d.layers.duration.end||'待核')}。${esc(carry)}</p>`:''}
      ${inputs?`<details class="wb-reports" data-duration-input-carry><summary>查看指数修正久期沿用情况</summary><p>${esc(inputs)}</p></details>`:''}
      ${missing.length?`<p class="wb-caution">纯债久期已算至 ${esc(d.layers.duration.end||'待核')}。${missing.map(c=>(['CBA15321.CS','CBA15331.CS','CBA26401.CS'].includes(c)?'二级资本债指数 ':'')+esc(c)+(d.missingFactors[c]?'（行情至 '+esc(d.missingFactors[c])+'）':'')).join('、')} 后续行情待补，自动更新将继续重试。</p>`:''}
      <p class="wb-dialog-foot">${count(d.discontinuous)} 只基金的归因历史有缺口，仅在连续区间内累计。仓位是模型估计，完整持仓以基金公告为准。此处日期指观察日，各模块发布时刻可能不同。</p>`;
  }
  function refresh(force=false) {
    if(force){pending=null;}
    if(modal.open)body.innerHTML='<p role="status">正在核对各模块的数据日期…</p>';
    load().then(d=>{
      if(modal.open)body.innerHTML=statusContent(d);
      status.dataset.state=Object.values(d.layers).some(layer=>layer.end<d.asOf||layer.atTarget!==layer.total)?'partial':'ok';
      $('time',status).textContent=d.asOf;
      $('b',status).textContent='数据进度';
      status.title='净值目标日 '+d.asOf+'，查看模块覆盖与缺口';
      paintPulse();
    }).catch(()=>{
      if(pulse)delete document.documentElement.dataset.awaitingCoverage;
      status.dataset.state='unknown';
      if(modal.open)body.innerHTML='<p role="alert">进度暂时无法核对。已加载的基金数据仍可查看。</p><button type="button" data-retry>重新加载进度</button>';
    });
  }
  status.addEventListener('click',()=>{modal.showModal();refresh();});
  modal.addEventListener('click',e=>{
    if(e.target.closest('[data-dismiss]'))modal.close();
    if(e.target.closest('[data-retry]'))refresh(true);
    if(e.target===modal){
      const r=modal.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();
    }
  });
  modal.addEventListener('close',()=>status.focus({preventScroll:true}));
  const notice=document.createElement('div');
  notice.className='wb-toast';notice.setAttribute('role','status');notice.hidden=true;
  document.body.append(notice);
  let noticeTimer;
  $('[data-wb-copy]')?.addEventListener('click',async()=>{
    clearTimeout(noticeTimer);
    try{
      await navigator.clipboard.writeText(location.href);
      notice.textContent='已复制当前链接';notice.hidden=false;
      noticeTimer=setTimeout(()=>{notice.hidden=true;},2000);
    }catch{
      notice.innerHTML='<label>复制当前链接 <input type="text" readonly></label><button type="button" aria-label="关闭复制框">×</button>';
      notice.hidden=false;
      const copy=$('input',notice);copy.value=location.href;copy.select();
      $('button',notice).onclick=()=>{notice.hidden=true;};
    }
  });
  function distribution(stats) {
    const height=Math.max(...stats.bins);
    // One SVG path per histogram avoids a separate DOM node for each bin.
    const outline=stats.bins.map((n,i)=>n&&height?'M'+i*5+' 36v-'+(35*n/height).toFixed(3)+'h3.7V36Z':'').join('');
    const bars='<path d="'+outline+'"/>';
    const mid=(stats.mid-stats.low)/Math.max(1e-14,stats.high-stats.low);
    const x=stats.high>stats.low?Math.min(113,Math.max(1,mid*115)):57.5;
    return `<svg class="wb-hist" viewBox="0 0 115 39" role="img" aria-label="区间收益分布，横轴由低到高，中位数 ${rate(stats.mid)}">
      <title>横轴 ${rate(stats.low)} 至 ${rate(stats.high)}，两端包含尾部 · 竖线为中位数</title>${bars}
      <path d="M${x} 2V37" stroke="currentColor" stroke-width="1.5" /></svg>`;
  }
  function paintPulse() {
    if(!pulse)return;
    const selected=$('.category-tabs [aria-selected=true]')?.dataset.category||'all';
    const params=new URLSearchParams(location.search);
    const historical=(params.get('navDate')||'latest')!=='latest'||params.get('pool')==='history';
    if(data||selected!=='all'||historical)delete document.documentElement.dataset.awaitingCoverage;
    const w=data?.windows?.[period];
    const mismatch=typeof catalog!=='undefined' && catalog?.generated_at && data?.catalogGeneratedAt!==catalog.generated_at;
    const hidden=selected!=='all'||historical||!w||!!mismatch;
    if(pulse.hidden!==hidden)pulse.hidden=hidden;
    if(hidden)return;
    const key=period+'-'+w.end;
    if(key===pulse.dataset.key)return;
    pulse.dataset.key=key;
    pulse.innerHTML=`<div class="wb-pulse-heading"><div><h2>同类收益分布</h2><span>${esc(w.start)} 至 ${esc(w.end)} · 中位数</span></div>
      <div role="group" aria-label="分布观察期">${Object.entries(periods).map(([id,text])=>`<button type="button" data-window="${id}" aria-pressed="${period===id}">${text}</button>`).join('')}</div></div>
      <div class="wb-groups" id="wb-market-groups" role="group" aria-label="各类基金的区间收益分布">${Object.keys(label).map(k=>{
        const stats=w.groups[k];
        const link=new URL('index.html',location.href);
        link.searchParams.set('category',destination[k]);
        if(k==='first'||k==='second')link.searchParams.set('subtype',k==='first'?'primary_bond':'secondary_bond');
        link.searchParams.set('marketPeriod',period);link.hash='home-market-research';
        return `<a href="${esc(link.href)}" class="wb-group ${stats.mid<0?'wb-down':stats.mid>0?'wb-up':''}" title="查看${label[k]}市场 · ${count(stats.n)} 只具有区间两端净值">
          <span>${label[k]} <i aria-hidden="true">↗</i></span>
          <strong>${rate(stats.mid,true)}</strong>${distribution(stats)}
          <small>样本 ${count(stats.n)} <em>·</em> 正收益 ${rate(stats.up/stats.n,false,1)}</small>
        </a>`;
      }).join('')}</div>
      <div class="wb-paging" hidden><button type="button" data-slide="-1" aria-controls="wb-market-groups" aria-label="查看之前的分类">←</button><span>左右滑动查看 5 类基金</span><button type="button" data-slide="1" aria-controls="wb-market-groups" aria-label="查看之后的分类">→</button></div>`;
    const groups=$('.wb-groups',pulse),controls=$('.wb-paging',pulse);
    const previous=$('[data-slide="-1"]',controls),next=$('[data-slide="1"]',controls);
    const paging=()=>{
      controls.hidden=groups.scrollWidth<=groups.clientWidth+2;
      previous.disabled=groups.scrollLeft<=1;
      next.disabled=groups.scrollLeft+groups.clientWidth>=groups.scrollWidth-1;
    };
    groups.addEventListener('scroll',paging,{passive:true});
    for(const button of [previous,next])button.onclick=()=>groups.scrollBy({
      left:Number(button.dataset.slide)*groups.clientWidth,
      behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'
    });
    paintPulse.observer?.disconnect();
    if(window.ResizeObserver){
      const observer=new ResizeObserver(paging);observer.observe(groups);paintPulse.observer=observer;
    }else paging();
  }
  function bindHome() {
    const market=$('#category-market-content');
    const periodInUrl=getPeriod();
    if(Object.hasOwn(periods,periodInUrl)&&market)market.dataset.period=periodInUrl;
    pulse.addEventListener('click',ev=>{
      const b=ev.target.closest('button[data-window]');if(!b)return;
      period=b.dataset.window;market.dataset.period=period;
      const url=new URL(location.href);url.searchParams.set('marketPeriod',period);
      history.replaceState(history.state,'',url);
      paintPulse();$(`[data-window="${period}"]`,pulse)?.focus({preventScroll:true});
    });
    market?.addEventListener('market-period',()=>{
      if(Object.hasOwn(periods,market.dataset.period))period=market.dataset.period;
    });
    const home=$('#fund-search'), global=$('#header-fund-search');
    if(home) {
      const size=window.matchMedia('(max-width:760px)');
      const setPlaceholder=()=>{home.placeholder=size.matches?'名称、代码或经理':'筛选列表 · 基金名称、代码或经理';};
      size.addEventListener?.('change',setPlaceholder);setPlaceholder();
    }
    if(global) {
      global.placeholder='全站查找 · 含历史基金';
      const clear=global.parentElement.querySelector('button');
      const sync=()=>{if(clear)clear.hidden=!global.value;};
      global.addEventListener('input',sync);clear?.addEventListener('click',sync);sync();
      global.parentElement.insertAdjacentHTML('beforeend','<kbd aria-hidden="true">/</kbd>');
    }
    document.addEventListener('keydown',event=>{
      if(event.key!=='/'||event.altKey||event.ctrlKey||event.metaKey||event.isComposing||modal.open||event.target.closest('input,select,textarea,[contenteditable]'))return;
      const input=global?.offsetWidth?global:home;
      if(input){event.preventDefault();input.focus();input.select();}
    });
    window.refreshHomeDistribution=paintPulse;
    const nav=$('.category-tabs');
    if(nav)new MutationObserver(paintPulse).observe(nav,{attributes:true,subtree:true,attributeFilter:['aria-selected']});
    paintPulse();
  }
  function bindDetail() {
    const root=$('#fund-page:not(.comparison-page)');
    if(!root)return;
    const adjust=()=>{
      const nav=$('.fund-tab-nav',root);
      const name=$('.fund-page-hero h1',root);
      if(!nav||!name)return;
      const tabs=nav.querySelectorAll('button[data-tab]');
      if(!tabs.length)return;
      if(nav.querySelector('[data-tab=simulation]')&&nav.querySelector('[data-tab=attribution]')) {
        for(const [key,text] of [['simulation','卡尔曼估计'],['attribution','Brinson 归因']]){
          const btn=$(`[data-tab="${key}"]`,nav);
          if(btn && btn.textContent!==text)btn.textContent=text;
          const option=root.querySelector(`option[value="${key}"]`);
          if(option && option.textContent!==text)option.textContent=text;
        }
      }
      const returnLink=$('#detail-return-list');
      if(returnLink)returnLink.title='返回此前的筛选条件和列表页码';
    };
    new MutationObserver(adjust).observe(root,{childList:true});
    adjust();
  }
  if(pulse)bindHome();else bindDetail();
  refresh();
})();

