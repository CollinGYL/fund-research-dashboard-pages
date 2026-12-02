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
