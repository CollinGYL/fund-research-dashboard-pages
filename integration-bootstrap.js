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
    return {homePerformance:true, directoryScope:payload.directory_scope, firstGroups:payload.groups, codeKeys:payload.codeKeys, globalVisibleCount:payload.global_visible_count, generated_at:payload.generated_at, as_of:payload.as_of,
      source:payload.source, counts:payload.counts, funds};
  }
  const routes = {
    'all':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_performance.js', 'FUND_HOME_PERFORMANCE'],
    'active-equity':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_active_equity.js', 'FUND_HOME_ACTIVE_EQUITY'],
    'pure-bond':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_pure_bond.js', 'FUND_HOME_PURE_BOND'],
    'hybrid-bond':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_hybrid_bond.js', 'FUND_HOME_HYBRID_BOND'],
    'convertible-bond':['https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_convertible_bond.js', 'FUND_HOME_CONVERTIBLE_BOND'],
  };
  const requests = new Map();
  function directory(scope, version, loader) {
    if (!Object.hasOwn(routes,scope)) scope = 'all';
    const key = scope + '/' + version;
    if (!requests.has(key)) {
      const [src, variable] = routes[scope];
      const check = () => {
        const data = root[variable];
        if (!data?.ready || data.generated_at !== version) throw Error('目录版本已经变化，请刷新页面。');
        return data;
      };
      const request = loader(src+'?v='+encodeURIComponent(version), '基金检索目录', check, {timeout:45000,retry:false});
      requests.set(key,request);
      request.catch(()=>requests.delete(key));
    }
    return requests.get(key);
  }
  function codeKey(keyword) {
    const match = /^(\d{6})(?:\.(?:OF|SH|SZ))?$/i.exec(keyword.normalize('NFKC').trim());
    return match ? String(Number(match[1].slice(-2)) % 32).padStart(2,'0') : null;
  }

  const codePages = new WeakMap();
  function addCodePage(first, part) {
    let cache = codePages.get(first);
    if (!cache) {
      cache = {keys:new Set(), rows:new Map(), shares:{...first.lifecycle.share_classes}};
      codePages.set(first,cache);
    }
    if (!cache.keys.has(part.key)) {
      for (const [ordinal,row] of part.rows) cache.rows.set(ordinal,row);
      Object.assign(cache.shares,part.shares);
      cache.keys.add(part.key);
    }
    const ordered = [...cache.rows].sort((a,b)=>a[0]-b[0]).map(pair=>pair[1]);
    const codes = new Set(ordered.map(row=>row[0]));
    return {...first, rows:ordered.concat(first.rows.filter(row=>!codes.has(row[0]))),
      codeKeys:new Set(cache.keys), lifecycle:{...first.lifecycle,share_classes:cache.shares}};
  }

  function codePage(key, first, loader) {
    const check = () => {
      const part = root['FUND_HOME_CODE_'+key];
      if (!part?.ready || part.key!==key || part.generated_at!==first.generated_at ||
          !Array.isArray(part.rows) || !part.shares) throw Error('代码检索目录版本不一致');
      return addCodePage(first,part);
    };
    return loader('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_code_'+key+'.js?v='+encodeURIComponent(first.generated_at),
      '基金代码检索',check,{timeout:30000,retry:false});
  }
  root.HomePerformance = {open, directory, codeKey, codePage};
})(window);
