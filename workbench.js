/* Shared navigation, data coverage and the compact category overview. */
(function () {
  'use strict';
  const $ = (s,el=document) => el.querySelector(s);
  const esc = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const count = x => Number.isFinite(x)?x.toLocaleString('zh-CN'):'—';
  const rate = (x,signed=false,digits=2) => Number.isFinite(x)?(signed && x>0 ? '+' : '')+(100*x).toFixed(digits)+'%':'—';
  const status=$('[data-wb-status]'), pulse=$('#wb-pulse');
  const source='https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/research_coverage.js';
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
    const lines=[
      ['visible','列表净值','默认可见基金'],
      ['nav','全目录净值','含未在列表展示的类别'],
      ['brinson','Brinson','主动权益全研究池'],
      ['filter','卡尔曼仓位','主动权益全研究池'],
      ['holdings','个股估计','已匹配日期与模型版本'],
      ['duration','纯债久期','纯债全研究池']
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
      ${latest('纯债五因子归因',d.bondAttribution)}${latest('纯债因子共同日',d.factorThrough)}
      ${latest('持股走势行情',modules.priceAt)}${latest('基金披露画像',modules.profileAt)}</div>
      ${disclosureRows?`<details class="wb-reports"><summary>查看披露进度${reports.assets?.unresolved?' · 季度资产配置仍待核 '+count(reports.assets.unresolved):''}</summary>
        ${disclosureRows}<p>各模块的适用范围不同。已处理含经核实无持仓、无需查询等情形，不等同于实际有持仓的基金数量。</p></details>`:''}
      ${missing.length?`<p class="wb-caution">纯债因子待补齐 · ${missing.map(c=>esc(c)+(d.missingFactors[c]?'（至 '+esc(d.missingFactors[c])+'）':'')).join('、')}。久期使用上次通过核对的结果。</p>`:''}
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
    // Build shortcuts in the same pass as the table. No document-wide scan of URL
    // mutations, and no dependence on a second lookup of the selected share class.
    window.placeFundResearchLinks=(grid,items)=>{
      paintPulse();
      const wide=window.innerWidth>=1100;
      for (let i=0;i<items.length;i++){
        const fund=items[i];
        if(fund.category!=='active-equity')continue;
        const first=grid.rows[i]?.cells[0];
        const link=first?.querySelector('a[href*="fund.html?"]:not([data-direct])');
        if(!link||first.querySelector('.wb-entry'))continue;
        const name=esc(link.querySelector('strong')?.textContent||fund.code);
        const url=esc(link.getAttribute('href'));
        const nav='<div class="wb-entry"><a data-direct="attribution" href="'+url+'&amp;tab=attribution" aria-label="'+name+' · Brinson">Brinson</a>'+
          '<a data-direct="simulation" href="'+url+'&amp;tab=simulation" aria-label="'+name+' · 卡尔曼">卡尔曼</a></div>';
        if(wide && link.parentElement===first)link.insertAdjacentHTML('beforebegin',nav);
        else first.insertAdjacentHTML('beforeend',nav);
      }
    };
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
