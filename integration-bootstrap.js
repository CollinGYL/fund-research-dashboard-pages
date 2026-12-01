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
    return {homePerformance:true, directoryScope:payload.directory_scope, firstGroups:payload.groups, globalVisibleCount:payload.global_visible_count, generated_at:payload.generated_at, as_of:payload.as_of,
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
  root.HomePerformance = {open, directory};
})(window);
