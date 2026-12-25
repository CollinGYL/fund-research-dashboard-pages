/* Brinson-Fachler · presentation, accessible controls and per-period audit trail. */
(function (root, math) {
  'use strict';
  const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite = Number.isFinite;
  function number(x, signed = true, precision = 2) {
    if (!finite(x)) return '—';
    const abs = Math.abs(x);
    const digits = abs > 0 && abs < .01 ? Math.max(3, precision) : precision;
    const value = abs && abs < 10 ** -digits / 2 ? '<' + (10 ** -digits).toFixed(digits) : abs.toFixed(digits);
    return (x < 0 ? '−' : signed && x > 0 ? '+' : '') + value;
  }
  const pp = (x, signed = true) => finite(x) ? number(x * 100, signed) : '—';
  const pct = (x, signed = false) => finite(x) ? pp(x,signed) + '%' : '—';
  const tone = x => x > 0 ? 'rv-pos' : x < 0 ? 'rv-neg' : '';
  const metric = (label, value, note='', color='', attr='') =>
    `<div class="rv-metric" ${attr}><span>${escape(label)}</span><strong class="${color}">${escape(value)}</strong>${note ? `<small>${escape(note)}</small>` : ''}</div>`;
  const bar = (x, max) => `<span class="rv-track" aria-hidden="true"><i class="${tone(x)}" style="width:${max ? Math.abs(x)/max*50 : 0}%;${x>=0?'left':'right'}:50%"></i></span>`;
  const sortCol = (id, label, state) => {
    const on = id === state.key;
    return `<th scope="col" aria-sort="${on ? state.direction===1 ? 'ascending' : 'descending' : 'none'}"><button type="button" data-sort="${id}">${label}<i aria-hidden="true">${on ? state.direction===1 ? '↑' : '↓' : '↕'}</i></button></th>`;
  };
  function sortRows(rows, state) {
    const get = row => state.key === 'magnitude' ? Math.abs(row[state.field]) : row[state.key];
    return [...rows].sort((a,b) => state.direction * (get(a) - get(b)) || a.name.localeCompare(b.name,'zh-CN'));
  }
  function changeSort(state, key) {
    state.direction = key === state.key ? -state.direction : -1;
    state.key = key;
  }
  function saveCsv(name, rows) {
    const cell = value => {
      if (typeof value === 'number') return finite(value) ? String(value) : '';
      const s = String(value ?? '');
      return '"' + (/^\s*[=+\-@]/.test(s) ? "'" : '') + s.replaceAll('"','""') + '"';
    };
    const blob = new Blob(['\uFEFF' + rows.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name + '.csv';
    a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 3000);
  }
  function errorText(error) {
    return `<p class="rv-warning" role="alert">${escape(error.message || '暂时无法核对这部分数据。')}</p>`;
  }
  const spanLabel = (from, to) => `${escape(from)} <span aria-hidden="true">→</span> ${escape(to)}`;
  function rangeState(b) {
    const spans = math.blocks(b.periods);
    const params = new URLSearchParams(location.search);
    const base = spans.at(-1);
    const start = params.get('bfStart'), end = params.get('bfEnd');
    const valid = (!start && !end) || b.periods.some(p=>p.period_start===start) && b.periods.some(p=>p.period_end===end);
    return {
      spans, start:valid && start || base.start, end:valid && end || base.end,
      dimension:params.get('bfGroup')==='sector'?'sector':'level1',
      invalid:!valid, sort:{key:'magnitude',field:'total',direction:-1}
    };
  }
  function rangeButtons(b, state) {
    const last = b.periods.at(-1);
    const base = state.spans.at(-1);
    const option = (start,end,label) => `<button type="button" data-bf-start="${start}" data-bf-end="${end}" aria-pressed="${start===state.start && end===state.end}">${label}</button>`;
    return `<div class="rv-controls">
        <div class="rv-choices" role="group" aria-label="常用期间">${option(base.start,base.end,state.spans.length===1?'全部可用期':'最近连续段')}${base.count>1?option(last.period_start,last.period_end,'最近一期'):''}</div>
        <div class="rv-range">${['start','end'].map((key,i)=>`<label>${i?'至':'从'}<select id="brinson-range-${key}" aria-label="归因${i?'终点':'起点'}">${b.periods.map(p=>p['period_'+key]).map(val=>`<option value="${val}"${state[key]===val?' selected':''}>${val}</option>`).join('')}</select></label>`).join('')}</div>
      </div>
      ${state.invalid?'<p role="status" class="rv-warning">链接中的日期已无对应期间，当前展示最近连续段。</p>':''}
      ${state.spans.length>1?`<div class="rv-warning rv-breaks"><strong>历史有 ${state.spans.length-1} 处缺口</strong><span>可分段查看，跨段无法累计</span>
        ${state.spans.map(s=>option(s.start,s.end,spanLabel(s.start,s.end))).join('')}</div>`:''}`;
  }
  function brinson(b) {
    if (!b?.summary || !b.periods?.length) return '<p class="rv-warning">尚无完整持仓可用于归因。</p>';
    const s=b.summary, last=b.periods.at(-1);
    const navDate=root.FUND_DETAIL_DATA?.[s.fund_code]?.nav?.at(-1)?.[0];
    const pending=s.update_status==='pending' || (navDate && last.period_end<navDate);
    try {
      const state=rangeState(b);
      return `<section class="rv rv-brinson" data-brinson>
        <div class="rv-head"><div><h2>Brinson 归因<span class="rv-qualifier">A 股静态组合</span></h2>
        <p>${escape(s.manager_names)} · ${escape(s.manager_start)} 起任职 · 以半年报和年报披露的期初持仓回看，收益不含港股、债券和期间调仓。</p></div>
        <div data-brinson-freshness class="rv-asof ${pending?'rv-waiting':''}">${pending?'待补齐 · ':''}归因截至 <b>${escape(last.period_end)}</b></div></div>
        ${pending?`<p class="rv-warning">${escape(s.update_reason||'部分归因输入尚未到齐')}${navDate?' · 本基金净值截至 '+escape(navDate):''}</p>`:''}
        <div data-bf-controls>${rangeButtons(b,state)}</div>
        <div id="brinson-range-output" aria-live="off"></div>
      </section>`;
    } catch(error) { return errorText(error); }
  }
  function componentPlot(value) {
    const entries = [['行业配置','allocation'],['纯选股','selection'],['交互','interaction']];
    const max = Math.max(...entries.map(([,k])=>Math.abs(value.totals[k])));
    return `<div class="rv-components"><div class="rv-title"><h3>收益差拆解</h3><span>个百分点</span></div>
      ${entries.map(([name,k])=>`<div class="rv-barrow"><span>${name}</span>${bar(value.totals[k],max)}<b class="${tone(value.totals[k])}" data-effect="${k}">${pp(value.totals[k])}</b></div>`).join('')}
      <div class="rv-subtotal"><span>选股含交互 <small>纯选股 ＋ 交互</small></span><b class="${tone(value.totals.joint)}" data-effect="joint">${pp(value.totals.joint)}</b></div></div>`;
  }
  function periodPlot(value) {
    const max = Math.max(...value.periods.map(p=>Math.abs(p.total)));
    return `<div class="rv-periods"><div class="rv-title"><h3>分期贡献</h3><span>${value.periods.length===1?'单期':'Carino 链接'} · 百分点</span></div>
      <div class="rv-scroll-periods">${value.periods.slice().reverse().map(p=>`<button type="button" class="rv-barrow" data-bf-start="${p.raw.period_start}" data-bf-end="${p.raw.period_end}" title="单独查看本期 · 当期收益差 ${pp(p.active)} 个百分点"><span>${spanLabel(p.raw.period_start,p.raw.period_end)}</span>${bar(p.total,max)}<b class="${tone(p.total)}">${pp(p.total)}</b></button>`).join('')}</div>
      <p>${value.periods.length===1?'单期采用期初完整持仓，假设期内不调仓。':'选择一期可查看当期收益差。链接贡献随所选区间变化。'}</p></div>`;
  }
  const effectFields=[['allocation','配置'],['selection','纯选股'],['interaction','交互'],['joint','选股含交互']];
  const returnText = (weight, value) => weight > 0 && finite(value) ? pct(value,true) : '—';
  function detailTable(group) {
    return `<div class="rv-row-open"><strong>${escape(group.name)} · 分期核对</strong>
      <span> 权重按各自组合计算。没有持仓的一方不列行业收益。</span>
      <table class="rv-inner"><thead><tr><th scope="col">期初 / 行业</th><th>组合权重</th><th>基准权重</th><th>组合收益</th><th>基准收益</th><th>原始贡献</th><th>链接系数</th><th>链接贡献</th></tr></thead>
      <tbody>${group.details.slice().reverse().map(({raw:r,name,factor,total})=>`<tr><th scope="row">${r.period_start} · ${escape(name)}</th><td>${pct(r.portfolio_weight)}</td><td>${pct(r.benchmark_weight)}</td><td>${returnText(r.portfolio_weight,r.portfolio_return)}</td><td>${returnText(r.benchmark_weight,r.benchmark_return)}</td><td>${pp(r.allocation_effect+r.selection_effect+r.interaction_effect)}</td><td>${number(factor,false,4)}</td><td>${pp(total)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function industryTable(v, state) {
    const sort = state.sort;
    const rows = sortRows(v.rows, sort);
    const max = Math.max(...rows.map(r=>Math.abs(r.total)));
    const label = state.dimension==='sector'?'板块':'行业';
    return `<div class="rv-title rv-table-title">
      <div><h3>${label}贡献</h3><span>贡献单位为百分点 · 选择行名看分期</span></div>
      <div class="rv-table-actions">
        <div class="rv-choices" role="group" aria-label="归因层级">${[['level1','中信一级'],['sector','板块']].map(([id,name])=>`<button type="button" data-brinson-dimension="${id}" aria-pressed="${state.dimension===id}">${name}</button>`).join('')}</div>
        <button type="button" class="rv-action" data-bf-export>导出明细 ↓</button>
      </div></div>
      <div class="rv-table-wrap" tabindex="0" role="region" aria-label="${label}贡献表，横向可查看全部列">
        <table class="rv-grid"><thead><tr><th scope="col">${label}</th>${sortCol('magnitude','贡献幅度',sort)}${sortCol('total','合计',sort)}${effectFields.map(([id,key])=>sortCol(id,key,sort)).join('')}${sortCol('portfolio','组合均重',sort)}${sortCol('benchmark','基准均重',sort)}</tr></thead>
          <tbody>${rows.map((row,i)=>`<tr><th scope="row"><button type="button" data-bf-expand="${i}" aria-expanded="false" aria-controls="rv-details-${i}">${escape(row.name)}</button></th>
            <td>${bar(row.total,max)}</td><td><strong class="${tone(row.total)}" title="${number(100*row.total,true,6)}">${pp(row.total)}</strong></td>
            ${effectFields.map(([id])=>`<td class="${tone(row[id])}" title="${number(row[id]*100,true,6)}">${pp(row[id])}</td>`).join('')}
            <td>${pct(row.portfolio)}</td><td>${pct(row.benchmark)}</td></tr>
            <tr id="rv-details-${i}" hidden><td colspan="9"></td></tr>`).join('')}</tbody>
        </table>
      </div>
      <p class="rv-foot">${label==='板块'?'板块汇总中信一级行业贡献，未分类项单列。':''}均重按所选 ${v.periods.length} 期的期初权重等权平均。选股含交互已包含在合计中。</p>`;
  }
  const priceRule = summary=>summary.max_endpoint_age_days===10
    ?'期初、期末均回溯不超过 10 个自然日。两端报价日须不同，组合和基准的定价权重覆盖均须达到 95%。'
    :'保留历史计算口径。该批次未记录双端报价日期上限。';
  function audit(v,summary) {
    const last = v.periods.at(-1);
    return `<details class="rv-notes"><summary>定价覆盖与计算方法 <span>${summary.max_endpoint_age_days===10?'双端报价 ≤ 10 天':'历史口径'} · 末期覆盖 ${pct(last.coverage)} · ${last.raw.priced_a_share_count} / ${last.raw.a_share_holding_count} 只</span></summary>
      <div class="rv-table-wrap" tabindex="0" role="region" aria-label="各期定价覆盖">
        <table class="rv-grid"><thead><tr><th>期间</th><th>披露 A 股 / 净值</th><th>已定价 / 净值</th><th>权重覆盖</th><th>已定价只数</th><th>基准权重覆盖</th><th>单期收益差</th><th>链接贡献</th></tr></thead>
        <tbody>${v.periods.map(({raw:p,coverage,active,total})=>`<tr><th>${spanLabel(p.period_start,p.period_end)}</th><td>${pct(p.disclosed_a_share_weight)}</td><td>${pct(p.priced_a_share_weight)}</td><td>${pct(coverage)}</td><td>${p.priced_a_share_count} / ${p.a_share_holding_count}</td><td>${pct(p.benchmark_weight_coverage)}</td><td>${pp(active)}</td><td>${pp(total)}</td></tr>`).join('')}</tbody></table></div>
      <p>${priceRule(summary)} 组合定价覆盖按已定价 A 股权重除以披露 A 股权重计算。表内的跨期组合和基准权重均为所选期间的等权平均。</p>
      <p>半年报、年报的完整持仓通常在期初之后才公布。这里把可定价 A 股归一到 100%，与按成分股权重重建的中证 800 代理比较。结果不等同于基金净值收益、合同基准表现或当时能执行的交易。停牌、价格陈旧和未映射行业可能影响估算。</p>
      <p>Brinson–Fachler 将各行业的收益差分为三项。配置为行业权重差乘以基准行业相对基准整体的收益差，纯选股为基准行业权重乘以行业内收益差，交互为权重差乘以行业内收益差。单期缺少一方持仓时，收益列留空。</p>
      <p>组合和基准分别复利累计，二者相减得到收益差。Carino 用当期对数收益差与普通收益差之比，除以全区间同一比率，作为当期链接系数。两收益相等时使用连续极限。三项与行业合计核对误差不超过 0.0001 个百分点，展示数有四舍五入。</p>
    </details>`;
  }
  function downloadBrinson(b,v,state) {
    const rows=[['基金','区间起','区间止','归类','行业','期初','期末','组合权重%','基准权重%','组合行业收益%','基准行业收益%','原始配置pp','原始纯选股pp','原始交互pp','链接系数','链接配置pp','链接纯选股pp','链接交互pp','选股含交互pp','合计pp','口径','定价规则']];
    const ret=(w,r)=>w>0&&finite(r)?100*r:null;
    for (const group of sortRows(v.rows,state.sort)) for (const d of group.details) {
      const r=d.raw;
      rows.push([b.summary.fund_code,state.start,state.end,group.name,d.name,r.period_start,r.period_end,r.portfolio_weight*100,r.benchmark_weight*100,
        ret(r.portfolio_weight,r.portfolio_return),ret(r.benchmark_weight,r.benchmark_return),r.allocation_effect*100,r.selection_effect*100,r.interaction_effect*100,
        d.factor,d.allocation*100,d.selection*100,d.interaction*100,d.joint*100,d.total*100,'披露 A 股静态回看 / 中证800成分重建代理',priceRule(b.summary)]);
    }
    saveCsv(`${b.summary.fund_code}-Brinson-${state.start}-${state.end}`,rows);
  }
  function bindBrinson(b, sectors) {
    const container = document.querySelector('[data-brinson]');
    if (!container || !b || container.dataset.bound) return;
    container.dataset.bound='true';
    const state=rangeState(b);
    let value;
    const output=container.querySelector('#brinson-range-output');
    const controls=container.querySelector('[data-bf-controls]');
    const focus = selector => container.querySelector(selector)?.focus({preventScroll:true});
    const draw=(sync=false)=>{
      if (sync) {
        const url=new URL(location.href);
        for (const [key,val] of Object.entries({bfStart:state.start,bfEnd:state.end,bfGroup:state.dimension})) url.searchParams.set(key,val);
        history.replaceState(history.state,'',url);
        controls.innerHTML=rangeButtons(b,state);
      }
      const open = output.querySelector('.rv-notes')?.open;
      try {
        value=math.link(b,state.start,state.end,state.dimension==='sector'?sectors:null);
        const latest=value.periods.at(-1);
        output.innerHTML=`<div class="rv-summary">
          ${metric('组合与基准收益差',pp(value.diff),'个百分点',tone(value.diff),'data-bf-difference')}
          ${metric('A 股组合收益',pct(value.portfolio,true),'期初持仓静态回看')}
          ${metric('中证 800 代理收益',pct(value.benchmark,true),'成分股重建')}
          ${metric('末期定价覆盖',pct(latest.coverage),`已定价 ${latest.raw.priced_a_share_count} / ${latest.raw.a_share_holding_count} 只`)}
        </div>
        <div class="rv-analysis">${componentPlot(value)}${periodPlot(value)}</div>
        ${audit(value,b.summary)}
        <div data-bf-table>${industryTable(value,state)}</div>`;
        if (open) output.querySelector('.rv-notes').open=true;
      } catch(error) { value=null;output.innerHTML=errorText(error); }
    };
    container.addEventListener('change',e=>{
      if (!e.target.matches('[id^="brinson-range-"]')) return;
      const key=e.target.id.endsWith('start')?'start':'end';
      state[key]=e.target.value; state.invalid=false;
      if (state.start>=state.end) {
        const p=b.periods.find(p=>p['period_'+key]===state[key]);
        state.start=p.period_start; state.end=p.period_end;
      }
      draw(true);focus('#'+e.target.id);
    });
    container.addEventListener('click',e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      const d=btn.dataset;
      if(d.bfStart){
        Object.assign(state,{start:d.bfStart,end:d.bfEnd,invalid:false});
        draw(true);focus('#brinson-range-start');
      } else if (d.brinsonDimension && state.dimension!==d.brinsonDimension) {
        state.dimension=d.brinsonDimension;
        draw(true);focus(`[data-brinson-dimension="${state.dimension}"]`);
      } else if (d.sort && value) {
        changeSort(state.sort,d.sort);
        const holder=output.querySelector('[data-bf-table]');
        const x=holder.querySelector('.rv-table-wrap').scrollLeft;
        holder.innerHTML=industryTable(value,state);
        holder.querySelector('.rv-table-wrap').scrollLeft=x;
        focus(`[data-sort="${d.sort}"]`);
      } else if (d.bfExpand && value) {
        const tr=container.querySelector('#rv-details-'+d.bfExpand);
        tr.hidden=!tr.hidden;btn.setAttribute('aria-expanded',String(!tr.hidden));
        if(!tr.hidden)tr.firstElementChild.innerHTML=detailTable(sortRows(value.rows,state.sort)[Number(d.bfExpand)]);
      } else if(btn.hasAttribute('data-bf-export')&&value)downloadBrinson(b,value,state);
    });
    draw();
  }
  root.ResearchViews={brinson,bindBrinson,escape,number,pct,pp,tone,metric,bar,sortCol,sortRows,changeSort,saveCsv,errorText};
})(window,window.ResearchMath);
