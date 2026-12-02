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
    const canonical = src+'?v='+encodeURIComponent(version);
    const hint = root.fundFilterHints?.get(src.split('/').pop());
    const opts = {timeout,retry:false};
    if (!hint) return loader(canonical,label,check,opts);
    // A first interaction may precede receipt of the current directory version.
    // A stale or failed early response gets one attempt at the versioned URL.
    const hinted = new URL(hint), expected = new URL(canonical,location.href);
    if (hinted.origin!==expected.origin || hinted.pathname!==expected.pathname || hinted.search===expected.search) return loader(canonical,label,check,opts);
    return loader(hint,label,check,opts).catch(()=>loader(canonical,label,check,opts));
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
