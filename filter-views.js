/* Current Filter estimates and disclosure reconciliation. No model fitting in the browser. */
(function (root, math, ui) {
  'use strict';
  const {escape, pct, pp, metric, bar, changeSort, sortCol, sortRows, saveCsv, errorText} = ui;
  const finite=Number.isFinite;
  const dateAt = (code) => root.FUND_DETAIL_DATA?.[code]?.nav?.at(-1)?.[0];
  const asset = (p,key) => {
    if(!p)return null;
    if(key==='A')return Object.entries(p.groups).reduce((total,[name,value])=>['港股','债券'].includes(name)?total:total+value,0);
    return p.groups[key];
  };
  function rankControls(view) {
    const {step}=view.change;
    return `<div class="rv rv-rank-tools">
      <div class="rv-choices" role="group" aria-label="配置明细排序">
        <button type="button" data-daily-rank="weight" aria-pressed="${view.rankBy==='weight'}">权重</button>
        <button type="button" data-daily-rank="delta" aria-pressed="${view.rankBy==='delta'}">变化幅度</button>
      </div>
      <select data-daily-step aria-label="对照前几个估计日" title="对照前几个估计日">
        <option value="5"${step===5?' selected':''}>前 5 日</option>
        <option value="20"${step===20?' selected':''}>前 20 日</option>
      </select>
      <button class="rv-action" type="button" data-daily-export title="导出全部估计及变化" aria-label="导出全部估计及变化">导出 ↓</button>
      </div><p class="method-note" data-rank-note></p>`;
  }
  function updateRanking(root,view) {
    const {previous,deltas,reason}=view.change;
    const comparing=view.rankBy==='delta';
    const note=root.querySelector('[data-rank-note]');
    if(note)note.textContent=!comparing?'按估计权重排序。选中行业可查看走势。':
      reason?reason+'，暂不比较。':'较 '+previous.date+' 的变化，单位为百分点。估计变化不能直接视为买卖。';
    const button=root.querySelector('[data-daily-export]');
    if(button)button.disabled=!view.point;
    if(!comparing)return;
    const list=root.querySelector('.daily-allocation-list');
    if(!list)return;
    list.classList.add('rv-delta');
    list.setAttribute('aria-label','估计变化，按绝对幅度从大到小排列');
    const max=deltas?Math.max(0,...Object.values(deltas).map(Math.abs)):0;
    const rows=[...list.querySelectorAll('[data-daily-row]')];
    if(deltas)rows.sort((a,b)=>Math.abs(deltas[b.dataset.dailyRow])-Math.abs(deltas[a.dataset.dailyRow]));
    rows.forEach((row,i)=>{
      const key=row.dataset.dailyRow,delta=deltas?.[key],value=row.querySelector('strong');
      const track=row.querySelector('.daily-allocation-track');
      const label=finite(delta)?pp(delta)+' 个百分点':'无可比结果';
      row.querySelector('button').setAttribute('aria-label',key+'，'+label+'，查看走势');
      value.textContent=pp(delta);
      value.title=label;
      value.dataset.dailyValue=finite(delta)?String(delta):'';
      value.dataset.direction=delta>0?'up':delta<0?'down':'flat';
      if(!track.firstElementChild)track.append(document.createElement('i'));
      const bar=track.firstElementChild;
      bar.className='daily-allocation-bar';
      bar.style.background=delta<0?'var(--wb-down)':'var(--wb-up)';
      const width=max&&finite(delta)?Math.abs(delta)/max*50:0;
      bar.style.width=width+'%';bar.style.left=(delta<0?50-width:50)+'%';
      if(list.children[i]!==row)list.insertBefore(row,list.children[i]||null);
    });
  }
  function bindRanking(target,daily,onChange,getView){
    // Buttons are replaced on every cursor move. Delegate to the stable parent.
    target.querySelector('[data-exposure]')?.addEventListener('click',event=>{
      const button=event.target.closest('[data-focus-sector]');
      if(!button)return;
      const industry=button.dataset.focusSector;
      if(!daily.names.includes(industry))return;
      onChange({industry});
      target.querySelector('[data-focus-sector][aria-pressed=true]')?.focus({preventScroll:true});
    });
    const update=(change,selector)=>{
      onChange(change);
      target.querySelector(selector)?.focus({preventScroll:true});
    };
    target.querySelectorAll('[data-daily-rank]').forEach(b=>b.addEventListener('click',()=>{
      const rankBy=b.dataset.dailyRank;
      update({rankBy},'[data-daily-rank="'+rankBy+'"]');
    }));
    target.querySelector('[data-daily-step]')?.addEventListener('change',e=>{
      update({dailyStep:e.target.value},'[data-daily-step]');
    });
    target.querySelector('[data-daily-export]')?.addEventListener('click',()=>{
      const {point,change,selected}=getView();
      if(!point)return;
      const {step,previous,reason,deltas}=change;
      const header=['基金代码','模型版本','所选日期','实际估计日','行业或资产','占净值%','回看估计日数','比较日期','上期占净值%','变化百分点','不可比原因','先验报告期','先验可得日'];
      const prior=daily.segments[point.segment]?.diagnostics?.public_prior;
      const rows=daily.names.map(k=>[daily.code,daily.algorithm_version,selected,point.date,k,point.groups[k]*100,step,
        previous?.date||'',previous?previous.groups[k]*100:null,deltas?deltas[k]*100:null,reason,prior?.asset_report,prior?.asset_available]);
      saveCsv(daily.code+'-每日估计-'+point.date,[header,...rows]);
    });
    updateRanking(target,getView());
  }

  const stockReaders=new WeakMap(),stockViews=new WeakMap();
  const signalNames=['上次公开仓位','近四期中位数','净值变化推算','当日原估计','近五次中位数','历史偏差修正','三项中位数'];
  function stockShell(isOpen) {
    return `<details class="rv rv-stock" data-stock-shadow${isOpen?' open':''}>
      <summary><span class="rv-stock-name">股票总仓 <small>研究</small></span>
        <span data-stock-summary>正在核对已披露仓位…</span><span class="rv-stock-more">校准依据</span></summary>
      <div data-stock-body></div></details>`;
  }
  const stockExport=(z,rows)=>{
    const top=['基金','估计日','模型','原估计%','上次公开%','参考报告期','参考可得日','参考来源','研究校准%','校准减原估计pp'];
    saveCsv(z.code+'-总仓研究-'+z.date,[
      top,[z.code,z.date,z.version,z.raw*100,z.priorStock*100,z.referenceDate,z.referenceKnown,
        z.referenceType==='full'?'完整股票明细合计':'资产配置表',z.estimate*100,(z.estimate-z.raw)*100],
      [],['候选来源','数值%','校准权重%'],...signalNames.map((name,i)=>[name,z.values[i]*100,z.weights[i]*100]),
      [],['历史核验期','披露可得日','原估计%','研究校准%','披露%','原误差pp','校准误差pp'],
      ...rows.map(r=>[r.report,r.available,r.raw*100,r.estimate*100,r.actual*100,r.rawError*100,r.error*100]),
      [],['总仓按基金净值计算。仅两期季末做过回放。对大幅仓位变化可能反应偏慢。']]);
  };
  function stockCaution(z) {
    if(z.date<'2026-12-23')return `<h4>核对时点</h4>
      <p>这里只列所选日已经公开的两期季报核对结果。全体统计以 2026 年 12 月 23 日为截止日，较早日期不提前展示。</p>
      <p class="rv-stock-caution">total-v1 使用截至 2025 年三季报的资料拟合。所选日期为历史回放，日度精度未验证。</p>`;
    // Descriptive bins based on the gap visible at estimation, not on future truth.
    // The frozen two-quarter reference is never used as a forecast input.
    const gap=Math.abs(z.raw-z.priorStock)*100;
    const [band,n,avg,tail]=gap>=20?['至少 20',552,'8.47','24.90']:gap>=10?['10 至不足 20','2,302','4.35','14.94']:
      gap>=5?['5 至不足 10','2,151','4.07','13.54']:['不足 5','3,383','3.30','11.66'];
    return `<h4>全体可比基金 · 2026-12-23 固定回放</h4>
      <p>2026 年一、三季报共 8,388 组，平均绝对误差为原估计 8.25、沿用上次披露 4.88、校准 4.13 个百分点。total-v1 拟合资料截至 2025 年三季报。</p>
      <p>所选日原估计和上次公开仓位相差 ${pp(Math.abs(z.raw-z.priorStock),false)} 个百分点。历史差距${band} 个百分点的 ${n} 组，校准误差平均 ${avg}，第 95 分位 ${tail} 个百分点。</p>
      <p class="rv-stock-caution">实际仓位变动至少 10 个百分点的 1,161 组，平均误差由 12.39 升到 13.29。以上统计只检验两个季末，日度效果待验证。</p>`;
  }
  // The standalone preview advertises its signed, date-bound research sidecar.
  // A public build has no dependency on this optional file or the local server.
  let localStudy;
  function fetchStudy() {
    if(!localStudy)localStudy=(async()=>{
      const check=await root.fetch('/fund.html',{method:'HEAD',cache:'no-store',credentials:'omit',mode:'same-origin'});
      if(!check.ok||!check.headers.get('Link')?.includes('</kalman-research.html>'))return null;
      const res=await root.fetch('/kalman-lookup.json',{cache:'no-store',mode:'same-origin',credentials:'omit'});
      if(!res.ok)throw Error('research');
      const book=await res.json();
      if(book.schema!==1||book.reportedTruth!==false||!book.asOf||!book.entries)return null;
      book.localRanking=check.headers.get('Link').includes('</kalman-ranking.html>');
      return book;
    })().catch(()=>{localStudy=null;return null;});
    return localStudy;
  }
  async function connectStudy(panel,z) {
    if(!['127.0.0.1','localhost'].includes(root.location?.hostname)||!root.fetch||!/^\d{6}\.(OF|SZ|SH)$/.test(z.code))return;
    const head=panel.querySelector('[data-stock-summary]'), anchor=head?.querySelector('[data-stock-value]');
    if(!anchor)return;
    const book=await fetchStudy();
    if(!book||book.asOf!==z.date||panel.dataset.stockDate!==z.date||!anchor.isConnected||!head.contains(anchor))return;
    const v=book.entries[z.code];
    if(!v||!v.active||v.known!==z.referenceKnown||![v.raw,v.last,v.v1,v.on,v.off].every(finite)
       ||Math.abs(v.raw-z.raw)>1e-8||Math.abs(v.last-z.priorStock)>1e-8||Math.abs(v.v1-z.estimate)>1e-8
       ||!Number.isInteger(v.days)||v.days<5)return;
    anchor.parentNode.insertAdjacentHTML('afterend',`<span>新递推 <strong data-stock-filter>${pct(v.on)}</strong></span>`);
    head.classList.add('rv-with-filter');
    const sector=book.industryAsOf===z.date?v.sector:null;
    const hasSector=sector && typeof sector.name==='string' && [sector.old,sector.next,sector.distance].every(finite)
      && sector.old>=0 && sector.next>=0 && sector.distance>=0 && sector.distance<=1.05
      && Number.isInteger(sector.days) && sector.days>=15 && sector.days<=60;
    panel.querySelector('.rv-stock-more').textContent=hasSector?'总仓与行业复核':'查看对照';
    const body=panel.querySelector('[data-stock-observer]');
    if(!body)return;
    const url='/kalman-research.html?code='+encodeURIComponent(z.code);
    body.innerHTML=`<div><strong>每日净值更新</strong>
      <span>关闭 <b data-stock-off>${pct(v.off)}</b> → 开启 <b>${pct(v.on)}</b></span>
      <span>相差 ${pp(v.on-v.off)} 个百分点</span>
      <a data-accuracy-link href="${url}">逐只核对总仓误差 →</a></div>
      <p>从上次报告期末回算，纳入 ${v.days} 个有效观测。关闭时沿用相同的起点和转移规则。递推与校准是两个独立的研究结果，当日仓位没有披露真值。</p>
      ${hasSector?`<div class="rv-names-preview"><strong>行业估计</strong>
        <span>最大差异 · ${escape(sector.name)}　原版 <b>${pct(sector.old)}</b> → 新递推 <b>${pct(sector.next)}</b></span>
        <a data-sector-link href="${url}&amp;view=sector&amp;period=latest#one">对照 30 个行业与历史误差 →</a></div>
        <p>以此前公布的股票为线索，使用 ${sector.days} 个有效交易日。固定原 A 股行业合计权重，两个版本的差异不代表基金发生了买卖。</p>`:''}
      ${book.localRanking?`<div class="rv-names-preview"><strong>历史命中</strong><span>第一大行业和股票总仓都更准了吗？</span>
        <a data-ranking-link href="/kalman-ranking.html?focus=${encodeURIComponent(z.code)}">查看两期结果与退步案例 →</a></div>`:''}`;
    body.hidden=false;
  }
  function stockDetails(z,rows) {
    const ranks=signalNames.map((name,i)=>({name,v:z.values[i],weight:z.weights[i]})).sort((a,b)=>b.weight-a.weight);
    const origin=z.referenceType==='full'?'完整股票明细合计':'资产配置表';
    return `<div class="rv-stock-inner">
      <div class="rv-stock-observer" data-stock-observer hidden></div>
      <div class="rv-title"><h3>${escape(z.date)} · 总仓校准</h3>
      <button type="button" class="rv-action" data-stock-export>导出对照 ↓</button></div>
      <p>股票总仓为 A 股和港股占基金净值的比例。A 股已包含未映射和未知残余。校准值较原估计变化 ${pp(z.estimate-z.raw)} 个百分点，未分摊到图中的行业或个股。</p>
      <p>上次公开仓位来自 ${escape(z.referenceDate)} ${origin}，${escape(z.referenceKnown)} 可得。本次使用近 ${z.points} 期公开数据，同一段近 20 个交易日有 ${z.recentN} 次估计。</p>
      <div class="rv-stock-layout"><div><h4>各项对总仓估计的权重</h4>
        <table class="rv-grid"><thead><tr><th>来源</th><th>占净值</th><th>模型权重</th></tr></thead><tbody>${ranks.map(r=>`<tr><th scope="row">${r.name}</th>
          <td>${pct(r.v)}</td><td><span class="rv-stock-w"><i aria-hidden="true" style="width:${100*r.weight}%"></i>${pct(r.weight)}</span></td></tr>`).join('')}</tbody></table>
        <p>根据仓位稳定性、以往误差和近期波动调整权重。三项中位数取原估计、上次公开及近四期中位数的中间值。窗口不足时取已有记录。校准结果限制在 0 至 105%。</p>
      </div><div><h4>这只基金的季末核对</h4>
        ${rows.length?rows.map(r=>`<div class="rv-stock-pair" data-stock-report="${r.report}">
          <strong>${r.report}</strong><span>${r.available} 可得</span>
          <span>原估计 ${pct(r.raw)} · 校准 ${pct(r.estimate)} · 披露 ${pct(r.actual)}</span>
          <span>绝对误差 ${pp(r.rawError,false)} → ${pp(r.error,false)} 个百分点</span>
        </div>`).join(''):'<p>截至所选日，本基金暂无这两个季度可核对的完整记录。</p>'}
        ${stockCaution(z)}
      </div></div>
    </div>`;
  }
  function syncStock(target,view,daily) {
    const panel=target.querySelector('[data-stock-shadow]');
    const control=panel&&stockViews.get(panel);
    if(!control)return;
    const t=view.point?.date;
    const head=panel.querySelector('[data-stock-summary]'),body=panel.querySelector('[data-stock-body]');
    const selected=t&&t===view.selected?t:'';
    control.selected=selected;control.view=view;
    head.classList.remove('rv-with-filter');
    panel.querySelector('.rv-stock-more').textContent='校准依据';
    function unavailable(reason,retry=false) {
      delete panel.dataset.stockDate;
      panel.classList.add('rv-stock-missing');
      delete panel.dataset.wideGap;
      head.textContent=reason;
      body.innerHTML=`<p class="rv-stock-inner">当前只保留可核验的原始结果。${retry?'<button type="button" class="rv-action" data-stock-retry>重新加载依据</button>':'未用其他日期补值。'}</p>`;
      body.querySelector('[data-stock-retry]')?.addEventListener('click',()=>control.prepare(true));
    }
    if(!selected)return unavailable('当日没有估计，暂不校准。');
    if(t<=math.stockModel.lastLabel)return unavailable('所选日期早于校准模型可评估区间。');
    if(control.error)return unavailable('校准依据未加载完整。',true);
    if(!control.read){
      head.textContent='正在核对已披露仓位…';body.replaceChildren();delete panel.dataset.stockDate;
      control.prepare(false);return;
    }
    try {
      const z=control.read(t);
      if(z.reason)return unavailable(z.reason);
      const modelTotal=asset(view.point,'A')+asset(view.point,'港股');
      if(!finite(modelTotal)||Math.abs(modelTotal-z.raw)>1e-8)return unavailable('总仓与当日明细不一致，暂不校准。');
      panel.classList.remove('rv-stock-missing');
      panel.dataset.stockDate=t;
      if(Math.abs(z.raw-z.priorStock)>=.20) panel.dataset.wideGap='true';
      else delete panel.dataset.wideGap;
      head.innerHTML=`<span>原估计 <strong data-stock-raw>${pct(z.raw)}</strong></span>
        <span>上次公开 <strong data-stock-prior>${pct(z.priorStock)}</strong></span>
        <span>校准 <strong data-stock-value>${pct(z.estimate)}</strong></span>${panel.dataset.wideGap?'<span class="rv-stock-gap">原估计与上次公开相差至少 20 个百分点</span>':''}`;
      connectStudy(panel,z);
      if(!panel.open){body.replaceChildren();return;}
      const rows=math.checkStockReports(control.read,control.detail,t);
      body.innerHTML=stockDetails(z,rows);
      body.querySelector('[data-stock-export]').addEventListener('click',()=>stockExport(z,rows));
    } catch (_) {unavailable('校准输入未通过核对。',true);}
  }
  function bindStock(target,view,daily,loader,remember) {
    const panel=target.querySelector('[data-stock-shadow]');
    if(!panel)return;
    const state={read:null,selected:'',error:false,pending:false,detail:null,view};
    state.prepare=async retry=>{
      if(state.pending||state.read&&!retry)return;
      state.pending=true;state.error=false;
      if(retry)panel.querySelector('[data-stock-summary]').textContent='正在重新核对…';
      try {
        const {detail,hold,market}=await loader(retry);
        if(!Array.isArray(market)||!market.length)throw new Error('交易日历缺失');
        const previous=stockReaders.get(daily);
        if(!retry&&previous&&previous.detail===detail&&previous.hold===hold&&previous.market===market)state.read=previous.read;
        else {
          state.read=math.stockReader(daily,detail,hold,market);
          stockReaders.set(daily,{read:state.read,detail,hold,market});
        }
        state.detail=detail;
      } catch(_){state.error=true;state.read=null;}
      state.pending=false;
      if(panel.isConnected&&target.querySelector('[data-stock-shadow]')===panel)syncStock(target,state.view,daily);
    };
    stockViews.set(panel,state);
    panel.addEventListener('toggle',()=>{
      if(!panel.isConnected)return;
      remember(panel.open);
      syncStock(target,state.view,daily);
    });
    syncStock(target,view,daily);
  }
  // One corrected-v2 point per reading. Never carry a v3 grade onto v2 weights.
  function equityFocus(view,daily) {
    const {point,change}=view;
    if(!point||daily.algorithm_version!=='corrected-v2')return '';
    const groups=point.groups;
    const excluded=['港股','债券','未映射','未知残余'];
    const names=daily.names.filter(name=>!excluded.includes(name));
    if(names.length!==30||new Set(names).size!==30||
       [...names,...excluded].some(k=>!finite(groups[k])||groups[k]<0))return '';
    const a=asset(point,'A'), stock=a+groups['港股'];
    const unknown=groups['未映射']+groups['未知残余'],mapped=a-unknown;
    const previous=change.previous;
    const delta=previous?stock-asset(previous,'A')-previous.groups['港股']:null;
    const shift=finite(delta)?`<span data-stock-shift="${delta}">${escape(pp(delta))} 个百分点</span>`:'';
    // Display guard from the presentation study. No redistribution of gaps.
    const supported=mapped>=.03-1e-12&&unknown<a*(.20-1e-12);
    const top=supported?names.filter(k=>groups[k]>0).sort((k,l)=>groups[l]-groups[k]).slice(0,3):[];
    const buttons=top.map(name=>`<button type="button" data-focus-sector="${escape(name)}" aria-label="${escape(name)} ${escape(pct(groups[name]))}，查看走势" aria-pressed="${view.industry===name}"><span>${escape(name)}</span><strong>${escape(pct(groups[name]))}</strong></button>`).join('');
    const sectors=supported?`<div class="rv-focus-sectors">
      <span>A 股行业前 ${top.length} · 占净值 ${escape(pct(top.reduce((s,k)=>s+groups[k],0)))}</span>
      <div>${buttons}</div></div>`:
      `<div class="rv-focus-gap" data-focus-gap>行业覆盖不足，暂不列出前三。已归类 ${escape(pct(Math.max(0,mapped)))}，未映射及未知 ${escape(pct(unknown))}，均占基金净值。</div>`;
    const alarms=daily.segments[point.segment]?.diagnostics?.eventp_alarm_dates;
    const events=previous&&Array.isArray(alarms)?alarms.filter(d=>d>previous.date&&d<=point.date):[];
    const large=finite(delta)&&Math.abs(delta)>=.1-1e-12;
    const signals=[];
    if(large)signals.push(`股票总仓估计${delta<0?'下降':'上升'}至少 10 个百分点`);
    if(events.length)signals.push(`净值收益偏离模型参考值，最近触发于 ${escape(events.at(-1))}`);
    return `<div class="rv-focus" data-focus-date="${escape(point.date)}">
       <div class="rv-focus-stock"><span>股票总仓估计 · A 股与港股</span>
         <div><strong data-focus-stock="${stock}">${escape(pct(stock))}</strong>${shift}</div></div>
       ${sectors}</div>
       ${signals.length?`<p class="rv-warning" data-focus-signal>${signals.join('。')}。仅作复核线索，无法据此确认基金买卖。</p>`:''}`;
  }
  function exposure(view, daily) {
    const point=view.point;
    const prior=point && daily.segments[point.segment]?.diagnostics?.public_prior;
    const nav=dateAt(daily.code);
    const {step,previous:last,reason}=view.change;
    const compare=!!last;
    const positions = [['A','A 股估计'],['港股','港股估计'],['债券','债券估计'],['未知残余','A 股中未知残余']];
    const shift = key => compare && finite(asset(point,key)) && finite(asset(last,key)) ? pp(asset(point,key)-asset(last,key)) + ' 个百分点' : '';
    const total = positions.slice(0,3).reduce((s,[key])=>s+asset(point,key),0);
    const shiftLabel=compare?`较 ${last.date} · 前 ${step} 个估计日`:reason+'，不计算变化';
    return `${equityFocus(view,daily)}<div class="rv-summary rv-exposure">${positions.map(([key,label])=>metric(label,pct(asset(point,key)),shift(key),'',`data-filter-asset="${key}"`)).join('')}</div>
      <div class="rv-facts">
        <span>${point?shiftLabel:'该日缺少估计，不能计算变化'}</span>
        ${point?`<span>资产先验 ${escape(prior?.asset_report||'待核')} · ${escape(prior?.asset_available||'待核')} 可得</span>`:''}
      </div>
      ${nav && nav>view.latest?`<p class="rv-warning">净值已到 ${escape(nav)}，仓位估计停在 ${escape(view.latest)}，未沿用到之后的净值日。</p>`:''}
      ${finite(total)&&total>1.00005?`<p class="rv-warning">三类资产估计合计 ${pct(total)}。模型未强制合计为 100%，不能据此反推现金仓位。</p>`:''}`;
  }
  function updateExplorer(target,view,daily,svg,x,display) {
    const point=view.point;
    updateRanking(target,view);
    syncStock(target,view,daily);
    const summary=target.querySelector('[data-exposure]');
    if(summary)summary.innerHTML=exposure(view,daily);
    const note=target.querySelector('[data-kalman-unknown-note]');
    const unknown=point?.groups['未知残余'];
    if(note) {
      note.hidden=!(unknown>0);
      note.textContent=note.hidden?'':`有 ${display(unknown)} 的股票仓位暂时不能归到具体行业，已计入 A 股估计，没有摊入已知行业。`;
    }
    const title=target.querySelector('.daily-explorer-chart h3');
    if(view.industry) {
      const value=point?.groups[view.industry];
      if(title)title.textContent=view.industry+' · '+(finite(value)?display(value):'—');
      const circle=svg.querySelector('[data-daily-marker]');
      if(circle){
        circle.setAttribute('visibility',finite(value)?'visible':'hidden');
        if(finite(value)) {
          circle.setAttribute('cx',48+(Date.parse(point.date)-Date.parse(view.start))/Math.max(1,Date.parse(view.end)-Date.parse(view.start))*(svg.viewBox.baseVal.width-63));
          circle.setAttribute('cy',280-248*value/Number(circle.dataset.high));
          circle.querySelector('title').textContent=point.date+' '+view.industry+' '+display(value);
        }
      }
    }
    const segment=target.querySelector('[data-current-only]');
    if(segment)segment.hidden=!!point && point.date===view.latest && view.selected===view.latest;
    const stocks=target.querySelector('[data-latest-stocks]');
    if(stocks)stocks.hidden=segment&&!segment.hidden;
    svg.setAttribute('aria-label',`${view.industry||'整体配置'} · ${view.selected} · ${point?('估计日 '+point.date):'暂无估计'}，左右键切换日期`);
  }
  function historyPlot(rows, chosen) {
    const high=Math.max(.000001,...rows.map(e=>e.halfL1));
    return `<div class="rv-history" role="group" aria-label="按报告期核对行业偏差">
      ${rows.map(e=>`<button type="button" data-match="${e.report}" aria-pressed="${chosen===e}" title="${e.report} · ${pp(e.halfL1,false)} 个百分点">
        <b>${pp(e.halfL1,false)}</b><span><i style="height:${100*e.halfL1/high}%"></i></span><time>${e.report.slice(0,4)}${e.report.endsWith('-06-30')?' 中报':' 年报'}</time></button>`).join('')}
    </div>`;
  }
  function baseline(item,matched) {
    const pair=item.frozen;
    if(!pair)return '<p class="rv-foot rv-static-gap">上一期完整披露缺少合格配对，或在估计日之前尚不可得，本期没有静态对照。</p>';
    const diff=pair.gain,sign=Math.abs(diff)<1e-12?0:Math.sign(diff);
    const comparable=matched.filter(m=>m.frozen && m.report<=item.report);
    const wins=comparable.filter(m=>m.frozen.gain>1e-12).length;
    return `<div class="rv-static-check" data-static-reference>
      <div><span>上期披露权重不变</span><b>${pp(pair.halfL1,false)}</b><small>个百分点</small></div>
      <div><span>本期模型偏差${sign>0?'减少':sign<0?'增加':'持平'}</span>${sign?`<b>${pp(Math.abs(diff),false)}</b><small>个百分点</small>`:''}</div>
      <div><span>截至本期，模型偏差更小</span><b>${wins} / ${comparable.length}</b><small>个可比报告期</small></div>
      <p>对照沿用 ${pair.report} 的 31 项披露权重（${pair.available} 可得）。只比较相邻且已通过核对的报告期。</p>
    </div>`;
  }
  function reconciliationTable(item,sort) {
    const rows=sortRows(item.rows,sort);
    const high=Math.max(.000001,...rows.map(row=>Math.abs(row.diff)));
    return `<table class="rv-grid rv-reconcile"><thead><tr><th scope="col">中信一级</th>${sortCol('estimate','估计',sort)}${sortCol('truth','披露',sort)}${sortCol('diff','偏差',sort)}${sortCol('magnitude','低估　/　高估',sort)}</tr></thead>
    <tbody>${rows.map(r=>`<tr><th scope="row">${escape(r.name)}</th><td title="${(100*r.estimate).toFixed(4)}%">${pct(r.estimate)}</td><td>${pct(r.truth)}</td><td><b>${pp(r.diff)}</b></td><td>${bar(r.diff,high)}</td></tr>`).join('')}</tbody></table>`;
  }
  function download(code, matched) {
    const header=['基金','估计日','报告期','披露可得日','先验报告期','先验可得日','行业','估计占净值%','披露占净值%','偏差pp','31项半L1距离pp','未知残余%','模型','上期报告期','上期可得日','静态行业占净值%','静态半L1距离pp','模型减少偏差pp'];
    const lines=matched.flatMap(e=>e.rows.map(row=>[code,e.date,e.report,e.available,e.prior.asset_report,e.prior.asset_available,row.name,
      row.estimate*100,row.truth*100,row.diff*100,e.halfL1*100,e.unknown*100,'corrected-v2 / legacy-a-prefix',
      e.frozen?.report,e.frozen?.available,finite(row.priorTruth)?row.priorTruth*100:null,
      e.frozen?e.frozen.halfL1*100:null,e.frozen?e.frozen.gain*100:null]));
    saveCsv(code+'-Kalman-披露核对',[header,...lines]);
  }
  function bindValidation(target, daily, data, selected, onSelect, inspect) {
    const code=daily.code;
    const detail=root.FUND_DETAIL_DATA?.[code];
    const dates=(root.FUND_COMMON_BENCHMARKS?.benchmarks?.['000300.SH']?.series||[]).map(row=>row[0]);
    if(!data?.endpoints?.length) {
      target.innerHTML='<p class="rv-warning">当前基金没有可配对的完整披露期。仍可切换到每日估计，查看可用轨迹。</p>'; return;
    }
    let result;
    try{result=math.matchReports(daily,data,detail,dates);}catch(err){target.innerHTML=errorText(err);return;}
    const {matched,excluded}=result;
    const issues=excluded.length?`<details class="rv-notes rv-warning" open><summary>未纳入核对的报告期 · ${excluded.length}</summary>${excluded.map(x=>`<p>${escape(x.report)} · ${escape(x.reason)}</p>`).join('')}</details>`:'';
    if(!matched.length) {target.innerHTML=issues+'<p class="rv-warning">没有通过核对的报告期。</p>';return;}
    const state={key:'magnitude',field:'diff',direction:-1};
    let current=matched.find(e=>e.report===selected)||matched.at(-1);
    let warn=selected && selected!==current.report;
    const draw=()=>{
      const e=current;
      const extra = (label,estimate,truth) => `<tr><th scope="row">${label}</th><td>${pct(estimate)}</td><td>${pct(truth)}</td><td>${finite(truth)?pp(estimate-truth):'—'}</td></tr>`;
      const pos=e.rows.filter(row=>row.diff>0)[0], neg=e.rows.filter(row=>row.diff<0)[0];
      target.innerHTML=`<section class="rv rv-validation">
        <div class="rv-head"><div><h2>持仓披露核对</h2><p>将当前模型在期末的估计，与之后公布的同一报告期持仓配对。下列差值均为估计减披露。</p></div>
        <label>报告期 <select data-match-date>${matched.slice().reverse().map(r=>`<option value="${r.report}"${r===e?' selected':''}>${r.report}</option>`).join('')}</select></label></div>
        ${warn?'<p role="status" class="rv-warning">链接中的报告期未通过配对，当前显示最近可核对的一期。</p>':''}${issues}
        <div class="rv-summary">
          ${metric('行业偏差 · 半 L1 距离',pp(e.halfL1,false),'个百分点 · 31 项','', 'data-half-l1')}
          ${metric('估计偏高最多',pos?.name||'—',pos?pp(pos.diff)+' 个百分点':'')}
          ${metric('估计偏低最多',neg?.name||'—',neg?pp(neg.diff)+' 个百分点':'')}
          ${metric('未分配的未知残余',pct(e.unknown),'不纳入行业偏差')}
        </div>
        <div class="rv-match-grid">
          <div><div class="rv-title"><h3>历期行业偏差</h3><span>共 ${matched.length} 期 · 单位为百分点</span></div>
            ${historyPlot(matched,e)}<p class="rv-foot">选择柱形切换报告期。数值越小，31 项行业权重的合计偏差越小。</p></div>
          <div class="rv-dates"><div class="rv-title"><h3>可得时间</h3><button type="button" class="rv-action" data-trace>查看估计日 →</button></div>
            <dl><div><dt>资产先验 · ${e.prior.asset_report}</dt><dd>${e.prior.asset_available} 可得</dd></div>
              <div><dt>卡尔曼估计日</dt><dd>${e.date}</dd></div>
              <div><dt>报告期末</dt><dd>${e.report}</dd></div>
              <div><dt>完整持仓可得</dt><dd>${e.available}</dd></div></dl></div>
        </div>
        ${baseline(e,matched)}
        <details class="rv-notes"><summary>核对口径与其他资产 <span>港股、债券另列</span></summary>
          <table class="rv-grid"><thead><tr><th>资产</th><th>估计</th><th>披露</th><th>偏差（百分点）</th></tr></thead>
          <tbody>${extra('A 股 · 31 项',e.estimateA,e.actualA)}${extra('港股',e.estimateHK,e.actualHK)}${extra('债券',e.estimateBond,e.actualBond)}</tbody></table>
          <p>半 L1 距离为 30 个中信一级行业加未映射项的估计与披露之差，分别取绝对值后求和再除以 2。各项占基金净值，不重新归一。未知残余、港股和债券不参与计算，缺失值用“—”标记。这个距离不能换算成预测准确率、跟踪误差或换手率。</p>
          <p>采用当前 corrected-v2 逐日滤波，初始设置为 legacy-a-prefix。匹配唯一估计日，距报告日最多 4 个自然日，所用资产先验当时已可得，完整持仓在之后才可得。披露行业加港股与股票总仓位相差超过 1 个百分点时剔除。静态对照直接沿用上期 31 项权重，未计价格漂移或调仓。比较结果只反映披露日行业偏差。历史回放使用已有数据，未逐日保存当时预测。</p>
        </details>
        <div class="rv-title rv-table-title"><div><h3>行业估计与披露</h3><span>占基金净值 · 偏差单位为百分点</span></div><button type="button" data-match-export class="rv-action">导出各期明细 ↓</button></div>
        <div class="rv-table-wrap" tabindex="0" role="region" aria-label="行业估计与披露明细" data-match-table>${reconciliationTable(e,state)}</div>
      </section>`;
      const plot=target.querySelector('.rv-history'), active=plot.querySelector('[aria-pressed=true]');
      const step=plot.children.length>1?plot.children[1].offsetLeft-plot.children[0].offsetLeft:0;
      const position=step?Math.round((active.offsetLeft-(plot.clientWidth-active.clientWidth)/2)/step)*step:0;
      plot.scrollLeft=Math.max(0,position);
    };
    function select(report) {
      current=matched.find(e=>e.report===report)||current;
      warn=false;onSelect(current.report);draw();
    }
    target.addEventListener('change',ev=>{
      if(ev.target.matches('[data-match-date]')){select(ev.target.value);target.querySelector('[data-match-date]').focus({preventScroll:true});}
    });
    target.addEventListener('click',ev=>{
      const b=ev.target.closest('button'); if(!b)return;
      if (b.dataset.match) {select(b.dataset.match);target.querySelector('[data-match][aria-pressed=true]').focus({preventScroll:true});}
      if (b.dataset.sort) {
        changeSort(state,b.dataset.sort);
        const el=target.querySelector('[data-match-table]');
        el.innerHTML=reconciliationTable(current,state);
        el.querySelector(`[data-sort="${b.dataset.sort}"]`).focus({preventScroll:true});
      }
      if (b.hasAttribute('data-match-export')) download(code,matched);
      if (b.hasAttribute('data-trace'))inspect(current.date);
    });
    draw();
  }
  root.FilterViews={stockShell,bindStock,exposure,updateExplorer,bindValidation,rankControls,bindRanking};
})(window,window.ResearchMath,window.ResearchViews);
