(function(){
 'use strict';
 const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const codes=$('#compare-codes'),output=$('#comparison-result'),status=$('#compare-status'),colors=['#436477','#966120','#755381','#347466'];
 const cache=new Map();let current=[],requestVersion=0,selectedCodes=[],selectedMode='current';
 const settings=$('#compare-settings'),edit=$('#compare-edit');
 let correlationObserver;
 function showSettings(show,moveFocus=false){
  settings.hidden=!show;edit.setAttribute('aria-expanded',String(show));
  edit.textContent=show?'收起设置':'调整比较';
  if(moveFocus)(show?codes:edit).focus({preventScroll:true});
 }
 edit.addEventListener('click',()=>showSettings(settings.hidden,true));
 const parameters=()=>new URL(location.href).searchParams;
 function cutoff(){const q=parameters(),value=q.get('navDate') || new URLSearchParams(q.get('list')||'').get('navDate');return FundLifecycle.validDate(value)?value:null;}
 function save(values){const url=new URL(location.href);for(const [key,value] of Object.entries(values))value?url.searchParams.set(key,value):url.searchParams.delete(key);history.replaceState(null,'',url);}
 function groupLabel(fund){
  return (['active-equity','convertible-bond'].includes(fund.category)?fund.category_label:fund.subtype)||fund.category_label||'分类待核';
 }
 function selectionLabel(){return current.map(d=>`${d.fund?.name||d.code}（${d.fund?.code||d.code}）`).join('、');}
 function signedPercent(value, preserveSmall=false){
  if(!Number.isFinite(value))return '—';
  const displayed=preserveSmall?value:Number((value*100).toFixed(2)),kind=displayed===0?'value-zero':displayed>0?'value-positive':'value-negative';
  return `<strong class="${kind}">${FundResearch.percent(value,2,true,{preserveSmall})}</strong>`;
 }
 function load(code){
  if(cache.has(code))return cache.get(code);
  const promise=new Promise((resolve,reject)=>{const script=document.createElement('script');let ended=false;
   const finish=error=>{if(ended)return;ended=true;clearTimeout(timer);script.remove();if(error)reject(error);else{const d=window.FUND_DETAIL_DATA?.[code];if(d?.fund?.category==='index-enhanced')reject(Error(`${code} 已移出当前展示范围，请返回基金总览重新选择。`));else Array.isArray(d?.nav)&&d.nav.length?resolve(d):reject(Error(`${code} 净值资料尚未就绪，请重试`));}};
   const timer=setTimeout(()=>finish(Error(`${code} 加载超时，请重试`)),15000);
   script.src=`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/funds/${encodeURIComponent(code)}.js?v=${encodeURIComponent(FundLifecycle.data().catalog_generated_at||'history-v4')}`;
   script.onload=()=>finish();script.onerror=()=>finish(Error(`${code} 数据加载失败，请重试`));document.head.append(script);
  }).catch(error=>{cache.delete(code);throw error;});cache.set(code,promise);return promise;
 }
 function comparison(details){
  const dates=details.map(d=>d.nav.at(-1)?.[0]).filter(Boolean),limit=cutoff();
  if(dates.length!==details.length)return {dates:[],series:[]};
  const latest=[...dates,...(limit?[limit]:[])].sort()[0],period=$('#compare-period').value;
  return ReviewCore.compare(details,period==='all'?'0000-01-01':FundResearch.monthStart(latest,Number(period)),latest);
 }
 function disclosureCutoff(){
  const day=cutoff();
  if(!day || selectedMode==='history')return day;
  const q=parameters(),listDate=new URLSearchParams(q.get('list')||'').get('navDate');
  // Older list links serialized "latest" with a concrete NAV day. A saved older day stays historical.
  if(q.get('navDate')===day && (listDate==='latest'||listDate==='all') && day===FundLifecycle.data().as_of)return null;
  return day;
 }
 function disclosedDurationAt(detail,limit){
  const history=(detail.duration_history||[]).map(row=>({
    report_date:row.date,value:row.duration,source_url:row.source_url,announcement_date:row.announcement_date,available_at:row.available_at
  }));
  const latest=detail.fund?.duration;
  if(latest && Number.isFinite(latest.value)){
    const match=history.find(row=>row.report_date===latest.report_date && row.value===latest.value && row.source_url===latest.source_url);
    history.push({...match,...latest});
  }
  let selected=null;
  for(const row of history){
    if(!FundLifecycle.validDate(row.report_date)||!Number.isFinite(row.value))continue;
    if(limit){
      const announced=row.announcement_date,asOf=row.available_at||announced;
      const available=typeof asOf==='string'?asOf.slice(0,10):'';
      if(!FundLifecycle.validDate(announced)||!FundLifecycle.validDate(available)
        ||announced<row.report_date||announced>limit||available>limit)continue;
    }
    if(!selected || row.report_date>=selected.report_date)selected=row;
  }
  return selected;
 }
 function disclosureTable(){
  const limit=disclosureCutoff();
  const scope=limit?'截至 '+esc(limit)+' 已知的披露。':'最近公开披露。';
  const value=(n,unit)=>Number.isFinite(n)?(unit==='%'?(100*n).toFixed(2):n.toFixed(2))+unit:'—';
  const labels=['资产报告期','股票','转债','杠杆','披露久期'];
  const rows=current.map(detail=>{
    const f=detail.fund, a=(detail.asset_history||[]).filter(row=>!limit || (row.announcement_date && row.announcement_date<=limit && (row.available_at||row.announcement_date).slice(0,10)<=limit)).sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
    const d=disclosedDurationAt(detail,limit);
    const durationNote=d ? d.report_date+(d.announcement_date?' · 公告 '+d.announcement_date:'') : limit?'截至该日无已核实公告':'—';
    const fields=[
      [a?.date||'—','公告 '+(a?.announcement_date||'—')],
      [value(a?.stock,'%')], [value(a?.convertible_bond,'%')], [value(a?.leverage,' 倍')],
      [value(d?.value,' 年'),durationNote],
    ];
    const cells=fields.map(([text,note],index)=>
      `<td><span class="disclosure-label" aria-hidden="true">${labels[index]}</span>${esc(text)}${note ? `<small>${esc(note)}</small>` : ''}</td>`
    ).join('');
    return `<tr><th scope="row">${esc(f.name)}</th>${cells}</tr>`;
  });
  const columns=['基金',...labels].map(label=>`<th scope="col">${label}</th>`).join('');
  return `<article class="subpanel comparison-disclosure"><h3 id="comparison-disclosure-title">持仓与杠杆披露</h3>
    <p class="method-note">${scope}股票和转债占基金净资产。配置与久期分别标明报告期；净值区间影响收益、回撤和收益相关性，披露口径不变。</p>
    <table class="data-table" aria-labelledby="comparison-disclosure-title"><thead><tr>${columns}</tr></thead><tbody>${rows.join('')}</tbody></table></article>`;
 }
 function draw(result){
  if(current.length<2)return false;
  result ??= comparison(current);
  if(result.dates.length<2){status.textContent='所选区间没有足够的共同净值日期；保留上次结果，可调整期间后重试。';return false;}
  const days=result.dates, last=days.length-1, q=parameters();
  let left=q.get('compareStart')?days.findIndex(d=>d>=q.get('compareStart')):0;
  let right=q.get('compareEnd')?days.findLastIndex(d=>d<=q.get('compareEnd')):last;
  if(left<0||right<=left){left=0;right=last;}
  const fundTypes=new Map(current.map(d=>[d.fund?.code || d.code,d.fund?.subtype || d.fund?.category_label || '分类待核']));
  const notices=current.filter(d=>FundLifecycle.exitEvent(d.fund||d.code)).map(d=>FundLifecycle.notice(d.fund||d.code)).join('');
  correlationObserver?.disconnect();
  output.innerHTML=notices+`<article class="subpanel comparison-summary"><div class="subpanel-heading"><h3>同期收益与回撤</h3><button type="button" class="comparison-export" data-comparison-export>导出区间结果</button></div>
    <div class="wb-compare-window"><p data-common-dates></p>
      <div role="group" aria-label="比较时间范围">${[['3','近3月'],['6','近6月'],['12','近1年'],['36','近3年'],['all','全部']].map(([value,text])=>`<button type="button" data-compare-window="${value}" aria-pressed="${value===$('#compare-period').value}">${text}</button>`).join('')}</div></div>
    <div data-comparison-metrics></div><div data-compare-spread></div>
    <details class="comparison-audit"><summary>回撤峰谷日期与可用净值天数</summary><dl data-comparison-audit></dl>
    <p class="method-note">所有基金采用共同净值日起止。每只基金按区间内自身全部有效复权净值计算最大回撤。峰谷对应这次回撤的高点和低点。</p></details></article>
    <article class="subpanel unified-performance-chart"><div class="subpanel-heading"><h3>累计收益率走势</h3><button class="comparison-range-toggle" type="button" aria-controls="compare-chart-dates" aria-expanded="false">调整日期</button></div>
    <div class="performance-date-range" id="compare-chart-dates" data-collapsed>
      <label>起始<input type="date" class="nav-window-start" aria-label="净值区间起始日期" min="${days[0]}" max="${days[last]}"></label><span>—</span>
      <label>结束<input type="date" class="nav-window-end" aria-label="净值区间结束日期" min="${days[0]}" max="${days[last]}"></label>
      <button type="button" class="nav-zoom-reset">全部区间</button></div>
    <p class="method-note" data-range-message aria-live="polite" hidden></p><div data-compare-chart></div>
    ${ReviewCore.sliderYearTicks(days)}
    <div class="dual-range-control nav-dual-range" aria-label="净值图缩放区间">
      <div class="dual-range-track"><span></span></div>
      <input id="comparison-start" class="dual-range-start" type="range" min="0" max="${last}" step="1" aria-label="比较区间起点">
      <input id="comparison-end" class="dual-range-end" type="range" min="0" max="${last}" step="1" aria-label="比较区间终点">
      <div class="dual-range-labels"><span data-range-start></span><small>拖动横条中段可平移，拖动两端可缩放</small><span data-range-end></span></div>
    </div></article>${disclosureTable()}<article class="subpanel"><h3>收益相关性</h3><p class="comparison-scroll-note" hidden>左右滑动查看其余基金</p><div class="table-scroll" data-comparison-correlation></div>
    <p class="method-note">按两只基金原始净值相邻日期形成收益，仅配对起止日期均相同的区间；至少${ReviewCore.MIN_CORRELATION_RETURNS}个有效配对收益观测。每格 n 为实际收益样本数。</p></article>`;
  const dateStart=$('.nav-window-start'),dateEnd=$('.nav-window-end'),startInput=$('#comparison-start'),endInput=$('#comparison-end');
  const range=$('.nav-dual-range'),track=range.querySelector('.dual-range-track'),handle=track.querySelector('span'),message=$('[data-range-message]');
  const datesToggle=$('.comparison-range-toggle');
  const quick=output.querySelectorAll('[data-compare-window]');
  quick.forEach(button=>button.addEventListener('click',()=>{
    const period=$('#compare-period');
    const old=period.value;
    period.value=button.dataset.compareWindow;
    const next=comparison(current);
    if(next.dates.length<2){
      period.value=old;
      const note=$('[data-compare-spread]');
      note.textContent='该时段的共同净值日不足，已保留原比较区间。';
      note.setAttribute('role','status');
      return;
    }
    save({comparePeriod:period.value,compareStart:null,compareEnd:null});
    draw(next);
    output.querySelector(`[data-compare-window="${period.value}"]`)?.focus({preventScroll:true});
  }));
  datesToggle.addEventListener('click',()=>{
    const nowCollapsed=$('#compare-chart-dates').toggleAttribute('data-collapsed');
    datesToggle.setAttribute('aria-expanded',String(!nowCollapsed));
    datesToggle.textContent=nowCollapsed?'调整日期':'收起日期';
  });
  const correlationTable=$('[data-comparison-correlation]');
  function updateScrollHint(){
    $('.comparison-scroll-note').hidden=correlationTable.scrollWidth<=correlationTable.clientWidth+1;
  }
  if(typeof ResizeObserver==='function'){
    correlationObserver=new ResizeObserver(updateScrollHint);
    correlationObserver.observe(correlationTable);
  }
  function controls(){
    startInput.value=left;endInput.value=right;
    dateStart.value=days[left];dateEnd.value=days[right];
    startInput.setAttribute('aria-valuetext',days[left]);endInput.setAttribute('aria-valuetext',days[right]);
    range.style.setProperty('--range-start',100*left/last+'%');range.style.setProperty('--range-end',100*right/last+'%');
    $('[data-range-start]').textContent=days[left];$('[data-range-end]').textContent=days[right];
  }
  function detailLink(code){
    const p=new URLSearchParams({code});for(const key of ['navDate','list'])if(q.get(key))p.set(key,q.get(key));
    if(cutoff())p.set('navDate',cutoff());return 'fund.html?'+p;
  }

  $('[data-comparison-export]').addEventListener('click',()=>{
    const displayed=result.series.map(r=>({...r,...ReviewCore.navWindow(r.nav,days[left],days[right])}));
    const records=[['基金','代码','同类比较组','区间起点','区间终点','区间收益率（小数）','最大回撤（小数）','回撤峰值日','回撤谷值日','各基金可用净值天数','共同净值天数','基金细分类'],
      ...displayed.map(r=>[r.name,r.code,groupLabel(current[0].fund),days[left],days[right],r.stats.return,r.stats.drawdown,r.peakDate,r.troughDate,r.rows.length,right-left+1,fundTypes.get(r.code)])];
    const csv=records.map(row=>row.map(value=>{
      const text=String(value??'');
      const cell=typeof value==='string'&&/^[\s]*[=+@-]/.test(text)?"'"+text:text;
      return '"'+cell.replaceAll('"','""')+'"';
    }).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download='基金比较-'+days[left]+'-'+days[right]+'.csv';
    anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  let renderedWindow='';
  function render(){
    const windowKey=left+','+right;
    if(!range.isConnected||windowKey===renderedWindow)return;
    renderedWindow=windowKey;
    const first=days[left],end=days[right];
    const series=result.series.map(r=>({...r,...ReviewCore.navWindow(r.nav,first,end)}));
    $('[data-common-dates]').textContent=`${first} 至 ${end} · ${right-left+1} 个共同净值日${cutoff()?' · 净值截止 '+cutoff():''}`;
    const fundLink=r=>`<a href="${esc(detailLink(r.code))}">${esc(r.name)}<small>${esc(r.code)}</small></a>`;
    const metricRows=[['区间收益',r=>signedPercent(r.stats.return)],['最大回撤',r=>signedPercent(r.stats.drawdown,true)]];
    const pair=series.length===2;
    quick.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.compareWindow===$('#compare-period').value && left===0 && right===last)));
    const points=x=>Number.isFinite(x)?((x>0?'+':x<0?'−':'')+(Math.abs(x)*100).toFixed(x!==0&&Math.abs(x)<.0001?3:2)):'—';
    const spread=$('[data-compare-spread]');
    spread.hidden=!pair;
    if(pair){
      const [a,b]=series;
      const delta=a.stats.return-b.stats.return;
      const drawdown=a.stats.drawdown-b.stats.drawdown;
      spread.innerHTML=`<small>${esc(a.name)} 相对 ${esc(b.name)}</small>
        <span>收益差 <b>${points(delta)}</b> 个百分点</span>
        <span>回撤幅度${drawdown>0?'少':drawdown<0?'多':'相同'}${drawdown?` <b>${points(Math.abs(drawdown)).replace(/^\+/,'')}</b> 个百分点`:''}</span>`;
    }
    const header=pair?series.map((r,i)=>`<span class="wb-series" style="--series:${colors[i]}" aria-hidden="true"></span>${fundLink(r)}`):metricRows.map(([label])=>label);
    const rows=pair
      ?metricRows.map(([label,show])=>[label,series.map(r=>show(r))])
      :series.map((r,i)=>[`<span class="wb-series" style="--series:${colors[i]}" aria-hidden="true"></span>${fundLink(r)}`,metricRows.map(([,show])=>show(r))]);
    $('[data-comparison-metrics]').innerHTML=`<table class="comparison-matrix comparison-matrix-${pair?'pair':'group'}" aria-label="同期收益与最大回撤"><thead><tr><th scope="col">基金</th>${header.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(([label,values])=>`<tr><th scope="row">${label}</th>${values.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    $('[data-comparison-audit]').innerHTML=series.map(r=>`<div><dt>${esc(r.name)} · ${esc(r.code)}</dt>
      <dd>${r.peakDate?'回撤峰值 '+esc(r.peakDate)+' · 谷值 '+esc(r.troughDate):'区间内无回撤'}</dd><dd>可用净值 ${r.rows.length} 天</dd></div>`).join('');
    FundMarket.chart($('[data-compare-chart]'),series.map((r,i)=>({label:r.name||r.code,unit:'%',color:colors[i],dashed:i%2===1,points:r.rows.map(([day,v])=>[day,(v/r.rows[0][1]-1)*100])})),{comparison:true});
    const full=left===0&&right===last;
    const matrix=full?result.correlationResults:series.map(()=>[]);
    if(!full)for(let i=0;i<series.length;i++)for(let j=i;j<series.length;j++){
      matrix[i][j]=matrix[j][i]=ReviewCore.pairedNavCorrelation(series[i].rows,series[j].rows,first,end);
    }
    $('[data-comparison-correlation]').innerHTML=`<table class="data-table"><thead><tr><th>基金</th>${series.map(r=>`<th>${esc(r.name)}</th>`).join('')}</tr></thead><tbody>${series.map((a,i)=>`<tr><th>${esc(a.name)}</th>${matrix[i].map(c=>{const label=c.correlation!==null?c.correlation.toFixed(3):c.status==='insufficient'?'样本不足':c.status==='empty'?'无配对收益':c.status==='zero_variance'?'无变化':'暂不可算';return `<td title="${esc(c.reason||'相同起止日期的配对收益相关性')}">${label}<small> n=${c.observations}${c.invalidObservations?' · 排除'+c.invalidObservations+'个非有限区间':''}</small></td>`}).join('')}</tr>`).join('')}</tbody></table>`;

    updateScrollHint();
  }
  let frame=0;
  function select(a,b,note=''){
    left=a;right=b;controls();message.textContent=note;message.hidden=!note;
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;render()});
  }
  function commit(){
    if(frame){cancelAnimationFrame(frame);frame=0;}
    render();
    save({codes:selectedCodes.join(','),mode:selectedMode,comparePeriod:$('#compare-period').value,compareStart:days[left],compareEnd:days[right],...(cutoff()?{navDate:cutoff()}:{})});
  }
  function fromDate(){
    const a=days.findIndex(d=>d>=dateStart.value),b=days.findLastIndex(d=>d<=dateEnd.value);
    if(!dateStart.value||!dateEnd.value||!dateStart.validity.valid||!dateEnd.validity.valid||a<0||b<=a){
      select(left,right,'请选择范围内至少两个不同的共同净值日，已保留上次区间。');return;
    }
    const adjusted=dateStart.value!==days[a]||dateEnd.value!==days[b];
    select(a,b,adjusted?'已对齐到共同净值日：'+days[a]+' 至 '+days[b]+'。':'');commit();
  }
  dateStart.addEventListener('change',fromDate);dateEnd.addEventListener('change',fromDate);
  startInput.addEventListener('input',()=>select(Math.min(Number(startInput.value),right-1),right));
  endInput.addEventListener('input',()=>select(left,Math.max(Number(endInput.value),left+1)));
  startInput.addEventListener('change',commit);endInput.addEventListener('change',commit);
  $('.nav-zoom-reset').addEventListener('click',()=>{select(0,last);commit()});
  handle.addEventListener('pointerdown',event=>{
    const initial=left,span=right-left,x=event.clientX,width=Math.max(1,track.getBoundingClientRect().width);
    handle.setPointerCapture(event.pointerId);
    const move=e=>{const a=Math.max(0,Math.min(last-span,initial+Math.round((e.clientX-x)*last/width)));select(a,a+span);};
    const stop=()=>{commit();handle.removeEventListener('pointermove',move);handle.removeEventListener('lostpointercapture',stop);};
    handle.addEventListener('pointermove',move);handle.addEventListener('lostpointercapture',stop);
  });
  controls();commit();return true;
 }
 async function submit(){
  const version=++requestVersion,submittedValue=codes.value;
  $('#compare-run').disabled=false;
  let list=[...new Set(codes.value.trim().split(/[\s,，;；]+/).filter(Boolean).map(c=>c.toUpperCase().replace(/^(\d{6})$/,'$1.OF')))];
  if(list.length<2||list.length>4||list.some(c=>!/^\d{6}\.(OF|SH|SZ)$/.test(c))){status.textContent='请输入2—4个基金代码，以空格或逗号分隔。'+(current.length?'已保留上次结果。':'');return;}
  const historical=$('#compare-mode').value==='history';
  try{list=FundLifecycle.comparisonCodes(list,historical);}catch(error){status.textContent=error.message+(current.length?'已保留上次结果。':'');return;}
  if(list.length<2){status.textContent='所选份额属于同一组合，请再选一只不同组合的基金。'+(current.length?'已保留上次结果。':'');return;}
  status.textContent='正在读取净值…'+(current.length?'上次结果保留。':'');$('#compare-run').disabled=true;
  const settled=await Promise.allSettled(list.map(load));
  if(version!==requestVersion)return;
  $('#compare-run').disabled=false;
  const failures=settled.filter(s=>s.status==='rejected');
  if(failures.length){status.textContent=failures.map(s=>s.reason.message).join('；')+'。点击“开始比较”重试。'+(current.length?'已保留上次结果。':'');return;}
  const loaded=settled.map(s=>s.value);
  const groups=loaded.map(d=>FundLifecycle.comparisonGroup(d.fund));
  if(!groups[0]||!groups.every(group=>group===groups[0])){
    const choices=loaded.map(d=>`${d.fund?.name||d.code}（${d.fund?.subtype||d.fund?.category_label||'分类待核'}）`).join('、');
    status.textContent='请选择同一分类的基金。当前选择：'+choices+'。'+(current.length?'已保留上次有效结果。':'');
    return;
  }
  const next=historical?loaded.map(FundLifecycle.historicalNav):loaded;
  let result;
  try{result=comparison(next);}catch(error){status.textContent=error.message+(current.length?'。已保留上次结果。':'');return;}
  if(result.dates.length<2){status.textContent='所选基金在该区间没有足够的共同净值日期。'+(current.length?'已保留上次结果。':'');return;}
  const changed=selectedCodes.join(',')!==list.join(',')||selectedMode!==(historical?'history':'current');
  if(current.length&&changed)save({compareStart:null,compareEnd:null});
  current=next;selectedCodes=list;selectedMode=historical?'history':'current';
  status.textContent=`已选：${selectionLabel()} · ${historical?'历史资料对比':'当前基金对比'}`;
  if(draw(result)){
    $('#compare-group').textContent=[groupLabel(current[0].fund),selectedCodes.length+' 只基金',historical?'历史资料':''].filter(Boolean).join(' · ');
    edit.hidden=false;
    if(codes.value===submittedValue)showSettings(false,settings.contains(document.activeElement));
  }
 }
 $('#compare-run').addEventListener('click',submit);
 $('#compare-period').addEventListener('change',()=>{save({comparePeriod:$('#compare-period').value,compareStart:null,compareEnd:null});draw();});
 codes.addEventListener('keydown',e=>{if(e.key==='Enter')submit();});
 const q=parameters();$('#compare-mode').value=q.get('mode')==='history'?'history':'current';$('#compare-mode').addEventListener('change',submit);
 const period=q.get('comparePeriod');if(['3','6','12','36','all'].includes(period))$('#compare-period').value=period;
 const linkedCodes=q.get('codes')||'';
 if(!codes.value.trim()) codes.value=linkedCodes;
 $('#compare-run').disabled=false;
 if(linkedCodes&&codes.value===linkedCodes) submit();
 else status.textContent='在分类列表勾选2—4只同类基金，或在这里输入代码。';
})();
