const page = document.querySelector("#fund-page");
const query = new URLSearchParams(window.location.search);
const rawFundId = query.get("id");
const rawFundCode = String(query.get("code") || "").toUpperCase();
const fundId = /^[A-Za-z0-9_-]{1,64}$/.test(String(rawFundId || "")) ? rawFundId : null;
const fundCode = /^\d{6}\.(?:OF|SH|SZ)$/.test(rawFundCode) ? rawFundCode : null;
const correlationMetricsPromises = new Map();
const CORRELATION_SHARD_COUNT = 256;
const stockPriceUpdatePromises = new Map();
const STOCK_PRICE_UPDATE_SHARD_COUNT = 64;
const pureBondResearchPromises = new Map();
const PURE_BOND_RESEARCH_SHARD_COUNT = 64;
const pureBondReferenceAssetPromises = new Map();
const pureBondReferenceReadyCodes = new Set();
const genericDetailPromises = new Map();
const dashboardAssetPromises = new Map();
const dataScriptPromises = new Map();
const profileDetailPromises = new Map();
const profilePairSelections = new Map();
const equityModelAssetPromises = new Map();
// Change this only when the data protocol changes, not at midnight.
// Unchanged files reuse HTTP cache; expired entries revalidate with OSS ETags.
const DASHBOARD_DATA_VERSION = 'history-v4';

const DASHBOARD_GLOBAL_ASSETS = {
  "equity_eventp_index.js": "FUND_EQUITY_EVENTP_INDEX",
  "equity_reconstruction_index.js": "FUND_EQUITY_RECONSTRUCTION_INDEX",
  "equity_filter_extension_index.js": "FUND_EQUITY_FILTER_EXTENSION_INDEX",
  "equity_simulation_index.js": "FUND_EQUITY_SIMULATION_INDEX",
  "research_summary.js": "FUND_RESEARCH_SUMMARY",
  "stock_classification.js": "FUND_STOCK_CLASSIFICATION",
  "bond_holdings.js": "FUND_BOND_HOLDINGS",
  "bond_market_overview.js": "FUND_BOND_MARKET",
  "bond_characteristics.js": "FUND_BOND_CHARACTERISTICS",
  "convertible_characteristics.js": "FUND_CONVERTIBLE_CHARACTERISTICS",
  "index_constituents.js": "FUND_INDEX_CONSTITUENTS",
  "index_industry_history.js": "FUND_INDEX_INDUSTRY_HISTORY",
  "fund_catalog.js": "FUND_DASHBOARD_CATALOG",
  "common_benchmarks.js": "FUND_COMMON_BENCHMARKS",
  "active_equity_profiles.js": "FUND_ACTIVE_EQUITY_PROFILES",
};

// A failed connection gets one fresh attempt; malformed content stays an explicit error.
function loadDataScript(src, label, read, failureMessage = "", options = {}) {
  if (dataScriptPromises.has(src)) return dataScriptPromises.get(src);
  const promise = new Promise((resolve, reject) => {
    let attempt = 0;
    const start = () => {
      attempt += 1;
      const script = document.createElement("script");
      let settled = false;
      const finish = (error, retryable = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        script.onload = script.onerror = null;
        script.remove();
        if (error) {
          if (retryable && attempt < (options.maxAttempts || 2)) return start();
          reject(error);
          return;
        }
        try { resolve(read()); } catch (invalid) { reject(invalid); }
      };
      const timer = setTimeout(() => finish(new Error(`${label} 加载超时，已尝试 ${attempt} 次，请重试`), true), options.timeoutMs || 20000);
      // A removed script may leave its fetch in flight; give the retry a fresh URL.
      script.src = attempt === 1 ? src : `${src}${src.includes('?') ? '&' : '?'}_retry=${attempt}-${Date.now()}`;
      script.onload = () => finish();
      script.onerror = () => finish(new Error(failureMessage || `${label} 加载失败，已尝试 ${attempt} 次，请检查网络后重试`), true);
      document.head.appendChild(script);
    };
    start();
  }).finally(() => { dataScriptPromises.delete(src); });
  dataScriptPromises.set(src, promise);
  return promise;
}

function loadDashboardAsset(filename, force=false) {
  const globalName = DASHBOARD_GLOBAL_ASSETS[filename];
  if (!globalName) return Promise.reject(new Error(`不允许加载未知公共对象：${filename}`));
  if (force){dashboardAssetPromises.delete(filename);delete window[globalName];}
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (dashboardAssetPromises.has(filename)) return dashboardAssetPromises.get(filename);
  const version=filename==='bond_market_overview.js'?'m2-12f':DASHBOARD_DATA_VERSION;
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/${filename}?v=${version}${force?'&_refresh='+Date.now():''}`, filename, () => {
    if (!window[globalName]) throw new Error(`${filename} 未生成有效内容`);
    return window[globalName];
  }).catch((error) => { dashboardAssetPromises.delete(filename); throw error; });
  dashboardAssetPromises.set(filename, promise);
  return promise;
}

function loadPureBondReferenceAsset(relativePath, ready) {
  if (!/^pb_(?:shared|funds|corr|durkf)\/[A-Za-z0-9_.-]+\.js$/.test(relativePath)) {
    return Promise.reject(new Error(`不允许加载未知纯债参考资源：${relativePath}`));
  }
  if (ready()) return Promise.resolve();
  if (pureBondReferenceAssetPromises.has(relativePath)) return pureBondReferenceAssetPromises.get(relativePath);
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/${relativePath}?v=${DASHBOARD_DATA_VERSION}`, relativePath, () => {
    if (!ready()) throw new Error(`${relativePath} 未生成有效内容`);
  }).catch((error) => { pureBondReferenceAssetPromises.delete(relativePath); throw error; });
  pureBondReferenceAssetPromises.set(relativePath, promise);
  return promise;
}

// Optional comparison data must never reject the allocation/holdings bundle.
async function loadPureBondComparisonBenchmarks() {
  try {
    const value = await loadDashboardAsset("common_benchmarks.js");
    delete window.PURE_BOND_COMMON_BENCHMARK_ERROR;
    return value;
  } catch (error) {
    window.PURE_BOND_COMMON_BENCHMARK_ERROR = error.message;
    return null;
  }
}

async function retryPureBondComparisonBenchmark() {
  page.querySelectorAll("[data-pb-common-benchmark-retry]").forEach(button => {
    button.disabled = true;
    button.textContent = "正在重试公共指数…";
  });
  await loadPureBondComparisonBenchmarks();
  // Repaint only the currently selected index/window; no bundle or model reload.
  window.__PB?.refreshIdxCompare?.();
}

async function loadPureBondReferenceBundle(code, {includeArchivedDuration=true}={}) {
  const shared = [
    ["pb_shared/bond_index_lib.js", () => Boolean(window.BOND_INDEX_LIB)],
    ["pb_shared/yield_curve_lib.js", () => Boolean(window.YIELD_CURVE_LIB)],
    ["pb_shared/rank_snapshot.js", () => Boolean(window.RANK_SNAP)],
    ["pb_shared/peer_dist_2001010301000000.js", () => Boolean(window.PEER_DIST?.["2001010301000000"])],
    ["pb_shared/peer_dist_2001010302000000.js", () => Boolean(window.PEER_DIST?.["2001010302000000"])],
    ...(includeArchivedDuration ? [["pb_shared/pb_durkf_missing.js", () => Boolean(window.DURKF_MISS)]] : []),
  ];
  // These assets are independent JSON assignments. Start them together while
  // preserving required reference data and optional correlation/duration data.
  await Promise.all([
    ...shared.map(([path, ready]) => loadPureBondReferenceAsset(path, ready)),
    loadPureBondReferenceAsset(`pb_funds/${code}.js`, () => Boolean(window.FUND_STORE?.[code])),
    loadPureBondReferenceAsset(`pb_corr/${code}.js`, () => Boolean(window.CORR_SNAP?.[code])).catch(() => null),
    ...(includeArchivedDuration ? [loadPureBondReferenceAsset(`pb_durkf/${code}.js`, () => Boolean(window.DURKF_STORE?.[code])).catch(() => null)] : []),
  ]);
  // A cached fund object alone does not prove the shared reference bundle loaded.
  pureBondReferenceReadyCodes.add(code);
  return window.FUND_STORE?.[code] || null;
}

function loadCategoryAssets(category) {
  const files = {
    "index-enhanced": ["index_constituents.js", "index_industry_history.js"],
    "pure-bond": ["bond_holdings.js", "bond_characteristics.js"],
    "hybrid-bond": ["bond_holdings.js", "bond_characteristics.js"],
    "convertible-bond": ["bond_holdings.js", "bond_characteristics.js", "convertible_characteristics.js"],
  }[category] || [];
  return Promise.all(files.map(loadDashboardAsset));
}

const TAB_ITEMS = [
  ["performance", "业绩表现"],
  ["profile", "基金画像"],
  ["assets", "资产配置"],
  ["industries", "行业分析"],
  ["holdings", "持股分析"],
  ["rebalancing", "调仓跟踪"],
  ["correlation", "相关性分析"],
  ["attribution", "业绩归因"],
  ["documents", "公告原文"],
];

function escapeHTML(value) {
  return String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeDocumentUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.hostname !== "pdf.dfcfw.com") return null;
    if (!/^\/pdf\/[A-Za-z0-9_%-]+\.pdf$/i.test(url.pathname)) return null;
    return url.href;
  } catch (_error) {
    return null;
  }
}

function pct(value, digits = 1, signed = false, options = {}) {
  return FundResearch.percent(value, digits, signed, options);
}

function num(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  return Number(value).toFixed(digits);
}

function money(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const absolute = Math.abs(Number(value));
  if (absolute >= 1e8) return `${(Number(value) / 1e8).toFixed(1)}亿元`;
  if (absolute >= 1e4) return `${(Number(value) / 1e4).toFixed(1)}万元`;
  return `${Number(value).toFixed(0)}元`;
}

function shares(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const absolute = Math.abs(Number(value));
  if (absolute >= 1e8) return `${(Number(value) / 1e8).toFixed(2)}亿份`;
  if (absolute >= 1e4) return `${(Number(value) / 1e4).toFixed(1)}万份`;
  return `${Number(value).toFixed(0)}份`;
}

function metric(label, value, note = "", returnDirection = "") {
  const direction = returnDirection ? ` data-return-direction="${returnDirection}"` : "";
  return `<div class="research-metric"><span>${escapeHTML(label)}</span><strong${direction}>${escapeHTML(value)}</strong>${note ? `<small>${escapeHTML(note)}</small>` : ""}</div>`;
}

function returnMetric(label, value, digits = 2, note = "") {
  const display = pct(value, digits, true);
  const direction = display.startsWith("+") ? "up" : /^[−-]/.test(display) ? "down" : "";
  return metric(label, display, note, direction);
}

function hasFullReturnPeriod(fund, key) {
  const months = {"1m":1,"3m":3,"6m":6,"1y":12,"3y":36,"5y":60}[key];
  if (!months) return true;
  const latest = fund.performance?.latest_date;
  return FundLifecycle.windowValidity(fund.inception_date, latest, months, fund.inception_date).complete;
}

function fundPerformanceValue(fund, key, metric = "returns") {
  return hasFullReturnPeriod(fund, key) ? fund.performance?.[metric]?.[key] : null;
}

function isFiniteValue(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

function activeProfileStatusLabel(status) {
  if (status === "mature_3plus") return "成熟画像";
  if (status === "usable_2") return "可用画像";
  return "披露样本待积累";
}

function activeProfilePercentileRow(label, group, percentile, value, note) {
  const numeric = percentile === null || percentile === undefined || percentile === "" ? NaN : Number(percentile);
  if (!Number.isFinite(numeric)) {
    return `<div class="campisi-percentile-row"><div class="campisi-percentile-heading"><strong>${escapeHTML(label)} · 待积累</strong><span>样本不足</span></div><p class="method-note">${escapeHTML(note)}</p></div>`;
  }
  const clipped = Math.max(0, Math.min(1, numeric));
  return `<div class="campisi-percentile-row">
    <div class="campisi-percentile-heading"><strong>${escapeHTML(label)} · ${escapeHTML(group || "—")}</strong><span>同类第${Math.round(clipped * 100)}百分位${value ? ` · ${escapeHTML(value)}` : ""}</span></div>
    <div class="campisi-percentile-track"><i style="left:${(clipped * 100).toFixed(2)}%"></i><b class="p25"></b><b class="p50"></b><b class="p75"></b></div>
    <div class="campisi-percentile-labels"><span>低</span><span>中位</span><span>高</span></div>
    <p class="method-note">${escapeHTML(note)}</p>
  </div>`;
}

function renderActiveEquityProfilePanel(fund) {
  if (window.FUND_PROFILE_DETAILS?.[fund.code]) return renderDisclosedProfile(window.FUND_PROFILE_DETAILS[fund.code]);
  const payload = window.FUND_ACTIVE_EQUITY_PROFILES;
  const profile = payload?.funds?.[fund.code];
  if (!profile || profile.status === "cold_start") {
    const availability=FundResearch.profileAvailability(profile);
    return `<div class="panel-intro"><div><p class="eyebrow">CURRENT MANAGER PROFILE</p><h2>基金画像 · ${escapeHTML(availability.label)}</h2></div><p>${escapeHTML(availability.reason)}</p></div><article class="subpanel"><div class="research-metric-grid metric-three">${metric("当前基金经理组合", escapeHTML((profile?.manager_names || fund.manager || []).join("、") || "—"))}${metric("完整持仓披露", profile ? `${profile.full_disclosure_count || 0}期` : "资料待补")}${metric("可比较的持仓变化", profile ? `${profile.completed_transition_count || 0}个` : "资料待补")}</div><p class="method-note">半年报、年报公布完整持仓后更新；基金经理组合变化后，从新组合重新积累披露区间。</p></article>`;
  }
  const values = profile.values || {};
  const percentiles = profile.percentiles || {};
  const groups = profile.groups || {};
  const industries = profile.preferred_industries?.level1 || [];
  const status = activeProfileStatusLabel(profile.status);
  const formatRaw = (value) => value !== null && value !== undefined && isFiniteValue(value) ? pct(Number(value), 1) : "—";
  return `<div class="panel-intro"><div><p class="eyebrow">POINT-IN-TIME PROFILE</p><h2>当前管理结构画像</h2></div><p>只使用当时已公开的半年报/年报完整持仓，对当前管理结构单独累积；经理加入或离任后，按新组合重新积累披露区间。</p></div>
    <div class="active-profile-summary">
      <article class="subpanel"><div class="subpanel-heading"><div><h3>行为分位</h3><span>主动权益当前可用画像横截面</span></div></div>
        ${activeProfilePercentileRow("相对不调仓情形的持仓变化幅度", groups.turnover_activity, percentiles.turnover_activity, formatRaw(values.turnover_activity), "最近完成区间相对价格自然漂移的持仓half-L1；是调仓代理，不是官方换手率。")}
        ${activeProfilePercentileRow("前十大A股占已披露A股比例", groups.concentration, percentiles.concentration, formatRaw(values.concentration), "最新完整披露前十大A股占已披露A股权益的比例。")}
        ${activeProfilePercentileRow("上期持股本期仍持有的比例", groups.holding_persistence, percentiles.holding_persistence, formatRaw(values.holding_persistence), "上期净值权重不低于0.1%的A股在下期仍持有的比例。")}
        ${activeProfilePercentileRow("行业配置稳定程度（同类分位）", groups.industry_stability, percentiles.industry_stability, formatRaw(values.industry_active_distance), "二级行业主动距离的反向分位；分位越高表示行业结构越稳定。")}
      </article>
      <aside class="active-profile-status"><span>PROFILE RELIABILITY</span><strong>${status}</strong><p>现任经理：${escapeHTML((profile.manager_names || []).join("、") || "—")}<br>起始：${escapeHTML(profile.regime_start || "—")}<br>完整披露：${profile.full_disclosure_count || 0}期<br>可比较的持仓变化：${profile.completed_transition_count || 0}段<br>画像可得：${escapeHTML(profile.profile_as_of || "—")}</p></aside>
    </div>
    <article class="subpanel"><div class="subpanel-heading"><div><h3>历史行业偏好</h3><span>当前管理结构内的长期平均持仓权重</span></div></div><ul class="active-profile-industry-list">${industries.length ? industries.map((item) => `<li>${escapeHTML(item.name)}<b>${pct(item.weight, 1)}</b></li>`).join("") : "<li>待积累</li>"}</ul><p class="method-note">行业偏好是历史持仓描述，不表示相对同类超配，也不预测下一期必然买入。</p></article>
    <div class="calibration-note"><strong>解读边界</strong><p>分位是当前主动权益可用画像的横截面相对位置，不是评级或综合得分；不同维度的预测力不同，调仓活跃度的历史稳定性较强，集中度和行业偏好主要作描述性画像。</p></div>`;
}

function loadProfileDetails(code) {
  if (!/^\d{6}\.(?:OF|SH|SZ)$/.test(code)) return Promise.reject(new Error("画像基金代码无效"));
  if (window.FUND_PROFILE_DETAILS?.[code]) return Promise.resolve(window.FUND_PROFILE_DETAILS[code]);
  if (profileDetailPromises.has(code)) return profileDetailPromises.get(code);
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/profile_details/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, "画像", () => {
    if (!window.FUND_PROFILE_DETAILS?.[code]) throw new Error("画像文件未包含该基金的档案，无法展示画像；净值对比仍可查看");
    const value=window.FUND_PROFILE_DETAILS[code];
    if (value.code!==code || typeof value.status!=="string") throw new Error("画像文件格式异常，请重试");
    return value;
  }, "画像档案未取得：文件可能尚未发布，或网络读取失败。现有画像主要覆盖主动权益产品；未覆盖不代表没有持仓。可重试，暂不判定画像是否相似", {timeoutMs:10000,maxAttempts:1}).catch(error => { profileDetailPromises.delete(code); throw error; });
  profileDetailPromises.set(code, promise);
  return promise;
}

function disclosedProfileDimensions() {
  return [
    ["log_cap", "持仓公司市值", "偏小盘", "偏大盘"],
    ["log_pb", "市净率", "偏低估值", "偏高估值"],
    ["roe", "持仓公司净资产收益率", "较低", "较高"],
    ["activity", "相对不调仓情形的持仓变化幅度", "较低", "较高"],
    ["concentration", "前十大A股占已披露A股比例", "较分散", "较集中"],
    ["persistence", "上期持股本期仍持有的比例", "较低", "较高"],
    ["industry_stability", "行业配置稳定程度（同类分位）", "变化较多", "较稳定"],
  ];
}

function disclosedPercentileLabel(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? `P${Math.round(value * 100)}` : "—";
}

function renderDisclosedPercentiles(r) {
  const dimensions = disclosedProfileDimensions();
  const group = (title, items) => `<div><h4>${title}</h4>${items.map(([key, label, low, high]) => {
    const value = r.feature_percentiles?.[key];
    const available = Number.isFinite(value) && value >= 0 && value <= 1;
    return `<div class="profile-percentile-row"><div class="profile-percentile-heading"><span>${label}</span><strong>${available ? `第${Math.round(value * 100)}百分位` : "暂不可比"}</strong></div>${available ? `<div class="profile-percentile-track" role="img" aria-label="${label}，第${Math.round(value * 100)}百分位"><i style="left:${(value * 100).toFixed(2)}%"></i></div><div class="profile-percentile-scale"><span>${low}</span><span>中位</span><span>${high}</span></div>` : '<p class="method-note">可比条件或有效样本不足，不以零分位代替。</p>'}</div>`;
  }).join("")}</div>`;
  return `<article class="subpanel profile-percentiles"><div class="subpanel-heading"><div><h3>画像分位 · 在可比基金中的位置</h3><span>股票风格与投资行为分开看，不合成为总分</span></div></div><div class="profile-percentile-grid">${group("股票风格", dimensions.slice(0, 3))}${group("组合结构与调整", dimensions.slice(3))}</div><p class="method-note">分位基于${escapeHTML(r.report_date)}同报告期、满足画像可比条件的主动权益产品，A/C份额合并；行为使用截至该期最近有效区间。分位越高只表示该特征越突出，不代表基金越好。PB是估值维度，不能直接当作成长性。</p></article>`;
}

// One pair drives the profile explanation, NAV chart and return statistics.
function profilePairCandidates(r) {
  const w = r.windows?.[selectedProfileWindow(r)] || r;
  const data = window.FUND_CORRELATION_METRICS?.funds?.[r.code];
  if (!FundLifecycle.currentCompareEligible(r)) return [];
  const all = [...(w.peers || []), ...(data?.peers || []), ...Object.values(data?.windows || {}).flatMap(x => x.peers || [])];
  return [...new Map(all.filter(x => FundLifecycle.currentCompareEligible(x.code) && /^\d{6}\.(?:OF|SH|SZ)$/.test(x.code) && x.code !== r.code).map(x => [x.code, x])).values()];
}

function profilePeerCards(peers, key = '') {
  const distance = v => Number.isFinite(v) ? v.toFixed(3) : '未使用';
  return `<ul class="profile-peer-list profile-pair-candidates">${peers.map((x, i) => `<li class="profile-peer-card"><div class="profile-peer-identity"><span>${x.behavior_distance==null?"行业与股票特征对照":"三组画像对照"}</span><a href="${escapeHTML(detailRoute(x.code, {tab:'profile', ...(key ? {profileWindow:key} : {})}))}">${escapeHTML(x.name)}</a><span>${escapeHTML(x.code)}</span></div><details class="profile-distance-method"><summary>计算依据 · ${x.behavior_distance==null?"行业2/3＋股票特征1/3":"行业50%＋股票特征25%＋结构调整25%"}</summary><dl class="profile-peer-distances">${[['画像差异',x.distance],['行业',x.industry_distance],['股票风格',x.style_distance],['组合结构与调整',x.behavior_distance]].map(([label,value])=>`<div><dt>${label}</dt><dd>${distance(value)}</dd></div>`).join('')}</dl></details><button type="button" class="profile-pair-button" data-peer-compare="${escapeHTML(x.code)}" aria-pressed="false">对比画像与净值</button></li>`).join('')}</ul>`;
}

function profilePairShell(r) {
  if (!FundLifecycle.currentCompareEligible(r)) return '<p class="lifecycle-current-block">该组合已退出当前对比，历史净值可从页面上方的历史对比入口查看。</p>';
  if (!profilePairCandidates(r).length) return '';
  return `<section class="profile-pair-shell" data-profile-pair="${escapeHTML(r.code)}" aria-label="两只基金联动对比"><div class="subpanel-heading"><div><h3>同一对基金，一起看画像与净值</h3><span>选择画像候选，或从净值相关性榜单选择一只基金</span></div></div><div data-pair-output aria-live="polite"><p class="empty-copy">选择基金后加载两只基金的净值。</p></div><div class="subpanel-heading" data-pair-nav-controls><h4>净值走势与相关性</h4><label class="history-window-label">净值区间 <select data-pair-window aria-label="两只基金净值对比区间">${[['1m','近1月'],['3m','近3月'],['6m','近6月'],['ytd','今年以来'],['1y','近1年'],['3y','近3年'],['5y','近5年'],['all','共同历史']].map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label></div></section>`;
}

function pairNavSeries(detail) {
  return ReviewCore.navSeries(detail?.nav || []);
}

function pairWindowStart(end, key) {
  if (key === 'all') return '';
  if (key === 'ytd') return `${end.slice(0,4)}-01-01`;
  const months = { '1m':1, '3m':3, '6m':6, '1y':12, '3y':36, '5y':60 }[key] || 36;
  const [year, month, day] = end.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0,10);
}

function pairNavComparison(leftDetail, rightDetail, key) {
  const left = pairNavSeries(leftDetail), right = pairNavSeries(rightDetail);
  const rightMap = new Map(right);
  const common = left.filter(([date]) => rightMap.has(date));
  if (common.length < 2) return { points:[], reason:'共同净值日期不足2个，暂无法对比。' };
  const end = common.at(-1)[0], requestedStart = pairWindowStart(end, key);
  const rows = common.filter(([date]) => date >= requestedStart);
  // Use the common NAV on/before the trailing boundary; YTD starts at the prior year end.
  const previous = requestedStart ? common.filter(([date]) => date < requestedStart).at(-1) : null;
  if (previous && (key === 'ytd' || rows[0]?.[0] > requestedStart)) rows.unshift(previous);
  if (rows.length < 2) return { points:[], reason:'所选区间共同净值不足2个，请扩大区间。' };
  const start = rows[0][0], firstLeft = rows[0][1], firstRight = rightMap.get(start);
  const points = rows.map(([date,value]) => ({report_date:date, fund:value/firstLeft, peer:rightMap.get(date)/firstRight}));
  const paired = ReviewCore.pairedNavCorrelation(left, right, start, end);
  return {points,start,end,requestedStart,...paired,
    leftReturn:points.at(-1).fund-1,rightReturn:points.at(-1).peer-1,
    leftLatest:left.at(-1)?.[0],rightLatest:right.at(-1)?.[0]};
}

function profilePairAnalysis(left, right, key) {
  const lw = left?.windows?.[key], rw = right?.windows?.[key];
  const reasons = [], notes = [];
  for (const [label,r,w] of [['本基金',left,lw],['对比基金',right,rw]]) {
    if (!r) reasons.push(`${label}暂无可用画像档案`);
    else if (r.status !== 'available') reasons.push(`${label}缺少可用完整披露持仓，无法形成完整画像`);
    else if (!w?.dates?.length) reasons.push(`${label}在所选窗口没有有效披露期`);
  }
  let sameBasis = false;
  if (lw?.dates?.length && rw?.dates?.length) {
    if (JSON.stringify(lw.dates) !== JSON.stringify(rw.dates)) reasons.push('两只基金实际披露日期覆盖不同；以下保留各自窗口的实际值，不混用分位计算总距离');
    if (!lw.market_group || lw.market_group !== rw.market_group) reasons.push('A/H市场组不同，股票风格分位的可比样本不同');
    if (!lw.as_of || lw.as_of !== rw.as_of) reasons.push('画像数据截止日不同，分位基准可能已更新');
    sameBasis = reasons.length === 0;
  }
  const ranked = (w,k) => { const m=w?.metrics?.[k]; return Number.isFinite(m?.percentile) && m.percentile>=0 && m.percentile<=1 && m.comparison_count>=30 ? m.percentile : null; };
  const groups = [['market_cap','pb','roe'],['activity','concentration','persistence','industry_stability']];
  const dimensions = groups.map(keys=>keys.filter(k=>ranked(lw,k)!==null && ranked(rw,k)!==null));
  if (sameBasis && dimensions.flat().some(k=>lw.metrics[k].comparison_count!==rw.metrics[k].comparison_count)) {
    reasons.push('指标分位的样本数量不同，暂不合并为总距离'); sameBasis=false;
  }
  if (lw && rw && dimensions[0].length<2) reasons.push(`共同有效股票风格仅${dimensions[0].length}项，至少需要2项；缺失值不当作零`);
  const industryValid = w => {
    const values=Object.values(w?.industry || {});
    return values.length>0 && values.every(x=>Number.isFinite(x)&&x>=0) && Math.abs(values.reduce((s,x)=>s+x,0)-1)<.001;
  };
  if (lw && rw && (!industryValid(lw)||!industryValid(rw))) reasons.push('行业权重缺失或口径不完整，暂不计算行业及总距离');
  if (left && right) {
    const managers=(left.current_managers || []).filter(x=>(right.current_managers || []).includes(x));
    if (managers.length) notes.push(`共同现任经理：${managers.join('、')}。同经理产品不进相似候选榜，但仍可手动对比画像`);
    if (left.portfolio_id && left.portfolio_id===right.portfolio_id) notes.push('两者属于同一基金产品；份额差异不视作独立的投资画像');
  }
  let industry=null, style=null, behavior=null, distance=null;
  if (!reasons.length) {
    const labels=[...new Set([...Object.keys(lw.industry),...Object.keys(rw.industry)])];
    industry=labels.reduce((s,k)=>s+Math.abs((lw.industry[k]||0)-(rw.industry[k]||0)),0)/2;
    const meanDifference=keys=>keys.reduce((s,k)=>s+Math.abs(ranked(lw,k)-ranked(rw,k)),0)/keys.length;
    style=meanDifference(dimensions[0]);
    if (dimensions[1].length>=2) behavior=meanDifference(dimensions[1]);
    distance=behavior===null?(2*industry+style)/3:.5*industry+.25*style+.25*behavior;
    if (behavior===null) notes.push(`共同有效行为不足2项（当前${dimensions[1].length}项），不计入总距离；行业/股票风格权重为2/3与1/3`);
  }
  return {lw,rw,reasons,notes,sameBasis,industry,style,behavior,distance,styleDimensions:dimensions[0].length,behaviorDimensions:dimensions[1].length};
}

function profilePairMetricValue(key, value) {
  if (!Number.isFinite(value)) return '暂无有效值';
  if (key==='market_cap') return `${value.toFixed(0)}亿元`;
  if (key==='pb') return `${value.toFixed(1)}倍`;
  if (key==='roe') return `${value.toFixed(1)}%`;
  return pct(value,1);
}

function profilePairIndustryStatus(w) {
  const entries=Object.entries(w?.industry || {}), total=entries.reduce((sum,[,v])=>sum+(Number.isFinite(v)?v:0),0);
  if (!entries.length) return {valid:false,reason:'行业权重暂无数据',total};
  if (entries.some(([,v])=>!Number.isFinite(v)||v<0)) return {valid:false,reason:'行业权重存在缺项或无效值',total};
  if (Math.abs(total-1)>=.001) return {valid:false,reason:`行业权重不完整，合计${(total*100).toFixed(1)}%`,total};
  return {valid:true,reason:'',total};
}

function profilePairChartLegend(names) {
  return `<div class="pair-visual-legend">${names.map((name,i)=>`<span><i class="pair-visual-color pair-visual-${i}" aria-hidden="true"></i>${escapeHTML(name)}</span>`).join('')}</div>`;
}

function profilePairChartLine(value, text, side, title, missing='暂无数据') {
  return `<div class="pair-visual-line" title="${escapeHTML(title)}"><span class="pair-visual-track" aria-hidden="true">${value===null?'':`<i class="pair-visual-fill pair-visual-${side}" style="width:${Math.max(0,Math.min(100,value*100)).toFixed(3)}%"></i>`}</span><span class="pair-visual-value${value===null?' is-missing':''}">${value===null?escapeHTML(missing):text}</span></div>`;
}

function renderPairPercentileChart(a, key, names, specs) {
  const windows=[a.lw,a.rw], label=a.lw?.label || a.rw?.label || key;
  const ranked=(w,k)=>{const m=w?.metrics?.[k],p=m?.percentile;return a.sameBasis&&Number.isFinite(p)&&p>=0&&p<=1&&m.comparison_count>=30?p:null;};
  const missing=(w,k)=>!w?.dates?.length?'窗口无画像':!a.sameBasis?'基准不可比':!w.metrics?.[k]?'指标缺失':!Number.isFinite(w.metrics[k].comparison_count)?'样本数缺失':w.metrics[k].comparison_count<30?'样本不足30':w.metrics[k].n===0?'窗口无有效观测':!Number.isFinite(w.metrics[k].percentile)?'暂无分位':'分位无效';
  const rows=specs.map(([k,title])=>`<div class="pair-visual-row" data-profile-dimension="${k}"><strong>${escapeHTML(title)}</strong><div class="pair-visual-series">${windows.map((w,i)=>{const value=ranked(w,k),n=w?.metrics?.[k]?.comparison_count;return profilePairChartLine(value,value===null?'':`P${Math.round(value*100)} <small>n=${escapeHTML(Number.isFinite(n)?n:'—')}</small>`,i,`${names[i]} · ${title} · ${value===null?missing(w,k):'分位P'+Math.round(value*100)+'；样本'+n+'只'}`,missing(w,k));}).join('')}</div></div>`).join('');
  const basisNote=a.sameBasis?'同类分位 0—100，灰线为50分位。':(a.reasons.find(x=>/日期|市场组|截止日|样本数量|画像档案|完整披露|有效披露/.test(x)) || '当前窗口暂无可比分位。');
  return `<figure class="pair-visual-card" data-profile-chart="seven-dimensions"><figcaption><h4>七维画像分位对照</h4><p>${escapeHTML(label)} · ${escapeHTML(basisNote)}</p></figcaption>${profilePairChartLegend(names)}<div class="pair-visual-axis" aria-hidden="true"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div><div class="pair-visual-rows">${rows}</div></figure>`;
}

function renderPairIndustryChart(a, key, names) {
  const windows=[a.lw,a.rw], states=windows.map(profilePairIndustryStatus), label=a.lw?.label || a.rw?.label || key;
  const weight=(side,k)=>states[side].valid?(windows[side].industry[k]||0):null;
  const all=[...new Set(windows.flatMap((w,i)=>states[i].valid?Object.keys(w.industry):[]))].sort((x,y)=>Math.max(weight(0,y)||0,weight(1,y)||0)-Math.max(weight(0,x)||0,weight(1,x)||0));
  const top=all.slice(0,10), selected=new Set(top);
  const rows=top.map(k=>({name:k,values:[weight(0,k),weight(1,k)]}));
  if(all.length>10)rows.push({name:'其他行业',values:windows.map((w,i)=>states[i].valid?Object.entries(w.industry).reduce((sum,[k,v])=>sum+(selected.has(k)?0:v),0):null)});
  const lines=rows.map(row=>`<div class="pair-visual-row" data-profile-industry="${escapeHTML(row.name)}"><strong>${escapeHTML(row.name)}</strong><div class="pair-visual-series">${row.values.map((value,i)=>profilePairChartLine(value,value===null?'':`${(value*100).toFixed(1)}%`,i,`${names[i]} · ${row.name} · ${value===null?states[i].reason:(value*100).toFixed(2)+'%（A股内部权重）'}`,states[i].reason)).join('')}</div></div>`).join('');
  const absent=states.flatMap((state,i)=>state.valid?[]:[`<p class="pair-visual-note">${escapeHTML(names[i])}：${escapeHTML(state.reason)}</p>`]).join('');
  return `<figure class="pair-visual-card pair-visual-industry" data-profile-chart="industry-weights" data-weight-basis="within-a-shares"><figcaption><h4>行业权重对照</h4><p>${escapeHTML(label)} · ${all.length>10?'前10项及其他行业':'主要行业'} · 占各自A股持仓</p></figcaption>${profilePairChartLegend(names)}${absent}${rows.length?`<div class="pair-visual-axis" aria-hidden="true"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span></div><div class="pair-visual-rows">${lines}</div>`:'<p class="empty-copy">当前窗口没有完整的A股行业权重。</p>'}<p class="pair-visual-note">分母为各自窗口的已披露A股持仓，行业权重在A股内部归一。</p></figure>`;
}

function renderPairProfileComparison(left, right, key, base, peer, errors = {}) {
  const a=profilePairAnalysis(left,right,key);
  const names=[base,peer].map(f=>typeof FundResearch!=='undefined'?(FundResearch.portfolioName?.(f)||f.name):f.name);
  const errorReasons=Object.entries(errors).filter(([,e])=>e).map(([side,e])=>`${side==='left'?base.name:peer.name}：${e.message}`);
  const reasons=errorReasons.length ? [...errorReasons,...a.reasons.filter(x=>!x.includes('暂无可用画像档案'))] : a.reasons;
  const ready=Number.isFinite(a.distance) && !reasons.length;
  const existing=a.lw?.peers?.find(x=>x.code===peer.code);
  const rank=existing ? 1+(a.lw.peers||[]).filter(x=>x.distance<existing.distance).length : null;
  const rankText=rank ? `已保存画像候选第${rank}名` : '按选中两只基金的已有画像即时对比；未入前5不代表没有画像';
  const summary=ready ? `<div class="profile-pair-distance"><div><span>画像差异</span><strong>${a.distance.toFixed(3)}<small>越低越接近</small></strong></div><p>${escapeHTML(rankText)}<br>行业 ${a.industry.toFixed(3)} · 股票风格 ${a.style.toFixed(3)} · 投资行为 ${a.behavior===null?'未使用':a.behavior.toFixed(3)}</p></div>` : `<div class="profile-pair-distance profile-pair-unavailable"><div><span>画像差异</span><strong>暂不可合并</strong></div><ul>${reasons.map(x=>`<li>${escapeHTML(x)}</li>`).join('')}</ul></div>`;
  const coverage=(r,w)=>!r?'档案未加载':!w?.dates?.length?'窗口无有效披露':`${w.label || key} · ${w.first_date} 至 ${w.last_date} · ${w.dates.length}期 · ${w.market_group} · 截止${w.as_of || r.as_of || '—'}`;
  const specs=[['market_cap','股票市值'],['pb','估值 PB'],['roe','盈利 ROE'],['activity','相对不调仓情形的持仓变化幅度'],['concentration','前十大A股占已披露A股比例'],['persistence','上期持股本期仍持有的比例'],['industry_stability','行业配置稳定程度（同类分位）']];
  const cell=(w,k)=>{
    const m=w?.metrics?.[k],p=m?.percentile;
    const valid=a.sameBasis && Number.isFinite(p) && p>=0 && p<=1 && m.comparison_count>=30;
    return `<strong>${profilePairMetricValue(k,m?.value)}</strong>${valid?`<small>窗口分位 P${Math.round(p*100)} · n=${m.comparison_count}</small><span class="pair-profile-bar"><i style="width:${(p*100).toFixed(1)}%"></i></span>`:'<small>可比分位不足或基准不同</small>'}`;
  };
  const table=`<div class="table-scroll"><table class="profile-pair-table"><thead><tr><th>窗口平均特征</th>${names.map(n=>`<th>${escapeHTML(n)}</th>`).join('')}</tr></thead><tbody>${specs.map(([k,label])=>`<tr><th>${label}</th><td>${cell(a.lw,k)}</td><td>${cell(a.rw,k)}</td></tr>`).join('')}</tbody></table></div>`;
  const industries=[...new Set([...Object.keys(a.lw?.industry||{}),...Object.keys(a.rw?.industry||{})])].sort((x,y)=>Math.max(a.lw?.industry?.[y]||0,a.rw?.industry?.[y]||0)-Math.max(a.lw?.industry?.[x]||0,a.rw?.industry?.[x]||0)).slice(0,10);
  const industryCell=(w,k)=>w?.industry && Object.keys(w.industry).length ? pct(w.industry[k] || 0,1) : '暂无';
  const industryTable=industries.length?`<details class="profile-pair-method"><summary>查看主要行业权重数据（A股内部归一）</summary>${renderTable(['行业',...names.map(n=>escapeHTML(n)+' · 占A股持仓')],industries.map(k=>[escapeHTML(k),industryCell(a.lw,k),industryCell(a.rw,k)]))}</details>`:'';
  const retry=errorReasons.length?`<button type="button" class="profile-pair-button" data-peer-compare="${escapeHTML(peer.code)}">重新读取画像</button>`:'';
  return `<section class="pair-profile-comparison" aria-label="两只基金画像对照"><div class="pair-profile-coverage"><p><strong>${escapeHTML(names[0])} · ${escapeHTML(base.code)}</strong>：${escapeHTML(coverage(left,a.lw))}</p><p><strong>${escapeHTML(names[1])} · ${escapeHTML(peer.code)}</strong>：${escapeHTML(coverage(right,a.rw))}</p></div>${a.lw||a.rw?`<div class="pair-profile-visuals">${renderPairPercentileChart(a,key,names,specs)}${renderPairIndustryChart(a,key,names)}</div>`:''}${summary}${a.notes.map(x=>`<p class="profile-pair-note">${escapeHTML(x)}</p>`).join('')}${retry}${a.lw||a.rw?`<details class="profile-pair-method"><summary>查看七维原值、分位及样本数</summary>${table}</details>`+industryTable:''}<p class="method-note">画像使用所选披露窗口的平均特征；净值使用下方所选日频窗口。分位越高只表示特征更突出，不是好坏评分。披露覆盖或A/H组不同则保留各自实际值，不计算总距离。</p></section>`;
}

function renderProfilePairResult(r, peer, result) {
  const heading = `<div class="profile-pair-names"><strong>${escapeHTML(r.name)} <small>${escapeHTML(r.code)}</small></strong><span>对比</span><strong>${escapeHTML(peer.name)} <small>${escapeHTML(peer.code)}</small></strong></div>`;
  const distance = "";
  if (!result.points.length) return heading + distance + `<p class="empty-copy">${escapeHTML(result.reason)}</p>`;
  const corr = Number.isFinite(result.correlation) ? result.correlation.toFixed(3) : '暂不可算';
  const corrHint = result.reason || '越接近 +1，历史涨跌越同步；接近0表示线性联动弱，接近 −1表示反向。';
  return `${heading}${distance}<div class="profile-pair-metrics">${metric('同区间收益相关系数',corr,corrHint)}${metric(`${r.name} · 区间收益`,pct(result.leftReturn,2,true))}${metric(`${peer.name} · 区间收益`,pct(result.rightReturn,2,true))}${metric('区间收益差（百分点）',`${((result.leftReturn-result.rightReturn)*100).toFixed(2)}`,'本基金累计收益减对比基金累计收益')}</div><p class="profile-pair-dates">共同区间 ${escapeHTML(result.start)} 至 ${escapeHTML(result.end)} · ${result.points.length}个共同净值日 / ${result.observations}个有效同起止收益区间 · 起点均归一为1</p>${renderMiniLineChart(result.points,[{key:'fund',label:r.name,color:'#176bcb',format:'number'},{key:'peer',label:peer.name,color:'#b97b28',format:'number'}],'两只基金的复权净值对比，起点为1',false,true)}<details class="profile-pair-method"><summary>数据日期与计算口径</summary><p class="method-note">净值最新日：本基金 ${escapeHTML(result.leftLatest)}，对比基金 ${escapeHTML(result.rightLatest)}。图表与收益统计使用共同日期，起点取窗口边界当日或此前最近共同净值；今年以来从上一年末起算。不补齐缺失值，实际覆盖可能因成立时间而缩短。相关系数基于复权净值收益，按两端日期完全相同的区间配对，不使用净值水平计算；至少${ReviewCore.MIN_CORRELATION_RETURNS}个有效配对收益样本。与下方长期榜单的月收益口径不同。</p></details>`;
}

async function updateProfilePair(fund, requestedCode, requestedWindow) {
  const panel = page.querySelector('[data-panel="correlation"]');
  const requested = requestedCode || new URLSearchParams(location.search).get('compare');
  if (!FundLifecycle.currentCompareEligible(fund) || requested && !FundLifecycle.currentCompareEligible(requested)) {
    if (panel && !panel.querySelector('[data-current-pair-blocked]')) panel.insertAdjacentHTML('afterbegin', `<p class="lifecycle-current-block" data-current-pair-blocked>所选组合已退出当前基金对比。<a href="compare.html?mode=history&codes=${encodeURIComponent([fund.code,requested].filter(Boolean).join(','))}">查看历史净值对比</a></p>`);
    return;
  }
  panel?.querySelector('[data-current-pair-blocked]')?.remove();
  const shell = panel?.querySelector('[data-profile-pair]');
  if (!shell) return;
  const r = window.FUND_PROFILE_DETAILS?.[fund.code] || fund;
  const candidates = profilePairCandidates(r), params = new URLSearchParams(location.search);
  const code = requestedCode || params.get('compare');
  const selectedPeer = code && code !== fund.code && /^\d{6}\.(?:OF|SH|SZ)$/.test(code)
    ? (window.FUND_DASHBOARD_CATALOG?.funds || []).find(x=>x.code===code && x.category==='active-equity') || window.FUND_PROFILE_DETAILS?.[code]
      || (profilePairSelections.get(fund.code)?.code===code ? profilePairSelections.get(fund.code) : null)
    : null;
  const peer = candidates.find(x=>x.code===code) || selectedPeer || candidates[0];
  if (!peer) return;
  profilePairSelections.set(fund.code,{code:peer.code,name:peer.name});
  const select = shell.querySelector('[data-pair-window]');
  const range = requestedWindow || params.get('compareWindow') || selectedProfileWindow(r);
  select.value = ['1m','3m','6m','ytd','1y','3y','5y','all'].includes(range) ? range : '3y';
  const url=new URL(location.href);url.searchParams.set('compare',peer.code);url.searchParams.set('compareWindow',select.value);history.replaceState(null,'',url);
  for (const button of panel.querySelectorAll('[data-peer-compare]')) {
    const selected=button.dataset.peerCompare===peer.code;
    button.setAttribute('aria-pressed',String(selected));
    button.closest('.profile-peer-card')?.classList.toggle('is-pair-selected',selected);
  }
  const key=selectedProfileWindow(r), rangeKey=select.value;
  const navControls=shell.querySelector('[data-pair-nav-controls]');
  const host=shell.querySelector('[data-pair-output]');
  host.innerHTML=`<div data-pair-request><h4>${escapeHTML(fund.name)} 与 ${escapeHTML(peer.name)} · 画像对照</h4><div data-pair-profile-output><p class="loading-state">正在读取所选基金的已有画像…</p></div><div data-pair-nav-controls-target></div><div data-pair-nav-output><p class="loading-state">正在读取两只基金的净值…</p></div></div>`;
  const request=host.firstElementChild;
  request.querySelector('[data-pair-nav-controls-target]').append(navControls);
  // Portrait and NAV render independently: either can finish or fail on its own.
  const profileTask=Promise.allSettled([loadProfileDetails(fund.code),loadProfileDetails(peer.code)]).then(results=>{
    if (!request.isConnected) return;
    const [left,right]=results.map(x=>x.status==='fulfilled'?x.value:null);
    const errors=Object.fromEntries(results.map((x,i)=>[i?'right':'left',x.status==='rejected'?x.reason:null]));
    request.querySelector('[data-pair-profile-output]').innerHTML=renderPairProfileComparison(left,right,key,fund,peer,errors);
  });
  const navTask=Promise.all([loadGenericDetail(fund.code),loadGenericDetail(peer.code)]).then(([left,right])=>{
    if (!request.isConnected) return;
    request.querySelector('[data-pair-nav-output]').innerHTML=renderProfilePairResult(r,peer,pairNavComparison(left,right,rangeKey));
    bindMiniLineCharts();
  }).catch(error=>{
    if (!request.isConnected) return;
    request.querySelector('[data-pair-nav-output]').innerHTML=`<p class="empty-copy">净值对比未完成：${escapeHTML(error.message)}。<button type="button" class="profile-pair-button" data-peer-compare="${escapeHTML(peer.code)}">重试净值对比</button></p>`;
  });
  await Promise.all([profileTask,navTask]);
}

function bindProfilePairComparison(fund) {
  if (fund.category !== 'active-equity') return;
  if (!page.dataset.pairBound) {
    page.dataset.pairBound='true';
    page.addEventListener('click',event=>{
      const button=event.target.closest('[data-peer-compare]');
      if (!button) return;
      updateProfilePair(fund,button.dataset.peerCompare,button.dataset.compareRange);
      if (!button.closest('.profile-pair-shell')) page.querySelector('[data-profile-pair]')?.scrollIntoView({block:'start',behavior:'smooth'});
    });
    page.addEventListener('change',event=>{
      if (event.target.matches('[data-pair-window]')) updateProfilePair(fund,null,event.target.value);
      else if(event.target.matches('[data-profile-window]') && !page.querySelector('[data-correlation-views] [data-corr-view="second"]')?.hidden) updateProfilePair(fund);
    });
  }
  const pane=page.querySelector('[data-correlation-views] [data-corr-view="second"]');
  if (!pane?.hidden) updateProfilePair(fund);
}

function renderProfilePeers(r, errorMessage = "") {
  if (r?.windows) return renderWindowProfilePeers(r, selectedProfileWindow(r), true);
  const heading = '<div class="subpanel-heading"><div><h3>画像相似基金</h3><span>行业配置、股票风格与投资行为相近，不等同净值走势相关</span></div></div>';
  if (!r || r.status !== "available") return `<article class="subpanel profile-peers">${heading}<p class="empty-copy">${escapeHTML(errorMessage || "暂无可用的完整披露画像，暂不生成相似基金。")}</p></article>`;
  const peers = FundLifecycle.currentCompareEligible(r) ? (r.peers || []).filter(x => FundLifecycle.currentCompareEligible(x.code)) : [];
  const distance = value => Number.isFinite(value) ? value.toFixed(3) : "—";
  const cards = profilePeerCards(peers);
  const dimensions = disclosedProfileDimensions();
  const comparison = peers.length ? `<details class="profile-peer-comparison"><summary>展开分位对照 · 本基金与相似基金</summary><div class="table-scroll"><table class="profile-evidence-table"><thead><tr><th>基金</th>${dimensions.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead><tbody>${[r, ...peers].map((x, index) => `<tr${index === 0 ? ' class="profile-peer-current"' : ""}><th scope="row">${escapeHTML(x.name)}${index === 0 ? "（本基金）" : ""}</th>${dimensions.map(([key]) => `<td>${disclosedPercentileLabel(x.feature_percentiles?.[key])}</td>`).join("")}</tr>`).join("")}</tbody></table></div><p class="method-note">P表示百分位，P80表示第80百分位；各维度高低不是好坏评分。股票风格采用市值、正PB与ROE，目前没有可靠的完整成长性指标。</p></details>` : "";
  return `<article class="subpanel profile-peers">${heading}<p class="method-note">完整持仓：${escapeHTML(r.report_date)} · ${peers.length ? "以下各项距离越小越相近" : "暂无满足可比条件的基金"}</p>${peers.length ? cards : `<p class="empty-copy">${escapeHTML((r.peer_reasons || []).join("；") || "当前管理结构、特征覆盖或可比样本仍需积累")}。</p>`}${profilePairShell(r)}${comparison}<p class="method-note">综合距离＝50%行业＋25%股票风格＋25%行为；不使用个股重合度排序。同报告期、同名称主题线索、同A/H市场组内比较，排除同经理产品。名单随披露更新，不是推荐榜、相似概率或永久类别。</p></article>`;
}

function renderDisclosedProfile(r, evidenceOnly = false) {
  if (r.windows) return renderHistoricalProfile(r, selectedProfileWindow(r));
  if (r.status !== "available") return '<div class="empty-copy">尚无可用的完整披露持仓，不以季度前十大代替完整画像。</div>';
  const p = (v, digits=1) => Number.isFinite(v) ? `${(v*100).toFixed(digits)}%` : "—";
  const n = (v) => Number.isFinite(v) ? v.toFixed(1) : "待补";
  const maturity = {mature_3plus:"样本较充足", usable_2:"已有2个有效区间", cold_start:"行为仍需积累"}[r.reliability];
  const specs = [["market_cap","股票市值","亿元"],["pe","正PE","倍"],["pb","正PB","倍"],["roe","ROE","%"]];
  const behavior = [["activity","相对不调仓情形的持仓变化幅度"],["concentration","前十大A股占已披露A股比例"],["persistence","上期持股本期仍持有的比例"],["industry_stability","行业配置稳定程度（同类分位）"]];
  const rows = (body) => `<div class="table-scroll"><table class="profile-evidence-table">${body}</table></div>`;
  const style = rows(`<thead><tr><th>持仓加权中位数</th><th>本期</th><th>上期同结构</th><th>有效A股权重覆盖</th></tr></thead><tbody>${specs.map(([key,label,unit])=>{const f=r.style.fields[key];const before=r.previous_style?.fields?.[key];return `<tr><th scope="row">${label}</th><td>${n(f.value)}${f.value==null?"":unit}</td><td>${before?.value==null?"—":n(before.value)+unit}</td><td>${p(f.valid_weight_coverage)}</td></tr>`}).join("")}</tbody>`);
  const history = rows(`<thead><tr><th>指标</th><th>最近有效值</th><th>对应报告期</th><th>此前任期中位数</th><th>历史样本</th></tr></thead><tbody>${behavior.map(([key,label])=>{const h=r.historical_behavior[key];const date=key==="concentration"?r.report_date:(r.behavior_report_dates?.[key]||r.behavior_report_date);return `<tr><th scope="row">${label}</th><td>${p(r.behavior[key])}</td><td>${escapeHTML(Number.isFinite(r.behavior[key])?(date||"暂无"):"—")}</td><td>${p(h.median)}</td><td>${h.n}期</td></tr>`}).join("")}</tbody>`);
  const industries = r.top_industries.map(([label,value])=>`<div class="profile-industry-row"><span>${escapeHTML(label)}</span><div class="profile-weight-track"><i style="width:${Math.max(0,Math.min(100,value*(r.a_share_nav_weight??0)*100))}%"></i></div><strong>${p(Number.isFinite(r.a_share_nav_weight)?value*r.a_share_nav_weight:null)}</strong></div>`).join("");
  const changes = r.industry_changes?.length ? rows(`<thead><tr><th>行业</th><th>上期·占A股持仓</th><th>本期·占A股持仓</th><th>变化</th></tr></thead><tbody>${r.industry_changes.map(x=>`<tr><th scope="row">${escapeHTML(x.industry)}</th><td>${p(x.previous)}</td><td>${p(x.current)}</td><td>${x.change>0?"+":""}${(x.change*100).toFixed(1)}个百分点</td></tr>`).join("")}</tbody>`) : '<p class="method-note">暂无可比较的上一期同管理结构完整持仓。</p>';
  const mandate = r.mandate;
  const link = mandate && /^https:\/\//.test(mandate.source_url || "") ? `<a href="${escapeHTML(mandate.source_url)}" target="_blank" rel="noopener noreferrer">查看文件原文（${escapeHTML((mandate.pdf_pages||[]).join("、"))}页）</a>` : "";
  const contract = mandate ? `<p>${escapeHTML(mandate.theme_numerator)}至少占${escapeHTML(mandate.theme_denominator_label)}的${p(mandate.theme_minimum,0)}。</p><p class="method-note">${escapeHTML(mandate.mapping_caution)} 文件公告：${escapeHTML(mandate.contract_publication_date)}；当前审阅版本，不代表完整历史生效核验。</p>${link}` : `<p>合同主题未人工核验。</p><p class="method-note">名称线索：${escapeHTML((r.name_theme_hints||[]).join("、")||"未命中")}。名称不是合同约束，未命中也不代表可全市场投资。</p>`;
  return `<div class="profile-head"><div><h2>披露持仓画像</h2><p>描述历史投资行为，不是实时持仓识别或基金评级。</p></div><span class="tag">${maturity}</span></div>
    <div class="profile-date-strip"><span>完整持仓 <strong>${escapeHTML(r.report_date)}</strong></span><span>公告 <strong>${escapeHTML(r.announcement_date)}</strong></span><span>行为样本 <strong>${r.completed_transitions}个区间</strong></span></div>
    ${r.current_manager_match===false?'<div class="calibration-note"><strong>经理变更或任期待核对</strong><p>下方保留产品已披露持仓；旧经理行为不继承，当前经理画像仍待积累。</p></div>':""}
    ${evidenceOnly ? '' : renderDisclosedPercentiles(r)}
    <div class="profile-detail-grid"><article class="subpanel"><h3>实际股票风格</h3>${style}<p class="method-note">只统计A股，同报告期匹配；低于80%有效覆盖留空。PE/PB只取正值，ROE不等于完整质量评分。增长字段暂无可靠覆盖。</p></article>
    <article class="subpanel"><h3>本期主要A股行业 · 占基金净值</h3>${industries}<p class="method-note">行业权重＝A股内部行业占比×A股占净值比例。A股占基金净值${p(r.a_share_nav_weight)}；港股占股票资产${p(r.hk_share)}。</p></article></div>
    <article class="subpanel"><h3>近期行为与历史习惯</h3><p class="method-note">最近行为期：${escapeHTML(r.behavior_report_date||"暂无")}；此前历史不含最近一期，仅同连续管理结构比较。集中度的本期值来自${escapeHTML(r.report_date)}。</p>${history}<details><summary>这些指标如何理解</summary><p class="method-note">调仓活跃度是剔除价格漂移后的持仓距离，不是官方换手率；持股延续率衡量上期股票是否继续持有；行业稳定性为1减二级行业主动距离，不是稳定概率。历史中位数是描述性基线，不直接控制模型仓位。</p></details></article>
    <details class="subpanel"><summary>相对上期的行业变化 · A股内部构成 · ${escapeHTML(r.previous_report_date||"暂无上期")}</summary>${changes}<p class="method-note">披露截面变化包含股价涨跌，不等同主动增减仓，也不能据此识别期内所有交易。</p></details>
    <details class="subpanel"><summary>产品主题与合同依据</summary>${contract}</details>
    <details class="subpanel"><summary>画像如何更新，识别如何验真</summary><p>完整持仓披露后，先用当时留档的预测验真，再生成下一版画像；旧预测和旧画像版本不改写。当前页面只展示披露画像，尚未接入主动权益实时识别成绩。</p><p class="method-note">本版生成：${escapeHTML(r.snapshot_generated_at||r.as_of)}。历史统计是披露后整理，不冒充当时在线预测。新经理重新积累样本。</p></details>`;
}

function selectedProfileWindow(r) {
  const key = new URLSearchParams(window.location?.search || '').get('profileWindow');
  return r.windows?.[key] ? key : '3y';
}

function profileWindowControl(r, key) {
  return `<label class="history-window-label">画像区间 <select data-profile-window aria-label="画像区间">${Object.entries(r.windows).map(([k,w])=>`<option value="${k}"${k===key?' selected':''}>${escapeHTML(w.label)}</option>`).join('')}</select></label>`;
}

function renderWindowProfilePeers(r, key, selector = false) {
  const w = r.windows[key];
  const distance = v => Number.isFinite(v) ? v.toFixed(3) : '未使用';
  const peers = FundLifecycle.currentCompareEligible(r) ? (w.peers || []).filter(x => FundLifecycle.currentCompareEligible(x.code)) : [];
  return `<article class="subpanel profile-peers" data-window-peers="${escapeHTML(r.code)}"><div class="subpanel-heading"><div><h3>画像相似基金 · ${escapeHTML(w.label)}</h3><span>同实际披露区间、同A/H市场组；不按个股重合排序</span></div>${selector?profileWindowControl(r,key):''}</div>
    <p class="profile-distance-guide"><strong>0.1 该怎么看？</strong>画像差异越低，行业配置、股票风格与投资行为越接近；0表示纳入计算的画像特征无差异。0.1不等于“90%相似”，也没有统一的“很像”分界。结合候选排序，再看下方两只基金是否涨跌同步、收益是否接近。</p>
    ${peers.length?`${profilePeerCards(peers,key)}
    <details class="profile-peer-comparison"><summary>展开分位对照 · 本基金与相似基金</summary>${renderTable(['基金',...disclosedProfileDimensions().map(x=>x[1])],[{name:r.name,feature_percentiles:Object.fromEntries(Object.entries(w.metrics).map(([k,m])=>[({market_cap:'log_cap',pb:'log_pb'})[k]||k,m.percentile]))},...peers].map(x=>[escapeHTML(x.name),...disclosedProfileDimensions().map(([k])=>disclosedPercentileLabel(x.feature_percentiles[k]))]),'table-scroll')}</details>`:'<p class="empty-copy">该区间暂没有足够的共同股票风格维度或同覆盖期样本；不影响画像页的单项展示。</p>'}
    ${profilePairShell(r)}
    <p class="method-note">距离越小越相近，不是推荐分数。默认50%行业＋25%股票风格＋25%行为；共同有效行为不足2项时标为“未使用”，行业/风格重新归一为2/3与1/3。至少2项共同股票风格；相似候选榜剔除同产品和当前同经理产品，手动对照仍可查看。名称主题不再作为硬筛选。这里按整个窗口（含本期）的平均特征寻找相似基金，分位对照是同覆盖期、同A/H组内的窗口排序；画像页则展示本期位置与此前平均位置，二者不混用。</p></article>`;
}

function profileMetricComparison(r, key, metric) {
  const w = r.windows[key], latest = r.history?.filter(p=>w.dates.includes(p.date)).at(-1);
  const source = ({market_cap:'log_cap',pb:'log_pb'})[metric] || metric;
  const behavior = ['activity','persistence','industry_stability'].includes(metric);
  const allowed = p => key !== 'tenure' || !behavior || (r.current_manager_match && w.requested_start && p.transition_start >= w.requested_start);
  const reference = (r.history || []).filter(p => w.dates.includes(p.date) && p.date !== latest?.date);
  const valid = reference.filter(p => allowed(p) && Number.isFinite(p.values[metric]));
  const ranked = valid.filter(p => Number.isFinite(p.percentiles[source]) && p.comparison_counts?.[source] >= 30);
  const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  const currentValue = latest && allowed(latest) ? latest.values[metric] : null;
  const count = latest?.comparison_counts?.[source] || 0;
  const currentRank = Number.isFinite(currentValue) && count >= 30 ? latest.percentiles[source] : null;
  let currentNote = '';
  if (!latest) currentNote = '尚无已公开的完整持仓。';
  else if (!allowed(latest)) currentNote = '当前任期未核对或区间跨经理，不继承该行为值。';
  else if (!Number.isFinite(currentValue)) {
    const observation = latest.observations?.[metric];
    currentNote = latest.a_weight === 0 ? '本期无有效A股持仓，该项不适用。' : observation?.status === 'insufficient_coverage' ? `有效A股权重覆盖${pct(observation.coverage,1)}，未达80%。` : ({no_transition:'缺少可配对的上期完整披露，不能计算区间行为。',manager_transition:'该区间管理结构变化或未核定，不归为连续经理行为。',ineligible_transition:'该区间未通过行为计算校验，暂不展示。',no_ashare:'本期无有效A股持仓，该项不适用。'})[observation?.status] || '本期缺少该项有效数据，不用更早数值冒充本期。';
  } else if (!Number.isFinite(currentRank)) currentNote = `本期该项有效比较样本${count}只，未达30只；保留实际值。`;
  else currentNote = `同报告期 · ${count.toLocaleString()}只有效产品`;
  const observation = latest?.observations?.[metric];
  const repairReasons = {missing_price:'区间股票行情不完整，待补齐后计算剔除价格漂移的持仓变化。',missing_nav:'区间净值不完整，无法计算净资产口径变动。',manager_unknown:'该期经理归属尚未核实，暂不生成任期行为。',no_anchor_ashare:'上期没有A股持仓，延续比例不适用。',invalid_disclosure:'区间完整披露未通过数据校验。'};
  if (latest && allowed(latest) && !Number.isFinite(currentValue) && repairReasons[observation?.status]) currentNote = repairReasons[observation.status];
  if (behavior && Number.isFinite(currentValue)) currentNote += `；行为区间 ${latest.transition_start || '起点待核对'} 至 ${latest.date}`;
  const referenceRank = reference.length && ranked.length/reference.length >= .8 ? mean(ranked.map(p=>p.percentiles[source])) : null;
  let referenceNote = !reference.length ? '所选窗口尚无本期之前的完整披露。' : !valid.length ? `此前${reference.length}期均无该项有效观察。` : !Number.isFinite(referenceRank) ? `此前${reference.length}期中仅${ranked.length}期可比分位，未达80%；保留${valid.length}期实际均值。` : `此前${ranked.length}/${reference.length}期可比分位的平均位置`;
  if (key === 'tenure' && !w.requested_start) referenceNote = '当前经理任期尚未核对，暂不生成任期参照。';
  return {latest, currentValue, currentRank, currentNote, referenceValue:mean(valid.map(p=>p.values[metric])), referenceRank, referenceNote, referenceCount:reference.length, validCount:valid.length, rankedCount:ranked.length};
}

function renderHistoricalProfile(r, key) {
  const w = r.windows[key];
  const format = (key,v) => !Number.isFinite(v) ? '暂无有效观察' : key==='market_cap' ? `${v.toFixed(0)}亿元` : ['pe','pb'].includes(key) ? `${v.toFixed(1)}倍` : key==='roe' ? `${v.toFixed(1)}%` : pct(v,1);
  const specs = disclosedProfileDimensions().map(([k,label,low,high])=>[({log_cap:'market_cap',log_pb:'pb'})[k]||k,label,low,high]);
  const cards = specs.map(([k,label,low,high])=>{
    const m=profileMetricComparison(r,key,k), current=Number.isFinite(m.currentRank), historical=Number.isFinite(m.referenceRank);
    const marker = (value,cls) => {
      const position=(value*100).toFixed(2), current=cls==='profile-current-dot';
      return `<i class="${cls}" style="left:${position}%" aria-hidden="true"></i><span class="profile-point-label ${current?'profile-point-current':'profile-point-reference'}" style="left:clamp(14px,${position}%,calc(100% - 14px))" aria-hidden="true">${current?'现期':'历史'}</span>`;
    };
    return `<article class="history-metric" data-profile-metric="${k}"><div class="profile-percentile-heading"><h3>${label}</h3><span>本期 ${disclosedPercentileLabel(m.currentRank)}</span></div><strong class="history-metric-value">${format(k,m.currentValue)}</strong><p class="profile-metric-status">${escapeHTML(m.currentNote)}</p>
      ${current || historical ? `<div class="profile-percentile-track profile-dual-track" role="img" aria-label="${label}：本期${disclosedPercentileLabel(m.currentRank)}，此前平均位置${disclosedPercentileLabel(m.referenceRank)}">${historical?marker(m.referenceRank,'profile-reference-dot'):''}${current?marker(m.currentRank,'profile-current-dot'):''}</div><div class="profile-percentile-scale"><span>${low}</span><span>P50</span><span>${high}</span></div>` : '<div class="profile-axis-empty">暂无可绘制的分位</div>'}
      <div class="profile-reference-value"><span>此前均值 <strong>${format(k,m.referenceValue)}</strong></span><span>历史 ${disclosedPercentileLabel(m.referenceRank)}</span></div><p class="profile-metric-status">${escapeHTML(m.referenceNote)}</p></article>`;
  }).join('');
  const latest = r.history?.filter(p=>w.dates.includes(p.date)).at(-1), reference = (r.history || []).filter(p=>w.dates.includes(p.date) && p.date !== latest?.date);
  const inds = Object.entries(latest?.industry || {}).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([name,proportion])=>{
    const value=Number.isFinite(latest?.a_weight)?proportion*latest.a_weight:null;
    const validReference=reference.filter(p=>Number.isFinite(p.a_weight));
    const prior=validReference.length?validReference.reduce((sum,p)=>sum+(p.industry[name]||0)*p.a_weight,0)/validReference.length:null;
    return `<div class="profile-industry-comparison"><div><span>${escapeHTML(name)}</span><strong>本期 ${pct(value,1)}</strong><small>此前 ${Number.isFinite(prior)?pct(prior,1):'—'}</small></div><div class="profile-weight-track"><i style="width:${Math.min(value*100,100)}%"></i></div>${Number.isFinite(prior)?`<div class="profile-weight-track profile-reference-weight"><i style="width:${Math.min(prior*100,100)}%"></i></div>`:''}</div>`;
  }).join('');
  const managerAvailability=FundResearch.profileAvailability(r);
  const managerNotice=r.reliability==='cold_start'?`<div class="calibration-note" data-current-profile-status><strong>${escapeHTML(managerAvailability.label)}</strong><p>${escapeHTML(managerAvailability.reason)}</p>${managerAvailability.sample?`<p class="method-note">${escapeHTML(managerAvailability.sample)}</p>`:""}${managerAvailability.detail?`<details><summary>行为画像需要哪些数据</summary><p class="method-note">${escapeHTML(managerAvailability.detail)}</p></details>`:""}</div>`:'';
  const header = `<div class="profile-head"><div><h2>披露持仓画像</h2><p>最近一期为主，历史窗口为参照；不等同实时持仓或投资评级。</p></div>${profileWindowControl(r,key)}</div>`;
  if (!latest) return `<div data-historical-profile="${escapeHTML(r.code)}">${header}<p class="empty-copy">尚无已公开的完整持仓，不以季度前十大充当完整组合。</p></div>`;
  return `<div data-historical-profile="${escapeHTML(r.code)}">${header}<div class="profile-date-strip"><span>最近完整持仓 <strong>${escapeHTML(latest.date)}</strong></span><span>公告 <strong>${escapeHTML(latest.announcement)}</strong></span><span>历史参照 <strong>${escapeHTML(w.label)} · 此前${reference.length}期</strong></span></div>${managerNotice}
    <div class="profile-comparison-legend"><span><i class="profile-current-key"></i>本期分位</span><span><i class="profile-reference-key"></i>此前平均位置（不含本期）</span></div>
    <p class="method-note">历史参照范围：${escapeHTML(w.requested_start || '任期待核对')} 至 ${escapeHTML(w.as_of)}${reference.length?`；实际此前披露 ${escapeHTML(reference[0].date)} 至 ${escapeHTML(reference.at(-1).date)}`:''}。${key==='tenure' ? (w.requested_start ? escapeHTML(w.tenure_start_note) : '当前经理未核对一致；本期股票风格仅保留产品披露，不归属当前经理。') : '产品历史包含期间历任经理；跨经理转移不作为连续经理的行为样本。'} 不足年限只用实际可得部分。分位高低不是好坏评分。</p>
    <div class="history-metric-grid">${cards}</div><div class="profile-detail-grid"><article class="subpanel"><h3>主要A股投向 · 占基金净值</h3>${inds || '<p class="empty-copy">本期暂无有效A股行业。</p>'}<p class="method-note">按本期前十行业展示；${reference.length?`实色条为本期，细线条为此前${reference.length}期均值`:'仅展示本期，所选窗口尚无此前均值'}，每期先换算为占基金净值，再计算此前均值。港股占本期股票资产${pct(latest.hk_share,1)}，港股未混入A股风格。</p></article>
    <article class="subpanel"><h3>怎样理解本期与历史的距离</h3><p>实心点看当前披露特征，空心点看此前习惯。两点分开是变化线索，不代表偏离越大越差，也不强制把当前持仓拉回历史均值。</p><p>本期分位逐项计算，不要求该基金已有多年历史。历史参照缺少有效期数时，只留实际均值，并说明原因。</p><details><summary>分位、样本不足与统计口径</summary><p class="method-note">每期先在同报告期、该指标有效的主动权益产品中算百分位，A/C份额合并，至少30只；只比较A股部分。空心点是窗口内本期之前各期百分位的等权平均，不对历史均值再次排名；有效分位须覆盖此前披露期的80%。不同年份样本构成会变化，因此这是相对位置对照，不是固定同一批基金的净变化。实际值与分位分别保留，缺失不当零。市值/PB/ROE为当期持仓加权中位数，股票特征有效权重覆盖须达80%；此前实际值为各期等权均值。集中度为前十大A股占A股比例，调仓活跃度是剔除价格漂移后的持仓距离，不是官方换手率。市净率描述估值。当前存续样本和修订档案不是严格PIT样本。</p></details><details><summary>画像与持仓识别如何配合</summary><p class="method-note">完整持仓公布后，先对同报告日的旧预测验真，再更新画像。Smoother使用事后信息，不能当作当时预测成绩。画像相似基金统一放在相关性分析页。</p></details></article></div>
    <details class="subpanel"><summary>最近完整披露与合同证据 · ${escapeHTML(r.report_date || '暂无')}</summary>${renderDisclosedProfile({...r,windows:null},true)}</details></div>`;
}

function bindHistoricalControls() {
  page.addEventListener('change', event=>{
    if (!event.target.matches('[data-profile-window]')) return;
    const root=event.target.closest('[data-historical-profile]') || event.target.closest('[data-window-peers]');
    const r=window.FUND_PROFILE_DETAILS?.[root?.dataset.historicalProfile || root?.dataset.windowPeers];
    const key=event.target.value;
    if (!r?.windows?.[key]) return;
    const url=new URL(location.href); url.searchParams.set('profileWindow',key); history.replaceState(null,'',url);
    // Both tabs may already be loaded; keep the single URL window consistent.
    for (const view of page.querySelectorAll('[data-historical-profile], [data-window-peers]')) {
      if ((view.dataset.historicalProfile || view.dataset.windowPeers) !== r.code) continue;
      view.outerHTML = view.dataset.historicalProfile ? renderHistoricalProfile(r,key) : renderWindowProfilePeers(r,key,true);
    }
  });
  const documents = event=>{
    if (!event.target.matches('[data-document-filter]')) return;
    const root=event.target.closest('[data-document-browser]');
    const values=Object.fromEntries([...root.querySelectorAll('[data-document-filter]')].map(x=>[x.dataset.documentFilter,x.value]));
    const data=window.FUND_DOCUMENTS?.[root.dataset.documentBrowser]?.documents || [];
    root.querySelector('[data-document-results]').innerHTML=renderDocumentResults(data,values);
    const url=new URL(location.href);
    for(const [k,v] of Object.entries(values)) v ? url.searchParams.set('doc'+k,v) : url.searchParams.delete('doc'+k);
    history.replaceState(null,'',url);
  };
  page.addEventListener('input',documents);
  page.addEventListener('change',documents);
}

function comparableSecurityCode(value) {
  return FundResearch.securityKey(value);
}

function currentManagerTenureStart(managers = []) {
  const starts = managers
    .map((manager) => manager.start_date)
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)))
    .sort();
  // 多人共管时，以当前团队最后一位成员加入日作为当前管理组合的形成日。
  return starts.at(-1) || null;
}

function renderTable(headers, rows, extraClass = "", previewRows = 0) {
  const table = (visibleRows) => `
    <div class="research-table-wrap ${extraClass}">
      <table class="research-table">
        <thead><tr>${headers.map((header) => `<th>${escapeHTML(header)}</th>`).join("")}</tr></thead>
        <tbody>${visibleRows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
    </div>`;
  // Explicit opt-in only: matrices and short comparison tables keep their full layout.
  if (!Number.isInteger(previewRows) || previewRows <= 0 || rows.length <= previewRows) return table(rows);
  const remaining = rows.length - previewRows;
  return `<div class="research-table-preview" data-table-total="${rows.length}" data-table-preview="${previewRows}" style="--research-table-columns:${headers.length}">
    ${table(rows.slice(0, previewRows))}
    <details class="research-table-more"><summary><span class="table-more-closed">已显示 ${previewRows} / ${rows.length} 行 · 展开其余 ${remaining} 行</span><span class="table-more-open">已显示全部 ${rows.length} 行 · 收起为 ${previewRows} 行</span></summary>${table(rows.slice(previewRows))}</details>
  </div>`;
}

function chartTickIndexes(length, maxTicks = 7) {
  if (!Number.isFinite(length) || length <= 0) return [];
  if (length <= maxTicks) return Array.from({ length }, (_, index) => index);
  return [...new Set(Array.from(
    { length: maxTicks },
    (_, index) => Math.round(index * (length - 1) / (maxTicks - 1)),
  ))];
}

function performanceStats(points) {
  if (!points || points.length < 2) return null;
  const levels = points.map((point) => Number(point.fund));
  if (levels.some((value) => !Number.isFinite(value)) || levels[0] <= 0) return null;
  const returns = levels.slice(1).map((value, index) => value / levels[index] - 1);
  const years = Math.max((new Date(points.at(-1).date) - new Date(points[0].date)) / (365.25 * 86400000), 1 / 252);
  const cumulative = levels.at(-1) / levels[0] - 1;
  const annualizedReturn = (1 + cumulative) ** (1 / years) - 1;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.length > 1
    ? returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)
    : 0;
  // 按实际观察频率年化，兼容少数非每日估值的基金。
  const observationsPerYear = Math.min(252, Math.max(1, returns.length / years));
  const volatility = Math.sqrt(variance) * Math.sqrt(observationsPerYear);
  let peakValue = levels[0];
  let peakIndex = 0;
  let maxDrawdown = 0;
  let maxPeakIndex = 0;
  let troughIndex = 0;
  levels.forEach((value, index) => {
    if (value > peakValue) {
      peakValue = value;
      peakIndex = index;
    }
    const drawdown = value / peakValue - 1;
    if (drawdown < maxDrawdown) {
      maxDrawdown = drawdown;
      maxPeakIndex = peakIndex;
      troughIndex = index;
    }
  });
  const recoveryIndex = levels.findIndex((value, index) => index > troughIndex && value >= levels[maxPeakIndex]);
  return {
    cumulative,
    annualizedReturn,
    volatility,
    maxDrawdown,
    sharpe: volatility > 0 ? annualizedReturn / volatility : null,
    calmar: maxDrawdown < 0 ? annualizedReturn / Math.abs(maxDrawdown) : null,
    drawdownStart: points[maxPeakIndex].date,
    drawdownEnd: points[troughIndex].date,
    recoveryDate: recoveryIndex >= 0 ? points[recoveryIndex].date : null,
    recoveryDays: recoveryIndex >= 0
      ? Math.round((new Date(points[recoveryIndex].date) - new Date(points[maxPeakIndex].date)) / 86400000)
      : null,
  };
}

const PERFORMANCE_RANGE_LABELS = {
  ytd: "今年以来",
  "12": "近1年",
  "36": "近3年",
  "60": "近5年",
  manager: "现任经理任期",
  all: "可得历史",
};

function performanceRangeLabel(range) {
  return PERFORMANCE_RANGE_LABELS[String(range)] || "所选区间";
}

function selectPerformanceRange(points, range, managerStart = null) {
  if (!points?.length || range === "all") return points || [];
  const endDate = new Date(points.at(-1).date);
  let start = null;
  if (range === "manager") start = managerStart;
  else if (range === "ytd") start = `${endDate.getFullYear()}-01-01`;
  else {
    start = FundResearch.monthStart(endDate.toISOString().slice(0, 10), Number(range));
  }
  return navPointsFromStart(points, start);
}

function relativePerformanceStats(points) {
  const aligned = (points || []).filter((point) =>
    isFiniteValue(point.fund) && point.benchmark !== null && isFiniteValue(point.benchmark)
    && Number(point.fund) > 0 && Number(point.benchmark) > 0
  );
  if (aligned.length < 2) return null;
  const fundStats = performanceStats(aligned);
  const benchmarkStats = performanceStats(aligned.map((point) => ({ ...point, fund: point.benchmark })));
  if (!fundStats || !benchmarkStats) return null;
  const excessReturns = aligned.slice(1).map((point, index) => {
    const previous = aligned[index];
    return Number(point.fund) / Number(previous.fund) - Number(point.benchmark) / Number(previous.benchmark);
  });
  const years = Math.max((new Date(aligned.at(-1).date) - new Date(aligned[0].date)) / (365.25 * 86400000), 1 / 252);
  const mean = excessReturns.reduce((sum, value) => sum + value, 0) / excessReturns.length;
  const variance = excessReturns.length > 1
    ? excessReturns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (excessReturns.length - 1)
    : 0;
  const observationsPerYear = Math.min(252, Math.max(1, excessReturns.length / years));
  const trackingError = Math.sqrt(variance) * Math.sqrt(observationsPerYear);
  const annualizedExcess = fundStats.annualizedReturn - benchmarkStats.annualizedReturn;
  return {
    annualizedExcess,
    trackingError,
    informationRatio: trackingError > 0 ? annualizedExcess / trackingError : null,
  };
}

function renderPerformanceMetricCards(range, points, includeRelative = false, relativePoints = points, availableFirstDate = points?.[0]?.date) {
  const numericRange = /^\d+$/.test(String(range));
  const validity = numericRange ? FundLifecycle.windowValidity(availableFirstDate, points?.at(-1)?.date, Number(range)) : null;
  const label = validity && !validity.complete ? `${validity.label} · 可得历史` : performanceRangeLabel(range);
  const stats = performanceStats(points);
  const relative = includeRelative ? relativePerformanceStats(relativePoints) : null;
  const dateNote = points?.length ? `${points[0].date}—${points.at(-1).date}` : '';
  const primary = [
    metric(label === '所选区间' ? '区间收益' : `${label}收益`, stats ? pct(stats.cumulative, 2, true) : '—', dateNote),
    metric('最大回撤', stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : '—'),
    metric('年化波动', stats ? pct(stats.volatility, 2) : '—'),
  ];
  const auxiliary = [
    returnMetric('年化收益', stats?.annualizedReturn),
    metric('Sharpe', stats ? num(stats.sharpe, 2) : '—', 'Rf=0%/年'),
    metric('Calmar', stats ? num(stats.calmar, 2) : '—'),
  ];
  if (includeRelative) auxiliary.push(metric('年化超额', relative ? pct(relative.annualizedExcess, 2, true) : '—'), metric('信息比率', relative ? num(relative.informationRatio, 2) : '—'));
  primary.push(auxiliary.join(''));
  return primary.join('');
}

// Plot-only helpers: retain raw inputs for statistics and hover.
function navPercentDigits(step) {
  return FundResearch.percentDigits(step);
}
function navPercentLabel(value, digits) {
  const rounded = Number((Number(value) * 100).toFixed(digits));
  return `${(rounded === 0 ? 0 : rounded).toFixed(digits)}%`;
}
function navExtremaSample(points, valueKeys, limit = 700) {
  if (points.length <= limit) return points.slice();
  const keep = new Set([0, points.length - 1]);
  const buckets = Math.max(1, Math.floor((limit - 2) / (2 * valueKeys.length)));
  const size = Math.ceil(points.length / buckets);
  for (let start = 0; start < points.length; start += size) {
    const end = Math.min(points.length, start + size);
    valueKeys.forEach((key) => {
      let lo = -1, hi = -1;
      for (let i = start; i < end; i += 1) {
        if (!isFiniteValue(points[i][key])) continue;
        if (lo < 0 || Number(points[i][key]) < Number(points[lo][key])) lo = i;
        if (hi < 0 || Number(points[i][key]) > Number(points[hi][key])) hi = i;
      }
      if (lo >= 0) keep.add(lo);
      if (hi >= 0) keep.add(hi);
    });
  }
  return [...keep].sort((a, b) => a - b).map((index) => points[index]);
}
function navWindowReturns(points, range = null) {
  const selected = points.filter(([date, value]) => isFiniteValue(value) && 1 + Number(value) > 0 && (!range || (+new Date(date) >= range.x0 && +new Date(date) <= range.x1)));
  if (!selected.length) return { nav: [], dd: [] };
  const base = 1 + Number(selected[0][1]); let peak = base;
  return selected.reduce((out, [date, value]) => {
    const wealth = 1 + Number(value); peak = Math.max(peak, wealth);
    out.nav.push([date, wealth / base - 1]); out.dd.push([date, wealth / peak - 1]);
    return out;
  }, { nav: [], dd: [] });
}
// A descriptive contract name or duration bucket is not a verified contract series.
function verifiedContractBenchmark(detail) {
  const item = detail?.contract_benchmark;
  if (!item || item.verified !== true || !item.source || !item.name || !item.effective_from || !Array.isArray(item.series)) return null;
  const series = item.series.filter(([date, value]) => date >= item.effective_from && (!item.effective_to || date <= item.effective_to) && isFiniteValue(value) && Number(value) > 0);
  return series.length >= 2 ? { name: `合同基准 · ${item.name}`, series, role: 'contract', source: item.source } : null;
}

// NAV display domain only: visible series in the selected window, never drawdowns.
function performanceNavAxis(points, visible = { fund: true, benchmark: true }) {
  const values = (points || []).flatMap((point) => [
    ...(visible.fund !== false && isFiniteValue(point.fund) ? [Number(point.fund)] : []),
    ...(visible.benchmark !== false && isFiniteValue(point.benchmark) ? [Number(point.benchmark)] : []),
  ]);
  return FundResearch.displayAxis(values);
}

// Presentation only: domains, data and performance calculations stay unchanged.
function performanceNeatTicks(min, max, target = 5) {
  const span = max - min;
  if (!(span > 0)) return { ticks: [min], step: 1 };
  const power = Math.floor(Math.log10(span / Math.max(1, target - 1))), options = [];
  for (let exponent = power - 2; exponent <= power + 2; exponent++) for (const multiple of [1, 5]) {
    const step = multiple * 10 ** exponent, ticks = [];
    for (let i = Math.ceil((min - step * 1e-8) / step); i * step <= max + step * 1e-8; i++) {
      if (ticks.length > 100) break;
      ticks.push(Number((i * step).toPrecision(12)));
    }
    if (ticks.length >= 2 && ticks.length <= 8) options.push({ ticks, step, score: Math.abs(ticks.length - target) + (ticks.length > 7 ? 2 : 0) });
  }
  options.sort((a, b) => a.score - b.score || b.step - a.step);
  return options[0] || { ticks: [min, max], step: span };
}
function performanceTickLabel(value) {
  const number = Number(Number(value).toPrecision(12));
  return String(Object.is(number, -0) ? 0 : number);
}
function performanceHalfYearTicks(first, last, width = 800) {
  const t0 = Date.parse(first), t1 = Date.parse(last), all = [];
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return all;
  for (let year = new Date(t0).getUTCFullYear(); year <= new Date(t1).getUTCFullYear(); year++) for (const suffix of ['06-30', '12-31']) {
    const date = `${year}-${suffix}`, time = Date.parse(date);
    if (time >= t0 && time <= t1) all.push({ date, time });
  }
  const stride = Math.max(1, Math.ceil(all.length / Math.max(2, Math.floor(width / 90))));
  return all.map((tick, i) => ({ ...tick, label: i % stride === 0 }));
}
function performanceSliderTicks(points) {
  return ReviewCore.sliderYearTicks(points.map(point => point.date));
}
function performanceChartAxis(points, visible, offset = 0) {
  const raw = offset ? points.map(p=>({...p,fund:isFiniteValue(p.fund)?p.fund-offset:null,benchmark:isFiniteValue(p.benchmark)?p.benchmark-offset:null})) : points;
  const axis = performanceNavAxis(raw, visible);
  return {...axis,min:axis.min+offset,max:axis.max+offset};
}

// Both panels use the exact same dated observations and horizontal scale.
function performanceNavPlot(points, width, height, min, max) {
  const left = width < 400 ? 51 : 56, right = width - 12;
  const navTop = 29, navBottom = Math.round(height * .52);
  const drawdownTop = navBottom + 44, bottom = height - 31;
  const dates = points.map(point => Date.parse(point.date));
  const firstTime = dates[0], lastTime = dates.at(-1);
  const xTime = time => left + (time - firstTime) / Math.max(1, lastTime - firstTime) * (right - left);
  const x = index => xTime(dates[index]);
  const y = value => navTop + (max - value) / (max - min) * (navBottom - navTop);
  let peak = -Infinity;
  const drawdowns = points.map(point => {
    peak = Math.max(peak, point.fund);
    return point.fund / peak - 1;
  });
  const minDrawdown = Math.min(...drawdowns);
  const drawdownY = value => drawdownTop + (minDrawdown < 0 ? value / minDrawdown : 0) * (bottom - drawdownTop);
  return {left, right, navTop, navBottom, drawdownTop, bottom, dates, firstTime, lastTime, xTime, x, y, drawdowns, minDrawdown, drawdownY};
}

function renderNavChart(points, fundName, benchmarkName, visible = { fund: true, benchmark: true }, display = {}) {
  if (!points || points.length < 2) return '<p class="empty-copy">净值序列不足。</p>';
  const width = Math.max(240, Number(display.width) || 920);
  const height = width < 560 ? 280 : 326;
  const {min,max} = performanceChartAxis(points, visible, Number(display.axisOffset) || 0);
  const {left, right, navTop, navBottom, drawdownTop, bottom, xTime, x, y, drawdowns, minDrawdown, drawdownY} = performanceNavPlot(points, width, height, min, max);
  const hasBenchmark = points.some(point => isFiniteValue(point.benchmark));
  const lines = (key, className) => {
    const segments = [];
    let current = [];
    points.forEach((point, index) => {
      const rawValue = point[key];
      const value = Number(rawValue);
      if (rawValue !== null && Number.isFinite(value)) current.push(`${x(index).toFixed(1)},${y(value).toFixed(1)}`);
      else if (current.length) {
        segments.push(current);
        current = [];
      }
    });
    if (current.length) segments.push(current);
    return segments.filter((segment) => segment.length >= 2).map((segment) => `<polyline points="${segment.join(" ")}" class="${className}"/>`).join("");
  };
  const ticks = performanceNeatTicks(min, max, width < 420 ? 4 : 5).ticks.slice().reverse();
  const drawdownTicks = minDrawdown < 0 ? performanceNeatTicks(minDrawdown, 0, 3).ticks.slice().reverse() : [0];
  const drawdownLine = drawdowns.map((value, i) => `${x(i).toFixed(1)},${drawdownY(value).toFixed(1)}`).join(" ");
  const dateTicks = performanceHalfYearTicks(points[0].date, points.at(-1).date, right-left)
    .filter(tick => tick.label && xTime(tick.time) > left + 118 && xTime(tick.time) < right - 118);
  const dateLabels = [
    {date:points[0].date, position:left, anchor:'start'},
    ...dateTicks.map(tick => ({date:tick.date, position:xTime(tick.time), anchor:'middle'})),
    {date:points.at(-1).date, position:right, anchor:'end'},
  ];
  return `
    <div class="chart-legend performance-legend"><button type="button" class="legend-fund" data-nav-series="fund" aria-pressed="${visible.fund !== false}">${escapeHTML(fundName)}</button>${hasBenchmark?`<button type="button" class="legend-benchmark" data-nav-series="benchmark" aria-pressed="${visible.benchmark !== false}">${escapeHTML(benchmarkName)}</button>`:""}</div>
    <p class="method-note nav-display-range">实际绘图区间 ${escapeHTML(points[0].date)} — ${escapeHTML(points.at(-1).date)} · 基金净值以区间首日为1，回撤从该日起算。${hasBenchmark ? "基准缺失日断线。" : ""}${visible.benchmark !== false && points[0].benchmarkBaseDate && points[0].benchmarkBaseDate !== points[0].date ? ` 基准自 ${escapeHTML(points[0].benchmarkBaseDate)} 归一为1；两条曲线起点不同，不作同起点收益比较。` : ""}</p>
    <div class="nav-chart-wrap performance-chart-wrap">
      <svg class="nav-chart" data-nav-min="${min}" data-nav-max="${max}" data-nav-width="${width}" data-nav-height="${height}" viewBox="0 0 ${width} ${height}" role="slider" tabindex="0" aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="${points.length}" aria-valuetext="${escapeHTML(points.at(-1).date)}" aria-label="净值与区间回撤，${escapeHTML(fundName)}${hasBenchmark ? "与"+escapeHTML(benchmarkName) : ""}，按左右方向键选择日期">
        <text x="2" y="14" class="nav-panel-title">净值（起点 = 1）</text>
        ${ticks.map(tick => `<line x1="${left}" y1="${y(tick)}" x2="${right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${left-7}" y="${y(tick)+4}" class="chart-axis-label" text-anchor="end">${performanceTickLabel(tick)}</text>`).join("")}
        ${visible.benchmark !== false ? lines("benchmark", "chart-line chart-line-benchmark") : ""}
        ${visible.fund !== false ? lines("fund", "chart-line chart-line-fund") : ""}
        <text x="2" y="${drawdownTop-15}" class="nav-panel-title">基金区间回撤</text>
        ${drawdownTicks.map(tick => `<line x1="${left}" x2="${right}" y1="${drawdownY(tick)}" y2="${drawdownY(tick)}" class="chart-grid-line"/><text x="${left-7}" y="${drawdownY(tick)+4}" class="chart-axis-label" text-anchor="end">${performanceTickLabel(tick*100)}%</text>`).join("")}
        <polygon points="${left},${drawdownTop} ${drawdownLine} ${right},${drawdownTop}" class="nav-drawdown-fill"/>
        <polyline points="${drawdownLine}" class="nav-drawdown-line"/>
        ${dateLabels.map(tick=>`<line x1="${tick.position}" x2="${tick.position}" y1="${bottom}" y2="${bottom+4}" class="chart-grid-line"/><text x="${tick.position}" y="${height-7}" class="chart-axis-label performance-date-tick" data-date="${tick.date}" text-anchor="${tick.anchor}">${tick.date}</text>`).join("")}
        <line y1="${navTop}" y2="${navBottom}" class="performance-crosshair" hidden/>
        <line y1="${drawdownTop}" y2="${bottom}" class="performance-crosshair performance-dd-crosshair" hidden/>
        <circle r="4.5" class="performance-hover-dot performance-hover-fund" hidden/>
        <circle r="4.5" class="performance-hover-dot performance-hover-benchmark" hidden/>
        <circle r="4" class="performance-hover-dot performance-hover-drawdown" hidden/>
        <rect x="${left}" y="${navTop}" width="${right-left}" height="${bottom-navTop}" class="performance-hover-target"/>
      </svg>
      <div class="performance-hover-card" hidden></div>
    </div>
    <div class="chart-end-values"><span>${escapeHTML(fundName)}：<strong>${Number(points.at(-1).fund).toFixed(2)}</strong> <small>${escapeHTML(points.at(-1).date)}</small></span>${(() => { const latest = points.slice().reverse().find((point) => point.benchmark !== null && isFiniteValue(point.benchmark)); return latest ? `<span>${escapeHTML(benchmarkName)}：<strong>${Number(latest.benchmark).toFixed(2)}</strong> <small>${escapeHTML(latest.date)}</small></span>` : ""; })()}</div>`;
}

function renderZoomableNavChart(points, fundName, benchmarkName, options = {}) {
  if (!points || points.length < 2) return '<p class="empty-copy">净值序列不足。</p>';
  const lastIndex=points.length-1;
  let start=options.range?points.findIndex(p=>p.date>=options.range.start):0;
  let end=options.range?points.findLastIndex(p=>p.date<=options.range.end):lastIndex;
  if(start<0||end<=start){start=0;end=lastIndex;}
  const selected=points.slice(start,end+1),offset=Number(options.axisOffset)||0;
  const dateControls=`<div class="performance-date-range"><label>起始<input type="date" class="nav-window-start" aria-label="净值区间起始日期" min="${points[0].date}" max="${points.at(-1).date}" value="${points[start].date}"></label><span>—</span><label>结束<input type="date" class="nav-window-end" aria-label="净值区间结束日期" min="${points[0].date}" max="${points.at(-1).date}" value="${points[end].date}"></label><button type="button" class="nav-zoom-reset">全部区间</button></div>`;
  return `<div class="nav-zoom-shell unified-performance-chart" data-axis-offset="${offset}">
    ${options.compactDates?'':dateControls}
    <div class="nav-zoom-plot">${options.deferPlot?'':renderNavChart(rebaseNavPoints(selected),fundName,benchmarkName,undefined,{axisOffset:offset})}</div>
    ${performanceSliderTicks(points)}
    <div class="dual-range-control nav-dual-range" style="--range-start:${start/lastIndex*100}%;--range-end:${end/lastIndex*100}%" aria-label="净值图缩放区间">
      <div class="dual-range-track"><span></span></div>
      <input class="nav-zoom-start dual-range-start" type="range" min="0" max="${lastIndex}" value="${start}" step="1" aria-label="净值图起始日期">
      <input class="nav-zoom-end dual-range-end" type="range" min="0" max="${lastIndex}" value="${end}" step="1" aria-label="净值图结束日期">
      <div class="dual-range-labels"><span class="nav-zoom-start-date">${points[start].date}</span><small>拖动横条中段可平移，拖动两端可缩放</small><span class="nav-zoom-end-date">${points[end].date}</span></div>
    </div>
    ${options.compactDates?`<details class="overview-date-options"><summary>自选起止日期</summary>${dateControls}</details>`:''}
  </div>`;
}

function bindNavChartZoom(points, fundName, benchmarkName, root = document, onRangeChange = null) {
  const shell = root.querySelector(".nav-zoom-shell");
  const plot = shell?.querySelector(".nav-zoom-plot");
  const startInput = shell?.querySelector(".nav-zoom-start");
  const endInput = shell?.querySelector(".nav-zoom-end");
  const startDate = shell?.querySelector(".nav-zoom-start-date");
  const endDate = shell?.querySelector(".nav-zoom-end-date");
  const reset = shell?.querySelector(".nav-zoom-reset");
  const range = shell?.querySelector(".nav-dual-range");
  const selectedTrack = range?.querySelector(".dual-range-track span");
  if (!shell || !plot || !startInput || !endInput || points.length < 2) return;
  const minimumSpan = Math.min(4, points.length - 1);
  let pendingFrame = null;
  let renderedStart = -1;
  let renderedEnd = -1;
  const visible = { fund: true, benchmark: true };
  let renderedVisibility = "", renderedWidth = 0;
  let observer = null;
  const dateStart=shell.querySelector(".nav-window-start"), dateEnd=shell.querySelector(".nav-window-end");
  const updateRange = (changed = "") => {
    let start = Number(startInput.value);
    let end = Number(endInput.value);
    if (end - start < minimumSpan) {
      if (changed === "start") start = Math.max(0, end - minimumSpan);
      else end = Math.min(points.length - 1, start + minimumSpan);
    }
    startInput.value = String(start);
    endInput.value = String(end);
    if (range) {
      const max = Math.max(points.length - 1, 1);
      range.style.setProperty("--range-start", `${start / max * 100}%`);
      range.style.setProperty("--range-end", `${end / max * 100}%`);
    }
    if (startDate) startDate.textContent = points[start].date;
    if (endDate) endDate.textContent = points[end].date;
    if(dateStart)dateStart.value=points[start].date;
    if(dateEnd)dateEnd.value=points[end].date;
  };
  const draw = () => {
    pendingFrame = null;
    if (shell.isConnected === false) { observer?.disconnect(); return; }
    const start = Number(startInput.value);
    const end = Number(endInput.value);
    const visibilityKey = `${visible.fund}:${visible.benchmark}`;
    const width=Math.max(240,plot.clientWidth || 920);
    if (start === renderedStart && end === renderedEnd && visibilityKey === renderedVisibility && width === renderedWidth) return;
    // Normalize the selected range once so the chart and hover use identical values.
    const selected = rebaseNavPoints(points.slice(start, end + 1), visible);
    plot.innerHTML = renderNavChart(selected, fundName, benchmarkName, visible, {width,axisOffset:Number(shell.dataset.axisOffset)||0});
    bindPerformanceChartHover(selected, fundName, benchmarkName, plot, visible);
    plot.querySelectorAll("[data-nav-series]").forEach((button) => button.addEventListener("click", () => {
      const key=button.dataset.navSeries,other=key==="fund"?"benchmark":"fund";
      if(visible[key] && (visible[other]===false || (other==="benchmark"&&!points.some(p=>isFiniteValue(p.benchmark)))))return;
      visible[key] = !visible[key];
      draw();
    }));
    if (onRangeChange) onRangeChange(points[start].date, points[end].date);
    renderedStart = start;
    renderedEnd = end;
    renderedVisibility = visibilityKey; renderedWidth=width;
  };
  const scheduleDraw = (changed = "") => {
    updateRange(changed);
    if (pendingFrame === null) pendingFrame = requestAnimationFrame(draw);
  };
  const flushDraw = (changed = "") => {
    updateRange(changed);
    if (pendingFrame !== null) cancelAnimationFrame(pendingFrame);
    draw();
  };
  startInput.addEventListener("input", () => scheduleDraw("start"));
  endInput.addEventListener("input", () => scheduleDraw("end"));
  startInput.addEventListener("change", () => flushDraw("start"));
  endInput.addEventListener("change", () => flushDraw("end"));
  selectedTrack?.addEventListener("pointerdown", (event) => {
    const bounds = range.querySelector(".dual-range-track").getBoundingClientRect();
    const initialX = event.clientX;
    const initialStart = Number(startInput.value);
    const initialEnd = Number(endInput.value);
    const width = initialEnd - initialStart;
    const max = Number(endInput.max);
    selectedTrack.setPointerCapture(event.pointerId);
    const move = (moveEvent) => {
      const shift = Math.round((moveEvent.clientX - initialX) / Math.max(bounds.width, 1) * max);
      const nextStart = Math.max(0, Math.min(max - width, initialStart + shift));
      startInput.value = String(nextStart);
      endInput.value = String(nextStart + width);
      scheduleDraw();
    };
    const stop = () => {
      flushDraw();
      selectedTrack.removeEventListener("pointermove", move);
      selectedTrack.removeEventListener("pointerup", stop);
      selectedTrack.removeEventListener("pointercancel", stop);
    };
    selectedTrack.addEventListener("pointermove", move);
    selectedTrack.addEventListener("pointerup", stop);
    selectedTrack.addEventListener("pointercancel", stop);
  });
  reset?.addEventListener("click", () => {
    startInput.value = "0";
    endInput.value = String(points.length - 1);
    flushDraw();
  });
  const dateChange=changed=>{
    const a=points.findIndex(p=>p.date>=dateStart.value),b=points.findLastIndex(p=>p.date<=dateEnd.value);
    if(a<0||b<=a){updateRange();return;}
    startInput.value=String(a);endInput.value=String(b);flushDraw(changed);
  };
  dateStart?.addEventListener('change',()=>dateChange('start'));
  dateEnd?.addEventListener('change',()=>dateChange('end'));
  if(typeof ResizeObserver!=='undefined'){observer=new ResizeObserver(()=>scheduleDraw());observer.observe(plot);}
  flushDraw();
}

function bindPerformanceChartHover(points, fundName, benchmarkName, root = document, visible = { fund: true, benchmark: true }) {
  const wrap = root.querySelector(".performance-chart-wrap");
  const svg = wrap?.querySelector(".nav-chart");
  const target = svg?.querySelector(".performance-hover-target");
  const crosshair = svg?.querySelector(".performance-crosshair");
  const drawdownCrosshair = svg?.querySelector(".performance-dd-crosshair");
  const fundDot = svg?.querySelector(".performance-hover-fund");
  const benchmarkDot = svg?.querySelector(".performance-hover-benchmark");
  const drawdownDot = svg?.querySelector(".performance-hover-drawdown");
  const card = wrap?.querySelector(".performance-hover-card");
  if (!svg || !target || !crosshair || !drawdownCrosshair || !fundDot || !benchmarkDot || !drawdownDot || !card || points.length < 2) return;
  const width=Number(svg.dataset.navWidth)||920;
  const height=Number(svg.dataset.navHeight)||330;
  const {left, right, navTop, x, y, dates, firstTime, lastTime, drawdowns, drawdownY, minDrawdown} =
    performanceNavPlot(points, width, height, Number(svg.dataset.navMin), Number(svg.dataset.navMax));
  const showBenchmark = visible.benchmark !== false && points.some(point => isFiniteValue(point.benchmark));
  const setVisible = (visible) => {
    [crosshair, drawdownCrosshair, fundDot, benchmarkDot, drawdownDot, card].forEach((item) => {
      if (visible) item.removeAttribute("hidden");
      else item.setAttribute("hidden", "");
    });
  };
  let selectedIndex = points.length - 1;
  const show = (index, matrix) => {
    if (!matrix) return;
    selectedIndex = index;
    const point = points[index];
    const exactX = x(index);
    setVisible(true);
    for (const guide of [crosshair, drawdownCrosshair]) {
      guide.setAttribute("x1", exactX);
      guide.setAttribute("x2", exactX);
    }
    fundDot.setAttribute("cx", exactX);
    fundDot.setAttribute("cy", y(point.fund));
    if (visible.fund === false) fundDot.setAttribute("hidden", "");
    const hasBenchmark = visible.benchmark !== false && point.benchmark !== null && isFiniteValue(point.benchmark);
    if (hasBenchmark) {
      benchmarkDot.removeAttribute("hidden");
      benchmarkDot.setAttribute("cx", exactX);
      benchmarkDot.setAttribute("cy", y(Number(point.benchmark)));
    } else benchmarkDot.setAttribute("hidden", "");
    drawdownDot.setAttribute("cx", exactX);
    drawdownDot.setAttribute("cy", drawdownY(drawdowns[index]));
    card.innerHTML = `<strong>${escapeHTML(point.date)}</strong>${visible.fund !== false ? `<span>${escapeHTML(fundName)}：${Number(point.fund).toFixed(4)}</span>` : ""}${showBenchmark ? `<span>${escapeHTML(benchmarkName)}：${hasBenchmark ? Number(point.benchmark).toFixed(4) : "—（该日无基准数据）"}</span>` : ""}<span>基金回撤：${navPercentLabel(drawdowns[index], navPercentDigits(minDrawdown / 4))}</span>`;
    svg.setAttribute("aria-valuenow", String(index + 1));
    svg.setAttribute("aria-valuetext", Array.from(card.children, item => item.textContent).join("，"));
    const anchor = svg.createSVGPoint(); anchor.x = exactX; anchor.y = navTop;
    const bounds = wrap.getBoundingClientRect();
    if (bounds.width > 0 && wrap.clientWidth > 0) {
      const localX = (anchor.matrixTransform(matrix).x - bounds.left) * wrap.offsetWidth / bounds.width - wrap.clientLeft;
      const inset = Math.min(wrap.clientWidth / 2, Math.max(wrap.clientWidth * 0.18, card.offsetWidth / 2 + 8));
      card.style.left = `${wrap.scrollLeft + Math.min(Math.max(localX, inset), wrap.clientWidth - inset)}px`;
    }
  };
  const update = (event) => {
    // The SVG viewport may contain letterboxing when CSS limits its height.
    // getScreenCTM includes preserveAspectRatio, CSS scaling, zoom and scrolling.
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const cursor = svg.createSVGPoint(); cursor.x = event.clientX; cursor.y = event.clientY;
    let local;
    try { local = cursor.matrixTransform(matrix.inverse()); } catch { return; }
    if (!Number.isFinite(local.x)) return;
    const rawX = Math.min(right, Math.max(left, local.x));
    const time=firstTime+(rawX-left)/(right-left)*(lastTime-firstTime);
    let index=dates.findIndex(t=>t>=time);if(index<0)index=points.length-1;
    if(index>0&&Math.abs(dates[index-1]-time)<Math.abs(dates[index]-time))index--;
    show(index, matrix);
  };
  svg.addEventListener("focus", () => show(selectedIndex, svg.getScreenCTM()));
  svg.addEventListener("blur", () => setVisible(false));
  svg.addEventListener("keydown", (event) => {
    let next = selectedIndex;
    switch (event.key) {
      case "ArrowLeft": next--; break;
      case "ArrowRight": next++; break;
      case "Home": next = 0; break;
      case "End": next = points.length - 1; break;
      case "Escape": setVisible(false); return;
      default: return;
    }
    event.preventDefault();
    show(Math.max(0, Math.min(next, points.length - 1)), svg.getScreenCTM());
  });
  wrap.addEventListener("scroll", () => setVisible(false), { passive: true });
  target.addEventListener("pointermove", update);
  target.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch") target.setPointerCapture(event.pointerId);
    update(event);
  });
  target.addEventListener("pointercancel", () => setVisible(false));
  target.addEventListener("pointerleave", () => setVisible(false));
}

function rebaseNavPoints(points, visible = { fund: true, benchmark: true }) {
  if (!points?.length) return [];
  const valid = (value) => isFiniteValue(value) && Number(value) > 0;
  const selected = points.filter(point => valid(point.fund));
  if (!selected.length) return [];
  const benchmarkStart = selected.find(point => valid(point.benchmark));
  const fundBase = Number(selected[0].fund), benchmarkBase = Number(benchmarkStart?.benchmark);
  return selected.map(point => ({ ...point, fund: Number(point.fund) / fundBase,
    benchmark: valid(point.benchmark) && benchmarkBase > 0 ? Number(point.benchmark) / benchmarkBase : null,
    fundBaseDate: selected[0].date, benchmarkBaseDate: benchmarkStart?.date || null }));
}

function renderDrawdownChart(points) {
  if (!points || points.length < 2) return '<p class="empty-copy">回撤序列不足。</p>';
  let peak = -Infinity;
  const series = points.map((point) => {
    peak = Math.max(peak, point.fund);
    return { date: point.date, value: point.fund / peak - 1 };
  });
  const width = 920;
  const height = 210;
  const margin = { top: 18, right: 24, bottom: 38, left: 58 };
  const min = Math.min(...series.map((item) => item.value), -0.000001);
  const x = (index) => margin.left + (index / (series.length - 1)) * (width - margin.left - margin.right);
  const y = (value) => margin.top + ((0 - value) / (0 - min)) * (height - margin.top - margin.bottom);
  const pointsString = series.map((item, index) => `${x(index).toFixed(1)},${y(item.value).toFixed(1)}`).join(" ");
  const ticks = [0, min / 2, min];
  return `
    <div class="nav-chart-wrap">
      <svg class="nav-chart drawdown-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="区间回撤走势">
        ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${navPercentLabel(tick, navPercentDigits(min / 4))}</text>`).join("")}
        <polyline points="${pointsString}" class="chart-line chart-line-drawdown"/>
        <text x="${margin.left}" y="${height - 10}" class="chart-axis-label">${series[0].date.slice(0, 7)}</text>
        <text x="${width - margin.right}" y="${height - 10}" class="chart-axis-label" text-anchor="end">${series.at(-1).date.slice(0, 7)}</text>
      </svg>
    </div>`;
}

const INDEX_COLORS = {
  fund: "#c9352b",
  "000300.SH": "#1565c0",
  "000905.SH": "#ef6c00",
  "000906.SH": "#6a1b9a",
  "399370.SZ": "#00897b",
  "399371.SZ": "#5d4037",
};

function renderMonthlyReturnHeatmap(items = [], navPoints = []) {
  // The table and annual NAV panel must share the same adjusted-NAV endpoints.
  if (navPoints.length) items = monthlyReturnsFromNav(navPoints);
  if (!items.length) return '<p class="empty-copy">月度收益数据不足。</p>';
  const years = [...new Set(items.map((item) => item.year))].sort((a, b) => b - a);
  const lookup = new Map(items.map((item) => [`${item.year}-${item.month}`, item]));
  const rows = years.map((year) => {
    const months = Array.from({ length: 12 }, (_, index) => lookup.get(`${year}-${index + 1}`));
    const values = months.map(item => item?.return);
    const available = values.filter(Number.isFinite);
    const annual = available.length ? available.reduce((value, item) => value * (1 + item), 1) - 1 : null;
    const yearPoints = navPoints.filter(point=>point.date.startsWith(String(year)));
    const prior = navPoints.filter(point=>point.date < `${year}-01-01`).at(-1);
    const stats = performanceStats(prior ? [prior,...yearPoints] : yearPoints);
    return [
      `<strong>${year}</strong>`,
      ...months.map((item) => Number.isFinite(item?.return)
        ? `<span class="${item.return >= 0 ? "value-positive" : "value-negative"}"${item.start ? ` title="${escapeHTML(item.start)} 至 ${escapeHTML(item.end)}${item.partial ? ' · 首个部分月' : item.crossMonth ? ' · 跨月区间' : ''}"` : ''}>${pct(item.return, 1, true)}${item.partial ? '<small>（部分月）</small>' : item.crossMonth ? `<small>（跨月区间：${escapeHTML(item.start)} 至 ${escapeHTML(item.end)}）</small>` : ''}</span>`
        : "—"),
      Number.isFinite(annual) ? `<strong class="${annual >= 0 ? "value-positive" : "value-negative"}">${pct(annual, 1, true)}</strong>` : "—",
      stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : "—",
      stats ? `${stats.drawdownStart.slice(5)} → ${stats.drawdownEnd.slice(5)}` : "—",
      stats ? (stats.recoveryDate ? `${stats.recoveryDate.slice(5)} / ${stats.recoveryDays}天` : "未修复") : "—",
    ];
  });
  const first = items.find(item => item.partial);
  const note = first ? `<p class="method-note">首个部分月：${escapeHTML(first.start)} 至 ${escapeHTML(first.end)}，按首个有效复权净值至当月最后可得净值计算${first.return === null ? '；仅一个有效净值日，暂无收益区间' : ''}。其后以最近一个有净值月份的末次净值为起点；整月缺失时不拆分收益，跨月区间在终点所在月份注明起止日，缺失月份保留空白。当年合计复合已取得的收益区间，不补前身净值。</p>` : '';
  return renderTable(["年度", "1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月", "合计", "最大回撤", "峰值→低点", "年内修复日/天数"], rows, "monthly-return-heatmap") + note;
}

function monthlyReturnsFromNav(navPoints = []) {
  return ReviewCore.monthlyReturns(navPoints);
}

function availableComparisonIndexes(analysis) {
  return Object.entries(analysis?.index_names || {}).filter(([key]) =>
    (analysis?.comparison_by_index?.[key] || analysis?.comparison_points || []).filter(point => isFiniteValue(point[key])).length >= 2);
}

function renderMultiIndexPlot(analysis, fundName, selectedKey) {
  const points = analysis?.comparison_by_index?.[selectedKey] || (analysis?.comparison_points || []).filter(point => isFiniteValue(point[selectedKey]));
  if (points.length < 2) return '<p class="empty-copy">多指数比较数据不足。</p>';
  const names = analysis.index_names || {};
  const selectedLabel = names[selectedKey];
  if (!selectedLabel) return '<p class="empty-copy">所选指数暂无可用行情。</p>';
  const series = [{ key: "fund", label: fundName }, { key: selectedKey, label: selectedLabel }];
  const width = 920;
  const height = 340;
  const margin = { top: 26, right: 24, bottom: 42, left: 58 };
  const axis = performanceNavAxis(points.map(point => ({ fund: point.fund, benchmark: point[selectedKey] })));
  const { min, max } = axis;
  const x = (index) => margin.left + (index / (points.length - 1)) * (width - margin.left - margin.right);
  const y = (value) => margin.top + ((max - value) / (max - min)) * (height - margin.top - margin.bottom);
  const ticks = axis.ticks;
  const dateIndexes = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];
  return `
    <p class="method-note">实际共同区间 ${escapeHTML(points[0].date)} — ${escapeHTML(points.at(-1).date)} · ${points.length} 个共同净值日；首日归一为1。</p><div class="mini-chart-legend">${series.map((item) => `<span style="--line-color:${INDEX_COLORS[item.key]}">${escapeHTML(item.label)}</span>`).join("")}</div>
    <div class="nav-chart-wrap multi-index-plot-wrap"><svg class="nav-chart multi-index-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHTML(fundName)}与${escapeHTML(selectedLabel)}可得区间归一化走势" data-min="${min}" data-max="${max}" data-labels="${escapeHTML(series.map((item) => item.label).join("|"))}">
      ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${tick.toFixed(axis.digits)}</text>`).join("")}
      ${dateIndexes.map((index) => `<text x="${x(index)}" y="${height - 13}" class="chart-axis-label" text-anchor="${index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}">${ReviewCore.dateLabel(points[index].date,(Date.parse(points.at(-1).date)-Date.parse(points[0].date))/86400000)}</text>`).join("")}
      ${series.map((item) => `<polyline points="${points.map((point, index) => `${x(index).toFixed(1)},${y(Number(point[item.key])).toFixed(1)}`).join(" ")}" class="chart-line" style="stroke:${INDEX_COLORS[item.key]};stroke-width:${item.key === "fund" ? 3.2 : 2}"/>`).join("")}
      ${points.map((point, index) => `<g class="multi-index-data" data-date="${escapeHTML(point.date)}" data-values="${series.map((item) => Number(point[item.key])).join("|")}" data-x="${x(index).toFixed(2)}"></g>`).join("")}
      <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${height - margin.bottom}" class="mini-line-crosshair" hidden/>
      ${series.map((item) => `<circle r="4" class="mini-line-hover-dot" style="stroke:${INDEX_COLORS[item.key]}" hidden/>`).join("")}
      <rect x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${height - margin.top - margin.bottom}" class="mini-line-hover-target"/>
    </svg><div class="mini-line-hover-card multi-index-hover-card" hidden></div></div>`;
}

function renderMultiIndexChart(analysis, fundName) {
  const indexes = availableComparisonIndexes(analysis);
  if (!indexes.length) return '<p class="empty-copy">多指数比较数据不足。</p>';
  const selectedKey = indexes.some(([key]) => key === "000906.SH") ? "000906.SH" : indexes[0][0];
  return `
    <div class="multi-index-chart-module">
      <div class="multi-index-chart-control">
        <label><span>对比指数</span><select class="multi-index-select">${indexes.map(([key, label]) => `<option value="${escapeHTML(key)}" ${key === selectedKey ? "selected" : ""}>${escapeHTML(label)} · ${escapeHTML(key)}</option>`).join("")}</select></label>
        <small>仅展示本地已有连续行情的指数；曲线共同起点归一化为1。</small>
      </div>
      <div class="multi-index-chart-output">${renderMultiIndexPlot(analysis, fundName, selectedKey)}</div>
    </div>`;
}

function renderBarList(entries, total = 1) {
  if (!entries.length) return '<p class="empty-copy">暂无数据。</p>';
  const max = Math.max(...entries.map(([, value]) => Number(value)), Number(total) || 1);
  return `<div class="bar-list">${entries.map(([label, value]) => `
    <div class="bar-row">
      <div><span>${escapeHTML(label)}</span><strong>${pct(value, 1)}</strong></div>
      <div class="bar-track"><span style="width:${Math.min((Number(value) / max) * 100, 100).toFixed(1)}%"></span></div>
    </div>`).join("")}</div>`;
}

function miniLineValue(value, format = "percent") {
  if (!isFiniteValue(value)) return "—";
  if (format === "number") return num(value, 2);
  if (format === "years") return `${num(value, 2)}年`;
  if (format === "multiple") return `${num(value, 2)}倍`;
  if (format === "percent-point") return `${num(value, 2)}%`;
  return pct(value, 2);
}

function miniLineHoverPoint(data, x, snapIndexes = [], radius = 6) {
  const nearest = rows => rows.reduce((best, point) => !best || Math.abs(point.x-x)<Math.abs(best.x-x) ? point : best, null);
  const anchors = data.filter(point => snapIndexes.some(i=>Number.isFinite(point.values[i])) && Math.abs(point.x-x)<=radius);
  return nearest(anchors) || nearest(data);
}

function renderMiniLineChart(series, lines, ariaLabel, timeAxis = false, navDisplay = false) {
  if (!series || series.length < 2) return '<p class="empty-copy">趋势数据不足。</p>';
  const width = 900;
  const height = 250;
  const margin = { top: 24, right: 24, bottom: 42, left: 72 };
  const values = series.flatMap((item) => lines.map((line) => isFiniteValue(item[line.key]) ? Number(item[line.key]) : NaN).filter(Number.isFinite));
  const axis = navDisplay ? performanceNavAxis(values.map(fund => ({ fund }))) : ReviewCore.scale(values);
  const {min, max, ticks: axisTicks} = axis;
  const times = series.map(item => Date.parse(item.report_date));
  const x = (index) => margin.left + (timeAxis && times.at(-1) > times[0]
    ? (times[index] - times[0]) / (times.at(-1) - times[0]) : index / (series.length - 1)) * (width - margin.left - margin.right);
  const y = (value) => margin.top + ((max - value) / (navDisplay ? max - min : Math.max(max - min, 0.01))) * (height - margin.top - margin.bottom);
  const ticks = [...axisTicks].reverse();
  const dateIndexes = timeAxis ? [...new Set(Array.from({length:7},(_,i)=>{
    const target=times[0]+(times.at(-1)-times[0])*i/6;
    return times.reduce((best,value,index)=>Math.abs(value-target)<Math.abs(times[best]-target)?index:best,0);
  }))] : chartTickIndexes(series.length, 7);
  // Keep axis labels at CSS-pixel size while the data layer follows its container.
  const scalable = !navDisplay;
  const plotWidth = width - margin.left - margin.right;
  const inner = `x="${margin.left}" width="calc(100% - ${margin.left + margin.right}px)" height="${height}"`;
  const formats = lines.map((line) => line.format || "percent");
  return `
    <div class="mini-chart-legend">${lines.map((line) => `<span style="--line-color:${line.color}">${escapeHTML(line.label)}</span>`).join("")}</div>
    <div class="nav-chart-wrap mini-line-chart-wrap"><svg class="nav-chart mini-line-chart" ${scalable ? `data-fluid-mini width="100%" height="${height}"` : `viewBox="0 0 ${width} ${height}"`} role="img" tabindex="0" aria-label="${escapeHTML(ariaLabel)}，左右方向键查看观察日" data-nav-display="${navDisplay}" data-min="${min}" data-max="${max}" data-labels="${escapeHTML(lines.map((line) => line.label).join("|"))}" data-snap-lines="${lines.flatMap((line,index)=>line.snap?[index]:[]).join("|")}">
      ${scalable ? `<svg ${inner} viewBox="${margin.left} 0 ${plotWidth} ${height}" preserveAspectRatio="none" overflow="visible" data-mini-plot>` : ''}
      ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/>`).join("")}
      ${lines.map((line) => {
        const points=series.map((item,index)=>[index,isFiniteValue(item[line.key])?Number(item[line.key]):NaN]).filter(([,value])=>Number.isFinite(value));
        if (line.points) return points.map(([index,value])=>`<circle cx="${x(index).toFixed(1)}" cy="${y(value).toFixed(1)}" r="4" fill="${line.hollow?'white':line.color}" stroke="${line.color}" stroke-width="2"><title>${escapeHTML(series[index].report_date)} · ${escapeHTML(line.label)}：${miniLineValue(value,line.format)}</title></circle>`).join('');
        const segments=[]; let segment=[];
        series.forEach((item,index)=>{if(isFiniteValue(item[line.key])) segment.push([index,Number(item[line.key])]); else if(line.skipMissingFlag && item[line.skipMissingFlag]) return; else if(segment.length){segments.push(segment);segment=[];}});
        if(segment.length) segments.push(segment);
        return segments.map(part=>`<polyline points="${part.map(([index,value])=>`${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')}" class="chart-line" style="stroke:${line.color};stroke-width:${line.width||2.5}"/>`).join('');
      }).join('')}

      ${navDisplay ? `<metadata data-mini-samples>${JSON.stringify(series.map((item,index)=>[
        item.report_date,Number(x(index).toFixed(2)),lines.map(line=>isFiniteValue(item[line.hoverKey])?Number(item[line.hoverKey]):isFiniteValue(item[line.key])?Number(item[line.key]):null),item.hover_note||''
      ])).replace(/</g,'\\u003c').replace(/&/g,'\\u0026')}</metadata>` : series.map((item, index) => `<g class="mini-line-data" data-date="${escapeHTML(item.report_date)}" data-values="${lines.map((line) => isFiniteValue(item[line.hoverKey]) ? Number(item[line.hoverKey]) : isFiniteValue(item[line.key]) ? Number(item[line.key]) : "NaN").join("|")}" data-note="${escapeHTML(item.hover_note || "")}" data-x="${x(index).toFixed(2)}"></g>`).join("")}
      <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${height - margin.bottom}" class="mini-line-crosshair" hidden/>
      ${lines.map((line) => `<circle r="4" class="mini-line-hover-dot" style="stroke:${line.color};${line.points&&!line.hollow?`fill:${line.color}`:""}" hidden/>`).join("")}
      <rect x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${height - margin.top - margin.bottom}" class="mini-line-hover-target"/>
      ${scalable ? '</svg>' : ''}
      ${ticks.map(tick => `<text x="${margin.left - 9}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${navDisplay ? (formats[0] === 'number' ? tick.toFixed(axis.digits) : navPercentLabel(tick, navPercentDigits(axis.step))) : miniLineValue(tick, formats[0])}</text>`).join('')}
      ${scalable ? `<svg ${inner} class="mini-date-labels">` : ''}
      ${dateIndexes.map((index, i) => `<text x="${scalable ? 100*(x(index)-margin.left)/plotWidth+'%' : x(index)}" y="${height-13}" class="chart-axis-label chart-axis-date${i===Math.floor(dateIndexes.length/2)?' mini-date-mid':''}" text-anchor="${index===0?'start':index===series.length-1?'end':'middle'}">${escapeHTML(series[index].report_date.slice(0,7))}</text>`).join('')}
      ${scalable ? '</svg>' : ''}
    </svg><div class="mini-line-hover-card" data-formats="${escapeHTML(formats.join("|"))}" hidden></div></div>`;
}

function bindMiniLineCharts() {
  document.querySelectorAll(".mini-line-chart-wrap").forEach((wrap) => {
    if (wrap.dataset.hoverBound === "true") return;
    const svg = wrap.querySelector(".mini-line-chart");
    const target = svg?.querySelector(".mini-line-hover-target");
    const crosshair = svg?.querySelector(".mini-line-crosshair");
    const dots = [...(svg?.querySelectorAll(".mini-line-hover-dot") || [])];
    const card = wrap.querySelector(".mini-line-hover-card");
    const packed=svg?.querySelector('[data-mini-samples]')?.textContent;
    const data = packed ? JSON.parse(packed).map(([date,x,values,note])=>({date,x,values:values.map(v=>v===null?NaN:v),note})) : [...(svg?.querySelectorAll(".mini-line-data") || [])].map((item) => ({
      date: item.dataset.date,
      values: item.dataset.values.split("|").map(Number),
      x: Number(item.dataset.x),
      note: item.dataset.note || "",
    }));
    if (!svg || !target || !crosshair || !card || data.length < 2) return;
    const width = 900;
    const height = 250;
    const margin = { top: 24, right: 24, bottom: 42, left: 72 };
    const min = Number(svg.dataset.min);
    const max = Number(svg.dataset.max);
    const labels = (svg.dataset.labels || "").split("|");
    const formats = (card.dataset.formats || "").split("|");
    const navDisplay = svg.dataset.navDisplay === "true";
    const snapIndexes = (svg.dataset.snapLines || "").split("|").filter(Boolean).map(Number);
    const y = (value) => margin.top + ((max - value) / (navDisplay ? max - min : Math.max(max - min, 0.01))) * (height - margin.top - margin.bottom);
    const setVisible = (visible) => {
      [crosshair, card, ...dots].forEach((item) => {
        if (visible) item.removeAttribute("hidden");
        else item.setAttribute("hidden", "");
      });
    };
    let selected=data.length-1;
    const show = (point, matrix) => {
      selected=data.indexOf(point);
      crosshair.setAttribute("x1", point.x);
      crosshair.setAttribute("x2", point.x);
      dots.forEach((dot, lineIndex) => {
        dot.setAttribute("cx", point.x);
        if(Number.isFinite(point.values[lineIndex]))dot.setAttribute("cy", y(point.values[lineIndex]));
      });
      card.innerHTML = `<strong>${escapeHTML(point.date)}</strong>${point.values.map((value, lineIndex) => `<span>${escapeHTML(labels[lineIndex] || `序列${lineIndex + 1}`)}：${miniLineValue(value, formats[lineIndex])}</span>`).join("")}${point.note?`<small>${escapeHTML(point.note)}</small>`:""}`;
      setVisible(true);
      if (matrix) {
        const anchor = svg.createSVGPoint(); anchor.x = point.x; anchor.y = margin.top;
        const box = wrap.getBoundingClientRect();
        if (box.width > 0) {
          const px = (anchor.matrixTransform(matrix).x - box.left) * wrap.offsetWidth / box.width - wrap.clientLeft;
          const inset = Math.min(wrap.clientWidth / 2, Math.max(wrap.clientWidth * .18, card.offsetWidth / 2 + 8));
          card.style.left = `${wrap.scrollLeft + Math.max(inset, Math.min(wrap.clientWidth - inset, px))}px`;
        }
      } else card.style.left = `${Math.min(Math.max(point.x / width * 100, 16), 84)}%`;
      dots.forEach((dot,i)=>{if(!Number.isFinite(point.values[i]))dot.setAttribute('hidden','');});
    };
    const update = (event) => {
      const bounds = svg.getBoundingClientRect();
      let localX = (event.clientX - bounds.left) / bounds.width * width;
      const matrix = (svg.querySelector("[data-mini-plot]") || svg).getScreenCTM?.();
      if (matrix) {
        const cursor = svg.createSVGPoint(); cursor.x = event.clientX; cursor.y = event.clientY;
        try { localX = cursor.matrixTransform(matrix.inverse()).x; } catch { return; }
      } else if (navDisplay) return;
      const rawX = Math.min(width - margin.right, Math.max(margin.left, localX));
      show(miniLineHoverPoint(data, rawX, snapIndexes, matrix?.a ? 6 / Math.abs(matrix.a) : 6),matrix);
    };
    svg.addEventListener?.('keydown',event=>{
      if(event.key==='Escape'){ setVisible(false); return; }
      if(!['Home','End','ArrowLeft','ArrowRight'].includes(event.key))return;
      event.preventDefault();
      const index=event.key==='Home'?0:event.key==='End'?data.length-1:Math.max(0,Math.min(data.length-1,selected+(event.key==='ArrowLeft'?-1:1)));
      const matrix=(svg.querySelector('[data-mini-plot]') || svg).getScreenCTM?.();
      show(data[index],matrix);
    });
    svg.addEventListener?.('blur',()=>setVisible(false));
    if (navDisplay) wrap.addEventListener("scroll", () => setVisible(false), { passive: true });
    target.addEventListener("pointermove", update);
    target.addEventListener("pointerdown", update);
    target.addEventListener("pointerleave", () => setVisible(false));
    wrap.dataset.hoverBound = "true";
  });
}

function bindMultiIndexPlotHover(root = document) {
  root.querySelectorAll(".multi-index-plot-wrap").forEach((wrap) => {
    const svg = wrap.querySelector(".multi-index-chart");
    const target = svg?.querySelector(".mini-line-hover-target");
    const crosshair = svg?.querySelector(".mini-line-crosshair");
    const dots = [...(svg?.querySelectorAll(".mini-line-hover-dot") || [])];
    const card = wrap.querySelector(".multi-index-hover-card");
    const data = [...(svg?.querySelectorAll(".multi-index-data") || [])].map((item) => ({
      date: item.dataset.date,
      values: item.dataset.values.split("|").map(Number),
      x: Number(item.dataset.x),
    }));
    if (!svg || !target || !crosshair || !card || data.length < 2) return;
    const width = 920;
    const height = 340;
    const margin = { top: 26, right: 24, bottom: 42, left: 58 };
    const min = Number(svg.dataset.min);
    const max = Number(svg.dataset.max);
    const labels = (svg.dataset.labels || "").split("|");
    const y = (value) => margin.top + ((max - value) / (max - min)) * (height - margin.top - margin.bottom);
    const setVisible = (visible) => [crosshair, card, ...dots].forEach((item) => {
      if (visible) item.removeAttribute("hidden");
      else item.setAttribute("hidden", "");
    });
    const update = (event) => {
      const matrix = svg.getScreenCTM(); if (!matrix) return;
      const cursor = svg.createSVGPoint(); cursor.x = event.clientX; cursor.y = event.clientY;
      let local; try { local = cursor.matrixTransform(matrix.inverse()); } catch { return; }
      const rawX = Math.min(width - margin.right, Math.max(margin.left, local.x));
      const index = Math.max(0, Math.min(data.length - 1, Math.round((rawX - margin.left) / (width - margin.left - margin.right) * (data.length - 1))));
      const point = data[index];
      crosshair.setAttribute("x1", point.x);
      crosshair.setAttribute("x2", point.x);
      dots.forEach((dot, lineIndex) => {
        const value = point.values[lineIndex];
        if (Number.isFinite(value)) {
          dot.setAttribute("cx", point.x);
          dot.setAttribute("cy", y(value));
          dot.removeAttribute("hidden");
        } else {
          dot.setAttribute("hidden", "");
        }
      });
      card.innerHTML = `<strong>${escapeHTML(point.date)}</strong>${point.values.map((value, lineIndex) => Number.isFinite(value) ? `<span>${escapeHTML(labels[lineIndex] || `序列${lineIndex + 1}`)}：${num(value, 3)}</span>` : "").join("")}`;
      const anchor = svg.createSVGPoint(); anchor.x = point.x; anchor.y = margin.top;
      const bounds = wrap.getBoundingClientRect();
      if (bounds.width > 0) {
        const localX = (anchor.matrixTransform(matrix).x - bounds.left) * wrap.offsetWidth / bounds.width - wrap.clientLeft;
        const inset = Math.min(wrap.clientWidth / 2, Math.max(wrap.clientWidth * .18, card.offsetWidth / 2 + 8));
        card.style.left = `${wrap.scrollLeft + Math.max(inset, Math.min(wrap.clientWidth - inset, localX))}px`;
      }
      crosshair.removeAttribute("hidden");
      card.removeAttribute("hidden");
    };
    wrap.addEventListener("scroll", () => setVisible(false), { passive: true });
    target.addEventListener("pointermove", update);
    target.addEventListener("pointerdown", update);
    target.addEventListener("pointerleave", () => setVisible(false));
  });
}

function bindMultiIndexChart(analysis, fundName, root = document) {
  root.querySelectorAll(".multi-index-chart-module").forEach((module) => {
    const select = module.querySelector(".multi-index-select");
    const output = module.querySelector(".multi-index-chart-output");
    if (!select || !output) return;
    const draw = () => {
      output.innerHTML = renderMultiIndexPlot(analysis, fundName, select.value);
      bindMultiIndexPlotHover(output);
    };
    select.addEventListener("change", draw);
    bindMultiIndexPlotHover(output);
  });
}

function renderQuarterlyUpdate(update) {
  if (!update) return "";
  const changeClass = (value) => value > 0 ? "value-positive" : value < 0 ? "value-negative" : "";
  return `
    <article class="quarterly-update-card">
      <div class="quarterly-update-heading"><div><span>LATEST QUARTER</span><h3>${escapeHTML(update.from_date)} → ${escapeHTML(update.to_date)}</h3></div><small>公告：${escapeHTML(update.announcement_date)}</small></div>
      <p>${escapeHTML(update.summary)}</p>
      <div class="quarterly-change-grid">
        <div><span>股票仓位</span><strong class="${changeClass(update.stock_allocation.change)}">${pct(update.stock_allocation.previous, 1)} → ${pct(update.stock_allocation.latest, 1)}</strong><small>${percentagePoints(update.stock_allocation.change, 2)}</small></div>
        <div><span>前十大集中度</span><strong class="${changeClass(update.top10_concentration.change)}">${pct(update.top10_concentration.previous, 1)} → ${pct(update.top10_concentration.latest, 1)}</strong><small>${percentagePoints(update.top10_concentration.change, 2)}</small></div>
        <div><span>净资产变化</span><strong class="${changeClass(update.net_asset.change)}">${money(update.net_asset.latest)}</strong><small>${pct(update.net_asset.change, 1, true)}</small></div>
        <div><span>核心名单重合</span><strong>${pct(update.jaccard, 1)}</strong><small>新进${update.entered.length}只 / 退出${update.exited.length}只</small></div>
      </div>
      <div class="holding-change-pills"><div><span>新进</span>${update.entered.length ? update.entered.map((name) => `<b>${escapeHTML(name)}</b>`).join("") : "<em>无</em>"}</div><div><span>退出</span>${update.exited.length ? update.exited.map((name) => `<b>${escapeHTML(name)}</b>`).join("") : "<em>无</em>"}</div></div>
    </article>`;
}

function renderRecentResearchUpdate(update) {
  if (!update?.items?.length) return "";
  return `
    <article class="subpanel recent-research-update">
      <div class="subpanel-heading"><div><h3>${escapeHTML(update.title)}</h3><span>截至${escapeHTML(update.as_of)} · 月度表现、风格相关性、大小盘与核心估值</span></div></div>
      <div class="recent-update-grid">${update.items.map((item) => `
        <div class="recent-update-item">
          <span>${escapeHTML(item.dimension)}</span>
          <h4>${escapeHTML(item.title)}</h4>
          <p>${escapeHTML(item.summary)}</p>
        </div>`).join("")}</div>
      <p class="method-note">${escapeHTML(update.note)}</p>
    </article>`;
}

function renderManagerProfile(profile) {
  if (!profile) return "";
  const tagBlock = (label, tags, className) => `<div><span>${label}</span><p>${tags.map((tag) => `<b class="profile-tag ${className}">${escapeHTML(tag)}</b>`).join("")}</p></div>`;
  return `
    <article class="subpanel manager-profile-panel">
      <div class="subpanel-heading"><h3>动态经理画像</h3><span>截至${escapeHTML(profile.as_of)}，稳定特征与阶段变化分开展示</span></div>
      <div class="profile-tag-groups">${tagBlock("稳定标签", profile.stable_tags, "stable")}${tagBlock("本期标签", profile.current_tags, "current")}${tagBlock("风险标签", profile.risk_tags, "risk")}</div>
      <div class="profile-copy-grid"><div><span>长期方法</span><p>${escapeHTML(profile.long_term)}</p></div><div><span>本期变化</span><p>${escapeHTML(profile.current)}</p></div><div><span>主要风险</span><p>${escapeHTML(profile.risk)}</p></div></div>
    </article>`;
}

function renderTagHistory(history) {
  if (!history?.length) return "";
  return `<article class="subpanel"><div class="subpanel-heading"><h3>标签演化</h3><span>标签来自季度持仓与仓位变化，不是固定评级</span></div><div class="tag-history">${history.map((item) => `<div><time>${escapeHTML(item.report_date)}</time><strong>${escapeHTML(item.tag)}</strong><p>${escapeHTML(item.reason)}</p></div>`).join("")}</div></article>`;
}

function renderConsistencyTimeline(timeline) {
  if (!timeline?.length) return '<p class="empty-copy">暂无可结构化的披露时间线。</p>';
  return `<div class="consistency-timeline">${timeline.slice().reverse().map((period, index) => `
    <article class="consistency-period${index === 0 ? " latest" : ""}">
      <div class="consistency-period-head"><span>${escapeHTML(period.period)}</span><small>公告：${escapeHTML(period.announcement_date)}</small></div>
      <p class="consistency-summary">${escapeHTML(period.summary)}</p>
      ${period.items.length ? `<div class="consistency-evidence-list">${period.items.map((item) => `<div><b>${escapeHTML(item.action_tag)}</b><strong>${escapeHTML(item.statement)}</strong><p>${escapeHTML(item.evidence)}</p><em>${escapeHTML(item.judgement)}</em></div>`).join("")}</div>` : '<p class="period-empty">该期原文已收录，暂无单独结构化核验项。</p>'}
    </article>`).join("")}</div>`;
}

function renderHoldingHeatmap(history) {
  if (!history?.length) return '<p class="empty-copy">暂无历史持仓数据。</p>';
  const stockMap = new Map();
  history.forEach((period) => period.holdings.forEach((holding) => {
    const current = stockMap.get(holding.code) || { code: holding.code, name: holding.name, max: 0, count: 0 };
    current.max = Math.max(current.max, holding.weight);
    current.count += 1;
    stockMap.set(holding.code, current);
  }));
  const stocks = [...stockMap.values()].sort((a, b) => b.count - a.count || b.max - a.max).slice(0, 14);
  const weightAt = (period, code) => period.holdings.find((holding) => holding.code === code)?.weight || 0;
  const rows = stocks.map((stock) => [
    `<strong>${escapeHTML(stock.name)}</strong><small class="heatmap-code">${escapeHTML(stock.code)}</small>`,
    ...history.map((period) => {
      const weight = weightAt(period, stock.code);
      const intensity = Math.min(weight / Math.max(stock.max, 0.001), 1);
      return weight ? `<span class="heat-cell" style="--heat:${(0.12 + intensity * 0.72).toFixed(2)}">${pct(weight, 1)}</span>` : '<span class="heat-cell empty">—</span>';
    }),
  ]);
  return renderTable(["核心持仓", ...history.map((item) => item.report_date.slice(0, 7))], rows, "holding-heatmap-wrap");
}

function panel(id, content, active = false) {
  return `<section class="fund-tab-panel${active ? " active" : ""}" id="panel-${id}" data-panel="${id}" role="tabpanel" ${active ? "" : "hidden"}>${content}</section>`;
}

function renderOverview(fund, analysis, data) {
  const managers = analysis.current_managers || [];
  const shareClass = analysis.share_classes;
  const managerRows = managers.map((manager) => [
    `<strong>${escapeHTML(manager.name)}</strong>`,
    escapeHTML(manager.start_date),
    `<span class="value-positive">${pct(manager.return_since_start, 1, true)}</span>`,
    pct(manager.max_drawdown_since_start, 2, false, {preserveSmall:true}),
  ]);
  return `
    <div class="panel-intro"><div><p class="eyebrow">RESEARCH OVERVIEW</p><h2>研究结论与关键事实</h2></div><p>先呈现结论，再用后续板块逐项核验业绩、持仓行为和披露信息。</p></div>
    ${renderQuarterlyUpdate(analysis.quarterly_update)}
    ${renderRecentResearchUpdate(analysis.recent_research_update)}
    <div class="conclusion-grid">
      <article class="conclusion-card conclusion-primary"><span>当前画像</span><h3>${escapeHTML(fund.summary)}</h3><p>${escapeHTML(fund.note)}</p></article>
      <article class="conclusion-card"><span>后续观察</span><p>${escapeHTML(fund.watch)}</p></article>
    </div>
    <div class="overview-split">
      <article class="subpanel"><h3>主要发现</h3><ol class="page-finding-list">${fund.findings.map((finding) => `<li>${escapeHTML(finding)}</li>`).join("")}</ol></article>
      <article class="subpanel"><h3>份额与基本信息</h3>
        <div class="class-code-row"><span class="class-code active">A ${escapeHTML(shareClass?.a_code || fund.code)}</span>${shareClass?.c_code ? `<span class="class-code">C ${escapeHTML(shareClass.c_code)}</span>` : '<span class="class-code muted">暂无对应C类</span>'}</div>
        <dl class="fact-list">
          <div><dt>最新净资产</dt><dd>${money(analysis.latest_net_asset)}</dd></div>
          <div><dt>最新持仓报告期</dt><dd>${escapeHTML(analysis.latest_top10.report_date)}</dd></div>
          <div><dt>持仓公告日</dt><dd>${escapeHTML(analysis.latest_top10.announcement_date)}</dd></div>
          <div><dt>净值截止日</dt><dd>${escapeHTML(data.navAsOf)}</dd></div>
        </dl>
        ${shareClass ? `<div class="ac-summary"><strong>A/C年化差：${pct(shareClass.annualized_gap, 2)}</strong><p>C类销售服务费率：${pct(shareClass.c_sales_service_rate, 2)}/年；比较期${escapeHTML(shareClass.start_date)}至${escapeHTML(shareClass.end_date)}。</p></div>` : ""}
      </article>
    </div>
    <article class="subpanel"><div class="subpanel-heading"><h3>现任基金经理</h3><span>任职收益不能与五年全周期业绩混同</span></div>${renderTable(["经理", "任职起点", "任职以来收益", "任职以来最大回撤"], managerRows)}</article>
    ${renderManagerProfile(analysis.manager_profile)}
    ${renderTagHistory(analysis.tag_history)}`;
}

function renderPerformance(fund, analysis, detailData) {
  const p = analysis.performance;
  const benchmark = detailData.benchmark;
  const managerStart = currentManagerTenureStart(analysis.current_managers);
  const comparisonNote = benchmark.starts_at_inception
    ? `基金与中证800自成立日 ${benchmark.fund_inception_date} 起同时归一化为1.00。`
    : `基金成立于 ${benchmark.fund_inception_date}；中证800历史始于 ${benchmark.comparison_start_date}，双方自首个共同可比日归一化为1.00。`;
  const contractBenchmark = benchmark.contract_text
    ? `${benchmark.contract_text}${benchmark.contract_code ? `（${benchmark.contract_code}）` : ""}`
    : "现有基金描述与Choice字段未记录合同业绩比较基准";
  const nav = detailData.fund_nav || detailData.nav || [];
  const comparisonNav = detailData.nav || [];
  const latestDate = new Date(nav.at(-1)?.date);
  const periodStart = (months) => {
    const date = new Date(latestDate);
    return FundResearch.monthStart(date.toISOString().slice(0, 10), months);
  };
  const statsRow = (label, stats) => [
    escapeHTML(label),
    stats ? `<strong class="${stats.cumulative >= 0 ? "value-positive" : "value-negative"}">${pct(stats.cumulative, 1, true)}</strong>` : "—",
    stats ? pct(stats.annualizedReturn, 1, true) : "—",
    stats ? pct(stats.volatility, 1) : "—",
    stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : "—",
    stats ? num(stats.sharpe, 2) : "—",
    stats ? num(stats.calmar, 2) : "—",
  ];
  const horizons = [["近1月", 1], ["近3月", 3], ["近6月", 6], ["今年以来", "ytd"], ["近1年", 12], ["近3年", 36], ["近5年", 60], ["可得历史", "all"]];
  const horizonRows = horizons.map(([label, range]) => {
    const start = range === "all" ? null : range === "ytd" ? `${latestDate.getFullYear()}-01-01` : periodStart(range);
    return statsRow(label, performanceStats(start ? nav.filter((point) => point.date >= start) : nav));
  });
  const years = [...new Set(nav.map((point) => point.date.slice(0, 4)))].sort((a, b) => b - a);
  const calendarRows = years.map((year) => statsRow(year, performanceStats(nav.filter((point) => point.date.startsWith(year)))));
  const scenarioLabels = { market_up: "中证800上涨的月份", market_down: "中证800下跌的月份", stress_quartile: "中证800表现最差的25%月份" };
  const scenarioRows = Object.entries(analysis.scenarios || {}).map(([key, item]) => [escapeHTML(scenarioLabels[key] || key), `${item.months}个月`, pct(item.fund_average_return, 2, true), pct(item.benchmark_average_return, 2, true), pct(item.excess_win_rate, 1)]);
  return `
    <div class="panel-intro"><div><p class="eyebrow">PERFORMANCE & DRAWDOWN</p><h2>业绩、超额与回撤</h2></div><div class="chart-controls" aria-label="净值区间"><button data-nav-range="ytd">今年以来</button><button data-nav-range="12">1年</button><button data-nav-range="36">3年</button><button data-nav-range="60">5年</button>${managerStart ? `<button data-nav-range="manager" data-range-start="${escapeHTML(managerStart)}" title="现任团队自${escapeHTML(managerStart)}形成">现任经理</button>` : ""}<button data-nav-range="all" class="active">可得历史</button></div></div>
    <div class="research-metric-grid metric-four" id="performance-range-metrics" aria-live="polite">${renderPerformanceMetricCards("all", nav, true, comparisonNav)}</div>
    <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>日频归一化净值与区间回撤</h3><span>${escapeHTML(comparisonNote)}</span></div><div id="nav-chart-output"></div><p class="method-note">上下图共用日期。切换区间后，净值按可用起点归一化，回撤也从区间起点重新计算。合同业绩比较基准：${escapeHTML(contractBenchmark)}；图中用中证800作为统一研究基准。</p></article>
    <div class="performance-table-stack">
      <article class="subpanel performance-table-panel"><h3>分期限风险收益</h3>${renderTable(["区间", "累计收益", "年化收益", "年化波动", "最大回撤", "Sharpe", "Calmar"], horizonRows)}</article>
      <article class="subpanel performance-table-panel"><h3>全部自然年度风险收益</h3>${renderTable(["年度", "年度收益", "年化收益", "年化波动", "最大回撤", "Sharpe", "Calmar"], calendarRows)}</article>
    </div>
    <p class="method-note">Sharpe按无风险利率0计算；Calmar＝年化收益/最大回撤绝对值。短于一年的年化指标仅用于统一比较。</p>
    <article class="subpanel"><div class="subpanel-heading"><h3>月度收益、年度回撤与修复</h3><span>红色为上涨、绿色为下跌；当年合计按已有月份复合</span></div>${renderMonthlyReturnHeatmap(analysis.multi_index_analysis?.monthly_returns, nav)}</article>
    <article class="subpanel"><div class="subpanel-heading"><h3>与中证800相比的收益和风险</h3><span>近5年月度数据 · 统一与中证800比较</span></div><section class="research-metric-grid metric-six">${metric("收益差波动（年化）", pct(p.tracking_error, 1), "跟踪误差：基金与指数月收益差的波动")}${metric("跑赢指数的月份占比", pct(p.monthly_excess_win_rate, 1), "基金月收益高于中证800的月份")}${metric("指数上涨时的收益比", pct(p.up_capture, 1), "基金月均收益 ÷ 指数月均收益")}${metric("指数下跌时的收益比", pct(p.down_capture, 1), "基金月均收益 ÷ 指数月均收益")}${metric("亏损月份波动（年化）", pct(p.downside_volatility, 1), "只看基金月收益为负的月份")}${metric("索提诺比率（Sortino）", num(p.sortino_zero_rf, 2), "无风险利率0；收益相对亏损波动的表现")}</section>${scenarioRows.length ? renderTable(["市场情况", "月份数", "基金月均收益", "中证800月均收益", "跑赢指数的月份占比"], scenarioRows) : '<p class="empty-copy">可比较的月份不足，暂不展示。</p>'}<p class="method-note">这里统一与中证800比较，基金合同约定的业绩比较基准见上方。收益比按指数上涨或下跌的月份分别计算：100%表示与指数的平均月收益相同，大于100%表示涨得更多或跌得更多。</p></article>`;
}

function renderConsistency(code, analysis, allData) {
  const evidence = allData.consistencyEvidence.filter((item) => item.fund_code === code);
  const evidenceRows = evidence.map((item) => [escapeHTML(item.statement), escapeHTML(item.evidence), `<strong>${escapeHTML(item.judgement)}</strong>`]);
  const comments = (analysis.latest_comments || []).map((item) => `
    <article class="commentary-card">
      <div><span>${escapeHTML(item.start_date)} — ${escapeHTML(item.end_date)}</span><small>公告：${escapeHTML(item.announcement_date)}</small></div>
      <p>${escapeHTML(item.text.length > 700 ? `${item.text.slice(0, 700)}…` : item.text)}</p>
    </article>`).join("");
  return `
    <div class="panel-intro"><div><p class="eyebrow">WORDS × ACTIONS</p><h2>基金经理言行一致性</h2></div><p>将定期报告中的可验证陈述，与仓位、完整持仓和前十大变化逐项对照。</p></div>
    <article class="subpanel"><div class="subpanel-heading"><h3>按披露期查看言行证据</h3><span>最新一期在前；结论随新报告滚动更新</span></div>${renderConsistencyTimeline(analysis.consistency_timeline)}</article>
    <details class="subpanel evidence-details"><summary>展开全部结构化证据（${evidenceRows.length}条）</summary>${evidenceRows.length ? renderTable(["经理陈述", "数据证据", "研究判断"], evidenceRows) : '<p class="empty-copy">当前披露文本中暂无可稳定量化核验的陈述。</p>'}</details>
    <article class="subpanel"><div class="subpanel-heading"><h3>最新定期报告原文摘录</h3><span>仅截取与投资方法、仓位及调仓相关的披露</span></div><div class="commentary-list">${comments || '<p class="empty-copy">暂无报告摘录。</p>'}</div></article>
    <p class="method-note">言行一致只表示披露陈述与可观察行为相符，不等同于未来业绩承诺，也不构成主观诚信评价。</p>`;
}

// Display one identified version per report; retain source versions untouched.
function displayAssetHistory(history = []) {
  return FundResearch.selectReportVersions(history);
}

function percentagePoints(value, digits = 2) {
  return isFiniteValue(value) ? `${value > 0 ? '+' : ''}${num(Number(value) * 100, digits)}个百分点` : '—（未可比）';
}

function disclosedNameSummary(items = [], limit = 5) {
  return escapeHTML(items.slice(0,limit).map(item=>item.name).join('、') || '—') + (items.length > limit ? `等${items.length}只` : '');
}

function disclosedIndustryWeight(period, dimension, name) {
  const values = period?.weights?.[dimension];
  return values && Object.prototype.hasOwnProperty.call(values, name) && isFiniteValue(values[name]) ? Number(values[name]) : null;
}

function convertibleWeightDate(item, history = []) {
  if (item.holdings_report_date) return item.holdings_report_date;
  const matches=history.filter(p=>(p.holdings||[]).some(h=>h.code===item.code && isFiniteValue(h.weight) && h.weight===item.weight && isFiniteValue(h.market_value) && h.market_value===item.market_value && h.quantity===item.quantity));
  return matches.length===1 ? matches[0].report_date : null;
}

function normalizedAssetAllocation(item) {
  const field=key=>isFiniteValue(item[key])?Number(item[key]):null;
  const result={report_date:item.report_date,stock:field('stock_to_nav'),bond:field('bond_to_nav'),cash:field('cash_to_nav'),fund:isFiniteValue(item.fund_to_nav??item.fund)?Number(item.fund_to_nav??item.fund):null,repo:field('buyback_sale_to_nav'),other:field('other_to_nav'),leverage:field('leverage'),version_count:item.version_count,version_source:item.version_source,selected_version:item.selected_version};
  const known=['stock','bond','cash','fund','repo','other'].map(key=>result[key]).filter(Number.isFinite);
  result.total=known.length?known.reduce((a,b)=>a+b,0):null;
  result.undisclosed=null;
  return result;
}

const assetAllocationLayers = [
  {key:"stock", label:"股票"}, {key:"bond", label:"债券"}, {key:"fund", label:"基金投资"},
  {key:"cash", label:"现金"}, {key:"repo", label:"买入返售"}, {key:"other", label:"其他资产"},
];

function assetAllocationPeriods(history) {
  const rows = displayAssetHistory(history).map(normalizedAssetAllocation);
  return ReviewCore.quarterSlots(rows.map(row => row.report_date)).map(slot => ({
    ...slot, row: slot.index === null ? null : rows[slot.index],
  }));
}

function renderAssetAllocationAreaChart(history = []) {
  const periods = assetAllocationPeriods(history);
  if (!periods.length) return '<p class="empty-copy">暂无资产配置披露。</p>';
  const width = 920, height = 350, right = 892, top = 28, bottom = 302;
  const values = [1];
  for (const {row} of periods) {
    if (!row) continue;
    const components = assetAllocationLayers.map(layer => row[layer.key]).filter(Number.isFinite);
    values.push(components.reduce((a, v) => a + Math.max(v, 0), 0), components.reduce((a, v) => a + Math.min(v, 0), 0));
    if (Number.isFinite(row.leverage)) values.push(row.leverage);
  }
  const axis = ReviewCore.scale(values);
  // Leave room for a full 200% tick at the largest responsive axis font.
  const left = Math.max(64, ...axis.ticks.map(tick => 22 + pct(tick, 0).length * 23));
  const x = fraction => left + fraction * (right - left);
  const y = value => bottom - (value - axis.min) / (axis.max - axis.min) * (bottom - top);
  const columns = periods.map(({row, label, start, end}) => {
    const begin = x(start), colWidth = x(end) - begin;
    if (!row || row.total === null) {
      const reason = row ? row.report_date + " · 资产分项均无数据" : label + " · 无可用季度报告";
      return `<rect data-asset-gap="${label}" x="${begin}" y="${top}" width="${colWidth}" height="${bottom-top}" fill="url(#asset-disclosure-gap)"><title>${escapeHTML(reason)}</title></rect>`;
    }
    let positive = 0, negative = 0;
    return assetAllocationLayers.map(({key, label: name}) => {
      const value = row[key];
      if (!Number.isFinite(value) || value === 0) return "";
      const base = value > 0 ? positive : negative;
      if (value > 0) positive += value;
      else negative += value;
      return `<rect data-stack-layer="${key}" data-stack-report="${row.report_date}" x="${begin}" y="${y(Math.max(base,base+value))}" width="${colWidth}" height="${Math.abs(y(base+value)-y(base))}" class="asset-area-${key}" shape-rendering="crispEdges"><title>${row.report_date} · ${name} ${pct(value,2)}</title></rect>`;
    }).join('');
  }).join('');
  const ticks = chartTickIndexes(periods.length, 7);
  // Keep endpoints and a central date on narrow screens, regardless of the number of Y ticks.
  const compactTicks = new Set(chartTickIndexes(periods.length, periods.length === 4 ? 2 : 3));
  const gapLegend = periods.some(({row}) => !row || row.total === null) ? '<span class="asset-gap-key">无可用披露</span>' : '';
  return `
    <div class="asset-allocation-legend">${assetAllocationLayers.map(({key,label}) => `<span class="asset-area-${key}">${label}</span>`).join('')}${gapLegend}</div>
    <div class="asset-stack-shell"><div class="asset-allocation-chart-wrap">
      <svg class="asset-allocation-chart" viewBox="0 0 ${width} ${height}" role="slider" tabindex="0" aria-label="季度资产配置占净值，左右方向键切换报告" aria-valuemin="1" aria-valuemax="${periods.length}" aria-valuenow="${periods.length}" aria-valuetext="${periods.at(-1).row?.report_date || periods.at(-1).label}">
        <defs><pattern id="asset-disclosure-gap" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M-1 1L1 -1M0 7L7 0M6 8L8 6" stroke="#d7d1c6" stroke-width="1"/></pattern></defs>
        ${axis.ticks.map(tick => `<line x1="${left}" y1="${y(tick)}" x2="${right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${left-9}" y="${y(tick)+4}" class="chart-axis-label" text-anchor="end">${pct(tick,0)}</text>`).join('')}
        ${columns}
        ${ticks.map(index => `<text x="${x((periods[index].start+periods[index].end)/2)}" y="${height-15}" class="chart-axis-label chart-axis-date${compactTicks.has(index) ? '' : ' asset-extra-date'}" text-anchor="${index === 0 ? 'start' : index === periods.length-1 ? 'end' : 'middle'}">${periods[index].label}</text>`).join('')}
        <line x1="${left}" y1="${top}" x2="${left}" y2="${bottom}" class="asset-allocation-crosshair" hidden/>
        <rect x="${left}" y="${top}" width="${right-left}" height="${bottom-top}" class="asset-allocation-hover-target"/>
      </svg></div><div class="asset-allocation-hover-card" hidden></div>
    </div>
    <p class="method-note">每格对应一季，仅堆叠该期已披露的分项，占基金净资产。明细中“—”表示缺失，0% 表示披露为零；杠杆可使合计超过 100%。港股已计入股票。</p>`;
}

function bindAssetAllocationChart(history = []) {
  const shell = document.querySelector(".asset-stack-shell");
  const svg = shell?.querySelector(".asset-allocation-chart");
  const target = svg?.querySelector(".asset-allocation-hover-target");
  const guide = svg?.querySelector(".asset-allocation-crosshair");
  const card = shell?.querySelector(".asset-allocation-hover-card");
  const periods = assetAllocationPeriods(history);
  if (!shell || !svg || !target || !guide || !card || !periods.length) return;
  let selected = periods.length - 1;
  const hide = () => { guide.setAttribute("hidden",""); card.hidden = true; };
  const show = index => {
    selected = index;
    const {row,label,start,end} = periods[index];
    const plot = target.getBBox();
    const cx = plot.x + (start + end) / 2 * plot.width;
    guide.setAttribute("x1", cx);
    guide.setAttribute("x2", cx);
    guide.removeAttribute("hidden");
    const lines = row ? [...assetAllocationLayers.map(({key,label: name}) => `${name}：${pct(row[key],2)}`),
      `已披露分项合计/净资产：${pct(row.total,2)}`, `总资产/净资产：${pct(row.leverage,2)}`,
      `主记录：${row.version_source}（本期${row.version_count}个版本）`] : ["无可用季度报告"];
    const heading = row?.report_date || label;
    card.innerHTML = `<strong>${heading}</strong>` + lines.map(line => `<span>${escapeHTML(line)}</span>`).join("");
    card.hidden = false;
    svg.setAttribute("aria-valuenow", String(index + 1));
    svg.setAttribute("aria-valuetext", [heading,...lines].join("，"));
    // Use the actual viewport and the displayed card, including horizontal scrolling on narrow screens.
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const anchor = svg.createSVGPoint(); anchor.x = cx; anchor.y = plot.y;
    const bounds = shell.getBoundingClientRect(), center = anchor.matrixTransform(matrix).x - bounds.left;
    const inset = Math.min(bounds.width / 2, card.getBoundingClientRect().width / 2 + 5);
    card.style.left = Math.max(inset, Math.min(center,bounds.width - inset)) + "px";
  };
  const update = event => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const point = svg.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
    const plot = target.getBBox(), fraction = (point.matrixTransform(matrix.inverse()).x - plot.x) / plot.width;
    const index = periods.findIndex(item => fraction < item.end);
    show(index < 0 ? periods.length - 1 : index);
  };
  target.addEventListener("pointermove", update);
  target.addEventListener("pointerdown", update);
  target.addEventListener("pointerleave", event => { if (event.pointerType !== "touch") hide(); });
  target.addEventListener("pointercancel", hide);
  svg.addEventListener("focus", () => show(selected));
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", event => {
    if (event.key === "Escape") { hide(); return; }
    if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? periods.length - 1 : selected + (event.key === "ArrowRight" ? 1 : -1);
    show(Math.max(0, Math.min(next, periods.length - 1)));
  });
}

function renderAssets(analysis) {
  const latest = analysis.assets.latest;
  const concentrationHistory = analysis.holding_history || [];
  const latestTop10 = analysis.latest_top10?.summary?.top10_weight;
  const fullSummary = analysis.full_holdings.summary;
  const assetRows = analysis.assets.history.slice().reverse().map((item) => [
    escapeHTML(item.report_date), money(item.net_asset), pct(item.stock_to_nav, 1), pct(item.hk_stock_to_nav, 1), pct(item.bond_to_nav, 1), pct(item.cash_to_nav, 1), escapeHTML(item.announcement_date),
  ]);
  return `
    <div class="panel-intro"><div><p class="eyebrow">ASSET ALLOCATION</p><h2>资产配置</h2></div><p>观察资产分布、股票仓位与持股集中度；资产配置使用季度报告口径。</p></div>
    <div class="research-metric-grid metric-five">
      ${metric("最新规模", money(latest.net_asset))}${metric("股票仓位", pct(latest.stock_to_nav, 1))}${metric("港股仓位", pct(latest.hk_stock_to_nav, 1))}${metric("债券仓位", pct(latest.bond_to_nav, 1))}${metric("现金仓位", pct(latest.cash_to_nav, 1))}
    </div>
    <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>资产分布与仓位变化</h3><span>占基金净资产 · 原披露比例可超过100%</span></div>${renderAssetAllocationAreaChart(analysis.assets.history)}</article>
    <article class="subpanel"><div class="subpanel-heading"><h3>持股重仓集中度</h3><span>两套披露口径分别展示</span></div>
        <div class="research-metric-grid metric-two">${metric("季度前十大/净资产", pct(latestTop10, 1))}${metric("完整披露前十大/净资产", pct(fullSummary.top10_weight, 1))}${metric("半年报／年报前20大股票占净值", pct(fullSummary.top20_weight, 1))}${metric("前20大以外股票占净值", pct(fullSummary.tail_beyond_top20_weight, 1))}</div>
        <p class="method-note">季度前十大用于高频观察；完整持仓集中度仅使用半年报/年报全部持仓计算，两者不混合拼接。</p>
    </article>
    <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>季度前十大集中度趋势</h3><span>占基金净值</span></div>${renderMiniLineChart(concentrationHistory, [{ key: "top10_concentration", label: "前十大集中度", color: "#0b7774", width: 3 }], "季度前十大持仓集中度变化")}</article>
    <article class="subpanel"><div class="subpanel-heading"><h3>季度资产配置轨迹</h3><span>报告期与公告日分开展示，避免前视</span></div>${renderTable(["报告期", "净资产", "股票", "港股", "债券", "现金", "公告日"], assetRows, "", 8)}</article>`;
}

function renderIndustryDistribution(period, dimension, selectedIndustry, sortDirection = "desc") {
  const entries = Object.entries(period?.weights?.[dimension] || {})
    .filter(([, value]) => Number(value) > 0)
    .sort((left, right) => (Number(left[1]) - Number(right[1])) * (sortDirection === "asc" ? 1 : -1));
  if (!entries.length) return '<p class="empty-copy">该报告期暂无可展示的行业权重。</p>';
  const max = Math.max(...entries.map(([, value]) => Number(value)), 0.01);
  const total = entries.reduce((sum, [, value]) => sum + Number(value), 0);
  const hhi = total > 0 ? entries.reduce((sum, [, value]) => sum + (Number(value) / total) ** 2, 0) : null;
  return `<div class="research-metric-grid metric-three industry-concentration-summary">${metric("行业集中度 HHI", num(hhi, 3), "披露股票内部归一化")}${metric("等效行业数", Number.isFinite(hhi) && hhi > 0 ? num(1 / hhi, 1) : "—", "1 / HHI")}${metric("披露权重合计", pct(total, 1), period?.report_date || "")}</div><div class="industry-distribution-list">${entries.map(([name, value]) => `
    <button class="industry-distribution-row${name === selectedIndustry ? " active" : ""}" data-industry-name="${escapeHTML(name)}">
      <span>${escapeHTML(name)}</span>
      <i><b style="width:${Math.min(Number(value) / max * 100, 100).toFixed(1)}%"></b></i>
      <strong>${pct(value, 1)}</strong>
    </button>`).join("")}</div>`;
}

function renderIndustryTrendChart(periods, dimension, industryName) {
  if (!periods?.length || !industryName) return '<p class="empty-copy">请选择一个行业查看连续变化。</p>';
  const values = periods.map((period) => ({
    report_date: period.report_date,
    value: disclosedIndustryWeight(period, dimension, industryName),
  }));
  const width = Math.max(920, values.length * 68);
  const height = 380;
  const margin = { top: 28, right: 28, bottom: 88, left: 58 };
  const plotBottom = height - margin.bottom;
  const max = Math.max(...values.map((item) => item.value), 0.01) * 1.12;
  const x = (index) => margin.left + index / Math.max(values.length - 1, 1) * (width - margin.left - margin.right);
  const y = (value) => margin.top + (max - value) / max * (plotBottom - margin.top);
  const ticks = Array.from({ length: 5 }, (_, index) => max * (4 - index) / 4);
  return `
    <div class="industry-trend-chart-wrap">
      <svg class="industry-trend-chart" viewBox="0 0 ${width} ${height}" style="min-width:${width}px" role="img" aria-label="${escapeHTML(industryName)}披露权重连续变化">
        ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${pct(tick, 0)}</text>`).join("")}
        <path d="${values.map((item,index)=>isFiniteValue(item.value)?`${index && isFiniteValue(values[index-1].value)?'L':'M'}${x(index).toFixed(1)},${y(item.value).toFixed(1)}`:'').join(' ')}" fill="none" class="chart-line industry-trend-line"/>
        ${values.map((item, index) => isFiniteValue(item.value)?`<circle cx="${x(index)}" cy="${y(item.value)}" r="3.2" class="industry-trend-point"/>`:" ").join("")}
        ${values.map((item, index) => `<line x1="${x(index)}" y1="${plotBottom}" x2="${x(index)}" y2="${plotBottom + 5}" class="chart-report-tick"/><text x="${x(index)}" y="${plotBottom + 17}" class="industry-trend-date-label" text-anchor="end" transform="rotate(-45 ${x(index)} ${plotBottom + 17})">${escapeHTML(item.report_date)}</text>`).join("")}
        <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${plotBottom}" class="industry-trend-crosshair" hidden/>
        <circle r="4.5" class="industry-trend-hover-dot" hidden/>
        <rect x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${plotBottom - margin.top}" class="industry-trend-hover-target"/>
      </svg>
      <div class="industry-trend-hover-card" hidden></div>
    </div>`;
}

function bindIndustryTrendHover(periods, dimension, industryName) {
  const wrap = document.querySelector(".industry-trend-chart-wrap");
  const svg = wrap?.querySelector(".industry-trend-chart");
  const target = svg?.querySelector(".industry-trend-hover-target");
  const crosshair = svg?.querySelector(".industry-trend-crosshair");
  const dot = svg?.querySelector(".industry-trend-hover-dot");
  const card = wrap?.querySelector(".industry-trend-hover-card");
  if (!svg || !target || !crosshair || !dot || !card || !periods.length) return;
  const values = periods.map((period) => ({
    report_date: period.report_date,
    value: disclosedIndustryWeight(period, dimension, industryName),
  }));
  const width = Math.max(920, values.length * 68);
  const height = 380;
  const margin = { top: 28, right: 28, bottom: 88, left: 58 };
  const max = Math.max(...values.map((item) => item.value), 0.01) * 1.12;
  const x = (index) => margin.left + index / Math.max(values.length - 1, 1) * (width - margin.left - margin.right);
  const y = (value) => margin.top + (max - value) / max * (height - margin.bottom - margin.top);
  const setVisible = (visible) => {
    [crosshair, dot, card].forEach((item) => {
      if (visible) item.removeAttribute("hidden");
      else item.setAttribute("hidden", "");
    });
  };
  const update = (event) => {
    const bounds = svg.getBoundingClientRect();
    const rawX = Math.min(width - margin.right, Math.max(margin.left, (event.clientX - bounds.left) / bounds.width * width));
    const index = Math.max(0, Math.min(values.length - 1, Math.round((rawX - margin.left) / (width - margin.left - margin.right) * (values.length - 1))));
    const item = values[index];
    const exactX = x(index);
    crosshair.setAttribute("x1", exactX);
    crosshair.setAttribute("x2", exactX);
    dot.setAttribute("cx", exactX);
    dot.setAttribute("cy", y(item.value ?? 0));
    dot.style.opacity = isFiniteValue(item.value) ? "1" : "0";
    card.innerHTML = `<strong>${escapeHTML(item.report_date)}</strong><span>${escapeHTML(industryName)}：${pct(item.value, 2)}</span><span>占基金净值</span>`;
    card.style.left = `${Math.min(Math.max(exactX / width * 100, 16), 84)}%`;
    setVisible(true);
  };
  target.addEventListener("pointermove", update);
  target.addEventListener("pointerdown", update);
  target.addEventListener("pointerleave", () => setVisible(false));
}

function renderIndustryChanges(periods, dimension, selectedIndex) {
  if (selectedIndex < 1) return '<p class="empty-copy">请选择第二个或更晚的报告期查看相邻期变化。</p>';
  const previous = periods[selectedIndex - 1];
  const current = periods[selectedIndex];
  const previousWeights = previous.weights?.[dimension] || {};
  const currentWeights = current.weights?.[dimension] || {};
  const names = [...new Set([...Object.keys(previousWeights), ...Object.keys(currentWeights)])];
  const rows = names.map((name) => {
    const before = disclosedIndustryWeight(previous, dimension, name);
    const after = disclosedIndustryWeight(current, dimension, name);
    return { name, before, after, change: before === null || after === null ? null : after - before };
  }).filter((item) => item.change === null || Math.abs(item.change) > 0.000001)
    .sort((left, right) => Math.abs(right.change) - Math.abs(left.change))
    .map((item) => [
      `<button class="industry-change-link" data-industry-name="${escapeHTML(item.name)}">${escapeHTML(item.name)}</button>`,
      pct(item.before, 2),
      pct(item.after, 2),
      `<span class="${item.change >= 0 ? "value-positive" : "value-negative"}">${percentagePoints(item.change)}</span>`,
    ]);
  return rows.length
    ? renderTable(["行业/板块", previous.report_date, current.report_date, "变化（占净资产，百分点）"], rows, "industry-change-table")
    : '<p class="empty-copy">相邻两期可比行业无非零变化；缺项不按零计算。</p>';
}

function renderTimelineHeatmap(periods, dimension, options = {}) {
  if(!periods?.length)return '<p class="empty-copy">暂无可连续比较的披露期。</p>';
  const names=[...new Set(periods.flatMap(p=>Object.keys(p.weights?.[dimension]||{})))];
  const selected=Number.isInteger(options.sortIndex)?options.sortIndex:periods.length-1;
  const ascending=options.direction==='asc';
  const rows=names.map(name=>({name,values:periods.map(p=>Object.hasOwn(p.weights?.[dimension]||{},name)&&isFiniteValue(p.weights[dimension][name])?Number(p.weights[dimension][name]):null)}));
  rows.sort((a,b)=>{const x=a.values[selected],y=b.values[selected];if(x===null||y===null)return x===y?a.name.localeCompare(b.name):x===null?1:-1;return (ascending?x-y:y-x)||a.name.localeCompare(b.name);});
  const scale=Math.max(.01,...rows.flatMap(r=>r.values).filter(Number.isFinite));
  return `<div class="timeline-heatmap-wrap"><table class="timeline-heatmap"><thead><tr><th>${escapeHTML(options.firstColumn||'行业')}</th>${periods.map((p,i)=>`<th aria-sort="${i===selected?(ascending?'ascending':'descending'):'none'}"><button class="heatmap-sort" data-heatmap-sort="${i}" aria-pressed="${i===selected}" title="点击按本期权重排序">${escapeHTML(p.report_date)} ${i===selected?(ascending?'↑':'↓'):'↕'}</button></th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr><th scope="row"><button class="timeline-heatmap-row-link" data-industry-name="${escapeHTML(r.name)}">${escapeHTML(r.name)}</button></th>${r.values.map((v,i)=>v===null?'<td class="timeline-heatmap-empty" title="该口径没有披露值">—</td>':`<td style="background:rgba(49,135,100,${(.08+v/scale*.6).toFixed(3)});color:#193b2b" title="${escapeHTML(periods[i].report_date+' · '+r.name)}：${escapeHTML(pct(v,3,false,{preserveSmall:true}))}">${escapeHTML(pct(v,1,false,{preserveSmall:true}))}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="method-note">当前所选披露口径中可得的${rows.length}项；数值为占基金净资产的比例（%NAV），列为报告期，色深表示权重。点击日期标题切换升降序；0%为已披露的零值，—为该口径无数据；微小非零值增加小数位显示。</p>`;
}

function bindIndustryAnalysis(analysis) {
  const history = analysis.industry_history;
  const root = document.querySelector("#industry-analysis-interactive");
  if (!history || !root) return;
  const initialScope = history.full?.length ? "full" : "quarterly";
  const state = { dimension: "sector", scope: initialScope, periodIndex: (history[initialScope] || []).length - 1, industry: null, sortDirection: "desc" };
  const dimensionButtons = [...root.querySelectorAll("[data-industry-dimension]")];
  const scopeButtons = [...root.querySelectorAll("[data-industry-scope]")];
  const periodSelect = root.querySelector("#industry-period-select");
  const distributionOutput = root.querySelector("#industry-distribution-output");
  const changeOutput = root.querySelector("#industry-change-output");
  const trendOutput = root.querySelector("#industry-trend-output");
  const scopeNote = root.querySelector("#industry-scope-note");
  const sortDirection = root.querySelector("#industry-sort-direction");
  const periods = () => history[state.scope] || [];
  const allIndustries = () => [...new Set(periods().flatMap((period) => Object.keys(period.weights?.[state.dimension] || {})))]
    .sort((left, right) => {
      const leftMax = Math.max(...periods().map((period) => Number(period.weights?.[state.dimension]?.[left] || 0)));
      const rightMax = Math.max(...periods().map((period) => Number(period.weights?.[state.dimension]?.[right] || 0)));
      return rightMax - leftMax;
    });
  const bindIndustryLinks = () => {
    root.querySelectorAll("[data-industry-name]").forEach((button) => button.addEventListener("click", () => {
      state.industry = button.dataset.industryName;
      draw();
    }));
  };
  const draw = () => {
    const currentPeriods = periods();
    state.periodIndex = Math.max(0, Math.min(state.periodIndex, currentPeriods.length - 1));
    const current = currentPeriods[state.periodIndex];
    const industries = allIndustries();
    if (!state.industry || !industries.includes(state.industry)) state.industry = industries[0] || null;
    dimensionButtons.forEach((button) => button.classList.toggle("active", button.dataset.industryDimension === state.dimension));
    scopeButtons.forEach((button) => button.classList.toggle("active", button.dataset.industryScope === state.scope));
    periodSelect.innerHTML = currentPeriods.slice().reverse().map((period, reverseIndex) => {
      const index = currentPeriods.length - 1 - reverseIndex;
      return `<option value="${index}" ${index === state.periodIndex ? "selected" : ""}>${escapeHTML(period.report_date)}</option>`;
    }).join("");
    scopeNote.textContent = state.scope === "quarterly"
      ? "季度口径仅汇总当期真实前十大，不代表完整组合。"
      : "完整口径仅使用半年报和年报全部披露股票。";
    if (current?.equity_meta) scopeNote.textContent += " " + BondEquityFusion.snapshotCaption(current.equity_meta);
    if (distributionOutput) distributionOutput.innerHTML = "";
    changeOutput.innerHTML = renderIndustryChanges(currentPeriods, state.dimension, state.periodIndex);
    trendOutput.innerHTML = renderTimelineHeatmap(currentPeriods, state.dimension, { firstColumn: holdingDimensionName(history, state.dimension), sortIndex: state.periodIndex, direction: state.sortDirection });
    trendOutput.querySelectorAll("[data-heatmap-sort]").forEach(button=>button.addEventListener("click",()=>{const index=Number(button.dataset.heatmapSort);state.sortDirection=index===state.periodIndex&&state.sortDirection==="desc"?"asc":"desc";state.periodIndex=index;draw();}));
    bindIndustryLinks();
  };
  dimensionButtons.forEach((button) => button.addEventListener("click", () => {
    state.dimension = button.dataset.industryDimension;
    state.industry = null;
    draw();
  }));
  scopeButtons.forEach((button) => button.addEventListener("click", () => {
    state.scope = button.dataset.industryScope;
    state.periodIndex = periods().length - 1;
    state.industry = null;
    draw();
  }));
  periodSelect.addEventListener("change", () => {
    state.periodIndex = Number(periodSelect.value);
    draw();
  });
  sortDirection?.addEventListener("change", () => {
    state.sortDirection = sortDirection.value;
    draw();
  });
  draw();
}

function renderIndustries(analysis) {
  const history = analysis.industry_history;
  if (!history) return '<p class="empty-copy">行业历史数据尚未生成。</p>';
  return `
    <div class="panel-intro"><div><p class="eyebrow">INDUSTRY ANALYSIS</p><h2>行业与板块分析</h2></div><p>板块、中信一/二/三级均按历史报告期映射；季度前十大与半年报/年报完整持仓严格分开。</p></div>
    <div id="industry-analysis-interactive">
      <div class="industry-analysis-toolbar">
        <div class="industry-toggle-group" aria-label="行业层级">
          <button class="active" data-industry-dimension="sector">板块</button>
          <button data-industry-dimension="level1">中信一级</button>
          <button data-industry-dimension="level2">中信二级</button>
          <button data-industry-dimension="level3">中信三级</button>
        </div>
        <div class="industry-toggle-group" aria-label="披露口径">
          <button data-industry-scope="quarterly">季度前十大</button>
          <button class="active" data-industry-scope="full">半年报/年报完整持仓</button>
        </div>
      </div>
      <article class="subpanel">
        <div class="subpanel-heading industry-period-control"><span id="industry-scope-note"></span><label>变化对比期 <select id="industry-period-select"></select></label></div>
      </article>
      <article class="subpanel">
        <div class="subpanel-heading industry-trend-control"><div><h3>行业配置时间轴（热力图）</h3><span>点击日期标题排序 · 横向滚动查看历史</span></div></div>
        <div id="industry-trend-output"></div>
      </article>
      <article class="subpanel"><div class="subpanel-heading"><h3>相邻披露期行业变化</h3><span>与上一披露期比较 · 按变化幅度排序</span></div><div id="industry-change-output"></div></article>
    </div>
    <div class="calibration-note"><strong>历史口径</strong><p>近五年季度序列每期仅使用真实前十大；完整序列每年仅使用中报和年报全部股票。行业成员关系按报告期入退日期匹配，港股单列，不用最新分类回填历史。</p></div>`;
}

function renderHeavyStockTrendChart(stock) {
  if (!stock?.prices?.length) return '<p class="empty-copy">该股票缺少可用行情。</p>';
  const width = 940;
  const height = 460;
  const margin = { left: 62, right: 66, top: 34, bottom: 42 };
  const priceTop = margin.top;
  const priceBottom = 270;
  const weightTop = 318;
  const weightBottom = height - margin.bottom;
  const toTime = (date) => Date.parse(`${date}T00:00:00Z`);
  const allDates = [
    ...stock.prices.map((item) => toTime(item.date)),
    ...stock.holdings.map((item) => toTime(item.report_date)),
  ].filter(Number.isFinite);
  const minTime = Math.min(...allDates);
  const maxTime = Math.max(...allDates);
  const priceValues = stock.prices.map((item) => Number(item.value)).filter(Number.isFinite);
  const rawMinPrice = Math.min(...priceValues);
  const rawMaxPrice = Math.max(...priceValues);
  const pricePadding = Math.max((rawMaxPrice - rawMinPrice) * 0.1, 0.04);
  const minPrice = Math.max(0, rawMinPrice - pricePadding);
  const maxPrice = rawMaxPrice + pricePadding;
  const disclosed = stock.holdings.filter((item) => Number(item.weight) > 0);
  const maxWeight = Math.max(...disclosed.map((item) => Number(item.weight)), 0.01) * 1.18;
  const x = (date) => margin.left + ((toTime(date) - minTime) / Math.max(maxTime - minTime, 1)) * (width - margin.left - margin.right);
  const yPrice = (value) => priceTop + ((maxPrice - value) / Math.max(maxPrice - minPrice, 0.01)) * (priceBottom - priceTop);
  const yWeight = (value) => weightBottom - (value / maxWeight) * (weightBottom - weightTop);
  const priceLine = stock.prices.map((item) => `${x(item.date).toFixed(1)},${yPrice(Number(item.value)).toFixed(1)}`).join(" ");
  const priceTicks = Array.from({ length: 4 }, (_, index) => minPrice + ((maxPrice - minPrice) * index) / 3).reverse();
  const weightTicks = [maxWeight, maxWeight / 2, 0];
  const timeTicks = [minTime, minTime + (maxTime - minTime) / 2, maxTime];
  const bars = disclosed.map((item) => {
    const barX = x(item.report_date);
    const barY = yWeight(Number(item.weight));
    const barHeight = weightBottom - barY;
    const className = item.coverage === "full" ? "holding-bar-full" : "holding-bar-top10";
    const reportLabel = item.coverage === "full" ? "半年报/年报完整持仓" : "季度前十大";
    return `<rect x="${(barX - 5).toFixed(1)}" y="${barY.toFixed(1)}" width="10" height="${Math.max(barHeight, 1).toFixed(1)}" rx="2" class="holding-bar ${className}"><title>${escapeHTML(item.report_date)} · ${reportLabel} · 占基金净值${pct(item.weight, 2)} · ${escapeHTML(item.action_label)}${item.announcement_date ? ` · 公告${escapeHTML(item.announcement_date)}` : ""}</title></rect>`;
  }).join("");
  const eventMarkers = stock.holdings.map((item) => {
    const eventX = x(item.report_date);
    if (["entry", "first_seen", "first_full"].includes(item.action) && Number(item.weight) > 0) {
      const eventY = yWeight(Number(item.weight));
      const label = item.action === "entry" ? "进入" : "首次披露";
      return `<circle cx="${eventX.toFixed(1)}" cy="${eventY.toFixed(1)}" r="4.5" class="holding-event-entry"><title>${escapeHTML(item.report_date)} · ${escapeHTML(item.action_label)}</title></circle><text x="${eventX.toFixed(1)}" y="${Math.max(eventY - 9, weightTop + 8).toFixed(1)}" class="holding-event-label holding-event-label-entry" text-anchor="middle">${label}</text>`;
    }
    if (item.action === "exit") {
      return `<line x1="${eventX.toFixed(1)}" y1="${weightTop}" x2="${eventX.toFixed(1)}" y2="${weightBottom}" class="holding-exit-line"><title>${escapeHTML(item.report_date)} · 完整持仓未见，按披露口径标记退出</title></line><circle cx="${eventX.toFixed(1)}" cy="${weightBottom}" r="4.5" class="holding-event-exit"/><text x="${eventX.toFixed(1)}" y="${weightTop - 8}" class="holding-event-label holding-event-label-exit" text-anchor="middle">退出</text>`;
    }
    return "";
  }).join("");
  const top10Markers = stock.holdings.map((item) => {
    if (!["entered", "exited"].includes(item.top10_change)) return "";
    if (["entry", "first_seen", "first_full", "exit"].includes(item.action)) return "";
    const eventX = x(item.report_date);
    const eventY = Number(item.weight) > 0 ? yWeight(Number(item.weight)) : weightBottom;
    return `<circle cx="${eventX.toFixed(1)}" cy="${eventY.toFixed(1)}" r="3.5" class="holding-event-top10"><title>${escapeHTML(item.report_date)} · ${escapeHTML(item.top10_change_label)}</title></circle>`;
  }).join("");
  const top10Changes = stock.holdings
    .filter((item) => ["entered", "exited"].includes(item.top10_change))
    .slice(-10)
    .map((item) => `<span class="top10-change-pill ${item.top10_change}"><b>${escapeHTML(item.report_date)}</b>${escapeHTML(item.top10_change_label)}</span>`)
    .join("");
  const formatMonth = (time) => new Date(time).toISOString().slice(0, 7);
  return `
    <div class="heavy-stock-chart-summary">
      ${metric("首次披露持有", stock.first_disclosed_date)}${metric("最后披露持有", stock.last_disclosed_date)}${metric("历史最高权重", pct(stock.max_weight, 2))}${metric("披露出现次数", `${stock.appearance_count}期`)}${metric("前十进入/退出", `${stock.top10_entry_count} / ${stock.top10_exit_count}`)}
    </div>
    <div class="heavy-stock-legend"><span class="legend-price">后复权股价</span><span class="legend-full">完整持仓比例</span><span class="legend-top10">季度前十大比例</span><span class="legend-entry">完整持仓进入/首次披露</span><span class="legend-exit">完整持仓退出</span><span class="legend-top10-change">前十变化点（日期见下方）</span></div>
    <div class="heavy-stock-chart-wrap">
      <svg class="heavy-stock-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHTML(stock.name)}后复权股价与报告期持仓比例">
        <text x="${margin.left}" y="18" class="chart-section-label">后复权股价（元）</text>
        ${priceTicks.map((tick) => `<line x1="${margin.left}" y1="${yPrice(tick)}" x2="${width - margin.right}" y2="${yPrice(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${yPrice(tick) + 4}" class="chart-axis-label" text-anchor="end">${tick >= 100 ? tick.toFixed(0) : tick.toFixed(2)}</text>`).join("")}
        <polyline points="${priceLine}" class="chart-line heavy-stock-price-line"/>
        <line x1="${margin.left}" y1="${weightBottom}" x2="${width - margin.right}" y2="${weightBottom}" class="chart-grid-line"/>
        <text x="${margin.left}" y="${weightTop - 14}" class="chart-section-label">报告期占基金净值比例</text>
        ${weightTicks.map((tick) => `<line x1="${margin.left}" y1="${yWeight(tick)}" x2="${width - margin.right}" y2="${yWeight(tick)}" class="chart-grid-line chart-grid-line-light"/><text x="${width - margin.right + 9}" y="${yWeight(tick) + 4}" class="chart-axis-label">${pct(tick, 1)}</text>`).join("")}
        ${bars}${eventMarkers}${top10Markers}
        ${timeTicks.map((tick, index) => `<text x="${(margin.left + (index / 2) * (width - margin.left - margin.right)).toFixed(1)}" y="${height - 12}" class="chart-axis-label" text-anchor="${index === 0 ? "start" : index === 2 ? "end" : "middle"}">${formatMonth(tick)}</text>`).join("")}
      </svg>
    </div>
    ${top10Changes ? `<div class="top10-change-list"><strong>最近前十大变化</strong>${top10Changes}</div>` : ""}
    <p class="method-note">股价使用WDS后复权收盘价，不再归一化。每个报告期均按披露权重重新识别前十大；季度未进前十大不等于持仓为零。完整持仓“进入/退出”和前十大“进/出”均为报告期披露判断，不代表真实成交日期。</p>`;
}

function heavyStockComparableSeries(stock, selectedStart = null, selectedEnd = null) {
  const toTime = (date) => Date.parse(`${date}T00:00:00Z`);
  const firstPrice = toTime(stock.prices[0].date);
  const firstNav = toTime(stock.nav[0].date);
  const lastPrice = toTime(stock.prices.at(-1).date);
  const lastNav = toTime(stock.nav.at(-1).date);
  const intervalStart = toTime(stock.interval_start);
  const absoluteMinTime = Math.max(firstPrice, firstNav);
  const absoluteMaxTime = Math.min(lastPrice, lastNav);
  const entryTime = Number.isFinite(intervalStart) ? intervalStart : absoluteMinTime;
  const defaultStart = new Date(entryTime);
  defaultStart.setUTCMonth(defaultStart.getUTCMonth() - 6);
  const defaultMinTime = Math.max(absoluteMinTime, defaultStart.getTime());
  const minTime = Math.max(absoluteMinTime, isFiniteValue(selectedStart) ? Number(selectedStart) : defaultMinTime);
  const maxTime = Math.min(absoluteMaxTime, isFiniteValue(selectedEnd) ? Number(selectedEnd) : absoluteMaxTime);
  return {
    toTime,
    minTime,
    maxTime,
    absoluteMinTime,
    absoluteMaxTime,
    defaultMinTime,
    prices: stock.prices.filter((item) => {
      const time = toTime(item.date);
      return time >= minTime && time <= maxTime;
    }),
    nav: stock.nav.filter((item) => {
      const time = toTime(item.date);
      return time >= minTime && time <= maxTime;
    }),
    holdings: stock.holdings.filter((item) => {
      const time = toTime(item.report_date);
      return time >= minTime && time <= maxTime;
    }),
  };
}

function heavyStockChartGeometry(comparable) {
  const visibleBars = comparable.holdings.filter((item) => Number(item.weight) > 0).length;
  return {
    width: Math.max(940, visibleBars * 58 + 124),
    height: 466,
    margin: { left: 62, right: 62, top: 34, bottom: 78 },
  };
}

function heavyStockRelationshipStats(comparable) {
  const { toTime, prices, nav } = comparable;
  if (prices.length < 2 || nav.length < 2) return null;
  const navByDate = new Map(nav.map((item) => [item.date, item]));
  const paired = prices.filter((price) => navByDate.has(price.date)).map((price) => ({
    price: Number(price.value),
    nav: Number(navByDate.get(price.date).value),
  })).filter((item) => Number.isFinite(item.price) && item.price > 0 && Number.isFinite(item.nav) && item.nav > 0);
  if (paired.length < 2) return null;
  const stockReturns = [];
  const fundReturns = [];
  for (let index = 1; index < paired.length; index += 1) {
    stockReturns.push(paired[index].price / paired[index - 1].price - 1);
    fundReturns.push(paired[index].nav / paired[index - 1].nav - 1);
  }
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const stockMean = mean(stockReturns);
  const fundMean = mean(fundReturns);
  const covariance = stockReturns.reduce(
    (sum, value, index) => sum + (value - stockMean) * (fundReturns[index] - fundMean),
    0,
  );
  const stockVariance = stockReturns.reduce((sum, value) => sum + (value - stockMean) ** 2, 0);
  const fundVariance = fundReturns.reduce((sum, value) => sum + (value - fundMean) ** 2, 0);
  const denominator = Math.sqrt(stockVariance * fundVariance);
  return {
    stockReturn: paired.at(-1).price / paired[0].price - 1,
    fundReturn: paired.at(-1).nav / paired[0].nav - 1,
    correlation: denominator > 0 ? covariance / denominator : null,
    observations: paired.length,
  };
}

function renderHeavyStockTrendChartV2(stock, selectedStart = null, selectedEnd = null) {
  if (!stock?.prices?.length || !stock?.nav?.length) return '<p class="empty-copy">该股票缺少可用行情或基金净值。</p>';
  const comparable = heavyStockComparableSeries(stock, selectedStart, selectedEnd);
  const { width, height, margin } = heavyStockChartGeometry(comparable);
  const plotTop = margin.top;
  const plotBottom = height - margin.bottom;
  const { toTime, minTime, maxTime, prices, nav, holdings } = comparable;
  if (!prices.length || !nav.length || maxTime <= minTime) return '<p class="empty-copy">该股票与基金净值缺少共同可比区间。</p>';
  const priceValues = prices.map((item) => Number(item.value)).filter(Number.isFinite);
  const navValues = nav.map((item) => Number(item.value)).filter(Number.isFinite);
  const paddedRange = (values, minimumPadding) => {
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const padding = Math.max((rawMax - rawMin) * 0.1, minimumPadding);
    return [Math.max(0, rawMin - padding), rawMax + padding];
  };
  const [minPrice, maxPrice] = paddedRange(priceValues, 0.04);
  const [minNav, maxNav] = paddedRange(navValues, 0.01);
  const disclosed = holdings.filter((item) => Number(item.weight) > 0);
  const maxWeight = Math.max(...disclosed.map((item) => Number(item.weight)), 0.01);
  const x = (date) => margin.left + ((toTime(date) - minTime) / Math.max(maxTime - minTime, 1)) * (width - margin.left - margin.right);
  const yPrice = (value) => plotTop + ((maxPrice - value) / Math.max(maxPrice - minPrice, 0.01)) * (plotBottom - plotTop);
  const yNav = (value) => plotTop + ((maxNav - value) / Math.max(maxNav - minNav, 0.01)) * (plotBottom - plotTop);
  const yWeight = (value) => plotBottom - (value / maxWeight) * (plotBottom - plotTop) * 0.45;
  const priceLine = prices.map((item) => `${x(item.date).toFixed(1)},${yPrice(Number(item.value)).toFixed(1)}`).join(" ");
  const navLine = nav.map((item) => `${x(item.date).toFixed(1)},${yNav(Number(item.value)).toFixed(1)}`).join(" ");
  const priceTicks = Array.from({ length: 4 }, (_, index) => minPrice + ((maxPrice - minPrice) * index) / 3).reverse();
  const navTicks = Array.from({ length: 4 }, (_, index) => minNav + ((maxNav - minNav) * index) / 3).reverse();
  const firstYear = new Date(minTime).getUTCFullYear();
  const lastYear = new Date(maxTime).getUTCFullYear();
  const yearTicks = Array.from(
    { length: Math.max(lastYear - firstYear - 1, 0) },
    (_, index) => Date.UTC(firstYear + index + 1, 0, 1),
  ).filter((time) => time > minTime && time < maxTime);
  // A December start and the next January can be only one pixel apart.
  // Retain the endpoint years and space only the intermediate axis captions.
  const timeTicks = [minTime];
  const tickGap = (maxTime - minTime) / (width - margin.left - margin.right);
  for (const tick of yearTicks) {
    if (tick - timeTicks.at(-1) >= tickGap * (timeTicks.length === 1 ? 46 : 32)
      && maxTime - tick >= tickGap * 46) timeTicks.push(tick);
  }
  if (lastYear !== firstYear) timeTicks.push(maxTime);
  const reportLabel = (date) => {
    const [year, month] = date.split("-");
    return {
      "03": `${year}Q1`,
      "06": `${year}中报`,
      "09": `${year}Q3`,
      "12": `${year}年报`,
    }[month] || date.slice(0, 7);
  };
  const bars = disclosed.map((item) => {
    const barX = x(item.report_date);
    const barY = yWeight(Number(item.weight));
    const barHeight = plotBottom - barY;
    const className = item.coverage === "full" ? "holding-bar-full" : "holding-bar-top10";
    return `<rect x="${(barX - 7).toFixed(1)}" y="${barY.toFixed(1)}" width="14" height="${Math.max(barHeight, 2).toFixed(1)}" rx="2" class="holding-bar ${className}"><title>报告期：${escapeHTML(item.report_date)} · 披露类型：${escapeHTML(item.disclosure_label)} · 真实持仓比例：${pct(item.weight, 2)}</title></rect>`;
  }).join("");
  const formatMonth = (time) => new Date(time).toISOString().slice(0, 7);
  const relationship = heavyStockRelationshipStats(comparable);
  const inferredFrequency = (() => {
    if (stock.price_frequency) return stock.price_frequency;
    const times = prices.map((item) => toTime(item.date)).sort((a, b) => a - b);
    const gaps = times.slice(1).map((time, index) => (time - times[index]) / 86400000).sort((a, b) => a - b);
    const medianGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : Infinity;
    return medianGap <= 7 ? "daily" : medianGap >= 20 ? "monthly" : "mixed";
  })();
  const isDailyPrice = inferredFrequency === "daily";
  const priceFrequencyLabel = {
    daily: "日频",
    monthly: "月末频率（本地暂无完整历史日频）",
    mixed: "混合频率（部分区间为日频）",
    sparse: "稀疏频率",
  }[inferredFrequency] || "实际可得频率";
  const relationshipLabel = isDailyPrice ? "日频收益相关性" : "共同日期收益相关性";
  return `
    <div class="heavy-stock-chart-summary">
      ${metric("本轮持有展示区间", `${prices[0].date} 至 ${new Date(maxTime).toISOString().slice(0, 10)}`)}${metric("股票区间涨跌", relationship ? pct(relationship.stockReturn, 1, true) : "—")}${metric("同期基金收益", relationship ? pct(relationship.fundReturn, 1, true) : "—")}${metric(relationshipLabel, relationship?.correlation === null || relationship?.correlation === undefined ? "—" : num(relationship.correlation, 2), relationship ? `${relationship.observations}个共同日期` : "")}
    </div>
    <div class="heavy-stock-legend"><span class="legend-price">股票后复权价格（左轴）</span><span class="legend-nav">基金复权净值（右轴）</span><span class="legend-full">完整持仓比例</span><span class="legend-top10">季度前十大比例</span></div>
    <div class="heavy-stock-chart-wrap">
      <svg class="heavy-stock-chart" viewBox="0 0 ${width} ${height}" style="min-width:${width}px" role="img" aria-label="${escapeHTML(stock.name)}后复权股价、基金复权净值与报告期持仓比例">
        <text x="${margin.left}" y="18" class="chart-section-label">股票后复权价格（左轴）</text>
        <text x="${width - margin.right}" y="18" class="chart-section-label" text-anchor="end">基金复权净值（右轴）</text>
        ${priceTicks.map((tick) => `<line x1="${margin.left}" y1="${yPrice(tick)}" x2="${width - margin.right}" y2="${yPrice(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${yPrice(tick) + 4}" class="chart-axis-label" text-anchor="end">${tick >= 100 ? tick.toFixed(0) : tick.toFixed(2)}</text>`).join("")}
        ${navTicks.map((tick) => `<text x="${width - margin.right + 9}" y="${yNav(tick) + 4}" class="chart-axis-label">${tick.toFixed(3)}</text>`).join("")}
        ${bars}
        <polyline points="${priceLine}" class="chart-line heavy-stock-price-line"/>
        <polyline points="${navLine}" class="chart-line heavy-stock-nav-line"/>
        <line x1="${margin.left}" y1="${plotTop}" x2="${margin.left}" y2="${plotBottom}" class="heavy-stock-crosshair" hidden/>
        <circle r="4.5" class="heavy-stock-hover-dot heavy-stock-hover-price" hidden/>
        <circle r="4.5" class="heavy-stock-hover-dot heavy-stock-hover-nav" hidden/>
        <rect x="${margin.left}" y="${plotTop}" width="${width - margin.left - margin.right}" height="${plotBottom - plotTop}" class="heavy-stock-hover-target"/>
        <line x1="${margin.left}" y1="${plotBottom}" x2="${width - margin.right}" y2="${plotBottom}" class="chart-grid-line"/>
        ${disclosed.map((item) => `<line x1="${x(item.report_date).toFixed(1)}" y1="${plotBottom}" x2="${x(item.report_date).toFixed(1)}" y2="${plotBottom + 5}" class="chart-report-tick"/><text x="${x(item.report_date).toFixed(1)}" y="${plotBottom + 17}" class="chart-report-label" text-anchor="middle">${reportLabel(item.report_date)}</text>`).join("")}
        ${timeTicks.map((tick, index) => `<text x="${x(new Date(tick).toISOString().slice(0, 10)).toFixed(1)}" y="${height - 10}" class="chart-year-label" text-anchor="${index === 0 ? "start" : index === timeTicks.length - 1 ? "end" : "middle"}">${new Date(tick).getUTCFullYear()}</text>`).join("")}
      </svg>
      <div class="heavy-stock-hover-card" hidden></div>
    </div>
    <p class="method-note">默认从首次确认持仓日前6个月展示，用于观察买入前基金净值与股价；首次披露日期不是实际成交日。股票为${stock.code.endsWith(".HK") ? "Choice" : "WDS"}${priceFrequencyLabel}未归一化后复权价格，基金为日频F_NAV_ADJUSTED原始值；半年报/年报完整持仓为0才确认退出，季度未列入前十大仍按未知处理。相关性按双方共同日期收益计算。</p>`;
}

function bindHeavyStockChartHover(stock, root = document, selectedStart = null, selectedEnd = null) {
  const svg = root.querySelector(".heavy-stock-chart");
  const target = svg?.querySelector(".heavy-stock-hover-target");
  const crosshair = svg?.querySelector(".heavy-stock-crosshair");
  const priceDot = svg?.querySelector(".heavy-stock-hover-price");
  const navDot = svg?.querySelector(".heavy-stock-hover-nav");
  const card = root.querySelector(".heavy-stock-hover-card");
  if (!svg || !target || !crosshair || !priceDot || !navDot || !card) return;
  const comparable = heavyStockComparableSeries(stock, selectedStart, selectedEnd);
  const { toTime, minTime, maxTime, prices, nav, holdings } = comparable;
  const { width, height, margin } = heavyStockChartGeometry(comparable);
  const plotBottom = height - margin.bottom;
  const nearest = (items, time, field = "date") => items.reduce(
    (best, item) => Math.abs(toTime(item[field]) - time) < Math.abs(toTime(best[field]) - time) ? item : best,
  );
  const range = (items) => {
    const values = items.map((item) => Number(item.value));
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const padding = Math.max((rawMax - rawMin) * 0.1, items === prices ? 0.04 : 0.01);
    return [Math.max(0, rawMin - padding), rawMax + padding];
  };
  const [minPrice, maxPrice] = range(prices);
  const [minNav, maxNav] = range(nav);
  const y = (value, min, max) => margin.top + ((max - value) / Math.max(max - min, 0.01)) * (plotBottom - margin.top);
  const setHoverVisible = (visible) => {
    [crosshair, priceDot, navDot, card].forEach((item) => {
      if (visible) item.removeAttribute("hidden");
      else item.setAttribute("hidden", "");
    });
  };
  const update = (event) => {
    const bounds = svg.getBoundingClientRect();
    const svgX = Math.min(width - margin.right, Math.max(margin.left, ((event.clientX - bounds.left) / bounds.width) * width));
    const time = minTime + ((svgX - margin.left) / (width - margin.left - margin.right)) * (maxTime - minTime);
    const price = nearest(prices, time);
    const navPoint = nearest(nav, toTime(price.date));
    const disclosed = holdings.filter((item) => Number(item.weight) > 0 && toTime(item.report_date) <= toTime(price.date));
    const latestHolding = disclosed.at(-1);
    const exactX = margin.left + ((toTime(price.date) - minTime) / (maxTime - minTime)) * (width - margin.left - margin.right);
    crosshair.setAttribute("x1", exactX);
    crosshair.setAttribute("x2", exactX);
    priceDot.setAttribute("cx", exactX);
    priceDot.setAttribute("cy", y(Number(price.value), minPrice, maxPrice));
    navDot.setAttribute("cx", exactX);
    navDot.setAttribute("cy", y(Number(navPoint.value), minNav, maxNav));
    setHoverVisible(true);
    card.innerHTML = `<strong>${escapeHTML(price.date)}</strong><span>股票后复权价：${Number(price.value).toFixed(2)}</span><span>基金复权净值：${Number(navPoint.value).toFixed(4)}（${escapeHTML(navPoint.date)}）</span>${latestHolding ? `<span>最近披露持仓：${pct(latestHolding.weight, 2)} · ${escapeHTML(latestHolding.report_date)} · ${escapeHTML(latestHolding.disclosure_label)}</span>` : "<span>此前无可见持仓比例</span>"}`;
    card.style.left = `${Math.min(Math.max((exactX / width) * 100, 18), 82)}%`;
  };
  target.addEventListener("pointermove", update);
  target.addEventListener("pointerdown", update);
  target.addEventListener("pointerleave", () => setHoverVisible(false));
}

function heavyStockRangeDates(stock) {
  const comparable = heavyStockComparableSeries(stock);
  return stock.prices.map((item) => item.date).filter((date) => {
    const time = comparable.toTime(date);
    return time >= comparable.absoluteMinTime && time <= comparable.absoluteMaxTime;
  });
}

function renderHeavyStockTrendModule(stock) {
  const dates = heavyStockRangeDates(stock);
  if (dates.length < 2) return renderHeavyStockTrendChartV2(stock);
  const comparable = heavyStockComparableSeries(stock);
  const defaultIndex = Math.max(0, dates.findIndex((date) => comparable.toTime(date) >= comparable.defaultMinTime));
  const startIndex = defaultIndex < 0 ? 0 : defaultIndex;
  const endIndex = dates.length - 1;
  return `<div class="heavy-stock-range-shell" data-default-start="${startIndex}">
    <div class="heavy-stock-range-plot">${renderHeavyStockTrendChartV2(stock, comparable.toTime(dates[startIndex]), comparable.toTime(dates[endIndex]))}</div>
    <div class="nav-zoom-heading nav-zoom-single-heading"><div><strong>观察区间</strong><span>默认首次确认持仓日前6个月；拖动两端可调整</span></div><button type="button" class="heavy-stock-range-reset nav-zoom-reset">恢复默认</button></div>
    <div class="dual-range-control heavy-stock-dual-range" style="--range-start:${(startIndex / endIndex * 100).toFixed(2)}%;--range-end:100%">
      <div class="dual-range-track"><span></span></div>
      <input class="heavy-stock-range-start dual-range-start" type="range" min="0" max="${endIndex}" value="${startIndex}" step="1" aria-label="个股观察起始日期">
      <input class="heavy-stock-range-end dual-range-end" type="range" min="0" max="${endIndex}" value="${endIndex}" step="1" aria-label="个股观察结束日期">
      <div class="dual-range-labels"><span class="heavy-stock-range-start-date">${escapeHTML(dates[startIndex])}</span><small>首次确认持仓日前6个月至最新为默认区间</small><span class="heavy-stock-range-end-date">${escapeHTML(dates[endIndex])}</span></div>
    </div>
  </div>`;
}

function bindHeavyStockRange(stock, root) {
  const shell = root.querySelector(".heavy-stock-range-shell");
  const plot = shell?.querySelector(".heavy-stock-range-plot");
  const range = shell?.querySelector(".heavy-stock-dual-range");
  const startInput = shell?.querySelector(".heavy-stock-range-start");
  const endInput = shell?.querySelector(".heavy-stock-range-end");
  const startLabel = shell?.querySelector(".heavy-stock-range-start-date");
  const endLabel = shell?.querySelector(".heavy-stock-range-end-date");
  const reset = shell?.querySelector(".heavy-stock-range-reset");
  const dates = heavyStockRangeDates(stock);
  if (!shell || !plot || !range || !startInput || !endInput || dates.length < 2) {
    bindHeavyStockChartHover(stock, root);
    return;
  }
  const toTime = (date) => Date.parse(`${date}T00:00:00Z`);
  const lastIndex = dates.length - 1;
  const draw = (source = null) => {
    let start = Number(startInput.value);
    let end = Number(endInput.value);
    if (end - start < 2) {
      if (source === startInput) start = Math.max(0, end - 2);
      else end = Math.min(lastIndex, start + 2);
      startInput.value = String(start);
      endInput.value = String(end);
    }
    range.style.setProperty("--range-start", `${(start / lastIndex * 100).toFixed(2)}%`);
    range.style.setProperty("--range-end", `${(end / lastIndex * 100).toFixed(2)}%`);
    startLabel.textContent = dates[start];
    endLabel.textContent = dates[end];
    plot.innerHTML = renderHeavyStockTrendChartV2(stock, toTime(dates[start]), toTime(dates[end]));
    bindHeavyStockChartHover(stock, plot, toTime(dates[start]), toTime(dates[end]));
  };
  startInput.addEventListener("input", () => draw(startInput));
  endInput.addEventListener("input", () => draw(endInput));
  reset?.addEventListener("click", () => {
    startInput.value = shell.dataset.defaultStart || "0";
    endInput.value = String(lastIndex);
    draw();
  });
  draw();
}

function renderHeavyStockTrendSection(trends) {
  const missing = Array.isArray(trends?.unavailable_stocks) ? trends.unavailable_stocks : [];
  const plotted = trends?.stocks?.length || 0;
  const requested = Number(trends?.requested_stock_count) || plotted + missing.length;
  const coverage = missing.length ? `<p class="heavy-stock-price-coverage" style="margin:0 0 12px;font-size:13px;line-height:1.6;color:var(--muted)">可绘制 ${plotted} / ${requested} 只。暂缺行情：${missing.map((stock) => `${escapeHTML(stock.name || stock.code)}（${escapeHTML(stock.code)}）`).join("、")}。</p>` : "";
  if (!trends?.stocks?.length) return `
    <article class="subpanel heavy-stock-trend-panel">
      <div class="subpanel-heading heavy-stock-trend-control"><div><h3>最新披露前十大：股价、基金净值与持仓</h3><span>本模块统一限定最新报告期真实前十大，不使用后续名次或示例行情补足</span></div></div>
      ${coverage}
      <p class="empty-copy">该基金最新前十大为空、证券代码暂不可定价，或股价与基金净值没有足够的共同历史，因此暂不绘制关系图；其他历史持仓仍可在下方查看持仓轨迹。</p>
    </article>`;
  const tabs = trends.stocks.map((stock, index) => `<button class="heavy-stock-tab ${index === 0 ? "active" : ""}" type="button" role="tab" aria-selected="${index === 0}" data-heavy-stock-code="${escapeHTML(stock.code)}"><small>${String(index + 1).padStart(2, "0")}</small><strong>${escapeHTML(stock.name)}</strong><span>${escapeHTML(stock.code)}</span></button>`).join("");
  return `
    <article class="subpanel heavy-stock-trend-panel">
      <div class="subpanel-heading heavy-stock-trend-control"><div><h3>最新披露前十大：股价、基金净值与持仓</h3><span>点击下方股票标签切换；关系图严格限定最新报告期真实前十大，其他历史持仓只在下方展示持仓轨迹</span></div></div>
      ${coverage}
      <div class="heavy-stock-tabs" role="tablist" aria-label="切换最新披露前十大股票">${tabs}</div>
      <div id="heavy-stock-chart-output" aria-live="polite">${renderHeavyStockTrendChartV2(trends.stocks[0])}</div>
    </article>`;
}

function renderHoldings(analysis, fund) {
  const latest = analysis.latest_top10;
  const history = analysis.holding_history || [];
  const fullComparison = analysis.full_holdings_comparison || { history: [], transitions: [] };
  const latestFull = fullComparison.history?.at(-1);
  const fullSummary = analysis.full_holdings.summary;
  const fullHoldings = analysis.full_holdings.holdings || [];
  const sizeStyle = analysis.size_index_style;
  const valuation = analysis.core_valuation;
  const latestFullTransition = fullComparison.transitions?.at(-1);
  const holdingRows = latest.holdings.map((holding, index) => [
    String(index + 1).padStart(2, "0"),
    `<strong>${escapeHTML(holding.name)}</strong>`,
    escapeHTML(holding.code),
    escapeHTML(holding.industry),
    `<span class="holding-weight">${pct(holding.weight, 2)}</span>`,
    money(holding.characteristics?.market_value),
    num(holding.characteristics?.pe_ttm, 1),
    num(holding.characteristics?.pb_mrq, 1),
    holding.characteristics?.roe_ttm === null || holding.characteristics?.roe_ttm === undefined ? "—" : `${num(holding.characteristics.roe_ttm, 1)}%`,
    holding.characteristics?.growth_ttm_pit === null || holding.characteristics?.growth_ttm_pit === undefined ? "—" : `${num(holding.characteristics.growth_ttm_pit, 1)}%`,
  ]);
  const transitionRows = analysis.rebalancing.transitions.filter(item => item.from_date < item.to_date).slice().reverse().map((item) => [
    `${escapeHTML(item.from_date)} → ${escapeHTML(item.to_date)}`, pct(item.jaccard, 1), `${item.common_count}只`, escapeHTML(item.entered_codes.join("、") || "—"), escapeHTML(item.exited_codes.join("、") || "—"), pct(item.disclosed_weight_change_proxy, 1),
  ]);
  const fullHistoryRows = (fullComparison.history || []).slice().reverse().map((item) => [
    escapeHTML(item.report_date), `${item.holding_count}只`, pct(item.total_weight, 1), pct(item.top10_weight, 1), pct(item.top20_weight, 1), pct(item.tail_beyond_top20_weight, 1), num(item.effective_holding_count, 1), escapeHTML(item.largest_industry), pct(item.largest_industry_weight, 1), escapeHTML(item.announcement_date),
  ]);
  const fullTransitionRows = (fullComparison.transitions || []).slice().reverse().map((item) => {
    const increase = item.top_industry_increase ? `${item.top_industry_increase.industry} ${pct(item.top_industry_increase.change, 1, true)}` : "—";
    const decrease = item.top_industry_decrease ? `${item.top_industry_decrease.industry} ${pct(item.top_industry_decrease.change, 1, true)}` : "—";
    const entered = item.entered?.map((holding) => holding.name).join("、") || "—";
    const exited = item.exited?.map((holding) => holding.name).join("、") || "—";
    return [
      `${escapeHTML(item.from_date)} → ${escapeHTML(item.to_date)}`,
      `${item.previous_holding_count} → ${item.current_holding_count}`,
      pct(item.jaccard, 1),
      pct(item.retained_weight_rate, 1),
      pct(item.disclosed_weight_change_proxy, 1),
      pct(item.industry_weight_change_proxy, 1),
      escapeHTML(increase),
      escapeHTML(decrease),
      escapeHTML(entered),
      escapeHTML(exited),
    ];
  });
  const fullHoldingRows = fullHoldings.map((holding) => [
    String(holding.rank).padStart(2, "0"), `<strong>${escapeHTML(holding.name)}</strong>`, escapeHTML(holding.code), escapeHTML(holding.industry), `<span class="holding-weight">${pct(holding.weight, 2)}</span>`, money(holding.characteristics?.market_value), num(holding.characteristics?.pe_ttm, 1), num(holding.characteristics?.pb_mrq, 1), holding.characteristics?.roe_ttm === null || holding.characteristics?.roe_ttm === undefined ? "—" : `${num(holding.characteristics.roe_ttm, 1)}%`, holding.characteristics?.growth_ttm_pit === null || holding.characteristics?.growth_ttm_pit === undefined ? "—" : `${num(holding.characteristics.growth_ttm_pit, 1)}%`,
  ]);
  const fullChangeRows = (items, direction) => (items || []).map((item) => [
    `<strong>${escapeHTML(item.name)}</strong>`, escapeHTML(item.code), pct(item.change, 2, true), pct(direction === "increase" ? item.current_weight : item.previous_weight, 2),
  ]);
  const fullEntryRows = (items, label) => (items || []).map((item) => [
    `<strong>${escapeHTML(item.name)}</strong>`, escapeHTML(item.code), label, pct(item.weight, 2),
  ]);
  const industryChangeRows = [
    ...(latestFullTransition?.industry_increases || []).map((item) => [escapeHTML(item.industry), "增配", `<span class="value-positive">${pct(item.change, 2, true)}</span>`]),
    ...(latestFullTransition?.industry_decreases || []).map((item) => [escapeHTML(item.industry), "减配", `<span class="value-negative">${pct(item.change, 2, true)}</span>`]),
  ];
  const sizeStyleRows = (sizeStyle?.buckets || []).map((item) => [
    escapeHTML(item.name), `${item.count}只`, pct(item.weight, 1),
  ]);
  const sizeStyleEntries = (sizeStyle?.buckets || [])
    .filter((item) => item.weight > 0)
    .map((item) => [item.name, item.weight]);
  return `
    <div class="panel-intro"><div><p class="eyebrow">HOLDINGS & REBALANCING</p><h2>完整持仓与调仓跟踪</h2></div><p>半年报/年报完整持仓是主分析口径；季度前十大仅用于更高频地跟踪核心观点。</p></div>
    ${renderHeavyStockTrendSection(analysis.heavy_stock_trends)}
    <article class="subpanel core-valuation-panel">
      <div class="subpanel-heading"><div><h3>核心持仓估值特征</h3><span>${escapeHTML(valuation?.scope)} · ${escapeHTML(valuation?.report_date)} · Choice同日截面</span></div><strong class="valuation-label">${escapeHTML(valuation?.label)}</strong></div>
      <div class="research-metric-grid metric-six">
        ${metric("加权PE(TTM)", num(valuation?.weighted_pe_ttm, 1))}
        ${metric("调和PE(TTM)", num(valuation?.harmonic_pe_ttm, 1))}
        ${metric("100倍封顶PE", num(valuation?.capped_weighted_pe_ttm, 1))}
        ${metric("PE中位数", num(valuation?.median_pe_ttm, 1))}
        ${metric("加权PB(MRQ)", num(valuation?.weighted_pb_mrq, 1))}
        ${metric("有效覆盖", pct(valuation?.coverage_of_top10, 1), `${valuation?.valid_count || 0}/${valuation?.total_count || 0}只`)}
      </div>
      <div class="two-column">
        <div class="valuation-reading"><h4>研究解读</h4><p>${escapeHTML(valuation?.interpretation)}</p></div>
        <dl class="fact-list"><div><dt>PE≤20权重</dt><dd>${pct(valuation?.low_pe_weight_share, 1)}</dd></div><div><dt>PE≥40权重</dt><dd>${pct(valuation?.high_pe_weight_share, 1)}</dd></div><div><dt>有效估值占基金净值</dt><dd>${pct(valuation?.valid_weight_to_nav, 1)}</dd></div></dl>
      </div>
      <p class="method-note">${escapeHTML(valuation?.calculation_note)} 本模块描述估值特征，不单独等同成长/价值风格。</p>
    </article>
    <div class="comparison-scope-heading comparison-scope-full"><span>主口径</span><div><h3>半年报/年报完整持仓</h3><p>使用全部披露股票分析集中度、长尾、行业结构、个股增减持和名单迁移，并为后续收益归因提供期初权重。</p></div></div>
    ${fullComparison.history?.length ? `
      <div class="research-metric-grid metric-six">
        ${metric("完整报告期", `${fullComparison.period_count}期`)}${metric("最新持股数", `${fullSummary.holding_count}只`)}${metric("披露股票权重", pct(fullSummary.total_weight, 1))}
        ${metric("前10/前20", `${pct(fullSummary.top10_weight, 1)} / ${pct(fullSummary.top20_weight, 1)}`)}${metric("前20大以外股票占净值", pct(fullSummary.tail_beyond_top20_weight, 1))}${metric("有效持股数", num(fullSummary.effective_holding_count, 1))}
        ${metric("单股≥1%", `${fullSummary.holdings_above_1pct}只`)}${metric("权重中位数", pct(fullSummary.median_holding_weight, 2))}${metric("最大行业", fullSummary.largest_industry)}
      </div>
      <article class="subpanel"><div class="subpanel-heading"><h3>完整持仓大小盘归属</h3><span>${escapeHTML(sizeStyle?.report_date)}历史成分：沪深300=大盘、中证500=中盘、中证1000=小盘</span></div>
        <div class="two-column two-column-wide"><div>${renderBarList(sizeStyleEntries, Math.max(...sizeStyleEntries.map((item) => item[1]), 0.01))}</div><div>${renderTable(["归属", "持股数", "占基金净值"], sizeStyleRows)}</div></div>
        <p class="method-note">港股单列；未进入三个指数的A股归为“其他A股”，不直接等同微盘股。${escapeHTML(sizeStyle?.history_status || "")}</p>
      </article>
      <article class="subpanel"><div class="subpanel-heading"><h3>完整持仓结构轨迹</h3><span>同口径半年报/年报数据</span></div>${renderTable(["报告期", "持股数", "股票权重", "前10", "前20", "前20大以外股票占净值", "有效持股", "最大行业", "行业权重", "公告日"], fullHistoryRows)}</article>
      <article class="subpanel"><div class="subpanel-heading"><h3>最新完整持仓明细</h3><span>报告期${escapeHTML(analysis.full_holdings.report_date)} · 共${fullSummary.holding_count}只 · 窗口内独立滚动</span></div>${renderTable(["排名", "股票", "代码", "行业", "基金净值占比", "总市值", "PE(TTM)", "PB(MRQ)", "ROE(TTM)", "G（净利TTM同比）"], fullHoldingRows, "holdings-table-wrap full-holdings-scroll")}</article>
      ${latestFullTransition ? `<div class="two-column two-column-wide">
        <article class="subpanel"><div class="subpanel-heading"><h3>个股披露权重变化</h3><span>${escapeHTML(latestFullTransition.from_date)} → ${escapeHTML(latestFullTransition.to_date)} · 升权${latestFullTransition.increased_count}只/降权${latestFullTransition.decreased_count}只</span></div>
          <h4>主要权重上升</h4>${renderTable(["股票", "代码", "权重变化", "期末权重"], fullChangeRows(latestFullTransition.increased, "increase"))}
          <h4>主要权重下降</h4>${renderTable(["股票", "代码", "权重变化", "期初权重"], fullChangeRows(latestFullTransition.decreased, "decrease"))}<p class="method-note">披露权重变化同时受买卖和股价涨跌影响，不直接等同真实增减持量。</p></article>
        <article class="subpanel"><div class="subpanel-heading"><h3>新进、退出与行业迁移</h3><span>完整持仓新进${latestFullTransition.entered_count}只/退出${latestFullTransition.exited_count}只，表中各展示前10</span></div>
          ${renderTable(["股票", "代码", "类型", "权重"], [...fullEntryRows(latestFullTransition.entered, "新进"), ...fullEntryRows(latestFullTransition.exited, "退出")])}
          <h4>行业权重变化</h4>${renderTable(["行业", "方向", "权重变化"], industryChangeRows)}</article>
      </div>` : ""}
      <article class="subpanel"><div class="subpanel-heading"><h3>完整持仓变化轨迹</h3><span>新增/退出按净值权重排序</span></div>${renderTable(["区间", "持股数", "两期股票名单重合度", "原权重保留", "披露权重变化", "行业权重变化", "增配行业", "减配行业", "主要新增", "主要退出"], fullTransitionRows)}</article>
    ` : '<p class="empty-copy">暂无两个以上可比的半年报/年报完整持仓。</p>'}
    <div class="comparison-scope-heading"><span>跟踪口径</span><div><h3>季度前十大持仓</h3><p>每季只观察前十大，用于跟踪核心观点；不将其当成完整组合换手。</p></div></div>
    <div class="research-metric-grid metric-six">
      ${metric("调仓类型", fund.rebalancing.style)}${metric("前十大名单重合度（历史平均）", pct(analysis.rebalancing.average_jaccard, 1))}${metric("平均每季新进", `${num(analysis.rebalancing.average_new_count, 1)}只`)}
      ${metric("原核心权重保留", pct(analysis.rebalancing.average_retained_weight_rate, 1))}${metric("前十大起点", pct(analysis.rebalancing.top10_concentration_start, 1))}${metric("最新前十大", pct(latest.summary.top10_weight, 1))}
    </div>
    <div class="two-column two-column-wide">
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>前十大集中度趋势</h3><span>占基金净值</span></div>${renderMiniLineChart(history, [{ key: "top10_concentration", label: "前十大集中度", color: "#0b7774", width: 3 }], "前十大持仓集中度季度变化")}</article>
      <article class="subpanel"><h3>最新季度名单变化</h3><dl class="fact-list"><div><dt>观察区间</dt><dd>${escapeHTML(analysis.quarterly_update?.from_date)} → ${escapeHTML(analysis.quarterly_update?.to_date)}</dd></div><div><dt>新进持仓</dt><dd>${escapeHTML(analysis.quarterly_update?.entered.join("、") || "无")}</dd></div><div><dt>退出持仓</dt><dd>${escapeHTML(analysis.quarterly_update?.exited.join("、") || "无")}</dd></div><div><dt>名单重合</dt><dd>${pct(analysis.quarterly_update?.jaccard, 1)}</dd></div></dl><p class="method-note">名称来自五期前十大持仓映射；未在观察窗出现的证券保留代码。</p></article>
    </div>
    <article class="subpanel"><div class="subpanel-heading"><h3>核心持仓迁移</h3><span>优先展示五期内出现频率高、权重大的14只股票</span></div>${renderHoldingHeatmap(history)}</article>
    <article class="subpanel"><div class="subpanel-heading"><h3>最新披露前十大持仓与基础特征</h3><span>持仓报告期${escapeHTML(latest.report_date)} · 市值/估值/G取同日Choice截面</span></div>${renderTable(["排名", "股票", "代码", "行业", "基金净值占比", "总市值", "PE(TTM)", "PB(MRQ)", "ROE(TTM)", "G（净利TTM同比）"], holdingRows, "holdings-table-wrap heavy-characteristics-table")}</article>
    <article class="subpanel"><div class="subpanel-heading"><h3>季度调仓轨迹</h3><span>权重变化为披露代理，不是真实换手率</span></div>${renderTable(["区间", "两期股票名单重合度", "保留", "新进代码", "退出代码", "披露权重变化"], transitionRows)}</article>
    <div class="calibration-note"><strong>口径关系</strong><p>${escapeHTML(analysis.full_holdings.report_date)}完整持仓覆盖基金净值${pct(fullSummary.total_weight, 1)}，是结构和归因主口径；最新季度前十大只覆盖${pct(latest.summary.top10_weight, 1)}，仅作高频跟踪。</p></div>`;
}

function holdingDimensionName(history, dimension) {
  return history?.dimension_labels?.[dimension] || ({ sector: "板块", level1: "中信一级", level2: "中信二级", level3: "中信三级" })[dimension] || "行业";
}

function renderHoldingSnapshot(period, dimension, scope) {
  if (!period) return '<p class="empty-copy">该报告期暂无持仓明细。</p>';
  if (period.equity_meta?.status === "not_applicable_zero_stock") return '<p class="empty-copy">本报告期末无股票。期内股票买卖与历史披露另列。</p>';
  const entered = new Set((period.entered || []).map((item) => item.code));
  const conflictNote = period.security_conflicts?.length ? '<p class="simulation-warning">同一证券的来源码权重存在冲突，原行保留待核；本期不计算名单变化或合计轨迹。</p>' : "";
  const rows = period.holdings.map((holding) => {
    const status = holding.security_conflict ? '<span class="holding-status-badge">来源冲突待核</span>' : entered.has(holding.code)
      ? `<span class="holding-status-badge entered">${scope === "quarterly" ? "新进前十" : "新进持仓"}</span>`
      : '<span class="holding-status-badge retained">延续</span>';
    return [
      String(holding.rank).padStart(2, "0"),
      `<button class="holding-stock-link" data-holding-stock="${escapeHTML(holding.code)}"><strong>${escapeHTML(holding.name)}</strong></button>`,
      escapeHTML(holding.security_conflict ? holding.source_code : holding.code),
      escapeHTML(holding.classifications?.[dimension] || "未映射"),
      status,
      `<span class="holding-weight" title="${pct(holding.weight, 6)}">${period.equity_meta ? BondEquityFusion.weightLabel(holding.weight) : pct(holding.weight, 2)}</span>`,
      ...(period.equity_meta ? [money(holding.position_market_value_cny), BondEquityFusion.stockQuantity(holding.quantity)] : []),
      money(holding.characteristics?.market_value),
      num(holding.characteristics?.pe_ttm, 1),
      num(holding.characteristics?.pb_mrq, 1),
      holding.characteristics?.roe_ttm === null || holding.characteristics?.roe_ttm === undefined ? "—" : `${num(holding.characteristics.roe_ttm, 1)}%`,
      holding.characteristics?.growth_ttm_pit === null || holding.characteristics?.growth_ttm_pit === undefined ? "—" : `${num(holding.characteristics.growth_ttm_pit, 1)}%`,
    ];
  });
  return conflictNote + renderTable(
    ["排名", "股票", "代码", "行业/板块", "本期状态", "基金净值占比", ...(period.equity_meta ? ["持有市值", "持有股数"] : []), "股票总市值", "PE(TTM)", "PB(MRQ)", "ROE(TTM)", "G（净利TTM同比）"],
    rows,
    `holdings-table-wrap heavy-characteristics-table ${scope === "full" ? "full-holdings-scroll" : ""}`,
  );
}

function renderHoldingChanges(period, scope) {
  if (!period) return "";
  if (period.security_conflicts?.length) return '<p class="method-note">名单变化未计算：同一证券来源权重冲突待核。</p>';
  if (period.comparable===false || (period.comparison_status && period.comparison_status!=='comparable')) return '<p class="method-note">名单变化未计算：本期或上期缺少有效权重、明确零持仓依据或可比披露范围。</p>';
  const pill = (item, kind) => `<button class="holding-change-stock ${kind}" data-holding-stock="${escapeHTML(item.code)}">${escapeHTML(item.name)}<small>${escapeHTML(item.code)}</small></button>`;
  return `<div class="holding-period-changes">
    <div><span>${scope === "quarterly" ? "新进前十" : "新进持仓"}</span><p>${period.entered?.length ? period.entered.map((item) => pill(item, "entered")).join("") : "<em>无</em>"}</p></div>
    <div><span>${scope === "quarterly" ? "退出前十" : "退出持仓"}</span><p>${period.exited?.length ? period.exited.map((item) => pill(item, "exited")).join("") : "<em>无</em>"}</p></div>
  </div>`;
}

function holdingTrajectoryValues(periods, stockCode, scope) {
  return periods.map((period) => {
    const holding = period.holdings.find((item) => comparableSecurityCode(item.code) === comparableSecurityCode(stockCode));
    return {
      report_date: period.report_date,
      value: period.security_conflicts?.some(c=>c.key===comparableSecurityCode(stockCode)) ? null : holding ? (typeof holding.weight==='number' && Number.isFinite(holding.weight) && holding.weight>=0 ? holding.weight : null) : scope === "full" && period.holdings_usable===true ? 0 : null,
      disclosed: Boolean(holding),
    };
  });
}

function renderHoldingTrajectoryChart(periods, stockCode, stockName, scope) {
  if (!periods?.length || !stockCode) return '<p class="empty-copy">请选择股票查看持仓轨迹。</p>';
  const values = holdingTrajectoryValues(periods, stockCode, scope);
  const width = Math.max(920, values.length * 68);
  const height = 380;
  const margin = { top: 28, right: 28, bottom: 88, left: 58 };
  const plotBottom = height - margin.bottom;
  const disclosedValues = values.filter((item) => item.value !== null).map((item) => item.value);
  const max = Math.max(...disclosedValues, 0.01) * 1.12;
  const x = (index) => margin.left + index / Math.max(values.length - 1, 1) * (width - margin.left - margin.right);
  const y = (value) => margin.top + (max - Number(value || 0)) / max * (plotBottom - margin.top);
  const ticks = Array.from({ length: 5 }, (_, index) => max * (4 - index) / 4);
  const segments = values.slice(0, -1).map((item, index) => {
    const next = values[index + 1];
    return item.value !== null && next.value !== null
      ? `<line x1="${x(index)}" y1="${y(item.value)}" x2="${x(index + 1)}" y2="${y(next.value)}" class="chart-line holding-trajectory-line"/>`
      : "";
  }).join("");
  return `<div class="holding-trajectory-chart-wrap">
    <svg class="holding-trajectory-chart" viewBox="0 0 ${width} ${height}" style="min-width:${width}px" role="img" aria-label="${escapeHTML(stockName)}持仓权重连续变化">
      ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${pct(tick, 0)}</text>`).join("")}
      ${segments}
      ${values.map((item, index) => item.value === null
        ? `<circle cx="${x(index)}" cy="${plotBottom}" r="3.5" class="holding-trajectory-missing"/>`
        : `<circle cx="${x(index)}" cy="${y(item.value)}" r="3.5" class="holding-trajectory-point"/>`).join("")}
      ${values.map((item, index) => `<line x1="${x(index)}" y1="${plotBottom}" x2="${x(index)}" y2="${plotBottom + 5}" class="chart-report-tick"/><text x="${x(index)}" y="${plotBottom + 17}" class="industry-trend-date-label" text-anchor="end" transform="rotate(-45 ${x(index)} ${plotBottom + 17})">${escapeHTML(item.report_date)}</text>`).join("")}
      <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${plotBottom}" class="holding-trajectory-crosshair" hidden/>
      <circle r="4.5" class="holding-trajectory-hover-dot" hidden/>
      <rect x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${plotBottom - margin.top}" class="holding-trajectory-hover-target"/>
    </svg>
    <div class="holding-trajectory-hover-card" hidden></div>
  </div>`;
}

function renderHoldingTrajectoryHeatmap(periods, scope, rowLimit = 20, options = {}) {
  if (!periods?.length) return '<p class="empty-copy">暂无可连续比较的持仓披露期。</p>';
  const stocks = new Map();
  periods.forEach((period) => (period.holdings || []).forEach((holding) => {
    const current = stocks.get(holding.code) || { code: holding.code, name: holding.name, values: [], count: 0, max: 0 };
    current.count += 1;
    current.max = Math.max(current.max, Number(holding.weight || 0));
    stocks.set(holding.code, current);
  }));
  const ranked = [...stocks.values()].sort((left, right) => right.count - left.count || right.max - left.max).slice(0, rowLimit);
  const selected = Number.isInteger(options.sortIndex) && options.sortIndex >= 0 && options.sortIndex < periods.length ? options.sortIndex : null;
  const ascending = options.direction === "asc";
  if (selected !== null) {
    const period = periods[selected];
    const weights = new Map(ranked.map((stock) => {
      const conflict = period.security_conflicts?.some(c => c.key === comparableSecurityCode(stock.code));
      const holding = period.holdings.find(item => item.code === stock.code);
      return [stock.code, !conflict && isFiniteValue(holding?.weight) ? Number(holding.weight) : null];
    }));
    // Keep the original stock set and stable ties; unknown weights stay last.
    ranked.sort((left, right) => {
      const a = weights.get(left.code), b = weights.get(right.code);
      if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
      return ascending ? a - b : b - a;
    });
  }
  const scale = Math.max(...ranked.map((item) => item.max), 0.01);
  const rows = ranked.map((stock) => {
    const cells = periods.map((period) => {
      if (period.security_conflicts?.some(c=>c.key===comparableSecurityCode(stock.code))) return '<td class="timeline-heatmap-empty" title="同一证券来源权重冲突；原行保留待核">待核</td>';
      const holding = period.holdings.find((item) => item.code === stock.code);
      if (!holding) {
        const note = scope === "quarterly" ? "未列前十大，不代表持仓为0" : "完整持仓未披露持有";
        return `<td class="timeline-heatmap-empty" title="${escapeHTML(period.report_date)} · ${note}">—</td>`;
      }
      const value = Number(holding.weight || 0);
      const intensity = Math.min(value / scale, 1);
      const alpha = 0.12 + intensity * 0.76;
      const foreground = "#000000"; // Readable across the full translucent teal scale.
      return `<td style="background:rgba(11,119,116,${alpha.toFixed(3)});color:${foreground}" title="${escapeHTML(period.report_date)} · ${escapeHTML(stock.name)} · ${pct(value, 2)}">${pct(value, 1)}</td>`;
    }).join("");
    return `<tr><th scope="row"><button class="timeline-heatmap-row-link" data-holding-stock="${escapeHTML(stock.code)}">${escapeHTML(stock.name)}<small>${escapeHTML(stock.code)}</small></button></th>${cells}</tr>`;
  }).join("");
  return `<div class="timeline-heatmap-wrap"><table class="timeline-heatmap holding-timeline-heatmap"><thead><tr><th>股票</th>${periods.map((period, index) => `<th aria-sort="${index === selected ? (ascending ? 'ascending' : 'descending') : 'none'}"><button type="button" class="heatmap-sort" data-holding-heatmap-sort="${index}" aria-pressed="${index === selected}" aria-label="${escapeHTML(period.report_date)} 按披露权重排序" title="点击按本期披露权重排序">${escapeHTML(period.report_date.slice(2, 7))} ${index === selected ? (ascending ? '↑' : '↓') : '↕'}</button></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div><p class="method-note">按披露出现次数和历史最高权重展示前${ranked.length}只。季度空白仅表示未列前十大；完整持仓空白表示当期完整名单未披露持有。点击股票查看披露权重；已有行情的股票同时联动上方价格图。</p>`;
}

function bindHoldingTrajectoryHover(periods, stockCode, stockName, scope) {
  const wrap = document.querySelector(".holding-trajectory-chart-wrap");
  const svg = wrap?.querySelector(".holding-trajectory-chart");
  const target = svg?.querySelector(".holding-trajectory-hover-target");
  const crosshair = svg?.querySelector(".holding-trajectory-crosshair");
  const dot = svg?.querySelector(".holding-trajectory-hover-dot");
  const card = wrap?.querySelector(".holding-trajectory-hover-card");
  if (!svg || !target || !crosshair || !dot || !card || !periods.length) return;
  const values = holdingTrajectoryValues(periods, stockCode, scope);
  const width = Math.max(920, values.length * 68);
  const height = 380;
  const margin = { top: 28, right: 28, bottom: 88, left: 58 };
  const max = Math.max(...values.filter((item) => item.value !== null).map((item) => item.value), 0.01) * 1.12;
  const x = (index) => margin.left + index / Math.max(values.length - 1, 1) * (width - margin.left - margin.right);
  const y = (value) => margin.top + (max - Number(value || 0)) / max * (height - margin.bottom - margin.top);
  const setVisible = (visible) => [crosshair, dot, card].forEach((item) => visible ? item.removeAttribute("hidden") : item.setAttribute("hidden", ""));
  const update = (event) => {
    const bounds = svg.getBoundingClientRect();
    const rawX = Math.min(width - margin.right, Math.max(margin.left, (event.clientX - bounds.left) / bounds.width * width));
    const index = Math.max(0, Math.min(values.length - 1, Math.round((rawX - margin.left) / (width - margin.left - margin.right) * (values.length - 1))));
    const item = values[index];
    const exactX = x(index);
    crosshair.setAttribute("x1", exactX);
    crosshair.setAttribute("x2", exactX);
    dot.setAttribute("cx", exactX);
    dot.setAttribute("cy", y(item.value));
    dot.classList.toggle("missing", item.value === null);
    card.innerHTML = `<strong>${escapeHTML(item.report_date)}</strong><span>${escapeHTML(stockName)}：${item.value === null ? "未列前十（不代表0%）" : pct(item.value, 2)}</span><span>${scope === "quarterly" ? "季度前十大披露口径" : "半年报/年报完整持仓口径"}</span>`;
    card.style.left = `${Math.min(Math.max(exactX / width * 100, 16), 84)}%`;
    setVisible(true);
  };
  target.addEventListener("pointermove", update);
  target.addEventListener("pointerdown", update);
  target.addEventListener("pointerleave", () => setVisible(false));
}

function bindHoldingAnalysis(analysis) {
  const rawHistory = analysis.holding_analysis_history;
  const history = rawHistory ? {...rawHistory,quarterly:FundResearch.normalizeHoldingPeriods(rawHistory.quarterly),full:FundResearch.normalizeHoldingPeriods(rawHistory.full)} : null;
  const root = document.querySelector("#holding-analysis-interactive");
  if (!history || !root) return;
  const saved = new URLSearchParams(location.search);
  const initialScope = ['quarterly','full'].includes(saved.get('holdingScope')) && history[saved.get('holdingScope')]?.length ? saved.get('holdingScope') : history.default_scope || (history.quarterly?.length ? 'quarterly' : 'full');
  const savedPeriod = (history[initialScope] || []).findIndex(p => p.report_date === saved.get('holdingDate'));
  const state = { scope: initialScope, dimension: 'sector', periodIndex: savedPeriod >= 0 ? savedPeriod : (history[initialScope] || []).length - 1, sortDirection: 'desc', stockCode: comparableSecurityCode(saved.get('holdingStock')) };
  const scopeButtons = [...root.querySelectorAll("[data-holding-scope]")];
  const dimensionButtons = [...root.querySelectorAll("[data-holding-dimension]")];
  const periodSelect = root.querySelector("#holding-period-select");
  const tableOutput = root.querySelector("#holding-table-output");
  const changesOutput = root.querySelector("#holding-changes-output");
  const trendOutput = root.querySelector("#holding-trajectory-output");
  const scopeNote = root.querySelector("#holding-scope-note");
  const periods = () => history[state.scope] || [];
  const stocks = () => {
    const map = new Map();
    periods().forEach((period) => period.holdings.forEach((holding) => {
      const current = map.get(holding.code) || { code: holding.code, name: holding.name, max: 0, count: 0 };
      current.max = Math.max(current.max, Number(holding.weight));
      current.count += 1;
      map.set(holding.code, current);
    }));
    return [...map.values()].sort((left, right) => right.count - left.count || right.max - left.max);
  };
  const bindStockLinks = () => root.querySelectorAll("[data-holding-stock]").forEach((button) => button.addEventListener("click", () => {
    state.stockCode = button.dataset.holdingStock;
    draw();
    const selection = {code:state.stockCode,handled:false};
    window.dispatchEvent(new CustomEvent('fund-heavy-stock-select', {detail:selection}));
    const note = root.querySelector('[data-holding-selection-status]');
    if (note) note.textContent = selection.handled ? '已联动上方股价与基金净值图。' : '当前价格图未覆盖这只历史股票；下方显示其披露权重轨迹。';
  }));
  const draw = () => {
    const currentPeriods = periods();
    state.periodIndex = Math.max(0, Math.min(state.periodIndex, currentPeriods.length - 1));
    const current = currentPeriods[state.periodIndex];
    const stockOptions = stocks();
    if (!state.stockCode || !stockOptions.some((item) => item.code === state.stockCode)) {
      state.stockCode = current?.holdings?.[0]?.code || stockOptions[0]?.code || null;
    }
    scopeButtons.forEach((button) => button.classList.toggle("active", button.dataset.holdingScope === state.scope));
    dimensionButtons.forEach((button) => button.classList.toggle("active", button.dataset.holdingDimension === state.dimension));
    periodSelect.innerHTML = currentPeriods.slice().reverse().map((period, reverseIndex) => {
      const index = currentPeriods.length - 1 - reverseIndex;
      return `<option value="${index}" ${index === state.periodIndex ? "selected" : ""}>${escapeHTML(period.report_date)}</option>`;
    }).join("");
    scopeNote.textContent = state.scope === "quarterly"
      ? "每季真实前十大；表中标注相对上期新进与退出。"
      : "仅使用半年报和年报全部披露股票。";
    if (current?.equity_meta) scopeNote.textContent += " " + BondEquityFusion.snapshotCaption(current.equity_meta);
    const selectedSummary = root.parentElement?.querySelector('[data-equity-holding-summary]');
    if (selectedSummary && current?.security_conflicts?.length) selectedSummary.textContent = `报告期 ${current.report_date} · 同一证券来源权重冲突，摘要未计算；原行保留待核。`;
    else if (selectedSummary && current?.equity_meta) selectedSummary.innerHTML = BondEquityFusion.holdingSummary(current.equity_meta);
    else if (selectedSummary) selectedSummary.textContent = current ? `所选季度前十大 · 报告期 ${current.report_date} · 公告 ${current.announcement_date || '待核'} · 已披露 ${current.holdings.length}只 · 前十大占净值 ${pct(current.total_weight,2)}；完整股票总仓位见最新完整披露。` : '所选报告期暂无披露。';
    tableOutput.innerHTML = renderHoldingSnapshot(current, state.dimension, state.scope);
    changesOutput.innerHTML = renderHoldingChanges(current, state.scope);
    const matrixScroll = trendOutput.querySelector(".timeline-heatmap-wrap")?.scrollLeft || 0;
    const selectedStock = stockOptions.find(item => item.code === state.stockCode);
    trendOutput.innerHTML = (selectedStock ? `<h4>${escapeHTML(selectedStock.name)} · ${escapeHTML(selectedStock.code)}</h4><p role="status" data-holding-selection-status>已选择历史股票；披露权重见下方。</p>${renderHoldingTrajectoryChart(currentPeriods, state.stockCode, selectedStock.name, state.scope)}` : '') + renderHoldingTrajectoryHeatmap(currentPeriods, state.scope, 20, {sortIndex:state.periodIndex, direction:state.sortDirection});
    const matrix = trendOutput.querySelector('.timeline-heatmap-wrap');
    if (matrix) {
      matrix.scrollLeft = matrixScroll;
      const selectedDate = matrix.querySelector('[data-holding-heatmap-sort][aria-pressed="true"]');
      if (selectedDate) {
        const bounds = matrix.getBoundingClientRect(), dateBounds = selectedDate.getBoundingClientRect();
        const left = matrix.querySelector('thead th')?.getBoundingClientRect().right || bounds.left;
        // Keep the selected date visible without moving the page vertically.
        if (dateBounds.right > bounds.right) matrix.scrollLeft += dateBounds.right - bounds.right + 8;
        else if (dateBounds.left < left) matrix.scrollLeft -= left - dateBounds.left + 8;
      }
    }
    if (selectedStock) bindHoldingTrajectoryHover(currentPeriods, state.stockCode, selectedStock.name, state.scope);
    const url = new URL(location.href); url.searchParams.set('holdingScope', state.scope); if (current?.report_date) url.searchParams.set('holdingDate', current.report_date); if (state.stockCode) url.searchParams.set('holdingStock', state.stockCode); window.history.replaceState(null, '', url);
    trendOutput.querySelectorAll('[data-holding-heatmap-sort]').forEach(button => button.addEventListener('click', () => {
      const index = Number(button.dataset.holdingHeatmapSort);
      state.sortDirection = index === state.periodIndex && state.sortDirection === 'desc' ? 'asc' : 'desc';
      periodSelect.value = String(index);
      periodSelect.dispatchEvent(new Event('change'));
    }));
    bindStockLinks();
  };
  scopeButtons.forEach((button) => button.addEventListener("click", () => {
    state.scope = button.dataset.holdingScope;
    state.periodIndex = periods().length - 1;
    state.stockCode = null;
    state.sortDirection = 'desc';
    draw();
  }));
  dimensionButtons.forEach((button) => button.addEventListener("click", () => {
    state.dimension = button.dataset.holdingDimension;
    draw();
  }));
  periodSelect.addEventListener("change", () => {
    state.periodIndex = Number(periodSelect.value);
    const current = periods()[state.periodIndex];
    loadHoldingCharacteristicDates([current?.report_date]).then(() => {
      hydrateHoldingPeriodCharacteristics(current);
      draw();
    });
  });
  draw();
}

function holdingDividendGuide() {
  return `<details class="warm-method holding-dividend-guide"><summary>这些指标能看出持仓股息率吗？</summary>
    <p>实际股息率看现金分红。用报告期末股价作分母，用截至该日近 12 个月已除息的每股税前现金股利作分子。目前持仓表缺少这项分红数据。</p>
    <p>PE 衡量股价相对盈利的倍数，PB 衡量股价相对净资产的倍数。以正盈利股票为例，同期现金分红支付率为 30%、PE 为 10 倍，对应股息率为 3%。同样的 PE，分红政策不同，股息率也会不同。</p>
    <p>若长期 ROE 稳定、增长由留存利润驱动，可估算隐含支付率 ≈ 1 − 长期可持续增速 ÷ ROE。例如 ROE 为 15%、可持续增速假设为 6%、PE 为 10 倍，隐含股息率约为 6%。表中的 G 是历史利润同比，直接代入容易受周期和低基数影响。</p>
    <p>基金层面需逐只匹配现金股息率，按同一期披露持仓权重汇总，并列出有效覆盖率。季度前十大仅代表重仓样本，基金向持有人分红另有独立口径。</p></details>`;
}

function renderHoldingAnalysis(analysis) {
  const latest = analysis.latest_top10;
  const full = analysis.full_holdings;
  const valuation = analysis.core_valuation;
  const history = analysis.holding_analysis_history;
  if (!history) return '<p class="empty-copy">持股历史数据尚未生成。</p>';
  return `
    <div class="panel-intro"><div><p class="eyebrow">HOLDING ANALYSIS</p><h2>持股分析</h2></div><p>前十大和完整持仓均可切换报告期及板块/中信一二三级；估值、ROE与G使用对应报告期时点数据。</p></div>
    ${renderHeavyStockTrendSection(analysis.heavy_stock_trends)}
    <article class="subpanel core-valuation-panel">
      <div class="subpanel-heading"><div><h3>最近可得重仓股估值与盈利能力</h3><span>${escapeHTML(valuation?.scope)} · ${escapeHTML(valuation?.report_date)} · Choice报告期时点</span></div><strong class="valuation-label">${escapeHTML(valuation?.label)}</strong></div>
      <div class="research-metric-grid metric-six">
        ${metric("加权PE(TTM)", num(valuation?.weighted_pe_ttm, 1))}${metric("调和PE(TTM)", num(valuation?.harmonic_pe_ttm, 1))}${metric("100倍封顶PE", num(valuation?.capped_weighted_pe_ttm, 1))}
        ${metric("PE中位数", num(valuation?.median_pe_ttm, 1))}${metric("加权PB(MRQ)", num(valuation?.weighted_pb_mrq, 1))}${metric("加权ROE(TTM)", valuation?.weighted_roe_ttm === null || valuation?.weighted_roe_ttm === undefined ? "—" : `${num(valuation.weighted_roe_ttm, 1)}%`)}
      </div>
      <p class="method-note">PE为TTM；PB为报告期附近最近交易日的MRQ口径；ROE(TTM)按报告期当时已公告财务数据计算。季度前十大未披露股票不能据此判断持仓为0。</p>
      ${holdingDividendGuide()}
    </article>
    <div id="holding-analysis-interactive">
      <div class="industry-analysis-toolbar holding-analysis-toolbar">
        <div class="industry-toggle-group" aria-label="持仓披露范围"><button class="active" data-holding-scope="quarterly">季度前十大</button><button data-holding-scope="full">完整持仓</button></div>
        <div class="industry-toggle-group" aria-label="行业层级"><button class="active" data-holding-dimension="sector">板块</button><button data-holding-dimension="level1">中信一级</button><button data-holding-dimension="level2">中信二级</button><button data-holding-dimension="level3">中信三级</button></div>
      </div>
      <article class="subpanel">
        <div class="subpanel-heading industry-period-control"><div><h3>披露持仓明细与特征</h3><span id="holding-scope-note"></span></div><label><span>报告期</span><select id="holding-period-select"></select></label></div>
        <div id="holding-changes-output"></div><div id="holding-table-output"></div>
      </article>
      <article class="subpanel chart-subpanel">
        <div class="subpanel-heading industry-trend-control"><div><h3>个股连续持仓矩阵</h3><span>连续展示历次披露权重；点击股票联动上方价格与净值</span></div></div>
        <div id="holding-trajectory-output"></div>
      </article>
    </div>
    <div class="calibration-note"><strong>口径关系</strong><p>最新完整持仓（${escapeHTML(full.report_date)}）覆盖基金净值${pct(full.summary.total_weight, 1)}；最新季度前十大（${escapeHTML(latest.report_date)}）覆盖${pct(latest.summary.top10_weight, 1)}。季度轨迹的空点表示未列前十，不代表卖出或持仓为零。</p></div>`;
}

function renderRebalancingTracking(analysis, fund) {
  const history = analysis.holding_history || [];
  const sizeStyle = analysis.size_index_style || {};
  const sizeEntries = (sizeStyle.buckets || []).filter((item) => item.weight > 0).map((item) => [item.name, item.weight]);
  const sizeRows = (sizeStyle.buckets || []).map((item) => [escapeHTML(item.name), `${item.count}只`, pct(item.weight, 1)]);
  const transitionRows = (analysis.rebalancing.transitions || []).filter(item => item.from_date < item.to_date).slice().reverse().map((item) => [
    `${escapeHTML(item.from_date)} → ${escapeHTML(item.to_date)}`,
    pct(item.jaccard, 1),
    `${item.common_count}只`,
    escapeHTML(item.entered_codes.join("、") || "—"),
    escapeHTML(item.exited_codes.join("、") || "—"),
    pct(item.disclosed_weight_change_proxy, 1),
  ]);
  const multiIndex = analysis.multi_index_analysis || {};
  const styleRows = Object.entries(multiIndex.index_names || {})
    .filter(([, name]) => /成长|价值/.test(name))
    .map(([code, name]) => [escapeHTML(name), num(multiIndex.correlations?.["1y"]?.[code], 2), num(multiIndex.correlations?.["3y"]?.[code], 2), num(multiIndex.correlations?.["5y"]?.[code], 2)]);
  return `
    <div class="panel-intro"><div><p class="eyebrow">REBALANCING TRACKING</p><h2>调仓跟踪</h2></div><p>用净值、仓位、规模风格与成长价值指数观察组合变化，不把披露权重变化解释为真实成交。</p></div>
    <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>净值与风格指数跟踪</h3><span>近5年日频有效观察，共同起点归一化为1</span></div>${renderMultiIndexChart(multiIndex, analysis.name)}</article>
    <div class="two-column two-column-wide">
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>股票仓位监控</h3><span>季度报告期口径</span></div>${renderMiniLineChart(analysis.assets.history, [{ key: "stock_to_nav", label: "股票仓位", color: "#0b7774", width: 3 }, { key: "cash_to_nav", label: "现金仓位", color: "#c5913d", width: 2.5 }], "股票与现金仓位季度变化")}</article>
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><h3>季度前十大集中度</h3><span>占基金净值</span></div>${renderMiniLineChart(history, [{ key: "top10_concentration", label: "前十大集中度", color: "#0b7774", width: 3 }], "季度前十大集中度变化")}</article>
    </div>
    <article class="subpanel"><div class="subpanel-heading"><h3>大小盘风格</h3><span>${escapeHTML(sizeStyle.report_date)}完整持仓历史指数成分归属</span></div><div class="two-column two-column-wide"><div>${renderBarList(sizeEntries, Math.max(...sizeEntries.map((item) => item[1]), 0.01))}</div><div>${renderTable(["归属", "持股数", "占基金净值"], sizeRows)}</div></div><p class="method-note">沪深300、中证500和中证1000分别作为大盘、中盘和小盘代理；港股与其他A股单列。</p></article>
    <article class="subpanel"><div class="subpanel-heading"><h3>成长价值风格</h3><span>基金月度收益与成长/价值指数相关性</span></div>${styleRows.length ? renderTable(["风格指数", "近1年", "近3年", "近5年"], styleRows) : '<p class="empty-copy">暂无成长价值指数相关性数据。</p>'}</article>
    <article class="subpanel"><div class="subpanel-heading"><h3>季度调仓轨迹</h3><span>${escapeHTML(fund.rebalancing.style)} · 权重变化为披露代理</span></div>${renderTable(["区间", "两期股票名单重合度", "共同持有", "新出现代码", "未列前十代码", "披露权重变化"], transitionRows)}</article>
    <p class="method-note">季度未进入前十大不代表卖出或持仓为0；“未列前十代码”只描述前十大名单变化。</p>`;
}

function renderFlows(analysis) {
  const flows = analysis.flows;
  const expenses = analysis.expenses;
  const flowRows = flows.quarters.slice().reverse().map((item) => [escapeHTML(item.end_date), shares(item.purchases), shares(item.redemptions), `<span class="${item.net_subscription_shares >= 0 ? "value-positive" : "value-negative"}">${shares(item.net_subscription_shares)}</span>`, pct(item.share_change, 1, true), shares(item.end_shares)]);
  const shareClass = analysis.share_classes;
  return `
    <div class="panel-intro"><div><p class="eyebrow">FLOWS, FEES & CAPACITY</p><h2>资金流、费用与容量观察</h2></div><p>份额申赎、规模和持股占流通股比例结合使用，观察资金压力与交易容量。</p></div>
    <div class="research-metric-grid metric-five">
      ${metric("最新季度净申赎", shares(flows.latest_net_subscription_shares))}${metric("最新份额变化", pct(flows.latest_share_change, 1, true))}${metric("六季度累计净申赎", shares(flows.six_quarter_net_subscription_shares))}${metric("最新净资产", money(analysis.latest_net_asset))}${metric("前十大最大流通股占比", pct(analysis.latest_top10.max_float_share_percent, 3))}
    </div>
    <article class="subpanel"><div class="subpanel-heading"><h3>季度申赎轨迹</h3><span>单位按份额自动换算</span></div>${renderTable(["报告期", "申购", "赎回", "净申赎", "份额变化", "期末份额"], flowRows)}</article>
    <div class="two-column">
      <article class="subpanel"><h3>费用代理</h3><dl class="fact-list"><div><dt>报告期</dt><dd>${escapeHTML(expenses.report_period)}</dd></div><div><dt>管理费支出</dt><dd>${money(expenses.management_expense)}</dd></div><div><dt>托管费支出</dt><dd>${money(expenses.custodian_expense)}</dd></div><div><dt>销售服务费支出</dt><dd>${money(expenses.selling_distribution_expense)}</dd></div><div><dt>总费用/平均净资产代理</dt><dd>${pct(expenses.total_expense_to_average_net_asset_proxy, 2)}</dd></div></dl></article>
      <article class="subpanel"><h3>A/C份额差异</h3>${shareClass ? `<dl class="fact-list"><div><dt>A类代码</dt><dd>${escapeHTML(shareClass.a_code)}</dd></div><div><dt>C类代码</dt><dd>${escapeHTML(shareClass.c_code)}</dd></div><div><dt>A类年化收益</dt><dd>${pct(shareClass.a_annualized_return, 2)}</dd></div><div><dt>C类年化收益</dt><dd>${pct(shareClass.c_annualized_return, 2)}</dd></div><div><dt>年化差</dt><dd>${pct(shareClass.annualized_gap, 2)}</dd></div><div><dt>C类销售服务费率</dt><dd>${pct(shareClass.c_sales_service_rate, 2)}/年</dd></div></dl><p class="method-note">A/C为不同基金代码，通过同一基金家族标识匹配；净值差主要反映份额费用，申购赎回费未纳入。</p>` : '<p class="empty-copy">当前数据未识别到同基金家族的C类份额。</p>'}</article>
    </div>`;
}

function effectCell(value) {
  const className = Number(value) >= 0 ? "value-positive" : "value-negative";
  return `<span class="${className}">${pct(value, 2, true, {preserveSmall:true})}</span>`;
}

const BRINSON_SECTOR_BY_LEVEL1 = {
  "石油石化": "周期", "煤炭": "周期", "有色金属": "周期", "电力及公用事业": "周期", "钢铁": "周期", "基础化工": "周期", "建筑": "周期", "建材": "周期", "交通运输": "周期",
  "轻工制造": "制造", "机械": "制造", "电力设备及新能源": "制造", "国防军工": "制造", "汽车": "制造",
  "商贸零售": "消费", "消费者服务": "消费", "家电": "消费", "纺织服装": "消费", "食品饮料": "消费", "农林牧渔": "消费",
  "医药": "医疗", "银行": "金融", "非银行金融": "金融", "房地产": "金融", "综合金融": "金融",
  "电子": "科技", "通信": "科技", "计算机": "科技", "传媒": "科技",
};

function renderBrinsonAttribution(brinson) {
  return window.ResearchViews.brinson(brinson);
}

function renderAttribution(analysis) {
  return renderBrinsonAttribution(analysis.brinson_manager_tenure);
}

function bindTabs(onActivate = null) {
  const buttons = [...document.querySelectorAll("[data-tab]")];
  const nav=buttons[0]?.closest('.fund-tab-nav');
  if(nav && !nav.parentElement.querySelector('.mobile-analysis-menu')){
    const menu=document.createElement('details');menu.className='mobile-analysis-menu';
    menu.innerHTML='<summary>全部分析</summary><div></div>';
    nav.after(menu);
    menu.addEventListener('toggle',()=>{
      if(!menu.open)return;
      const entries=buttons.filter(button=>!button.hidden && !button.closest('[hidden]'));
      menu.querySelector('div').replaceChildren(...entries.map(button=>{
        const link=document.createElement('button');link.type='button';link.textContent=button.textContent;
        link.onclick=()=>{menu.open=false;button.click();};return link;
      }));
    });
  }
  const panels = [...document.querySelectorAll("[data-panel]")];
  buttons.forEach((button) => button.addEventListener("click", () => {
    const target = button.dataset.tab;
    buttons.forEach((item) => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-selected", String(active));
      item.tabIndex = active ? 0 : -1;
    });
    panels.forEach((item) => {
      const active = item.dataset.panel === target;
      item.classList.toggle("active", active);
      item.hidden = !active;
    });
    if (target === 'overview') panels.find(item=>item.dataset.panel==='overview')?.mountOverview?.();
    if (onActivate && target !== 'overview') void onActivate(target);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", target);
    url.searchParams.delete("navigation");
    try { history.replaceState(null, "", url); } catch (_) { /* standalone file viewer */ }
    const tabNav = button.closest('.fund-tab-nav');
    const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    if (tabNav && tabNav.scrollWidth > tabNav.clientWidth) {
      tabNav.scrollTo({left: Math.max(0, button.offsetLeft - tabNav.clientWidth / 2 + button.offsetWidth / 2), behavior});
    }
    tabNav?.scrollIntoView({behavior, block: 'start'});
  }));
  buttons.forEach((button,index) => {
    button.id=`tab-${button.dataset.tab}`;
    button.setAttribute('aria-controls',`panel-${button.dataset.tab}`);
    button.tabIndex=button.getAttribute('aria-selected')==='true'?0:-1;
    document.querySelector(`[data-panel="${button.dataset.tab}"]`)?.setAttribute('aria-labelledby',button.id);
    button.addEventListener('keydown',event=>{
      const offset=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
      if(!offset && !['Home','End'].includes(event.key)) return;
      event.preventDefault();
      const visible = buttons.filter(b => !b.hidden);
      const next=event.key==='Home'?visible[0]:event.key==='End'?visible.at(-1):visible[(visible.indexOf(button)+offset+visible.length)%visible.length];
      next.focus({preventScroll:true}); next.click();
    });
  });
  const saved = new URLSearchParams(query.get('list')||'');
  const allowed = new URLSearchParams();
  for(const key of ['q','category','period','page','size','subtype','profile','sort','metric','dir','industry','level','view','perPage','scroll','columns','age','data','pool','navDate']) if(saved.has(key)) allowed.set(key,saved.get(key).slice(0,200));
  if(allowed.size) document.querySelectorAll('a[href="index.html#samples"]').forEach(a=>{a.href=`index.html?${allowed}${allowed.has('scroll') ? '' : '#samples'}`;});
  const requested=buttons.find(b=>b.dataset.tab===query.get('tab'));
  if(requested && requested.getAttribute('aria-selected')!=='true') requested.click();
}

function researchSummary(fund, detail) {
  const shard = (Number(fund.code.split(".")[0]) % 64).toString(16);
  const value = window.FUND_RESEARCH_SUMMARIES?.[shard]?.[fund.code] || window.FUND_RESEARCH_SUMMARY?.funds?.[fund.code];
  return value && value.nav_date === fund.performance?.latest_date && value.asset_date === (fund.asset?.report_date || null) && value.latest_nav === detail?.nav?.at(-1)?.[1] ? {...value, ...FundLifecycle.rankSummary(fund)} : null;
}

function loadResearchSummary(code) {
  const shard = (Number(code.split(".")[0]) % 64).toString(16);
  if (window.FUND_RESEARCH_SUMMARIES?.[shard] || window.FUND_RESEARCH_SUMMARY?.funds?.[code]) return FundLifecycle.loadRanks();
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/research_summaries/${shard}.js?v=${DASHBOARD_DATA_VERSION}`, "基金概览", () => {
    if (!window.FUND_RESEARCH_SUMMARIES?.[shard]?.[code]) throw new Error("该基金概览尚未生成，请稍后重试");
  }).then(() => FundLifecycle.loadRanks());
}

function researchNavPreview(detail) {
  const source = genericFundNavPoints(detail);
  if (source.length < 2) return '<p class="empty-copy">净值历史不足。</p>';
  const points = FundResearch.range(source, FundResearch.monthStart(source.at(-1).date, 12));
  return `<div class="overview-nav"><div class="period-switch" aria-label="概览净值区间">${[['3','近3月'],['6','近6月'],['12','近1年'],['all','全部']].map(([key,label])=>`<button data-overview-range="${key}" class="${key==='12'?'active':''}">${label}</button>`).join('')}</div><div data-overview-plot>${renderZoomableNavChart(points,'基金净值','基准',{compactDates:true,deferPlot:true})}</div></div>`;
}
function bindResearchOverview(detail) {
  const overview=page.querySelector('[data-panel="overview"]');
  overview?.addEventListener('click', event => {
    if (!event.target.closest('[data-overview-performance]') || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const tab=page.querySelector('[data-tab="performance"],[data-tab="perf"]');
    if (tab) { event.preventDefault(); tab.click(); tab.focus({preventScroll:true}); }
  });
  const root=page.querySelector('.overview-nav');if(!root)return;
  const source=genericFundNavPoints(detail);if(source.length<2)return;
  const draw=key=>{
    const points=key==='all'?source:FundResearch.range(source,FundResearch.monthStart(source.at(-1).date,Number(key)));
    const plot=root.querySelector('[data-overview-plot]');plot.innerHTML=renderZoomableNavChart(points,'基金净值','基准',{compactDates:true,deferPlot:true});
    root.querySelectorAll('[data-overview-range]').forEach(button=>{button.classList.toggle('active',button.dataset.overviewRange===key);button.setAttribute('aria-pressed',String(button.dataset.overviewRange===key));});
    bindNavChartZoom(points,'基金净值','基准',plot);
  };
  root.querySelectorAll('[data-overview-range]').forEach(button=>button.addEventListener('click',()=>draw(button.dataset.overviewRange)));
  root.querySelector('[data-overview-range="12"]')?.setAttribute('aria-pressed','true');
  const initial=FundResearch.range(source, FundResearch.monthStart(source.at(-1).date,12));
  bindNavChartZoom(initial,'基金净值','基准',root.querySelector('[data-overview-plot]'));
}

function renderResearchOverview(fund, detail, includeChart = true) {
  const previous = new URLSearchParams(location.search).get('returnNavDate');
  const returnLink = FundLifecycle.validDate(previous) ? '<p><a href="'+escapeHTML(detailRoute(fund.code,{navDate:previous,returnNavDate:null}))+'">返回 '+escapeHTML(previous)+' 的观察页</a></p>' : '';
  const s = researchSummary(fund, detail);
  const a = fund.asset || {}, p = fund.performance || {};
  const relative = fund.relative_metrics || {};
  const index = fund.category === 'index-enhanced';
  const bond = ['pure-bond', 'hybrid-bond', 'convertible-bond'].includes(fund.category);
  const convertible = fund.category === 'convertible-bond';
  const change = (v, unit = 'pct') => isFiniteValue(v) ? (unit === 'pct' ? `${v > 0 ? '+' : ''}${num(v * 100, 1)}个百分点` : `${v > 0 ? '+' : ''}${num(v, 2)}x`) : '待比较';
  const rank = !FundLifecycle.currentEligible(fund) ? '已退出当前排名' : isFiniteValue(s?.return_top_pct) ? `同类前${Math.max(1, Math.ceil(s.return_top_pct * 100))}% · ${s.return_top_pct_n}个产品` : '同日同类样本或历史不足';
  const lag = FundResearch.quarterLag(fund.duration?.report_date, a.report_date);
  const duration = FundResearch.durationInfo(fund);
  const durationNote = `${duration.report_date || '暂无数据'}${lag ? ` · 较配置报告滞后${lag}期` : ''} · ${duration.verification}`;
  const historyPoints = genericFundNavPoints(detail);
  const historyStats = performanceStats(historyPoints);
  const ddNote = historyStats ? `可得历史 ${historyPoints[0].date}—${historyPoints.at(-1).date}` : '净值历史不足';
  const yearStart = historyPoints.length ? FundResearch.monthStart(historyPoints.at(-1).date,12) : '';
  const fullYear = historyPoints.length && FundLifecycle.windowValidity(historyPoints[0].date,historyPoints.at(-1).date,12,fund.inception_date).complete;
  const year = fullYear ? FundResearch.range(historyPoints, yearStart) : [];
  const annual = performanceStats(year);
  const returnValue = index ? relative.excess_returns?.['1y'] : annual?.cumulative;
  const windowNote = annual ? year[0].date+' 至 '+year.at(-1).date : '可得净值不足完整一年';
  const tiles = [returnMetric('近1年收益', annual?.cumulative, 2, windowNote),metric('近1年最大回撤',pct(annual?.maxDrawdown,2,false,{preserveSmall:true}),windowNote),metric('合计规模',money(a.net_asset),(a.report_date||'暂无披露')+' · 较上期'+pct(s?.size_change,1,true))];
  if(index) tiles.push(returnMetric('近1年超额收益', relative.excess_returns?.['1y'], 2, '相对跟踪指数'));
  if (index) tiles.push(metric('跟踪误差 / 信息比率', isFiniteValue(relative.tracking_error) && isFiniteValue(relative.information_ratio) ? `${pct(relative.tracking_error, 1)} / ${num(relative.information_ratio, 2)}` : '待计算', fund.tracking_index || '基准行情缺失'));
  else if (bond) tiles.push(metric('杠杆', isFiniteValue(a.leverage) ? num(a.leverage, 2) + 'x' : '—', `总资产 / 净资产 · ${a.report_date || '暂无披露'}`), metric('披露反推久期', isFiniteValue(fund.duration?.value) ? num(fund.duration.value, 2) + '年' : '—', duration.report_date || '暂无披露'));
  if (fund.category === 'pure-bond') {
    tiles.splice(4, 0, '<div class="research-metric" data-model-duration aria-live="polite"><span>模型估计久期</span><strong>—</strong><small>正在读取日度估计…</small></div>');
  }
  else tiles.push(metric('股票仓位', pct(a.stock_weight, 1), `${a.report_date || '暂无披露'} · 较上期${change(s?.stock_change)}`));
  const dates = [['净值', p.latest_date], ['资产配置', a.report_date], ['资产公告', a.announcement_date], ...(fund.category === 'pure-bond' ? [] : [['季度前十大股票', s?.top10_date], ['完整股票持仓', s?.full_date]]), ...(bond ? [['披露反推久期', fund.duration?.report_date]] : [])];
  const recentStock = s?.full_date && s.full_date >= (a.report_date || '');
  const industryText = s?.industry ? `${s.industry} ${pct(s.industry_weight, 1)}（占净值）` : a.stock_weight === 0 ? '无股票持仓 / 不适用' : '无可用完整股票行业披露';
  const signals = [
    ['资产配置', `${a.report_date || '—'} 对比 ${s?.previous_asset_date || '—'}`, `股票 ${change(s?.stock_change)} · 债券 ${change(s?.bond_change)}${bond ? ` · 转债 ${change(s?.convertible_bond_change)}` : ''}`],
    [bond ? '杠杆变化' : '主要A股行业', bond ? `较上期 ${change(s?.leverage_change, 'x')}` : industryText, bond ? `${s?.asset_date || a.report_date || '报告期待核'} · 对比 ${s?.previous_asset_date || '前期待核'} · 总资产 / 净资产` : `${s?.full_date || '暂无披露'} · 同行业较前次完整披露 ${change(s?.industry_change)}`],
    ['完整披露名单变化', s?.previous_full_date ? `新出现 ${s.entry_count}只 · 不再出现 ${s.exit_count}只` : '不足两个完整披露期', s?.previous_full_date ? `${s.previous_full_date} → ${s.full_date}` : '等待前一期完整披露'],
  ];
  if (fund.category === 'pure-bond') signals.splice(0, signals.length,
    ['债券仓位', `${pct(a.bond_weight, 1)} · 较上期 ${change(s?.bond_change)}`, `${a.report_date || '—'} 对比 ${s?.previous_asset_date || '—'} · 占净值`],
    ['杠杆变化', `${isFiniteValue(a.leverage) ? num(a.leverage, 2) + 'x' : '—'} · 较上期 ${change(s?.leverage_change, 'x')}`, '总资产 / 净资产；重仓券与信用归因见组合透视和对标与归因'],
    ['披露反推久期', isFiniteValue(fund.duration?.value) ? `${num(fund.duration.value, 2)}年` : '暂无久期', durationNote]);
  else if (['hybrid-bond','convertible-bond'].includes(fund.category)) signals[0] = ['已披露股票与转债仓位', `股票 ${pct(a.stock_weight, 1)} / 转债 ${pct(a.convertible_bond_weight, 1)}`, `${a.report_date || '—'} · 较上期 股票${change(s?.stock_change)} / 转债${change(s?.convertible_bond_change)}`];
  const risks = [index && !isFiniteValue(relative.tracking_error) ? '跟踪指数行情未补齐，超额、跟踪误差和信息比率待计算。' : '', fund.category === "pure-bond" ? "模型用复权净值和债券指数估计久期。披露久期由报告中的利率敏感性反推。两者口径不同，不能直接用差值判断调仓。" : "", bond && lag ? `披露反推久期比最新资产配置滞后${lag}个季度，采用原报告日期展示。` : '', !recentStock && fund.category !== 'pure-bond' ? '股票披露与配置日期不齐，集中度使用各自披露日期。' : '', '持仓与画像来自公开披露，不是每日真实持仓；规模变化包含市场涨跌，不等于资金净流入。'].filter(Boolean);
  const conclusion = `${fund.subtype || fund.category_label || '基金'}；${isFiniteValue(returnValue) ? `近一年${index ? '超额' : ''}收益${pct(returnValue, 1, true)}` : '完整一年收益或基准数据尚不足'}。${s ? `目前${s.current_drawdown < -1e-8 ? `距可得净值历史高点回撤${pct(s.current_drawdown, 2, false, {preserveSmall:true})}` : '处于可得净值历史高点'}。` : detail.nav_scope?.requested ? '该历史截止日未生成概览摘要。' : '正在核对决策摘要。'}`;
  const content = returnLink+`<div class="research-conclusion"><span>基金概览</span><p>${escapeHTML(conclusion)}</p></div><section class="research-decision-metrics">${tiles.join('')}</section><div class="research-overview-grid"><article class="subpanel research-chart"><div class="subpanel-heading"><h3>净值与回撤</h3><span>区间起点归一 · 悬停查看日期与回撤</span></div>${includeChart ? researchNavPreview(detail) : ""}<p class="method-note">曲线按区间起点归一；<a data-overview-performance href="${escapeHTML(detailRoute(fund.code,{tab:fund.category==='pure-bond'?'perf':'performance'}))}">到业绩表现查看基准对比</a>。历史最大回撤 ${pct(historyStats?.maxDrawdown,2,false,{preserveSmall:true})}（${ddNote}）。近一年同类位置：${escapeHTML(rank)}。</p></article><article class="subpanel research-changes"><h3>最近发生了什么</h3>${signals.map(([title, text, note]) => `<div class="research-signal"><span>${title}</span><strong>${escapeHTML(text)}</strong><small>${escapeHTML(note)}</small></div>`).join('')}${s?.entry_names?.length ? `<p class="method-note">新增重仓：${escapeHTML(s.entry_names.join('、'))}${s.entry_count>s.entry_names.length?`等${s.entry_count}只`:''}。比较相邻两次完整披露名单，不代表实际买入。</p>` : ''}</article></div><details class="research-risk"><summary>数据日期与计算口径</summary><div class="research-freshness" aria-label="各项数据对应日期">${dates.map(([label, date]) => `<span>${label} <b>${escapeHTML(date || (s ? '缓存未记录' : detail.nav_scope?.requested ? '历史摘要未生成' : '摘要同步中'))}</b></span>`).join('')}</div><ul>${risks.map(t => `<li>${escapeHTML(t)}</li>`).join('')}</ul><p>同类位置：按内部基金类别、相同净值截止日、满一年净值历史的至少30个当前产品计算；并列取中秩。仅当前存续截面，不是历史回测。历史画像应在新披露后更新，模型识别须先冻结留档、再用新披露验真。</p></details>`;
  if (fund.category === 'pure-bond') return `<div class="fund-research-overview duration-overview">${content}</div>`;
  if (convertible) return `<div class="cb-research-overview">${content}</div>`;
  if (['active-equity', 'pure-bond', 'hybrid-bond'].includes(fund.category)) return `<div class="fund-research-overview${bond ? '' : ' fund-research-overview-four'}">${content}</div>`;
  return content;
}

function refreshResearchOverviewSummary(overview, fund, detail) {
  const template = document.createElement("template");
  template.innerHTML = renderResearchOverview(fund, detail, false);
  // The chart holds the active range, keyboard focus and pointer selection.
  const sections = [".research-conclusion", ".research-freshness", ".research-decision-metrics",
    ".research-chart > .method-note", ".research-changes", ".research-risk ul"];
  for (const selector of sections) {
    const current = overview.querySelector(selector);
    const next = template.content.querySelector(selector);
    if (!current || !next) continue;
    if (selector === ".research-decision-metrics" && fund.category === 'pure-bond') {
      // Preserve a pending model request and its retry button as the summary arrives.
      const slot = current.querySelector('[data-model-duration]');
      if (slot) next.querySelector('[data-model-duration]')?.replaceWith(slot);
    }
    current.replaceChildren(...next.childNodes);
  }
}

function foldResearchHistory(scope = page) {
  const selector='table:not([data-history-checked])';
  const tables=scope.matches?.(selector)?[scope]:scope.querySelectorAll(selector);
  tables.forEach(table => {
    table.dataset.historyChecked = 'true';
    const rows = [...table.querySelectorAll('tbody tr')];
    const dated = rows.map(row => [row, row.cells[0]?.textContent.trim().match(/^(20\d{2})(?:年|\s|$)/)?.[1]]).filter(([, year]) => year);
    const years = [...new Set(dated.map(([, year]) => year))].sort().reverse();
    if (years.length <= 5) return;
    const older = dated.filter(([, year]) => !years.slice(0, 5).includes(year)).map(([row]) => row);
    const button = document.createElement('button'); button.className = 'history-toggle'; button.type = 'button'; button.setAttribute('aria-expanded', 'false');
    const draw = expanded => { older.forEach(row => { row.hidden = !expanded; }); button.textContent = expanded ? '收起历史 · 只看最近5年' : `展开全部历史（${years.length}年）`; button.setAttribute('aria-expanded', String(expanded)); };
    button.addEventListener('click', () => draw(button.getAttribute('aria-expanded') !== 'true'));
    table.closest('.table-scroll, .table-wrap, .data-table-wrap')?.insertAdjacentElement('beforebegin', button) || table.insertAdjacentElement('beforebegin', button);
    draw(false);
  });
}

function overviewDurationValue(model, code, cutoff) {
  // A historical view must never inherit a later estimate, even from a warm cache.
  const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
  if (!iso(cutoff) || model?.status !== 'ok' || model.code !== code ||
      !Array.isArray(model.dates) || !Array.isArray(model.duration) ||
      model.dates.length !== model.duration.length) return null;
  let latest = null;
  for (let i = 0; i < model.dates.length; i++) {
    const date = model.dates[i], value = model.duration[i];
    if (!iso(date) || (i && date <= model.dates[i - 1])) return null;
    if (date <= cutoff && Number.isFinite(value)) latest = { date, value };
  }
  if (!latest) return null;
  return { date: latest.date, years: latest.value.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) };
}

function bindOverviewDuration(overview, fund, detail) {
  // Share the same per-fund request with the research tab. Keep NAV and disclosure usable on failure.
  const load = async () => {
    const slot = overview.querySelector('[data-model-duration]');
    if (!slot || !overview.isConnected) return;
    const note = slot.querySelector('small');
    note.textContent = '正在读取日度估计…';
    try {
      const model = await loadPureBondKalmanDuration(fund.code);
      if (!model || model.code !== fund.code || !['ok','unavailable'].includes(model.status)) {
        throw new Error('模型数据缺失或基金代码不符');
      }
      const point = overviewDurationValue(model, fund.code, detail.nav?.at(-1)?.[0]);
      slot.querySelector('strong').textContent = point ? point.years + '年' : '—';
      const method=FundResearch.durationM2;
      const m2=method?.matches(model.meta);
      const carry=point && method?.carry(model.meta,point.date);
      const inputs=point && method?.inputCarry(model.meta,point.date);
      note.title=[carry,inputs].filter(Boolean).join('');
      note.textContent = point ? point.date + (m2?' · M2 估计':' · 日度估计') + (carry?' · 部分指数价格沿用前值':'') : '该净值日及以前暂无可用估计';
    } catch (error) {
      note.textContent = '日度估计加载失败 ';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = '重试';
      retry.title = error.message;
      retry.addEventListener('click', load, {once:true});
      note.append(retry);
    }
  };
  void load();
}

function prepareResearchOverview(fund, detail) {
  document.body.classList.add('decision-detail');
  const hero = page.querySelector('.fund-page-hero');
  if (hero) hero.innerHTML = `<div><p class="eyebrow">${escapeHTML(fund.code)} · ${escapeHTML(fund.subtype || fund.category_label)}</p><h1>${escapeHTML(FundResearch.portfolioName?.(fund) || fund.name)}</h1>${sharePresentationNote(fund)}<p class="fund-page-summary">${escapeHTML(fund.fund_company || '')}</p></div><dl class="hero-facts"><div><dt>现任经理</dt><dd>${escapeHTML((fund.manager || []).join('、') || '—')}</dd></div><div><dt>合计规模 · ${escapeHTML(fund.asset?.report_date || '暂无披露')}</dt><dd>${money(fund.asset?.net_asset)}</dd></div></dl>`;
  page.querySelector('.fund-page-metrics')?.remove();
  if (detail.nav_scope) hero?.insertAdjacentHTML('beforeend', `<p class="method-note" role="status" data-nav-scope>净值${detail.nav_scope.requested ? `截止 ${escapeHTML(detail.nav_scope.requested)}；` : ''}实际 ${escapeHTML(detail.nav_scope.first)}—${escapeHTML(detail.nav_scope.last)}。规模与资产配置 ${escapeHTML(fund.asset?.report_date || '日期待核')}；持仓和研究结果仍按各自标注日期。</p>`);
  const nav = page.querySelector('.fund-tab-nav');
  nav.querySelectorAll('button').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
  nav.insertAdjacentHTML('afterbegin', `<button class="active" data-tab="overview" role="tab" aria-selected="true">研究概览</button>`);
  page.querySelectorAll('[data-panel]').forEach(p => { p.hidden = true; p.classList.remove('active'); });
  page.querySelector('.fund-tab-content').insertAdjacentHTML('afterbegin', panel('overview', '', true));
  // One navigation keeps every available analysis directly accessible.
  nav.classList.add('all-functions');
  nav.setAttribute('aria-label', '基金分析功能');
  const overview = page.querySelector('[data-panel="overview"]');
  // Deep links must not build an offscreen multi-decade NAV chart or load a
  // second dataset on the critical path. Mount once, when the tab is visible.
  overview.mountOverview=()=>{
    overview.innerHTML=renderResearchOverview(fund,detail);
    bindResearchOverview(detail);
    delete overview.mountOverview;
    void refreshSummary();
    if(fund.category==='pure-bond')bindOverviewDuration(overview,fund,detail);
  };
  const refreshSummary = () => loadResearchSummary(fund.code).then(() => {
    if (overview.isConnected) refreshResearchOverviewSummary(overview, fund, detail);
  }).catch(error => {
    if (!overview.isConnected) return;
    overview.querySelector('[data-summary-error]')?.remove();
    overview.querySelector('.research-conclusion')?.insertAdjacentHTML('beforeend', `<div data-summary-error><p class="empty-copy">概览补充信息未能加载：${escapeHTML(error.message)}。净值和其他分析仍可查看。</p><button type="button" class="text-button" data-summary-retry>重新加载概览</button></div>`);
    overview.querySelector('[data-summary-retry]')?.addEventListener('click', refreshSummary);
  });
  const requested=query.get('tab');
  if(!requested || requested==='overview' || ![...nav.querySelectorAll('[data-tab]')].some(el=>el.dataset.tab===requested && !el.hidden))overview.mountOverview();
  foldResearchHistory();
  const observer = new MutationObserver(records => {
    for(const record of records){
      if(record.target.closest?.('svg,.mini-line-hover-card,.performance-hover-card'))continue;
      for(const node of record.addedNodes){
        if(node.nodeType===1 && node.namespaceURI!=='http://www.w3.org/2000/svg')foldResearchHistory(node);
      }
    }
  });
  observer.observe(page.querySelector('.fund-tab-content'), {childList: true, subtree: true});
}

function bindPerformanceCharts(detailData, analysis, fundName, benchmarkName) {
  const buttons = [...document.querySelectorAll("[data-nav-range]")];
  if (!buttons.length) return;
  const managerStart = currentManagerTenureStart(analysis.current_managers);
  const performanceNav = detailData.fund_nav || detailData.nav || [];
  const chartNav = detailData.nav || performanceNav;
  const draw = (range) => {
    const selectedPerformance = selectPerformanceRange(performanceNav, range, managerStart);
    const selectedChart = selectPerformanceRange(chartNav, range, managerStart);
    const points = rebaseNavPoints(selectedChart);
    const output = document.querySelector("#nav-chart-output");
    const metrics = document.querySelector("#performance-range-metrics");
    output.innerHTML = renderZoomableNavChart(points, fundName, benchmarkName);
    if (metrics) metrics.innerHTML = renderPerformanceMetricCards(range, selectedPerformance, true, selectedChart, performanceNav[0]?.date);
    bindNavChartZoom(points, fundName, benchmarkName, output);
  };
  buttons.forEach((button) => button.addEventListener("click", () => {
    buttons.forEach((item) => item.classList.toggle("active", item === button));
    draw(button.dataset.navRange);
  }));
  draw("all");
}

function bindBrinsonRange(brinson) {
  window.ResearchViews.bindBrinson(brinson, BRINSON_SECTOR_BY_LEVEL1);
}

function bindBrinsonPeriods(analysis) {
  bindBrinsonRange(analysis.brinson_manager_tenure);
}

function bindHeavyStockTrend(analysis) {
  const panel = document.querySelector(".heavy-stock-trend-panel");
  const output = panel?.querySelector("#heavy-stock-chart-output");
  const buttons = [...(panel?.querySelectorAll("[data-heavy-stock-code]") || [])];
  const trends = analysis.heavy_stock_trends;
  if (!panel || !output || !buttons.length || !trends?.stocks?.length) return;
  const draw = (code) => {
    const comparableCode = comparableSecurityCode(code);
    const stock = trends.stocks.find((item) => comparableSecurityCode(item.code) === comparableCode);
    if (!stock) {
      buttons.forEach(button => {button.classList.remove('active'); button.setAttribute('aria-selected','false');});
      output.innerHTML = `<p class="empty-copy" role="status">${escapeHTML(code)} 不在当前已载入的价格图范围；下方保留历史披露权重。可点击前十大股票切回价格图。</p>`;
      return false;
    }
    buttons.forEach((button) => {
      const active = button.dataset.heavyStockCode === stock.code;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
    });
    output.innerHTML = renderHeavyStockTrendModule(stock);
    bindHeavyStockRange(stock, output);
    return true;
  };
  buttons.forEach((button) => button.addEventListener("click", () => draw(button.dataset.heavyStockCode)));
  bindHeavyStockTrend.selectionCleanup?.();
  const select = event => { if (event.detail) event.detail.handled = draw(event.detail.code); };
  window.addEventListener('fund-heavy-stock-select', select);
  bindHeavyStockTrend.selectionCleanup = () => window.removeEventListener('fund-heavy-stock-select', select);
  const saved = new URLSearchParams(location.search).get('holdingStock');
  draw(saved || trends.stocks[0].code);
}

function renderFund(fund, summaryData, detailData, analysisData, analysis, fundDocuments, canonicalDetail) {
  document.title = `${FundResearch.portfolioName?.(fund) || fund.name}详细分析 · 财富产品部-基金研究系统看板`;
  const managerNames = analysis.current_managers.map((item) => item.name).join("、");
  const catalogFund = canonicalDetail?.fund || (window.FUND_DASHBOARD_CATALOG?.funds || []).find((item) => item.code === fund.code)
    || { code: fund.code, category: "active-equity", name: fund.name };
  page.innerHTML = `
    <a class="back-link" href="index.html#samples">← 返回基金列表</a>
    <section class="fund-page-hero">
      <div>
        <p class="eyebrow">${escapeHTML(fund.code)} · ${escapeHTML(fund.category)}</p>
        <h1>${escapeHTML(FundResearch.portfolioName?.(fund) || fund.name)}</h1>${sharePresentationNote(fund)}
        <p class="fund-page-summary">${escapeHTML(fund.summary)}</p>
        <div class="tag-row">${fund.tags.map((tag) => `<span class="tag">${escapeHTML(tag)}</span>`).join("")}</div>
      </div>
      <dl class="hero-facts"><div><dt>现任经理</dt><dd>${escapeHTML(managerNames)}</dd></div><div><dt>合计规模</dt><dd>${money(analysis.latest_net_asset)}</dd></div><div><dt>数据更新</dt><dd>${escapeHTML(analysisData.analysisDate)}</dd></div></dl>
    </section>
    <section class="fund-page-metrics" aria-label="核心指标">
      ${returnMetric("近1年收益", analysis.period_returns["1y"], 1)}${returnMetric("近5年收益", analysis.period_returns["5y"], 1)}${metric("五年最大回撤", pct(analysis.performance.max_drawdown, 2, false, {preserveSmall:true}))}${metric("最新股票仓位", pct(analysis.assets.latest.stock_to_nav, 1))}${metric("最新前十大集中度", pct(analysis.latest_top10.summary.top10_weight, 1))}
    </section>
    <nav class="fund-tab-nav" aria-label="基金分析板块" role="tablist">${TAB_ITEMS.map(([id, label], index) => `<button class="${index === 0 ? "active" : ""}" data-tab="${id}" role="tab" aria-selected="${index === 0}">${label}</button>`).join("")}</nav>
    <div class="fund-tab-content">
      ${panel("performance", genericPerformancePanel(catalogFund, canonicalDetail, null), true)}
      ${panel("profile", renderActiveEquityProfilePanel(catalogFund))}
      ${panel("assets", renderAssets(analysis))}
      ${panel("industries", renderIndustries(analysis))}
      ${panel("holdings", renderHoldingAnalysis(analysis))}
      ${panel("rebalancing", renderRebalancingTracking(analysis, fund))}
      ${panel("correlation", genericCorrelationLoadingPanel())}
      ${panel("attribution", renderAttribution(analysis))}
      ${panel("documents", genericDocumentsPanel(fund, fundDocuments))}
    </div>
    <section class="data-boundary">
      <div><p class="eyebrow">DATA BOUNDARY</p><h2>数据口径</h2></div>
      <ul>
        <li>净值截止${escapeHTML(analysisData.navAsOf)}；最新前十大报告期${escapeHTML(analysis.latest_top10.report_date)}，公告日${escapeHTML(analysis.latest_top10.announcement_date)}。</li>
        <li>行业和完整持仓统计来自${escapeHTML(analysis.full_holdings.report_date)}年报/半年报，公告日${escapeHTML(analysis.full_holdings.announcement_date)}。</li>
        <li>归一化净值曲线统一与中证800价格指数比较；合同业绩比较基准在业绩页单独列示。</li>
        <li>季度前十大与半年报/年报完整持仓分别纵向比较；均不能识别报告期内全部交易。</li>
        <li>披露持仓归因是静态估算，不是完整业绩归因。</li>
        <li>研究结果不构成基金评级或投资建议。</li>
      </ul>
    </section>`;
  const lazyCorrelation = bindLazyCorrelation(catalogFund);
  prepareResearchOverview(catalogFund, canonicalDetail);
  bindTabs(async (id) => {
    if (id !== "profile") return lazyCorrelation(id);
    const target = document.querySelector('[data-panel="profile"]');
    target.innerHTML = '<p class="loading-state">正在加载披露画像…</p>';
    try { await loadProfileDetails(catalogFund.code); target.innerHTML = renderActiveEquityProfilePanel(catalogFund); }
    catch (error) { target.innerHTML = `<p class="empty-copy">${escapeHTML(error.message)}，再次点击画像可重试。</p>`; }
  });
  bindGenericPerformancePanel(catalogFund, canonicalDetail);
  bindAssetAllocationChart(analysis.assets.history);
  bindIndustryAnalysis(analysis);
  bindHoldingAnalysis(analysis);
  bindBrinsonPeriods(analysis);
  bindHeavyStockTrend(analysis);
  bindMultiIndexChart(analysis.multi_index_analysis, fund.name);
  bindMiniLineCharts();
}

function loadEquityModelAsset(directory, globalName, code, label, validate = null, force = false) {
  if (!/^\d{6}\.(?:OF|SH|SZ)$/.test(code)) return Promise.reject(new Error("模型基金代码无效"));
  const key = `${directory}/${code}`;
  const read = () => {
    const value = window[globalName]?.[code];
    if (!value || typeof value !== 'object') throw new Error(`${label} 内容缺失，请重试`);
    if (validate) validate(value, code);
    return value;
  };
  if(force && window[globalName])delete window[globalName][code];
  if (window[globalName]?.[code]) {
    try { return Promise.resolve(read()); }
    catch (_) { delete window[globalName][code]; }
  }
  if (equityModelAssetPromises.has(key)) return equityModelAssetPromises.get(key);
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/${directory}/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}${force?'&_refresh='+Date.now():''}`, label, read).catch(error => {
    if (window[globalName]) delete window[globalName][code];
    throw error;
  }).finally(() => { equityModelAssetPromises.delete(key); });
  equityModelAssetPromises.set(key, promise);
  return promise;
}

async function loadEquitySimulation(code) {
  const index = await loadDashboardAsset("equity_simulation_index.js");
  if (!index.funds?.[code]) return {index, data: null};
  if (index.funds[code].status !== 'available') return {index, data: index.funds[code]};
  const data = await loadEquityModelAsset('equity_simulation', 'FUND_EQUITY_SIMULATION', code, '原试点持仓模拟');
  return {index, data};
}

async function loadEquityReconstruction(code, includeExtension = true) {
  const index=await loadDashboardAsset('equity_reconstruction_index.js');
  if(index.funds?.[code]?.status!=='available') return {index,data:null};
  const historyData = await loadEquityModelAsset('equity_reconstruction', 'FUND_EQUITY_RECONSTRUCTION', code, '历史重建');
  if (!includeExtension) return {index, data: historyData};
  try {
    const extensionIndex=await loadDashboardAsset('equity_filter_extension_index.js');
    const info=extensionIndex.funds?.[code];
    if(info?.status!=='available') throw new Error(info?.reason||'本基金尚无合格的Filter接续段');
    const extension = await loadEquityModelAsset('equity_filter_extension', 'FUND_EQUITY_FILTER_EXTENSION', code, 'Filter接续段');
    return {index,data:mergeReconstructionExtension(historyData,extension)};
  } catch(error) {
    return {index,data:{...historyData,extension_issue:error.message}};
  }
}

function mergeReconstructionExtension(data, extension) {
  if(extension?.status!=='available') return {...data,extension_issue:extension?.reason||'暂无合格Filter接续段'};
  const tail=extension.segment,last=data.segments.at(-1);
  if(extension.code!==data.code || tail?.method!=='filter' || tail.start!==last?.dates.at(-1) || tail.dates?.[0]!==tail.start || tail.dates.at(-1)!==tail.end || tail.end<=tail.start) throw new Error('Filter与历史末端不一致，未跨缺口连线');
  if(tail.weights.length!==tail.dates.length || tail.weights.some(row=>row.length!==tail.codes.length+tail.buckets.length || row.some(w=>!Number.isFinite(w)||w<0))) throw new Error('Filter接续权重无效');
  return {...data,end:tail.end,as_of:extension.as_of,smoother_end:data.end,filter_start:tail.start,
    filter_available:extension.anchor_available,filter_seam_pp:extension.seam_half_l1_pp,
    segments:[...data.segments,tail],stock_names:{...data.stock_names,...extension.stock_names},
    classifications:{...data.classifications,...extension.classifications}};
}

function reconstructionMethod(segment) {
  return segment.method==='filter'?'Filter（事后重放）':'Smoother（历史重建）';
}

function simulationBasisLabel(basis) {
  return basis==='equity'?'占股票市值':'占基金净资产';
}

function simulationWeight(value, basis, equity) {
  if(!Number.isFinite(value)) return null;
  if(basis!=='equity') return value;
  return Number.isFinite(equity)&&equity>0?value/equity:null;
}

function simulationBasisControl(basis) {
  return `<label>比例口径 <select data-simulation-basis aria-label="持仓比例口径"><option value="nav"${basis!=='equity'?' selected':''}>占基金净资产</option><option value="equity"${basis==='equity'?' selected':''}>占股票市值</option></select></label>`;
}

function simulationDisplayRows(rows, basis) {
  return rows.map(row=>{
    const passiveTotal=Object.values(row.passive_industry).reduce((a,b)=>a+b,0);
    const scale=(groups,total)=>Object.fromEntries(Object.entries(groups).map(([key,w])=>[key,simulationWeight(w,basis,total)]));
    return {...row, stock:row.stock.map(w=>simulationWeight(w,basis,row.equity)),
      passive_stock:row.passive_stock.map(w=>simulationWeight(w,basis,passiveTotal)),
      industry:scale(row.industry,row.equity),passive_industry:scale(row.passive_industry,passiveTotal),
      unidentified:simulationWeight(row.unidentified,basis,row.equity)};
  });
}

function reconstructionDisclosureTotal(data, disclosure) {
  const values=Object.values(disclosure.weights);
  if(!values.every(w=>Number.isFinite(w)&&w>=0)) return null;
  const disclosed=values.reduce((a,b)=>a+b,0);
  if(disclosure.full) return disclosed;
  const asset=window.FUND_DETAIL_DATA?.[data.code]?.asset_history?.find(a=>a.date===disclosure.report_date);
  const equity=disclosure.equity_total ?? disclosure.allocation ?? asset?.stock;
  return Number.isFinite(equity)&&equity>0&&disclosed<=equity+1e-6?equity:null;
}

function reconstructionIndustry(data, code, date, level) {
  if(code.endsWith('.HK')) return '港股';
  const records=data.classifications[code] || [];
  const row=[...records].reverse().find(r=>r[0]<=date);
  return row?.[1]?.[level] || '未映射';
}

function reconstructionPoints(data, view, start, basis='nav') {
  const level=Math.max(0,Number(view)-1), points=[];
  data.segments.forEach((segment,s)=>segment.dates.forEach((date,i)=>{
    if(date<start) return;
    const weights=segment.weights[i], groups={};
    segment.codes.forEach((code,j)=>{
      const key=view==='stocks'?code:reconstructionIndustry(data,code,date,level);
      groups[key]=(groups[key] || 0)+weights[j];
    });
    segment.buckets.forEach((name,j)=>{
      const key=view==='stocks'?'未识别到个股':level===0?name:'未细分行业桶';
      groups[key]=(groups[key] || 0)+weights[segment.codes.length+j];
    });
    const equity=weights.reduce((a,b)=>a+b,0);
    for(const key of Object.keys(groups)) groups[key]=simulationWeight(groups[key],basis,equity);
    points.push({date,groups,segment:s,index:i,equity});
  }));
  return points;
}

function reconstructionColor(label) {
  if(/未识别/.test(label)) return '#778391';
  if(/其他已识别|其余已识别/.test(label)) return '#cbd5db';
  if(/未细分|未映射|其他/.test(label)) return '#abb6c0';
  const colors=['#477e8c','#7ea9a2','#6b83a3','#9aa9c1','#b19a76','#93a57c','#c6ac8c','#9c86a2','#bb8880','#73959b','#899273','#6f809a','#c8a1a5','#aab690','#829bbd','#ceb582'];
  let hash=0; for(const c of label) hash=(hash*31+c.charCodeAt(0))>>>0;
  return colors[hash%colors.length];
}

function reconstructionStackChart(data, points, keys, view, selectedDate, basis='nav', showLegend=true, chartOptions={}) {
  if(!points.length) return '<p class="empty-copy">所选范围没有通过数据质量检查的轨迹。</p>';
  const width=chartOptions.width||(window.innerWidth<=600?420:960), left=48, right=width-15, bottom=280, top=32;
  const first=Date.parse(data.axis_start||points[0].date),last=Date.parse(data.axis_end||points.at(-1).date),other=view==='stocks'?'其余已识别股票':'其他已识别行业';
  // Preserve estimates above 100% and any tall disclosure bars. Never normalize the model to fit the frame.
  const total=weights=>Object.values(weights).reduce((sum,value)=>sum+(Number.isFinite(value)?value:0),0);
  let ceiling=1;
  for(const row of points)ceiling=Math.max(ceiling,total(row.groups));
  if(basis!=='equity')for(const seg of data.segments)for(const d of seg.disclosures){
    if(Date.parse(d.report_date)>=first && Date.parse(d.report_date)<=last)ceiling=Math.max(ceiling,total(d.weights));
  }
  // The interactive explorer reserves cursor headroom and skips empty layers.
  // Static reports keep a label for every layer on both sides of gaps.
  const explorer=chartOptions.interactive===true;
  const high=ceiling>(explorer?1.04:1.050001)?Math.ceil((ceiling+.025)*10)/10:1.05;
  const ticksY=high<=1.05?[0,.25,.5,.75,1]:high<=1.25?[0,.25,.5,.75,1,high]:Array.from({length:6},(_,i)=>high*i/5);
  const x=d=>left+(Date.parse(d)-first)/Math.max(1,last-first)*(right-left), y=v=>bottom-v/high*(bottom-top);
  const labels=[...keys.filter(k=>k!=='债券'),other,...(keys.includes('债券')?['债券']:[])];
  const known=new Set(keys);
  const values=groups=>labels.map(k=>k===other?Math.max(0,Object.entries(groups).reduce((sum,[name,v])=>sum+(known.has(name)?0:v),0)):(groups[k]||0));
  let paths='';
  for(const segment of [...new Set(points.map(p=>p.segment))]) {
    const blocks=[];
    for(const row of points.filter(p=>p.segment===segment)) {
      const previous=blocks.at(-1)?.at(-1);
      if(!previous||(data.coverage_gaps||[]).some(g=>g.start>previous.date&&g.end<row.date)) blocks.push([]);
      blocks.at(-1).push(row);
    }
    for(const rows of blocks) {

    // Each neighboring pair of polygons shares one edge. Accumulate once,
    // preserving the original summation order and every coverage break.
    const edges=Array.from({length:labels.length+1},()=>[]);
    const present=new Set();
    for(const row of rows){
      const pos=x(row.date).toFixed(1)+',';
      let sum=0;
      edges[0].push(pos+y(0).toFixed(1));
      values(row.groups).forEach((weight,k)=>{
        sum+=weight;if(weight!==0)present.add(k);
        edges[k+1].push(pos+y(sum).toFixed(1));
      });
    }
    labels.forEach((key,k)=>{
      if(explorer&&!present.has(k))return;
      const upper=edges[k+1],lower=edges[k].reverse();
      paths+=`<path data-estimation-method="${data.segments[segment].method==='filter'?'filter':'smoother'}" d="M${upper.join(' L')} L${lower.join(' L')} Z" fill="${reconstructionColor(key)}" opacity=".83"><title>${escapeHTML(view==='stocks'?(data.stock_names[key]||key):key)} · ${reconstructionMethod(data.segments[segment])}，${simulationBasisLabel(basis)}</title></path>`;
    });
    }
  }
  const disclosures=new Map();
  data.segments.forEach(s=>s.disclosures.forEach(d=>{if(Date.parse(d.report_date)>=first && Date.parse(d.report_date)<=last) disclosures.set(d.report_date,d);}));
  let truth='';
  for(const d of disclosures.values()) {
    const groups={};
    Object.entries(d.weights).forEach(([code,w])=>{const key=view==='stocks'?code:d.classes[code]?.[Number(view)-1]||'未映射';groups[key]=(groups[key]||0)+w;});
    const denominator=reconstructionDisclosureTotal(data,d), available=basis!=='equity'||(denominator!==null&&denominator>0);
    if(available) for(const key of Object.keys(groups)) groups[key]=simulationWeight(groups[key],basis,denominator);
    const vector=available?values(groups):[], pos=x(d.report_date), kind=d.full?'完整披露真值':'季报前十局部真值（行业是已披露下限）';
    truth+=`<g data-truth-date="${d.report_date}" data-truth-weight-status="${available?'available':'unavailable'}"><title>${d.report_date} ${kind}；${simulationBasisLabel(basis)}${available?'':'；缺少有效股票总仓位，仅标日期、不画比例柱'}；公告/保守可得日 ${d.announcement_date}</title><line x1="${pos}" x2="${pos}" y1="${top-5}" y2="${bottom}" stroke="${d.full?'#17324d':'#826851'}" stroke-dasharray="${d.full?'2 3':'6 4'}" opacity=".5"/>`;
    let cumulative=0;
    vector.forEach((v,k)=>{truth+=`<rect x="${pos-3}" y="${y(cumulative+v)}" width="6" height="${Math.max(0,y(cumulative)-y(cumulative+v))}" fill="${reconstructionColor(labels[k])}" stroke="${d.full?'#17324d':'#fff'}" stroke-width=".8"/>`;cumulative+=v;});
    truth+=`<text x="${pos}" y="20" text-anchor="middle">${d.full?'全':'季'}${available?'':'*'}</text></g>`;
  }
  const grid=ticksY.map(v=>`<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}" stroke="#dce5ea"/><text x="40" y="${y(v)+4}" text-anchor="end">${Math.round(v*100)}%</text>`).join('');
  const tickCount=width===420?3:6;
  const ticks=Array.from({length:tickCount},(_,i)=>{const t=first+(last-first)*i/(tickCount-1);return `<text x="${left+(right-left)*i/(tickCount-1)}" y="307" text-anchor="${i===0?'start':i===tickCount-1?'end':'middle'}">${new Date(t).toISOString().slice(0,10)}</text>`;}).join('');
  const boundary=data.filter_start,showFilter=boundary&&Date.parse(boundary)<=last;
  const boundaryX=showFilter?Math.max(left,x(boundary)):right;
  const methodBand=showFilter?`<g data-filter-boundary="${boundary}"><rect x="${left}" y="282" width="${Math.max(0,boundaryX-left)}" height="5" fill="#477e8c"/><rect x="${boundaryX}" y="282" width="${Math.max(0,right-boundaryX)}" height="5" fill="#b67829"/><line x1="${boundaryX}" x2="${boundaryX}" y1="${top}" y2="${bottom}" stroke="#b67829" stroke-width="2" stroke-dasharray="6 4"/><text x="${left}" y="338">${boundaryX>left?'Smoother':''}</text><text x="${right}" y="338" text-anchor="end">${boundary} 起 · Filter</text><title>左侧Smoother；${boundary}起右侧Filter事后重放。相同行业使用相同颜色与比例轴。</title></g>`:'';
  const coverage=(data.coverage_gaps||[]).map(g=>{
    const a=Math.max(left,x(g.start)),b=Math.min(right,x(g.end)),w=Math.min(right-a,Math.max(2,b-a));
    return `<g data-coverage-gap="${g.kind}" data-gap-start="${g.start}" data-gap-end="${g.end}"><title>${escapeHTML(g.start)} — ${escapeHTML(g.end)}：${escapeHTML(g.label)}</title><rect x="${a}" y="${top}" width="${w}" height="${bottom-top}" fill="#e9eef3" opacity=".86"/><line x1="${a}" x2="${a}" y1="${top}" y2="${bottom}" stroke="#8a99aa" stroke-dasharray="3 4"/>${w>85?`<text x="${a+w/2}" y="${top+28}" text-anchor="middle" fill="#576879">${escapeHTML(g.label)}</text>`:''}</g>`;
  }).join('');
  return `<svg class="reconstruction-chart" viewBox="0 0 ${width} ${showFilter?352:320}" role="img" aria-label="每日持仓同轴堆叠，Smoother与Filter分段标注，${simulationBasisLabel(basis)}，完整与季度局部真值按报告日标注"><title>色带是模型估计，细柱是披露真值；${simulationBasisLabel(basis)}；不跨数据缺口连线</title>${grid}${coverage}${paths}${truth}${methodBand}<line${explorer?' data-review-cursor="true"':''} x1="${x(selectedDate)}" x2="${x(selectedDate)}" y1="${top}" y2="${bottom}" stroke="#17324d" stroke-width="1.5"/>${ticks}</svg>${showLegend?`<div class="reconstruction-legend">${labels.map(k=>`<span><i style="background:${reconstructionColor(k)}"></i>${escapeHTML(view==='stocks'?(data.stock_names[k]||k):k)}</span>`).join('')}</div>`:''}`;
}

function reconstructionPanel(data, options) {
  const basis=options.basis==='equity'?'equity':'nav', basisLabel=simulationBasisLabel(basis);
  const end=data.end, start=options.range==='all'?data.start:(()=>{const d=new Date(end);d.setUTCFullYear(d.getUTCFullYear()-Number(options.range));return d.toISOString().slice(0,10);})();
  // A denominator switch must not repeat all stock-to-industry lookups. Source
  // trajectories are immutable; retain at most four view/range projections.
  const cache=reconstructionPanel.pointCache ||= new WeakMap();
  let projections=cache.get(data);
  if(!projections){projections=new Map();cache.set(data,projections);}
  const projectionKey=`${options.view}|${start}`;
  let rawPoints=projections.get(projectionKey);
  if(!rawPoints){
    rawPoints=reconstructionPoints(data,options.view,start);
    if(projections.size>=4) projections.delete(projections.keys().next().value);
    projections.set(projectionKey,rawPoints);
  }
  const points=basis==='nav'?rawPoints:rawPoints.map(point=>({...point,groups:Object.fromEntries(Object.entries(point.groups).map(([key,value])=>[key,simulationWeight(value,basis,point.equity)]))}));
  const chosen=[...points].reverse().find(p=>p.date<=(options.date||end)) || points[0];
  if(!chosen) return '<p class="empty-copy">所选范围暂无历史轨迹。</p>';
  const sum={}; [...new Map(rawPoints.map(p=>[p.date,p])).values()].forEach(p=>Object.entries(p.groups).forEach(([k,v])=>{sum[k]=(sum[k]||0)+v;}));
  const ordered=Object.keys(sum).filter(k=>sum[k]>1e-5).sort((a,b)=>sum[b]-sum[a]);
  const unresolved=k=>/未细分|未映射|UNKNOWN/.test(k);
  const keys=options.view==='stocks'?[...ordered.filter(k=>k!=='未识别到个股').slice(0,10),'未识别到个股']:options.count==='all'?ordered:[...ordered.filter(k=>!unresolved(k)).slice(0,12),...ordered.filter(unresolved)];
  const label=k=>options.view==='stocks'?(data.stock_names[k]||k):k;
  const segment=data.segments[chosen.segment];
  const currentRows=Object.entries(chosen.groups).sort((a,b)=>b[1]-a[1]);
  const table=renderTable([options.view==='stocks'?'候选股票':'行业',`估计${basisLabel}`],currentRows.map(([k,v])=>[`${escapeHTML(label(k))}${options.view==='stocks'?`<small>${escapeHTML(k)}</small>`:''}`,pct(v,2)]),'table-scroll',10);
  const maxSeam=Math.max(0,...data.seams.map(x=>x.stock_and_bucket_half_l1_pp));
  return `<div class="simulation-head"><div><h2>细行业与个股 · 历史接续 <span class="tag">独立旧研究结果</span></h2><p>查看二、三级行业和候选个股；此处使用旧接续结果，截止日期可能较早，不与“每日估计与复盘”的逐日 Filter 混用。</p></div></div><div class="profile-date-strip"><span>可得轨迹 <strong>${escapeHTML(data.start)} 至 ${escapeHTML(data.end)}</strong></span><span>Smoother 至 <strong>${escapeHTML(data.smoother_end||data.end)}</strong></span>${data.filter_start?`<span>Filter 起点 <strong>${data.filter_start}</strong></span>`:''}</div>
    ${data.filter_start?`<p class="method-note">图下蓝绿色标带：Smoother；金色标带：Filter（事后重放）。以 ${data.filter_start} 完整持仓初始化，信息可得日为 ${escapeHTML(data.filter_available)}；之后按每日行情和净值向前估计，没有用右侧后续收益回修前日权重。</p>`:`<p class="simulation-warning">右端 Filter 尚未接续：${escapeHTML(data.extension_issue||'暂无合格接续数据')}。仅显示实际已有历史，不填补缺口。</p>`}
    ${data.filter_seam_pp>5?`<p class="simulation-warning">边界修订较大：6月末Smoother估计与Filter披露初值相差 ${num(data.filter_seam_pp,2)} 个百分点（股票＋行业桶half-L1）。图上保留跳变，应先核对这一接缝，不能解读为当天真实调仓。</p>`:''}
    <article class="subpanel"><div class="history-controls"><label>堆叠维度 <select data-reconstruction-control="view" aria-label="堆叠维度">${[['1','中信一级行业'],['2','中信二级行业'],['3','中信三级行业'],['stocks','个股前十']].map(([k,v])=>`<option value="${k}"${options.view===k?' selected':''}>${v}</option>`).join('')}</select></label><label>历史范围 <select data-reconstruction-control="range" aria-label="历史范围">${[['1','最近1年轨迹'],['3','最近3年轨迹'],['5','最近5年轨迹'],['all','全部可得轨迹']].map(([k,v])=>`<option value="${k}"${options.range===k?' selected':''}>${v}</option>`).join('')}</select></label>${options.view!=='stocks'?`<label>图例 <select data-reconstruction-control="count" aria-label="行业图例数量"><option value="12"${options.count!=='all'?' selected':''}>主要12类＋其他</option><option value="all"${options.count==='all'?' selected':''}>全部行业</option></select></label>`:''}<label>查看日期 <input type="date" data-reconstruction-control="date" aria-label="重建查看日期" min="${data.start}" max="${data.end}" value="${chosen.date}"></label></div>
    <div class="history-controls">${simulationBasisControl(basis)}<span class="method-note">${basis==='equity'?'分母为全部股票资产，含未识别权益；不按前十或已显示行业归一。':'保留总股票仓位的变化；分母为基金净资产。'}</span></div>${reconstructionStackChart(data,points,keys,options.view,chosen.date,basis)}<p class="method-note">色带为每日模型估计；“全”细柱为完整持仓真值，“季”细柱仅为季度前十真值。行业季度柱是下限，不是整个行业仓位；公告日只在提示中说明，横坐标是报告日。个股前十按所选区间平均占基金净资产权重固定，切换分母不换图例；其余股票与未识别权益分开。${basis==='equity'?'披露柱使用真实股票总仓位作分母；“季*”表示当期分母缺失，仅标日期，不以模型或前十合计替代。':''}</p></article>
    <article class="subpanel"><div class="subpanel-heading"><div><h3>${chosen.date} · ${options.view==='stocks'?'个股模拟明细':'行业模拟明细'} <span class="tag">${reconstructionMethod(segment)}</span></h3><span>${basis==='equity'&&!(chosen.equity>0)?'无有效股票仓位，股票市值口径不适用':`合计 ${pct(Object.values(chosen.groups).reduce((a,b)=>a+b,0),1)}，${basisLabel}`}；股票总仓位 ${pct(chosen.equity,1)}（占基金净资产）</span></div></div>${table}<details><summary>本段实际披露日期与输入</summary>${renderTable(['报告日','信息可得日','披露范围'],segment.disclosures.map(d=>[d.report_date,d.announcement_date,d.full?'完整持仓':'季度前十（局部真值）']),'table-scroll')}</details></article>
    <details class="simulation-method"><summary>研究边界、分段接缝与数据缺口</summary><p>沿用冻结股票＋行业桶研究核心与Q/P/R；历史运行Smoother并融合区间季报，右端只运行同一核心的前向Filter，不调用反向平滑。原试点Filter采用另一既有初始化方案，其留档、对照与验真仍独立保留，不将本轮接续当成调参改善。</p><p>历史分段最大接缝修订为${maxSeam.toFixed(2)}个百分点（股票＋行业桶half-L1）。${data.filter_start?`本次Filter以完整披露重新初始化权重与冻结初始协方差，与Smoother末端差 ${num(data.filter_seam_pp,2)} 个百分点；保留这次边界修订，不用插值抹平。`:''}同轴不表示协方差无缝延续，也不代表准确率。</p><p>信息截止 ${escapeHTML(data.as_of)}。不把6月30日持仓冒充8月31日持仓；后来才公开的锚点使这段Filter属于事后重放，不是当时已留档预测。候选池仍以该完整披露为准，池外新股只能留在未识别权益。二/三级无法拆分的行业桶保留“未细分”。</p><p>此图已吸收可得披露与净值，其贴合程度不是独立持仓验证。原始行情和分类未逐日版本化；无校准的95%区间不展示。</p>${data.issues.length?`<p>未生成历史区间：${data.issues.map(x=>`${escapeHTML(x.start)}—${escapeHTML(x.end)}：${escapeHTML(x.reason)}`).join('；')}</p>`:'<p>该基金所选历史段均通过行情覆盖、权重守恒和协方差检查。</p>'}</details>`;
}

async function loadEquityEventP(code,force=false) {
  await loadDashboardAsset('equity_eventp_index.js',force);
  const index=window.FUND_EQUITY_EVENTP_INDEX;
  if(!index?.funds?.[code]) return {index,data:null};
  const data = await loadEquityModelAsset('equity_eventp', 'FUND_EQUITY_EVENTP', code, 'Event-P全量回测',null,force);
  return {index,data};
}

function eventPPanel(data,index,selectedDate='') {
  const intro=`<div class="simulation-head simulation-view-intro"><div><h2>旧版披露期误差检验（Event-P）</h2><p>这里保留旧试点轨迹。请在“披露核对”查看当前逐日模型的误差。本页仅展示${escapeHTML(data?.name||'当前基金')}。</p><p class="method-note">整套回测数据集覆盖 ${num(index?.requested,0)} 只主动权益基金，其中 ${num(index?.available,0)} 只具有可评分端点；截至 ${escapeHTML(index?.end||'2026-06-30')}，不是当前持仓。</p></div></div>`;
  const boundary='<p class="method-note">按披露可得日向前回放，后续完整持仓仅作同报告期对照。行情使用现有历史数据，未逐日留档，因此不是当时保存的实盘预测。港股和债券分别使用单一指数状态，不能还原其中的个股、个券。</p>';
  if(!data?.endpoints?.length) return intro+`<article class="subpanel"><p>${escapeHTML(data?.issues?.map(x=>typeof x==='string'?x:x.reason).join('；')||'本基金没有有效回测端点。')}</p>${boundary}</article>`;
  const e=data.endpoints.find(x=>x.report===selectedDate)||data.endpoints.at(-1);
  const rows=e.names.map((name,i)=>[name,e.truth[i],e.legacy_industry[i],e.multi_industry[i]]);
  rows.push(['港股',e.true_hk,e.legacy_hk,e.multi_hk],['债券',e.true_bond,e.legacy_bond,e.multi_bond]);
  rows.sort((left,right)=>Math.max(Number(right[1])||0,Number(right[3])||0)-Math.max(Number(left[1])||0,Number(left[3])||0));
  const errors=(key)=>50*e.truth.reduce((sum,w,i)=>sum+Math.abs(w-e[key][i]),0);
  return intro+`<article class="subpanel"><div class="history-controls"><label>完整披露报告期 <select data-eventp-date>${data.endpoints.map(x=>`<option value="${escapeHTML(x.report)}"${x===e?' selected':''}>${escapeHTML(x.report)}</option>`).join('')}</select></label><span>估计日 ${escapeHTML(e.day)} · 披露可得日 ${escapeHTML(e.available)}</span></div><p>A股行业误差（half-L1）：原A股模型 ${num(errors('legacy_industry'),2)} → 含港股/债券模型 ${num(errors('multi_industry'),2)} 个百分点。各A股行业仓位绝对差之和的一半，越低越好，不是准确率。</p><p class="method-note">逐项按完整披露或含港股/债券模型中的较高仓位排序；均占基金净资产。</p>${renderTable(['资产／行业','完整披露','原A股模型','含港股/债券模型'],rows.map(r=>[escapeHTML(r[0]),...r.slice(1).map(w=>pct(w,2))]),'table-scroll',12)}<p class="method-note">原A股模型未设置港股／债券状态，两项显示为零不表示基金真实未持有。债券披露缺失时留空。模型总状态上限为105%，剩余部分不直接当作已核实现金。</p><details class="simulation-method"><summary>检验口径与数据缺口（${data.issues.length}项）</summary>${boundary}<p>${data.issues.length?data.issues.map(x=>escapeHTML(typeof x==='string'?x:[x.start,x.end,x.reason].filter(Boolean).join(' · '))).join('<br>'):'未记录区间缺口。'}</p></details></article>`;
}

function validateFullFilterDaily(data, code) {
  const dateValid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (data?.code !== code || !dateValid(data.end) || !Array.isArray(data.names)
      || data.names.some(name => typeof name !== 'string') || new Set(data.names).size !== data.names.length
      || !Array.isArray(data.segments)) throw new Error('Filter 数据标识或结构无效，请重试');
  for (const segment of data.segments) {
    if (!Array.isArray(segment?.dates) || !segment.dates.length || !Array.isArray(segment.weights)
        || segment.dates.length !== segment.weights.length || !data.names.length
        || segment.dates.some((day, i) => !dateValid(day) || day > data.end || (i > 0 && day <= segment.dates[i - 1]))
        || segment.weights.some(row => !Array.isArray(row) || row.length !== data.names.length || row.some(w => !Number.isFinite(w) || w < 0))) {
      throw new Error('Filter 日期或权重数据无效，请重试');
    }
  }
  return data;
}

function loadFullFilterDaily(code,force=false) {
  return loadEquityModelAsset('equity_filter_daily', 'FUND_FILTER_DAILY', code, '每日 Filter', validateFullFilterDaily,force);
}

function validateCurrentFilterHoldings(data, code) {
  const number=v=>Number.isFinite(v)&&v>=0&&v<=1.05000001;
  if(data?.schema!==1 || data.code!==code || !['available','unavailable'].includes(data.status)) throw new Error('个股估计数据无效，请重试');
  if(data.status==='unavailable') return data;
  const fields=['named_stock_weight','unidentified_A_weight','hk_weight','bond_weight'];
  if(!/^\d{4}-\d{2}-\d{2}$/.test(data.date||'') || data.algorithm_version!=='corrected-v2'
      || data.method!=='kalman_event_p_filter' || data.basis!=='fund_nav' || data.scope!=='named_A_share_candidates_only'
      || !/^[a-f0-9]{64}$/.test(data.segment_signature||'') || !Array.isArray(data.stocks)
      || data.stocks.some(row=>!/^\d{6}\.(SH|SZ|BJ)$/.test(row?.code||'') || typeof row.name!=='string' || !number(row.weight))
      || new Set(data.stocks.map(row=>row.code)).size!==data.stocks.length || fields.some(key=>!number(data[key]))
      || fields.reduce((sum,key)=>sum+data[key],0)>1.05000001
      || Math.abs(data.stocks.reduce((sum,row)=>sum+row.weight,0)-data.named_stock_weight)>1e-10) {
    throw new Error('个股估计日期或权重无效，请重试');
  }
  return data;
}

function loadCurrentFilterHoldings(code,force=false) {
  return loadEquityModelAsset('equity_filter_holdings','FUND_FILTER_HOLDINGS',code,'当前个股估计',validateCurrentFilterHoldings,force);
}

function currentFilterHoldingsPanel(data, daily, pending=false, error='') {
  const head='<h2>模型估计当前持仓</h2><p class="method-note"><strong>卡尔曼滤波估计 · 非实际持仓</strong></p>';
  const shell=content=>`<article class="subpanel current-filter-holdings" data-current-filter-holdings>${head}${content}</article>`;
  if(error) return shell(`<p class="empty-copy" role="alert">${escapeHTML(error)}</p><button type="button" class="text-button" data-model-retry="stocks">重新加载个股估计</button>`);
  if(!data || pending) return shell('<p class="empty-copy" role="status">正在加载个股估计…</p>');
  if(data.status!=='available') return shell(`<p class="empty-copy">${escapeHTML(data.reason||'本基金暂无可用的个股估计。')}</p>`);
  if(!daily) return shell('<p class="empty-copy">等待每日估计数据校验，暂不显示个股权重。</p>');
  const segments=daily.segments.filter(s=>s.dates?.length).sort((a,b)=>b.dates.at(-1).localeCompare(a.dates.at(-1)));
  const latest=segments[0];
  if(!latest || latest.dates.at(-1)!==data.date || latest.input_signature!==data.segment_signature || data.algorithm_version!==daily.algorithm_version || data.code!==daily.code) {
    return shell('<p class="empty-copy" role="status">每日估计与个股估计正在更新，校验一致后显示。</p><button type="button" class="text-button" data-current-filter-refresh>刷新估计</button>');
  }
  const totals=[data.named_stock_weight+data.unidentified_A_weight,data.hk_weight,data.bond_weight];
  const last=latest.weights.at(-1),hk=daily.names.indexOf('港股'),bond=daily.names.indexOf('债券');
  const published=[last.reduce((sum,w,j)=>sum+(j===hk||j===bond?0:w),0),last[hk],last[bond]];
  // Public daily weights are rounded to 6 decimals; the endpoint retains full precision.
  if(!published.every(Number.isFinite)||totals.some((v,i)=>Math.abs(v-published[i])>(i===0?last.length*0.0000005+1e-10:0.0000005+1e-10))) {
    return shell('<p class="empty-copy" role="alert">个股与每日配置权重不一致，暂不显示。</p><button type="button" class="text-button" data-current-filter-refresh>刷新估计</button>');
  }
  const rows=data.stocks.filter(row=>row.weight>0).slice().sort((a,b)=>b.weight-a.weight||a.code.localeCompare(b.code));
  const tableRows=rows.map(row=>[escapeHTML(row.name),escapeHTML(row.code),pct(row.weight,2)]);
  const table=items=>renderTable(['股票名称','股票代码','估计权重'],items,'table-scroll');
  const tableHTML=table(tableRows.slice(0,10))+(rows.length>10?`<details class="current-filter-holdings-more"><summary>其余 ${rows.length-10} 只股票</summary>${table(tableRows.slice(10))}</details>`:'');
  return shell(`<p class="simulation-date-note">估计日期：<strong>${escapeHTML(data.date)}</strong>${data.date<daily.end?` · 结果尚未更新至 ${escapeHTML(daily.end)}`:''}</p>
    <p class="method-note">仅估计已披露候选 A 股，无法识别未披露的新股票；权重占基金净值。</p>
    ${rows.length?tableHTML:'<p class="empty-copy">本期模型未给出正权重的候选 A 股。</p>'}
    <p class="method-note">个股估计合计 ${pct(data.named_stock_weight,2)} · 未细分至个股的 A 股 ${pct(data.unidentified_A_weight,2)} · 港股 ${pct(data.hk_weight,2)} · 债券 ${pct(data.bond_weight,2)}</p>`);
}

// Coverage comes from actual segment bounds, never interpolated model weights.
function comparisonCoverage(segments, referenceDates, start, end, method, declaredEnd='', issues=[]) {
  const shift=(date,days)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
  const datePattern=/^\d{4}-\d{2}-\d{2}$/;
  const failures=issues.filter(i=>i&&typeof i==='object').map(i=>({
    start:datePattern.test(i.reason||'')?i.reason:i.start,
    end:i.end||segments.find(s=>s.start===i.start)?.end||declaredEnd||end
  })).filter(i=>datePattern.test(i.start||'')&&datePattern.test(i.end||''));
  const failed=(a,b)=>failures.some(i=>i.start<=b&&i.end>=a);
  const allDates=new Set(segments.flatMap(s=>s.dates||[]));
  const missingReference=referenceDates.filter(d=>!allDates.has(d));
  const spans=[];
  for(const segment of segments) {
    if(!segment.dates?.length) continue;
    let first=segment.dates[0],last=first;
    for(const day of segment.dates.slice(1)) {
      const a=shift(last,1),b=shift(day,-1);
      if(a<=b && (missingReference.some(d=>d>=a&&d<=b)||failed(a,b))) {
        spans.push({start:first,end:last});first=day;
      }
      last=day;
    }
    spans.push({start:first,end:last});
  }
  spans.sort((a,b)=>a.start.localeCompare(b.start));
  const merged=[];
  for(const span of spans) {
    const last=merged.at(-1);
    if(last && span.start<=last.end) last.end=span.end>last.end?span.end:last.end;
    else merged.push({...span});
  }
  const gaps=[];
  const add=(from,to,kind,terminal=false)=>{
    const a=from<start?start:from,b=to>end?end:to;
    if(a>b) return;
    const expected=referenceDates.some(d=>d>=a&&d<=b);
    // Do not mistake normal weekends/holidays for gaps. Explicit failures,
    // a missing known session, or an unproduced declared end take precedence.
    if(!expected && !failed(a,b) && !terminal && Date.parse(b)-Date.parse(a)<14*86400000) return;
    gaps.push({start:a,end:b,kind,label:kind==='pending'?'等待后续完整披露':kind==='leading'?'尚无可用估计':'此段暂无有效估计'});
  };
  if(!merged.length) return [{start,end,kind:'missing',label:'暂无合格轨迹'}];
  add(start,shift(merged[0].start,-1),'leading');
  merged.forEach((span,i)=>{if(i)add(shift(merged[i-1].end,1),shift(span.start,-1),'missing');});
  const last=merged.at(-1).end;
  const complete=declaredEnd && Date.parse(declaredEnd)-Date.parse(last)<=4*86400000;
  add(shift(last,1),end,method==='smoother'&&complete?'pending':'missing',Boolean(declaredEnd&&end>last));
  return gaps;
}

function comparisonPoint(points,date,gaps) {
  if(gaps.some(g=>date>=g.start&&date<=g.end)) return null;
  let low=0,high=points.length;
  while(low<high){
    const mid=(low+high)>>>1;
    if(points[mid].date<=date)low=mid+1;else high=mid;
  }
  return low?points[low-1]:null;
}

function comparisonIssueText(issue) {
  if(typeof issue==='string') return issue;
  let reason=issue.reason||issue.error||'数据不足';
  if(/^\d{4}-\d{2}-\d{2}$/.test(reason)) reason=`${reason} 起行情或收益输入未通过完整性检查，区间估计中断`;
  if(reason==='No already-available full anchor') reason='该期间没有满足模型协议、当时已公布的完整持仓锚点';
  reason=reason.replace(/^Candidate count (\d+) exceeds frozen compute limit$/, '候选股票 $1 只，超过当前模型计算上限').replace(/^Input holding price coverage ([\d.]+)% below frozen minimum$/, '持仓行情覆盖率 $1%，低于模型要求的最低覆盖率');
  return [issue.start&&`${issue.start}${issue.end?' — '+issue.end:''}`,reason].filter(Boolean).join('：');
}

function fullFilterComparison(historical,daily,options,error='') {
  const valid=daily?.segments||[],history=historical?.segments?.filter(s=>s.method!=='filter')||[];
  const smootherIssues=historical?.issues||options.smootherIssues||[];
  const historyDates=history.flatMap(s=>s.dates).sort(),dailyDates=valid.flatMap(s=>s.dates).sort();
  const intro='<div class="simulation-view-intro"><h2>基金的钱大致投向了哪里？</h2><p>上图用后来公布的持仓回看过去，下图按每一天已公布的资料逐日估计。两图都是估计，不是基金实时公布的持仓。</p></div>';
  const emptyChart=method=>{
    const isHistory=method==='smoother',label=isHistory?'历史复盘':'每日估计',dates=isHistory?historyDates:dailyDates;
    const pending=isHistory?options.smootherPending:options.dailyPending;
    const failure=isHistory?options.smootherError:(options.dailyError||error);
    let state='unavailable',message=`这只基金暂时没有${label}结果。`;
    if(pending){state='loading';message=`正在加载${label}，请稍候…`;}
    else if(failure){state='error';message=`${label}没有加载成功，可以重新试一次。`;}
    else if(dates.length){state='out-of-range';message=`当前时间范围内没有${label}。已有结果为 ${dates[0]} 至 ${dates.at(-1)}，可选择“全部历史”查看。`;}
    else if(isHistory){
      const reasons=smootherIssues.map(comparisonIssueText).join('；');
      if(reasons.includes('包含港股或其他非A股')&&reasons.includes('未验证跨市场收益')) message='历史复盘暂未覆盖这类含港股／其他非A股持仓的基金，可先查看下方每日估计。';
    }
    return `<div class="simulation-empty-card" data-model-state="${state}"${state==='loading'?' role="status"':state==='error'?' role="alert"':''}><p>${escapeHTML(message)}</p>${failure?`<button type="button" class="text-button" data-model-retry="${isHistory?'smoother':'daily'}">重新加载${label}</button><details class="simulation-method"><summary>查看加载失败原因</summary><p>${escapeHTML(failure)}</p></details>`:''}</div>`;
  };
  const targetEnd=daily?.end||historical?.end||'';
  const availableDates=[...historyDates,...dailyDates].filter(d=>!targetEnd||d<=targetEnd).sort();
  const issueDetails=()=>`<details class="simulation-method"><summary>${options.smootherPending||options.dailyPending?'查看数据加载状态':options.smootherError||options.dailyError||error?'查看加载情况与说明':'查看没有结果的原因'}</summary><p><strong>历史复盘：</strong>${escapeHTML(smootherIssues.map(comparisonIssueText).join('；')||(options.smootherPending?'正在加载，暂不能判断。':options.smootherError?'数据未能加载，请重试。':'尚无结果，未提供具体原因。'))}</p><p><strong>每日估计：</strong>${escapeHTML((daily?.issues||[]).map(comparisonIssueText).join('；')||daily?.summary?.reason||(options.dailyPending?'正在加载，暂不能判断。':options.dailyError||error?'数据未能加载，请重试。':'尚无结果，未提供具体原因。'))}</p></details>`;
  if(!availableDates.length) return `${intro}<article class="subpanel" data-comparison-chart="smoother"><h3>历史复盘：事后回看</h3>${emptyChart('smoother')}</article><article class="subpanel" data-comparison-chart="filter"><h3>每日估计：跟踪近期变化</h3>${emptyChart('filter')}</article>${daily?.end?`<p class="simulation-date-note">本次数据截止 ${escapeHTML(daily.end)}。没有结果不表示仓位为 0。</p>`:''}${issueDetails()}`;
  const end=targetEnd||availableDates.at(-1),begin=availableDates[0];
  const start=options.range==='all'?begin:(()=>{const d=new Date(end);d.setUTCFullYear(d.getUTCFullYear()-Number(options.range));return [begin,d.toISOString().slice(0,10)].sort().at(-1);})();
  const date=options.date&&options.date>=start&&options.date<=end?options.date:end;
  const topData={...historical,segments:history,axis_start:start,axis_end:end,filter_start:null};
  const bottomData={segments:valid.map(s=>({...s,method:'filter',disclosures:[]})),stock_names:{},axis_start:start,axis_end:end};
  const upper=historical?reconstructionPoints(topData,'1',start).filter(p=>p.date<=end):[];
  const lower=valid.flatMap((s,i)=>s.dates.map((d,j)=>({date:d,groups:Object.fromEntries(daily.names.map((n,k)=>[n,s.weights[j][k]])),segment:i}))).filter(p=>p.date>=start&&p.date<=end);
  // Both charts show percent of NAV; bond/HK sleeves stay explicitly named.
  const totals={};[...upper,...lower].forEach(p=>Object.entries(p.groups).forEach(([k,v])=>totals[k]=(totals[k]||0)+v));
  const keys=Object.keys(totals).filter(k=>totals[k]>1e-6).sort((a,b)=>totals[b]-totals[a]);
  // NAV may contain weekend report valuations. Only index-observed sessions
  // are additional calendar evidence; do not fetch extra assets just for this.
  const marketDates=new Set((window.FUND_COMMON_BENCHMARKS?.benchmarks?.['000906.SH']?.series||[]).map(row=>row[0]));
  const navDates=(window.FUND_DETAIL_DATA?.[daily?.code||historical?.code]?.nav||[]).map(row=>row[0]).filter(d=>d>=start&&d<=end&&marketDates.has(d));
  const referenceDates=[...new Set([...availableDates,...navDates])].sort();
  const lastHistorical=historyDates.at(-1);
  const hasUnbuiltTail=smootherIssues.some(issue=>issue.end>lastHistorical||issue.start>=lastHistorical);
  topData.coverage_gaps=comparisonCoverage(history,referenceDates,start,end,'smoother',hasUnbuiltTail?'':historical?.end,smootherIssues);
  bottomData.coverage_gaps=comparisonCoverage(valid,referenceDates,start,end,'filter',daily?.end||'',daily?.issues||[]);
  const coverageNote=(data,points)=>{
    if(!points.length)return '';
    const pending=data.coverage_gaps.find(g=>g.kind==='pending');
    const missing=data.coverage_gaps.some(g=>g.kind!=='pending');
    return `<p class="simulation-date-note">图中结果：${escapeHTML(points[0].date)} 至 ${escapeHTML(points.at(-1).date)}。${pending?` ${escapeHTML(pending.start)} 起尚未复盘，需要后续公布的完整持仓。`:''}${missing?' 灰色部分暂时没有结果，不表示仓位为 0。':''}</p>`;
  };
  const chart=(data,points,label)=>points.length?reconstructionStackChart(data,points,keys,'1',date,'nav',false).replace('每日持仓同轴堆叠，Smoother与Filter分段标注',label+' 独立时间轴逐日持仓'):emptyChart(label==='Smoother'?'smoother':'filter');
  const a=comparisonPoint(upper,date,topData.coverage_gaps),b=comparisonPoint(lower,date,bottomData.coverage_gaps);
  // The chart keeps a stable legend order. The date table prioritizes that day's weights.
  const tablePoint=b||a;
  const tableKeys=tablePoint?[...keys].sort((left,right)=>(tablePoint.groups[right]||0)-(tablePoint.groups[left]||0)):keys;
  const tableOrder=b?'按“每日估计”的占比从高到低排列':a?(options.dailyPending?'每日估计正在加载，暂按历史复盘的占比排列':options.dailyError||error?'每日估计加载失败，暂按历史复盘的占比排列':'这一天没有每日估计，暂按历史复盘的占比排列'):'这一天两图都没有结果，“—”表示未能估计，不是 0';
  const historyStatusDate=a?.date||(options.smootherPending?'正在加载':options.smootherError?'加载失败':'这一天没有结果');
  const dailyStatusDate=b?.date||(options.dailyPending?'正在加载':options.dailyError||error?'加载失败':'这一天没有结果');
  const legendKeys=[...keys.filter(k=>k!=='债券'),'其他已识别行业',...(keys.includes('债券')?['债券']:[])];
  const sharedLegend=`<details class="simulation-shared-legend"><summary>查看颜色代表的行业或资产（${legendKeys.length}项）</summary><div class="reconstruction-legend">${legendKeys.map(k=>`<span><i style="background:${reconstructionColor(k)}"></i>${escapeHTML(k)}</span>`).join('')}</div></details>`;
  const gaps=data=>data.coverage_gaps.map(g=>`${g.start} 至 ${g.end}：${g.label}`).join('；')||'当前范围未发现缺少结果的时段。';
  return `${intro}
    <div class="history-controls"><label>时间范围 <select data-reconstruction-control="range" aria-label="上下对照历史范围">${[['all','全部历史'],['1','最近1年'],['3','最近3年'],['5','最近5年']].map(([v,l])=>`<option value="${v}"${options.range===v?' selected':''}>${l}</option>`).join('')}</select></label><label>明细日期（图中竖线） <input type="date" data-reconstruction-control="date" aria-label="上下对照日期" min="${start}" max="${end}" value="${date}"></label></div>
    <p class="simulation-reading-guide">同一种颜色表示同一行业或资产，色带越厚，占比越大。例如估计为 20%，表示模型认为基金每 100 元净资产中，约有 20 元投向这一类。两图的日期和刻度相同，可以上下对照。</p>${sharedLegend}
    <article class="subpanel" data-comparison-chart="smoother"><h3>历史复盘：事后回看</h3><p class="simulation-chart-description">用后来公布的持仓，回头估计过去的配置。</p>${coverageNote(topData,upper)}${chart(topData,upper,'Smoother')}</article>
    <article class="subpanel" data-comparison-chart="filter"><h3>每日估计：跟踪近期变化</h3><p class="simulation-chart-description">按每一天已公布的资料，估计当时的配置。${daily?.end?`本次数据截止 ${escapeHTML(daily.end)}。`:''}</p>${coverageNote(bottomData,lower)}${chart(bottomData,lower,'Filter')}</article>
    <article class="subpanel"><h3>${date} · 配置明细</h3><p class="method-note">${tableOrder}；共 ${tableKeys.length} 项${tableKeys.length>12?'，先显示 12 项，可展开查看全部':''}。</p><p class="simulation-date-note">对应结果日期：历史复盘 ${historyStatusDate}；每日估计 ${dailyStatusDate}。休市日显示最近一个有结果的日期；缺数据的时段仍留空。</p>${renderTable(['行业 / 资产','历史复盘','每日估计'],tableKeys.map(k=>[escapeHTML(k),a?(['港股','债券'].includes(k)&&!Object.hasOwn(a.groups,k)?'—':pct(a.groups[k]||0,2)):'—',b?pct(b.groups[k]||0,2):'—']),'table-scroll',12)}</article>
    <details class="simulation-method"><summary>怎么看披露标记、空白和计算方法？</summary><p>色带是估计，细柱是基金公布的持仓：“全”表示完整披露，“季”只包含季报前十大持仓，不能当作全部持仓。所有比例都占基金净资产，债券显示在最上层；“—”和图中没有结果的时段不表示零仓位。</p><p>历史复盘使用 Smoother；每日估计使用 Event-P Filter（港股＋债券版）。两种方法的起点和可估计资产不同，图中差异不全是后来披露造成的。港股和债券只估计总体占比，不能还原其中的个股、个券；历史复盘未单独估计的港股和债券显示为“—”。历史行情没有逐日留档，这些结果不等于当时已保存的实盘预测。</p><p><strong>历史复盘未显示的日期：</strong>${escapeHTML(options.smootherPending?'历史复盘仍在加载，暂不能判断。':options.smootherError?'历史复盘加载失败，请重试。':gaps(topData))}</p><p><strong>每日估计未显示的日期：</strong>${escapeHTML(options.dailyPending?'每日估计仍在加载，暂不能判断。':options.dailyError||error?'每日估计加载失败，请重试。':gaps(bottomData))}</p><p><strong>历史复盘的具体说明：</strong>${escapeHTML(smootherIssues.map(comparisonIssueText).join('；')||(options.smootherPending?'正在加载，暂不能判断。':options.smootherError?'数据未能加载，请重试。':!historyDates.length?'没有可用结果，未提供具体原因。':'未记录其他异常。'))}</p><p><strong>每日估计的具体说明：</strong>${escapeHTML((daily?.issues||[]).map(comparisonIssueText).join('；')||daily?.summary?.reason||(options.dailyPending?'正在加载，暂不能判断。':options.dailyError||error?'数据未能加载，请重试。':!dailyDates.length?'没有可用结果，未提供具体原因。':'未记录其他异常。'))}</p></details>`;
}

function dailyFilterViewModel(daily,options={}) {
  const cache=dailyFilterViewModel.pointCache ||= new WeakMap();
  let all=cache.get(daily);
  if(!all){
    all=daily.segments.flatMap((segment,s)=>segment.dates.map((date,i)=>({date,segment:s,groups:Object.fromEntries(daily.names.map((name,k)=>[name,segment.weights[i][k]]))}))).sort((a,b)=>a.date.localeCompare(b.date)||a.segment-b.segment);
    for(let i=1;i<all.length;i++) if(all[i].date===all[i-1].date && daily.names.some(name=>all[i].groups[name]!==all[i-1].groups[name])) throw new Error(`同一日期 ${all[i].date} 有不同估计，暂时无法确定应显示哪组结果。`);
    all=all.filter((p,i)=>i===all.length-1||all[i+1].date!==p.date);
    cache.set(daily,all);
  }
  // Reuse the range projection while scrubbing. Both NAV and benchmark data
  // can arrive after the daily file. A replacement invalidates this projection.
  const calendar=window.FUND_COMMON_BENCHMARKS?.benchmarks?.['000906.SH']?.series;
  const nav=window.FUND_DETAIL_DATA?.[daily.code]?.nav;
  const memo=dailyFilterViewModel.rangeCache ||= new WeakMap();
  let entry=memo.get(daily);
  const end=daily.end,begin=all[0]?.date||end;
  let range=['all','1','3','5'].includes(options.range)?options.range:'1';
  let start=entry?.range===range&&entry.end===end?entry.snapshot.start:range==='all'?begin:(()=>{const d=new Date(end);d.setUTCFullYear(d.getUTCFullYear()-Number(range));const first=d.toISOString().slice(0,10);return first>begin?first:begin;})();
  if(options.autoRange&&all.length&&all.at(-1).date<start){range='all';start=begin;}
  if(!entry||entry.calendar!==calendar||entry.nav!==nav||entry.end!==end||entry.range!==range||entry.all!==all||
      entry.calendarSize!==calendar?.length||entry.navSize!==nav?.length){
    const dates=all.map(p=>p.date),points=all.filter(p=>p.date>=start&&p.date<=end);
    const visibleDates=points.map(p=>p.date);
    const marketDates=new Set((calendar||[]).map(row=>row[0]));
    // Before the calendar arrives, don't bridge observed weekday NAV sessions.
    const hasSession=d=>marketDates.size&&calendar[0][0]<=d&&d<=calendar.at(-1)[0]?marketDates.has(d):![0,6].includes(new Date(d).getUTCDay());
    const navDates=(nav||[]).map(row=>row[0]).filter(d=>d>=start&&d<=end&&hasSession(d));
    const gaps=comparisonCoverage(daily.segments,[...new Set([...dates,...navDates])].sort(),start,end,'filter',end,daily.issues||[]);
    const totals={};points.forEach(p=>daily.names.forEach(name=>{totals[name]=(totals[name]||0)+p.groups[name];}));
    const keys=[...daily.names].sort((a,b)=>(totals[b]||0)-(totals[a]||0));
    const snapshot={start,end,range,dates,visibleDates,points,gaps,keys,latest:dates.at(-1)||''};
    entry={calendar,nav,end,range,all,calendarSize:calendar?.length,navSize:nav?.length,snapshot};
    memo.set(daily,entry);
  }
  const {visibleDates,points,gaps}=entry.snapshot;
  const requestedDate=String(options.date||'');
  const validDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)&&Number.isFinite(Date.parse(requestedDate))&&new Date(requestedDate).toISOString().slice(0,10)===requestedDate;
  const selected=validDate&&requestedDate>=start&&requestedDate<=end?requestedDate:visibleDates.at(-1)||end;
  const point=comparisonPoint(points,selected,gaps);
  const industry=daily.names.includes(options.industry)?options.industry:'';
  let low=0,high=visibleDates.length;
  while(low<high){
    const mid=(low+high)>>>1;
    if(visibleDates[mid]<selected)low=mid+1;else high=mid;
  }
  const previous=visibleDates[low-1]||'',next=visibleDates[low+(visibleDates[low]===selected?1:0)]||'';
  const change=window.ResearchMath?.changeWindow(points,point,gaps,options.dailyStep);
  const rankBy=options.rankBy==='delta'?'delta':'weight';
  return {...entry.snapshot,selected,point,industry,previous,next,rankBy,change,dateAdjusted:!!requestedDate&&selected!==requestedDate};
}

function dailyIndustryChart(view,name) {
  const width=window.innerWidth<=760?420:720,left=48,right=width-15,top=32,bottom=280;
  const first=Date.parse(view.start),last=Date.parse(view.end),x=date=>left+(Date.parse(date)-first)/Math.max(1,last-first)*(right-left);
  const high=Math.max(.05,Math.ceil(Math.max(0,...view.points.map(p=>Number.isFinite(p.groups[name])?p.groups[name]:0))*20)/20),y=value=>bottom-value/high*(bottom-top);
  let previous=null;
  const path=view.points.map(p=>{
    const value=p.groups[name];if(!Number.isFinite(value)){previous=null;return '';}
    const connected=previous&&previous.segment===p.segment&&!view.gaps.some(g=>g.start>previous.date&&g.end<p.date);
    const command=`${connected?'L':'M'}${x(p.date).toFixed(1)},${y(value).toFixed(1)}`;previous=p;return command;
  }).join(' ');
  const grid=[0,.25,.5,.75,1].map(t=>`<line x1="${left}" x2="${right}" y1="${y(t*high)}" y2="${y(t*high)}" stroke="#dce5ea"/><text x="40" y="${y(t*high)+4}" text-anchor="end">${num(t*high*100,1)}%</text>`).join('');
  const gaps=view.gaps.map(g=>`<g data-coverage-gap="${g.kind}" data-gap-start="${g.start}" data-gap-end="${g.end}"><title>${g.start} 至 ${g.end}：没有可用估计</title><rect x="${x(g.start)}" y="${top}" width="${Math.max(2,x(g.end)-x(g.start))}" height="${bottom-top}" fill="#e9eef3" opacity=".86"/></g>`).join('');
  const tickCount=width===420?3:6,ticks=Array.from({length:tickCount},(_,i)=>{const t=first+(last-first)*i/(tickCount-1);return `<text x="${left+(right-left)*i/(tickCount-1)}" y="307" text-anchor="${i===0?'start':i===tickCount-1?'end':'middle'}">${new Date(t).toISOString().slice(0,10)}</text>`;}).join('');
  const value=view.point?.groups[name];
  const selected=`<circle data-daily-marker data-high="${high}" visibility="${Number.isFinite(value)?'visible':'hidden'}" cx="${x(view.point?.date||view.selected)}" cy="${y(value||0)}" r="4.5" fill="${reconstructionColor(name)}"><title>${view.point?.date||view.selected} ${escapeHTML(name)} ${Number.isFinite(value)?pct(value,4):'—'}</title></circle>`;
  return `<svg class="daily-industry-chart reconstruction-chart" viewBox="0 0 ${width} 320" role="img" aria-label="${escapeHTML(name)}占基金净资产的每日估计"><title>${escapeHTML(name)}每日估计；缺数据或不同披露阶段之间不连线</title>${grid}${gaps}<path data-daily-industry-path="${escapeHTML(name)}" d="${path}" fill="none" stroke="${reconstructionColor(name)}" stroke-width="2.5"/><line data-review-cursor="true" x1="${x(view.selected)}" x2="${x(view.selected)}" y1="${top}" y2="${bottom}" stroke="#17324d" stroke-width="1.2"/>${selected}${ticks}</svg>`;
}

function dailyFilterPanel(daily,options={},error='') {
  const intro='<div class="daily-explorer-head"><div><h2>每日配置估计</h2><p>估计占基金净值的比例 · 选择行业查看走势</p></div></div>';
  if(!daily) return `<section class="daily-explorer">${intro}<div class="simulation-empty-card daily-explorer-empty" data-model-state="${error?'error':options.pending?'loading':'unavailable'}" role="${error?'alert':'status'}"><p>${error?'每日估计没有加载成功，可以重新试一次。':options.pending?'正在加载每日估计，请稍候…':'这只基金暂时没有每日估计结果。'}</p>${error?`<button type="button" class="text-button" data-model-retry="daily">重新加载每日估计</button><details class="simulation-method"><summary>查看加载失败原因</summary><p>${escapeHTML(error)}</p></details>`:''}</div></section>`;
  let view;
  try{view=dailyFilterViewModel(daily,options);}catch(invalid){return `<section class="daily-explorer">${intro}<div class="simulation-empty-card daily-explorer-empty" data-model-state="invalid" role="alert"><p>日期数据存在冲突，暂时无法展示。</p><p>${escapeHTML(invalid.message)}</p></div></section>`;}
  const issueText=(daily.issues||[]).map(comparisonIssueText).join('；')||daily.summary?.reason||'未提供具体原因。';
  if(!view.dates.length)return `<section class="daily-explorer">${intro}<div class="simulation-empty-card daily-explorer-empty" data-model-state="unavailable"><p>这只基金暂时没有每日估计结果，不表示仓位为 0。</p><p>本次数据截止 ${escapeHTML(daily.end)}。</p><details class="simulation-method"><summary>查看没有结果的原因</summary><p>${escapeHTML(issueText)}</p></details></div></section>`;
  const chartData={segments:daily.segments.map(s=>({...s,method:'filter',disclosures:[]})),stock_names:{},axis_start:view.start,axis_end:view.end,coverage_gaps:view.gaps};
  const chart=view.points.length?(view.industry?dailyIndustryChart(view,view.industry):reconstructionStackChart(chartData,view.points,view.keys,'1',view.selected,'nav',false,{interactive:true,width:window.innerWidth<=760?420:720}).replace(/aria-label="[^"]*"/, 'aria-label="每日行业与资产估计，占基金净资产；缺数据不连线"').replace(/<title>[^<]*<\/title>/, '<title>色带是每日行业与资产估计，占基金净资产；缺数据不连线</title>')):'<div class="simulation-empty-card daily-explorer-empty" data-model-state="out-of-range"><p>这段时间没有每日估计，可选择“全部历史”查看已有结果。</p></div>';
  const rows=[...daily.names].sort((a,b)=>view.point?view.point.groups[b]-view.point.groups[a]:0),search=String(options.search||''),query=search.trim().toLocaleLowerCase();
  const matching=rows.filter(name=>name.toLocaleLowerCase().includes(query)).length;
  const displayWeight=value=>value>0&&value<.0001?pct(value,4):pct(value,2);
  const ranking=rows.map(name=>{const value=view.point?.groups[name],hasValue=Number.isFinite(value),selected=view.industry===name;return `<li data-daily-row="${escapeHTML(name)}"${name.toLocaleLowerCase().includes(query)?'':' hidden'}><button type="button" class="daily-allocation-row${selected?' active':''}" data-daily-industry="${escapeHTML(name)}" aria-pressed="${selected}" aria-label="${escapeHTML(name)}，${hasValue?pct(value,4):'没有结果'}，查看走势"><span class="daily-allocation-name"><i style="background:${reconstructionColor(name)}" aria-hidden="true"></i>${escapeHTML(name)}</span><span class="daily-allocation-track" aria-hidden="true">${hasValue?`<i class="daily-allocation-bar" style="width:${Math.max(0,Math.min(100,value*100))}%;background:${reconstructionColor(name)}"></i>`:''}</span><strong class="daily-allocation-value" title="${hasValue?pct(value,4):'没有结果'}" data-daily-value="${hasValue?value:''}">${hasValue?displayWeight(value):'—'}</strong></button></li>`;}).join('');
  const value=view.industry&&view.point?view.point.groups[view.industry]:null;
  const unknownWeight=view.point?.groups['未知残余'];
  const unknownNote=`<p class="method-note" data-kalman-unknown-note${unknownWeight>0?'':' hidden'}>${unknownWeight>0?`有 ${displayWeight(unknownWeight)} 的股票仓位暂时不能归到具体行业，已计入 A 股估计，没有摊入已知行业。`:''}</p>`;
  const dateText=view.point?`正在查看 <strong>${escapeHTML(view.selected)}</strong>${view.point.date!==view.selected?`，对应最近一次结果 <strong>${escapeHTML(view.point.date)}</strong>`:''}`:`<strong>${escapeHTML(view.selected)}</strong> 没有可用估计；“—”不表示仓位为 0`;
  return `<section class="daily-explorer">${intro}<p class="simulation-date-note">最近有结果的日期：<strong>${view.latest}</strong>${daily.end!==view.latest?`；此后暂缺估计，数据检查至 ${escapeHTML(daily.end)}`:''}。</p>
    <div class="daily-explorer-controls"><label>时间范围 <select data-daily-range>${[['1','最近1年'],['3','最近3年'],['5','最近5年'],['all','全部历史']].map(([key,label])=>`<option value="${key}"${view.range===key?' selected':''}>${label}</option>`).join('')}</select></label><label>查看日期 <input type="date" data-daily-date min="${view.start}" max="${view.end}" value="${view.selected}"></label><div class="daily-date-buttons"><button type="button" data-daily-date-step="previous" data-daily-target-date="${view.previous}" aria-label="上一个有估计的日期"${view.previous?'':' disabled'}>上一日</button><button type="button" data-daily-date-step="next" data-daily-target-date="${view.next}" aria-label="下一个有估计的日期"${view.next?'':' disabled'}>下一日</button><button type="button" data-daily-date-step="latest" data-daily-target-date="${view.latest}" data-daily-target-range="${view.latest<view.start?'all':''}">最新</button></div></div>
    ${view.dateAdjusted?'<p class="rv-warning" data-date-adjusted>输入日期无效或超出所选范围，已定位到当前范围内的最新日期。</p>':''}<p class="daily-explorer-date" role="status">${dateText}</p><div class="rv" data-exposure>${window.FilterViews?.exposure(view,daily)||""}</div>${unknownNote}${window.FilterViews?.stockShell(options.stockOpen)||""}<div class="daily-explorer-layout"><article class="subpanel daily-explorer-chart"><div class="daily-chart-controls"><button type="button" data-daily-industry="" class="text-button${view.industry?'':' active'}" aria-pressed="${!view.industry}">整体配置</button><label>查看行业走势 <select data-daily-industry-select><option value="">整体配置</option>${daily.names.map(name=>`<option value="${escapeHTML(name)}"${name===view.industry?' selected':''}>${escapeHTML(name)}</option>`).join('')}</select></label></div><h3>${view.industry?`${escapeHTML(view.industry)}${Number.isFinite(value)?` · ${displayWeight(value)}`:''}`:'配置随时间的变化'}</h3><p class="simulation-chart-description">${view.industry?'纵轴是该行业或资产占基金净资产的比例。':'色带表示行业与资产占比，债券在最上层。'}</p><div data-daily-chart>${chart}</div><p class="method-note">移动鼠标或轻触图表查看配置，左右方向键逐日查看。灰色区间缺少估计，白色分隔处为模型分段。</p></article>
    <article class="subpanel daily-explorer-ranking"><h3>${view.point?`${view.point.date} · 配置明细`:'该日暂无配置明细'}</h3>${window.FilterViews?.rankControls(view)||""}<label class="daily-explorer-search">查找行业或资产 <input type="search" data-daily-search value="${escapeHTML(search)}" placeholder="例如：电子、医药、港股、债券" autocomplete="off"></label><p class="daily-search-count" data-daily-search-count role="status">显示 ${matching} / ${rows.length} 项，可滚动查看全部</p><ul class="daily-allocation-list" aria-label="当日配置，可滚动查看全部行业">${ranking}</ul><p class="empty-copy" data-daily-search-empty${matching?' hidden':''}>没有匹配的行业或资产，可缩短关键词。</p></article></div>
    <details class="simulation-method"><summary>查看估计方法和没有结果的原因</summary><p>使用 Event-P Filter 逐日估计，比例均占基金净资产。模型没有强制各项合计为 100%，无法用差额推算现金仓位。出现“未知残余”时，表示这部分股票仓位暂时无法归到具体行业；它使用市场代理收益，不代表已经识别出新的持仓。港股和债券只估计总体比例，不能还原个股、个券。不同披露阶段分别计算，缺数据的时段不沿用旧值。休市日可对应最近一次有结果的日期。历史数据没有逐日留档，这些结果不等于当时保存的实盘预测。</p><p>${escapeHTML((daily.issues||[]).map(comparisonIssueText).join('；')||'未记录其他异常。')}</p></details></section>`;
}

function bindDailyFilterExplorer(target,daily,options,onChange) {
  target.querySelector('[data-daily-range]')?.addEventListener('change',event=>onChange({range:event.target.value}));
  target.querySelector('[data-daily-date]')?.addEventListener('change',event=>{if(event.target.value)onChange({date:event.target.value});});
  target.querySelectorAll('[data-daily-date-step]').forEach(button=>button.addEventListener('click',()=>{if(button.dataset.dailyTargetDate)onChange({date:button.dataset.dailyTargetDate,...(button.dataset.dailyTargetRange?{range:button.dataset.dailyTargetRange}:{})});}));
  target.querySelectorAll('[data-daily-industry]').forEach(button=>button.addEventListener('click',()=>onChange({industry:button.dataset.dailyIndustry})));
  target.querySelector('[data-daily-industry-select]')?.addEventListener('change',event=>onChange({industry:event.target.value}));
  target.querySelector('[data-daily-search]')?.addEventListener('input',event=>{
    const search=event.target.value,query=search.trim().toLocaleLowerCase(),rows=[...target.querySelectorAll('[data-daily-row]')];let visible=0;
    rows.forEach(row=>{row.hidden=!row.dataset.dailyRow.toLocaleLowerCase().includes(query);if(!row.hidden)visible++;});
    const count=target.querySelector('[data-daily-search-count]'),empty=target.querySelector('[data-daily-search-empty]');
    if(count)count.textContent=`显示 ${visible} / ${rows.length} 项，可滚动查看全部`;
    if(empty)empty.hidden=visible>0;
    onChange({search},false); // Keep the input node, caret and IME composition intact.
  });
  const svg=target.querySelector('[data-daily-chart]')?.querySelector('svg');
  if(!svg||!daily)return;
  const chartView=dailyFilterViewModel(daily,options);
  window.FilterViews?.bindRanking(target,daily,onChange,()=>dailyFilterViewModel(daily,options));
  window.FilterViews?.bindStock(target,chartView,daily,async retry=>{
    const code=daily.code;
    const holdings=()=>window.FUND_HOLDING_HISTORY?.[code];
    const raw=holdings()&&!retry?holdings():loadDataScript(
      `https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/holdings/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}${retry?'&_refresh='+Date.now():''}`,
      `${code} 总仓校准所需的已披露持仓`,holdings);
    const [hold,calendar]=await Promise.all([raw,loadDashboardAsset('common_benchmarks.js',retry&&!window.FUND_COMMON_BENCHMARKS)]);
    return {detail:window.FUND_DETAIL_DATA?.[code],hold,market:calendar?.benchmarks?.['000300.SH']?.series};
  },open=>{options.stockOpen=open;});
  const timestamps=chartView.visibleDates.map(d=>Date.parse(d));
  const selectDate=event=>{
    const matrix=svg.getScreenCTM();if(!matrix)return;
    const cursor=svg.createSVGPoint();cursor.x=event.clientX;cursor.y=event.clientY;
    const local=cursor.matrixTransform(matrix.inverse()),width=svg.viewBox.baseVal.width,left=48,right=width-15;
    if(local.x<left||local.x>right||local.y<32||local.y>280)return;
    const view=chartView,stamp=Date.parse(view.start)+(local.x-left)/(right-left)*(Date.parse(view.end)-Date.parse(view.start));
    const day=new Date(Math.round(stamp/86400000)*86400000).toISOString().slice(0,10);
    if(view.gaps.some(g=>day>=g.start&&day<=g.end))return day;
    let lo=0,hi=timestamps.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(timestamps[mid]<stamp)lo=mid+1;else hi=mid;}
    if(lo>0&&(lo===timestamps.length||stamp-timestamps[lo-1]<=timestamps[lo]-stamp))lo--;
    return view.visibleDates[lo];
  };
  let selected=chartView.selected,previewed=false;
  const displayWeight=value=>value>0&&value<.0001?pct(value,4):pct(value,2);
  const commit=()=>{if(previewed){previewed=false;onChange({date:selected},false);}};
  const update=(date,preview=false)=>{
    if(!date||date===selected){if(!preview)commit();return;}
    selected=date;options.date=date;previewed=preview;
    target.querySelector('[data-date-adjusted]')?.remove?.();
    onChange({date},false,preview);
    const view=dailyFilterViewModel(daily,options),input=target.querySelector('[data-daily-date]');if(input)input.value=date;
    const label=target.querySelector('.daily-explorer-date');if(label)label.textContent=view.point?`正在查看 ${date} · 对应结果 ${view.point.date}`:`${date} 暂无估计`;
    const title=target.querySelector('.daily-explorer-ranking h3');if(title)title.textContent=view.point?`${view.point.date} · 配置明细`:'该日暂无配置明细';
    const list=target.querySelector('.daily-allocation-list');
    const rows=[...target.querySelectorAll('[data-daily-row]')];
    if(view.rankBy!=='delta')rows.forEach(row=>{const name=row.dataset.dailyRow,v=view.point?.groups[name],value=row.querySelector('.daily-allocation-value');let bar=row.querySelector('.daily-allocation-bar');row.querySelector('button')?.setAttribute('aria-label',`${name}，${Number.isFinite(v)?pct(v,4):'没有结果'}，查看走势`);if(value){value.textContent=Number.isFinite(v)?displayWeight(v):'—';value.title=Number.isFinite(v)?pct(v,4):'没有结果';value.dataset.dailyValue=Number.isFinite(v)?v:'';}if(!bar&&Number.isFinite(v)){const track=row.querySelector('.daily-allocation-track');if(track){const added=document.createElement('i');added.className='daily-allocation-bar';added.style.background=reconstructionColor(name);track.append(added);bar=added;}}if(bar)bar.style.width=`${Number.isFinite(v)?Math.max(0,Math.min(100,v*100)):0}%`;});
    if(list && view.rankBy!=='delta'){
      rows.sort((a,b)=>(view.point?.groups[b.dataset.dailyRow]??-Infinity)-(view.point?.groups[a.dataset.dailyRow]??-Infinity));
      rows.forEach((row,i)=>{if(list.children[i]!==row)list.insertBefore(row,list.children[i]||null);});
    }
    let line=svg.querySelector('[data-review-cursor]')||svg.querySelector('line[stroke="#17324d"][stroke-width="1.2"]');if(!line){line=document.createElementNS('http://www.w3.org/2000/svg','line');line.setAttribute('data-review-cursor','true');line.setAttribute('y1','32');line.setAttribute('y2','280');line.setAttribute('stroke','#174d42');line.setAttribute('stroke-width','1.5');line.setAttribute('pointer-events','none');svg.append(line);}
    const x=48+(Date.parse(date)-Date.parse(view.start))/Math.max(1,Date.parse(view.end)-Date.parse(view.start))*(svg.viewBox.baseVal.width-63);line.setAttribute('x1',x);line.setAttribute('x2',x);
    window.FilterViews?.updateExplorer(target,view,daily,svg,x,displayWeight);
    target.querySelectorAll('[data-daily-date-step]').forEach(button=>{const kind=button.dataset.dailyDateStep;if(kind==='previous'||kind==='next'){button.dataset.dailyTargetDate=view[kind];button.disabled=!view[kind];}});
  };
  svg.setAttribute('tabindex','0');svg.setAttribute('aria-label','每日估计，移动指针或左右方向键查看日期和配置');
  // Hover updates visuals locally. Commit on leave, click or key press to avoid
  // saturating the browser's history.replaceState rate limit.
  let queued=null,frame=0;
  const flushMove=()=>{frame=0;if(queued){const event=queued;queued=null;update(selectDate(event),true);}};
  const cancelMove=()=>{queued=null;if(frame)window.cancelAnimationFrame(frame);frame=0;};
  svg.addEventListener('pointermove',event=>{
    if(event.pointerType==='touch'||event.buttons)return;
    queued=event;
    if(!window.requestAnimationFrame)flushMove();
    else if(!frame)frame=window.requestAnimationFrame(flushMove);
  });
  svg.addEventListener('pointerleave',()=>{flushMove();commit();});
  svg.addEventListener('pointerdown',event=>{cancelMove();if(event.pointerType!=='touch')update(selectDate(event));});
  svg.addEventListener('click',event=>{cancelMove();update(selectDate(event));});
  svg.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();cancelMove();const view=dailyFilterViewModel(daily,options);update(event.key==='Home'?view.visibleDates[0]:event.key==='End'?view.latest:event.key==='ArrowLeft'?view.previous:view.next);});

}

function bindCombinedEquitySimulation(target, current=null, historical=null, historicalError='', eventp=null, eventpError='', code=fundCode) {
  const params=new URLSearchParams(location.search);
  let mode=['comparison','validation','eventp','history','current'].includes(params.get('simMode')) ? params.get('simMode') : 'comparison';
  let eventpDate=params.get('eventpDate')||'';
  let matchDate=params.get('matchDate')||'';
  let researchToolsOpen=!['comparison','validation'].includes(mode);
  // Each model owns its loading state: a failed legacy pilot must not hide the daily Filter.
  const state = (value=null, error='') => ({value,error,pending:false});
  const resources = {current:state(current),history:state(historical,historicalError),eventp:state(eventp,eventpError),daily:state(),stocks:state(),calendar:state()};
  const loaders = {current:()=>loadEquitySimulation(code),history:()=>loadEquityReconstruction(code),eventp:retry=>loadEquityEventP(code,retry),daily:retry=>loadFullFilterDaily(code,retry),stocks:retry=>loadCurrentFilterHoldings(code,retry),calendar:async retry=>{
    const obj=await loadDashboardAsset('common_benchmarks.js',retry);
    const days=obj?.benchmarks?.['000300.SH']?.series;
    if(!Array.isArray(days)||!days.length)throw new Error('无法核对报告期末交易日。');
    return obj;
  }};
  const dependencies = {comparison:['daily','stocks'],validation:['daily','eventp','calendar'],eventp:['eventp'],history:['history'],current:['current']};
  const labels = {current:'旧试点',history:'历史接续',eventp:'披露验证',daily:'逐日估计',stocks:'当前个股估计',calendar:'报告期交易日'};
  const options={view:['1','2','3','stocks'].includes(params.get('historyView'))?params.get('historyView'):'1',range:['1','3','5','all'].includes(params.get('historyRange'))?params.get('historyRange'):'all',count:params.get('historyCount')==='all'?'all':'12',date:params.get('historyDate')||'',basis:params.get('simBasis')==='equity'?'equity':'nav'};
  const dailyOptions={rankBy:params.get('dailyRank')==='delta'?'delta':'weight',dailyStep:params.get('dailyStep')==='20'?'20':'5',range:['1','3','5','all'].includes(params.get('historyRange'))?params.get('historyRange'):params.has('historyDate')?'all':'1',date:params.get('historyDate')||'',industry:params.get('dailyIndustry')||'',search:params.get('dailySearch')||'',autoRange:!params.has('historyRange')&&!params.has('historyDate')};
  const ensure = (key, retry=false) => {
    const item=resources[key];
    if(item.pending || !retry && (item.value || item.error)) return;
    item.pending=true; item.error='';
    if(retry) item.value=null;
    Promise.resolve().then(()=>loaders[key](retry)).then(value=>{item.value=value;}).catch(error=>{item.error=error.message;}).finally(()=>{
      item.pending=false;
      if(!dependencies[mode].includes(key)||target.isConnected===false)return;
      if(key==='stocks'&&mode==='comparison'&&resources.daily.value){
        const stockPanel=target.querySelector('[data-latest-stocks]');
        if(stockPanel?.nodeType===1){
          stockPanel.innerHTML=currentFilterHoldingsPanel(item.value,resources.daily.value,false,item.error);
          bindRetries(stockPanel);
          return;
        }
      }
      render();
    });
  };
  const ensureMode = () => dependencies[mode].forEach(key=>ensure(key));
  const bindRetries=container=>{
    container.querySelector('[data-current-filter-refresh]')?.addEventListener('click',()=>{ensure('daily',true);ensure('stocks',true);render();});
    container.querySelectorAll('[data-model-retry]').forEach(b=>b.addEventListener('click',()=>{ensure(b.dataset.modelRetry,true);render();}));
  };
  let mountedMode='';
  const errorPanel = key => `<article class="subpanel"><p class="empty-copy" role="alert">${escapeHTML(resources[key].error)}</p><button type="button" class="text-button" data-model-retry="${key}">重试${labels[key]}</button></article>`;
  const render=()=>{
    const history=resources.history.value;
    const current=resources.current.value;
    const eventp=resources.eventp.value;
    const daily=resources.daily.value;
    const meta=history?.index?.funds?.[code];
    const tools=`<details class="simulation-research-tools" data-research-tools${researchToolsOpen?' open':''}><summary>其他研究工具 · 历史接续与旧试点</summary><div class="simulation-tabs" role="group" aria-label="其他研究工具"><button type="button" data-model-mode="eventp" class="${mode==='eventp'?'active':''}" aria-pressed="${mode==='eventp'}">旧版披露验证</button><button type="button" data-model-mode="history" class="${mode==='history'?'active':''}" aria-pressed="${mode==='history'}">细行业与个股 · 历史接续</button><button type="button" data-model-mode="current" class="${mode==='current'?'active':''}" aria-pressed="${mode==='current'}">旧试点 · 无调仓对照</button></div><p class="method-note">这些是独立的研究结果，方法与截止日期可能不同。当前 corrected-v2 的验证请使用上方“披露核对”。</p></details>`;
    const primary=['comparison','validation'].includes(mode);
    const switcher=`<div class="rv model-switch"><div class="rv-choices" role="group" aria-label="卡尔曼仓位分析">${[['comparison','每日估计'],['validation','披露核对']].map(([key,label])=>`<button type="button" data-model-mode="${key}" aria-pressed="${key===mode}">${label}</button>`).join('')}</div><span>${primary?'卡尔曼滤波 · corrected-v2 · 历史回放':'旧版研究 · 独立口径'}</span></div>`;
    const newShell=mountedMode!==mode||!target.querySelector('[data-model-content]');
    if(newShell){
      mountedMode=mode;
      target.innerHTML=primary?`${switcher}<div data-model-content></div>${tools}`:`${switcher}${tools}<div data-model-content></div>`;
    }
    const body=target.querySelector('[data-model-content]');
    if(mode==='comparison') {
      if(daily&&dailyOptions.autoRange){
        try {dailyOptions.range=dailyFilterViewModel(daily,dailyOptions).range;}
        catch { /* dailyFilterPanel presents the validation error. */ }
        dailyOptions.autoRange=false;
      }
      const latest=daily?.segments?.at(-1)?.dates?.at(-1);
      let older=!!dailyOptions.date&&dailyOptions.date!==latest,correctDate='';
      if(daily)try{
        const view=dailyFilterViewModel(daily,dailyOptions);
        older=!view.point||view.selected!==view.latest;
        if(view.dateAdjusted&&view.dates.length)correctDate=view.selected;
      }catch {older=true;}
      body.innerHTML=dailyFilterPanel(daily,{...dailyOptions,pending:resources.daily.pending},resources.daily.error)+
        `<div class="rv-note-latest" data-current-only${older?'':' hidden'}>个股估计仅提供 ${escapeHTML(latest||'最新')} 的结果。<button type="button" data-back-to-latest>返回最新日期</button></div><div data-latest-stocks${older?' hidden':''}>${currentFilterHoldingsPanel(resources.stocks.value,daily,resources.stocks.pending,resources.stocks.error)}</div>`;
      if(correctDate){dailyOptions.date=correctDate;syncURL();}
      body.querySelector('[data-back-to-latest]')?.addEventListener('click',()=>{dailyOptions.date=latest;dailyOptions.autoRange=true;update();});
      bindDailyFilterExplorer(body,daily,dailyOptions,(changes,rerender=true,preview=false)=>{
        Object.assign(dailyOptions,changes);
        if('range' in changes||'date' in changes)dailyOptions.autoRange=false;
        if(!preview)syncURL();
        if(rerender)render();
      });
    } else if(mode==='validation'){
      const failed=dependencies.validation.find(k=>resources[k].error);
      if(failed)body.innerHTML=errorPanel(failed);
      else if(!daily||!eventp||!resources.calendar.value)body.innerHTML='<p class="empty-copy" role="status">正在匹配估计日与披露报告…</p>';
      else window.FilterViews.bindValidation(body,daily,eventp.data,matchDate,
        report=>{matchDate=report;syncURL();},
        date=>{mode='comparison';Object.assign(dailyOptions,{date,range:'all',autoRange:false,industry:'',search:''});update();});
    } else if(resources[mode].error) body.innerHTML=errorPanel(mode);
    else if(mode==='eventp') body.innerHTML=eventp?.index?eventPPanel(eventp.data,eventp.index,eventpDate):'<p class="empty-copy" role="status">正在加载披露期验证…</p>';
    else if(mode==='history') {
      body.innerHTML=history?.data?reconstructionPanel(history.data,options):`<article class="subpanel"><h2>历史持仓重建</h2><p>${resources.history.pending ? '正在加载连续轨迹…' : escapeHTML(meta?.issues?.map(x=>x.reason).join('；') || '本基金尚无合格历史重建轨迹，不生成虚构轨迹。')}</p><p class="method-note">历史重建与当前Filter覆盖范围独立。</p></article>`;
      if(history?.data?.extension_issue) body.innerHTML+='<button type="button" class="text-button" data-model-retry="history">重新加载接续段</button>';
    } else if(current) bindEquitySimulation(body,current.data,current.index);
    else body.innerHTML='<p class="empty-copy" role="status">正在加载原试点对照…</p>';
    bindRetries(target);
    target.querySelector('[data-eventp-date]')?.addEventListener('change',e=>{eventpDate=e.target.value;update();});
    if(newShell)target.querySelector('[data-research-tools]')?.addEventListener('toggle',event=>{if(event.currentTarget.isConnected!==false)researchToolsOpen=event.currentTarget.open;});
    if(newShell)target.querySelectorAll('[data-model-mode]').forEach(b=>b.addEventListener('click',()=>{mode=b.dataset.modelMode;if(!['comparison','validation'].includes(mode))researchToolsOpen=true;options.basis=new URLSearchParams(location.search).get('simBasis')==='equity'?'equity':'nav';update();}));
    target.querySelectorAll('[data-reconstruction-control]').forEach(c=>c.addEventListener('change',()=>{options[c.dataset.reconstructionControl]=c.value;update();}));
    if(mode==='history') target.querySelector('[data-simulation-basis]')?.addEventListener('change',e=>{options.basis=e.target.value==='equity'?'equity':'nav';update();});
  };
  const syncURL=()=>{
    const url=new URL(location.href);url.searchParams.set('simMode',mode);if(eventpDate)url.searchParams.set('eventpDate',eventpDate);
    if(matchDate)url.searchParams.set('matchDate',matchDate);
    const active=['comparison','validation'].includes(mode)?{...options,range:dailyOptions.range,date:dailyOptions.date}:options;
    for(const [k,v] of Object.entries(active))url.searchParams.set(k==='basis'?'simBasis':'history'+k[0].toUpperCase()+k.slice(1),v);
    for(const [key,value] of [['dailyIndustry',dailyOptions.industry],['dailySearch',dailyOptions.search],['dailyRank',dailyOptions.rankBy==='delta'?'delta':''],['dailyStep',dailyOptions.dailyStep==='20'?'20':'']])value?url.searchParams.set(key,value):url.searchParams.delete(key);
    history.replaceState(null,'',url);
  };
  const update=()=>{syncURL();ensureMode();render();};
  bindCombinedEquitySimulation.resizeCleanup?.();
  const narrowScreen=typeof window!=='undefined'&&window.matchMedia?.('(max-width: 760px)');
  if(narrowScreen?.addEventListener){
    const resize=()=>{if(target.isConnected===false){narrowScreen.removeEventListener('change',resize);return;}if(mode==='comparison')render();};
    narrowScreen.addEventListener('change',resize);
    bindCombinedEquitySimulation.resizeCleanup=()=>narrowScreen.removeEventListener('change',resize);
  }
  ensureMode();
  render();
}

function simulationLineChart(rows, industry, disclosed, basis='nav') {
  const width = typeof window !== 'undefined' && window.innerWidth <= 600 ? 360 : 890;
  const right = width - (width === 360 ? 16 : 56);
  const value=(row,key)=>Object.hasOwn(row[key],industry)?row[key][industry]:0;
  const values = rows.flatMap(r => [value(r,'industry'),value(r,'passive_industry')]).filter(Number.isFinite);
  const high = Math.max(.01, disclosed || 0, ...values) * 1.12;
  const x = i => 62 + i / Math.max(rows.length - 1, 1) * (right - 62);
  const y = value => 207 - value / high * 166;
  const line = key => {let connected=false;return rows.map((r,i)=>{const v=value(r,key);if(!Number.isFinite(v)){connected=false;return '';}const command=connected?'L':'M';connected=true;return `${command}${x(i).toFixed(2)},${y(v).toFixed(2)}`;}).join(' ');};
  const grid = [0, .5, 1].map(t => `<line x1="62" x2="${right}" y1="${y(t*high)}" y2="${y(t*high)}" stroke="#dce5ea"/><text x="51" y="${y(t*high)+4}" text-anchor="end">${(t*high*100).toFixed(1)}%</text>`).join('');
  return `<svg class="simulation-chart" viewBox="0 0 ${width} 248" role="img" aria-label="${escapeHTML(industry)}行业每日估计与无调仓对照，${simulationBasisLabel(basis)}"><title>${escapeHTML(industry)} · 每日模型估计，不是真实交易记录；${simulationBasisLabel(basis)}</title>${grid}
    ${Number.isFinite(disclosed)?`<line x1="62" x2="${right}" y1="${y(disclosed)}" y2="${y(disclosed)}" stroke="#80909d" stroke-dasharray="2 6"/>`:''}
    <path d="${line('passive_industry')}" fill="none" stroke="#b67829" stroke-width="2.5" stroke-dasharray="7 4"/>
    <path d="${line('industry')}" fill="none" stroke="#087f83" stroke-width="3"/>
    ${rows.map((r,i) => Number.isFinite(value(r,'industry'))?`<circle cx="${x(i)}" cy="${y(value(r,'industry'))}" r="3.5" fill="#087f83"><title>${escapeHTML(r.date)}：估计 ${pct(value(r,'industry'),1)}；无调仓 ${pct(value(r,'passive_industry'),1)}；${simulationBasisLabel(basis)}</title></circle>`:'').join('')}
    <text x="62" y="236">${escapeHTML(rows[0]?.date || '')}</text><text x="${right}" y="236" text-anchor="end">${escapeHTML(rows.at(-1)?.date || '')}</text></svg>`;
}

function equitySimulationPanel(data, index, selectedDate, view, selectedIndustry, basis='nav') {
  basis=basis==='equity'?'equity':'nav';
  const basisLabel=simulationBasisLabel(basis);
  const peers = Object.entries(index.funds || {}).map(([code, fund]) => `<a href="${escapeHTML(detailRoute(code, {tab:'simulation', simMode:'current'}))}">${escapeHTML(fund.name)} <small>${escapeHTML(code)}</small></a>`).join('');
  if (!data || data.status !== 'available') return `<div class="panel-intro"><div><h2>持仓模拟</h2><p>目前仅覆盖 ${Object.keys(index.funds || {}).length} 只固定试点基金。</p></div></div><article class="subpanel"><p>${escapeHTML(data?.reason || '本基金暂未纳入试点，不生成推测性持仓。')}</p><p class="method-note">按完整持仓、A股覆盖和行情质量选择，未按模型效果筛选；尚不推广到全部主动权益基金。</p><div class="simulation-pilot-links">${peers}</div></article>`;
  const rows = simulationDisplayRows(data.rows || [],basis);
  const row = rows.find(r => r.date === selectedDate) || rows.at(-1);
  if (!row) return '<p class="empty-copy">暂无可用模拟日期。</p>';
  const names = Object.keys(row.industry).sort((a,b) => row.industry[b] - row.industry[a]);
  const industry = names.includes(selectedIndustry) ? selectedIndustry : names[0];
  const pointRows = rows.filter(r => r.date <= row.date);
  const delta = value => Number.isFinite(value)?`${value > 0 ? '+' : ''}${(value*100).toFixed(1)}个百分点`:'—';
  const difference=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?a-b:null;
  const groupWeight=(groups,name)=>Object.hasOwn(groups,name)?groups[name]:0;
  const anchorWeight=w=>simulationWeight(w,basis,data.anchor.equity);
  const button = (id,label) => `<button type="button" data-simulation-view="${id}" aria-pressed="${view === id}" class="${view === id ? 'active' : ''}">${label}</button>`;
  const table = (heads,body) => `<div class="table-scroll"><table class="simulation-table"><thead><tr>${heads.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  let content = '';
  if (view === 'stocks') {
    const stockRows = data.candidates.map((h,i)=>({h, estimated:row.stock[i], passive:row.passive_stock[i]})).sort((a,b)=>b.estimated-a.estimated);
    content = `<article class="subpanel"><h3>${escapeHTML(row.date)} · 候选股票仓位估计</h3><p class="simulation-warning">候选池外未识别到具体股票的权益：${pct(row.unidentified,1)}（${basisLabel}）。不会把它强行分给某只股票，也不能把模型排名当成真实前十大。</p>${table(['股票','披露锚点','无调仓对照','模型估计','相对无调仓'],stockRows.map(({h,estimated,passive})=>`<tr><td>${escapeHTML(h.name)}<small>${escapeHTML(h.code)} · ${escapeHTML(h.industry)}</small></td><td>${pct(anchorWeight(h.weight),1)}</td><td>${pct(passive,1)}</td><td><strong>${pct(estimated,1)}</strong></td><td>${delta(difference(estimated,passive))}</td></tr>`).join(''))}<p class="method-note">全表 ${stockRows.length} 只候选股票；${basisLabel}。初始候选来自已公开持仓，目前不能可靠发现池外新股。锚点如合并季报，尾部是延续假设而非新披露。</p></article>`;
  } else if (view === 'validation') {
    const evaluations = data.evaluations || [];
    const evidenceLabel = kind => kind === 'frozen_before_disclosure' ? '实际披露前留档' : kind === 'frozen_before_availability_actual_announcement_unverified' ? '可得日前留档，实际公告日待核验' : '事后补算';
    content = `<article class="subpanel"><h3>完整披露后的验真</h3>${evaluations.length ? table(['报告期','证据类型','行业误差↓','无调仓行业误差↓','具名股票误差↓'],evaluations.map(e=>`<tr><td>${escapeHTML(e.report_date)}</td><td>${evidenceLabel(e.evaluation_kind)}</td><td>${num(e.industry_half_l1_pp,1)}个百分点</td><td>${num(e.passive_industry_half_l1_pp,1)}个百分点</td><td>${num(e.stock_half_l1_pp,1)}个百分点</td></tr>`).join('')) : '<p class="simulation-warning">本批试点尚无同报告日的完整披露验证结果，暂不展示准确率或胜率。</p>'}
      <ol class="simulation-validation"><li>每日估计生成后，保留首次记录及输入版本；数据修订不能覆盖旧预测。</li><li>完整持仓公告后，用<strong>同一报告日</strong>的旧估计与真实持仓比较。季报前十大不能验真整个组合。</li><li>检查行业/股票误差、新股召回和无调仓对照，再更新未来画像；不回填旧预测。</li></ol><p class="method-note">误差采用 half-L1：各项仓位差绝对值合计的一半，越低越好。例如两个行业分别偏离 +5 和 -5 个百分点，误差为 5 个百分点。季度/半年末快照不能证明每天真实交易路径。</p></article>
      <article class="subpanel"><h3>历史补算与 Smoother 的边界</h3><p>当前图表是从最近公开锚点补算的每日 Filter 路径，不代表每一天都在当时留档。本试点不混入使用后续完整持仓的 Smoother；主入口单独提供全程每日估计，其结果不计入本试点在线成绩。</p><p class="method-note">首次留档：${escapeHTML(data.freeze.recorded_at.replace('T',' ').slice(0,19))}；记录估计日：${escapeHTML(data.as_of)}。${data.freeze.revision_since_first_freeze ? '输入发生修订，本页为重算展示，首次留档仍保留用于验真。' : '后续每个新增估计日单独留档。'}</p></article>`;
  } else {
    content = `<article class="subpanel"><div class="simulation-chart-toolbar"><h3>行业每日轨迹</h3><label>行业 <select data-simulation-industry>${names.map(name=>`<option value="${escapeHTML(name)}" ${name === industry ? 'selected' : ''}>${escapeHTML(name)}</option>`).join('')}</select></label></div>
      <div class="simulation-legend"><span class="estimated">模型估计</span><span class="passive">无调仓对照</span><span class="disclosed">${escapeHTML(data.anchor.report_date)} 披露锚点水平参照</span></div>${simulationLineChart(pointRows,industry,anchorWeight(data.anchor.industry[industry] || 0),basis)}
      <p class="method-note">信息可得日后起算，当前共 ${pointRows.length} 个交易日；部分披露采用保守可得日，不是核验过的实际公告日。不把报告日至可得日的补算当作实时识别。估计与无调仓对照之差也不等于已证实交易。</p></article>
      <article class="subpanel"><h3>${escapeHTML(row.date)} · 行业配置对照 <small>${basisLabel}</small></h3>${table(['行业','披露锚点','无调仓对照','模型估计','相对无调仓'],names.map(name=>`<tr><td>${escapeHTML(name)}</td><td>${pct(anchorWeight(data.anchor.industry[name] || 0),1)}</td><td>${pct(groupWeight(row.passive_industry,name),1)}</td><td><strong>${pct(groupWeight(row.industry,name),1)}</strong></td><td>${delta(difference(groupWeight(row.industry,name),groupWeight(row.passive_industry,name)))}</td></tr>`).join(''))}</article>`;
  }
  return `<div class="simulation-head"><div><h2>持仓模拟 <span class="tag">研究版</span></h2><p>观察可能的配置变化，不是真实持仓披露。</p></div><label>估计日期 <select data-simulation-date>${rows.map(r=>`<option value="${r.date}" ${r.date === row.date ? 'selected' : ''}>${r.date}</option>`).join('')}</select></label></div>
    <div class="profile-date-strip"><span>持仓锚点 <strong>${escapeHTML(data.anchor.report_date)}</strong></span><span>信息可得日（保守） <strong>${escapeHTML(data.anchor.announcement_date)}</strong></span><span>模拟至 <strong>${escapeHTML(data.as_of)}</strong></span></div>
    <div class="history-controls">${simulationBasisControl(basis)}<span class="method-note">${basis==='equity'?'模型、无调仓、披露锚点各自除以对应全部股票仓位；包含未识别权益，不以候选合计替代。':'图表及持仓明细按基金净资产计算。'}${view==='validation'?' 验真误差固定按基金净资产计算，不随展示口径切换。':''}</span></div>
    ${basis==='equity'&&!(row.equity>0)?'<p class="simulation-warning">无有效股票仓位，股票市值口径不适用。</p>':''}
    <div class="simulation-metrics">${metric('估计股票仓位（占基金净资产）',pct(row.equity,1))}${metric(`未识别到个股（${basisLabel}）`,pct(row.unidentified,1))}${metric('候选行情覆盖',pct(data.quality.candidate_weight_coverage,1))}</div>
    <div class="simulation-tabs" role="group" aria-label="持仓模拟视图">${button('industry','行业模拟')}${button('stocks','个股模拟')}${button('validation','披露验证与方法')}</div>${content}
    <details class="simulation-method"><summary>模型、数据及适用边界</summary><p>沿用 V2 行业状态结构与固定 Q/P/R；不启用机器学习新股先验、画像调 P 或动态 R。历史画像仍在“基金画像”中独立展示，没有强制把估计拉回旧偏好。</p><p>中信一级行业采用本地历史成分中有行情股票的等权收益代理，不是官方行业指数；本窗口最低行业成分覆盖 ${pct(data.quality.industry_member_coverage_min,1)}。历史分类与行情未逐日版本化，可能有修订；因此补算不能作为严格在线证据。没有校准过的不确定性不会伪装成95%置信区间。</p><p>仅试点A股主导基金，暂不覆盖港股汇率与复杂非股票资产的独立解释。结果不构成投资建议。</p></details>`;
}

function bindEquitySimulation(target, data, index) {
  const query = new URLSearchParams(location.search);
  let view = ['industry','stocks','validation'].includes(query.get('simView')) ? query.get('simView') : 'industry';
  let selectedDate = query.get('simDate') || data?.as_of;
  let industry = query.get('simIndustry') || '';
  let basis = query.get('simBasis')==='equity'?'equity':'nav';
  const render = () => {
    target.innerHTML = equitySimulationPanel(data,index,selectedDate,view,industry,basis);
    target.querySelectorAll('[data-simulation-view]').forEach(button=>button.addEventListener('click',()=>{view=button.dataset.simulationView; update();}));
    target.querySelector('[data-simulation-date]')?.addEventListener('change',event=>{selectedDate=event.target.value;update();});
    target.querySelector('[data-simulation-industry]')?.addEventListener('change',event=>{industry=event.target.value;update();});
    target.querySelector('[data-simulation-basis]')?.addEventListener('change',event=>{basis=event.target.value==='equity'?'equity':'nav';update();});
  };
  const update = () => {
    const url = new URL(location.href);
    url.searchParams.set('simView',view);
    url.searchParams.set('simBasis',basis);
    if(selectedDate) url.searchParams.set('simDate',selectedDate);
    if(industry) url.searchParams.set('simIndustry',industry);
    history.replaceState(null,'',url);
    render();
  };
  render();
}

const GENERIC_TABS = {
  "active-equity": [["performance", "业绩表现"], ["profile", "基金画像"], ["assets", "资产配置"], ["industries", "行业分析"], ["holdings", "持股分析"], ["simulation", "持仓模拟"], ["rebalancing", "调仓跟踪"], ["correlation", "相关性分析"], ["attribution", "业绩归因"], ["documents", "公告原文"]],
  "index-enhanced": [["performance", "业绩表现"], ["industries", "行业分析（相比基准）"], ["holdings", "持股分析（相比基准）"], ["rebalancing", "调仓跟踪"], ["correlation", "相关性分析"], ["documents", "公告原文"]],
  "pure-bond": [["perf", "业绩表现"], ["alloc", "资产配置"], ["bond", "券种结构"], ["corr", "相关性分析"], ["campisi", "业绩归因"], ["documents", "公告原文"]],
  "hybrid-bond": [["performance", "业绩表现"], ["profile", "权益画像"], ["evaluation", "五维评价"], ["selection", "基金优选"], ["assets", "资产配置"], ["bonds", "券种与利率敏感性"], ["convertibles", "转债穿透"], ["ipo", "打新分析"], ["industries", "行业分析"], ["holdings", "持股分析"], ["rebalancing", "调仓跟踪"], ["correlation", "相关性分析"], ["attribution", "业绩归因"], ["documents", "公告原文"]],
  "convertible-bond": [["performance", "业绩表现"], ["profile", "权益画像"], ["assets", "资产配置"], ["bonds", "券种与利率敏感性"], ["convertibles", "转债穿透"], ["ipo", "打新分析"], ["industries", "行业分析"], ["holdings", "持股与转债分析"], ["rebalancing", "调仓跟踪"], ["correlation", "相关性分析"], ["attribution", "业绩归因"], ["documents", "公告原文"]],
};

function genericPeriodRows(fund) {
  const labels = { "1m": "近1月", "3m": "近3月", "6m": "近6月", "1y": "近1年", "3y": "近3年", "5y": "近5年", ytd: "今年以来" };
  const performance = fund.performance || {};
  return Object.entries(labels).map(([key, label]) => [
    escapeHTML(label),
    `<strong class="${Number(performance.returns?.[key]) < 0 ? "value-negative" : "value-positive"}">${pct(performance.returns?.[key], 2, true)}</strong>`,
    pct(performance.drawdowns?.[key], 2, false, {preserveSmall:true}),
  ]);
}

function genericFundNavPoints(detail) {
  return (detail?.nav || []).map(([date, value]) => ({ date, fund: Number(value) }))
    .filter((point) => /^\d{4}-\d{2}-\d{2}$/.test(point.date) && Number.isFinite(point.fund) && point.fund > 0);
}

function navPointsFromStart(points, start) {
  if (!start) return points;
  const prior = points.filter((point) => point.date < start).at(-1);
  const selected = points.filter((point) => point.date >= start);
  return prior ? [prior, ...selected] : selected;
}

function genericRiskStatsRows(navPoints) {
  if (navPoints.length < 2) return [];
  const latestDate = new Date(navPoints.at(-1).date);
  const periodStart = (months) => {
    const date = new Date(latestDate);
    return FundResearch.monthStart(date.toISOString().slice(0, 10), months);
  };
  const row = (label, points) => {
    const stats = performanceStats(points);
    return [
      escapeHTML(label) + (points.length ? `<small>${points[0].date}—${points.at(-1).date}</small>` : ''),
      stats ? `<strong class="${stats.cumulative >= 0 ? "value-positive" : "value-negative"}">${pct(stats.cumulative, 2, true)}</strong>` : "—",
      stats ? pct(stats.annualizedReturn, 2, true) : "—",
      stats ? pct(stats.volatility, 2) : "—",
      stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : "—",
      stats ? num(stats.sharpe, 2) : "—",
      stats ? num(stats.calmar, 2) : "—",
    ];
  };
  return [["近1月", 1], ["近3月", 3], ["近6月", 6], ["今年以来", "ytd"], ["近1年", 12], ["近3年", 36], ["近5年", 60], ["可得历史", "all"]].map(([label, range]) => {
    const start = range === "all" ? null : range === "ytd" ? `${latestDate.getFullYear()}-01-01` : periodStart(range);
    const validity = typeof range === 'number' ? FundLifecycle.windowValidity(navPoints[0].date, navPoints.at(-1).date, range) : null;
    if (validity && !validity.complete) return [escapeHTML(validity.label), '—', '—', '—', '—', '—', '—'];
    return row(label, navPointsFromStart(navPoints, start));
  });
}

function genericCalendarRiskRows(navPoints) {
  const years = [...new Set(navPoints.map((point) => point.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
  return years.map((year) => {
    const points = navPoints.filter((point) => point.date.startsWith(year));
    const prior = navPoints.filter((point) => point.date < `${year}-01-01`).at(-1);
    const stats = performanceStats(prior ? [prior, ...points] : points);
    return [
      escapeHTML(year),
      stats ? `<strong class="${stats.cumulative >= 0 ? "value-positive" : "value-negative"}">${pct(stats.cumulative, 2, true)}</strong>` : "—",
      stats ? pct(stats.annualizedReturn, 2, true) : "—",
      stats ? pct(stats.volatility, 2) : "—",
      stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : "—",
      stats ? num(stats.sharpe, 2) : "—",
      stats ? num(stats.calmar, 2) : "—",
    ];
  });
}

const SECONDARY_BOND_RESEARCH_BENCHMARK = "SECONDARY_BOND_80BOND_20EQUITY";

function weightedResearchBenchmark(bondSeries, equitySeries, bondWeight = 0.8) {
  const equityMap = new Map((equitySeries || []).map(([date, value]) => [date, Number(value)]));
  const rows = (bondSeries || [])
    .map(([date, value]) => ({ date, bond: Number(value), equity: equityMap.get(date) }))
    .filter((row) => Number.isFinite(row.bond) && row.bond > 0 && Number.isFinite(row.equity) && row.equity > 0);
  if (rows.length < 2) return [];
  let wealth = 1;
  const output = [[rows[0].date, wealth]];
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    const intervalReturn = bondWeight * (current.bond / previous.bond - 1)
      + (1 - bondWeight) * (current.equity / previous.equity - 1);
    wealth *= 1 + intervalReturn;
    output.push([current.date, wealth]);
  }
  return output;
}

function genericBenchmark(fund, detail) {
  if (detail?.benchmark_code === SECONDARY_BOND_RESEARCH_BENCHMARK) {
    const benchmarks = window.FUND_COMMON_BENCHMARKS?.benchmarks || {};
    return {
      name: "80%中债新综合财富(总值)+20%中证800",
      series: weightedResearchBenchmark(benchmarks["CBA00101.CS"]?.series, benchmarks["000906.SH"]?.series),
    };
  }
  const common = window.FUND_COMMON_BENCHMARKS?.benchmarks?.[detail?.benchmark_code];
  const embedded = detail?.benchmark || [], shared = common?.series || [];
  const series = shared.length && (!embedded.length || shared.at(-1)[0] >= embedded.at(-1)[0]) ? shared : embedded;
  const name = fund.category === "index-enhanced" ? `跟踪指数 ${fund.tracking_index || detail?.benchmark_code || ""}` : common?.name || detail?.benchmark_code || "比较基准";
  return { name, series };
}

function genericBenchmarkRole(fund) {
  if (fund.category === "index-enhanced") return "跟踪指数";
  if (fund.category === "active-equity") return "统一权益研究基准（非合同基准）";
  if (fund.category === "convertible-bond") return "转债统一研究基准（非合同基准）";
  if (fund.category === "pure-bond" || fund.internal_category === "primary_bond") return "久期匹配债券研究基准（非合同基准）";
  if (fund.internal_category === "secondary_bond") return "固收+统一研究代理（非合同基准）";
  return "研究比较基准（非合同基准）";
}

function activeEquityPerformance(detail) {
  const fundPoints = genericFundNavPoints(detail);
  const benchmark = window.FUND_COMMON_BENCHMARKS?.benchmarks?.["000906.SH"];
  if (fundPoints.length < 2 || !benchmark?.series?.length) return null;
  const indexByDay = new Map(benchmark.series);
  const monthNumber = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const endpoints = new Map();
  for (const {date, fund} of fundPoints) {
    const index = indexByDay.get(date);
    if (!Number.isFinite(index) || index <= 0) continue;
    const month = monthNumber(date);
    if (!endpoints.has(month) || endpoints.get(month).date < date) {
      endpoints.set(month, {date, fund, index});
    }
  }
  if (endpoints.size < 13) return null;
  const latest = Math.max(...endpoints.keys());
  const fundReturns = [], benchmarkReturns = [];
  let firstDate = '', lastDate = '';
  // A monthly return requires adjacent calendar months with the same two dates on both series.
  for (let month = latest - 59; month <= latest; month++) {
    const previous = endpoints.get(month - 1), current = endpoints.get(month);
    if (!previous || !current) continue;
    if (!firstDate) firstDate = previous.date;
    lastDate = current.date;
    fundReturns.push(current.fund / previous.fund - 1);
    benchmarkReturns.push(current.index / previous.index - 1);
  }
  if (fundReturns.length < 12) return null;
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
  const stdev = (values) => {
    if (values.length < 2) return null;
    const average = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
  };
  const cumulative = (values) => values.reduce((wealth, value) => wealth * (1 + value), 1) - 1;
  const years = fundReturns.length / 12;
  const annualized = (values) => (1 + cumulative(values)) ** (1 / years) - 1;
  const excess = fundReturns.map((value, index) => value - benchmarkReturns[index]);
  const negative = fundReturns.filter((value) => value < 0);
  const annualizedReturn = annualized(fundReturns);
  const volatility = stdev(fundReturns) * Math.sqrt(12);
  const downside = negative.length ? Math.sqrt(mean(negative.map((value) => value ** 2))) * Math.sqrt(12) : null;
  const trackingError = stdev(excess) * Math.sqrt(12);
  const upFund = fundReturns.filter((_, index) => benchmarkReturns[index] > 0);
  const upBenchmark = benchmarkReturns.filter((value) => value > 0);
  const downFund = fundReturns.filter((_, index) => benchmarkReturns[index] < 0);
  const downBenchmark = benchmarkReturns.filter((value) => value < 0);
  const scenarios = [
    ["中证800上涨的月份", upFund, upBenchmark],
    ["中证800下跌的月份", downFund, downBenchmark],
    ["中证800表现最差的25%月份", [], []],
  ];
  const sortedBenchmark = benchmarkReturns.slice().sort((left, right) => left - right);
  const cutoff = sortedBenchmark[Math.max(0, Math.ceil(sortedBenchmark.length * 0.25) - 1)];
  benchmarkReturns.forEach((value, index) => {
    if (value <= cutoff) { scenarios[2][1].push(fundReturns[index]); scenarios[2][2].push(value); }
  });
  return {
    observations: fundReturns.length,
    firstDate, lastDate,
    skippedMonths: monthNumber(lastDate) - monthNumber(firstDate) - fundReturns.length,
    annualizedReturn,
    annualizedExcess: annualized(fundReturns) - annualized(benchmarkReturns),
    volatility,
    downside,
    sharpe: volatility > 0 ? annualizedReturn / volatility : null,
    sortino: downside > 0 ? annualizedReturn / downside : null,
    trackingError,
    informationRatio: trackingError > 0 ? (annualized(fundReturns) - annualized(benchmarkReturns)) / trackingError : null,
    winRate: excess.filter((value) => value > 0).length / excess.length,
    upCapture: mean(upBenchmark) ? mean(upFund) / mean(upBenchmark) : null,
    downCapture: mean(downBenchmark) ? mean(downFund) / mean(downBenchmark) : null,
    scenarios: scenarios.map(([label, fundValues, benchmarkValues]) => [
      label, `${fundValues.length}个月`, pct(mean(fundValues), 2, true), pct(mean(benchmarkValues), 2, true),
      fundValues.length ? pct(fundValues.filter((value, index) => value > benchmarkValues[index]).length / fundValues.length, 1) : "—",
    ]),
  };
}

function renderEquityBenchmarkSummary(stats) {
  const {observations, winRate} = stats;
  const wins = Math.round(winRate * observations);
  const annualGap = pct(stats.annualizedExcess, 1, true).replace(/%$/, " 个百分点");
  return `<article class="subpanel equity-benchmark-summary">
    <div class="subpanel-heading"><div><h3>与中证800相比的收益和风险</h3>
      <span>${escapeHTML(stats.firstDate)} 至 ${escapeHTML(stats.lastDate)} · 每月最后共同有效日 · 中证800为统一研究基准${stats.skippedMonths ? ` · ${stats.skippedMonths} 段因缺相邻月数据未纳入` : ""}</span>
    </div></div>
    <div class="research-metric-grid benchmark-highlights">
      ${metric("跑赢中证800的月份占比", pct(winRate, 1), `${observations} 个观察月中有 ${wins} 个月跑赢`)}
      ${metric("年化收益差", annualGap, "基金年化收益减去指数年化收益", annualGap.startsWith("+") ? "up" : /^[−-]/.test(annualGap) ? "down" : "")}
      ${metric("基金年化波动率", pct(stats.volatility, 1), "根据这些月份的基金收益计算")}
    </div>
    <details class="benchmark-methods"><summary>分市场表现与专业风险指标</summary>
      ${renderTable(["市场情况", "月份数", "基金月均收益", "中证800月均收益", "跑赢指数的月份占比"], stats.scenarios)}
      <div class="research-metric-grid benchmark-extra">
        ${metric("上涨捕获率", pct(stats.upCapture, 1), "指数上涨月份，基金与指数月均收益之比")}
        ${metric("下跌捕获率", pct(stats.downCapture, 1), "指数下跌月份，基金与指数月均收益之比")}
        ${metric("跟踪误差", pct(stats.trackingError, 1), "基金与指数月收益差的年化波动")}
        ${metric("信息比率", num(stats.informationRatio, 2), "年化收益差除以跟踪误差")}
        ${metric("下行波动（年化）", pct(stats.downside, 1), "基于基金负收益月份")}
        ${metric("夏普比率（Sharpe）", num(stats.sharpe, 2), "年化收益除以收益波动")}
        ${metric("索提诺比率（Sortino）", num(stats.sortino, 2), "年化收益除以下行波动")}
      </div>
    </details>
  </article>`;
}

function hybridBondEvaluationSeries(detail, years) {
  const fundPoints = genericFundNavPoints(detail);
  const benchmarks = window.FUND_COMMON_BENCHMARKS?.benchmarks || {};
  const bondSeries = benchmarks["CBA00101.CS"]?.series || [];
  const equitySeries = benchmarks["000906.SH"]?.series || [];
  const bondMap = new Map(bondSeries.map(([date, value]) => [date, Number(value)]));
  const equityMap = new Map(equitySeries.map(([date, value]) => [date, Number(value)]));
  let rows = fundPoints.map((point) => ({
    date: point.date,
    fund: Number(point.fund),
    bond: bondMap.get(point.date),
    equity: equityMap.get(point.date),
  })).filter((row) => [row.fund, row.bond, row.equity].every((value) => Number.isFinite(value) && value > 0));
  // Inputs can be daily. Explicitly resample common dates to the last observation of each week.
  rows = FundResearch.weekly(rows);
  if (rows.length < 3) return null;
  const endDate = new Date(rows.at(-1).date);
  const startDate = new Date(endDate);
  startDate.setFullYear(startDate.getFullYear() - years);
  const start = startDate.toISOString().slice(0, 10);
  const prior = rows.filter((row) => row.date < start).at(-1);
  rows = rows.filter((row) => row.date >= start);
  if (prior) rows = [prior, ...rows];
  if (rows.length < 3) return null;
  const returns = rows.slice(1).map((row, index) => {
    const previous = rows[index];
    const fund = row.fund / previous.fund - 1;
    const bond = row.bond / previous.bond - 1;
    const equity = row.equity / previous.equity - 1;
    return { date: row.date, fund, bond, equity, proxy: 0.8 * bond + 0.2 * equity };
  });
  return { rows, returns };
}

function hybridBondFiveDimensionMetrics(detail, holdingHistory, years = 3) {
  const series = hybridBondEvaluationSeries(detail, years);
  if (!series || series.returns.length < 12) return null;
  const values = series.returns;
  const mean = (items) => items.length ? items.reduce((sum, value) => sum + value, 0) / items.length : null;
  const stdev = (items) => {
    if (items.length < 2) return null;
    const average = mean(items);
    return Math.sqrt(items.reduce((sum, value) => sum + (value - average) ** 2, 0) / (items.length - 1));
  };
  const betaOf = (items) => {
    if (items.length < 3) return null;
    const fundMean = mean(items.map((item) => item.fund));
    const marketMean = mean(items.map((item) => item.equity));
    const covariance = items.reduce((sum, item) => sum + (item.fund - fundMean) * (item.equity - marketMean), 0) / (items.length - 1);
    const variance = items.reduce((sum, item) => sum + (item.equity - marketMean) ** 2, 0) / (items.length - 1);
    return variance > 0 ? covariance / variance : null;
  };
  const fundReturns = values.map((item) => item.fund);
  const proxyReturns = values.map((item) => item.proxy);
  const excessReturns = values.map((item) => item.fund - item.proxy);
  const equityBeta = betaOf(values);
  const alphaWeekly = Number.isFinite(equityBeta) ? mean(fundReturns) - equityBeta * mean(values.map((item) => item.equity)) : null;
  const trackingError = stdev(excessReturns);
  const rollingWindow = Math.min(52, Math.max(13, Math.round(values.length / Math.max(years, 1))));
  let rollingWins = 0;
  let rollingSamples = 0;
  for (let end = rollingWindow; end <= values.length; end += 1) {
    const window = values.slice(end - rollingWindow, end);
    const fundWealth = window.reduce((wealth, item) => wealth * (1 + item.fund), 1);
    const proxyWealth = window.reduce((wealth, item) => wealth * (1 + item.proxy), 1);
    rollingWins += fundWealth > proxyWealth ? 1 : 0;
    rollingSamples += 1;
  }
  const rollingBetas = [];
  for (let end = 26; end <= values.length; end += 1) {
    const beta = betaOf(values.slice(end - 26, end));
    if (Number.isFinite(beta)) rollingBetas.push(beta);
  }
  const geometricMean = (items, key) => items.length
    ? items.reduce((wealth, item) => wealth * (1 + item[key]), 1) ** (1 / items.length) - 1
    : null;
  const capture = (items) => {
    const fund = geometricMean(items, "fund");
    const market = geometricMean(items, "equity");
    return Number.isFinite(fund) && Number.isFinite(market) && Math.abs(market) > 1e-12 ? fund / market : null;
  };
  const upCapture = capture(values.filter((item) => item.equity > 0));
  const downCapture = capture(values.filter((item) => item.equity < 0));
  const latestTop10 = holdingHistory?.quarterly?.at(-1);
  const currentStockDisclosure = latestTop10?.report_date === detail?.fund?.asset?.report_date;
  const hhi = currentStockDisclosure && latestTop10?.holdings?.some(item => Number(item.weight) > 0)
    ? latestTop10.holdings.slice(0, 10).reduce((sum, item) => sum + Number(item.weight || 0) ** 2, 0)
    : null;
  const stats = performanceStats(series.rows.map((row) => ({ date: row.date, fund: row.fund })));
  const downside = Math.sqrt(mean(fundReturns.map((value) => Math.min(value, 0) ** 2))) * Math.sqrt(52);
  return {
    start: series.rows[0].date,
    end: series.rows.at(-1).date,
    observations: values.length,
    rollingWinRate: rollingSamples ? rollingWins / rollingSamples : null,
    rollingSamples,
    jensenAlpha: Number.isFinite(alphaWeekly) ? alphaWeekly * 52 : null,
    informationRatio: trackingError > 1e-12 ? mean(excessReturns) * 52 / (trackingError * Math.sqrt(52)) : null,
    maxDrawdown: stats?.maxDrawdown,
    downsideDeviation: downside,
    recoveryDays: stats?.recoveryDays,
    recoveryDate: stats?.recoveryDate,
    equityBeta,
    betaVolatility: stdev(rollingBetas),
    betaSamples: rollingBetas.length,
    hhi,
    hhiDate: latestTop10?.report_date,
    upCapture,
    downCapture,
    captureRatio: Number.isFinite(upCapture) && Number.isFinite(downCapture) && Math.abs(downCapture) > 1e-12 ? upCapture / downCapture : null,
  };
}

function renderHybridBondEvaluationWindow(fund, detail, holdingHistory, years) {
  const value = hybridBondFiveDimensionMetrics(detail, holdingHistory, years);
  if (!value) return '<article class="subpanel"><p class="empty-copy">所选窗口内基金、债券指数与中证800共同样本不足，暂不输出评价指标。</p></article>';
  const recovered = Number.isFinite(value.recoveryDays) ? `${value.recoveryDays}天` : "尚未修复";
  const dimensions = [
    ["01", "收益能力", "关注主动收益的持续性和效率", [
      metric("滚动胜率", pct(value.rollingWinRate, 1), `${value.rollingSamples}个滚动窗口`),
      metric("Jensen's Alpha", pct(value.jensenAlpha, 2, true), "中证800 · 年化"),
      metric("信息比率", num(value.informationRatio, 2), "相对80/20透明代理"),
    ]],
    ["02", "风控能力", "同时观察损失深度、下行波动与修复效率", [
      metric("最大回撤（周频）", pct(value.maxDrawdown, 2, false, {preserveSmall:true}), `${value.start}—${value.end}`),
      metric("下行标准差", pct(value.downsideDeviation, 2), "周频年化"),
      metric("修复天数", recovered, value.recoveryDate ? `修复于${value.recoveryDate}` : "截至窗口终点"),
    ]],
    ["03", "策略稳定性", "识别权益风险暴露、漂移与集中度", [
      metric("权益Beta", num(value.equityBeta, 3), "相对中证800"),
      metric("Beta波动率", num(value.betaVolatility, 3), `${value.betaSamples}个26周窗口`),
      metric("前十大持股HHI", isFiniteValue(value.hhi) ? num(value.hhi, 4) : "不适用 / 无当期披露", isFiniteValue(value.hhi) ? value.hhiDate : "不沿用历史股票持仓"),
    ]],
    ["04", "市场适应性", "衡量上涨参与、下跌防御和非线性收益效率", [
      metric("上涨捕获率", pct(value.upCapture, 1), "中证800上涨周"),
      metric("下跌捕获率", pct(value.downCapture, 1), "中证800下跌周"),
      metric("捕获比率", num(value.captureRatio, 2), "上涨捕获/下跌捕获"),
    ]],
  ];
  const managerChecks = [
    ["核心人物 · 从业年限", (fund.manager || []).join("、") || "经理姓名缺失", "需补履历与从业起点"],
    ["核心人物 · 产品评价", "已有基金历史业绩", "仍需同策略产品与决策归属证据"],
    ["团队与协作 · 团队稳定性", "待尽调", "需成员、变更和分工记录"],
    ["团队与协作 · 协作模式", "待尽调", "需投委会、风控与流程材料"],
    ["公司平台 · 实力与文化", fund.fund_company || "公司字段缺失", "公司名称不等于平台能力结论"],
    ["公司平台 · 产品与资源倾斜", "待尽调", "需产品定位与资源投入证据"],
  ].map(([item, status, boundary]) => [escapeHTML(item), `<strong>${escapeHTML(status)}</strong>`, escapeHTML(boundary)]);
  return `
    <div class="evaluation-audit-strip"><span>评价区间 ${escapeHTML(value.start)}—${escapeHTML(value.end)}</span><span>${value.observations}个周频共同观测</span><span>12项量化指标中 ${[value.rollingWinRate, value.jensenAlpha, value.informationRatio, value.maxDrawdown, value.downsideDeviation, value.equityBeta, value.betaVolatility, value.hhi, value.upCapture, value.downCapture, value.captureRatio].filter(Number.isFinite).length + (value.recoveryDate || !Number.isFinite(value.recoveryDays) ? 1 : 0)} 项可解释</span></div>
    <div class="evaluation-dimension-grid">${dimensions.map(([index, name, summary, metrics]) => `<article class="evaluation-dimension-card"><div><span>${index}</span><h3>${name}</h3><p>${summary}</p></div><section class="research-metric-grid metric-three">${metrics.join("")}</section></article>`).join("")}</div>
    <article class="subpanel evaluation-management"><div class="subpanel-heading"><div><h3>05 · 管理能力（定性尽调）</h3><span>不从收益、规模或公司名称反推能力，不计入量化总分</span></div></div>${renderTable(["观察项", "当前可见信息", "仍需证据"], managerChecks)}</article>
    <article class="subpanel"><div class="subpanel-heading"><div><h3>方法与代理口径</h3><span>复现指标框架，不照搬对方页面结论</span></div></div><div class="evaluation-method-grid"><p><strong>同类代理</strong><span>80%中债新综合财富(总值)指数 + 20%中证800，取每周最后一个共同有效日后计算周收益，按52周年化；缺失日不补值。用于滚动胜率和信息比率。</span></p><p><strong>权益市场因子</strong><span>中证800，用于Jensen's Alpha、权益Beta及上下行捕获。</span></p><p><strong>持仓集中度</strong><span>最新季度真实前十大持股占基金净值权重平方和；季度披露并不代表实时组合。</span></p><p><strong>不做综合打分</strong><span>研报本篇只给出指标选取，没有统一权重；页面因此保留原始指标，不制造总分或排名。</span></p></div></article>`;
}

function genericHybridBondEvaluationPanel(fund, detail, holdingHistory) {
  return `
    <div class="panel-intro"><div><p class="eyebrow">FIVE-DIMENSION PROFILE</p><h2>固收+五维评价</h2></div><div class="evaluation-window-control"><label for="hybrid-evaluation-window">评价窗口</label><select id="hybrid-evaluation-window"><option value="1">近1年</option><option value="3" selected>近3年</option><option value="5">近5年</option></select></div></div>
    <p class="method-note evaluation-lead">参考“收益能力—风控能力—策略稳定性—市场适应性—管理能力”框架。量化部分直接使用本基金真实净值、公共指数与披露持仓；管理能力保留尽调边界。</p>
    <div id="hybrid-evaluation-output">${renderHybridBondEvaluationWindow(fund, detail, holdingHistory, 3)}</div>`;
}

function bindHybridBondEvaluation(fund, detail, holdingHistory) {
  const select = document.querySelector("#hybrid-evaluation-window");
  const output = document.querySelector("#hybrid-evaluation-output");
  if (!select || !output) return;
  select.addEventListener("change", () => {
    output.innerHTML = renderHybridBondEvaluationWindow(fund, detail, holdingHistory, Number(select.value));
  });
}

function holdingValuation(period) {
  const holdings = period?.holdings || [];
  const valid = holdings.filter((item) => Number(item.weight) > 0 && item.characteristics);
  const weighted = (key, predicate = (value) => Number.isFinite(value)) => {
    const rows = valid.filter(item => isFiniteValue(item.characteristics[key]))
      .map(item => [Number(item.weight), Number(item.characteristics[key])])
      .filter(([, value]) => predicate(value));
    const total = rows.reduce((sum, [weight]) => sum + weight, 0);
    return total > 0 ? rows.reduce((sum, [weight, value]) => sum + weight * value, 0) / total : null;
  };
  const peRows = valid.map((item) => [Number(item.weight), Number(item.characteristics?.pe_ttm)]).filter(([, value]) => Number.isFinite(value) && value > 0);
  const peWeight = peRows.reduce((sum, [weight]) => sum + weight, 0);
  const peValues = peRows.map(([, value]) => value).sort((left, right) => left - right);
  return {
    reportDate: period?.report_date,
    valid: peRows.length,
    total: holdings.length,
    weightedPe: peWeight ? peRows.reduce((sum, [weight, value]) => sum + weight * value, 0) / peWeight : null,
    harmonicPe: peWeight ? peWeight / peRows.reduce((sum, [weight, value]) => sum + weight / value, 0) : null,
    cappedPe: peWeight ? peRows.reduce((sum, [weight, value]) => sum + weight * Math.min(value, 100), 0) / peWeight : null,
    medianPe: peValues.length ? (peValues[Math.floor((peValues.length - 1) / 2)] + peValues[Math.floor(peValues.length / 2)]) / 2 : null,
    weightedPb: weighted("pb_mrq", (value) => Number.isFinite(value) && value > 0),
    weightedRoe: weighted("roe_ttm"),
  };
}

function holdingConcentration(period) {
  const holdings=period?.holdings || [],zero=holdings.length===0 && (period?.zero_stock_verified===true || period?.equity_meta?.status==='not_applicable_zero_stock' || period?.equity_meta?.stock_weight_nav===0);
  if (period?.security_conflicts?.length || (!holdings.length && !zero) || holdings.some(h=>typeof h.weight!=='number' || !Number.isFinite(h.weight) || h.weight<0)) return {top10:null,top20:null,total:null,count:holdings.length};
  const weights=holdings.map(h=>h.weight).sort((a,b)=>b-a),sum=n=>weights.slice(0,n).reduce((a,b)=>a+b,0);
  return {top10:sum(10),top20:sum(20),total:sum(weights.length),count:weights.length};
}

const PURE_BOND_DURATION_BENCHMARKS = [
  ["CBA00101.CS", "总值"],
  ["CBA00111.CS", "1年以下"],
  ["CBA00121.CS", "1-3年"],
  ["CBA00131.CS", "3-5年"],
  ["CBA00141.CS", "5-7年"],
  ["CBA00151.CS", "7-10年"],
  ["CBA00161.CS", "10年以上"],
];

const HYBRID_BOND_EQUITY_BENCHMARKS = [
  ["000300.SH", "沪深300"],
  ["000905.SH", "中证500"],
  ["000906.SH", "中证800"],
];

function matchedPureBondBenchmark(duration) {
  if (!isFiniteValue(duration)) return "CBA00101.CS";
  if (duration < 1) return "CBA00111.CS";
  if (duration < 3) return "CBA00121.CS";
  if (duration < 5) return "CBA00131.CS";
  if (duration < 7) return "CBA00141.CS";
  if (duration < 10) return "CBA00151.CS";
  return "CBA00161.CS";
}

function fundComparisonBenchmark(code) {
  return window.FundBenchmarks?.get(code) || window.FUND_COMMON_BENCHMARKS?.benchmarks?.[code];
}

function pureBondComparisonPoints(detail, benchmarkCode) {
  const fundPoints = genericFundNavPoints(detail);
  const benchmark = fundComparisonBenchmark(benchmarkCode);
  if (fundPoints.length < 2 || !benchmark?.series?.length) return [];
  const benchmarkMap = new Map(benchmark.series.map(([date, value]) => [date, Number(value)]));
  let aligned = fundPoints
    .filter((point) => Number.isFinite(benchmarkMap.get(point.date)) && benchmarkMap.get(point.date) > 0)
    .map((point) => ({ date: point.date, fund: point.fund, benchmark: benchmarkMap.get(point.date) }));
  return aligned.length >= 2 ? rebaseNavPoints(aligned) : [];
}

function renderPureBondComparisonChart(points, fundName, benchmarkName) {
  const series = rebaseNavPoints(points || []).map((point) => ({
    report_date: point.date,
    fund_return: Number(point.fund) - 1,
    benchmark_return: Number(point.benchmark) - 1,
  }));
  const plot = renderMiniLineChart(series, [
    { key: "fund_return", label: `${fundName}累计收益`, color: "#0a7c78", width: 3.2 },
    { key: "benchmark_return", label: benchmarkName, color: "#c69a4b", width: 2.5 },
  ], `${fundName}与${benchmarkName}累计收益对比`, false, true);
  return `${series.length ? `<p class="method-note">实际共同区间 ${escapeHTML(series[0].report_date)} — ${escapeHTML(series.at(-1).report_date)}；首日收益归一为0%。</p>` : ''}${plot}`;
}

function genericPureBondIndexComparison(fund, detail) {
  const duration = detail?.duration_history?.at(-1)?.duration ?? fund.duration?.value;
  const selected = matchedPureBondBenchmark(duration);
  const benchmarkCandidates = fund.category === "hybrid-bond"
    ? [...PURE_BOND_DURATION_BENCHMARKS, ...HYBRID_BOND_EQUITY_BENCHMARKS, ...(window.FundBenchmarks?.options || [])]
    : PURE_BOND_DURATION_BENCHMARKS;
  const available = benchmarkCandidates.filter(([code]) => fundComparisonBenchmark(code));
  const extraStatus = fund.category === "hybrid-bond" ? window.FundBenchmarks?.status(fund) || "" : "";
  if (!available.length) return extraStatus ? `<article class="subpanel pure-bond-index-panel">${extraStatus}</article>` : "";
  const benchmark = fundComparisonBenchmark(selected) || fundComparisonBenchmark(available[0][0]);
  const code = fundComparisonBenchmark(selected) ? selected : available[0][0];
  const points = pureBondComparisonPoints(detail, code);
  const maxIndex = Math.max(points.length - 1, 1);
  return `
    <article class="subpanel chart-subpanel pure-bond-index-panel">${extraStatus}
      <div class="subpanel-heading"><div><h3>指数对比</h3><span>${fund.category === "hybrid-bond" ? "债券期限、权益宽基与固收+基金指数（可切换）" : "vs 中债新综合财富指数（按久期匹配期限档）"}</span></div><button type="button" class="text-button" id="pure-bond-index-reset">重置缩放</button></div>
      <label class="pure-bond-index-select"><span class="sr-only">比较指数</span><select id="pure-bond-index-select">${available.map(([value, label]) => `<option value="${value}"${value === code ? " selected" : ""}>${escapeHTML(label)}${fundComparisonBenchmark(value)?.source === "workbook" ? ` · 至 ${escapeHTML(fundComparisonBenchmark(value).last_date)}` : ""}</option>`).join("")}</select></label>
      <div id="pure-bond-index-output">${points.length ? renderPureBondComparisonChart(points, fund.name, benchmark.name) : '<p class="empty-copy">基金与期限指数共同日期不足。</p>'}</div>
      <div class="dual-range-control" id="pure-bond-index-range" style="--range-start:0%;--range-end:100%">
        <div class="dual-range-track"><span></span></div>
        <input type="range" class="dual-range-start" min="0" max="${maxIndex}" value="0" aria-label="指数对比起始日期">
        <input type="range" class="dual-range-end" min="0" max="${maxIndex}" value="${maxIndex}" aria-label="指数对比结束日期">
        <div class="dual-range-labels"><span>${escapeHTML(points[0]?.date || "—")}</span><small>拖动横条中段可平移，拖动两端可缩放</small><span>${escapeHTML(points.at(-1)?.date || "—")}</span></div>
      </div>
      <p id="pure-bond-index-note" class="method-note">默认按最新久期${isFiniteValue(duration) ? `（${num(duration, 2)}年）` : "缺失时使用总值"}匹配债券期限档；${fund.category === "hybrid-bond" ? "可切换权益宽基观察含权风险，" : ""}此项仅为最新久期研究参照，不代表全历史合同基准；基金与指数在所选区间共同首日归一化，债券财富指数包含票息再投资。</p>
    </article>`;
}

function bindPureBondIndexComparison(fund, detail) {
  const select = document.querySelector("#pure-bond-index-select");
  const output = document.querySelector("#pure-bond-index-output");
  const range = document.querySelector("#pure-bond-index-range");
  const startInput = range?.querySelector(".dual-range-start");
  const endInput = range?.querySelector(".dual-range-end");
  const selectedTrack = range?.querySelector(".dual-range-track span");
  const labels = range?.querySelectorAll(".dual-range-labels > span");
  const reset = document.querySelector("#pure-bond-index-reset");
  const note = document.querySelector("#pure-bond-index-note");
  if (!select || !output || !range || !startInput || !endInput) return;
  let points = [];
  let benchmarkName = "";
  const updateRangeStyle = () => {
    const max = Math.max(Number(endInput.max), 1);
    range.style.setProperty("--range-start", `${Number(startInput.value) / max * 100}%`);
    range.style.setProperty("--range-end", `${Number(endInput.value) / max * 100}%`);
    if (labels?.length === 2 && points.length) {
      labels[0].textContent = points[Number(startInput.value)]?.date || "—";
      labels[1].textContent = points[Number(endInput.value)]?.date || "—";
    }
  };
  const drawWindow = () => {
    if (!points.length) {
      output.innerHTML = '<p class="empty-copy">基金与该指数共同日期不足。</p>';
      return;
    }
    const start = Math.min(Number(startInput.value), points.length - 2);
    const end = Math.max(Number(endInput.value), start + 1);
    const selected = points.slice(start, end + 1);
    output.innerHTML = renderPureBondComparisonChart(selected, fund.name, benchmarkName);
    updateRangeStyle();
    bindMiniLineCharts();
  };
  const resetRange = () => {
    const max = Math.max(points.length - 1, 1);
    startInput.max = max;
    endInput.max = max;
    startInput.value = 0;
    endInput.value = max;
    drawWindow();
  };
  const loadIndex = () => {
    const benchmark = fundComparisonBenchmark(select.value);
    points = pureBondComparisonPoints(detail, select.value);
    benchmarkName = benchmark?.name || select.value;
    if (note) note.textContent = benchmark?.source === 'workbook'
      ? `当前显示「${benchmark.name}（${select.value}）」；指数源数据截至 ${benchmark.last_date}。研究对照不替代合同基准；按所选区间共同首日归一。工作簿有新值后更新。`
      : `默认按基金最新久期自动匹配期限档；当前显示「${select.options[select.selectedIndex]?.text || select.value}」。最新久期仅用于研究参照，不代表全历史合同基准；所选区间首个共同有效日归一。`;
    resetRange();
  };
  startInput.addEventListener("input", () => {
    if (Number(startInput.value) >= Number(endInput.value)) startInput.value = Math.max(0, Number(endInput.value) - 1);
    drawWindow();
  });
  endInput.addEventListener("input", () => {
    if (Number(endInput.value) <= Number(startInput.value)) endInput.value = Math.min(Number(endInput.max), Number(startInput.value) + 1);
    drawWindow();
  });
  selectedTrack?.addEventListener("pointerdown", (event) => {
    const bounds = range.querySelector(".dual-range-track").getBoundingClientRect();
    const initialX = event.clientX;
    const initialStart = Number(startInput.value);
    const initialEnd = Number(endInput.value);
    const width = initialEnd - initialStart;
    const max = Number(endInput.max);
    selectedTrack.setPointerCapture(event.pointerId);
    const move = (moveEvent) => {
      const shift = Math.round((moveEvent.clientX - initialX) / Math.max(bounds.width, 1) * max);
      const nextStart = Math.max(0, Math.min(max - width, initialStart + shift));
      startInput.value = nextStart;
      endInput.value = nextStart + width;
      drawWindow();
    };
    const stop = () => {
      selectedTrack.removeEventListener("pointermove", move);
      selectedTrack.removeEventListener("pointerup", stop);
      selectedTrack.removeEventListener("pointercancel", stop);
    };
    selectedTrack.addEventListener("pointermove", move);
    selectedTrack.addEventListener("pointerup", stop);
    selectedTrack.addEventListener("pointercancel", stop);
  });
  select.addEventListener("change", loadIndex);
  reset?.addEventListener("click", resetRange);
  loadIndex();
}

function chartExtent(values, reference = null) {
  const finiteValues = values.map(Number).filter(Number.isFinite);
  if (isFiniteValue(reference)) finiteValues.push(Number(reference));
  if (!finiteValues.length) return [0, 1];
  const rawMin = Math.min(...finiteValues);
  const rawMax = Math.max(...finiteValues);
  const padding = Math.max((rawMax - rawMin) * 0.12, Math.abs(rawMax || 1) * 0.03, 0.01);
  return [rawMin - padding, rawMax + padding];
}

function renderPureBondTripleAxisChart(leverageHistory, durationHistory, yieldHistory) {
  const series = [
    { id: "leverage", label: "杠杆率", color: "#102c45", format: "leverage", values: leverageHistory, key: "leverage" },
    { id: "duration", label: "修正久期", color: "#c69a4b", format: "years", values: durationHistory, key: "duration" },
    { id: "yield", label: "10年期国债到期收益率", color: "#0a7c78", format: "percent-point", values: yieldHistory, key: "yield10" },
  ].filter((item) => item.values?.length);
  if (series.length < 2) return '<p class="empty-copy">杠杆、久期与国债收益率共同历史不足。</p>';
  const allDates = series.flatMap((item) => item.values.map((value) => value.report_date)).sort();
  const minTime = new Date(allDates[0]).getTime();
  const maxTime = new Date(allDates.at(-1)).getTime();
  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime) || minTime === maxTime) return '<p class="empty-copy">时间序列不足。</p>';
  const width = 1040;
  const height = 390;
  const margin = { top: 34, right: 170, bottom: 52, left: 70 };
  const plotRight = width - margin.right;
  const plotBottom = height - margin.bottom;
  const x = (date) => margin.left + (new Date(date).getTime() - minTime) / (maxTime - minTime) * (plotRight - margin.left);
  const ranges = {
    leverage: chartExtent(leverageHistory.map((item) => item.leverage), 1),
    duration: chartExtent(durationHistory.map((item) => item.duration)),
    yield: chartExtent(yieldHistory.map((item) => item.yield10)),
  };
  const y = (id, value) => margin.top + (ranges[id][1] - Number(value)) / Math.max(ranges[id][1] - ranges[id][0], 0.0001) * (plotBottom - margin.top);
  const ticks = Array.from({ length: 5 }, (_, index) => index / 4);
  const axisValue = (id, ratio) => ranges[id][1] - ratio * (ranges[id][1] - ranges[id][0]);
  const tickLabel = (id, value) => id === "leverage" ? `${num(value, 2)}x` : id === "duration" ? `${num(value, 2)}年` : `${num(value, 2)}%`;
  const timeTicks = Array.from({ length: 7 }, (_, index) => minTime + index / 6 * (maxTime - minTime));
  const pointGroups = series.flatMap((item) => item.values.map((value) => {
    const px = x(value.report_date);
    const py = y(item.id, value[item.key]);
    return `<g class="triple-axis-point" data-series="${item.id}" data-label="${escapeHTML(item.label)}" data-format="${item.format}" data-date="${escapeHTML(value.report_date)}" data-value="${Number(value[item.key])}" data-x="${px.toFixed(2)}" data-y="${py.toFixed(2)}"></g>`;
  })).join("");
  return `
    <div class="mini-chart-legend triple-axis-legend">${series.map((item) => `<span style="--line-color:${item.color}">${escapeHTML(item.label)}</span>`).join("")}</div>
    <div class="triple-axis-chart-wrap">
      <svg class="triple-axis-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="杠杆、久期与10年期国债到期收益率三轴联合图">
        ${ticks.map((ratio) => {
          const py = margin.top + ratio * (plotBottom - margin.top);
          return `<line x1="${margin.left}" y1="${py}" x2="${plotRight}" y2="${py}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${py + 4}" class="chart-axis-label triple-axis-leverage-label" text-anchor="end">${tickLabel("leverage", axisValue("leverage", ratio))}</text>${durationHistory.length ? `<text x="${plotRight + 12}" y="${py + 4}" class="chart-axis-label triple-axis-duration-label">${tickLabel("duration", axisValue("duration", ratio))}</text>` : ""}<text x="${width - 8}" y="${py + 4}" class="chart-axis-label triple-axis-yield-label" text-anchor="end">${tickLabel("yield", axisValue("yield", ratio))}</text>`;
        }).join("")}
        ${ranges.leverage[0] <= 1 && ranges.leverage[1] >= 1 ? `<line x1="${margin.left}" y1="${y("leverage", 1)}" x2="${plotRight}" y2="${y("leverage", 1)}" class="triple-axis-reference"/>` : ""}
        ${series.map((item) => `<polyline points="${item.values.map((value) => `${x(value.report_date).toFixed(1)},${y(item.id, value[item.key]).toFixed(1)}`).join(" ")}" class="chart-line" style="stroke:${item.color};stroke-width:${item.id === "yield" ? 2.7 : 3}"/>`).join("")}
        ${timeTicks.map((time, index) => `<text x="${margin.left + index / 6 * (plotRight - margin.left)}" y="${height - 15}" class="chart-axis-label" text-anchor="${index === 0 ? "start" : index === 6 ? "end" : "middle"}">${new Date(time).getUTCFullYear()}</text>`).join("")}
        ${pointGroups}
        <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${plotBottom}" class="triple-axis-crosshair" hidden/>
        ${series.map((item) => `<circle r="4.5" class="triple-axis-hover-dot" data-series="${item.id}" style="stroke:${item.color}" hidden/>`).join("")}
        <rect x="${margin.left}" y="${margin.top}" width="${plotRight - margin.left}" height="${plotBottom - margin.top}" class="triple-axis-hover-target"/>
      </svg>
      <div class="triple-axis-hover-card" hidden></div>
    </div>`;
}

function bindPureBondTripleAxisCharts() {
  document.querySelectorAll(".triple-axis-chart-wrap").forEach((wrap) => {
    if (wrap.dataset.hoverBound === "true") return;
    const svg = wrap.querySelector(".triple-axis-chart");
    const target = svg?.querySelector(".triple-axis-hover-target");
    const crosshair = svg?.querySelector(".triple-axis-crosshair");
    const dots = [...(svg?.querySelectorAll(".triple-axis-hover-dot") || [])];
    const card = wrap.querySelector(".triple-axis-hover-card");
    const points = [...(svg?.querySelectorAll(".triple-axis-point") || [])].map((point) => ({
      series: point.dataset.series,
      label: point.dataset.label,
      format: point.dataset.format,
      date: point.dataset.date,
      value: Number(point.dataset.value),
      x: Number(point.dataset.x),
      y: Number(point.dataset.y),
    }));
    if (!svg || !target || !crosshair || !card || !points.length) return;
    const width = 1040;
    const margin = { left: 70, right: 170 };
    const setVisible = (visible) => [crosshair, card, ...dots].forEach((item) => visible ? item.removeAttribute("hidden") : item.setAttribute("hidden", ""));
    const update = (event) => {
      const bounds = svg.getBoundingClientRect();
      const rawX = Math.min(width - margin.right, Math.max(margin.left, (event.clientX - bounds.left) / bounds.width * width));
      const nearest = [...new Set(points.map((point) => point.series))].map((seriesId) => points.filter((point) => point.series === seriesId).reduce((best, point) => Math.abs(point.x - rawX) < Math.abs(best.x - rawX) ? point : best));
      crosshair.setAttribute("x1", rawX);
      crosshair.setAttribute("x2", rawX);
      dots.forEach((dot) => {
        const point = nearest.find((item) => item.series === dot.dataset.series);
        if (!point) return dot.setAttribute("hidden", "");
        dot.removeAttribute("hidden");
        dot.setAttribute("cx", point.x);
        dot.setAttribute("cy", point.y);
      });
      const formatValue = (point) => point.format === "leverage" ? `${num(point.value, 2)}x` : miniLineValue(point.value, point.format);
      card.innerHTML = nearest.map((point, index) => `${index === 0 ? `<strong>${escapeHTML(new Date((points.reduce((best, item) => Math.abs(item.x - rawX) < Math.abs(best.x - rawX) ? item : best)).date).toISOString().slice(0, 10))}</strong>` : ""}<span>${escapeHTML(point.label)}：${formatValue(point)} <small>${escapeHTML(point.date)}</small></span>`).join("");
      card.style.left = `${Math.min(Math.max(rawX / width * 100, 18), 82)}%`;
      setVisible(true);
    };
    target.addEventListener("pointermove", update);
    target.addEventListener("pointerdown", update);
    target.addEventListener("pointerleave", () => setVisible(false));
    wrap.dataset.hoverBound = "true";
  });
}

function pureBondChangeSummary(label, series, key, valueFormat, description) {
  const latest = series.at(-1);
  const previous = series.at(-2);
  if (!latest) return `<p><strong>${escapeHTML(label)}</strong><span>${escapeHTML(description)} · 暂无可用历史</span></p>`;
  const value = Number(latest[key]);
  const change = previous ? value - Number(previous[key]) : null;
  const formattedValue = valueFormat === "leverage" ? `${num(value, 2)}x` : `${num(value, 2)}年`;
  const formattedChange = change === null ? "" : ` <b class="${change >= 0 ? "value-positive" : "value-negative"}">${change >= 0 ? "▲" : "▼"}${valueFormat === "leverage" ? `${num(Math.abs(change), 2)}x` : `${num(Math.abs(change), 2)}年`}</b> <small>（较${escapeHTML(previous.report_date)}）</small>`;
  return `<p><strong>${escapeHTML(label)}</strong><span>${escapeHTML(description)} · ${escapeHTML(label)} ${formattedValue}${formattedChange}</span></p>`;
}

function pureBondDurationPairs(kalmanDuration, disclosureHistory) {
  if (kalmanDuration?.status !== "ok" || !kalmanDuration.dates?.length) return [];
  if (Array.isArray(kalmanDuration.core_evaluation?.points)) {
    return kalmanDuration.core_evaluation.points.filter(r=>!r.excluded_reason&&Number.isFinite(r.actual)&&Number.isFinite(r.estimate)).map(r=>({reportDate:r.report_date,estimateDate:r.estimate_date,actual:r.actual,estimate:r.estimate,error:r.estimate-r.actual}));
  }
  // Without audited comparison rows, M2 must not score raw disclosure fields.
  if (globalThis.FundResearch?.durationM2?.matches(kalmanDuration.meta)) return [];
  const dates = kalmanDuration.dates;
  const values = kalmanDuration.duration || [];
  return (disclosureHistory || []).map((item) => {
    const actual = isFiniteValue(item.duration) ? Number(item.duration) : NaN;
    if (!Number.isFinite(actual) || actual < 0 || actual > 30) return null;
    const target = new Date(`${item.date}T00:00:00Z`).getTime();
    let low = 0;
    let high = dates.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (new Date(`${dates[middle]}T00:00:00Z`).getTime() <= target) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (found < 0) return null;
    const estimateDate = dates[found];
    const gapDays = Math.round((target - new Date(`${estimateDate}T00:00:00Z`).getTime()) / 86400000);
    const estimate = Number(values[found]);
    if (gapDays > 4 || !Number.isFinite(estimate)) return null;
    return { reportDate: item.date, estimateDate, actual, estimate, error: estimate - actual };
  }).filter(Boolean);
}

function downsamplePureBondDuration(kalmanDuration, maximum = 900, startDate = "") {
  // Display projection only: retain missing values and all original model inputs.
  const rows = (kalmanDuration?.dates || []).map((date, index) => ({
    report_date: date,
    duration: isFiniteValue(kalmanDuration?.duration?.[index]) ? Number(kalmanDuration.duration[index]) : null,
  })).filter(row => row.report_date >= startDate);
  if (rows.length <= maximum) return rows;
  const indexes = new Set([0, rows.length - 1]);
  for (let index = 1; index < maximum - 1; index += 1) {
    indexes.add(Math.round(index / (maximum - 1) * (rows.length - 1)));
  }
  // Preserve gap boundaries so downsampling never draws across a missing section.
  rows.forEach((row, index) => {
    if (index && (row.duration == null) !== (rows[index - 1].duration == null)) {
      indexes.add(index - 1); indexes.add(index);
    }
  });
  return [...indexes].sort((a, b) => a - b).map(index => rows[index]);
}

function pureBondDurationEstimateAtReport(model, reportDate) {
  if (model?.status !== 'ok') return null;
  const dates=model.dates||[],values=model.duration||[];
  let low=0,high=dates.length-1,index=-1;
  while(low<=high){const mid=Math.floor((low+high)/2);if(dates[mid]<=reportDate){index=mid;low=mid+1;}else high=mid-1;}
  if(index<0||!isFiniteValue(values[index]))return null;
  const gap=Math.round((Date.parse(reportDate)-Date.parse(dates[index]))/86400000);
  return gap>=0&&gap<=4?{date:dates[index],value:Number(values[index]),gap}:null;
}

function pureBondDisclosedHistoryPanel(fund, detail, kalmanDuration) {
  const history=(detail?.duration_history||[]).filter(r=>isFiniteValue(r.duration)&&Number(r.duration)>=0&&Number(r.duration)<=30);
  const comparisons=kalmanDuration?.core_evaluation?.points||[];
  const byDate=new Map(comparisons.map(r=>[r.report_date,r]));
  const comparable=new Set(comparisons.filter(r=>!r.excluded_reason&&isFiniteValue(r.actual)&&isFiniteValue(r.estimate)).map(r=>r.report_date));
  const model=kalmanDuration?.status==='ok'?downsamplePureBondDuration(kalmanDuration,900,'2018-01-01'):[];
  const series=new Map(model.map(r=>[r.report_date,{...r}]));
  const fullModel=new Map((kalmanDuration?.status==='ok'?kalmanDuration.dates:[]).map((date,index)=>[date,kalmanDuration.duration?.[index]]));
  const reasons={missing_same_period_signed_sensitivity:'缺少同报告期双向利率敏感性核验',missing_same_period_net_assets:'缺少同报告期净资产核验',invalid_sensitivity_direction:'敏感性方向未通过核验',unverified_disclosure:'披露来源尚未完成核验',no_estimate_before_report:'报告期早于模型估计起点',estimate_too_far:'最近估计日距报告期过远'};
  const rows=history.map(r=>{
    const check=byDate.get(r.date), matched=comparable.has(r.date);
    const item=series.get(r.date)||{report_date:r.date};
    // Verified comparison uses the audited net-assets formula; other points keep their source value.
    item.disclosed=matched?Number(check.actual):Number(r.duration);
    const estimate=pureBondDurationEstimateAtReport(kalmanDuration,r.date);
    if(fullModel.has(r.date))item.duration=isFiniteValue(fullModel.get(r.date))?Number(fullModel.get(r.date)):null;
    else item.duration_report_only=true;
    if(estimate){item.hover_duration=estimate.value;item.hover_note=estimate.gap?`模型估计日：${estimate.date}（报告期末前${estimate.gap}天）`:'';}
    series.set(r.date,item);
    const source=r.source==='choice_sensitivity_net_assets'?'Choice 双向金额与同期净资产':r.source==='verified_report_net_assets'?'原报告核验':r.source==='choice_fpdurationbyir'?'Choice利率敏感性字段':'已有报告敏感性历史';
    const reason=matched?'双向金额已核对，计入误差':check?.excluded_reason==='missing_same_period_signed_sensitivity'?'无有效的同期双向金额，仅展示来源值':kalmanDuration?.status!=='ok'?'暂无有效日频估计':r.date<(kalmanDuration.dates?.[0]||'')?'报告期早于模型估计起点':(reasons[check?.excluded_reason]||'仅展示历史披露，尚不满足严格对照条件');
    const original = matched && Math.abs(Number(r.duration)-item.disclosed)>.00005
      ? ' · 原字段 '+num(r.duration,4)+'年' : '';
    return [escapeHTML(r.date),num(item.disclosed,4)+'年',
      estimate?escapeHTML(estimate.date):'—',estimate?num(estimate.value,4)+'年':'—',
      escapeHTML(matched?(r.source==='choice_sensitivity_net_assets'||r.source==='verified_report_net_assets'?source:'同报告期双向利率敏感性核验')+original:source),escapeHTML(reason)];
  });
  const state=detail?.fund?.duration_disclosure||fund.duration_disclosure||{};
  const missing=state.status==='report_without_numeric_sensitivity'?'已核对报告，本期未给出可计算的数值敏感性，不记为0。':state.status==='invalid_numeric_value'?'本期来源数值异常（超出0—30年检查范围），未用于图表，等待核查。':state.status==='source_value_missing'?'本期利率敏感性久期尚未取得；保留历史值，后续自动补查。':'';
  const points=[...series.values()].filter(r=>r.report_date>='2018-01-01').sort((a,b)=>a.report_date.localeCompare(b.report_date));
  const estimate=points.findLast(row=>isFiniteValue(row.duration)), disclosure=points.findLast(row=>isFiniteValue(row.disclosed));
  const latest=[estimate && `日频估计 ${num(estimate.duration,2)}年（${estimate.report_date}）`,disclosure && `最近披露 ${num(disclosure.disclosed,2)}年（${disclosure.report_date}）`].filter(Boolean);
  return `<section class="bond-disclosed-history"><div class="subpanel-heading"><div><h3>日频估计与半年报／年报久期</h3><span>图示自2018年起 · 披露日期按报告期末标注 · 单位：年</span></div></div>
    ${missing?`<p class="method-note">${escapeHTML(state.target_report_date||'')}：${missing}</p>`:''}
    ${points.length>=2?renderMiniLineChart(points,[{key:'duration',label:'日频估计',color:'#0a7c78',format:'years',hoverKey:'hover_duration',skipMissingFlag:'duration_report_only'},{key:'disclosed',label:'披露久期',color:'#c17729',format:'years',points:true,snap:true}],`${fund.name}日频估计与历史披露久期`,true):'<p class="empty-copy">可用久期点不足以绘图；已有披露见下表。</p>'}
    ${latest.length?`<p class="duration-latest">${escapeHTML(latest.join(' · '))}</p>`:''}
    <p class="method-note">黄色实心点为报告披露久期。移至点附近可同时查看披露值和模型估计；本站个基使用报告期末当日或此前最多 4 个自然日内的估计并注明日期。以本期升降息影响金额和全基金净资产反推久期。仅有来源字段、不符合双向核验条件的记录不计入误差。</p>
    ${rows.length?`<details><summary>全部历史披露（${rows.length}期）</summary>${renderTable(['报告期','图示披露久期','估计日','模型估计','披露来源','对照说明'],rows.reverse())}</details>`:'<p class="method-note">暂未取得可用的历史数值披露。</p>'}
  </section>`;
}

function genericPureBondKalmanDurationPanel(fund, detail, kalmanDuration) {
  const historical = pureBondDisclosedHistoryPanel(fund, detail, kalmanDuration);
  const method = FundResearch.durationM2;
  const m2 = method?.matches(kalmanDuration?.meta);
  if (!kalmanDuration) {
    return `<article class="subpanel"><div class="subpanel-heading"><div><h3>日频久期估计</h3><span>卡尔曼滤波 · 仅观测净值</span></div></div><p class="empty-copy">${detail?.pure_bond_duration_error ? `日频久期数据加载失败：${escapeHTML(detail.pure_bond_duration_error)}` : "该基金的日频久期分片尚未生成。"}</p>${historical}</article>`;
  }
  if (kalmanDuration.status !== "ok") {
    return `<article class="subpanel"><div class="subpanel-heading"><div><h3>日频久期估计</h3><span>${m2?'M2 · 12 指数动态久期':'卡尔曼滤波 · 仅观测净值'}</span></div></div><p class="empty-copy">${escapeHTML(kalmanDuration.reason || "共同日频样本不足。")}</p>${m2?method.details():''}${historical}</article>`;
  }
  const pairs = pureBondDurationPairs(kalmanDuration, detail?.duration_history);
  const meanAbsoluteError = pairs.length
    ? pairs.reduce((sum, item) => sum + Math.abs(item.error), 0) / pairs.length
    : null;
  const recentPairs = pairs.slice(-8).reverse().map((item) => [
    escapeHTML(item.reportDate),
    escapeHTML(item.estimateDate||'—'),
    `${num(item.actual, 2)}年`,
    `${num(item.estimate, 2)}年`,
    `<strong class="${item.error > 0 ? "value-positive" : item.error < 0 ? "value-negative" : ""}">${item.error >= 0 ? "+" : ""}${num(item.error, 2)}年</strong>`,
  ]);
  const meta = kalmanDuration.meta || {};
  const bounds = kalmanDuration.duration_bounds?.at(-1);
  const ambiguous = !m2 && kalmanDuration.quality?.at(-1)?.duplicate_proxy_active === true
    && Array.isArray(bounds) && bounds.length === 2 && bounds.every(isFiniteValue);
  const poolNote=`<p class="method-note" data-bond-all-scope><strong>覆盖范围：</strong>全部纯债组合 · A/C等份额合并 · 无规模门槛。</p>`;
  const navEnd=detail?.nav?.at(-1)?.[0]||fund?.performance?.latest_date;
  const actualEnd=kalmanDuration.dates?.at(-1);
  const carry=method?.carry(meta,actualEnd);
  const behind=navEnd && actualEnd && navEnd>actualEnd;
  const cutoffNote=behind?'<p class="rv-warning" data-duration-gap>本基金净值截至 '+escapeHTML(navEnd)+'。久期估计截至 '+escapeHTML(actualEnd)+'，此后估计待补齐。</p>':'';
  const identificationNote = ambiguous
    ? `<p class="simulation-warning">部分债券指数走势相同，暂时无法区分各自仓位。在其他估计不变时，久期范围为 <strong>${num(bounds[0], 2)}—${num(bounds[1], 2)} 年</strong>；这不是置信区间，单点估计不能当成真实久期。</p>` : '';
  return `<article class="subpanel chart-subpanel pure-bond-kalman-panel">
    <div class="subpanel-heading"><div><h3>日频久期估计</h3><span>${m2?'M2 · 12 指数动态久期':'卡尔曼滤波 · 仅观测净值'} · 披露用于事后核对</span></div></div>
    ${cutoffNote}
    ${carry?`<p class="rv-warning" data-duration-carry>${escapeHTML(carry)}</p>`:''}
    <section class="research-metric-grid metric-six">
      ${metric("最新估计", `${num(kalmanDuration.duration.at(-1), 3)}年`, actualEnd || "—")}
      ${metric("估计起点", meta.start || "—")}
      ${m2?metric("有效估计日数", `${kalmanDuration.duration.filter(Number.isFinite).length.toLocaleString('zh-CN')} 日`):metric("参与估计的交易日数", `${Number(meta.observations || 0).toLocaleString()}日`)}
      ${metric("可用于对照的披露期数", `${pairs.length}期`)}
      ${metric(m2?"本基金平均绝对误差":"估计久期与披露久期的平均绝对误差", meanAbsoluteError === null ? "—" : `${num(meanAbsoluteError, 3)}年`)}
      ${m2?metric("预热样本", "60 日", "有效日收益"):metric("模型对变动的敏感度（Q）", isFiniteValue(meta.q) ? String(meta.q) : "—")}
    </section>
    ${identificationNote}${poolNote}
    ${m2?method.details(meta,actualEnd):''}
    ${historical}
    ${recentPairs.length ? `<div class="subpanel-heading pure-bond-kalman-compare-heading"><div><h3>与披露反推久期对照</h3><span>报告期当日或之前最近交易日</span></div></div>${renderTable(["报告期", "估计日", "披露反推", "模型估计", "估计减披露"], recentPairs)}` : '<p class="method-note">当前没有落在模型区间内的有效披露久期可供对照。</p>'}
    ${m2?'<p class="method-note">本基金误差按上方全部有效配对计算，表中最多列出最近 8 期。披露对照不参与模型估计。</p>':'<p class="method-note">输入：复权净值与债券指数日收益。半年报、年报披露用于同日对照；单位：年。</p>'}
  </article>`;
}

function pureBondPeerPositionRow(label, item, formatter, note) {
  const percentile = Number(item?.percentile);
  if (!Number.isFinite(percentile)) {
    return `<div class="campisi-percentile-row"><div class="campisi-percentile-heading"><strong>${escapeHTML(label)}</strong><span>样本不足</span></div><p class="method-note">${escapeHTML(note)}</p></div>`;
  }
  const clipped = Math.max(0, Math.min(1, percentile));
  return `<div class="campisi-percentile-row">
    <div class="campisi-percentile-heading"><strong>${escapeHTML(label)} · ${escapeHTML(formatter(item.value))}</strong><span>同类第${Math.round(clipped * 100)}百分位 · ${Number(item.n || 0).toLocaleString()}只</span></div>
    <div class="campisi-percentile-track"><i style="left:${(clipped * 100).toFixed(2)}%"></i><b class="p25"></b><b class="p50"></b><b class="p75"></b></div>
    <div class="campisi-percentile-labels"><span>P25 ${escapeHTML(formatter(item.p25))}</span><span>P50 ${escapeHTML(formatter(item.p50))}</span><span>P75 ${escapeHTML(formatter(item.p75))}</span></div>
    <p class="method-note">${escapeHTML(note)}</p>
  </div>`;
}

function renderSignedBarChart(series, ariaLabel) {
  const rows = (series || []).filter((item) => isFiniteValue(item.net_rate));
  if (rows.length < 2) return '<p class="empty-copy">连续申赎数据不足。</p>';
  const width = 900;
  const height = 245;
  const margin = { top: 25, right: 24, bottom: 42, left: 55 };
  const maximum = Math.max(...rows.map((item) => Math.abs(Number(item.net_rate))), 0.01) * 1.12;
  const xStep = (width - margin.left - margin.right) / rows.length;
  const barWidth = Math.max(4, Math.min(28, xStep * 0.62));
  const y = (value) => margin.top + (maximum - Number(value)) / (2 * maximum) * (height - margin.top - margin.bottom);
  const zero = y(0);
  const dateIndexes = chartTickIndexes(rows.length, 7);
  return `<div class="nav-chart-wrap pure-bond-flow-chart-wrap"><svg class="nav-chart pure-bond-flow-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHTML(ariaLabel)}">
    ${[-maximum, 0, maximum].map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 9}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${pct(tick, 0, true)}</text>`).join("")}
    ${rows.map((item, index) => { const value = Number(item.net_rate); const top = Math.min(zero, y(value)); const barHeight = Math.max(2, Math.abs(y(value) - zero)); return `<g><title>${escapeHTML(item.report_date)}：${pct(value, 2, true)}</title><rect x="${(margin.left + xStep * (index + 0.5) - barWidth / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="2" class="pure-bond-flow-bar ${value >= 0 ? "positive" : "negative"}"/></g>`; }).join("")}
    ${dateIndexes.map((index) => `<text x="${(margin.left + xStep * (index + 0.5)).toFixed(1)}" y="${height - 13}" class="chart-axis-label chart-axis-date" text-anchor="${index === 0 ? "start" : index === rows.length - 1 ? "end" : "middle"}">${escapeHTML(rows[index].report_date.slice(0, 7))}</text>`).join("")}
  </svg></div>`;
}

function pureBondResearchProfileTags(research) {
  const peer = research?.current_peer || {};
  const tags = [];
  const add = (key, low, high, lowLabel, highLabel) => {
    const value = Number(peer[key]?.percentile);
    if (!Number.isFinite(value)) return;
    if (value <= low) tags.push([lowLabel, "stable"]);
    else if (value >= high) tags.push([highLabel, "current"]);
  };
  add("duration", 0.25, 0.75, "短久期", "长久期");
  add("leverage", 0.25, 0.75, "低杠杆", "高杠杆");
  add("financial_bond", 0.25, 0.75, "低金融债", "偏金融债");
  add("corporate_bond", 0.25, 0.75, "低企业债", "偏企业债");
  add("drawdown_1y", 0.25, 0.75, "近一年回撤靠后", "近一年低回撤");
  return tags;
}

function pureBondResearchGroup(index, title, subtitle, frequency, content) {
  return `<section class="pure-bond-research-group">
    <button type="button" class="pure-bond-group-heading" data-pure-bond-group-toggle aria-expanded="true" aria-controls="pure-bond-group-${escapeHTML(index)}">
      <span class="pure-bond-group-index">${escapeHTML(index)}</span>
      <div><h2>${escapeHTML(title)}</h2><p>${escapeHTML(subtitle)}</p></div>
      <span class="pure-bond-frequency">${escapeHTML(frequency)}</span><b class="pure-bond-group-chevron" aria-hidden="true">⌃</b>
    </button>
    <div class="pure-bond-group-body" id="pure-bond-group-${escapeHTML(index)}">${content}</div>
  </section>`;
}

function pureBondResearchJump(tab, label, description) {
  return `<button type="button" class="pure-bond-module-jump" data-research-tab="${escapeHTML(tab)}">
    <span>${escapeHTML(label)}</span><small>${escapeHTML(description)}</small><b aria-hidden="true">→</b>
  </button>`;
}

function renderPureBondIncomeBreakdown(rows) {
  const latest = (rows || []).at(-1);
  if (!latest) return '<p class="empty-copy">会计收益结构尚无可用报告期。</p>';
  const items = [
    ["债券投资收益", Number(latest.bond_investment)],
    ["公允价值变动", Number(latest.fair_value_change)],
    ["现金利息", Number(latest.cash_interest)],
    ["回购利息收入", Number(latest.repo_interest)],
    ["费用支出", -Math.abs(Number(latest.total_expense))],
  ].filter(([, value]) => Number.isFinite(value));
  const maximum = Math.max(...items.map(([, value]) => Math.abs(value)), 0.01);
  return `<div class="pure-bond-income-breakdown">${items.map(([label, value]) => {
    const width = Math.max(2, Math.abs(value) / maximum * 50);
    const style = value >= 0 ? `left:50%;width:${width}%` : `right:50%;width:${width}%`;
    return `<div class="pure-bond-income-row"><span>${escapeHTML(label)}</span><i><b class="${value >= 0 ? "positive" : "negative"}" style="${style}"></b></i><strong class="${value >= 0 ? "value-positive" : "value-negative"}">${value >= 0 ? "+" : ""}${num(value, 3)}亿元</strong></div>`;
  }).join("")}</div><p class="method-note">${escapeHTML(latest.report_date)}单期口径；利润表年内累计值已还原为相邻报告期单期值。债券投资收益包含票息及价差，不能直接视为交易能力。</p>`;
}

function renderPureBondManagerTimeline(rows, asOf) {
  const managers = rows || [];
  if (!managers.length) return '<p class="empty-copy">基金经理任期记录不足。</p>';
  const start = Math.min(...managers.map((item) => new Date(item.start).getTime()).filter(Number.isFinite));
  const end = Math.max(new Date(asOf).getTime(), ...managers.map((item) => new Date(item.end || asOf).getTime()).filter(Number.isFinite));
  const span = Math.max(end - start, 1);
  return `<div class="pure-bond-manager-timeline">${managers.map((item, index) => {
    const itemStart = new Date(item.start).getTime();
    const itemEnd = new Date(item.end || asOf).getTime();
    const left = Math.max(0, Math.min(100, (itemStart - start) / span * 100));
    const width = Math.max(1.5, Math.min(100 - left, (itemEnd - itemStart) / span * 100));
    return `<div class="pure-bond-manager-row"><strong>${escapeHTML(item.name)}</strong><div><i style="left:${left}%;width:${width}%" class="tone-${index % 4}"></i></div><span>${escapeHTML(item.start)}—${escapeHTML(item.end || "至今")}</span></div>`;
  }).join("")}</div>`;
}

function bindPureBondResearchNavigation() {
  document.querySelectorAll("[data-research-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const target = document.querySelector(`[data-tab="${button.dataset.researchTab}"]`);
      if (!target) return;
      target.click();
      target.focus({preventScroll:true});
    });
  });
  document.querySelectorAll("[data-pure-bond-group-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const body = document.getElementById(button.getAttribute("aria-controls"));
      if (!body) return;
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      body.hidden = expanded;
    });
  });
}

function genericPureBondDeepResearchPanelLegacy(fund, detail, research, campisi, kalmanDuration) {
  if (!research) {
    return `<div class="panel-intro"><div><p class="eyebrow">PURE BOND DEEP RESEARCH</p><h2>纯债深度研究</h2></div><p>全量深度研究分片尚未生成；业绩、资产、券种和Campisi等既有页签仍可正常使用。</p></div>`;
  }
  const pit = (research.pit_performance || []).filter((item) => item.return && item.sharpe && item.drawdown);
  const latestPit = pit.at(-1);
  const pitSeries = pit.map((item) => ({
    report_date: item.report_date,
    return_percentile: item.return.percentile,
    sharpe_percentile: item.sharpe.percentile,
    drawdown_percentile: item.drawdown.percentile,
  }));
  const peer = research.current_peer || {};
  const tags = pureBondResearchProfileTags(research);
  const flows = research.flows || [];
  const latestFlow = flows.at(-1);
  const recentFlow = flows.slice(-4);
  const rollingFlow = recentFlow.reduce((sum, item) => sum + (Number(item.net) || 0), 0);
  const scaleSeries = (detail?.asset_history || []).filter((item) => isFiniteValue(item.net_asset)).map((item) => ({ report_date: item.date, scale: Number(item.net_asset) / 1e8 }));
  const latestScale = scaleSeries.at(-1)?.scale;
  const priorScale = scaleSeries.length > 4 ? scaleSeries.at(-5)?.scale : scaleSeries[0]?.scale;
  const scaleChange = Number.isFinite(latestScale) && Number.isFinite(priorScale) && priorScale !== 0 ? latestScale / priorScale - 1 : null;
  const shareRows = (research.share_classes || []).map((item) => [
    `<strong>${escapeHTML(item.name || item.code)}</strong><small>${escapeHTML(item.code)}</small>`,
    pct(item.management_fee, 3), pct(item.custodian_fee, 3), pct(item.sales_service_fee, 3),
  ]);
  const managerRows = (research.manager_history || []).slice().reverse().map((item) => [
    escapeHTML(item.name), escapeHTML(item.start), escapeHTML(item.end || "至今"), escapeHTML(item.announcement_date || "—"),
  ]);
  const flowRows = flows.slice(-12).reverse().map((item) => [
    escapeHTML(item.report_date), `${num(item.purchase, 2)}亿份`, `${num(item.redemption, 2)}亿份`, `${item.net >= 0 ? "+" : ""}${num(item.net, 2)}亿份`, pct(item.net_rate, 2, true),
  ]);
  const kalmanValues = (kalmanDuration?.duration || []).filter(Number.isFinite);
  const latestKalman = kalmanValues.at(-1);
  const kalman20 = kalmanValues.length > 20 ? latestKalman - kalmanValues.at(-21) : null;
  const kalman60 = kalmanValues.length > 60 ? latestKalman - kalmanValues.at(-61) : null;
  const campisiWindow = campisi?.windows?.all || campisi?.windows?.["5y"] || campisi?.windows?.["3y"] || campisi?.windows?.["1y"] || null;
  const income = research.income_structure || [];
  const repo = research.repo_financing || [];
  const latestRepo = repo.at(-1);
  const repoSeries = repo.map((item) => ({
    report_date: item.report_date,
    repo_to_nav: item.repo_to_nav,
    leverage_excess: isFiniteValue(item.leverage) ? Number(item.leverage) - 1 : null,
  }));
  const fof = research.fof_holdings || [];
  const latestFof = fof.at(-1);
  const fofRows = (latestFof?.top_holders || []).map((item) => [
    `<strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.code)}</small>`,
    `${num(item.value, 3)}亿元`,
    pct(item.weight, 2),
  ]);
  const overview = `<article class="subpanel pure-bond-profile-overview">
      <div class="subpanel-heading"><div><h3>当前研究画像</h3><span>${escapeHTML(fund.subtype)} · 数据截至 ${escapeHTML(research.as_of || "—")}</span></div></div>
      <div class="tag-row">${tags.length ? tags.map(([label, cls]) => `<span class="profile-tag ${cls}">${escapeHTML(label)}</span>`).join("") : '<span class="profile-tag stable">同类位置居中</span>'}</div>
      <section class="research-metric-grid metric-six">
        ${metric("近1年收益分位", latestPit?.return ? `P${Math.round(latestPit.return.percentile * 100)}` : "—", latestPit ? `${pct(latestPit.return.value, 2, true)} · ${latestPit.n}只` : "PIT样本不足")}
        ${metric("近1年Sharpe分位", latestPit?.sharpe ? `P${Math.round(latestPit.sharpe.percentile * 100)}` : "—")}
        ${metric("低回撤分位", latestPit?.drawdown ? `P${Math.round(latestPit.drawdown.percentile * 100)}` : "—")}
        ${metric("最新日频久期", Number.isFinite(latestKalman) ? `${num(latestKalman, 2)}年` : "—", kalmanDuration?.meta?.end || "卡尔曼暂无结果")}
        ${metric("最新季度净申赎", latestFlow ? `${latestFlow.net >= 0 ? "+" : ""}${num(latestFlow.net, 2)}亿份` : "—", latestFlow?.report_date || "")}
        ${metric("最新规模", Number.isFinite(latestScale) ? `${num(latestScale, 2)}亿元` : "—", Number.isFinite(scaleChange) ? `近四期 ${pct(scaleChange, 1, true)}` : "")}
      </section>
    </article>`;
  const peerPerformance = `<div class="research-grid two-column-grid pure-bond-deep-grid">
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>PIT同类业绩分位</h3><span>逐季重建当时同类池 · 防幸存者偏差</span></div></div>${pitSeries.length > 1 ? renderMiniLineChart(pitSeries, [
        { key: "return_percentile", label: "收益分位", color: "#0a7c78", width: 2.8 },
        { key: "sharpe_percentile", label: "Sharpe分位", color: "#315f91", width: 2.4 },
        { key: "drawdown_percentile", label: "低回撤分位", color: "#8e6a9a", width: 2.4 },
      ], `${fund.name}PIT同类业绩分位`) : '<p class="empty-copy">历史PIT同类样本不足。</p>'}<p class="method-note">每个时点只使用当时属于同一长/短期纯债子类且近一年净值不少于100个观察的产品；A/C/D/E只由初始份额代表一票。</p></article>
      <article class="subpanel"><div class="subpanel-heading"><div><h3>当前同类截面定位</h3><span>同一长/短期纯债子类</span></div></div>
        ${pureBondPeerPositionRow("近1年收益", peer.return_1y, (value) => pct(value, 2, true), "分位越高表示近一年累计收益在同类中越高。")}
        ${pureBondPeerPositionRow("近1年低回撤", peer.drawdown_1y, (value) => pct(value, 2), "直接按最大回撤数值排序；越接近0，分位越高。")}
        ${pureBondPeerPositionRow("久期", peer.duration, (value) => `${num(value, 2)}年`, "披露久期反映报告期利率敏感性，不用日频估计替代披露。")}
        ${pureBondPeerPositionRow("杠杆", peer.leverage, (value) => `${num(value, 2)}x`, "杠杆按总资产/净资产；高分位只代表水平较高，不代表优劣。")}
      </article>
    </div>`;
  const modelSection = `<div class="pure-bond-module-map">
      ${pureBondResearchJump("performance", "业绩表现", "净值、回撤、滚动风险与期限指数对比")}
      ${pureBondResearchJump("assets", "资产与久期", "杠杆、披露久期、国债收益率和日频Kalman")}
      ${pureBondResearchJump("bonds", "券种与逐券", "券种结构、重仓券、集中度与换手代理")}
      ${pureBondResearchJump("attribution", "业绩归因", "五因子收益贡献、暴露与同类百分位")}
      ${pureBondResearchJump("correlation", "相关性", "同类基金及财富指数多窗口相关性")}
      ${pureBondResearchJump("documents", "公告原文", "季度、半年及年度报告公开原文")}
    </div>
    <article class="subpanel pure-bond-model-diagnostic"><div class="subpanel-heading"><div><h3>模型与披露的联合诊断</h3><span>Campisi五因子 + 日频久期Kalman</span></div></div><section class="research-metric-grid metric-four">
      ${metric("Kalman最新久期", Number.isFinite(latestKalman) ? `${num(latestKalman, 2)}年` : "—")}
      ${metric("近20日久期变化", Number.isFinite(kalman20) ? `${kalman20 >= 0 ? "+" : ""}${num(kalman20, 2)}年` : "—")}
      ${metric("近60日久期变化", Number.isFinite(kalman60) ? `${kalman60 >= 0 ? "+" : ""}${num(kalman60, 2)}年` : "—")}
      ${metric("五因子R²", campisiWindow ? num(campisiWindow.r2, 3) : "—", campisiWindow ? `${campisiWindow.start}至${campisiWindow.end}` : "")}
    </section>${campisiWindow && campisi ? `<div class="pure-bond-deep-campisi">${renderCampisiPeerPosition(campisi, campisiWindow)}</div>` : '<p class="empty-copy">五因子共同样本不足。</p>'}<p class="method-note">久期滤波依据复权净值和债券指数估计利率敏感度。历史输入可能经过重建。Campisi 使用收益法进行因子归因。二者都不能替代逐券真实持仓或披露久期。</p></article>`;
  const operationSection = `<div class="research-grid two-column-grid pure-bond-deep-grid">
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>规模演变</h3><span>基金主体口径，不重复加总份额</span></div></div>${scaleSeries.length > 1 ? renderMiniLineChart(scaleSeries, [{ key: "scale", label: "合计规模", color: "#102c45", width: 3, format: "number" }], `${fund.name}规模演变`) : '<p class="empty-copy">规模历史不足。</p>'}<p class="method-note">纵轴单位为亿元；资产配置表中的净资产已是基金主体合计口径。</p></article>
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>申赎压力</h3><span>季度净申购率 · 各存续份额合计</span></div></div>${renderSignedBarChart(flows, `${fund.name}季度净申购率`)}<section class="research-metric-grid metric-two">${metric("近四期净流量", `${rollingFlow >= 0 ? "+" : ""}${num(rollingFlow, 2)}亿份`)}${metric("最新净申购率", latestFlow ? pct(latestFlow.net_rate, 2, true) : "—")}</section>${flowRows.length ? renderTable(["报告期", "申购", "赎回", "净流量", "净申购率"], flowRows, "pure-bond-flow-table") : ""}<p class="method-note">只保留跨度不超过100天的季度记录；正值为净申购、负值为净赎回。份额流量不是资金流金额。</p></article>
      <article class="subpanel"><div class="subpanel-heading"><div><h3>券种结构同类定位</h3><span>最新报告期截面</span></div></div>
        ${pureBondPeerPositionRow("金融债仓位", peer.financial_bond, (value) => pct(value, 1), "按占基金净资产比例比较。")}
        ${pureBondPeerPositionRow("企业债仓位", peer.corporate_bond, (value) => pct(value, 1), "按占基金净资产比例比较；不能直接等同信用评级下沉。")}
        ${pureBondPeerPositionRow("国债及政府债仓位", peer.government_bond, (value) => pct(value, 1), "按资产配置表官方汇总字段比较。")}
        ${pureBondPeerPositionRow("合计规模", peer.net_asset, (value) => money(value), "同类规模分位只描述产品体量。")}
      </article>
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>回购融资</h3><span>卖出回购负债 · 杠杆资金来源</span></div></div>${repoSeries.length > 1 ? renderMiniLineChart(repoSeries, [
        { key: "repo_to_nav", label: "回购融资/净资产", color: "#bd4046", width: 2.8 },
        { key: "leverage_excess", label: "杠杆-1", color: "#315f91", width: 2.2 },
      ], `${fund.name}回购融资`) : '<p class="empty-copy">回购融资历史不足。</p>'}<section class="research-metric-grid metric-two">${metric("最新回购余额", latestRepo ? `${num(latestRepo.repo_amount, 2)}亿元` : "—", latestRepo?.report_date || "")}${metric("回购/净资产", latestRepo ? pct(latestRepo.repo_to_nav, 2) : "—", latestRepo ? `占负债 ${pct(latestRepo.repo_to_liability, 1)}` : "")}</section><p class="method-note">回购融资来自资产负债表“卖出回购金融资产款”；它解释杠杆资金来源，但不是逐笔融资交易。</p></article>
    </div>`;
  const accountingSection = `<div class="research-grid two-column-grid pure-bond-deep-grid">
      <article class="subpanel"><div class="subpanel-heading"><div><h3>收益来源</h3><span>基金利润表 · 单期还原</span></div></div>${renderPureBondIncomeBreakdown(income)}${income.length ? renderTable(["报告期", "净利润", "债券投资收益", "公允价值变动", "总费用"], income.slice(-8).reverse().map((item) => [escapeHTML(item.report_date), `${num(item.net_profit, 3)}亿`, `${num(item.bond_investment, 3)}亿`, `${num(item.fair_value_change, 3)}亿`, `${num(item.total_expense, 3)}亿`])) : ""}</article>
      <article class="subpanel"><div class="subpanel-heading"><div><h3>份额与费率</h3><span>当前存续份额 · 年费率</span></div></div>${shareRows.length ? renderTable(["份额", "管理费", "托管费", "销售服务费"], shareRows) : '<p class="empty-copy">当前存续份额费率不足。</p>'}<p class="method-note">A/C/E等共享同一底层组合，净值差主要包含销售服务费等份额费用影响；本表不包含按渠道和持有期变化的申购、赎回阶梯费率。</p></article>
    </div>`;
  const managerSection = `<div class="research-grid two-column-grid pure-bond-deep-grid">
      <article class="subpanel"><div class="subpanel-heading"><div><h3>基金经理任期</h3><span>独任与共管如实保留</span></div></div>${renderPureBondManagerTimeline(research.manager_history, research.as_of)}${managerRows.length ? renderTable(["基金经理", "任职开始", "任职结束", "公告日"], managerRows) : ""}<p class="method-note">同一日期多人任职表示共管，不拆分个人对组合的贡献；经理变化用于解释风格与久期断点。</p></article>
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>FOF机构持有</h3><span>专业基金组合的披露持有视角</span></div></div>${fof.length > 1 ? renderMiniLineChart(fof, [{ key: "holder_count", label: "持有FOF产品数", color: "#0a7c78", width: 3, format: "number" }], `${fund.name}FOF持有数量`) : '<p class="empty-copy">尚无连续FOF持有披露。</p>'}<section class="research-metric-grid metric-three">${metric("最新持有产品", latestFof ? `${latestFof.holder_count}只` : "0只", latestFof?.report_date || "")}${metric("披露持有市值", latestFof ? `${num(latestFof.holding_value, 2)}亿元` : "—")}${metric("单产品最高仓位", latestFof ? pct(latestFof.max_weight, 2) : "—")}</section>${fofRows.length ? renderTable(["FOF产品", "持有市值", "占FOF净值"], fofRows) : ""}<p class="method-note">按FOF底层产品去重A/C份额，避免重复计数；被FOF持有只是一项机构选择信号，不代表未来收益。</p></article>
    </div>`;
  return `<section class="pure-bond-research-hero"><div><p class="eyebrow">PURE BOND RESEARCH DOSSIER</p><h2>纯债基金研究全景</h2><p>沿用同事样板页的研究逻辑与视觉层级，改为全市场、按基金懒加载和自动更新的数据管线。</p></div><dl><div><dt>研究模块</dt><dd>18+</dd></div><div><dt>更新口径</dt><dd>日频 + 披露</dd></div><div><dt>底层产品</dt><dd>份额去重</dd></div></dl></section>
    ${pureBondResearchGroup("01", "核心画像", "先看同类位置，再进入具体证据", "日频 / 季报", overview)}
    ${pureBondResearchGroup("02", "业绩与同类比较", "PIT同类池与当前截面双重验证", "日频", peerPerformance)}
    ${pureBondResearchGroup("03", "组合、久期与归因", "披露持仓、收益法模型和指数对照各司其职", "日频 / 季报", modelSection)}
    ${pureBondResearchGroup("04", "规模、申赎与融资", "观察负债端压力、产品规模和杠杆资金来源", "季报 / 半年报", operationSection)}
    ${pureBondResearchGroup("05", "收益来源与产品费率", "会计利润来源与份额费用分开解释", "半年报 / 年报", accountingSection)}
    ${pureBondResearchGroup("06", "管理结构与机构持有", "经理任期解释策略断点，FOF持有提供机构视角", "公告 / 季报", managerSection)}
    <section class="data-boundary pure-bond-research-boundary"><div><p class="eyebrow">METHOD & SOURCE</p><h2>方法与数据边界</h2></div><ul><li>复权净值使用WDS历史基线，并由Choice增量覆盖层续接最新日期。</li><li>PIT同类池使用基金分类历史进入/退出区间，不用当前存续名单回看历史。</li><li>资产配置、申赎、财务报表、FOF持有、费率和经理记录来自本机WDS派生结果；付费原始表不上传网页。</li><li>日频久期根据净值和债券指数估计，历史指数久期可能经过重建。披露仅用于事后对照。</li><li>经理季报文字情感在同事样板中依赖手工标签，未伪装成可自动更新模块；后续如接入会单独标注文本模型与复核状态。</li><li>本页迁移两套参考项目中可推广的方法，不复制样板基金硬编码。</li></ul></section>`;
}

function pureBondReferenceCard(number, title, frequency, body, source, options = {}) {
  return `<article class="pb-report-card${options.wide ? " is-wide" : ""}${options.compact ? " is-compact" : ""}">
    <header class="pb-report-card-head"><span>${escapeHTML(number)}</span><div><h3>${escapeHTML(title)}</h3>${options.subtitle ? `<p>${escapeHTML(options.subtitle)}</p>` : ""}</div><b>${escapeHTML(frequency)}</b></header>
    <div class="pb-report-card-body">${body}</div>
    <footer><strong>数据来源</strong><span>${escapeHTML(source)}</span></footer>
  </article>`;
}

function pureBondReferenceSection(index, title, subtitle, cards) {
  return `<section class="pb-report-section" id="pb-report-section-${escapeHTML(index)}">
    <header class="pb-report-section-head"><span>${escapeHTML(index)}</span><div><h2>${escapeHTML(title)}</h2><p>${escapeHTML(subtitle)}</p></div></header>
    <div class="pb-report-card-grid">${cards.join("")}</div>
  </section>`;
}

function pureBondRollingSeries(navPoints, window = 63, step = 21) {
  const result = [];
  for (let index = window; index < navPoints.length; index += step) {
    const slice = navPoints.slice(index - window, index + 1);
    const levels = slice.map((item) => Number(item.fund));
    const daily = levels.slice(1).map((value, offset) => value / levels[offset] - 1);
    const mean = daily.reduce((sum, value) => sum + value, 0) / Math.max(daily.length, 1);
    const variance = daily.length > 1 ? daily.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (daily.length - 1) : 0;
    result.push({
      report_date: navPoints[index].date,
      rolling_return: levels.at(-1) / levels[0] - 1,
      rolling_volatility: Math.sqrt(variance) * Math.sqrt(252),
    });
  }
  return result;
}

function pureBondNavAndDrawdownSeries(navPoints) {
  if (!navPoints.length) return [];
  const first = Number(navPoints[0].fund);
  let peak = first;
  return navPoints.map((item) => {
    const value = Number(item.fund);
    peak = Math.max(peak, value);
    return { report_date: item.date, normalized_nav: value / first, drawdown_depth: 1 - value / peak };
  });
}

function pureBondNormalizedBenchmarkSeries(navPoints, code) {
  const benchmark = window.FUND_COMMON_BENCHMARKS?.benchmarks?.[code];
  if (!benchmark?.series?.length || !navPoints.length) return [];
  const navMap = new Map(navPoints.map((item) => [item.date, Number(item.fund)]));
  const common = benchmark.series.filter(([date, value]) => navMap.has(date) && isFiniteValue(value) && Number(value) > 0);
  if (common.length < 2) return [];
  const fundStart = navMap.get(common[0][0]);
  const indexStart = Number(common[0][1]);
  return common.map(([date, value]) => ({
    report_date: date,
    fund_level: navMap.get(date) / fundStart,
    index_level: Number(value) / indexStart,
  }));
}

function projectSimplex(values) {
  const sorted = [...values].sort((left, right) => right - left);
  let cumulative = 0;
  let rho = 0;
  sorted.forEach((value, index) => {
    cumulative += value;
    if (value - (cumulative - 1) / (index + 1) > 0) rho = index + 1;
  });
  const theta = (sorted.slice(0, rho).reduce((sum, value) => sum + value, 0) - 1) / Math.max(rho, 1);
  return values.map((value) => Math.max(0, value - theta));
}

function pureBondRbsaDuration(navPoints) {
  const specifications = [
    ["CBA00621.CS", 1.85], ["CBA00631.CS", 3.73], ["CBA00641.CS", 5.41],
    ["CBA00651.CS", 7.56], ["CBA00661.CS", 17.60],
  ];
  const benchmarks = window.FUND_COMMON_BENCHMARKS?.benchmarks || {};
  if (specifications.some(([code]) => !benchmarks[code]?.series?.length)) return [];
  const seriesMaps = specifications.map(([code]) => new Map(benchmarks[code].series.map(([date, value]) => [date, Number(value)])));
  const rows = [];
  for (let index = 1; index < navPoints.length; index += 1) {
    const current = navPoints[index];
    const previous = navPoints[index - 1];
    const factorReturns = seriesMaps.map((map) => {
      const now = map.get(current.date);
      const prior = map.get(previous.date);
      return Number.isFinite(now) && Number.isFinite(prior) && prior > 0 ? now / prior - 1 : null;
    });
    if (factorReturns.every(Number.isFinite)) rows.push({ date: current.date, y: Number(current.fund) / Number(previous.fund) - 1, x: [0, ...factorReturns] });
  }
  const byMonth = new Map();
  rows.forEach((row) => { const key = row.date.slice(0, 7); if (!byMonth.has(key)) byMonth.set(key, []); byMonth.get(key).push(row); });
  return [...byMonth.entries()].slice(-72).map(([month, observations]) => {
    if (observations.length < 12) return null;
    let weights = Array(6).fill(1 / 6);
    let maximumNorm = 0;
    observations.forEach((row) => { maximumNorm = Math.max(maximumNorm, row.x.reduce((sum, value) => sum + value * value, 0)); });
    const step = 0.45 / Math.max(maximumNorm * observations.length, 1e-8);
    for (let iteration = 0; iteration < 500; iteration += 1) {
      const gradient = Array(6).fill(0);
      observations.forEach((row) => {
        const residual = row.x.reduce((sum, value, index) => sum + value * weights[index], 0) - row.y;
        row.x.forEach((value, index) => { gradient[index] += 2 * value * residual; });
      });
      weights = projectSimplex(weights.map((value, index) => value - step * gradient[index]));
    }
    const duration = weights.slice(1).reduce((sum, value, index) => sum + value * specifications[index][1], 0);
    return { report_date: `${month}-28`, duration, observations: observations.length };
  }).filter(Boolean);
}

function pureBondManagerFingerprintRows(research, detail) {
  const nav = genericFundNavPoints(detail);
  const assets = detail?.asset_history || [];
  const duration = detail?.duration_history || [];
  return (research?.manager_history || []).slice().reverse().map((manager) => {
    const end = manager.end || research.as_of || nav.at(-1)?.date;
    const selected = nav.filter((item) => item.date >= manager.start && (!end || item.date <= end));
    const stats = performanceStats(selected);
    const assetRows = assets.filter((item) => item.date >= manager.start && (!end || item.date <= end));
    const durationRows = duration.filter((item) => item.date >= manager.start && (!end || item.date <= end));
    const average = (rows, key) => { const values = rows.filter((item) => isFiniteValue(item[key])).map((item) => Number(item[key])); return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; };
    return [
      `<strong>${escapeHTML(manager.name)}</strong><small>${escapeHTML(manager.start)}—${escapeHTML(manager.end || "至今")}</small>`,
      stats ? pct(stats.annualizedReturn, 2, true) : "—",
      stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : "—",
      Number.isFinite(average(durationRows, "duration")) ? `${num(average(durationRows, "duration"), 2)}年` : "—",
      Number.isFinite(average(assetRows, "leverage")) ? `${num(average(assetRows, "leverage"), 2)}x` : "—",
      Number.isFinite(average(assetRows, "financial_bond")) ? pct(average(assetRows, "financial_bond"), 1) : "—",
    ];
  });
}

function pureBondReferenceReportPanel(fund, detail, research, campisi, kalmanDuration, bondHistory) {
  if (!research) return genericPureBondDeepResearchPanelLegacy(fund, detail, research, campisi, kalmanDuration);
  const nav = genericFundNavPoints(detail);
  const stats = performanceStats(nav);
  const riskRows = genericRiskStatsRows(nav);
  const navDrawdown = pureBondNavAndDrawdownSeries(nav);
  const rolling = pureBondRollingSeries(nav);
  const pit = (research.pit_performance || []).filter((item) => item.return && item.sharpe && item.drawdown);
  const pitSeries = pit.map((item) => ({ report_date: item.report_date, return_percentile: item.return.percentile, sharpe_percentile: item.sharpe.percentile, drawdown_percentile: item.drawdown.percentile }));
  const assetHistory = displayAssetHistory(detail?.asset_history || []).map((item) => ({ report_date: item.date, bond: item.bond, financial: item.financial_bond, corporate: item.corporate_bond, government: item.government_bond, cash: item.cash, leverage: item.leverage, scale: Number(item.net_asset) / 1e8 }));
  const durationHistory = (detail?.duration_history || []).map((item) => ({ report_date: item.date, duration: item.duration }));
  const flows = research.flows || [];
  const repo = research.repo_financing || [];
  const income = research.income_structure || [];
  const fof = research.fof_holdings || [];
  const feePeer = research.fee_peer || {};
  const sharePerformance = research.share_class_performance?.alignment === "common_dates_v1" ? research.share_class_performance : null;
  const currentPeer = research.current_peer || {};
  const campisiWindow = campisi?.windows?.all || campisi?.windows?.["5y"] || campisi?.windows?.["3y"] || campisi?.windows?.["1y"];
  const campisiRolling = (campisi?.rolling || []).map((row) => ({ report_date: row[0], level: row[1], slope: row[2], curve: row[3], credit: row[4], default: row[5], r2: row[6] }));
  const rbsa = pureBondRbsaDuration(nav);
  const kalmanSeries = (kalmanDuration?.dates || []).map((date, index) => ({ report_date: date, duration: kalmanDuration.duration?.[index] })).filter((item) => Number.isFinite(item.duration));
  const m2=FundResearch.durationM2?.matches(kalmanDuration?.meta);
  const carry=FundResearch.durationM2?.carry(kalmanDuration?.meta,kalmanSeries.at(-1)?.report_date);
  const inputs=FundResearch.durationM2?.inputCarry(kalmanDuration?.meta,kalmanSeries.at(-1)?.report_date);
  const contract = pureBondNormalizedBenchmarkSeries(nav, "CBA00203.CS");
  const feeRows = (research.share_classes || []).map((item) => [
    `<strong>${escapeHTML(item.name || item.code)}</strong><small>${escapeHTML(item.code)}</small>`,
    pct(item.management_fee, 3), feePeer.management_fee ? pct(feePeer.management_fee.average, 3) : "—",
    pct(item.custodian_fee, 3), pct(item.sales_service_fee, 3),
  ]);
  const shareRows = (sharePerformance?.years || []).slice().reverse().map((item) => [String(item.year), `${escapeHTML(item.start)}—${escapeHTML(item.end)}（${item.n}日）`, pct(item.a_return, 2, true), pct(item.c_return, 2, true), pct(item.gap, 2, true)]);
  const latestBond = bondHistory?.at(-1);
  const gapItems = [
    ["净值", nav.length > 1, `${nav.length}个交易日`], ["资产配置", assetHistory.length > 0, `${assetHistory.length}个报告期`],
    ["逐券披露", Boolean(latestBond), `${bondHistory?.length || 0}个报告期`], ["披露久期", durationHistory.length > 0, `${durationHistory.length}个报告期`],
    ["日频Kalman", kalmanSeries.length > 1, kalmanSeries.length ? `${kalmanSeries[0].report_date}—${kalmanSeries.at(-1).report_date}` : "无结果"],
    ["Campisi", Boolean(campisiWindow), campisiWindow ? `${campisiWindow.n}个共同样本` : "共同样本不足"], ["经理评述", Boolean(research.commentary?.length), `${research.commentary?.length || 0}份`],
  ];
  const cards = [];
  cards.push(pureBondReferenceCard("基础知识", "风险等级与 A/C 费用模式", "静态知识", `<div class="pb-knowledge-grid"><p><b>R1</b>低风险</p><p><b>R2</b>中低风险</p><p><b>R3</b>中风险</p><p><b>R4</b>中高风险</p><p><b>R5</b>高风险</p></div><div class="pb-explain"><strong>A类</strong>通常收取申购费、不收销售服务费，较适合长期持有。<strong>C/E类</strong>通常不收申购费、按日计提销售服务费，短期持有成本可能更低；具体仍以产品合同为准。</div>`, "基金合同通行口径；具体费率以基金公告为准", { wide: true }));
  cards.push(pureBondReferenceCard("费率清单", "本基金 vs 同类平均", "最新存续份额", feeRows.length ? renderTable(["份额", "管理费", "同类平均", "托管费", "销售服务费"], feeRows) : '<p class="empty-copy">当前存续份额费率不足。</p>', "WDS基金基本资料；同类按长/短期纯债初始份额去重", { wide: true }));
  cards.push(pureBondReferenceCard("①", "业绩与风险", "日频", `${riskRows.length ? renderTable(["区间", "累计收益", "年化收益", "年化波动", "最大回撤", "Sharpe", "Calmar"], riskRows) : '<p class="empty-copy">净值样本不足。</p>'}<p class="pb-key-reading">可得历史年化收益 ${stats ? pct(stats.annualizedReturn, 2, true) : "—"}；最大回撤 ${stats ? pct(stats.maxDrawdown, 2, false, {preserveSmall:true}) : "—"}，发生于 ${stats?.drawdownStart || "—"} 至 ${stats?.drawdownEnd || "—"}。</p>`, "WDS复权净值 + Choice增量净值", { wide: true }));
  cards.push(pureBondReferenceCard("②", "净值走势 & 回撤", "日频", navDrawdown.length > 1 ? `${renderMiniLineChart(navDrawdown, [{ key: "normalized_nav", label: "复权净值（起点=1）", color: "#0a6fb0", width: 3, format: "number" }], `${fund.name}净值走势`)}${renderMiniLineChart(navDrawdown, [{ key: "drawdown_depth", label: "回撤深度", color: "#c20000", width: 2.5 }], `${fund.name}回撤深度`)}` : '<p class="empty-copy">净值样本不足。</p>', "WDS复权净值 + Choice增量净值", { wide: true }));
  cards.push(pureBondReferenceCard("③", "滚动业绩稳定性", "63交易日滚动", rolling.length > 1 ? renderMiniLineChart(rolling, [{ key: "rolling_return", label: "滚动收益", color: "#0a6fb0", width: 2.8 }, { key: "rolling_volatility", label: "滚动年化波动", color: "#c20000", width: 2.2 }], `${fund.name}滚动业绩稳定性`) : '<p class="empty-copy">历史长度不足。</p>', "复权净值；63交易日窗口、21交易日步长", { wide: true }));
  cards.push(pureBondReferenceCard("④", "同类业绩分位（PIT · 防幸存者偏差）", "逐季", pitSeries.length > 1 ? `${renderMiniLineChart(pitSeries, [{ key: "return_percentile", label: "收益分位", color: "#0a6fb0", width: 2.8 }, { key: "sharpe_percentile", label: "Sharpe分位", color: "#122844", width: 2.3 }, { key: "drawdown_percentile", label: "低回撤分位", color: "#c20000", width: 2.3 }], `${fund.name}PIT同类分位`)}<p class="method-note">分位越高表示当时同类中的相对位置越靠前；历史同类池按当时分类进入/退出区间重建。</p>` : '<p class="empty-copy">PIT同类样本不足。</p>', "WDS历史行业分类区间 + 复权净值", { wide: true }));
  cards.push(pureBondReferenceCard("⑤", "A/C 份额对比 · 共同区间收益差", "日频净值 / 年度汇总", shareRows.length ? `${renderTable(["年份", "共同净值区间", sharePerformance.a.name || "A类", sharePerformance.c.name || "C类", "A-C收益差"], shareRows)}<p class="pb-key-reading">两类份额严格使用共同日期和同一起止日。该差值是区间净值收益差，不等于费率估计或申赎后的总成本；不完整年度不作为全年费率比较。</p>` : `<p class="empty-copy">${research.share_class_comparison_error ? "A/C对比分片加载失败：" + escapeHTML(research.share_class_comparison_error) + "。请刷新重试。" : "没有可核验的A/C份额或至少两个共同净值日期。"}</p>`, "WDS复权净值与基金费率资料", { wide: true }));
  cards.push(pureBondReferenceCard("⑥", "vs 中债综合全价研究基准", "日频", contract.length > 1 ? `${renderMiniLineChart(contract, [{ key: "fund_level", label: fund.name, color: "#c20000", width: 3 }, { key: "index_level", label: "中债综合全价(总值)指数", color: "#0a6fb0", width: 2.5 }], `${fund.name}与中债综合全价研究基准对照`)}<div class="pb-benchmark-warning"><strong>口径提醒</strong>这里统一使用中债综合全价作为研究对照，具体合同基准请查基金公告。全价指数不含票息再投资；基金复权净值包含分红再投资。长期超额会被这一口径差异机械放大，研究对照应同时查看财富指数。</div>` : '<p class="empty-copy">中债综合全价研究基准共同数据不足。</p>', "基金复权净值；中债综合全价(总值)指数 CBA00203", { wide: true }));

  cards.push(pureBondReferenceCard("⑦", "风格漂移 · 券种占比逐季演变", "季报/半年报", assetHistory.length > 1 ? renderMiniLineChart(assetHistory, [{ key: "financial", label: "金融债", color: "#0a6fb0", width: 2.8 }, { key: "corporate", label: "企业债", color: "#c20000", width: 2.4 }, { key: "government", label: "政府债", color: "#122844", width: 2.4 }, { key: "cash", label: "现金", color: "#999", width: 2 }], `${fund.name}券种占比演变`) : '<p class="empty-copy">券种历史不足。</p>', "基金定期报告资产配置；占净值比例", { wide: true }));
  cards.push(pureBondReferenceCard("⑧", "杠杆演变", "季报/半年报", assetHistory.length > 1 ? `${renderMiniLineChart(assetHistory, [{ key: "leverage", label: "总资产/净资产", color: "#c20000", width: 3, format: "multiple" }], `${fund.name}杠杆演变`)}<p class="method-note">开放式基金通常受140%总资产/净资产上限约束，定期开放或封闭式产品口径可能不同；异常值需回查报告。</p>` : '<p class="empty-copy">杠杆历史不足。</p>', "定期报告总资产与净资产；Choice组合杠杆增量", { wide: true }));
  cards.push(pureBondReferenceCard("⑨", "持仓结构 vs 同类", "最新截面", `${pureBondPeerPositionRow("披露久期", currentPeer.duration, (value) => `${num(value, 2)}年`, "仅使用定期报告反推久期")}${pureBondPeerPositionRow("杠杆", currentPeer.leverage, (value) => `${num(value, 2)}x`, "总资产/净资产")}${pureBondPeerPositionRow("金融债", currentPeer.financial_bond, (value) => pct(value, 1), "占基金净值")}${pureBondPeerPositionRow("企业债", currentPeer.corporate_bond, (value) => pct(value, 1), "占基金净值")}`, "同一长/短期纯债子类当前截面；底层基金去重"));
  cards.push(pureBondReferenceCard("⑩", "逐券持仓明细", "季报", latestBond ? genericBondHistoryTable(latestBond, false) : '<p class="empty-copy">暂无重仓债券披露。</p>', "基金定期报告重仓债券；债券特征为Choice最新快照", { wide: true }));

  cards.push(pureBondReferenceCard("⑪", "五因子数学构造 · Duration-Neutral Long-Short + Gram-Schmidt正交化", "方法", `<div class="pb-formula"><b>基金日收益</b><code>rₜ = α + β₁Levelₜ + β₂Slopeₜ + β₃Curveₜ + β₄Creditₜ + β₅Defaultₜ + εₜ</code><p>利率水平、曲线斜率、曲线凸度、信用利差与违约利差先做久期中性多空构造，再用 Gram-Schmidt 顺序正交化，降低因子共线性。</p><p>本页是基于净值的 Return-Based Attribution，不等同于逐券交易归因。</p></div>`, "沿用同事因子正交化生成脚本的方法定义", { wide: true }));
  const betaRows = campisiWindow ? ["level", "slope", "curve", "credit", "default"].map((key) => [CAMPISI_LABELS[key], num(campisiWindow.betas?.[key], 4), num(campisiWindow.tstats?.[key], 2), pct(campisiWindow.contributions?.[key], 2, true)]) : [];
  cards.push(pureBondReferenceCard("⑫", "五因子暴露 · Campisi/RBA净值归因", "日频 / 多窗口", betaRows.length ? `${renderTable(["因子", "Beta", "t值", "收益贡献"], betaRows)}${renderCampisiPeerPosition(campisi, campisiWindow)}` : '<p class="empty-copy">五因子共同样本不足。</p>', "正交化债券因子 + 基金复权净值", { wide: true }));
  cards.push(pureBondReferenceCard("⑬", "收益贡献分解", "日频 / 多窗口", campisiWindow ? `${renderCampisiWaterfall(campisiWindow)}<section class="research-metric-grid metric-four">${metric("模型合计", pct(campisiWindow.contributions?.total, 2, true))}${metric("主动管理Alpha", pct(campisiWindow.contributions?.alpha, 2, true))}${metric("拟合优度R²", num(campisiWindow.r2, 3))}${metric("共同样本", `${campisiWindow.n}日`)}</section>` : '<p class="empty-copy">归因样本不足。</p>', "Campisi五因子日收益回归", { wide: true }));
  cards.push(pureBondReferenceCard("⑭", "因子暴露时间演变 · 本基金 vs 全市场", "60日滚动", campisiRolling.length > 1 ? `${renderMiniLineChart(campisiRolling, [{ key: "level", label: "利率水平", color: "#0a6fb0", width: 2.6, format: "number" }, { key: "credit", label: "信用利差", color: "#c20000", width: 2.3, format: "number" }, { key: "default", label: "违约利差", color: "#122844", width: 2.2, format: "number" }], `${fund.name}因子暴露时间演变`)}<p class="method-note">全市场位置见上一卡的同类百分位；滚动曲线用于观察本基金自身暴露迁移。</p>` : '<p class="empty-copy">滚动因子数据将在Campisi v3重建后展示。</p>', "Campisi 60交易日滚动回归；20交易日步长", { wide: true }));

  cards.push(pureBondReferenceCard("⑮", "久期时间序列（反推）", "半年报/年报", durationHistory.length > 1 ? renderMiniLineChart(durationHistory, [{ key: "duration", label: "披露持仓反推久期", color: "#122844", width: 3, format: "years" }], `${fund.name}披露久期`) : '<p class="empty-copy">披露久期历史不足。</p>', "定期报告利率敏感性测算反推；具体来源与报告期见该基金久期说明", { wide: true }));
  cards.push(pureBondReferenceCard("⑯", "月度久期测算 · 收益率反推法（RBSA对照）", "月度 / 日频估计", `${rbsa.length > 1 ? renderMiniLineChart(rbsa, [{ key: "duration", label: "月度RBSA久期", color: "#0a6fb0", width: 2.8, format: "years" }], `${fund.name}月度RBSA久期`) : '<p class="empty-copy">RBSA需要5个中债国债期限桶，当前公共指数分片重建后展示。</p>'}${kalmanSeries.length > 1 ? renderMiniLineChart(kalmanSeries.filter((_, index) => index % 5 === 0 || index === kalmanSeries.length - 1), [{ key: "duration", label: "日频Kalman久期", color: "#c20000", width: 2.7, format: "years" }], `${fund.name}日频Kalman久期`) : '<p class="empty-copy">日频Kalman暂无结果。</p>'}<div class="pb-model-boundary">RBSA 使用完整月份回看。${m2?'M2 依据净值、12 条债券指数及动态修正久期估计，历史曲线含事后重建。':'日频估计依据净值与债券指数。'}披露久期另列。${carry?escapeHTML(carry):''}${inputs?escapeHTML(inputs):''}</div>`, "本项目浏览器RBSA约束拟合 + 已验证的生产Kalman分片；原版实验另见研究目录", { wide: true }));

  cards.push(pureBondReferenceCard("⑰", "收益来源结构", "半年报/年报", renderPureBondIncomeBreakdown(income), "基金利润表；年内累计值还原为单期"));
  cards.push(pureBondReferenceCard("⑱", "回购融资 · 借了多少钱", "季报/半年报", repo.length > 1 ? `${renderMiniLineChart(repo, [{ key: "repo_to_nav", label: "回购负债/净资产", color: "#c20000", width: 2.8 }, { key: "leverage", label: "总资产/净资产", color: "#122844", width: 2.5, format: "number" }], `${fund.name}回购融资`)}<p class="method-note">回购融资与杠杆同向但并非一一对应；需结合现金、应付款和估值日判断。</p>` : '<p class="empty-copy">回购融资历史不足。</p>', "基金资产负债表 + 资产配置"));
  cards.push(pureBondReferenceCard("⑲", "规模演变", "季报/半年报", assetHistory.length > 1 ? renderMiniLineChart(assetHistory, [{ key: "scale", label: "净资产（亿元）", color: "#0a6fb0", width: 3, format: "number" }], `${fund.name}规模演变`) : '<p class="empty-copy">规模历史不足。</p>', "基金定期报告净资产"));
  cards.push(pureBondReferenceCard("⑳", "申赎压力（合并份额）", "季报", flows.length ? `${renderSignedBarChart(flows, `${fund.name}净申购率`)}${renderTable(["报告期", "申购（亿份）", "赎回（亿份）", "净流量（亿份）", "净申购率"], flows.slice(-10).reverse().map((item) => [item.report_date, num(item.purchase, 2), num(item.redemption, 2), num(item.net, 2), pct(item.net_rate, 2, true)]))}` : '<p class="empty-copy">申赎份额历史不足。</p>', "基金份额变动表；同底层份额聚合", { wide: true }));
  const latestFof = fof.at(-1);
  cards.push(pureBondReferenceCard("㉑", "聪明钱因子 · FOF持仓视角", "半年报/年报", latestFof ? `<section class="research-metric-grid metric-three">${metric("持有FOF数", `${latestFof.holder_count}只`)}${metric("披露持有市值", `${num(latestFof.holding_value, 2)}亿元`)}${metric("单产品最高仓位", pct(latestFof.max_weight, 2))}</section>${renderTable(["FOF产品", "持有市值", "占FOF净值"], (latestFof.top_holders || []).map((item) => [`<strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.code)}</small>`, `${num(item.value, 3)}亿元`, pct(item.weight, 2)]))}` : '<p class="empty-copy">暂无公募FOF披露持有。</p>', "公募FOF其他组合持仓；底层份额去重", { wide: true }));
  cards.push(pureBondReferenceCard("㉒", "全市场净值相关性 · 正/负相关榜", "多窗口", genericCorrelationPanel(fund), "基金复权净值 + 债券财富指数；不同窗口共同样本", { wide: true }));

  const commentaryRows = (research.commentary || []).map((item) => [escapeHTML(item.end), escapeHTML(item.report_type), escapeHTML((item.keywords || []).join("、") || "未命中关键词"), `<span class="pb-commentary-excerpt">${escapeHTML(item.excerpt)}</span>`]);
  cards.push(pureBondReferenceCard("㉓", "基金经理评述 · 说的 vs 做的", "季报/半年报", commentaryRows.length ? `${renderTable(["报告期", "类型", "文字信号", "原文摘录"], commentaryRows)}<p class="method-note">本期只展示原文与关键词，不把手工样板标签伪装为全市场自动情感判断；“做的”请与上方券种、杠杆、久期变化联读。</p>` : '<p class="empty-copy">尚未取得基金经理运作回顾原文。</p>', "基金定期报告运作回顾 + 披露持仓", { wide: true }));
  const managerRows = pureBondManagerFingerprintRows(research, detail);
  cards.push(pureBondReferenceCard("㉔", "历任经理风格指纹", "任期", managerRows.length ? `${renderPureBondManagerTimeline(research.manager_history, research.as_of)}${renderTable(["经理与任期", "年化收益", "最大回撤", "平均久期", "平均杠杆", "平均金融债"], managerRows)}<p class="method-note">共管期如实保留，不强拆个人贡献；任期很短或净值样本不足时不做强结论。</p>` : '<p class="empty-copy">基金经理任期记录不足。</p>', "基金经理任职公告 + 任期内净值/披露结构", { wide: true }));
  cards.push(pureBondReferenceCard("⚠", "数据缺口汇总", "自动检查", `<div class="pb-gap-grid">${gapItems.map(([label, available, note]) => `<div class="${available ? "ok" : "missing"}"><b>${available ? "✓" : "!"}</b><span><strong>${escapeHTML(label)}</strong><small>${escapeHTML(note)}</small></span></div>`).join("")}</div><p class="pb-key-reading">缺口不是零值。模型结果、披露值与实时真实持仓属于不同口径；页面不会用插值或推断伪造未披露数据。</p>`, "本页各分片的实时覆盖检查", { wide: true }));

  const dataDates = `<article class="subpanel"><h3>各模块实际日期</h3>${renderTable(["模块", "截止日 / 区间"], [
    ["净值", escapeHTML(nav.at(-1)?.date || "无数据")],
    ["深度研究分片", escapeHTML(research.as_of || "未提供")],
    ["五因子回归", campisiWindow ? `${escapeHTML(campisiWindow.start)}—${escapeHTML(campisiWindow.end)}` : "共同样本不足"],
    ["日频久期", escapeHTML(kalmanSeries.at(-1)?.report_date || "无估计")],
    ["FOF持仓", escapeHTML(latestFof?.report_date || "暂无披露持有")],
  ])}<p class="method-note">同一页面的数据来源与更新频率不同；净值日期不能代替归因或久期日期。</p><a href="bond-original-single.html">查看同事原版完整样本及全部交互</a></article>`;
  const sections = [
    pureBondReferenceSection("壹", "产品与业绩", "先回答产品怎么收费、赚了什么、承担了什么风险", cards.splice(0, 8)),
    pureBondReferenceSection("贰", "持仓与风格", "把券种、杠杆、同类位置和逐券披露放在同一条证据链", cards.splice(0, 4)),
    pureBondReferenceSection("叁", "五因子归因", "沿用因子正交化版的数学构造、收益贡献与滚动暴露", cards.splice(0, 4)),
    pureBondReferenceSection("肆", "久期高频拟合", "披露反推、月度RBSA与日频Kalman分层呈现", cards.splice(0, 2)),
    pureBondReferenceSection("伍", "规模、申赎与资金来源", "理解产品负债端和组合杠杆的约束", cards.splice(0, 5)),
    pureBondReferenceSection("陆", "相关性与管理行为", "把全市场参照、经理表述和任期指纹连起来", cards.splice(0, 3)),
    pureBondReferenceSection("柒", "数据边界", "明确哪些有数据、哪些只是模型、哪些仍然缺失", cards),
  ];
  return `<div class="pb-reference-report"><section class="pb-reference-hero"><div><p>PURE BOND · SINGLE FUND RESEARCH</p><h2>${escapeHTML(fund.name)}</h2><h3>纯债基金单产品详细分析</h3><span>${escapeHTML(fund.code)} · ${escapeHTML(fund.subtype)} · 数据截至 ${escapeHTML(research.as_of || fund.performance?.latest_date || "—")}</span></div><aside><b>27</b><small>研究卡片</small><em>日频净值 × 披露持仓 × 模型估计</em></aside></section><nav class="pb-report-toc">${["产品与业绩", "持仓与风格", "五因子归因", "久期高频拟合", "规模与申赎", "管理行为", "数据边界"].map((label, index) => `<a href="#pb-report-section-${["壹", "贰", "叁", "肆", "伍", "陆", "柒"][index]}">${escapeHTML(label)}</a>`).join("")}</nav>${dataDates}${sections.join("")}<section class="pb-reference-method"><strong>方法与口径</strong><p>本页展示本项目现有分片及计算口径；原版的窗口交互、手工经理标签、独任期雷达和实验结果请打开原版完整分析。两者的覆盖范围和方法版本不能视为完全相同；净值、披露和模型输出严格区分，付费原始表不上传网站。所有模型结论均需结合数据缺口与可靠性阅读，不构成投资建议。</p></section></div>`;
}

function genericPureBondDeepResearchPanel(fund, detail, research, campisi, kalmanDuration, bondHistory) {
  return pureBondReferenceReportPanel(fund, detail, research, campisi, kalmanDuration, bondHistory);
}

function navChartBenchmark(fund, detail) {
  const contract = verifiedContractBenchmark(detail);
  if (contract) return contract;
  const benchmark = genericBenchmark(fund, detail);
  return { ...benchmark, name: `${benchmark.name} · ${genericBenchmarkRole(fund)}`, role: 'research' };
}

function genericNavChartPoints(fund, detail, display = true, benchmark = display ? navChartBenchmark(fund, detail) : genericBenchmark(fund, detail)) {
  if (!detail?.nav?.length) return [];
  const benchmarkMap = new Map((benchmark.series || []).map(([date, value]) => [date, Number(value)]));
  const rows = detail.nav
    .filter(([, value]) => isFiniteValue(value) && Number(value) > 0)
    .map(([date, value]) => ({
      date,
      fund: Number(value),
      benchmark: Number.isFinite(benchmarkMap.get(date)) ? benchmarkMap.get(date) : null,
    }));
  return rows;
}

function startPerformancePreview(fund, nav, target, axisOffset=0) {
  const timer=setTimeout(()=>{
    if(target.isConnected===false || nav.length<2)return;
    target.innerHTML=`<article class="subpanel" data-performance-preview><div class="subpanel-heading"><h3>净值走势与区间回撤</h3><span>基金净值截至 ${escapeHTML(nav.at(-1).date)}</span></div><p class="method-note" role="status">正在载入比较基准与同类排名。</p>${renderZoomableNavChart(nav,fund.name,'比较基准',{deferPlot:true,axisOffset})}</article>`;
    bindNavChartZoom(nav,fund.name,'比较基准',target);
  },180);
  return ()=>{
    clearTimeout(timer);
    const preview=target.querySelector('[data-performance-preview]');
    if(!preview)return {};
    const start=preview.querySelector('.nav-window-start')?.value,end=preview.querySelector('.nav-window-end')?.value;
    const initialRange=start && end && (start!==nav[0].date || end!==nav.at(-1).date)?{start,end}:null;
    const focusControl=['nav-window-start','nav-window-end','nav-zoom-start','nav-zoom-end','nav-chart'].find(name=>
      preview.contains(document.activeElement) && document.activeElement.classList.contains(name));
    return {initialRange,focusControl};
  };
}

function performanceChartInputs(fund, detail, nav = genericFundNavPoints(detail)) {
  const benchmark=navChartBenchmark(fund,detail);
  return {benchmark,nav,points:genericNavChartPoints(fund,detail,true,benchmark)};
}

function genericPerformancePanel(fund, detail, brinson, inputs = performanceChartInputs(fund,detail)) {
  const performance = fund.performance || {};
  const {nav:navPoints, points:chartPoints, benchmark}=inputs;
  const horizonRows = genericRiskStatsRows(navPoints);
  const calendarRows = genericCalendarRiskRows(navPoints);
  const relative = fund.category === "index-enhanced";
  const relativeMetrics = window.INDEX_ENHANCED_METRICS?.funds?.[fund.code] || fund.relative_metrics || {};
  const relativeRows = Object.entries({ "1m": "近1月", "3m": "近3月", "6m": "近6月", "1y": "近1年", "3y": "近3年", "5y": "近5年", ytd: "今年以来" }).map(([key, label]) => [
    escapeHTML(label),
    pct(relativeMetrics.fund_returns?.[key], 2, true),
    pct(relativeMetrics.benchmark_returns?.[key], 2, true),
    `<strong class="${Number(relativeMetrics.excess_returns?.[key]) < 0 ? "value-negative" : "value-positive"}">${pct(relativeMetrics.excess_returns?.[key], 2, true)}</strong>`,
    pct(relativeMetrics.excess_drawdowns?.[key], 2, false, {preserveSmall:true}),
  ]);
  const excessPoints = relative ? genericNavChartPoints(fund, detail, false)
    .filter((point) => point.benchmark !== null && isFiniteValue(point.benchmark) && Number(point.benchmark) > 0)
    .map((point) => ({ date: point.date, fund: point.fund / point.benchmark })) : [];
  const excessCalendarRows = genericCalendarRiskRows(excessPoints).map((row) => row.slice(0, 5));
  const activeMetrics = fund.category === "active-equity" ? activeEquityPerformance(detail) : null;
  const managerStart = brinson?.summary?.manager_start || researchManagerStart(fund, detail);
  const benchmarkLatest = (benchmark.series || []).filter(([, value]) => isFiniteValue(value)).at(-1)?.[0] || "—";
  const contractBenchmark = fund.benchmark || "现有目录未记录";
  return `
    <div class="panel-intro warm-performance-heading"><div><p class="eyebrow">01 / PERFORMANCE</p><h2>业绩表现</h2></div></div><article class="subpanel chart-subpanel unified-performance-panel"><div class="subpanel-heading"><div><h3>净值走势与区间回撤</h3><span>基金净值截至 ${escapeHTML(navPoints.at(-1)?.date || "—")} · 图中比较截至 ${escapeHTML(benchmarkLatest)}</span></div></div><div class="chart-controls performance-presets" aria-label="净值区间"><span class="performance-control-label">区间</span><button data-generic-nav-range="all" class="active">全部</button><button data-generic-nav-range="ytd">今年以来</button><button data-generic-nav-range="1">近1月</button><button data-generic-nav-range="12">近1年</button><button data-generic-nav-range="36">近3年</button><button data-generic-nav-range="60">${FundLifecycle.windowValidity(navPoints[0]?.date, navPoints.at(-1)?.date, 60, fund.inception_date).label}</button></div>
    ${WarmPerformance.controls(fund, navPoints)}
    <p id="warm-range-note" class="warm-range-note" aria-live="polite"></p>
    <div class="research-metric-grid metric-six" id="generic-performance-range-metrics" aria-live="polite">${renderPerformanceMetricCards("all", navPoints)}</div>
    <div id="generic-nav-chart-output">${chartPoints.length ? renderZoomableNavChart(chartPoints, fund.name, benchmark.name, {deferPlot:true,range:inputs.initialRange}) : '<p class="empty-copy">比较基准序列不足，暂显示下方收益回撤表。</p>'}</div><details class="warm-method"><summary>基准与图表口径</summary><p>合同基准：${escapeHTML(contractBenchmark)}。${benchmark.role === "contract" ? "已核验合同基准行情。" : "暂缺可靠合同基准行情；图中为研究参照，不能代表合同基准。"}图中比较：${escapeHTML(benchmark.name)}。基金从所选区间首日归一，基准从区间首个有效日归一；如首日基准缺失，图上标明起点不同，不作同起点收益比较。基准线截至自身最新日期，缺失日断线。下图显示基金自区间起点的回撤，两图共用日期。</p></details></article>
    ${WarmPerformance.summary(fund, navPoints, calendarRows)}
    <article class="subpanel performance-table-panel"><div class="subpanel-heading"><div><p class="eyebrow">04 / PERIOD RETURNS</p><h3>阶段表现</h3></div><span>累计收益 · 波动 · 回撤</span></div>${horizonRows.length ? renderTable(["阶段", "累计收益", "年化收益", "年化波动", "最大回撤", "Sharpe", "Calmar"], horizonRows) : '<p class="empty-copy">净值历史不足。</p>'}</article>
    ${WarmPerformance.tenureTable(fund, navPoints)}
    <p class="method-note">本表Sharpe：Rf=0%/年；纯债专页阶段表沿用Rf=1.5%/年，不能直接横比。短期年化收益与Calmar仅作辅助。</p>
    <article class="subpanel"><div class="subpanel-heading"><div><h3>月度收益、年度回撤与修复</h3><span>红色为上涨、绿色为下跌；当年合计按已有月份复合</span></div></div>${renderMonthlyReturnHeatmap(monthlyReturnsFromNav(navPoints), navPoints)}</article>
    ${activeMetrics ? renderEquityBenchmarkSummary(activeMetrics) : ""}
    ${["pure-bond", "hybrid-bond"].includes(fund.category) ? genericPureBondIndexComparison(fund, detail) : ""}
    ${relative ? `<article class="subpanel"><div class="subpanel-heading"><div><h3>相对跟踪指数表现</h3><span>${escapeHTML(fund.tracking_index || "待确认")} · 对齐日收益</span></div></div><section class="research-metric-grid metric-four">${metric("跟踪误差", pct(relativeMetrics.tracking_error, 2), "近1年日频年化")}${metric("信息比率", isFiniteValue(relativeMetrics.information_ratio) ? num(relativeMetrics.information_ratio, 2) : "—")}${metric("共同样本", relativeMetrics.observations || "—")}${metric("数据状态", isFiniteValue(relativeMetrics.tracking_error) ? "已计算" : "待计算 · 基准行情缺失")}</section>${renderTable(["区间", "基金收益", "指数收益", "超额收益", "超额最大回撤"], relativeRows)}${excessCalendarRows.length ? `<div class="subpanel-heading relative-calendar-heading"><div><h3>自然年度超额风险</h3><span>基金/跟踪指数相对财富曲线</span></div></div>${renderTable(["年度", "超额收益", "年化超额", "相对波动", "超额最大回撤"], excessCalendarRows)}` : ""}</article><p class="method-note">超额收益为基金区间收益减跟踪指数区间收益；超额回撤为基金/指数相对财富曲线最大回撤。</p>` : ""}`;
}

function bindGenericPerformanceChart(points, fundName, benchmarkName, performancePoints = points, includeRelative = false) {
  const buttons = [...document.querySelectorAll("[data-generic-nav-range]")];
  const output = document.querySelector("#generic-nav-chart-output");
  if (!buttons.length || !output || performancePoints.length < 2) return;
  const draw = (range) => {
    const managerStart = buttons.find((button) => button.dataset.genericNavRange === "manager")?.dataset.managerStart;
    const selected = rebaseNavPoints(selectPerformanceRange(points, range, managerStart));
    const selectedPerformance = selectPerformanceRange(performancePoints, range, managerStart);
    const metrics = document.querySelector("#generic-performance-range-metrics");
    if (selected.length >= 2) output.innerHTML = renderZoomableNavChart(selected, fundName, benchmarkName);
    if (metrics) metrics.innerHTML = renderPerformanceMetricCards(range, selectedPerformance, includeRelative, selected, performancePoints[0]?.date);
    if (selected.length >= 2) bindNavChartZoom(selected, fundName, benchmarkName, output);
  };
  buttons.forEach((button) => button.addEventListener("click", () => {
    buttons.forEach((item) => item.classList.toggle("active", item === button));
    draw(button.dataset.genericNavRange);
  }));
  draw("all");
}

function assetConcentration(fund, holdingHistory) {
  const quarterlyConcentration = (holdingHistory?.quarterly || []).map((period) => ({ report_date: period.report_date, top10_concentration: holdingConcentration(period).top10 }));
  const latestQuarterly = holdingConcentration(holdingHistory?.quarterly?.at(-1));
  const latestFull = holdingConcentration(holdingHistory?.full?.at(-1));
  if (fund.category === "hybrid-bond") return `${quarterlyConcentration.length ? renderMiniLineChart(quarterlyConcentration, [{ key: "top10_concentration", label: "前十大集中度", color: "#0b7774", width: 3 }], "季度前十大持股集中度") : '<p class="empty-copy">暂无季度股票持仓历史。</p>'}`;
  return `<article class="subpanel"><div class="subpanel-heading"><div><h3>持股重仓集中度</h3><span>季度前十大与半年报/年报完整持仓分别计算</span></div></div><section class="research-metric-grid metric-four">${metric("季度前十大/净资产", pct(latestQuarterly.top10, 1))}${metric("完整披露前十大/净资产", pct(latestFull.top10, 1))}${metric("半年报／年报前20大股票占净值", pct(latestFull.top20, 1))}${metric("前20大以外股票占净值", pct(isFiniteValue(latestFull.total) && isFiniteValue(latestFull.top20) ? Math.max(0, latestFull.total - latestFull.top20) : null, 1))}</section><p class="method-note">季度前十大用于高频跟踪；完整持仓只使用半年报/年报全部披露股票，两者不拼接。</p></article><article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>季度前十大集中度趋势</h3><span>占基金净值</span></div></div>${quarterlyConcentration.length ? renderMiniLineChart(quarterlyConcentration, [{ key: "top10_concentration", label: "前十大集中度", color: "#0b7774", width: 3 }], "季度前十大持仓集中度变化") : '<p class="empty-copy">暂无持仓集中度历史。</p>'}</article>`;
}

function genericAssetPanel(fund, detail, holdingHistory, kalmanDuration = null) {
  const asset = fund.asset || {};
  const predecessor = FundResearch.predecessorInfo(fund);
  const phaseDate = date => escapeHTML(date) + (FundResearch.assetPhase(fund,date) ? `<small>${escapeHTML(FundResearch.assetPhase(fund,date))}</small>` : "");
  const predecessorNote = predecessor ? `<p class="method-note" data-predecessor-history>前身 ${escapeHTML(predecessor.name)}（${escapeHTML(predecessor.code)}），于 ${escapeHTML(predecessor.transition_date)} 转型承接。<a href="${escapeHTML(predecessor.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(predecessor.source_label)}</a>证明承接关系；前身各期金额尚待逐期核验。当前净值与净值归因仍以 ${escapeHTML(fund.code)} 自 ${escapeHTML(predecessor.transition_date)} 起的实际净值为准。</p>` : "";
  const history = displayAssetHistory(detail?.asset_history || []).map((item) => ({
    report_date: item.date,
    announcement_date: item.announcement_date,
    available_at: item.available_at,
    net_asset: item.net_asset,
    stock_to_nav: item.stock,
    bond_to_nav: item.bond,
    cash_to_nav: item.cash,
    hk_stock_to_nav: item.hk_stock,
    fund_to_nav: item.fund,
    other_to_nav: item.other,
    buyback_sale_to_nav: item.buyback_sale,
    version_count: item.version_count, version_source: item.version_source, selected_version: item.selected_version,
    leverage: item.leverage,
    convertible_bond_to_nav: item.convertible_bond,
  }));
  const allocation = [
    ["股票", asset.stock_weight],
    ["债券", asset.bond_weight],
    ["基金投资", asset.fund_weight],
    ["现金", asset.cash_weight],
    ["买入返售", asset.buyback_sale_weight],
    ["其他资产（资产层级）", asset.other_weight],
  ].filter(([, value]) => isFiniteValue(value));
  const disclosedLatest = allocation.reduce((sum, [, value]) => sum + Number(value), 0);
  const undisclosedLatest = isFiniteValue(asset.leverage)
    ? Math.max(0, Number(asset.leverage) - disclosedLatest)
    : null;
  if (Number.isFinite(undisclosedLatest) && undisclosedLatest > 0.005) {
    allocation.push(["未披露/未分类分项", undisclosedLatest]);
  }
  const leverageHistory = history.filter((item) => isFiniteValue(item.leverage));
  const durationHistory = (detail?.duration_history || []).filter((item) => isFiniteValue(item.duration)).map((item) => ({ report_date: item.date, duration: item.duration }));
  const firstReport = history[0]?.report_date;
  const yieldHistory = (window.FUND_COMMON_BENCHMARKS?.benchmarks?.["CGB10Y.YTM"]?.series || [])
    .filter(([date, value]) => (!firstReport || date >= firstReport) && isFiniteValue(value))
    .map(([date, value]) => ({ report_date: date, yield10: value }));
  const active = fund.category === "active-equity";
  const leverageDisclosure = asset.leverage_status === "extreme_reconciled"
    ? `<p class="method-note"><strong>特殊报告期：</strong>${escapeHTML(asset.leverage_note || "总资产/净资产显著放大，已完成基金级口径复核。")}</p>`
    : "";
  const allocationDisclosure = asset.allocation_status === "incomplete_components"
    ? `<p class="method-note"><strong>资产分项未闭合：</strong>已披露分项与总资产/净资产口径相差 ${pct(asset.allocation_gap, 1)}；差额只标为未披露/未分类分项，不模拟成基金投资。基金投资字段仅在源端明确披露时展示。</p>`
    : "";
  const disclosure = fund.asset_disclosure || {};
  const sourceDisclosure = disclosure.display_status === "stale_fallback"
    ? `<p class="method-note"><strong>资产数据日期：</strong>${escapeHTML(disclosure.target_report_date || "最新季度")}源端未返回有效基金级分项，当前沿用 ${escapeHTML(disclosure.current_report_date || asset.report_date || "旧报告期")} 的已披露数据。</p>`
    : disclosure.display_status === "missing"
    ? `<p class="method-note"><strong>资产数据缺失：</strong>${escapeHTML(disclosure.target_report_date || "最新季度")}源端未披露有效基金级资产数据，不以代表份额或差额伪造。</p>`
    : "";
  return `
    <div class="panel-intro"><div><p class="eyebrow">ASSET ALLOCATION</p><h2>${active ? "资产配置与持股集中度" : "资产配置、杠杆与久期"}</h2></div><p>${active ? "观察季度资产分布、股票仓位及前十大/完整持仓两套集中度口径。" : "配置为报告期披露快照；杠杆按总资产/净资产计算，久期来自利率敏感性披露。"}</p></div>
    <section class="fund-page-metrics">${metric("配置报告期", asset.report_date || "—")}${metric("合计规模", money(asset.net_asset))}${active ? `${metric("股票仓位", pct(asset.stock_weight, 1))}${metric("港股仓位", pct(history.at(-1)?.hk_stock_to_nav, 1))}${metric("债券仓位", pct(asset.bond_weight, 1))}${metric("现金仓位", pct(asset.cash_weight, 1))}` : `${metric("杠杆", isFiniteValue(asset.leverage) ? `${num(asset.leverage, 2)}x` : "—", asset.leverage_status === "extreme_reconciled" ? "特殊报告期" : "总资产/净资产")}${metric("披露反推久期", isFiniteValue(fund.duration?.value) ? `${num(fund.duration.value, 2)}年` : "—", `${fund.duration?.report_date || '暂无数据'} · ${FundResearch.durationInfo(fund).verification}`)}`}</section>
    ${predecessorNote}
    ${leverageDisclosure}
    ${allocationDisclosure}${sourceDisclosure}
    <details class="subpanel"><summary>资产主记录与合计核对（占净资产）</summary>${renderTable(["报告期","买入返售","其他资产","已披露分项合计","总资产/净资产","主记录来源","可得时间","同日版本数"],history.slice().reverse().map(item=>{const row=normalizedAssetAllocation(item);return [phaseDate(item.report_date),pct(row.repo,2),pct(row.other,2),pct(row.total,2),pct(item.leverage,2),escapeHTML(item.version_source),escapeHTML(item.available_at||item.announcement_date||"未附时间"),String(item.version_count)];}),"",8)}<p class="method-note">按可得时间、采集时间选择同日最近版本；原始历史版本保留。未知值不填零。资产层级其他与券种其他分别展示。</p></details>
    <article class="subpanel chart-subpanel" data-asset-distribution><div class="subpanel-heading"><div><h3>资产分布（季度披露）</h3><span>占基金净值 · 每一期披露日期</span></div></div>${renderAssetAllocationAreaChart(history)}</article>
    ${fund.category === "pure-bond" ? `<article class="subpanel chart-subpanel pure-bond-triple-axis-panel">
      <div class="subpanel-heading"><div><h3>杠杆 · 久期 · 10年期国债到期收益率</h3></div></div>
      ${renderPureBondTripleAxisChart(leverageHistory, durationHistory, yieldHistory)}
      <div class="pure-bond-context-summary">
        ${pureBondChangeSummary("杠杆", leverageHistory, "leverage", "leverage", "总资产/净资产")}
        ${durationHistory.length ? pureBondChangeSummary("久期", durationHistory, "duration", "years", "利率冲击反推") : '<p><strong>久期</strong><span>该基金无利率敏感性数据，久期序列缺失</span></p>'}
        <p><strong>国债收益率</strong><span>宏观利率环境背景代理变量</span></p>
      </div>
    </article>` : ""}
    ${fund.category === "pure-bond" ? genericPureBondKalmanDurationPanel(fund, detail, kalmanDuration) : ""}
    ${fund.category === "hybrid-bond" ? `<div class="research-grid two-column-grid hybrid-bond-asset-trends">
      <article class="subpanel chart-subpanel" data-hybrid-concentration><div class="subpanel-heading"><div><h3>持股重仓集中度</h3><span>季度前十大合计占净值</span></div></div><div data-asset-concentration>${holdingHistory ? assetConcentration(fund, holdingHistory) : ""}</div></article>
      <article class="subpanel chart-subpanel" data-hybrid-leverage><div class="subpanel-heading"><div><h3>杠杆演变</h3><span>总资产 / 净资产</span></div></div>${leverageHistory.length ? renderMiniLineChart(leverageHistory, [{ key: "leverage", label: "杠杆率", color: "#17324d", width: 3, format: "multiple" }], "基金杠杆率历史") : '<p class="empty-copy">暂无杠杆历史。</p>'}</article>
      <article class="subpanel chart-subpanel" data-hybrid-stock-trend><div class="subpanel-heading"><div><h3>股票仓位演变</h3><span>占基金净值</span></div></div>${history.length ? renderMiniLineChart(history, [{ key: "stock_to_nav", label: "股票仓位", color: "#c5913d", width: 3 }], "股票仓位历史") : '<p class="empty-copy">暂无股票仓位历史。</p>'}</article>
      <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>久期时间序列</h3><span>利率敏感性披露反推</span></div></div>${durationHistory.length ? renderMiniLineChart(durationHistory, [{ key: "duration", label: "修正久期", color: "#6f7790", width: 3, format: "years" }], "组合修正久期历史") : '<p class="empty-copy">暂无久期历史。</p>'}</article>
    </div>` : ""}
    ${active ? `<div data-asset-concentration>${holdingHistory ? assetConcentration(fund, holdingHistory) : ""}</div>` : ""}
    <article class="subpanel" data-latest-asset-list><div class="subpanel-heading"><div><h3>最新资产分布</h3><span>按净资产比例；超过100%可能来自杠杆</span></div></div>${renderBarList(allocation)}</article>
    <article class="subpanel" data-asset-history-table><div class="subpanel-heading"><div><h3>${active ? "季度资产配置轨迹" : "历史配置、杠杆与久期"}</h3><span>${active ? '全部可得报告期' : '最近二十个报告期'}</span></div></div>${active ? renderTable(["报告期", "合计规模", "股票", "港股", "债券", "基金投资", "现金", "公告日"], history.slice().reverse().map((item) => [phaseDate(item.report_date), money(item.net_asset), pct(item.stock_to_nav, 1), pct(item.hk_stock_to_nav, 1), pct(item.bond_to_nav, 1), pct(item.fund_to_nav, 1), pct(item.cash_to_nav, 1), item.announcement_date || "—"]), "", 8) : renderTable(["报告期", "合计规模", "股票", "债券", "基金投资", "现金", "转债", "杠杆", "久期"], history.slice(-20).reverse().map((item) => { const duration = (detail?.duration_history || []).find((value) => value.date === item.report_date); return [phaseDate(item.report_date), money(item.net_asset), pct(item.stock_to_nav, 1), pct(item.bond_to_nav, 1), pct(item.fund_to_nav, 1), pct(item.cash_to_nav, 1), pct(item.convertible_bond_to_nav, 1), isFiniteValue(item.leverage) ? `${num(item.leverage, 2)}x` : "—", isFiniteValue(duration?.duration) ? `${num(duration.duration, 2)}年` : "—"]; }), "", 8)}</article>`;
}

function genericBondHistoryTable(period, compact = false) {
  if (!period?.holdings?.length) return '<p class="empty-copy">该报告期暂无重仓债券披露。</p>';
  if (compact) {
    const rows = period.holdings.map((holding) => [
      `<strong>${escapeHTML(holding.code)}</strong><small>${escapeHTML(holding.name)}</small>`,
      `<strong>${pct(holding.weight, 2)}</strong>`,
      holding.change === "新进" ? '<span class="status-pill entered">新出现于披露</span>'
        : holding.change === "加仓" ? '<span class="status-pill added">披露权重增加</span>'
        : holding.change === "减仓" ? '<span class="status-pill reduced">披露权重减少</span>'
        : holding.change ? '<span class="status-pill unchanged">持平</span>' : '—',
    ]);
    const exited = (period.exited || []).map((item) => item.name).join("、");
    return `${renderTable(["债券代码", "市值占净值", "环比"], rows, "pure-bond-heavy-table")}${exited ? `<div class="bond-exit-note"><strong>本期退出披露：</strong>${escapeHTML(exited)}</div>` : ""}<p class="method-note">公告日 ${escapeHTML(period.announcement_date || "—")}；与上一可得重仓债券披露比较；新出现/不再出现不代表实际买入/卖出，权重变化不代表交易。</p>`;
  }
  const rows = period.holdings.map((holding, index) => { const characteristic = window.FUND_BOND_CHARACTERISTICS?.bonds?.[holding.code] || {}; return [
    String(index + 1),
    `<strong>${escapeHTML(holding.name)}</strong><small>${escapeHTML(holding.code)}</small>`,
    money(holding.market_value),
    pct(holding.weight, 2),
    escapeHTML(characteristic.bond_rating || characteristic.issuer_rating || "—"),
    isFiniteValue(characteristic.remaining_years) ? `${num(characteristic.remaining_years, 2)}年` : "—",
    isFiniteValue(characteristic.modified_duration) ? num(characteristic.modified_duration, 2) : "—",
    holding.change === "新进" ? '<span class="status-pill entered">新出现于披露</span>'
      : holding.change === "加仓" ? '<span class="status-pill added">披露权重增加</span>'
      : holding.change === "减仓" ? '<span class="status-pill reduced">披露权重减少</span>'
      : holding.change ? '<span class="status-pill unchanged">披露权重持平</span>' : '—（未可比）',
  ]; });
  const exited = (period.exited || []).map((item) => item.name).join("、");
  return `${renderTable(["序号", "债券", "市值", "占净值", "最新评级", "剩余期限", "修正久期", "相对上期"], rows, "holdings-table-wrap full-holdings-scroll")}${exited ? `<div class="bond-exit-note"><strong>退出本期披露：</strong>${escapeHTML(exited)}</div>` : ""}<p class="method-note">公告日 ${escapeHTML(period.announcement_date || "—")}；与上一可得重仓债券披露比较；仅比较名单和占净值权重，不推断实际买卖。评级、剩余期限和修正久期为最新Choice快照，并非历史报告期回溯值；退出仅表示本期不再列入重仓债券披露。</p>`;
}

function bondStructurePoint(item) {
  const government = Math.max(0, Number(item.government_bond) || 0);
  const financial = Math.max(0, Number(item.financial_bond) || 0);
  const corporate = Math.max(0, Number(item.corporate_bond) || 0);
  const convertible = Math.max(0, Number(item.convertible_bond) || 0);
  const total = Math.max(0, Number(item.bond_total) || government + financial + corporate + convertible + (Number(item.abs) || 0));
  const other = Math.max(0, total - government - financial - corporate - convertible);
  return { report_date: item.report_date, government, financial, corporate, convertible, other };
}

function renderBondStructureAreaChart(history = []) {
  if (history.length < 2) return '<p class="empty-copy">券种结构历史不足。</p>';
  const data = history.map(bondStructurePoint);
  const layers = [
    { key: "government", label: "国债及政府债", color: "#102c45", className: "bond-area-government" },
    { key: "financial", label: "金融债", color: "#0a7c78", className: "bond-area-financial" },
    { key: "corporate", label: "企业债", color: "#c69a4b", className: "bond-area-corporate" },
    { key: "convertible", label: "可转债", color: "#78a99e", className: "bond-area-convertible" },
    { key: "other", label: "其他券种", color: "#b7c0c5", className: "bond-area-other" },
  ];
  const totals = data.map((item) => layers.reduce((sum, layer) => sum + item[layer.key], 0));
  const max = Math.max(...totals, 1) * 1.06;
  const width = 900;
  const height = 300;
  const margin = { top: 24, right: 24, bottom: 42, left: 72 };
  const plotBottom = height - margin.bottom;
  const x = (index) => margin.left + index / Math.max(data.length - 1, 1) * (width - margin.left - margin.right);
  const y = (value) => margin.top + (max - value) / max * (plotBottom - margin.top);
  let lower = data.map(() => 0);
  const areas = layers.map((layer) => {
    const upper = data.map((item, index) => lower[index] + item[layer.key]);
    const polygon = [...upper.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`), ...lower.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).reverse()].join(" ");
    lower = upper;
    return `<polygon points="${polygon}" class="bond-structure-area ${layer.className}"/>`;
  }).join("");
  const ticks = Array.from({ length: 5 }, (_, index) => max * (4 - index) / 4);
  const dateIndexes = chartTickIndexes(data.length, 7);
  const latest = data.at(-1);
  return `
    <div class="mini-chart-legend">${layers.map((layer) => `<span style="--line-color:${layer.color}">${layer.label}</span>`).join("")}</div>
    <div class="nav-chart-wrap mini-line-chart-wrap bond-structure-chart-wrap"><svg class="nav-chart mini-line-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="券种分布连续变化" data-min="0" data-max="${max}" data-labels="${layers.map((layer) => layer.label).join("|")}">
      ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 9}" y="${y(tick) + 4}" class="chart-axis-label" text-anchor="end">${pct(tick, 0)}</text>`).join("")}
      ${areas}
      ${dateIndexes.map((index) => `<text x="${x(index)}" y="${height - 13}" class="chart-axis-label chart-axis-date" text-anchor="${index === 0 ? "start" : index === data.length - 1 ? "end" : "middle"}">${escapeHTML(data[index].report_date.slice(0, 7))}</text>`).join("")}
      ${data.map((item, index) => `<g class="mini-line-data" data-date="${escapeHTML(item.report_date)}" data-values="${layers.map((layer) => item[layer.key]).join("|")}" data-x="${x(index).toFixed(2)}"></g>`).join("")}
      <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${plotBottom}" class="mini-line-crosshair" hidden/>
      ${layers.map((layer) => `<circle r="4" class="mini-line-hover-dot" style="stroke:${layer.color}" hidden/>`).join("")}
      <rect x="${margin.left}" y="${margin.top}" width="${width - margin.left - margin.right}" height="${plotBottom - margin.top}" class="mini-line-hover-target"/>
    </svg><div class="mini-line-hover-card" data-formats="percent|percent|percent|percent|percent" hidden></div></div>
    <div class="bond-structure-summary">${layers.map((layer) => metric(layer.label, pct(latest[layer.key], 1))).join("")}</div>
    <p class="method-note">最新一期 ${escapeHTML(latest.report_date)}，券种结构按占净值比例展示；其他券种为债券合计减去已单列券种的反推补项。</p>`;
}

function genericBondPanel(fund, bondHistory, detail) {
  const structure = fund.asset?.bond_structure || {};
  const holdings = window.FUND_BOND_HOLDINGS?.funds?.[fund.code];
  const rows = [
    ["国债及政府债", structure.government],
    ["金融债", structure.financial],
    ["企业债", structure.corporate],
    ["可转换债券", structure.convertible],
    ["资产支持证券", structure.abs],
    ["其他债券", structure.other],
  ].filter(([, value]) => isFiniteValue(value)).map(([label, value]) => [escapeHTML(label), pct(value, 2)]);
  const holdingRows = (holdings?.top_holdings || []).map((holding, index) => { const characteristic = window.FUND_BOND_CHARACTERISTICS?.bonds?.[holding.code] || {}; return [
    String(index + 1),
    `<strong>${escapeHTML(holding.name)}</strong><small>${escapeHTML(holding.code)}</small>`,
    money(holding.market_value),
    pct(holding.weight, 2),
    escapeHTML(characteristic.chinabond_level2 || characteristic.chinabond_level1 || characteristic.choice_level2 || characteristic.choice_level1 || "—"),
    escapeHTML(characteristic.bond_rating || characteristic.issuer_rating || "—"),
    isFiniteValue(characteristic.remaining_years) ? `${num(characteristic.remaining_years, 2)}年` : "—",
    isFiniteValue(characteristic.modified_duration) ? num(characteristic.modified_duration, 2) : "—",
  ]; });
  const convertible = window.FUND_CONVERTIBLE_CHARACTERISTICS?.funds?.[fund.code] || [];
  const convertibleRows = convertible.map((item, index) => [
    String(index + 1),
    `<strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.code)}</small>`,
    pct(item.weight, 2),
    escapeHTML(convertibleWeightDate(item, bondHistory) || "未核实"),
    escapeHTML(item.quote_date || "未独立提供"),
    escapeHTML(item.feature_date || item.as_of || "未核实"),
    `<strong>${escapeHTML(item.underlying_name)}</strong><small>${escapeHTML(item.underlying_code)}</small>`,
    item.conversion_price === null ? "—" : num(item.conversion_price, 2),
    item.conversion_premium_ratio === null ? "—" : `${num(item.conversion_premium_ratio, 1)}%`,
    item.bond_premium_ratio === null ? "—" : `${num(item.bond_premium_ratio, 1)}%`,
    num(item.underlying_pe_ttm, 1),
    num(item.underlying_pb_mrq, 1),
    item.underlying_volatility_12m === null ? "—" : `${num(item.underlying_volatility_12m, 1)}%`,
  ]);
  const convertibleWeighted = (key) => {
    const values = convertible.filter(item => isFiniteValue(item.weight) && isFiniteValue(item[key])).map(item => [item.weight, item[key]]).filter(([weight]) => weight > 0);
    const weight = values.reduce((sum, item) => sum + item[0], 0);
    return weight > 0 ? values.reduce((sum, item) => sum + item[0] * item[1], 0) / weight : null;
  };
  const structureHistory = displayAssetHistory(detail?.asset_history || []).map((item) => ({
    report_date: item.date,
    bond_total: item.bond,
    government_bond: item.government_bond,
    financial_bond: item.financial_bond,
    corporate_bond: item.corporate_bond,
    convertible_bond: item.convertible_bond,
    abs: item.abs,
  })).filter((item) => ["government_bond", "financial_bond", "corporate_bond", "convertible_bond", "abs"].some((key) => isFiniteValue(item[key])));
  const concentrationHistory = (bondHistory || []).map((period) => ({
    report_date: period.report_date,
    concentration: (period.holdings || []).slice(0, 5).reduce((sum, item) => sum + (Number(item.weight) || 0), 0),
  }));
  const turnoverRows = (bondHistory || []).slice().reverse().map(period => {
    const counts=FundResearch.bondChangeCounts(period);
    return [escapeHTML(period.report_date),...['entered','added','reduced','exited'].map(k=>counts.comparable?String(counts[k]):'—（未计算：披露范围未可比）')];
  });
  const turnoverHistory = (bondHistory || []).map(period => ({report_date:period.report_date,...FundResearch.bondChangeCounts(period)}));
  const turnoverProxyHistory = (bondHistory || []).filter((period) =>
    period.turnover_proxy !== null && period.turnover_proxy !== undefined
    && period.rolling_4q_turnover_proxy !== null && period.rolling_4q_turnover_proxy !== undefined
    && isFiniteValue(period.turnover_proxy)
    && isFiniteValue(period.rolling_4q_turnover_proxy)
  ).map((period) => ({
    report_date: period.report_date,
    single: period.turnover_proxy,
    rolling4q: period.rolling_4q_turnover_proxy,
  }));
  const convertibleTurnoverHistory = (bondHistory || []).filter((period) =>
    period.convertible_turnover_proxy !== null && period.convertible_turnover_proxy !== undefined
    && period.convertible_rolling_4q_turnover_proxy !== null && period.convertible_rolling_4q_turnover_proxy !== undefined
    && isFiniteValue(period.convertible_turnover_proxy)
    && isFiniteValue(period.convertible_rolling_4q_turnover_proxy)
  ).map((period) => ({
    report_date: period.report_date,
    single: period.convertible_turnover_proxy,
    rolling4q: period.convertible_rolling_4q_turnover_proxy,
  }));
  const turnoverProxyChart = (series, label) => series.length > 1 ? renderMiniLineChart(series, [
    { key: "single", label: `单期${label}`, color: "#a66f69", width: 2.5 },
    { key: "rolling4q", label: `滚动4Q${label}`, color: "#102c45", width: 2.8 },
  ], `${label}变化`) : '<p class="empty-copy">需要至少五期连续债券披露才能计算滚动4Q代理。</p>';
  if (fund.category === "pure-bond") {
    const latestPeriod = bondHistory?.at(-1);
    return `
      <div class="panel-intro"><div><p class="eyebrow">BOND STRUCTURE</p><h2>券种结构与重仓债券</h2></div><p>结构来自资产配置官方汇总；重仓债券仅覆盖披露前列，不能代替完整组合结构。</p></div>
      <div class="research-grid two-column-grid pure-bond-bond-grid">
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>券种分布</h3><span>国债/金融债/企业债/可转债/其他 · 季度</span></div></div>${renderBondStructureAreaChart(structureHistory)}</article>
        <article class="subpanel pure-bond-heavy-panel"><div class="subpanel-heading industry-period-control"><div><h3>重仓债券</h3><span>按报告期切换 · 前列披露</span></div>${bondHistory?.length ? `<label><span class="sr-only">报告期</span><select id="generic-bond-period">${bondHistory.slice().reverse().map((period, reverseIndex) => `<option value="${bondHistory.length - 1 - reverseIndex}">${escapeHTML(period.report_date)}（${period.holdings?.length || 0}只）</option>`).join("")}</select></label>` : ""}</div><div id="generic-bond-history-output">${latestPeriod ? genericBondHistoryTable(latestPeriod, true) : '<p class="empty-copy">暂无重仓债券披露。</p>'}</div></article>
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>持仓集中度趋势</h3><span>前五大债券市值占净值比例</span></div></div>${renderMiniLineChart(concentrationHistory, [{ key: "concentration", label: "前五大集中度", color: "#0a7c78", width: 3 }], "前五大债券集中度变化")}</article>
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>披露持仓换手代理</h3><span>单期 / 滚动4Q · 统一前五大口径</span></div></div>${turnoverProxyChart(turnoverProxyHistory, "换手代理")}</article>
      </div>
      <p class="method-note">换手代理 = 0.5 × Σ|本期前五大权重 − 上期前五大权重|；滚动4Q为近四个单期代理之和。它同时受交易、价格、申赎和榜单进出影响，不是真实成交换手率。</p>`;
  }
  return `
    <div class="panel-intro"><div><p class="eyebrow">BOND STRUCTURE</p><h2>券种结构与重仓债券</h2></div><p>结构来自资产配置官方汇总；重仓债券不能代替完整组合结构。</p></div>
      <div class="research-grid two-column-grid"><article class="subpanel"><div class="subpanel-heading"><div><h3>最新券种结构</h3><span>${escapeHTML(fund.asset?.report_date || "无报告期")}</span></div></div>${renderTable(["券种", "占净值"], rows)}</article><article class="subpanel"><div class="subpanel-heading industry-period-control"><div><h3>重仓债券历史</h3><span>${bondHistory?.length ? "近五年逐期披露" : `${escapeHTML(holdings?.report_date || "无披露")} · 最新一期`}</span></div>${bondHistory?.length ? `<label><span>报告期</span><select id="generic-bond-period">${bondHistory.slice().reverse().map((period, reverseIndex) => `<option value="${bondHistory.length - 1 - reverseIndex}">${escapeHTML(period.report_date)}</option>`).join("")}</select></label>` : ""}</div><div id="generic-bond-history-output">${bondHistory?.length ? genericBondHistoryTable(bondHistory.at(-1)) : holdingRows.length ? renderTable(["序号", "债券", "市值", "占净值", "券种", "最新评级", "剩余期限", "修正久期"], holdingRows, "holdings-table-wrap full-holdings-scroll") : '<p class="empty-copy">暂无重仓债券披露。</p>'}</div></article></div>
      <div class="research-grid two-column-grid">
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>券种结构连续变化</h3><span>占基金净资产 · 可超过100%</span></div></div>${renderMiniLineChart(structureHistory, [
          { key: "government_bond", label: "国债及政府债", color: "#0a7c78", width: 2.5 },
          { key: "financial_bond", label: "金融债", color: "#4d79a7", width: 2.5 },
          { key: "corporate_bond", label: "企业债", color: "#c69a4b", width: 2.5 },
          { key: "convertible_bond", label: "可转债", color: "#a06b8b", width: 2 },
          { key: "abs", label: "资产支持证券", color: "#788891", width: 2 },
        ], "券种结构连续变化")}</article>
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>前五大债券集中度</h3><span>重仓债券合计占净值</span></div></div>${renderMiniLineChart(concentrationHistory, [{ key: "concentration", label: "前五大集中度", color: "#0a7c78", width: 3 }], "前五大债券集中度变化")}</article>
      </div>
      <article class="subpanel"><div class="subpanel-heading"><div><h3>重仓债券披露名单跟踪</h3><span>仅覆盖披露重仓券，不等于完整组合换手率</span></div></div>${turnoverRows.length ? renderTable(["报告期", "新出现于披露", "披露权重增加", "披露权重减少", "不再出现于披露"], turnoverRows, "", 8) : '<p class="empty-copy">暂无连续重仓债券披露。</p>'}</article>
      <div class="research-grid two-column-grid">
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>披露持仓换手代理</h3><span>单期 / 滚动4Q · 统一前五大口径</span></div></div>${turnoverProxyChart(turnoverProxyHistory, "换手代理")}</article>
        <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>可转债换手代理</h3><span>前五大中可转债 · 单期 / 滚动4Q</span></div></div>${turnoverProxyChart(convertibleTurnoverHistory, "转债换手代理")}</article>
      </div>
      <p class="method-note">换手代理 = 0.5 × Σ|本期前五大权重 − 上期前五大权重|，滚动4Q为近四期之和；转债由本地Wind证券类型表识别。这是披露持仓变化代理，不是真实成交换手率。</p>
      ${["convertible-bond", "hybrid-bond"].includes(fund.category) ? `<article class="subpanel"><div class="subpanel-heading"><div><h3>转债持仓与正股特征</h3><span>各行权重报告期、行情日及特征日独立列示 · MRQ PB</span></div></div>${convertibleRows.length ? `<section class="research-metric-grid metric-six">${metric("特征覆盖转债", `${convertibleRows.length}只`)}${metric("加权转股溢价率", `${num(convertibleWeighted("conversion_premium_ratio"), 1)}%`)}${metric("加权纯债溢价率", `${num(convertibleWeighted("bond_premium_ratio"), 1)}%`)}${metric("正股加权PE(TTM)", num(convertibleWeighted("underlying_pe_ttm"), 1))}${metric("正股加权PB(MRQ)", num(convertibleWeighted("underlying_pb_mrq"), 1))}${metric("正股加权12月波动", `${num(convertibleWeighted("underlying_volatility_12m"), 1)}%`)}</section>${renderTable(["序号", "转债", "占净值", "权重报告期", "行情日", "特征日", "正股", "转股价", "转股溢价率", "纯债溢价率", "正股PE(TTM)", "正股PB(MRQ)", "正股12月波动率"], convertibleRows, "holdings-table-wrap full-holdings-scroll")}` : '<p class="empty-copy">当前缓存尚未覆盖本基金披露转债；自动更新会按转债代码段增量补取，不用普通债券近似。</p>'}<p class="method-note">权重日期以原导出凭据或代码/权重/市值/数量唯一匹配历史披露核实；无法唯一核实时标未核实，不借用当前报告期。行情日未独立提供时不能以特征日代替。汇总仅在字段有效样本内按披露净值权重重标，不用缺失值补零。</p></article>` : ""}`;
}

function bindGenericBondHistory(bondHistory, compact = false) {
  const select = document.querySelector("#generic-bond-period");
  const output = document.querySelector("#generic-bond-history-output");
  if (!select || !output || !bondHistory?.length) return;
  select.addEventListener("change", () => { output.innerHTML = genericBondHistoryTable(bondHistory[Number(select.value)], compact); });
}

function genericIndustryContent(classification, level, direction = "desc") {
  const source = level === "sector" ? classification?.sector_weights : classification?.industry_weights?.[level];
  const labels = { sector: "板块", level1: "中信一级行业", level2: "中信二级行业", level3: "中信三级行业" };
  const entries = Object.entries(source || {}).sort((left, right) => (Number(left[1]) - Number(right[1])) * (direction === "asc" ? 1 : -1));
  return `<div class="subpanel-heading"><div><h3>${labels[level]}</h3><span>${escapeHTML(classification?.report_date || "无完整持仓报告期")} · 披露持仓权重合计 ${pct(classification?.disclosed_stock_weight, 1)}</span></div></div>${renderBarList(entries)}`;
}

function genericIndexSnapshot(fund) {
  const snapshots = window.FUND_INDEX_CONSTITUENTS?.snapshots || {};
  return snapshots[fund.tracking_index] || snapshots[String(fund.tracking_index || "").toUpperCase()] || null;
}

function genericIndexIndustrySnapshot(fund, reportDate) {
  const histories = window.FUND_INDEX_INDUSTRY_HISTORY?.histories || {};
  const values = histories[fund.tracking_index] || histories[String(fund.tracking_index || "").toUpperCase()] || [];
  return values.find((item) => item.request_date === reportDate) || null;
}

function genericRelativeIndustryContent(fund, holdingHistory, level, reportDate = null) {
  const fundPeriod = reportDate ? holdingHistory?.full?.find((item) => item.report_date === reportDate) : holdingHistory?.full?.at(-1);
  const latestBenchmark = genericIndexSnapshot(fund);
  const benchmark = genericIndexIndustrySnapshot(fund, fundPeriod?.report_date)
    || (latestBenchmark?.request_date === fundPeriod?.report_date ? latestBenchmark : null);
  if (!fundPeriod || !benchmark) return '<p class="empty-copy">该跟踪指数当前没有可用成分权重快照。</p>';
  const fundWeights = fundPeriod.weights?.[level] || {};
  const benchmarkWeights = benchmark.industry_weights?.[level] || {};
  const labels = new Set([...Object.keys(fundWeights), ...Object.keys(benchmarkWeights)]);
  const rows = [...labels].map((label) => ({ label, fund: Number(fundWeights[label] || 0), benchmark: Number(benchmarkWeights[label] || 0) }))
    .map((item) => ({ ...item, active: item.fund - item.benchmark }))
    .sort((left, right) => Math.abs(right.active) - Math.abs(left.active))
    .map((item) => [escapeHTML(item.label), pct(item.fund, 2), pct(item.benchmark, 2), `<strong class="${item.active < 0 ? "value-negative" : "value-positive"}">${pct(item.active, 2, true)}</strong>`]);
  return `<div class="subpanel-heading"><div><h3>相对跟踪指数行业偏离</h3><span>基金 ${escapeHTML(fundPeriod.report_date)} · 指数请求 ${escapeHTML(benchmark.request_date)} / 实际 ${escapeHTML(benchmark.trade_date)}</span></div></div>${renderTable(["行业/板块", "基金权重", "基准权重", "主动偏离"], rows, "industry-change-table")}`;
}

function genericRelativeHoldingsContent(fund, holdingHistory) {
  const fundPeriod = holdingHistory?.full?.at(-1);
  const benchmark = genericIndexSnapshot(fund);
  if (!fundPeriod || !benchmark) return "";
  const fundMap = new Map(fundPeriod.holdings.map((item) => [item.code, item]));
  const benchmarkMap = new Map((benchmark.constituents || []).map((item) => [item.code, item]));
  const codes = new Set([...fundMap.keys(), ...benchmarkMap.keys()]);
  const rows = [...codes].map((code) => {
    const holding = fundMap.get(code);
    const constituent = benchmarkMap.get(code);
    const fundWeight = Number(holding?.weight || 0);
    const benchmarkWeight = Number(constituent?.weight || 0);
    return { code, name: holding?.name || constituent?.name || code, fundWeight, benchmarkWeight, active: fundWeight - benchmarkWeight };
  }).sort((left, right) => Math.abs(right.active) - Math.abs(left.active)).slice(0, 30).map((item) => [
    `<strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.code)}</small>`,
    pct(item.fundWeight, 2), pct(item.benchmarkWeight, 2),
    `<strong class="${item.active < 0 ? "value-negative" : "value-positive"}">${pct(item.active, 2, true)}</strong>`,
  ]);
  return `<article class="subpanel"><div class="subpanel-heading"><div><h3>相对跟踪指数个股偏离</h3><span>按主动权重绝对值展示前30</span></div></div>${renderTable(["股票", "基金权重", "基准权重", "主动偏离"], rows, "holdings-table-wrap full-holdings-scroll")}<p class="method-note">仅使用与指数快照日期相同的最新半年报/年报完整持仓；季度前十大不用于全组合相对权重计算。</p></article>`;
}

function genericIndustryPanel(fund, holdingHistory) {
  const latest = [holdingHistory?.quarterly?.at(-1)?.report_date, holdingHistory?.full?.at(-1)?.report_date].filter(Boolean).sort().at(-1);
  if (fund.asset?.stock_weight === 0 || latest && latest < (fund.asset?.report_date || '')) {
    const reason = fund.asset?.stock_weight === 0 ? '本期无股票持仓，股票行业分析不适用。' : `无当期股票行业披露；历史最近股票披露为${latest}，不能代替${fund.asset.report_date}配置期。`;
    return `<div class="panel-intro"><h2>股票行业 · 不适用 / 无当期披露</h2><p>${escapeHTML(reason)}</p></div>${latest ? `<details class="subpanel"><summary>查看历史股票行业（最近${escapeHTML(latest)}）</summary>${renderIndustries({industry_history:holdingHistory})}</details>` : ''}`;
  }
  if (holdingHistory?.quarterly?.length || holdingHistory?.full?.length) {
    const relativeNote = fund.category === "index-enhanced"
      ? "基金侧近五年历史已生成；相对基准表按相同完整持仓报告期匹配指数成分行业权重，未缓存的历史报告期保留明确空值。"
      : "季度前十大与半年报/年报完整持仓分开，支持板块及中信一、二、三级行业切换。";
    return `${renderIndustries({ industry_history: holdingHistory })}<p class="method-note">${escapeHTML(relativeNote)}</p>`
      + (fund.category === "index-enhanced" ? `<div class="toolbar"><label>相对基准层级<select id="generic-relative-industry-level"><option value="sector">板块</option><option value="level1">中信一级</option><option value="level2">中信二级</option><option value="level3">中信三级</option></select></label><label>完整持仓报告期<select id="generic-relative-industry-period">${(holdingHistory.full || []).slice().reverse().map((period) => `<option value="${escapeHTML(period.report_date)}">${escapeHTML(period.report_date)}</option>`).join("")}</select></label></div><article id="generic-relative-industry-output" class="subpanel">${genericRelativeIndustryContent(fund, holdingHistory, "sector")}</article>` : "");
  }
  const classification = window.FUND_STOCK_CLASSIFICATION?.funds?.[fund.code];
  if (!classification?.holding_count) return genericPendingPanel(fund, "industries");
  return `
    <div class="panel-intro"><div><p class="eyebrow">INDUSTRY ANALYSIS</p><h2>板块与中信一、二、三级行业</h2></div><p>按最新半年报/年报完整持仓重建；季度前十大与同日其余完整持仓合并后再分类。</p></div>
    <div class="toolbar"><label>分类层级<select id="generic-industry-level"><option value="sector">板块</option><option value="level1">中信一级</option><option value="level2">中信二级</option><option value="level3">中信三级</option></select></label><label>权重排序<select id="generic-industry-sort"><option value="desc">从高到低</option><option value="asc">从低到高</option></select></label></div>
    <article id="generic-industry-output" class="subpanel">${genericIndustryContent(classification, "sector")}</article>
    <p class="method-note">A股按报告期时点行业成员表映射；港股与未映射持仓单列。A股一级行业映射覆盖率 ${pct(classification.ashare_level1_coverage, 1)}。</p>`;
}

function genericHoldingsPanel(fund, holdingHistory, heavyStockTrends) {
  if (holdingHistory?.quarterly?.length || holdingHistory?.full?.length) {
    const full = holdingHistory.full?.at(-1);
    const quarterly = holdingHistory.quarterly?.at(-1);
    const valuationPeriod = quarterly || full;
    const valuation = holdingValuation(valuationPeriod);
    return `
      <div class="panel-intro"><div><p class="eyebrow">HOLDING ANALYSIS</p><h2>${fund.category === "convertible-bond" ? "股票持仓与转债正股" : "持股分析"}</h2></div><p>近五年每一期真实披露可切换；季度仅表示前十大，半年报/年报使用完整股票持仓。</p></div>
      ${fund.category === "active-equity" ? renderHeavyStockTrendSection(heavyStockTrends) : ""}
      <div class="calibration-note"><strong>估值与盈利口径</strong><p>PE、ROE 取近 12 个月，PB 取最近一期净资产，均匹配报告期的 Choice 截面。<br>G 取报告期交易日已知的 A 股近 12 个月归母净利润同比增速。港股缺少同口径数据时显示「—」。</p></div>
      <article class="subpanel core-valuation-panel"><div class="subpanel-heading"><div><h3>最近可得重仓股估值与盈利能力</h3><span>${escapeHTML(valuation.reportDate || "—")} · ${valuation.valid}/${valuation.total}只PE有效</span></div></div><section class="research-metric-grid metric-six">${metric("加权PE(TTM)", num(valuation.weightedPe, 1))}${metric("调和PE(TTM)", num(valuation.harmonicPe, 1))}${metric("100倍封顶PE", num(valuation.cappedPe, 1))}${metric("PE中位数", num(valuation.medianPe, 1))}${metric("加权PB(MRQ)", num(valuation.weightedPb, 1))}${metric("加权ROE(TTM)", Number.isFinite(valuation.weightedRoe) ? `${num(valuation.weightedRoe, 1)}%` : "—")}</section><p class="method-note">算术加权PE容易受极高估值股票影响，同时提供调和PE和100倍封顶PE；加权指标按各自有效样本的披露持仓权重计算。</p>${holdingDividendGuide()}</article>
      <div id="holding-analysis-interactive">
        <div class="industry-analysis-toolbar holding-analysis-toolbar">
          <div class="industry-toggle-group" aria-label="持仓披露范围"><button class="active" data-holding-scope="quarterly">季度前十大</button><button data-holding-scope="full">完整持仓</button></div>
          <div class="industry-toggle-group" aria-label="行业层级"><button class="active" data-holding-dimension="sector">板块</button><button data-holding-dimension="level1">中信一级</button><button data-holding-dimension="level2">中信二级</button><button data-holding-dimension="level3">中信三级</button></div>
        </div>
        <article class="subpanel"><div class="subpanel-heading industry-period-control"><div><h3>披露持仓明细与特征</h3><span id="holding-scope-note"></span></div><label><span>报告期</span><select id="holding-period-select"></select></label></div><div id="holding-changes-output"></div><div id="holding-table-output"></div></article>
        <article class="subpanel chart-subpanel"><div class="subpanel-heading industry-trend-control"><div><h3>个股连续持仓矩阵</h3><span>连续展示历次披露权重；点击股票联动上方价格与净值</span></div></div><div id="holding-trajectory-output"></div></article>
      </div>
      ${fund.category === "index-enhanced" ? genericRelativeHoldingsContent(fund, holdingHistory) : ""}
      <p class="method-note">最新完整持仓：${escapeHTML(full?.report_date || "—")}，${full?.holding_count || 0}只；最新季度前十大：${escapeHTML(quarterly?.report_date || "—")}。季度空点只表示未列前十，不代表持仓为零。</p>`;
  }
  const classification = window.FUND_STOCK_CLASSIFICATION?.funds?.[fund.code];
  if (!classification?.top_holdings?.length) return genericPendingPanel(fund, "holdings");
  const rows = classification.top_holdings.map((holding, index) => [
    String(index + 1),
    `<strong>${escapeHTML(holding.name)}</strong><small>${escapeHTML(holding.code)}</small>`,
    pct(holding.weight, 2),
  ]);
  return `
    <div class="panel-intro"><div><p class="eyebrow">HOLDING ANALYSIS</p><h2>${fund.category === "convertible-bond" ? "股票持仓与转债正股" : "重仓股及持仓特征"}</h2></div><p>当前先展示最新完整持仓前二十；估值特征、报告期切换和连续轨迹将从分基金明细数据加载。</p></div>
    <article class="subpanel"><div class="subpanel-heading"><div><h3>最新完整持仓前二十</h3><span>${escapeHTML(classification.report_date)} · 共 ${classification.holding_count} 只披露股票</span></div></div>${renderTable(["序号", "股票", "占净值"], rows)}</article>`;
}

function genericMultiIndexAnalysis(fund, detail) {
  if (!["active-equity", "index-enhanced", "hybrid-bond", "convertible-bond"].includes(fund.category)) return null;
  const indexCodes = ["000300.SH", "000905.SH", "000906.SH", "399370.SZ", "399371.SZ"];
  const benchmarks = window.FUND_COMMON_BENCHMARKS?.benchmarks || {};
  const fundDaily = new Map();
  genericFundNavPoints(detail).forEach((point) => fundDaily.set(point.date, point));
  const indexDaily = new Map();
  const indexNames = {};
  indexCodes.forEach((code) => {
    const benchmark = benchmarks[code];
    if (!benchmark?.series?.length) return;
    const daily = new Map();
    benchmark.series.forEach(([date, value]) => {
      const number = Number(value);
      if (date && Number.isFinite(number) && number > 0) daily.set(date, { date, value: number });
    });
    if (daily.size >= 2) {
      indexDaily.set(code, daily);
      indexNames[code] = benchmark.name || code;
    }
  });
  const availableCodes = Object.keys(indexNames);
  if (fundDaily.size < 2 || !availableCodes.length) return null;
  const comparisonByIndex = {};
  availableCodes.forEach((code) => {
    const allDates = [...fundDaily.keys()].filter(date => indexDaily.get(code).has(date)).sort();
    if (allDates.length < 2) return;
    const cutoff = new Date(`${allDates.at(-1)}T00:00:00Z`); cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 5);
    const dates = allDates.filter(date => Date.parse(`${date}T00:00:00Z`) >= cutoff.getTime());
    if (dates.length < 2) return;
    const fundBase = Number(fundDaily.get(dates[0]).fund), indexBase = indexDaily.get(code).get(dates[0]).value;
    comparisonByIndex[code] = dates.map(date => ({ date, fund: Number(fundDaily.get(date).fund) / fundBase, [code]: indexDaily.get(code).get(date).value / indexBase }));
  });
  const defaultCode = comparisonByIndex['000906.SH'] ? '000906.SH' : Object.keys(comparisonByIndex)[0];
  return defaultCode ? { index_names: indexNames, comparison_by_index: comparisonByIndex, comparison_points: comparisonByIndex[defaultCode] } : null;
}

function researchManagerStart(fund, detail) {
  // Match current manager names before exposing a historical tenure boundary.
  const managers = detail?.research_metadata?.current_managers || [];
  const expected = [...(fund.manager || [])].sort().join('|');
  const actual = managers.map(item => item.name).sort().join('|');
  return expected && expected === actual ? currentManagerTenureStart(managers) : null;
}

function historicalSizeStyleFromHoldings(history, members, asOf) {
  const unavailable = (reason, report = null) => ({status:'unavailable', reason, report_date:report});
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value)) && new Date(value+'T00:00:00Z').toISOString().slice(0,10) === value;
  const periods = (history?.full || []).filter(p => validDate(p.report_date) && p.report_date <= asOf && validDate((p.available_at || p.announcement_date || '').slice(0,10)) && (p.available_at || p.announcement_date).slice(0,10) <= asOf)
    .slice().sort((a,b) => a.report_date.localeCompare(b.report_date) || (a.available_at || a.announcement_date).localeCompare(b.available_at || b.announcement_date));
  const latest = periods.at(-1);
  if (!latest) return unavailable('尚无已公告且已接入的完整股票持仓；季度前十大不作为完整组合。');
  const report = latest.report_date;
  if (!latest.holdings?.length) return unavailable('该期完整持仓未含可分类的股票记录。', report);
  if (members?.error) return unavailable('历史成分数据加载失败，可重新打开本页签重试。', report);
  if (members?.schema_version !== 'historical_size_style.v1') return unavailable('历史指数成分数据尚未接入。', report);
  const snapshot = members.snapshots.filter(x => validDate(x.date) && x.date <= report && (Date.parse(report)-Date.parse(x.date))/86400000 <= 7).slice().sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
  if (!snapshot) return unavailable(`缺少与${report}匹配的完整历史指数成分（仅使用报告日或之前7天内快照）。`, report);
  const buckets = ['沪深300','中证500','中证1000','其他A股','港股','未匹配'].map(name=>({name,count:0,weight:0}));
  const seen = new Set();
  for (const row of latest.holdings) {
    if (!row.code || seen.has(row.code) || !isFiniteValue(row.weight) || Number(row.weight) < 0) return unavailable('完整持仓存在重复代码或无效权重，需核对该期来源。', report);
    seen.add(row.code);
    const label = snapshot.labels[row.code];
    const bucket = row.code.endsWith('.HK') ? 4 : /^\d{6}\.(SH|SZ|BJ)$/.test(row.code) ? ([0,1,2].includes(label) ? label : 3) : 5;
    buckets[bucket].count += 1; buckets[bucket].weight += Number(row.weight);
  }
  buckets.forEach(row=>{row.weight=Number(row.weight.toFixed(6));});
  return {status:'ok',report_date:report,member_snapshot_date:snapshot.date,actual_dates:snapshot.actual_dates,buckets,
    availability_date:(latest.available_at || latest.announcement_date).slice(0,10),
    availability_basis:latest.available_at ? 'saved_available_at' : 'saved_announcement_or_conservative_boundary'};
}

function renderHistoricalSizeStyle(fund, detail, holdingHistory = null, members = null) {
  const now = new Date(), asOf = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const style = holdingHistory ? historicalSizeStyleFromHoldings(holdingHistory, members, asOf) : detail?.research_metadata?.size_index_style;
  if (!style?.buckets?.length) return `<article class="subpanel" data-research-capability="size-style"><h3>大小盘风格 · 历史指数成分归属</h3><p class="empty-copy">${escapeHTML(style?.reason || '暂无可得的历史指数成分归属数据。')}</p>${style?.report_date ? `<p class="method-note">完整持仓报告期 ${escapeHTML(style.report_date)}</p>` : ''}${members?.error ? '<button type="button" class="button" data-tab-data-retry>重试大小盘数据</button>' : ''}</article>`;
  const entries = style.buckets.filter(item => item.weight > 0).map(item => [item.name, item.weight]);
  const rows = style.buckets.map(item => [escapeHTML(item.name), `${item.count}只`, pct(item.weight, 1)]);
  const memberDate = style.member_snapshot_date ? ` · 历史成分快照 ${escapeHTML(style.member_snapshot_date)}` : '';
  return `<article class="subpanel" data-research-capability="size-style"><div class="subpanel-heading"><h3>大小盘风格</h3><span>${escapeHTML(style.report_date)}完整持仓${memberDate}</span></div><div class="two-column two-column-wide"><div>${renderBarList(entries, Math.max(...entries.map(item => item[1]), 0.01))}</div><div>${renderTable(['归属', '持股数', '占基金净值'], rows)}</div></div><p class="method-note">沪深300、中证500和中证1000分别作为大盘、中盘和小盘代理；港股与其他A股单列。持仓日期与成分快照日期分别标注，未用当前成分回填历史。</p></article>`;
}

function loadHistoricalSizeStyle() {
  const read = () => {
    const value = window.FUND_HISTORICAL_SIZE_STYLE;
    if (value?.schema_version !== 'historical_size_style.v1' || !Array.isArray(value.snapshots) || !value.snapshots.every(x => x && typeof x.date === 'string' && x.labels && typeof x.labels === 'object' && !Array.isArray(x.labels))) throw Error('历史大小盘成分尚未同步就绪');
    return value;
  };
  if (window.FUND_HISTORICAL_SIZE_STYLE) return Promise.resolve(read());
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/historical_size_index_style.js?v=${DASHBOARD_DATA_VERSION}`, '历史大小盘成分', read);
}

function holdingTransitionRows(holdingHistory) {
  const periods = FundResearch.uniquePeriods(holdingHistory?.quarterly || []);
  return periods.slice(1).map((period, index) => {
    const previous = periods[index];
    if (previous.report_date >= period.report_date) return null;
    const left = new Map((previous.holdings || []).map(item => [item.code, item]));
    const right = new Map((period.holdings || []).map(item => [item.code, item]));
    const codes = [...new Set([...left.keys(), ...right.keys()])];
    const common = [...left.keys()].filter(code => right.has(code));
    const entered = [...right.values()].filter(item => !left.has(item.code));
    const exited = [...left.values()].filter(item => !right.has(item.code));
    const weightChange = codes.reduce((sum, code) => sum + Math.abs((right.get(code)?.weight || 0) - (left.get(code)?.weight || 0)), 0) / 2;
    const labels = list => escapeHTML(list.map(item => `${item.name} ${item.code}`).join('、') || '—');
    return [escapeHTML(`${previous.report_date} → ${period.report_date}`), pct(codes.length ? common.length / codes.length : null, 1), `${common.length}只`, labels(entered), labels(exited), pct(weightChange, 1)];
  }).filter(Boolean).reverse();
}

function genericRebalancingPanel(fund, detail, holdingHistory, multiIndexAnalysis, sizeMembers = null) {
  const assetHistory = displayAssetHistory(detail?.asset_history || []).map((item) => ({
    report_date: item.date,
    stock_to_nav: item.stock,
    cash_to_nav: item.cash,
  }));
  const transitions = (holdingHistory?.quarterly || []).slice(-20).reverse().map((period) => [
    escapeHTML(period.report_date),
    `${period.holding_count || period.holdings?.length || 0}只`,
    pct(period.total_weight ?? period.holdings?.reduce((sum, item) => sum + Number(item.weight || 0), 0), 1),
    disclosedNameSummary(period.entered),
    disclosedNameSummary(period.exited),
  ]);
  const quarterly = holdingHistory?.quarterly || [];
  const concentrationHistory = quarterly.map((period) => ({ report_date: period.report_date, top10_concentration: holdingConcentration(period).top10 }));
  const stability = quarterly.slice(1).map((period, index) => {
    const previous = quarterly[index];
    const left = new Set((previous.holdings || []).map((item) => item.code));
    const right = new Set((period.holdings || []).map((item) => item.code));
    const common = [...left].filter((code) => right.has(code)).length;
    const union = new Set([...left, ...right]).size;
    const weightChange = [...new Set([...left, ...right])].reduce((sum, code) => {
      const oldWeight = Number(previous.holdings?.find((item) => item.code === code)?.weight || 0);
      const newWeight = Number(period.holdings?.find((item) => item.code === code)?.weight || 0);
      return sum + Math.abs(newWeight - oldWeight);
    }, 0) / 2;
    return { from: previous.report_date, to: period.report_date, jaccard: union ? common / union : null, common, weightChange };
  });
  const averageJaccard = stability.length ? stability.reduce((sum, item) => sum + item.jaccard, 0) / stability.length : null;
  const latestStability = stability.at(-1);
  return `
    <div class="panel-intro"><div><p class="eyebrow">REBALANCING TRACKING</p><h2>调仓跟踪</h2></div><p>用资产仓位和季度前十大名单变化观察组合调整；披露变化不等同于真实交易。</p></div>
    ${multiIndexAnalysis?.comparison_points?.length ? `<article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>净值与市场/风格指数跟踪</h3><span>近5年日频有效观察 · 可切换对比指数</span></div></div>${renderMultiIndexChart(multiIndexAnalysis, fund.name)}</article>` : ""}
    <article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>股票与现金仓位监控</h3><span>报告期披露</span></div></div>${assetHistory.length ? renderMiniLineChart(assetHistory, [{ key: "stock_to_nav", label: "股票仓位", color: "#0b7774", width: 3 }, { key: "cash_to_nav", label: "现金仓位", color: "#c5913d", width: 2.5 }], "股票与现金仓位变化") : '<p class="empty-copy">暂无资产配置历史。</p>'}</article>
    ${fund.category === "active-equity" ? `<div class="research-grid two-column-grid"><article class="subpanel chart-subpanel"><div class="subpanel-heading"><div><h3>季度前十大集中度</h3><span>占基金净值</span></div></div>${concentrationHistory.length ? renderMiniLineChart(concentrationHistory, [{ key: "top10_concentration", label: "前十大集中度", color: "#0b7774", width: 3 }], "季度前十大集中度变化") : '<p class="empty-copy">暂无集中度历史。</p>'}</article><article class="subpanel holding-stability-panel"><div class="subpanel-heading"><div><h3>核心持仓稳定性</h3><span>前十大名单重合与披露权重变化</span></div></div><section class="research-metric-grid metric-three holding-stability-metrics">${metric("前十大名单重合度（历史平均）", pct(averageJaccard, 1))}${metric("前十大名单重合度（最近两期）", pct(latestStability?.jaccard, 1), latestStability ? `${latestStability.common}只共同持有` : "")}${metric("最近两期前十大权重变动幅度", pct(latestStability?.weightChange, 1))}</section><p class="method-note">披露权重变化同时受交易和股价涨跌影响，不等于真实换手率。</p></article></div><article class="subpanel"><div class="subpanel-heading"><div><h3>成长价值风格</h3><span>基金月度收益与成长/价值指数相关性</span></div></div><div id="generic-style-correlation-output">${genericStyleCorrelationContent(fund)}</div></article>` : ""}
    ${renderHistoricalSizeStyle(fund, detail, holdingHistory, sizeMembers)}
    <article class="subpanel"><div class="subpanel-heading"><div><h3>季度前十大名单变化</h3><span>近二十个披露期；各期与上一可得季报前十大比较，不代表实际买卖</span></div></div>${transitions.length ? renderTable(["报告期", "披露数", "合计权重", "新进前十", "退出前十"], transitions, "", 8) : '<p class="empty-copy">暂无可比持仓历史。</p>'}</article>
    <article class="subpanel" data-deep-capability="quarter-transitions"><div class="subpanel-heading"><h3>逐期调仓轨迹 · 全部名单与权重变化</h3><span>季度前十大分别比较，不混入同日完整持仓</span></div>${renderTable(['区间', '两期股票名单重合度', '共同持有', '新出现名称 / 代码', '未列前十名称 / 代码', '披露权重变化'], holdingTransitionRows(holdingHistory), "", 8)}<p class="method-note">保留每个可比区间的完整名单，不只截取前五只；未列前十不等于卖出，权重变化不等于成交或真实换手率。</p></article>
    <p class="method-note">净值及宽基对比可在“业绩表现”查看；未进入历史指数成分的数据不推断大小盘归属。</p>`;
}

function genericStyleCorrelationContent(fund) {
  const correlation = window.FUND_CORRELATION_METRICS?.funds?.[fund.code];
  if (!correlation) return '<p class="empty-copy">打开“调仓跟踪”后自动加载风格相关性。</p>';
  const styleRows = ["399370.SZ", "399371.SZ"].map((code) => {
    const find = (key) => correlation?.windows?.[key]?.indices?.find((item) => item.code === code);
    const item = find("5y") || find("3y") || find("1y") || correlation?.indices?.find((value) => value.code === code);
    return item ? [escapeHTML(item.name), num(find("1y")?.correlation, 3), num(find("3y")?.correlation, 3), num(find("5y")?.correlation ?? (correlation.windows ? null : item.correlation), 3)] : null;
  }).filter(Boolean);
  return styleRows.length
    ? renderTable(["风格指数", "近1年", "近3年", "近5年"], styleRows)
    : '<p class="empty-copy">风格指数共同样本不足。</p>';
}

function pairedCorrelationValue(item, daily = false) {
  const n = item.observations;
  const sample = Number.isInteger(n) && n > 0
    ? `<span class="rv-sample-count">${n} ${daily ? "日" : "个月"}</span>` : "";
  const span = item.first && item.last
    ? `<small class="rv-pair-dates"><span>${escapeHTML(item.first)}</span> <wbr><span>至 ${escapeHTML(item.last)}</span></small>` : "";
  return `<span class="rv-pair-value"><strong>${num(item.correlation, 3)}</strong> ${sample}</span>${span}`;
}

function genericCorrelationSide(fund, data, key, type) {
  const windowData = data?.windows?.[key] || {};
  const source = windowData[type] || (key === "5y" ? data?.[type] : []) || [];
  const daily = windowData.frequency === "daily_return" || ["1m","3m","6m","ytd"].includes(key);
  const minimum = windowData.minimum ?? ({"1m":12,"3m":35,"6m":70,ytd:30,"1y":8,"3y":18,"5y":24})[key];
  const note = `<p class="rv-corr-note">${daily ? "日收益" : "月收益"} · 至少 ${minimum} 个共同${daily ? "观察日" : "月份"}${!daily && data?.as_of ? ` · 当月截至 ${escapeHTML(data.as_of)}` : ""}</p>`;
  const missing = `<p class="empty-copy">${source.length && type === "peers" ? "榜内暂无仍在当前基金池的同类产品。" : "共同样本不足，或收益无波动。可切换时间窗口。"}</p>`;
  if (type === "peers") {
    const rows = source.filter(item => FundLifecycle.currentCompareEligible(item.code)).map((item) => [
      `<a href="${escapeHTML(detailRoute(item.code))}"><strong>${escapeHTML(item.name)}</strong></a><small class="rv-peer-meta">${escapeHTML(item.code)} · ${escapeHTML((item.manager || []).join("、") || item.fund_company || "未披露经理")}</small>`,
      `${pairedCorrelationValue(item,daily)}${fund.category === "active-equity" ? `<button type="button" class="profile-pair-button" data-peer-compare="${escapeHTML(item.code)}" data-compare-range="${escapeHTML(key)}" aria-pressed="false">画像与净值对比</button>` : ""}`,
    ]);
    return note + (rows.length ? renderTable(["基金 / 经理", "相关系数 / 共同样本"], rows, "pure-bond-correlation-table rv-pairs") : missing);
  }
  const groupOrder = fund.category === "pure-bond" ? ["bond"]
    : fund.category === "hybrid-bond" ? ["bond","broad_style","industry"] : ["broad_style","industry","bond"];
  const labels = {bond:"债券财富指数", broad_style:"宽基与风格指数", industry:"Choice 东财一级行业指数"};
  const groups = new Map();
  for (const row of source) {
    const group = row.group || (fund.category === "pure-bond" ? "bond" : "broad_style");
    if (!groups.has(group)) groups.set(group,[]);
    groups.get(group).push(row);
  }
  const sections = groupOrder.filter(group => groups.has(group)).map(group => {
    const rows = groups.get(group).map(item => [
      `<strong>${escapeHTML(item.name)}</strong><small class="rv-peer-meta">${escapeHTML(item.code)} · ${group === "bond" ? "财富" : "价格"}</small>`,
      pairedCorrelationValue(item,daily),
    ]);
    return `<section class="correlation-index-group"><h4>${labels[group]}</h4>${renderTable(["指数 / 口径", "相关系数 / 共同样本"], rows, "pure-bond-correlation-table rv-pairs")}</section>`;
  });
  return note + (sections.join("") || missing);
}

async function loadCorrelationPanelData(fund) {
  // 两类相似性独立加载；其中一个数据源失败，不隐藏另一个结果。
  const results = await Promise.allSettled([
    loadCorrelationMetrics(fund.code),
    fund.category === "active-equity" ? loadProfileDetails(fund.code) : Promise.resolve(),
  ]);
  return {
    correlation: results[0].status === "rejected" ? results[0].reason.message : "",
    profile: results[1].status === "rejected" ? results[1].reason.message : "",
  };
}

function correlationScopeBar(kind, first, second) {
  return `<div class="rv-scope" data-corr-kind="${kind}">
    <div class="rv-scope-actions" role="group" aria-label="相关性比较范围">
      <button type="button" data-corr-scope="first" aria-pressed="true">${escapeHTML(first)}</button>
      <button type="button" data-corr-scope="second" aria-pressed="false">${escapeHTML(second)}</button>
    </div>
    <span data-corr-scope-note></span>
  </div>`;
}

function correlationParameter(key, value) {
  const url = new URL(location.href);
  if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);
  history.replaceState(history.state,"",url);
}

function bindCorrelationScope(host, fund, load) {
  const bar = host.querySelector('[data-corr-kind]');
  if (!bar || bar.dataset.bound) return;
  bar.dataset.bound = "true";
  const equity = bar.dataset.corrKind === "equity";
  const first = host.querySelector('[data-corr-view="first"]');
  const second = host.querySelector('[data-corr-view="second"]');
  const params = new URLSearchParams(location.search);
  const choice = params.get("corrScope");
  const initial = equity ? (choice === "profile" || (!choice && params.has("compare"))) : choice === "cohort";
  const show = (alternate, persist, paired = false) => {
    first.hidden = alternate;
    second.hidden = !alternate;
    bar.querySelectorAll("[data-corr-scope]").forEach(button => {
      button.setAttribute("aria-pressed", String((button.dataset.corrScope === "second") === alternate));
    });
    const guidance = equity
      ? ["按相关系数降序排列，可独立选择时段", "比较披露持仓、股票风格和投资行为"]
      : ["九个日频窗口 · 基金日收益按 ±10% 截尾", "按实际共同样本计算，收益不截尾"];
    bar.querySelector("[data-corr-scope-note]").textContent = guidance[Number(alternate)];
    if (persist) correlationParameter("corrScope",equity ? (alternate ? "profile" : "returns") : (alternate ? "cohort" : "pool"));
    if (alternate && load) void load();
    if (alternate && equity && persist && !paired && !second.querySelector("[data-pair-request]")) {
      updateProfilePair(fund);
    }
    if (alternate && equity) requestAnimationFrame(()=>bindMiniLineCharts());
  };
  bar.addEventListener("click",event=>{
    const button=event.target.closest("[data-corr-scope]");
    if (button) show(button.dataset.corrScope === "second",true);
  });
  if(equity) first.addEventListener("click",event=>{
    if(event.target.closest('[data-peer-compare]')) show(true,true,true);
  });
  show(initial,false);
}

function bindCorrelationJump(host, a, b) {
  const left=host.querySelector(a),right=host.querySelector(b);
  if(!left || !right)return;
  for(const [start, other, text] of [[left,right,"看指数榜 ↓"],[right,left,"回基金榜 ↑"]]){
    const panel=start.closest(".subpanel");
    const line=panel?.querySelector(".rv-corr-head, .subpanel-heading");
    if(!line || line.querySelector(".rv-corr-jump"))continue;
    const button=document.createElement("button");
    button.className="rv-corr-jump";button.type="button";button.textContent=text;
    button.setAttribute("aria-controls",other.id);
    button.addEventListener("click",()=>{
      other.closest(".subpanel")?.scrollIntoView({block:"start"});
      other.focus({preventScroll:true});
    });
    line.querySelector('h3')?.after(button);
  }
}

function bindPooledWindows(host) {
  bindCorrelationJump(host,"#corrWin","#indexCorrWin");
  for(const [selector,key] of [["#corrWin, [data-bc-window]","poolWindow"],["#indexCorrWin","poolIndexWindow"]]){
    const menu=host.querySelector(selector);
    if(!menu)continue;
    const initial=new URLSearchParams(location.search).get(key);
    if(initial && [...menu.options].some(item=>item.value===initial)){
      menu.value=initial;
      menu.dispatchEvent(new Event("change",{bubbles:true}));
    }
    menu.addEventListener("change",()=>correlationParameter(key,menu.value));
  }
}


function mountBondCorrelation(host, fund) {
  const pure=fund.category==="pure-bond";
  const hybrid=fund.category==="hybrid-bond";
  const cohort=({"primary_bond":"一级债基","secondary_bond":"二级债基",
                 "pure_bond_short":"短期纯债","pure_bond_long":"中长期纯债"})[fund.internal_category]
               || (fund.subtype && (pure || hybrid) ? fund.subtype : "转债基金");
  const initial=pure?"全市场基金":hybrid?"混合债基全池":"转债基金日收益";
  const box=document.createElement('div');
  box.dataset.bondCorrelation="true";
  const pooled=document.createElement('div'),other=document.createElement('div');
  pooled.dataset.corrView="first";other.dataset.corrView="second";other.hidden=true;
  pooled.append(...Array.from(host.childNodes));
  box.innerHTML=correlationScopeBar("bond",initial,cohort+"与指数");
  box.append(pooled,other);host.append(box);
  let ready=false,busy=false;
  const fetch=async()=>{
    if(ready||busy)return;
    busy=true;
    other.innerHTML='<p role="status" class="method-note">正在读取同类产品与代表指数…</p>';
    try {
      const errors=await loadCorrelationPanelData(fund);
      if (!other.isConnected) return;
      if(errors.correlation)throw new Error(errors.correlation);
      other.innerHTML=genericCorrelationPanel(fund,errors);
      bindGenericCorrelation(fund);
      ready=true;
    }catch(error){
      other.innerHTML=`<p role="alert" class="method-note">暂时无法读取同类相关性。${escapeHTML(error.message)}</p><button class="button" type="button" data-corr-retry>重试</button>`;
      other.querySelector('[data-corr-retry]').addEventListener('click',fetch);
    }finally{busy=false;}
  };
  bindPooledWindows(pooled);
  bindCorrelationScope(box,fund,fetch);
}


function genericCorrelationPanel(fund, errors = {}) {
  const data = window.FUND_CORRELATION_METRICS?.funds?.[fund.code];
  const profilePeers = fund.category === "active-equity" ? renderProfilePeers(window.FUND_PROFILE_DETAILS?.[fund.code], errors.profile ? `${errors.profile}；可切换到基金画像页重试。` : "") + (!window.FUND_PROFILE_DETAILS?.[fund.code] || (!window.FUND_PROFILE_DETAILS[fund.code].windows && window.FUND_PROFILE_DETAILS[fund.code].status !== "available") ? profilePairShell(fund) : "") : "";
  const returns = correlationTables(fund,data,errors);
  if (fund.category !== "active-equity") return returns;
  return `<div data-correlation-views>${correlationScopeBar("equity","净值相关性","画像与净值对比")}
      <div data-corr-view="first">${returns}</div>
      <div data-corr-view="second" hidden>${profilePeers}</div></div>`;
}

function correlationTables(fund, data, errors) {
  const hasCorrelations = data?.peers?.length || data?.indices?.length || Object.values(data?.windows || {}).some(item => item.peers?.length || item.indices?.length);
  if (!hasCorrelations) return (errors.correlation ? genericCorrelationLoadingPanel(`${errors.correlation}。刷新页面可重试，披露画像仍可单独查看。`) : genericPendingPanel(fund, "correlation"));
  if (["pure-bond", "active-equity", "hybrid-bond"].includes(fund.category) && data.windows && Object.keys(data.windows).length) {
    const windowLabels = { "1m": "近1月", "3m": "近3月", "6m": "近6月", ytd: "今年以来", "1y": "近1年", "3y": "近3年", "5y": "近5年" };
    const available = Object.keys(windowLabels).filter(key => data.windows[key]);
    const selected = available.includes("ytd") ? "ytd" : available.includes("3y") ? "3y" : available.includes("5y") ? "5y" : available[0];
    const options = available.map((key) => `<option value="${key}"${key === selected ? " selected" : ""}>${windowLabels[key]}</option>`).join("");
    return `
      <h2 class="sr-only">同类基金与代表指数相关性</h2>
      <div class="research-grid two-column-grid pure-bond-correlation-grid">
        <article class="subpanel">
          <div class="rv-corr-head"><h3>同类基金</h3><label class="correlation-window-select"><span class="sr-only">其他基金相关性窗口</span><select id="generic-peer-correlation-window">${options}</select></label></div>
          <div id="generic-peer-correlation-output">${genericCorrelationSide(fund, data, selected, "peers")}</div>
        </article>
        <article class="subpanel">
          <div class="rv-corr-head"><h3>代表指数</h3><label class="correlation-window-select"><span class="sr-only">其他指数相关性窗口</span><select id="generic-index-correlation-window">${options}</select></label></div>
          <div id="generic-index-correlation-output">${genericCorrelationSide(fund, data, selected, "indices")}</div>
        </article>
      </div>
      <div class="calibration-note"><strong>如何读这两栏</strong><p>基金栏看谁与这只基金涨跌同步，指数栏看它更接近哪类市场。若两行覆盖的起止时间差别很大，先切换到共同覆盖更完整的时段，再比较排名。</p></div>
      <p class="method-note">相关性描述历史共同波动，不代表持仓相似度、因果关系或未来表现。按两条序列都有收益的日期计算皮尔逊相关系数。日收益使用相邻沪市交易日的净值或收盘价，缺失不补。近 1、3、5 年分别最多使用 12、36、60 个月，含尚未结束的当月。行业相关性采用Choice东财一级行业价格指数，持仓行业分析仍采用中信行业分类，两套分类不可直接逐项等同。</p>`;
  }
  const peerRows = (data.peers || []).filter(item => FundLifecycle.currentCompareEligible(item.code)).map((item) => [
    `<a href="${escapeHTML(detailRoute(item.code))}"><strong>${escapeHTML(item.name)}</strong></a><small>${escapeHTML(item.code)}</small>`,
    pairedCorrelationValue(item),
  ]);
  const indexRows = (data.indices || []).map((item) => [
    `<strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.code)}</small>`,
    pairedCorrelationValue(item),
  ]);
  return `
    
    <div class="panel-intro"><div><p class="eyebrow">CORRELATION</p><h2>同类基金与代表指数相关性</h2></div><p>基于近五年月度复权净值收益，至少需要24个共同月份；同类基金按相关系数从高到低列示。</p></div>
    <div class="research-grid two-column-grid">
      <article class="subpanel"><div class="subpanel-heading"><div><h3>相关性最高的同类基金</h3><span>产品口径，A/C等份额已合并</span></div></div>${peerRows.length ? renderTable(["基金", "相关系数"], peerRows) : '<p class="empty-copy">共同样本不足。</p>'}</article>
      <article class="subpanel"><div class="subpanel-heading"><div><h3>代表指数相关性</h3><span>${fund.category === "active-equity" || fund.category === "index-enhanced" ? "宽基、大小盘与成长价值" : "债券财富、权益宽基与行业指数"}</span></div></div>${indexRows.length ? renderTable(["指数", "相关系数"], indexRows) : '<p class="empty-copy">共同样本不足。</p>'}</article>
    </div>
    <p class="method-note">相关性描述历史共同波动，不代表持仓相似度、因果关系或未来表现。</p>`;
}

function genericCorrelationLoadingPanel(message = "切换到本页签后再加载全市场相关性数据，以缩短基金详情页首次打开时间。") {
  return `<div class="panel-intro"><div><p class="eyebrow">CORRELATION</p><h2>同类基金与代表指数相关性</h2></div><p>${escapeHTML(message)}</p></div><article class="subpanel"><p class="empty-copy" id="generic-correlation-load-state">等待按需加载。</p></article>`;
}

function loadCorrelationMetrics(code) {
  if (window.FUND_CORRELATION_METRICS?.funds?.[code]) return Promise.resolve(window.FUND_CORRELATION_METRICS);
  let hash = 2166136261;
  for (let index = 0; index < code.length; index += 1) {
    hash = Math.imul(hash ^ code.charCodeAt(index), 16777619) >>> 0;
  }
  const shardName = `shard-${String(hash % CORRELATION_SHARD_COUNT).padStart(3, "0")}`;
  if (correlationMetricsPromises.has(shardName)) return correlationMetricsPromises.get(shardName);
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/correlations/${shardName}.js?v=${DASHBOARD_DATA_VERSION}`, "相关性数据", () => {
    if (!window.FUND_CORRELATION_METRICS?.funds?.[code]) throw new Error("相关性数据脚本未生成有效内容");
    return window.FUND_CORRELATION_METRICS;
  }).catch((error) => {
    correlationMetricsPromises.delete(shardName);
    throw error;
  });
  correlationMetricsPromises.set(shardName, promise);
  return promise;
}

function bindLazyCorrelation(fund) {
  let loaded = false;
  let loading = false;
  return async (target) => {
    if (!["correlation", "rebalancing"].includes(target) || loading) return;
    if (loaded) return;
    loading = true;
    const correlationPanel = document.querySelector('[data-panel="correlation"]');
    const state = correlationPanel?.querySelector("#generic-correlation-load-state");
    if (state) state.textContent = "正在加载全市场相关性数据…";
    try {
      const errors = await loadCorrelationPanelData(fund);
      loaded = !errors.correlation && !errors.profile;
      if (correlationPanel) {
        correlationPanel.innerHTML = genericCorrelationPanel(fund, errors);
        bindGenericCorrelation(fund);
      }
      const styleOutput = document.querySelector("#generic-style-correlation-output");
      if (styleOutput) styleOutput.innerHTML = genericStyleCorrelationContent(fund);
    } catch (error) {
      if (correlationPanel) correlationPanel.innerHTML = genericCorrelationLoadingPanel(`${error.message}。再次切换该页签可重试。`);
    } finally {
      loading = false;
    }
  };
}

function bindGenericCorrelation(fund) {
  const views = document.querySelector('[data-correlation-views]');
  if (views) bindCorrelationScope(views,fund);
  bindCorrelationJump(document,"#generic-peer-correlation-window","#generic-index-correlation-window");
  bindProfilePairComparison(fund);
  if (!["pure-bond", "active-equity", "hybrid-bond"].includes(fund.category)) return;
  const data = window.FUND_CORRELATION_METRICS?.funds?.[fund.code];
  [["peer", "peers"], ["index", "indices"]].forEach(([id, type]) => {
    const select = document.querySelector(`#generic-${id}-correlation-window`);
    const output = document.querySelector(`#generic-${id}-correlation-output`);
    if (!select || !output || !data) return;
    const key = id === "peer" ? "peerWindow" : "indexWindow";
    const initial = new URLSearchParams(location.search).get(key);
    if (initial && [...select.options].some(item => item.value === initial)) {
      select.value=initial;
      output.innerHTML=genericCorrelationSide(fund,data,initial,type);
    }
    select.addEventListener("change", () => {
      output.innerHTML = genericCorrelationSide(fund, data, select.value, type);
      correlationParameter(key,select.value);
    });
  });
}

function bindGenericIndustry(fund) {
  const select = document.querySelector("#generic-industry-level");
  const direction = document.querySelector("#generic-industry-sort");
  const output = document.querySelector("#generic-industry-output");
  const classification = window.FUND_STOCK_CLASSIFICATION?.funds?.[fund.code];
  if (!select || !output || !classification) return;
  const render = () => { output.innerHTML = genericIndustryContent(classification, select.value, direction?.value || "desc"); };
  select.addEventListener("change", render);
  direction?.addEventListener("change", render);
}

function bindGenericRelativeIndustry(fund, holdingHistory) {
  const select = document.querySelector("#generic-relative-industry-level");
  const period = document.querySelector("#generic-relative-industry-period");
  const output = document.querySelector("#generic-relative-industry-output");
  if (!select || !output) return;
  const render = () => { output.innerHTML = genericRelativeIndustryContent(fund, holdingHistory, select.value, period?.value || null); };
  select.addEventListener("change", render);
  period?.addEventListener("change", render);
}

function genericPendingPanel(fund, id) {
  const copy = {
    industries: ["行业分析", "将使用股票持仓和报告期时点的中信一、二、三级行业成员表，季度前十大与半年报/年报完整持仓分开。"],
    holdings: [fund.category === "convertible-bond" ? "持股与转债分析" : "持股分析", fund.category === "convertible-bond" ? "需要同时展示重仓转债、转股溢价率、纯债溢价率、正股估值和正股行业。" : "将展示重仓股特征、报告期新进/退出和连续持仓轨迹。"],
    rebalancing: ["调仓跟踪", "将结合净值跟踪、股票仓位、大小盘与成长价值风格观察披露期之间的组合变化。"],
    correlation: ["相关性分析", "需要基金与同类基金、代表指数的对齐日收益序列，并设置最小共同样本数。"],
  };
  const [title, description] = copy[id] || ["研究模块", "数据正在生成。"];
  return `<div class="panel-intro"><div><p class="eyebrow">DATA PIPELINE</p><h2>${escapeHTML(title)}</h2></div><p>${escapeHTML(description)}</p></div><article class="subpanel"><p class="empty-copy">该基金已进入全量目录；模块级明细尚未生成时保留明确缺失状态，不使用示例数据替代。</p></article>`;
}

const MULTI_ASSET_ATTR_LABELS = { market: '市场基准', allocation: '资产配置', selection: '证券选择', residual: '其他差额' };
const multiAssetViewStates = new Map();
const ATTRIBUTION_COLORS = ['#927044','#5b8184','#b2745a','#aa9b75','#7d8791','#7e675c','#b29b91'];
function attributionViewState(data) {
  const key = data?.code || 'missing';
  if (!multiAssetViewStates.has(key)) multiAssetViewStates.set(key, { method:'holdings', period:data?.periods?.at(-1)?.start, financialPeriod:data?.financial_attribution?.periods?.at(-1)?.p, financialUnit:'amount', scale:'blend', frequency:'daily', window:'1y', stockPeriod:data?.stock_bf?.periods?.at(-1)?.start });
  return multiAssetViewStates.get(key);
}
function attributionNumber(value, digits=2, signed=false) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v=Number(Number(value).toFixed(digits));return `${signed && v>0?'+':''}${v.toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits})}`;
}
function attributionPP(value,digits=2) { return value==null?'—':attributionNumber(value*100,digits,true)+'个百分点'; }
function attributionStack(entries, format) {
  const valid=entries.filter(e=>e.value!=null && Number.isFinite(e.value)),pos=valid.filter(e=>e.value>0),neg=valid.filter(e=>e.value<0),max=Math.max(pos.reduce((a,e)=>a+e.value,0),-neg.reduce((a,e)=>a+e.value,0),1e-12);
  return `<div class="attribution-stack">${[[pos,'正向贡献'],[neg,'负向贡献']].map(([rows,label])=>`<div class="attribution-stack-row"><span>${label}</span><div class="attribution-stack-track">${rows.map(e=>`<span style="width:${Math.abs(e.value)/max*100}%;background:${e.color}" title="${escapeHTML(e.label+' '+format(e.value))}"></span>`).join('')}</div></div>`).join('')}<div class="attribution-legend">${valid.map(e=>`<span><i style="background:${e.color}"></i>${escapeHTML(e.label)} <b>${format(e.value)}</b></span>`).join('')}</div></div>`;
}
function multiAssetStockAttribution(data,state) {
  const bf=data?.stock_bf;const period=bf?.periods?.find(p=>p.start===state.stockPeriod)||bf?.periods?.at(-1);
  if(!period)return `<details class="subpanel"><summary>股票行业归因</summary><p class="empty-copy">${escapeHTML(data?.update_metadata?.stock_bf_pending_reason||'尚无可计算的完整股票持仓区间。')}</p></details>`;
  const details=(bf.details||[]).filter(r=>r.start===period.start).sort((a,b)=>Math.abs(b.allocation+b.selection)-Math.abs(a.allocation+a.selection));
  return `<details class="subpanel"><summary>股票行业归因 · ${escapeHTML(period.start)} → ${escapeHTML(period.end)}</summary><div class="toolbar"><label>完整持仓区间<select data-attribution-stock-period>${bf.periods.slice().reverse().map(r=>`<option value="${escapeHTML(r.start)}"${r.start===period.start?' selected':''}>${escapeHTML(r.start)} → ${escapeHTML(r.end)}</option>`).join('')}</select></label></div><section class="research-metric-grid metric-four">${metric('静态披露股票子组合估算收益',pct(period.portfolio_return,2,true))}${metric('中证800收益',pct(period.benchmark_return,2,true))}${metric('行业配置（百分点）',window.ResearchViews.pp(period.allocation))}${metric('选股含交互（百分点）',window.ResearchViews.pp(period.selection))}</section>${renderTable(['中信一级行业','基金权重','基准权重','持仓收益','基准收益','配置（百分点）','选股含交互（百分点）'],details.map(r=>[escapeHTML(r.industry),pct(r.portfolio_weight,2),pct(r.benchmark_weight,2),r.portfolio_weight>0?pct(r.portfolio_return,2,true):'—',r.benchmark_weight>0?pct(r.benchmark_return,2,true):'—',window.ResearchViews.pp(r.allocation),window.ResearchViews.pp(r.selection)]),'holdings-table-wrap')}<p class="method-note">静态披露A股子组合估算，并非基金实际净值收益 · 中证800行业基准 · 股票内部权重。${escapeHTML(data?.stock_bf?.pending_intervals?.map(r=>r.reason).join('；')||'')}</p></details>`;
}
function multiAssetAttributionPeriod(data,periodStart) {
  const period=(data?.periods||[]).find(r=>r.start===periodStart)||data?.periods?.at(-1);
  if(!period)return '<p class="empty-copy">尚无可对齐的完整季度区间。</p>';
  const partial=period.coverage_status && period.coverage_status!=='available';
  const entries=['market','allocation','selection','residual'].map((k,i)=>({label:k==='selection'?'已覆盖估算选择差额':MULTI_ASSET_ATTR_LABELS[k],value:period[k],color:ATTRIBUTION_COLORS[i]}));
  const scope=period.stock_scope==='full'?'完整股票持仓':period.stock_scope==='quarterly_top10'?'季报前十大':'未取得股票清单';
  const assets=(period.assets||[]).map(r=>[escapeHTML(r.asset),pct(r.portfolio_weight,2),pct(r.benchmark_weight,2),pct(r.benchmark_return,2,true),pct(r.portfolio_return,2,true),r.asset==='股票'?'静态披露子组合估算':r.asset==='纯债'?'券种指数代理':'指数代理',attributionNumber(r.benchmark_contribution==null?null:r.benchmark_contribution*100,2,true),attributionNumber(r.allocation==null?null:r.allocation*100,2,true),['转债','现金及其他'].includes(r.asset)?'未估计（指数代理）':r.portfolio_return==null?'未估计':attributionNumber(r.selection==null?null:r.selection*100,2,true)]);
  const bonds=(period.bond_categories||[]).filter(r=>r.weight!=null && r.weight>0).map(r=>[escapeHTML(r.category+(r.included_in_ordinary_bond===false?'（单列）':'')),pct(r.weight,2),pct(r.benchmark_return,2,true),attributionNumber(r.contribution==null?null:r.contribution*100,2,true)]);
  return `<div class="attribution-period-line"><strong>${escapeHTML(period.start)} → ${escapeHTML(period.end)}</strong><span>代表份额净值收益 ${pct(period.actual_return,2,true)}</span></div>${period.missing_inputs?.length?`<p class="attribution-gap">待补：${period.missing_inputs.map(escapeHTML).join('；')}</p>`:''}<section class="research-metric-grid metric-four">${entries.map(e=>metric(e.label+'（百分点）',attributionNumber(e.value==null?null:e.value*100,2,true))).join('')}</section>${attributionStack(entries,v=>attributionPP(v))}<details class="subpanel" open><summary>大类资产明细</summary>${assets.length?renderTable(['资产','实际权重','近8季基准权重','代理指数收益','子组合估算收益','计算性质','市场基准（百分点）','配置贡献（百分点）','选择贡献（百分点）'],assets,'holdings-table-wrap'):'<p class="empty-copy">该期资产仓位字段待补。</p>'}<p class="method-note">权重占净值，贡献为区间收益百分点；转债缺逐券收益时使用指数代理，选择收益未估计；原分解中的代理零不作为经理贡献。其他差额保留原值，含费用、期间交易及未覆盖部分。</p></details><div class="research-grid two-column-grid"><details class="subpanel" open><summary>债券类属贡献</summary>${bonds.length?renderTable(['券种','占净值','指数收益','代理贡献（百分点）'],bonds,'holdings-table-wrap'):'<p class="empty-copy">该期券种结构或指数收益待补。</p>'}<p class="method-note">${period.bond_category_basis?.includes('disjoint')?'按原报告独立券种；短融、中票从企业债大类中剔重。':'披露持债结构代理。'}类属覆盖 ${pct(period.pure_bond_proxy_coverage,1)}。${period.abs_contribution_separate_from_main?'ABS单列，保留在上方其他差额中。':''}</p></details><details class="subpanel"><summary>股票与来源口径</summary><p>${escapeHTML(scope)} · 可定价 ${period.stock_count??0}只 · 行情覆盖 ${pct(period.stock_return_coverage,1)}</p>${period.bond_category_sources?.length?`<p class="method-note">${escapeHTML(period.bond_category_basis?.includes('disjoint')?'原报告券种金额／同一产品净资产，交叉核对已有披露字段。':'披露持债明细及现有指数行情。')}</p>`:''}<p class="method-note">基准仓位使用当期及此前最多8个季度的有效披露中位数。</p></details></div>`;
}
const FINANCIAL_GROUP_LABELS={bond:'债券',stock:'股票',other_assets:'其他投资',cash_mgmt:'现金管理',other_income:'其他收入',expenses:'费用'};
const FINANCIAL_ITEM_LABELS={bond_coupon:'债券票息',bond_trade:'债券买卖',bond_float:'债券估值变动',stock_div:'股票分红',stock_trade:'股票买卖',stock_float:'股票估值变动',abs:'资产支持证券',metal:'贵金属',derivative:'衍生工具',fund:'基金投资',repo:'回购收入',cash:'存款利息',fx:'汇兑',other:'其他收入',expense:'费用',dividend_unsplit:'未拆分股利'};
function financialAttributionView(data,state) {
  const d=data?.financial_attribution,period=d?.periods?.find(r=>r.p===state.financialPeriod)||d?.periods?.at(-1);
  if(!period)return `<p class="empty-copy">${escapeHTML(d?.reason||'尚未取得可核验的年度或半年度利润表。')}</p>`;
  const rate=state.financialUnit==='return',scale=period.scales?.[state.scale],format=v=>v==null?'—':rate?(scale>0?attributionNumber(v/scale*100,3,true)+'个百分点':'—'):attributionNumber(v/10000,2,true)+'万元';
  const rows=Object.entries(FINANCIAL_GROUP_LABELS).map(([k,label],i)=>({label,value:period.groups?.[k],color:ATTRIBUTION_COLORS[i]}));
  const gap=period.accounting_gap,notes=[];if(period.source_checks?.some(r=>!r.passed))notes.push('接口与原报告存在金额差异；表内采用原报告，相关平均规模待核对。');if(d.refresh_pending_reason)notes.push(d.refresh_pending_reason);if(rate&&!(scale>0))notes.push(state.scale==='management'?period.fee_note:state.scale==='profit'?period.profit_note:[period.fee_note,period.profit_note].filter(Boolean).join('；'));
  return `<div class="attribution-period-line"><strong>${escapeHTML(period.d0)} → ${escapeHTML(period.d1)}</strong><span>产品合计 · 公告 ${escapeHTML(period.ann||'日期待补')}</span></div>${notes.filter(Boolean).length?`<p class="attribution-gap">${notes.filter(Boolean).map(escapeHTML).join('；')}</p>`:''}<div class="toolbar"><label>报告期<select data-financial-period>${d.periods.slice().reverse().map(r=>`<option value="${escapeHTML(r.p)}"${r.p===period.p?' selected':''}>${escapeHTML(r.p.replace('H1','年上半年').replace('H2','年下半年'))}</option>`).join('')}</select></label><label>单位<select data-financial-unit><option value="amount"${!rate?' selected':''}>金额（万元）</option><option value="return"${rate?' selected':''}>折算收益贡献</option></select></label><label>平均规模口径<select data-financial-scale>${[['blend','管理费与利润率均值'],['management','管理费反推'],['profit','加权利润率反推'],['quarter','季末规模均值']].map(([k,v])=>`<option value="${k}"${state.scale===k?' selected':''}>${v}</option>`).join('')}</select></label></div><section class="research-metric-grid metric-four">${metric('产品净利润',attributionNumber(period.net_profit==null?null:period.net_profit/10000,2,true)+'万元')}${metric('会计核对差额',attributionNumber(gap,2,true)+'元')}${metric('代表份额净值收益',pct(period.ret,2,true))}${metric('所选平均规模',scale>0?attributionNumber(scale/1e8,2)+'亿元':'待补')}</section>${rate&&!(scale>0)?'<p class="empty-copy">所选平均规模缺失；可切换金额查看已核验财报。</p>':attributionStack(rows,format)}${renderTable(['收入／费用','金额（万元）',...(rate?['折算贡献（百分点）']:[])],rows.map(r=>[r.label,attributionNumber(r.value==null?null:r.value/10000,2,true),...(rate?[scale>0?attributionNumber(r.value==null?null:r.value/scale*100,3,true):'—']:[])]),'holdings-table-wrap')}<details class="subpanel"><summary>查看逐项金额与原报告</summary>${renderTable(['项目','金额（万元）'],Object.entries(FINANCIAL_ITEM_LABELS).map(([k,v])=>[v,attributionNumber(period.amounts?.[k]==null?null:period.amounts[k]/10000,2,true)]),'holdings-table-wrap')}${period.pdf?.href?`<p><a href="${escapeHTML(period.pdf.href)}" target="_blank" rel="noopener">打开原报告</a></p>`:''}<p class="method-note">年度、中报为累计金额；下半年逐项用年报减中报。规模使用产品合计，净值收益使用 ${escapeHTML(d.representative_nav_code||data.code)}。${period.coverage_status==='partial'?'未拆分项目与会计差额保留。':''}</p></details>`;
}
const NAV_ATTRIBUTION_LABELS={level:'利率水平',slope:'曲线斜率',curve:'曲线凸度',credit:'信用利差',default:'违约利差',convert:'转债超额收益',equity:'权益超额收益'};
function navAttributionView(data,state) {
  const d=data?.nav_attribution,model=d?.models?.[state.frequency]?.[state.window];
  const controls=`<div class="toolbar"><label>频率<select data-nav-attribution-frequency><option value="daily"${state.frequency==='daily'?' selected':''}>日频</option><option value="weekly"${state.frequency==='weekly'?' selected':''}>周频</option></select></label><label>区间<select data-nav-attribution-window>${Object.entries(d?.meta?.windows||{ytd:'今年以来','1y':'近1年','2y':'近2年','3y':'近3年','5y':'近5年',all:'可得历史'}).map(([k,v])=>`<option value="${k}"${state.window===k?' selected':''}>${escapeHTML(v)}</option>`).join('')}</select></label></div>`;
  if(!model)return `${controls}<p class="empty-copy">${escapeHTML(d?.reason||'该窗口共同样本不足：日频至少60个、周频至少26个。')}</p>`;
  const pendingNote=d?.meta?.refresh_pending_reason?`<p class="attribution-gap">${escapeHTML(d.meta.refresh_pending_reason)}；当前使用 ${escapeHTML(d.meta.as_of)} 以前的共同样本。</p>`:'';
  const keys=Object.keys(NAV_ATTRIBUTION_LABELS),max=Math.max(...keys.map(k=>Math.abs(model.betas[k]||0)),1e-12),unit=model.annualized?'百分点／年':'百分点';
  const entries=keys.map((k,i)=>({label:NAV_ATTRIBUTION_LABELS[k],value:model.contrib[k],color:ATTRIBUTION_COLORS[i]}));entries.push({label:'截距',value:model.contrib.alpha,color:'#bda993'},{label:'拟合残差',value:model.contrib.resid,color:'#a4a3a0'});
  return `${controls}${pendingNote}<div class="attribution-period-line"><strong>${escapeHTML(model.start)} → ${escapeHTML(model.end)}</strong><span>净值 ${escapeHTML(d.nav_basis_code||data.code)} · 因子截至 ${escapeHTML(d.meta?.as_of||model.end)}</span></div><section class="research-metric-grid metric-four">${metric('共同样本',`${model.n}个`)}${metric('拟合优度R²',pct(model.r2,1))}${metric('净值端点收益',pct(model.interval_nav_cum,2,true))}${metric('截距贡献（'+unit+'）',attributionNumber(model.contrib.alpha==null?null:model.contrib.alpha*100,2,true))}</section>${attributionStack(entries,v=>attributionNumber(v==null?null:v*100,2,true)+unit)}<div class="attribution-beta-list">${keys.map((k,i)=>`<div><span>${NAV_ATTRIBUTION_LABELS[k]}</span><div>${model.betas[k]==null?'':`<i style="left:${model.betas[k]<0?50-Math.abs(model.betas[k])/max*48:50}%;width:${Math.abs(model.betas[k])/max*48}%;background:${ATTRIBUTION_COLORS[i]}"></i><b style="left:${50+model.betas[k]/max*48}%;background:${ATTRIBUTION_COLORS[i]}"></b>`}</div><strong>${attributionNumber(model.betas[k],3,true)}</strong></div>`).join('')}</div>${renderTable(['因子','β','收益贡献（'+unit+'）'],entries.map((e,i)=>[e.label,i<keys.length?attributionNumber(model.betas[keys[i]],3,true):'—',attributionNumber(e.value==null?null:e.value*100,3,true)]),'holdings-table-wrap')}<p class="method-note">贡献为线性收益分解，复利净值收益另列。${model.clipped_count?`日频收益按原方法裁剪至±10%，本窗口${model.clipped_count}个。`:''}</p><details class="subpanel"><summary>因子与样本口径</summary><p class="method-note">五个债券因子沿用固定久期与顺序正交化；转债、权益因子为各自指数减国债指数收益。日频60、周频26个共同样本起算。因子采用当前全样本正交口径。</p></details>`;
}
function multiAssetViewContent(data,state) {
  if(state.allowedMethods&&!state.allowedMethods.includes(state.method))state.method='nav';
  if(state.method==='financial')return financialAttributionView(data,state);
  if(state.method==='nav')return navAttributionView(data,state);
  return `<div class="toolbar"><label>季度区间<select id="multi-asset-attribution-period">${(data?.periods||[]).slice().reverse().map(r=>`<option value="${escapeHTML(r.start)}"${r.start===state.period?' selected':''}>${escapeHTML(r.start)} → ${escapeHTML(r.end)}</option>`).join('')}</select></label></div>${multiAssetAttributionPeriod(data,state.period)}${multiAssetStockAttribution(data,state)}`;
}
function genericMultiAssetAttributionPanel(data, navOnly = false) {
  const state=attributionViewState(data);
  state.allowedMethods=navOnly?['nav']:['holdings','financial','nav'];
  if(!state.allowedMethods.includes(state.method))state.method='nav';
  if(navOnly)return `<div id="multi-asset-attribution-workbench" class="multi-asset-attribution-workbench"><div class="panel-intro"><div><h2>业绩归因</h2></div><p>基于复权净值与七类市场因子的收益分解。</p></div><div id="multi-asset-attribution-output">${navAttributionView(data,state)}</div></div>`;
  return `<div id="multi-asset-attribution-workbench" class="multi-asset-attribution-workbench"><div class="panel-intro"><div><h2>业绩归因</h2></div><p>按披露持仓、财报金额和净值收益三个口径查看。</p></div><div class="attribution-view-tabs" role="tablist" aria-label="业绩归因口径">${[['holdings','持仓归因'],['financial','财报归因'],['nav','净值归因']].map(([k,v])=>`<button type="button" role="tab" data-attribution-view="${k}" aria-selected="${state.method===k}">${v}</button>`).join('')}</div><div id="multi-asset-attribution-output">${multiAssetViewContent(data,state)}</div></div>`;
}
function bindGenericMultiAssetAttribution(data) {
  const root=document.querySelector('#multi-asset-attribution-workbench');if(!root)return;const state=attributionViewState(data);
  const paint=()=>{root.querySelectorAll('[data-attribution-view]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.attributionView===state.method)));root.querySelector('#multi-asset-attribution-output').innerHTML=multiAssetViewContent(data,state);};
  root.addEventListener('click',event=>{const b=event.target.closest('[data-attribution-view]');if(b&&root.contains(b)&&(!state.allowedMethods||state.allowedMethods.includes(b.dataset.attributionView))){state.method=b.dataset.attributionView;paint();}});
  root.addEventListener('change',event=>{const t=event.target;if(t.id==='multi-asset-attribution-period')state.period=t.value;else if(t.matches('[data-financial-period]'))state.financialPeriod=t.value;else if(t.matches('[data-financial-unit]'))state.financialUnit=t.value;else if(t.matches('[data-financial-scale]'))state.scale=t.value;else if(t.matches('[data-nav-attribution-frequency]'))state.frequency=t.value;else if(t.matches('[data-nav-attribution-window]'))state.window=t.value;else if(t.matches('[data-attribution-stock-period]'))state.stockPeriod=t.value;else return;paint();if(t.matches('[data-attribution-stock-period]')){const control=root.querySelector('[data-attribution-stock-period]');if(control){control.closest('details').open=true;control.focus({preventScroll:true});}}});
}

function genericAttributionPanel(fund, brinson, multiAssetAttribution) {
  if (fund.category === "active-equity" && brinson) {
    return renderBrinsonAttribution(brinson);
  }
  if (fund.category === "active-equity") {
    return `<div class="panel-intro"><div><p class="eyebrow">BRINSON-FACHLER</p><h2>业绩归因</h2></div><p>该基金目前没有可连续计算的完整持仓区间。</p></div><article class="subpanel"><p class="empty-copy">通常是现任管理团队成立后尚未披露半年报/年报完整持仓，或对应A股持仓缺少可定价区间；不使用季度前十大替代完整持仓归因。</p></article>`;
  }
  if (fund.category === "index-enhanced") return "";
  return genericMultiAssetAttributionPanel(multiAssetAttribution, fund.category === "hybrid-bond");
}

const CAMPISI_LABELS = {
  level: "利率水平",
  slope: "曲线斜率",
  curve: "曲线凸度",
  credit: "信用利差",
  default: "违约利差",
  alpha: "主动管理Alpha",
};

const CAMPISI_FACTORS = ["level", "slope", "curve", "credit", "default"];

function campisiPercentileReading(percentile) {
  const value = Number(percentile);
  if (!Number.isFinite(value)) return "位置待计算";
  if (value >= 0.75) return "同类较高";
  if (value >= 0.60) return "偏高";
  if (value <= 0.25) return "同类较低";
  if (value <= 0.40) return "偏低";
  return "居中";
}

function genericCampisiProfile(campisi, key) {
  const value = campisi?.windows?.[key];
  if (!value) return '<p class="empty-copy">该窗口有效共同样本不足，暂不输出回归结果。</p>';
  const factorKeys = ["level", "slope", "curve", "credit", "default", "alpha"];
  const contributions = factorKeys.map((factor) => [factor, Number(value.contributions?.[factor])]).filter(([, contribution]) => Number.isFinite(contribution));
  const ranked = contributions.filter(([, contribution]) => Number.isFinite(contribution)).sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]));
  const leaders = ranked.slice(0, 2);
  const leaderCopy = leaders.map(([factor, contribution]) => `${CAMPISI_LABELS[factor]}（${contribution >= 0 ? "贡献" : "拖累"}${pct(Math.abs(contribution), 2)}）`).join("和");
  const leaderTotal = leaders.reduce((sum, [, contribution]) => sum + contribution, 0);
  return `
    <div class="campisi-profile-card">
      <span>基金画像自动总结</span>
      <strong>该基金本窗口主要收益变动来源是${escapeHTML(leaderCopy || "有效贡献不足")}，两项合计${pct(leaderTotal, 2, true)}；模型合计${pct(value.contributions?.total, 2, true)}。</strong>
      <small>基于 ${escapeHTML(value.start)}—${escapeHTML(value.end)} 的五因子日收益回归生成，随窗口和净值数据同步更新。</small>
    </div>`;
}

function renderCampisiWaterfall(value) {
  const factors = ["level", "slope", "curve", "credit", "default", "alpha"];
  const values = factors.map((factor) => Number(value.contributions?.[factor]) || 0);
  const width = 960;
  const height = 330;
  const margin = { top: 32, right: 28, bottom: 58, left: 58 };
  const innerWidth = width - margin.left - margin.right;
  const step = innerWidth / (factors.length + 1);
  const barWidth = Math.min(76, step * 0.58);
  let running = 0;
  const bars = values.map((amount, index) => {
    const start = running;
    running += amount;
    return { factor: factors[index], amount, start, end: running, total: false };
  });
  const modelTotal = Number(value.contributions?.total);
  const total = Number.isFinite(modelTotal) ? modelTotal : running;
  bars.push({ factor: "total", amount: total, start: 0, end: total, total: true });
  const extrema = [0, total, ...bars.flatMap((bar) => [bar.start, bar.end])];
  let min = Math.min(...extrema);
  let max = Math.max(...extrema);
  const padding = Math.max((max - min) * 0.16, 0.005);
  min -= padding;
  max += padding;
  const y = (number) => margin.top + (max - number) / Math.max(max - min, 0.0001) * (height - margin.top - margin.bottom);
  const x = (index) => margin.left + step * (index + 0.5);
  const tickCount = 5;
  const ticks = Array.from({ length: tickCount }, (_, index) => max - index * (max - min) / (tickCount - 1));
  const connectors = bars.slice(0, -2).map((bar, index) => `<line x1="${(x(index) + barWidth / 2).toFixed(1)}" y1="${y(bar.end).toFixed(1)}" x2="${(x(index + 1) - barWidth / 2).toFixed(1)}" y2="${y(bar.end).toFixed(1)}" class="campisi-waterfall-connector"/>`).join("");
  return `<div class="campisi-waterfall-wrap"><svg class="campisi-waterfall" viewBox="0 0 ${width} ${height}" role="img" aria-label="收益贡献瀑布图">
    ${ticks.map((tick) => `<line x1="${margin.left}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" class="chart-grid-line"/><text x="${margin.left - 10}" y="${y(tick) + 4}" text-anchor="end" class="chart-axis-label">${pct(tick, 1)}</text>`).join("")}
    ${connectors}
    ${bars.map((bar, index) => {
      const top = Math.min(y(bar.start), y(bar.end));
      const barHeight = Math.max(Math.abs(y(bar.start) - y(bar.end)), 2);
      const className = bar.total ? "total" : bar.amount >= 0 ? "positive" : "negative";
      const label = bar.total ? "合计" : CAMPISI_LABELS[bar.factor];
      return `<g><title>${escapeHTML(label)}：${pct(bar.amount, 2, true)}</title><rect x="${(x(index) - barWidth / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="3" class="campisi-waterfall-bar ${className}"/><text x="${x(index).toFixed(1)}" y="${Math.max(top - 8, 14).toFixed(1)}" text-anchor="middle" class="campisi-waterfall-value">${pct(bar.amount, 2, true)}</text><text x="${x(index).toFixed(1)}" y="${height - 24}" text-anchor="middle" class="chart-axis-label campisi-waterfall-label">${escapeHTML(label.replace("主动管理", ""))}</text></g>`;
    }).join("")}
  </svg></div>`;
}

function renderCampisiPeerPosition(campisi, value) {
  // Percentiles were built from the longest available fit, NOT the selected contribution window.
  value = FundResearch.peerWindow(campisi) || {};
  const percentiles = campisi.peer_percentiles || {};
  const quartiles = campisi.peer_quartiles || {};
  const available = CAMPISI_FACTORS.filter((factor) => isFiniteValue(percentiles[factor]));
  if (!available.length) return '<p class="empty-copy">同类横截面样本不足，暂不输出百分位定位。</p>';
  const summary = available.map((factor) => ({ factor, percentile: Number(percentiles[factor]) })).sort((left, right) => Math.abs(right.percentile - 0.5) - Math.abs(left.percentile - 0.5)).slice(0, 3).map(({ factor, percentile }) => `${CAMPISI_LABELS[factor]}${campisiPercentileReading(percentile)}（${Math.round(percentile * 100)}%）`).join("、");
  const rows = available.map((factor) => {
    const percentile = Math.max(0, Math.min(1, Number(percentiles[factor])));
    const quartile = quartiles[factor] || {};
    return `<div class="campisi-percentile-row">
      <div class="campisi-percentile-heading"><strong>${escapeHTML(CAMPISI_LABELS[factor])} β=${num(value.betas?.[factor], 4)}</strong><span>第${Math.round(percentile * 100)}百分位 · ${campisiPercentileReading(percentile)}</span></div>
      <div class="campisi-percentile-track"><i style="left:${(percentile * 100).toFixed(2)}%"></i><b class="p25"></b><b class="p50"></b><b class="p75"></b></div>
      <div class="campisi-percentile-labels"><span>P25 ${num(quartile.p25, 4)}</span><span>P50 ${num(quartile.p50, 4)}</span><span>P75 ${num(quartile.p75, 4)}</span></div>
    </div>`;
  }).join("");
  return `<div class="campisi-peer-summary"><strong>比较窗口 ${escapeHTML(value.start)} 至 ${escapeHTML(value.end)}：</strong>${escapeHTML(summary)}。百分位按β数值升序，无风险方向反转；不随上方收益贡献窗口切换，不表示统计显著或能力评级。</div>${rows}`;
}

function genericCampisiWindow(campisi, key) {
  const value = campisi?.windows?.[key];
  if (!value) return '<p class="empty-copy">该窗口有效共同样本不足，暂不输出回归结果。</p>';
  return `
    <article class="subpanel campisi-waterfall-panel"><div class="subpanel-heading"><div><h3>收益贡献分解</h3><span>${value.annualized ? "算术年化" : "本窗口实际累计"} · ${escapeHTML(value.start)}至${escapeHTML(value.end)}</span></div></div>${renderCampisiWaterfall(value)}<div class="research-metric-grid metric-four">${metric("模型合计", pct(value.contributions?.total, 2, true))}${metric("主动管理Alpha", pct(value.contributions?.alpha, 2, true))}${metric("拟合优度R²", num(value.r2, 3))}${metric("共同样本", `${value.n}日`)}</div></article>
    <article class="subpanel campisi-peer-panel"><div class="subpanel-heading"><div><h3>因子敏感度在同类中的位置</h3><span>按中长期/短期纯债内部分类 · 全历史β横截面</span></div></div>${renderCampisiPeerPosition(campisi, value)}<p class="method-note">圆点是本基金位置；P25、P50、P75来自同类基金β分布。百分位用于比较因子暴露强弱，不代表收益排名。</p></article>`;
}

function genericCampisiPanel(fund, campisi) {
  if (!campisi?.windows || !Object.keys(campisi.windows).length) {
    return `<div class="panel-intro"><div><p class="eyebrow">CAMPISI / RBA</p><h2>债券五因子归因</h2></div><p>该基金与五因子共同日收益样本不足120个，暂不输出不稳定结果。</p></div><article class="subpanel"><p class="empty-copy">等待基金积累足够净值历史。</p></article>`;
  }
  const labels = { ytd: "今年以来", "1y": "近1年", "3y": "近3年", "5y": "近5年", all: "可得历史" };
  const available = Object.keys(labels).filter((key) => campisi.windows[key]);
  const selected = available.includes("ytd") ? "ytd" : available[0];
  return `
    <div class="panel-intro"><div><p class="eyebrow">CAMPISI / RETURN-BASED ATTRIBUTION</p><h2>债券五因子收益归因</h2></div><p>用基金日复权净值收益回归正交化的利率水平、斜率、凸度、信用和违约五因子，拆分收益来源与主动管理Alpha。</p></div>
    <div class="toolbar"><label>归因窗口<select id="generic-campisi-window">${available.map((key) => `<option value="${key}"${key === selected ? " selected" : ""}>${labels[key]}</option>`).join("")}</select></label></div>
    <div id="generic-campisi-profile">${genericCampisiProfile(campisi, selected)}</div>
    <article class="subpanel campisi-glossary"><div class="subpanel-heading"><div><h3>五因子含义</h3><span>先看方向，再结合贡献和t值判断</span></div></div><div class="campisi-glossary-grid">
      <p><strong>利率水平</strong><span>收益率曲线平行移动，主要反映组合久期暴露。</span></p>
      <p><strong>曲线斜率</strong><span>长短端利率相对变化，反映陡峭化或平坦化配置。</span></p>
      <p><strong>曲线凸度</strong><span>中段相对两端变化，反映子弹型或哑铃型配置。</span></p>
      <p><strong>信用利差</strong><span>高等级信用债相对国债利差，反映信用配置暴露。</span></p>
      <p><strong>违约利差</strong><span>低等级相对高等级信用利差，反映更深信用下沉。</span></p>
    </div></article>
    <div id="generic-campisi-output">${genericCampisiWindow(campisi, selected)}</div>
    <p class="method-note">方法：日简单收益OLS；今年以来使用未年化累计贡献，其余窗口使用252/n算术年化，因此各分项可以线性相加。因子源覆盖2010-01-04至2026-07-29；这是基于净值的RBA，不等同于逐券交易归因。</p>`;
}

function bindGenericCampisi(campisi) {
  const select = document.querySelector("#generic-campisi-window");
  const profile = document.querySelector("#generic-campisi-profile");
  const output = document.querySelector("#generic-campisi-output");
  if (!select || !profile || !output) return;
  select.addEventListener("change", () => {
    profile.innerHTML = genericCampisiProfile(campisi, select.value);
    output.innerHTML = genericCampisiWindow(campisi, select.value);
  });
}

function genericDocumentsPanel(fund, fundDocuments) {
  const data = fundDocuments?.documents || [];
  const q = new URLSearchParams(window.location?.search || '');
  const filters={Type:q.get('docType') || '',Year:q.get('docYear') || '',Query:q.get('docQuery') || ''};
  const years=[...new Set(data.map(x=>documentYear(x)).filter(Boolean))].sort().reverse();
  return `<div class="panel-intro"><div><h2>公告与定期报告原文</h2><p>按基金主体合并份额；半年报同时匹配“中期报告”和“半年度报告”。</p></div></div><article class="subpanel" data-document-browser="${escapeHTML(fund.code)}"><div class="history-controls"><label>报告类型 <select data-document-filter="Type" aria-label="报告类型">${[['','全部定期报告'],['half','半年报 / 中期报告'],['annual','年度报告'],['quarter','季度报告']].map(([v,label])=>`<option value="${v}"${filters.Type===v?' selected':''}>${label}</option>`).join('')}</select></label><label>报告年度 <select data-document-filter="Year" aria-label="报告年度"><option value="">全部年度</option>${years.map(y=>`<option value="${y}"${filters.Year===y?' selected':''}>${y}</option>`).join('')}</select></label><label class="document-search">搜索 <input data-document-filter="Query" aria-label="搜索公告" placeholder="半年报、2025、报告关键词" value="${escapeHTML(filters.Query)}"></label></div><div data-document-results>${renderDocumentResults(data,filters)}</div><p class="method-note">检索已索引的公告标题，不是PDF全文搜索。索引可能不完整，不代表未披露；报告年度与公告日期不同。链接指向公开PDF，本地不复制正文；失效时请回基金管理人网站核验。</p></article>`;
}

function normalizeDocumentText(value) {
  const digits = {'零':'0','〇':'0','○':'0','一':'1','二':'2','三':'3','四':'4','五':'5','六':'6','七':'7','八':'8','九':'9'};
  return String(value || '').normalize('NFKC').replace(/\s/g,'').toLowerCase()
    .replace(/(?<![\d零〇○一二三四五六七八九])[\d零〇○一二三四五六七八九]{4}(?![\d零〇○一二三四五六七八九])/g, token => [...token].map(c => digits[c] ?? c).join(''))
    .replace(/中期报告|半年度报告|半年报/g,'半年报');
}

function documentType(item) {
  const title=normalizeDocumentText(item.title);
  return /半年报/.test(title)?'half':/年度报告|年报/.test(title)?'annual':/季度报告|季报/.test(title)?'quarter':'';
}

function documentYear(item) {
  const title=normalizeDocumentText(item.title);
  return title.match(/(?<![\d零〇○一二三四五六七八九])(?:19|20)\d{2}(?=年)/g)?.at(-1) || title.match(/(?<![\d零〇○一二三四五六七八九])(?:19|20)\d{2}(?=半年报|年度报告|年报|季度报告|季报)/)?.[0] || '';
}

function renderDocumentResults(documents, filters) {
  const query = normalizeDocumentText(filters.Query).replace(/^((?:19|20)\d{2}年?)?(?:中期|半年度|半年)$/, '$1半年报');
  const result=documents.filter(x=>(!filters.Type || documentType(x)===filters.Type) && (!filters.Year || documentYear(x)===filters.Year) && normalizeDocumentText(x.title+' '+x.publish_date).includes(query));
  return `<p class="method-note">找到 ${result.length} 份 · 本基金已索引 ${documents.length} 份</p>${result.length?renderTable(['公告日期','报告','原文'], result.map(item=>[escapeHTML(item.publish_date || '—'),escapeHTML(item.title),safeDocumentUrl(item.pdf_url)?`<a class="button button-secondary" href="${escapeHTML(safeDocumentUrl(item.pdf_url))}" target="_blank" rel="noopener noreferrer">查看PDF原文</a>`:'链接待核验']),'holdings-table-wrap',10):'<p class="empty-copy">当前索引没有匹配结果。可清空年份或关键词；这不代表基金未发布该报告。</p>'}`;
}

function legacyDocumentsPanel(fund, fundDocuments) {
  const documents = fundDocuments?.documents || [];
  const rows = documents.map((item) => {
    const url = safeDocumentUrl(item.pdf_url);
    return [
      escapeHTML(item.publish_date || "—"),
      `<strong>${escapeHTML(item.title)}</strong><small>${escapeHTML(item.report_id || "")}</small>`,
      url
        ? `<a class="button button-secondary" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">查看PDF原文</a>`
        : '<span class="status-pill reduced">链接待核验</span>',
    ];
  });
  return `
    <div class="panel-intro"><div><p class="eyebrow">DISCLOSURES</p><h2>公告与定期报告原文</h2></div><p>按基金主体合并份额，展示已索引的季度报告、中期/半年度报告和年度报告。</p></div>
    <article class="subpanel"><div class="subpanel-heading"><div><h3>最近定期报告</h3><span>${documents.length ? `已索引 ${documents.length} 份` : "等待增量索引"}</span></div></div>${rows.length ? renderTable(["披露日期", "报告", "原文"], rows, "holdings-table-wrap", 10) : '<p class="empty-copy">该基金的定期报告尚未进入本地增量索引。</p>'}<p class="method-note">元数据来自公开基金公告聚合接口，链接指向公开PDF原文；本地不批量复制PDF。若链接失效，应回到基金管理人网站或证监会基金电子披露平台核验。</p></article>`;
}

function genericTabLoadingPanel(label) {
  return `<div class="panel-intro"><div><p class="eyebrow">ON-DEMAND DATA</p><h2>${escapeHTML(label)}</h2></div><p>切换到本页签后加载对应数据，减少详情页首次打开时间。</p></div><article class="subpanel"><p class="empty-copy">等待按需加载。</p></article>`;
}

function bindGenericPerformancePanel(fund, detail, inputs = performanceChartInputs(fund,detail)) {
  WarmPerformance.bind(inputs.points, fund, inputs.benchmark.name, inputs.nav);
  if (["pure-bond", "hybrid-bond"].includes(fund.category)) bindPureBondIndexComparison(fund, detail);
  if (fund.category === "hybrid-bond") bindFundBenchmarkRetry(fund, detail);
}

function bindFundBenchmarkRetry(fund, detail) {
  const host = document.querySelector('.pure-bond-index-panel');
  window.FundBenchmarks?.bindRetry(host, fund, loadDataScript, DASHBOARD_DATA_VERSION, () => {
    const selected = host.querySelector('#pure-bond-index-select')?.value;
    host.outerHTML = genericPureBondIndexComparison(fund, detail);
    const select = document.querySelector('#pure-bond-index-select');
    if (select && [...select.options].some(option => option.value === selected)) select.value = selected;
    bindPureBondIndexComparison(fund, detail);
    bindFundBenchmarkRetry(fund, detail);
  });
}

function createGenericTabLoader(fund, detail) {
  const resourcePromises = new Map();
  const loadedTabs = new Set();
  const once = (key, loader) => {
    if (!resourcePromises.has(key)) {
      const promise = Promise.resolve().then(loader).catch((error) => {
        resourcePromises.delete(key);
        throw error;
      });
      resourcePromises.set(key, promise);
    }
    return resourcePromises.get(key);
  };
  const holdings = () => once("holdings", () => loadGenericHoldingHistory(fund.code));
  const sizeMembers = () => once("size-members", () => loadHistoricalSizeStyle()).catch(error => ({error:error.message}));
  const bondHistory = () => once("bond-history", () => loadGenericBondHistory(fund.code));
  const documents = () => once("documents", () => loadGenericDocuments(fund.code));
  const campisi = () => once("campisi", () => loadGenericCampisi(fund.code));
  const brinson = () => once("brinson", async () => {
    // The directory is small and independent. Give it a bounded opportunity to
    // distinguish unpublished coverage from a transport failure on deep links.
    if (!window.FUND_RESEARCH_COVERAGE && window.WorkbenchCoverageReady) {
      await Promise.race([window.WorkbenchCoverageReady,new Promise(resolve=>setTimeout(resolve,1800))]);
    }
    return loadGenericBrinson(fund.code);
  });
  const multiAsset = () => once("multi-asset", () => loadGenericMultiAssetAttribution(fund.code));
  const heavyStock = () => once("heavy-stock", () => loadGenericHeavyStockTrends(fund.code, detail));
  const correlation = () => once("correlation", () => loadCorrelationMetrics(fund.code));
  const pureBondDuration = () => once("pure-bond-duration", () => loadPureBondKalmanDuration(fund.code));
  const pureBondResearch = () => once("pure-bond-research", async () => {
    const [research, result] = await Promise.all([
      loadPureBondResearch(fund.code),
      loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pure_bond_share_comparison.js?v=${DASHBOARD_DATA_VERSION}`, "A/C共同日期对比", () => window.FUND_PURE_BOND_SHARE_COMPARISON || null).then(data => ({data})).catch(error => ({error:error.message})),
    ]);
    if (!research) return null;
    const aligned = result.data?.funds?.[fund.code] || null;
    return { ...research, share_class_performance: aligned, share_class_comparison_error: result.error || null };
  });
  const commonBenchmarks = () => once("common-benchmarks", () => loadDashboardAsset("common_benchmarks.js"));
  const indexRelativeAssets = () => once("index-relative-assets", () => Promise.all([
    loadDashboardAsset("index_constituents.js"),
    loadDashboardAsset("index_industry_history.js"),
  ]));
  const bondAssets = () => once("bond-assets", () => loadCategoryAssets(fund.category));
  const equityCategory = ["active-equity", "index-enhanced", "hybrid-bond", "convertible-bond"].includes(fund.category);

  const renderTab = async (id) => {
    const target = document.querySelector(`[data-panel="${id}"]`);
    if (!target) return;
    if (id === "selection" && fund.category === "hybrid-bond") {
      return await window.FundSelection.mount(target, { currentCode: fund.code, currentNavDate: fund.performance?.latest_date, version: DASHBOARD_DATA_VERSION, loader: loadDataScript });
    }
    if (id === "original") {
      target.innerHTML = bondOriginalResearchPanel(fund);
      return;
    }
    if (id === "performance") {
      const nav=genericFundNavPoints(detail);
      // Most cached resources arrive together. When they do not, immediately make
      // the fund's existing NAV usable independently of ranks or other series.
      const finishPreview=startPerformancePreview(fund,nav,target);
      let state;
      let commonReady;
      try {
        [commonReady]=await Promise.all([
          commonBenchmarks().then(()=>true,()=>false),
          WarmPerformance.load(fund.code).catch(error=>{fund.warm_context_error=error.message;}),
          window.FundBenchmarks?.prepare(fund,loadDataScript,DASHBOARD_DATA_VERSION)
        ]);
      } finally {state=finishPreview();}
      if(target.isConnected===false)return;
      const inputs={...performanceChartInputs(fund,detail,nav),initialRange:state.initialRange};
      const focusControl=state.focusControl;
      target.innerHTML=genericPerformancePanel(fund,detail,null,inputs);
      bindGenericPerformancePanel(fund,detail,inputs);
      if(focusControl)target.querySelector('#generic-nav-chart-output .'+focusControl)?.focus({preventScroll:true});
      if(!commonReady && !detail?.benchmark?.length)void loadGenericPerformanceBenchmark(fund,detail);
      return;
    }
    if (id === "simulation") {
      bindCombinedEquitySimulation(target, null, null, '', null, '', fund.code);
      return;
    }
    if (id === "profile") {
      if (BondCBFusion.isEligible(fund)) {
        const equity = await BondEquityFusion.load(fund, detail);
        target.innerHTML = BondEquityFusion.profilePanel(equity);
        BondEquityFusion.bind(target, equity);
        bindMiniLineCharts();
        return;
      }
      await loadProfileDetails(fund.code);
      target.innerHTML = renderActiveEquityProfilePanel(fund);
      return;
    }
    if (id === "evaluation") {
      const [, holdingHistory] = await Promise.all([commonBenchmarks(), holdings()]);
      target.innerHTML = genericHybridBondEvaluationPanel(fund, detail, holdingHistory);
      bindHybridBondEvaluation(fund, detail, holdingHistory);
      return;
    }
    if (id === "research") {
      const [research, campisiData, kalmanDuration, history] = await Promise.all([
        pureBondResearch(), campisi(), pureBondDuration(), bondHistory(),
        commonBenchmarks(), bondAssets(), correlation(),
      ]);
      target.innerHTML = genericPureBondDeepResearchPanel(fund, detail, research, campisiData, kalmanDuration, history);
      bindMiniLineCharts();
      bindPureBondResearchNavigation();
      bindGenericCorrelation(fund);
      return;
    }
    if (id === "assets") {
      const pure = fund.category === "pure-bond";
      const equity = ["active-equity", "hybrid-bond"].includes(fund.category);
      const [kalmanDuration] = pure ? await Promise.all([pureBondDuration(), commonBenchmarks()]) : [];
      // The allocation series comes from the already validated detail. Supplementary
      // stock statistics and financing must never delay or replace the main chart.
      target.innerHTML = genericAssetPanel(fund, detail, null, kalmanDuration);
      const assetHistory = displayAssetHistory(detail?.asset_history || []).map((item) => ({ report_date: item.date, stock_to_nav: item.stock, bond_to_nav: item.bond, cash_to_nav: item.cash, fund_to_nav: item.fund, other_to_nav: item.other, buyback_sale_to_nav: item.buyback_sale, version_count:item.version_count, version_source:item.version_source, leverage: item.leverage }));
      if (assetHistory.length) bindAssetAllocationChart(assetHistory);
      bindPureBondTripleAxisCharts();
      bindMiniLineCharts();

      const fill = (slot, label, request, render) => {
        if (!slot) return;
        const retry = async () => {
          slot.innerHTML = '<p class="method-note" role="status">正在加载' + label + '…</p>';
          try {
            const data = await request();
            if (!slot.isConnected) return;
            slot.innerHTML = render(data);
            bindMiniLineCharts();
          } catch (error) {
            slot.innerHTML = '<p role="alert" class="method-note">' + label + '加载失败。' + escapeHTML(error.message) + ' <button type="button">重试</button></p>';
            slot.querySelector('button').addEventListener('click', retry, {once:true});
          }
        };
        void retry();
      };
      if (equity) fill(target.querySelector('[data-asset-concentration]'), '持股集中度',
        () => loadGenericHoldingHistory(fund.code, false),
        history => assetConcentration(fund, history));
      if (BondEquityFusion.has(fund.code)) {
        target.insertAdjacentHTML('beforeend','<div data-asset-financing></div>');
        fill(target.querySelector('[data-asset-financing]'), '股债融资披露',
          () => BondEquityFusion.load(fund, detail), data => {
            const content = BondEquityFusion.allocationPanel(data);
            return content && fund.category === 'hybrid-bond'
              ? '<details class="bc-legacy-details"><summary>股、债与融资披露</summary>' + content + '</details>' : content;
          });
      }
      return;
    }
    if (id === "bonds") {
      const [, history, fusion] = await Promise.all([bondAssets(), bondHistory(), BondCBFusion.load(fund)]);
      target.innerHTML = BondCBFusion.riskPanel(fund, detail, fusion) + genericBondPanel(fund, history, detail);
      bindGenericBondHistory(history, fund.category === "pure-bond");
      bindMiniLineCharts();
      return;
    }
    if (id === "convertibles" || id === "ipo") {
      const [fusion, equity] = await Promise.all([BondCBFusion.load(fund), id === "convertibles" ? BondEquityFusion.load(fund, detail) : Promise.resolve(null)]);
      const original = id === "convertibles" ? BondCBFusion.convertiblePanel(fund, fusion) : BondCBFusion.ipoPanel(fund, fusion);
      target.innerHTML = equity ? BondEquityFusion.convertibleReportPanel(equity) + `<details class="fusion-section fusion-archive"><summary>逐券估值与历史资料（各自日期）</summary>${original}</details>` : original;
      BondCBFusion.bind(target, fusion);
      BondEquityFusion.bind(target, equity);
      return;
    }
    if (["industries", "holdings", "rebalancing"].includes(id) && BondEquityFusion.has(fund.code)) {
      const [equity, originalHistory, sizeData] = await Promise.all([BondEquityFusion.load(fund, detail), holdings(), id === "rebalancing" ? sizeMembers() : Promise.resolve(null)]);
      const holdingHistory = BondEquityFusion.holdingHistory(equity, originalHistory);
      if (id === "industries") {
        target.innerHTML = BondEquityFusion.disclosureIntro(equity) + genericIndustryPanel(fund, holdingHistory);
        bindIndustryAnalysis({industry_history:holdingHistory});
      } else if (id === "holdings") {
        target.innerHTML = BondEquityFusion.holdingsPanel(equity, holdingHistory);
        bindHoldingAnalysis({holding_analysis_history:holdingHistory});
      } else {
        await commonBenchmarks();
        const multiIndexAnalysis = genericMultiIndexAnalysis(fund, detail);
        target.innerHTML = BondEquityFusion.changesPanel(equity) + `<details class="fusion-section fusion-archive"><summary>季度前十大与市场走势</summary>${genericRebalancingPanel(fund, detail, originalHistory, multiIndexAnalysis, sizeData)}</details>`;
        if (multiIndexAnalysis) bindMultiIndexChart(multiIndexAnalysis, fund.name);
      }
      BondEquityFusion.bind(target,equity);
      bindMiniLineCharts();
      return id !== "rebalancing" || !sizeData?.error;
    }
    if (id === "industries") {
      const [holdingHistory] = await Promise.all([
        equityCategory ? holdings() : Promise.resolve(null),
        fund.category === "index-enhanced" ? indexRelativeAssets() : Promise.resolve(),
      ]);
      if (!holdingHistory?.quarterly?.length && !holdingHistory?.full?.length) await loadDashboardAsset("stock_classification.js");
      target.innerHTML = genericIndustryPanel(fund, holdingHistory);
      if (holdingHistory?.quarterly?.length || holdingHistory?.full?.length) {
        bindIndustryAnalysis({ industry_history: holdingHistory });
        bindGenericRelativeIndustry(fund, holdingHistory);
      } else {
        bindGenericIndustry(fund);
      }
      return;
    }
    if (id === "holdings") {
      const [holdingHistory, heavyStockTrends, history] = await Promise.all([
        equityCategory ? holdings() : Promise.resolve(null),
        fund.category === "active-equity" ? heavyStock() : Promise.resolve(null),
        Promise.resolve(null),
        fund.category === "index-enhanced" ? indexRelativeAssets() : Promise.resolve(),
      ]);
      if (!holdingHistory?.quarterly?.length && !holdingHistory?.full?.length) await loadDashboardAsset("stock_classification.js");
      target.innerHTML = genericHoldingsPanel(fund, holdingHistory, heavyStockTrends)
        ;
      if (holdingHistory?.quarterly?.length || holdingHistory?.full?.length) {
        bindHoldingAnalysis({ holding_analysis_history: holdingHistory });
      }
      if (heavyStockTrends?.stocks?.length) bindHeavyStockTrend({ heavy_stock_trends: heavyStockTrends });
      if (history) bindGenericBondHistory(history, false);
      bindMiniLineCharts();
      return;
    }
    if (id === "rebalancing") {
      const [holdingHistory, , , sizeData] = await Promise.all([
        equityCategory ? holdings() : Promise.resolve(null),
        fund.category === "active-equity" ? correlation() : Promise.resolve(null),
        commonBenchmarks(),
        sizeMembers(),
      ]);
      const multiIndexAnalysis = genericMultiIndexAnalysis(fund, detail);
      target.innerHTML = genericRebalancingPanel(fund, detail, holdingHistory, multiIndexAnalysis, sizeData);
      if (multiIndexAnalysis) bindMultiIndexChart(multiIndexAnalysis, fund.name);
      bindMiniLineCharts();
      return !sizeData?.error;
    }
    if (id === "correlation") {
      const errors = await loadCorrelationPanelData(fund);
      target.innerHTML = genericCorrelationPanel(fund, errors);
      const incomplete = Boolean(errors.correlation || errors.profile);
      if (incomplete) target.innerHTML += '<button type="button" class="button" data-tab-data-retry>重新加载未完成的数据</button>';
      bindGenericCorrelation(fund);
      return !incomplete;
    }
    if (id === "attribution") {
      if (fund.category === "pure-bond") {
        const data = await campisi();
        target.innerHTML = genericCampisiPanel(fund, data);
        bindGenericCampisi(data);
      } else {
        const [brinsonData, multiAssetData, fusion] = await Promise.all([
          fund.category === "active-equity" ? brinson() : Promise.resolve(null),
          ["hybrid-bond", "convertible-bond"].includes(fund.category) ? multiAsset() : Promise.resolve(null),
          fund.category === "convertible-bond" ? BondCBFusion.load(fund) : Promise.resolve(null),
        ]);
        target.innerHTML = genericAttributionPanel(fund, brinsonData, multiAssetData) + (fusion ? BondCBFusion.attributionAudit(multiAssetData, fusion) : "");
        bindGenericBrinson(brinsonData);
        bindGenericMultiAssetAttribution(multiAssetData);
      }
      return;
    }
    if (id === "documents") {
      target.innerHTML = genericDocumentsPanel(fund, await documents());
    }
  };

  return async function loadTab(id) {
    if (loadedTabs.has(id)) return;
    const target = document.querySelector(`[data-panel="${id}"]`);
    if (!target || target.dataset.loading === "true") return;
    const previousNodes = target.dataset.hasResult === 'true' ? [...(target.childNodes || [])] : [];
    target.dataset.loading = "true";
    target.setAttribute("aria-busy", "true");
    const state = target.querySelector(".empty-copy");
    if (state) state.textContent = "正在加载本页签数据…";
    try {
      const complete = await renderTab(id);
      target.dataset.hasResult = 'true';
      if (complete !== false) loadedTabs.add(id);
      else target.querySelector("[data-tab-data-retry]")?.addEventListener("click", () => loadTab(id));
      if(complete!==false&&['industries','holdings','rebalancing'].includes(id)){
        const raw=window.FUND_HOLDING_HISTORY?.[fund.code];
        const missing=[...new Set([raw?.q?.at(-1)?.d,raw?.f?.at(-1)?.d].filter(d=>d&&!window.FUND_HOLDING_CHARACTERISTICS?.[d]))];
        if(missing.length){
          target.insertAdjacentHTML('afterbegin',`<p class="method-note" role="status" data-optional-characteristics>持仓、行业与配置数据已载入；${missing.map(escapeHTML).join('、')}估值特征暂缺，相关指标显示“—”。 <button type="button" class="text-button" data-characteristics-retry>重试估值特征</button></p>`);
          target.querySelector('[data-characteristics-retry]')?.addEventListener('click',()=>{resourcePromises.delete('holdings');loadedTabs.delete(id);void loadTab(id);});
        }
      }
    } catch (error) {
      const failure = `<p class="simulation-warning" role="alert">${escapeHTML(error.message)}。${previousNodes.length ? '已保留上次可用结果。' : '本页数据尚未就绪。'}</p><button type="button" class="button" data-tab-data-retry>重新加载本页数据</button>`;
      if (previousNodes.length) { target.replaceChildren(...previousNodes); target.insertAdjacentHTML('afterbegin', failure); }
      else target.innerHTML = failure;
      target.querySelector("[data-tab-data-retry]")?.addEventListener("click", () => loadTab(id));
    } finally {
      delete target.dataset.loading;
      target.removeAttribute("aria-busy");
    }
  };
}

/* Isolated candidate helper. Saved nonzero cells are reused only at compatible report anchors. */
function mergePureBondSourceStyle(assets, savedStyle) {
  const ok = v => typeof v === 'number' && Number.isFinite(v);
  const pct = v => ok(v) ? v * 100 : null;
  const saved = new Map((savedStyle || []).map(r => [r.dt, r]));
  return (assets || []).map(item => {
    const prior = saved.get(item.date);
    const compatible = Boolean(prior && ok(prior.bond) && ok(item.bond)
      && Math.abs(prior.bond - item.bond * 100) <= .011
      && ok(prior.na) && ok(item.net_asset)
      && Math.abs(prior.na * 1e8 - item.net_asset) <= 51000);
    const notes = [];
    const supplement = (key, direct) => {
      const newer = pct(direct), older = prior?.[key];
      // Legacy zero cells did not retain original zero evidence. Never promote them.
      if (ok(newer)) {
        if (compatible && ok(older) && older > 0 && Math.abs(newer - older) > .011) {
          notes.push({key, status:'conflict', saved:older, current:newer});
          return null;
        }
        return newer;
      }
      if (compatible && ok(older) && older > 0) {
        notes.push({key, status:'saved_same_report_nonzero', value:older});
        return older;
      }
      return null;
    };
    const explicitScope = item.corporate_bond_basis;
    const declaredChoice = (item.source || '').startsWith('choice') || item.leverage_source === 'choice_prtleverage';
    const currentCorporate = pct(item.corporate_bond);
    const savedCreditAgrees = compatible && ok(prior.corp) && prior.corp > 0
      && ok(currentCorporate) && Math.abs(prior.corp - currentCorporate) <= .011;
    let credit = null, enterprise = null, unscopedCorporate = null;
    if (explicitScope === 'enterprise_exclusive' || (!explicitScope && declaredChoice)) {
      enterprise = currentCorporate;
      if (ok(enterprise)) notes.push({key:'corp',status:'credit_parent_unavailable',
        enterprise_exclusive:enterprise,source_field:'Choice PRTCORPORATEBONDTONAV'});
    } else if (explicitScope === 'credit_parent_including_cp_mtn' || (!explicitScope && savedCreditAgrees)) {
      if (compatible && ok(prior.corp) && prior.corp > 0 && ok(currentCorporate)
          && Math.abs(prior.corp - currentCorporate) > .011) {
        notes.push({key:'corp',status:'conflict',saved:prior.corp,current:currentCorporate});
      } else credit = currentCorporate;
    } else {
      unscopedCorporate = currentCorporate;
      if (ok(currentCorporate)) notes.push({key:'corporate_bond',status:'field_scope_unverified',value:currentCorporate});
    }
    return {dt:item.date, gov:pct(item.government_bond), fin:pct(item.financial_bond),
      corp:credit, enterprise, unscoped_corporate:unscopedCorporate, cb:pct(item.convertible_bond),
      bill:supplement('bill',item.central_bank_bond), absv:pct(item.abs),
      cds:supplement('cds',item.deposit_certificate),
      othbd:supplement('othbd',item.other_bond), other:null, bond:pct(item.bond),
      cash:pct(item.cash),stk:pct(item.stock),fund:pct(item.fund),
      othasset:pct(item.other),repo:pct(item.buyback_sale),mm:null,
      na:ok(item.net_asset)?item.net_asset/1e8:null,
      lev:ok(item.leverage)?item.leverage:null,
      component_source_notes:notes,bond_source_scope:declaredChoice?'bonds_excluding_abs':'fixed_income_including_abs'};
  });
}

/* Add explicit report-anchored denominator types; the frozen V1 mapper remains unchanged. */
function mergePureBondTypedStyle(assets, savedStyle) {
  const rows = mergePureBondSourceStyle(assets, savedStyle);
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  return rows.map((row, i) => {
    const item = assets[i], totals = item.bond_denominators;
    row.enterprise_detail = finite(item.enterprise_bond) ? item.enterprise_bond*100 : row.enterprise;
    row.commercial_paper = finite(item.commercial_paper) ? item.commercial_paper*100 : null;
    row.medium_term_note = finite(item.medium_term_note) ? item.medium_term_note*100 : null;
    if (finite(item.credit_bond) && ['enterprise_plus_cp_plus_mtn','choice_corporate_bonds_sum'].includes(item.credit_bond_basis)) {
      row.corp = item.credit_bond * 100;
      row.enterprise = null;
      row.unscoped_corporate = null;
      row.component_source_notes.push({key:'corp', status:'explicit_enterprise_cp_mtn_sum',
        source:item.bond_component_provenance?.source || null});
    }
    if (!totals || totals.report_date !== item.date || !finite(item.net_asset)
        || totals.NAV_CNY !== item.net_asset) {
      if (row.bond_source_scope === 'bonds_excluding_abs' && finite(row.bond)) {
        row.bond_total_excluding_abs = row.bond;
        row.fixed_income_total_including_abs = finite(row.absv) ? row.bond + row.absv : null;
        row.bond_denominators_status = 'same_report_typed';
      }
      return row;
    }
    const percent = value => finite(value) && value >= 0 ? value * 100 : null;
    row.bond_total_excluding_abs = percent(totals.bonds_excluding_abs?.NAV_fraction);
    row.fixed_income_total_including_abs = percent(totals.fixed_income_including_abs?.NAV_fraction);
    row.bond_denominators = totals;
    row.bond_denominators_status = 'same_report_typed';
    return row;
  });
}

function pureBondStructureRows(style, basis, keys) {
  if (!['fixed_income','bonds','nav'].includes(basis)) throw Error('Unknown bond composition basis');
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  return style.map(r => {
    const typed = r.bond_denominators_status === 'same_report_typed';
    let denominator = basis === 'nav' ? 100 : basis === 'fixed_income'
      ? (typed ? r.fixed_income_total_including_abs : r.bond)
      : (typed ? r.bond_total_excluding_abs : finite(r.bond) && finite(r.absv) ? r.bond-r.absv : null);
    const valid = finite(denominator) && denominator > 0;
    const out = {dt:r.dt, denominator, denominator_basis:basis, enterprise_detail:r.enterprise_detail, denominator_missing:!valid,
      known_numerators:keys.filter(k=>finite(r[k])), denominator_status:typed ? 'same_report_typed' : 'legacy_fixed_income'};
    keys.forEach(k => {out[k] = valid && finite(r[k]) ? r[k]/denominator*100 : null;});
    return out;
  });
}

function alignPureBondAnnualRanks(reference, detail, annual, fundCode) {
  const perf = reference.perf;
  const valid = annual?.catalog_generated_at === FundLifecycle.data().catalog_generated_at;
  const ranks = valid ? annual.pure_bond_annual?.[fundCode] || [] : [];
  perf.annual_peer_ranks = ranks;
  perf.annual_peer_as_of = FundLifecycle.data().as_of || null;
  if (!ranks.length) return;
  const nav = genericFundNavPoints(detail);
  const byYear = new Map(ranks.map(r => [r[0],r]));
  perf.annual_rank_metrics = (perf.annual || []).map(row => {
    const rank = byYear.get(row.year);
    const window = annual.pure_bond_annual_windows?.[row.year];
    if (!rank || !window || rank[1] !== window[1]) return row;
    const [anchor,end] = window;
    const points = nav.filter(p => p.date >= anchor && p.date <= end);
    if (points[0]?.date !== anchor || points.at(-1)?.date !== end) return row;
    const stats = performanceStats(points);
    if (!stats) return row;
    // Weekend disclosure dates do not shift the common annual ranking window.
    return {...row, end, cum:stats.cumulative, mdd:stats.maxDrawdown,
      vol:points.length>=3?stats.volatility:null,
      sharpe:stats.volatility>0?(stats.annualizedReturn-0.015)/stats.volatility:null,
      calmar:stats.calmar,partial:false};
  });
}

function refreshPureBondReferenceData(reference, fund, detail, currentDuration) {
  reference.contract_benchmark = verifiedContractBenchmark(detail);
  reference.head.benchmark = fund.benchmark || reference.head.benchmark;
  const nav = genericFundNavPoints(detail);
  if (nav.length > 1) {
    const latest = nav.at(-1);
    reference.head.asof = latest.date;
    reference.head.nav_latest = latest.fund;
    const ranges = [
      ["近1月", 1], ["近3月", 3], ["近6月", 6], ["今年以来", "ytd"],
      ["近1年", 12], ["近3年", 36], ["近5年", 60], ["可得历史", "all"],
    ];
    reference.perf.stage = ranges.map(([label, range]) => {
      let start = null;
      if (range === "ytd") start = `${latest.date.slice(0, 4)}-01-01`;
      else if (range !== "all") {
        const date = new Date(`${latest.date}T00:00:00`);
        date.setMonth(date.getMonth() - range);
        start = date.toISOString().slice(0, 10);
      }
      if (range !== 'all' && range !== 'ytd') start = FundResearch.monthStart(latest.date, range);
      const points = start ? FundResearch.range(nav, start) : nav;
      const validity = typeof range === 'number' ? FundLifecycle.windowValidity(nav[0].date, latest.date, range, fund.inception_date) : null;
      const incomplete = Boolean(validity && !validity.complete);
      const stats = incomplete ? null : performanceStats(points);
      const first = points[0];
      const years = first ? Math.max((new Date(latest.date) - new Date(first.date)) / (365.25 * 86400000), 1 / 252) : 0;
      const sharpe = stats?.volatility > 0 ? (stats.annualizedReturn - 0.015) / stats.volatility : null;
      return {
        stage: incomplete ? validity.label : label,
        incomplete,
        requested_start: validity?.requestedStart || start,
        d0: first?.date || null,
        d1: latest.date,
        days: first ? Math.round((new Date(latest.date) - new Date(first.date)) / 86400000) : null,
        cum: stats?.cumulative ?? null,
        mdd: stats?.maxDrawdown ?? null,
        ann: stats?.annualizedReturn ?? null,
        vol: stats?.volatility ?? null,
        sharpe,
        calmar: stats?.calmar ?? null,
        short: years < 1,
        n: points.length,
      };
    });

    const dailyReturns = nav.slice(1).map((point, index) => ({
      date: point.date,
      value: point.fund / nav[index].fund - 1,
    }));
    const byYear = new Map();
    const byMonth = new Map();
    dailyReturns.forEach((item) => {
      const year = item.date.slice(0, 4);
      const month = item.date.slice(0, 7);
      if (!byYear.has(year)) byYear.set(year, []);
      if (!byMonth.has(month)) byMonth.set(month, []);
      byYear.get(year).push(item.value);
      byMonth.get(month).push(item.value);
    });
    const compounded = (values) => values.reduce((value, item) => value * (1 + item), 1) - 1;
    reference.perf.annual = [...byYear].map(([year, values]) => {
      const points = FundResearch.range(nav, `${year}-01-01`, `${year}-12-31`);
      const stats = performanceStats(points);
      return {
        year: Number(year),
        cum: compounded(values),
        mdd: stats?.maxDrawdown ?? null,
        vol: points.length>=3 ? stats?.volatility ?? null : null,
        sharpe: stats?.volatility > 0 ? (stats.annualizedReturn - 0.015) / stats.volatility : null,
        calmar: stats?.calmar ?? null,
        start: points[0]?.date || null,
        end: points.at(-1)?.date || null,
        partial: !points.some(p => p.date < `${year}-01-01`),
        n: points.length,
      };
    });
    const years = [...byYear.keys()].map(Number);
    reference.perf.monthly = {
      years,
      rows: years.map((year) => ({
        year,
        months: Array.from({ length: 12 }, (_, index) => {
          const key = `${year}-${String(index + 1).padStart(2, "0")}`;
          return byMonth.has(key) ? compounded(byMonth.get(key)) : null;
        }),
        annual: compounded(byYear.get(String(year)) || []),
      })),
    };
    let peak = nav[0].fund;
    const curve = nav.map((point) => {
      peak = Math.max(peak, point.fund);
      return [point.date, point.fund / nav[0].fund - 1, point.fund / peak - 1];
    });
    reference.perf.curve = {
      nav: curve.map(([date, value]) => [date, value]),
      dd: curve.map(([date, _value, drawdown]) => [date, drawdown]),
    };
  }

  const assetHistory = mergePureBondTypedStyle(displayAssetHistory(detail?.asset_history || []), reference.alloc.style || []);
  if (assetHistory.length) {
    reference.alloc.style = assetHistory;
    reference.head.scale = assetHistory.at(-1).na;
    reference.head.scale_dt = assetHistory.at(-1).dt;
  }
  const durationHistory = (detail?.duration_history || []).filter((item) => isFiniteValue(item.duration) && Number(item.duration) >= 0 && Number(item.duration) <= 30).map((item) => ({
    dt: item.date,
    dur: Number(item.duration),
    na: assetHistory.find((asset) => asset.dt === item.date)?.na ?? null,
  })).filter((item) => Number.isFinite(item.dur));
  if (durationHistory.length) reference.alloc.duration = durationHistory;

  if (currentDuration?.status === "ok" && currentDuration.dates?.length) {
    const previous = window.DURKF_STORE?.[fund.code] || {};
    window.DURKF_STORE = window.DURKF_STORE || {};
    window.DURKF_STORE[fund.code] = {
      ...previous,
      dates: currentDuration.dates,
      dur: currentDuration.duration,
      duration_bounds: currentDuration.duration_bounds,
      quality: currentDuration.quality,
      core_evaluation: currentDuration.core_evaluation,
      factor_transition: currentDuration.factor_transition,
      truth: durationHistory.map((item) => ({ dt: item.dt, dur: item.dur })),
      meta: {
        ...(previous.meta || {}),
        model: currentDuration.meta?.model,
        durationCarry: currentDuration.meta?.durationCarry,
        durationInputCarry: currentDuration.meta?.durationInputCarry,
        carriedFactors: currentDuration.meta?.carriedFactors,
        factor_variant: currentDuration.meta?.factor_variant,
        q: currentDuration.meta?.q,
        warmup: currentDuration.meta?.warmup,
        n: currentDuration.meta?.observations,
        d0: currentDuration.meta?.start,
        d1: currentDuration.meta?.end,
      },
    };
    if (window.DURKF_MISS) delete window.DURKF_MISS[fund.code];
  } else if (currentDuration?.status === "unavailable") {
    if (window.DURKF_STORE) delete window.DURKF_STORE[fund.code];
    window.DURKF_MISS = window.DURKF_MISS || {};
    window.DURKF_MISS[fund.code] = currentDuration.reason || "当前共同样本不足，暂不提供估计。";
  }
}

function renderPureBondReferenceFund(fund, detail, currentDuration) {
  if (!window.__PB) return false;
  document.title = `${FundResearch.portfolioName?.(fund) || fund.name}详细分析 · 财富产品部-基金研究系统看板`;
  document.body.classList.remove("pure-bond-reference-page");
  const tabs = GENERIC_TABS["pure-bond"];
  const content = Object.fromEntries(tabs.map(([id, label]) => [id, genericTabLoadingPanel(label)]));
  const overviewMetrics = `${returnMetric("近1年收益", fundPerformanceValue(fund, "1y", "returns"), 1)}${returnMetric("近3年收益", fundPerformanceValue(fund, "3y", "returns"), 1)}${metric("近1年最大回撤", pct(fundPerformanceValue(fund, "1y", "drawdowns"), 2, false, {preserveSmall:true}))}${metric("最新杠杆", isFiniteValue(fund.asset?.leverage) ? `${num(fund.asset.leverage, 2)}x` : "—")}${metric("披露反推久期", isFiniteValue(fund.duration?.value) ? `${num(fund.duration.value, 2)}年` : "—")}`;
  page.innerHTML = `
    <a class="back-link" href="index.html#samples">← 返回基金列表</a>
    <section class="fund-page-hero"><div><p class="eyebrow">${escapeHTML(fund.code)} · ${escapeHTML(fund.category_label)}</p><h1>${escapeHTML(FundResearch.portfolioName?.(fund) || fund.name)}</h1>${sharePresentationNote(fund)}<p class="fund-page-summary">${escapeHTML(fund.subtype)} · ${escapeHTML(fund.fund_company || "")}</p><div class="tag-row"><span class="tag">全量基金目录</span></div></div><dl class="hero-facts"><div><dt>现任经理</dt><dd>${escapeHTML((fund.manager || []).join("、") || "—")}</dd></div><div><dt>合计规模</dt><dd>${money(fund.asset?.net_asset)}</dd></div><div><dt>净值截止</dt><dd>${escapeHTML(fund.performance?.latest_date || "—")}</dd></div></dl></section>
    ${detail?.pure_bond_duration_error ? `<p class="simulation-warning" role="status">最新日频久期未能加载，其他数据仍可查看。${escapeHTML(detail.pure_bond_duration_error)} 刷新页面可重试。</p>` : ""}
    <section class="fund-page-metrics">${overviewMetrics}</section>
    <nav class="fund-tab-nav" aria-label="基金分析板块" role="tablist">${tabs.map(([id, label], index) => `<button class="${index === 0 ? "active" : ""}" data-tab="${id}" role="tab" aria-selected="${index === 0}">${escapeHTML(label)}</button>`).join("")}</nav>
    <div class="fund-tab-content">${tabs.map(([id], index) => panel(id, content[id], index === 0)).join("")}</div>
    <section class="data-boundary"><div><p class="eyebrow">DATA BOUNDARY</p><h2>数据口径</h2></div><ul><li>基金净值历史基线来自WDS，最新区间由Choice复权净值增量补充；该基金实际净值日期为 ${escapeHTML(fund.performance?.latest_date || "—")}。</li><li>资产配置报告期为 ${escapeHTML(fund.asset?.report_date || "—")}；久期报告期为 ${escapeHTML(fund.duration?.report_date || "—")}。</li><li>同一基金的A/C/D/E等份额已合并；规模和持仓按基金主体去重，不重复加总。</li><li>持仓按季度、半年报和年报的报告期展示。</li></ul></section>`;
  prepareResearchOverview(fund, detail);
  bindPureBondReferenceInteractions();
  bindTabs(createPureBondTabLoader(fund, detail));

  return true;
}

function bondOriginalResearchPanel(fund) {
  const link = `bond-research.html?code=${encodeURIComponent(fund.code)}`;
  const pure = fund.category === "pure-bond";
  return `<div class="panel-intro"><div><p class="eyebrow">ORIGINAL BOND RESEARCH</p><h2>同事原版与完整久期研究</h2></div><p>保留交接版完整页面与交互，按需打开。</p></div>
    <article class="subpanel"><h3>${pure ? "纯债单基金原版" : "一级二级债基原版"}</h3>
    <p class="method-note">${pure ? "原版样本是易方达纯债 A/C（110037/110038）" : "原版样本是 519030.OF"}。原版中的数据日期以各模块为准，不替代当前所选 ${escapeHTML(fund.code)} 的真实数据。</p>
    <a class="button" href="${pure ? "bond-original-single.html" : "bond-original-hybrid.html"}">打开原版完整分析</a>
    <a class="button button-secondary" href="${link}">全部原版与久期研究</a></article>
    <div class="research-grid two-column-grid">
      <article class="subpanel"><h3>久期模型与样本检验</h3><p>全历史池、PIT时点池、2亿/10亿规模门槛，以及原版聚合久期、误差和大波动日研究。</p><a href="bond-lab-history.html">全历史池</a> · <a href="bond-lab-pit.html">PIT时点池</a> · <a href="bond-lab-threshold.html">规模门槛比较</a></article>
      <article class="subpanel"><h3>因子场景对比</h3><p>保留同事已计算的各场景定义、全样本与同样本结果、报告期比较；不重新运行全库。</p><a href="bond-lab-factors.html">打开场景结果与因子定义</a></article>
    </div><p class="simulation-warning">这些是交接时的历史研究成果。当前生产久期与原版实验可能使用不同模型版本；因子构建及实验重估仍缺的原始依赖列在研究目录中。</p>`;
}

function applyCurrentPureBondHoldings(reference, history) {
  const features=window.FUND_BOND_CHARACTERISTICS?.bonds||{};
  const attribute=(row,date)=>{
    const v=window.BondVisualDetails?.featureView(row,features,date);
    if(!v)return {ptm:null,rating:null,rating_src:null,issuer:null,nature:null};
    return {ptm:v.remaining_years,rating:v.rating?`${v.rating}（${v.rating_source}；${v.rating_date}）`:null,rating_src:v.rating_source?'报告期'+v.rating_source:null,
      issuer:v.issuer_name||null,
      nature:v.issuer_type||null,btype:v.bond_type,
      attribute_date:v.issuer_reference_date,rating_date:v.rating_date};
  };
  const periods = new Map((reference.bonds || []).map(period => [period.dt,{
    ...period, scope:'reported_top5_bonds', bonds:(period.bonds || []).map(row=>({...row,...attribute(row,period.dt)}))
  }]));
  for (const period of history || []) {
    const bonds = period.holdings.map(row => ({
      code:row.code, name:row.name, market_value:row.market_value, wt:isFiniteValue(row.weight)?row.weight*100:null,
      ...attribute(row,period.report_date),
    }));
    periods.set(period.report_date,{dt:period.report_date,n:bonds.length,
      wt_sum:bonds.length&&bonds.every(b=>isFiniteValue(b.wt))?bonds.reduce((sum,b)=>sum+b.wt,0):null,
      bonds,scope:period.scope,announcement_date:period.announcement_date,
      source_note:`本期已披露重仓券；期限优先使用Choice对应报告日剩余期限，缺项时按到期日计算；永续债期限为—。评级仅用对应报告期带日期记录。发行人/主体类型来自基础资料（资料日期：${[...new Set(bonds.map(b=>b.attribute_date).filter(Boolean))].sort().join('、')||'—'}），历史时点未核。未知留空。`});
  }
  reference.bonds = Array.from(periods.values()).sort((a,b)=>a.dt.localeCompare(b.dt));
  reference.bond_list_comparison = true;
  const quarter = day => Number(day.slice(0,4))*4 + Math.floor((Number(day.slice(5,7))-1)/3);
  const topFive = period => {
    if (!period || !period.bonds.length || (period.scope!=='reported_top5_bonds' && period.bonds.length<5)) return null;
    const rows = period.bonds;
    if (rows.some(b=>!b.code||b.code==='—'||!isFiniteValue(b.wt)||Number(b.wt)<0)
        || new Set(rows.map(b=>b.code)).size!==rows.length) return null;
    if (period.scope==='reported_top5_bonds') return new Map(rows.map(b=>[b.code,b]));
    const hasAmounts=rows.every(b=>isFiniteValue(b.market_value)&&Number(b.market_value)>=0);
    const rankValue=b=>Number(hasAmounts?b.market_value:b.wt);
    const sorted=rows.slice().sort((a,b)=>rankValue(b)-rankValue(a));
    const cutoff=rankValue(sorted[Math.min(sorted.length,5)-1]);
    return new Map(sorted.filter(b=>rankValue(b)>=cutoff).map(b=>[b.code,b]));
  };
  let previous = null, previousList = null;
  for (const period of reference.bonds) {
    const current = topFive(period);
    const adjacent = previous && quarter(period.dt)===quarter(previous.dt)+1;
    const comparable = Boolean(adjacent && previousList && current);
    period.turnover_available = comparable;
    period.comparison_note = !previous?'没有上一期名单':!adjacent?'缺少上一季度名单':!comparable?'名单或权重不足以比较':'';
    period.cleared = comparable?[...previousList.values()].filter(row=>!current.has(row.code)):[];
    for (const row of period.bonds) {
      row.chg = null;
      if (!comparable || !current.has(row.code)) continue;
      const old = previousList.get(row.code);
      row.chg = !old?'新进':row.wt-old.wt>0.01?'加仓':row.wt-old.wt< -0.01?'减仓':'持平';
    }
    previous = period; previousList = current;
  }
}

function createPureBondTabLoader(fund, detail) {
  let deepLoader;
  const loadedTabs = new Set();
  let bundlePromise, durationPromise;
  const duration = () => {
    if (!durationPromise) durationPromise = loadPureBondKalmanDuration(fund.code).then(value => {
      delete detail.pure_bond_duration_error;
      return value;
    }).catch(error => {
      durationPromise = null;
      detail.pure_bond_duration_error = error.message;
      throw error;
    });
    return durationPromise;
  };
  const bundle = () => {
    if (!bundlePromise) bundlePromise = Promise.all([
      // The production page uses the current duration shard, never the archived fit.
      loadPureBondReferenceBundle(fund.code,{includeArchivedDuration:false}), duration().catch(() => null),
    ]).then(([reference, value]) => {
      if (!reference || !pureBondReferenceReadyCodes.has(fund.code)) throw new Error("纯债分析资料尚未准备完成");
      refreshPureBondReferenceData(reference, fund, detail, value);
      window.__PB.setCurrent(reference);
      return reference;
    }).catch(error => { bundlePromise = null; throw error; });
    return bundlePromise;
  };
  const assetReference = async () => {
    const code = fund.code;
    await loadPureBondReferenceAsset(`pb_funds/${code}.js`, () => Boolean(window.FUND_STORE?.[code]));
    const reference = window.FUND_STORE[code];
    reference.alloc.style = mergePureBondTypedStyle(displayAssetHistory(detail.asset_history || []), reference.alloc.style || []);
    return reference;
  };
  const bondStructure = async target => {
    const reference = await assetReference();
    if (!target.isConnected) return;
    const originalBonds = reference.bonds;
    window.__PB.setCurrent(reference);
    target.innerHTML = `<div class="pb-scope">${window.__PB.renderBondStruct(reference, {deferHoldings:true})}</div>`;
    const status = target.querySelector('[data-pb-holdings-status]');
    const body = target.querySelector('[data-pb-holdings-body]');
    let history = [];
    const renderHoldings = () => {
      const date = body.querySelector('#bondPeriod')?.selectedOptions[0]?.dataset.reportDate;
      reference.bonds = originalBonds;
      applyCurrentPureBondHoldings(reference, history);
      body.innerHTML = window.__PB.renderBondDetails(reference, date);
    };
    const optionalAttributes = () => {
      if (window.FUND_BOND_CHARACTERISTICS) { status.replaceChildren(); return; }
      status.innerHTML = '<p class="method-note">已显示报告中的持债资料。<button type="button" class="button button-secondary" data-pb-load-attributes>加载评级与剩余期限</button></p>';
      status.querySelector('[data-pb-load-attributes]').addEventListener('click', loadAttributes);
    };
    const retry = (message, label, action) => {
      status.innerHTML = `<p class="simulation-warning" role="status">${escapeHTML(message)}</p><button type="button" class="button button-secondary">${label}</button>`;
      status.querySelector('button').addEventListener('click', action);
    };
    async function loadAttributes() {
      status.innerHTML = '<p class="method-note" role="status">正在加载评级及期限，已有持债资料可继续查看…</p>';
      try {
        await loadDashboardAsset('bond_characteristics.js');
        if (!body.isConnected) return;
        renderHoldings();
        status.replaceChildren();
      } catch (error) {
        if (body.isConnected) retry('评级与期限加载失败。已保留可得持债资料。'+error.message,'重试评级与期限',loadAttributes);
      }
    }
    async function loadHoldings() {
      status.innerHTML = '<p class="method-note" role="status">正在读取本基金的重仓债券，券种图可继续查看…</p>';
      try {
        history = await loadGenericBondHistory(fund.code);
        if (!body.isConnected) return;
        renderHoldings();
        optionalAttributes();
      } catch (error) {
        if (body.isConnected) retry('最新重仓债券明细未取得。当前显示已可得的资料。'+error.message,'重试重仓债券',loadHoldings);
      }
    }
    renderHoldings();
    void loadHoldings();
  };
  const allocation = async target => {
    // The quarterly snapshot and duration estimate can fail or retry independently.
    target.innerHTML = '<div data-bond-allocation-body></div><div data-bond-duration-body></div>';
    const assets = target.querySelector('[data-bond-allocation-body]');
    const estimate = target.querySelector('[data-bond-duration-body]');
    const loadEstimate = async () => {
      estimate.innerHTML = '<p class="method-note" role="status">正在加载日频久期估计…</p>';
      try {
        const value = await duration();
        if (estimate.isConnected) { estimate.innerHTML = genericPureBondKalmanDurationPanel(fund, detail, value); bindMiniLineCharts(); }
      } catch (error) {
        if (!estimate.isConnected) return;
        estimate.innerHTML = `<p class="simulation-warning" role="alert">日频久期估计加载失败：${escapeHTML(error.message)}</p><button type="button" class="button" data-duration-retry>重新加载久期</button>`;
        estimate.querySelector('[data-duration-retry]')?.addEventListener('click', loadEstimate);
      }
    };
    const loadAssets = async () => {
      assets.innerHTML = '<p class="method-note" role="status">正在加载其他资产配置资料…</p>';
      try {
        const reference = await assetReference();
        if (assets.isConnected) assets.innerHTML = `<div class="pb-scope">${window.__PB.renderAlloc(reference, {includeDuration:false})}</div>`;
      } catch (error) {
        if (!assets.isConnected) return;
        assets.innerHTML = `<p class="simulation-warning" role="alert">其他资产配置资料未能加载：${escapeHTML(error.message)}。日频久期独立展示。</p><button type="button" class="button" data-assets-retry>重新加载其他资料</button>`;
        assets.querySelector('[data-assets-retry]')?.addEventListener('click', loadAssets);
      }
    };
    await Promise.all([loadEstimate(), loadAssets()]);
  };
  return async function loadTab(id) {
    if (id === "research" || id === "original") { deepLoader ||= createGenericTabLoader(fund, detail); return deepLoader(id); }
    if (loadedTabs.has(id)) return;
    const target = document.querySelector(`[data-panel="${id}"]`);
    if (!target || target.dataset.loading === "true") return;
    target.dataset.loading = "true";
    target.setAttribute("aria-busy", "true");
    target.innerHTML = '<p class="method-note" role="status">正在加载本页分析，概览和其他页签可继续查看…</p>';
    try {
      if (id === "alloc") await allocation(target);
      else if (id === "bond") await bondStructure(target);
      else if (id === "documents") target.innerHTML = genericDocumentsPanel(fund, await loadGenericDocuments(fund.code));
      else {
        let reference, previewState;
        if(id==='perf'){
          const nav=genericFundNavPoints(detail),finishPreview=startPerformancePreview(fund,nav,target,1);
          try{
            [reference]=await Promise.all([
              bundle(),WarmPerformance.load(fund.code).catch(error=>{fund.warm_context_error=error.message;}),loadPureBondComparisonBenchmarks()
            ]);
          }finally{previewState=finishPreview();}
          alignPureBondAnnualRanks(reference,detail,window.FUND_LIFECYCLE_RANKS,fund.code);
        }else reference=await bundle();
        if (!target.isConnected) return;
        const render = {perf:window.__PB.renderPerf, corr:window.__PB.renderCorr, campisi:window.__PB.renderCampisi}[id];
        if (!render) return;
        target.innerHTML = `<div class="pb-scope">${id==='perf'?render(reference,previewState.initialRange):render(reference)}</div>`;
        if(id==="corr") mountBondCorrelation(target, fund);
        if(previewState?.focusControl)setTimeout(()=>{
          if(target.isConnected && !target.hidden && document.activeElement===document.body)
            target.querySelector('#navPerfWrap .'+previewState.focusControl)?.focus({preventScroll:true});
        },0);
        if (id === "alloc") window.__PB.ensureDurKF(reference.code, () => {
          if (target.isConnected) window.__PB.refreshDurKF();
        });
        if (detail.pure_bond_duration_error && id === "alloc") {
          target.insertAdjacentHTML('afterbegin', `<p class="simulation-warning">最新日频久期未能加载，其他资料仍可查看。${escapeHTML(detail.pure_bond_duration_error)}</p>`);
        }
      }
      loadedTabs.add(id);
    } catch (error) {
      const preview=target.querySelector('[data-performance-preview]');
      const errorMessage = `<p class="simulation-warning" role="alert">本页分析未能加载：${escapeHTML(error.message)}。研究概览和公告仍可查看。</p><button type="button" class="button" data-tab-data-retry>重新加载本页分析</button>`;
      if(preview){
        preview.querySelector('[role="status"]')?.remove();
        target.querySelector('[data-tab-data-retry]')?.previousElementSibling?.remove();
        target.querySelector('[data-tab-data-retry]')?.remove();
        target.insertAdjacentHTML('beforeend',errorMessage);
      }else target.innerHTML=errorMessage;
      target.querySelector('[data-tab-data-retry]')?.addEventListener('click', () => loadTab(id));
    } finally {
      delete target.dataset.loading;
      target.removeAttribute("aria-busy");
    }
  };
}

function bindPureBondReferenceInteractions() {
  const runClick = (action) => {
    let match = action.match(/^setNavRange\('([^']*)','([^']*)','([^']*)'\)$/);
    if (match) return window.setNavRange(match[1], match[2], match[3]);
    match = action.match(/^togglePeerPctlFac\('([^']*)'\)$/);
    if (match) return window.togglePeerPctlFac(match[1]);
    match = action.match(/^switchTab\('([^']*)'\)$/);
    if (match) return window.switchTab(match[1]);
    const actions = {
      "resetNavZoom()": window.resetNavZoom,
      "resetIdxZoom()": window.resetIdxZoom,
      "retryPureBondComparisonBenchmark()": retryPureBondComparisonBenchmark,
      "doCompare()": window.doCompare,
      "clearCompare()": window.clearCompare,
    };
    return actions[action]?.();
  };
  page.addEventListener("click", (event) => {
    const control = event.target.closest("[data-pb-onclick]");
    if (!control || !page.contains(control)) return;
    runClick(control.dataset.pbOnclick || "");
  });
  page.addEventListener("change", (event) => {
    const control = event.target.closest("[data-pb-onchange]");
    if (!control || !page.contains(control)) return;
    const action = control.dataset.pbOnchange || "";
    const value = control.value;
    const simple = {
      "switchBondPeriod(this.value)": window.switchBondPeriod,
      "switchPureBondBasis(this.value)": window.switchPureBondBasis,
      "switchCorrWin(this.value)": window.switchCorrWin,
      "switchFacWin(this.value)": window.switchFacWin,
      "switchIndexBucket(this.value)": window.switchIndexBucket,
      "switchIndexCorrWin(this.value)": window.switchIndexCorrWin,
      "switchPeerFac(this.value)": window.switchPeerFac,
    };
    if (simple[action]) return simple[action](value);
    if (action.startsWith("if(this.value)")) {
      const input = document.getElementById("cmpBox");
      if (value && input) {
        input.value = value;
        window.doCompare();
      }
      return;
    }
    if (action === "cmpWin=this.value;renderCompare()") {
      window.__PB.setCompareWindow(value);
    } else if (action === "cmpFac=this.value;renderCompare()") {
      window.__PB.setCompareFactor(value);
    }
  });
  page.addEventListener("focusin", (event) => {
    if (event.target.closest("[data-pb-onfocus]")) window.fillCmpOptions();
  });
  page.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.closest("[data-pb-onkeydown]")) window.doCompare();
  });
}

function sharePresentationNote(fund) {
  const meta=FundResearch.shareInfo?.(fund);
  const code=String(query.get('share') || '').toUpperCase().replace(/^(\d{6})$/,'$1.OF');
  const alias=meta?.aliases?.find(a=>a.code===code && a.code!==fund.code);
  const matched=alias ? ` · 匹配${escapeHTML(alias.share_class ? alias.share_class+'份额' : alias.name)}（${escapeHTML(alias.code)}），研究代表${escapeHTML(meta.representative_class ? meta.representative_class+'份额' : fund.name)}` : '';
  return `<p class="method-note" data-share-nav-basis title="${escapeHTML(fund.name)}">净值及收益：${escapeHTML(FundResearch.representativeShare?.(fund) || fund.code)}${matched}</p>`;
}

function renderGenericFund(fund, detail, pureBondDuration = null) {
  if (fund.category === "pure-bond" && renderPureBondReferenceFund(fund, detail, pureBondDuration)) return;
  document.title = `${FundResearch.portfolioName?.(fund) || fund.name}详细分析 · 财富产品部-基金研究系统看板`;
  document.body.classList.remove("pure-bond-reference-page");
  const tabs = fund.category === "pure-bond"
    ? [["research", "纯债研究报告"], ["documents", "公告原文"]]
    : (GENERIC_TABS[fund.category] || GENERIC_TABS["active-equity"]);
  const tabLabels = Object.fromEntries(tabs);
  const content = Object.fromEntries(tabs.map(([id, label]) => [
    id,
    genericTabLoadingPanel(label),
  ]));
  const relativeMetrics = window.INDEX_ENHANCED_METRICS?.funds?.[fund.code] || fund.relative_metrics || {};
  const overviewMetrics = (() => {
    if (fund.category === "index-enhanced") return `${metric("近1年超额", pct(relativeMetrics.excess_returns?.["1y"], 1, true))}${metric("近3年超额", pct(relativeMetrics.excess_returns?.["3y"], 1, true))}${metric("近1年超额回撤", pct(relativeMetrics.excess_drawdowns?.["1y"], 2, false, {preserveSmall:true}))}${metric("跟踪误差", pct(relativeMetrics.tracking_error, 1))}${metric("信息比率", num(relativeMetrics.information_ratio, 2))}`;
    if (fund.category === "pure-bond") return `${returnMetric("近1年收益", fundPerformanceValue(fund, "1y", "returns"), 1)}${returnMetric("近3年收益", fundPerformanceValue(fund, "3y", "returns"), 1)}${metric("近1年最大回撤", pct(fundPerformanceValue(fund, "1y", "drawdowns"), 2, false, {preserveSmall:true}))}${metric("最新杠杆", isFiniteValue(fund.asset?.leverage) ? `${num(fund.asset.leverage, 2)}x` : "—")}${metric("披露反推久期", isFiniteValue(fund.duration?.value) ? `${num(fund.duration.value, 2)}年` : "—")}`;
    if (["hybrid-bond", "convertible-bond"].includes(fund.category)) return `${returnMetric("近1年收益", fundPerformanceValue(fund, "1y", "returns"), 1)}${returnMetric("近3年收益", fundPerformanceValue(fund, "3y", "returns"), 1)}${metric("近1年最大回撤", pct(fundPerformanceValue(fund, "1y", "drawdowns"), 2, false, {preserveSmall:true}))}${metric("最新股票仓位", pct(fund.asset?.stock_weight, 1))}${metric("最新转债仓位", pct(fund.asset?.convertible_bond_weight, 1))}`;
    return `${returnMetric("近1年收益", fundPerformanceValue(fund, "1y", "returns"), 1)}${returnMetric("近3年收益", fundPerformanceValue(fund, "3y", "returns"), 1)}${metric("近1年最大回撤", pct(fundPerformanceValue(fund, "1y", "drawdowns"), 2, false, {preserveSmall:true}))}${metric("最新股票仓位", pct(fund.asset?.stock_weight, 1))}${metric("持仓分析", "按需加载", tabLabels.holdings || "持股分析")}`;
  })();
  const navSource = "基金净值历史基线来自WDS，最新区间由Choice复权净值增量补充";
  page.innerHTML = `
    <a class="back-link" href="index.html#samples">← 返回基金列表</a>
    <section class="fund-page-hero"><div><p class="eyebrow">${escapeHTML(fund.code)} · ${escapeHTML(fund.category_label)}</p><h1>${escapeHTML(FundResearch.portfolioName?.(fund) || fund.name)}</h1>${sharePresentationNote(fund)}<p class="fund-page-summary">${escapeHTML(fund.subtype)} · ${escapeHTML(fund.fund_company || "")}</p><div class="tag-row"><span class="tag">全量基金目录</span></div></div><dl class="hero-facts"><div><dt>现任经理</dt><dd>${escapeHTML((fund.manager || []).join("、") || "—")}</dd></div><div><dt>合计规模</dt><dd>${money(fund.asset?.net_asset)}</dd></div><div><dt>净值截止</dt><dd>${escapeHTML(fund.performance?.latest_date || "—")}</dd></div></dl></section>
    ${detail?.pure_bond_reference_error ? `<p class="simulation-warning" role="status">纯债详细分析数据加载失败，已显示通用研究报告。${escapeHTML(detail.pure_bond_reference_error)} <button type="button" class="button" data-pure-bond-retry>重新加载完整分析</button></p>` : ""}
    ${detail?.pure_bond_duration_error ? `<p class="simulation-warning" role="status">最新日频久期未能加载，其他数据仍可查看。${escapeHTML(detail.pure_bond_duration_error)} 刷新页面可重试。</p>` : ""}
    <section class="fund-page-metrics">${overviewMetrics}</section>
    <nav class="fund-tab-nav" aria-label="基金分析板块" role="tablist">${tabs.map(([id, label], index) => `<button class="${index === 0 ? "active" : ""}" data-tab="${id}" role="tab" aria-selected="${index === 0}">${escapeHTML(label)}</button>`).join("")}</nav>
    <div class="fund-tab-content">${tabs.map(([id], index) => panel(id, content[id], index === 0)).join("")}</div>
    <section class="data-boundary"><div><p class="eyebrow">DATA BOUNDARY</p><h2>数据口径</h2></div><ul><li>${navSource}；该基金实际净值日期为 ${escapeHTML(fund.performance?.latest_date || "—")}。</li><li>资产配置报告期为 ${escapeHTML(fund.asset?.report_date || "—")}；久期报告期为 ${escapeHTML(fund.duration?.report_date || "—")}。</li><li>同一基金的A/C/D/E等份额已合并；规模和持仓按基金主体去重，不重复加总。</li><li>持仓按季度、半年报和年报的报告期展示。</li></ul></section>`;
  page.querySelector("[data-pure-bond-retry]")?.addEventListener("click", () => window.location.reload());
  const loadTab = createGenericTabLoader(fund, detail);
  prepareResearchOverview(fund, detail);
  bindTabs(loadTab);
  if (fund.category === "pure-bond") loadTab("research");

}

// Keep a failed comparison series visible and retryable without blocking the other tabs.
function loadGenericPerformanceBenchmark(fund, detail) {
  const target = document.querySelector('[data-panel="performance"]');
  if (!target) return Promise.resolve(false);
  if (target.benchmarkPromise) return target.benchmarkPromise;
  let status = target.querySelector('[data-benchmark-status]');
  if (!status) {
    target.insertAdjacentHTML('afterbegin', '<div data-benchmark-status role="status"></div>');
    status = target.querySelector('[data-benchmark-status]');
  }
  status.innerHTML = '<p class="method-note">正在加载比较基准，已有净值和收益数据可继续查看。</p>';
  const current = () => target.isConnected !== false && document.querySelector('[data-panel="performance"]') === target;
  const promise = loadDashboardAsset("common_benchmarks.js").then(() => {
    if (!current()) return false;
    const range = target.querySelector('[data-generic-nav-range].active')?.dataset.genericNavRange;
    const start=target.querySelector('#generic-nav-chart-output .nav-window-start')?.value;
    const end=target.querySelector('#generic-nav-chart-output .nav-window-end')?.value;
    const tenure=target.querySelector('[data-warm-tenure][aria-pressed="true"]')?.dataset.warmTenure;
    const focusControl=['nav-window-start','nav-window-end','nav-zoom-start','nav-zoom-end','nav-chart'].find(name=>
      document.activeElement?.matches?.('#generic-nav-chart-output .'+name));
    const inputs=!range && tenure==null && start && end ? {...performanceChartInputs(fund,detail),initialRange:{start,end}} : undefined;
    target.innerHTML = genericPerformancePanel(fund, detail, null,inputs);
    bindGenericPerformancePanel(fund, detail,inputs);
    if(tenure!=null)target.querySelector(`[data-warm-tenure="${tenure}"]`)?.click();
    else if (range && range !== 'all') target.querySelector(`[data-generic-nav-range="${range}"]`)?.click();
    if(focusControl)target.querySelector('#generic-nav-chart-output .'+focusControl)?.focus({preventScroll:true});
    return true;
  }).catch((error) => {
    if (!current()) return false;
    status.innerHTML = `<p class="simulation-warning" role="alert">比较基准未能加载，暂时不能绘制对比图；基金净值和收益表仍可查看。${escapeHTML(error.message)}</p><button type="button" class="text-button" data-benchmark-retry>重新加载比较基准</button>`;
    status.querySelector('[data-benchmark-retry]')?.addEventListener('click', () => loadGenericPerformanceBenchmark(fund, detail));
    return false;
  }).finally(() => { if (target.benchmarkPromise === promise) delete target.benchmarkPromise; });
  target.benchmarkPromise = promise;
  return promise;
}

function normalizeGenericHoldingHistory(raw) {
  if (!raw) return null;
  if (!raw.schema_version || raw.schema_version < 2) return {...raw, quarterly:FundResearch.normalizeHoldingPeriods(raw.quarterly), full:FundResearch.normalizeHoldingPeriods(raw.full)};
  const securities = raw.s || [];
  const labels = raw.l || [];
  const securityNames = new Map();
  securities.forEach((security) => {
    const code = comparableSecurityCode(security[0]);
    const name = String(security[1] || "").trim();
    if (name && comparableSecurityCode(name) !== code && !/\.(?:SH|SZ|BJ|HK)$/i.test(name)) securityNames.set(code, name);
  });
  const decodePeriod = (period) => {
    const holdings = (period.h || []).map((item, index) => {
      const security = securities[item[0]] || ["—", "—"];
      const comparableCode = comparableSecurityCode(security[0]);
      const displayName = securityNames.get(comparableCode) || security[1];
      return {
        rank: index + 1,
        code: comparableCode,
        source_code: security[0],
        source_codes: Array.isArray(security[2]) ? security[2] : [security[0]],
        name: displayName,
        weight: item[1],
        float_share_percent: item[2],
        classifications: { sector: labels[item[3]], level1: labels[item[4]], level2: labels[item[5]], level3: labels[item[6]] },
        characteristics: (() => {
          const dateValues = window.FUND_HOLDING_CHARACTERISTICS?.[period.d];
          const values = FundResearch.securityValue(dateValues,security[0]);
          if (values) return { market_value: values[0], free_float_market_value: values[1], pe_ttm: values[2], pb_mrq: values[3], roe_ttm: values[4], growth_ttm_pit: values[5] };
          return item.length > 7 ? { market_value: item[7], free_float_market_value: item[8], pe_ttm: item[9], pb_mrq: item[10], roe_ttm: item[11], growth_ttm_pit: item[12] } : null;
        })(),
      };
    });
    const decodeChanges = (values) => values.map((index) => ({ code: securities[index]?.[0] || "—", name: securities[index]?.[1] || "—" }));
    const weights = Object.fromEntries(Object.entries(period.w || {}).map(([dimension, values]) => [dimension, Object.fromEntries(values.map(([index, value]) => [labels[index], value]))]));
    return {
      report_date: period.d,
      announcement_date: period.a,
      holding_count: holdings.length,
      comparison_status: period.comparison_status,
      comparable: period.comparable,
      scope: period.scope,
      disclosure_scope: period.disclosure_scope,
      source_comparison_state: period.source_comparison_state,
      zero_stock_verified: period.zero_stock_verified,
      equity_meta: period.equity_meta,
      total_weight: period.total_weight,
      total_weight_status: period.total_weight_status,
      change_counts: period.change_counts,
      weights,
      holdings,
      entered: decodeChanges(period.e || []),
      exited: decodeChanges(period.x || []),
    };
  };
  return { quarterly: FundResearch.normalizeHoldingPeriods(FundResearch.uniquePeriods(raw.q).map(decodePeriod)), full: FundResearch.normalizeHoldingPeriods(FundResearch.uniquePeriods(raw.f).map(decodePeriod)) };
}

function detailNavCutoff() {
  const params = new URLSearchParams(window.location.search);
  const value = params.get('navDate') || new URLSearchParams(params.get('list') || '').get('navDate');
  return FundLifecycle.validDate(value) ? value : null;
}

function detailRoute(code, overrides = {}) {
  const source = new URLSearchParams(window.location.search), params = new URLSearchParams({code});
  for (const key of ['list','navDate','tab','simMode','simView','simDate','simIndustry','simBasis','historyView','historyRange','historyCount','historyDate','eventpDate','dailyIndustry','dailySearch','dailyRank','dailyStep','matchDate','profileWindow','corrScope','peerWindow','indexWindow','poolWindow','poolIndexWindow']) {
    if (source.has(key)) params.set(key, source.get(key));
  }
  if (detailNavCutoff()) params.set('navDate', detailNavCutoff());
  for (const [key, value] of Object.entries(overrides)) value == null ? params.delete(key) : params.set(key, value);
  return `fund.html?${params}`;
}

function applyDetailNavScope(detail) {
  if (!detail) return detail;
  const cutoff = detailNavCutoff(), historical = FundLifecycle.historicalNav(detail);
  const nav = (historical.nav || []).filter(row => !cutoff || row[0] <= cutoff);
  if (!cutoff && historical === detail) return detail;
  if (nav.length < 2) throw new Error('所选截止日前的有效净值不足，无法计算该区间；可返回列表调整日期。');
  const points = genericFundNavPoints({nav}), last = points.at(-1)?.date, first = points[0]?.date;
  const returns = {}, drawdowns = {};
  for (const [key, months] of Object.entries({'1m':1,'3m':3,'6m':6,'1y':12,'3y':36,'5y':60,ytd:'ytd'})) {
    const valid = months === 'ytd' ? first <= `${last.slice(0,4)}-01-01` : FundLifecycle.windowValidity(first,last,months,detail.fund?.inception_date).complete;
    const stats = valid ? performanceStats(selectPerformanceRange(points,months)) : null;
    returns[key] = stats?.cumulative ?? null; drawdowns[key] = stats?.maxDrawdown ?? null;
  }
  const fund = {...detail.fund, performance:{...detail.fund?.performance, latest_date:last, returns, drawdowns, calendar:{[last.slice(0,4)]:{return:returns.ytd,drawdown:drawdowns.ytd}}}};
  return {...historical, fund, nav, nav_scope:{requested:cutoff,first,last,source_last:detail.nav?.at(-1)?.[0] || null}};
}

function loadGenericDetail(code) {
  if (window.FUND_DETAIL_DATA?.[code]) return Promise.resolve().then(() => applyDetailNavScope(window.FUND_DETAIL_DATA[code]));
  if (genericDetailPromises.has(code)) return genericDetailPromises.get(code);
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/funds/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 净值详情`, () => {
    if (!window.FUND_DETAIL_DATA?.[code]) throw new Error(`${code} 净值详情未生成有效内容，请重试`);
    return applyDetailNavScope(window.FUND_DETAIL_DATA[code]);
  }).catch((error) => { genericDetailPromises.delete(code); throw error; });
  genericDetailPromises.set(code, promise);
  return promise;
}

function loadHoldingCharacteristicDates(dates) {
  const unique=[...new Set(dates.filter(Boolean))];
  return Promise.allSettled(unique.map(date=>{
    if(window.FUND_HOLDING_CHARACTERISTICS?.[date])return Promise.resolve();
    return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/holding_characteristics/${encodeURIComponent(date)}.js?v=${DASHBOARD_DATA_VERSION}`,`${date} 持仓特征`,()=>{
      if(!window.FUND_HOLDING_CHARACTERISTICS?.[date])throw new Error(`${date} 持仓特征内容缺失`);
    },'',{maxAttempts:1,timeoutMs:6000});
  })).then(results=>results.map((r,i)=>({date:unique[i],status:r.status,error:r.status==='rejected'?r.reason.message:null})));
}

function hydrateHoldingPeriodCharacteristics(period) {
  if (!period?.report_date || !period?.holdings) return period;
  const dateValues = window.FUND_HOLDING_CHARACTERISTICS?.[period.report_date];
  if (!dateValues) return period;
  period.holdings.forEach((holding) => {
    const values = FundResearch.securityValue(dateValues,holding.source_code || holding.code);
    if (!values) return;
    holding.characteristics = {
      ...(holding.characteristics || {}),
      market_value: values[0],
      free_float_market_value: values[1],
      pe_ttm: values[2],
      pb_mrq: values[3],
      roe_ttm: values[4],
      growth_ttm_pit: values[5],
    };
  });
  return period;
}

function loadGenericHoldingHistory(code, withCharacteristics = true) {
  const loadCharacteristics = (raw) => {
    if (!raw || !((Array.isArray(raw.q) && Array.isArray(raw.f)) || (Array.isArray(raw.quarterly) && Array.isArray(raw.full)))) throw new Error(`${code} 持仓资料尚未同步就绪，请重试`);
    if (!withCharacteristics) return normalizeGenericHoldingHistory(raw);
    const latestDates = [raw?.q?.at(-1)?.d, raw?.f?.at(-1)?.d].filter(Boolean);
    return loadHoldingCharacteristicDates(latestDates).then(results=>{
      const history=normalizeGenericHoldingHistory(raw);
      if(history)history.characteristic_load_errors=results.filter(r=>r.status==='rejected');
      return history;
    });
  };
  if (window.FUND_HOLDING_HISTORY?.[code]) return loadCharacteristics(window.FUND_HOLDING_HISTORY[code]);
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/holdings/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 持仓历史`, () => window.FUND_HOLDING_HISTORY?.[code] || null).then(loadCharacteristics);
}

function loadGenericStockPrice(code) {
  const normalize = (value) => (value?.prices || []).map((item) => (
    Array.isArray(item) ? { date: item[0], value: item[1] } : item
  ));
  const loadBase = () => {
    if (window.FUND_STOCK_PRICE_SERIES?.[code]) {
      return Promise.resolve(normalize(window.FUND_STOCK_PRICE_SERIES[code]));
    }
    return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/stock_prices/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 股票行情`, () => normalize(window.FUND_STOCK_PRICE_SERIES?.[code]));
  };
  let hash = 2166136261;
  for (let index = 0; index < code.length; index += 1) {
    hash = Math.imul(hash ^ code.charCodeAt(index), 16777619) >>> 0;
  }
  const shardName = `shard-${String(hash % STOCK_PRICE_UPDATE_SHARD_COUNT).padStart(3, "0")}`;
  const loadedShard = window.FUND_STOCK_PRICE_UPDATES?.[shardName];
  let updatePromise;
  if (loadedShard) {
    updatePromise = Promise.resolve(normalize({ prices: loadedShard.prices?.[code] || [] }));
  } else if (stockPriceUpdatePromises.has(shardName)) {
    updatePromise = stockPriceUpdatePromises.get(shardName).then((payload) => (
      normalize({ prices: payload?.prices?.[code] || [] })
    ));
  } else {
    const shardPromise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/stock_price_updates/${shardName}.js?v=${DASHBOARD_DATA_VERSION}`, `股票行情增量 ${shardName}`, () => window.FUND_STOCK_PRICE_UPDATES?.[shardName] || null).catch((error) => {
      stockPriceUpdatePromises.delete(shardName);
      throw error;
    });
    stockPriceUpdatePromises.set(shardName, shardPromise);
    updatePromise = shardPromise.then((payload) => (
      normalize({ prices: payload?.prices?.[code] || [] })
    ));
  }
  return Promise.all([loadBase(), updatePromise]).then(([base, updates]) => {
    const merged = new Map();
    [...base, ...updates].forEach((item) => {
      if (item?.date && isFiniteValue(item.value)) merged.set(item.date, item);
    });
    return [...merged.values()].sort((left, right) => left.date.localeCompare(right.date));
  });
}

function loadGenericHeavyStockTrends(code, detail) {
  const normalize = async (value) => {
    if (!value) return null;
    const nav = genericFundNavPoints(detail).map((item) => ({ date: item.date, value: item.fund }));
    const stocks = await Promise.all((value.stocks || []).map(async (stock) => ({
      ...stock,
      prices: stock.prices?.length ? stock.prices : await loadGenericStockPrice(stock.code),
      nav,
    })));
    return { ...value, stocks };
  };
  if (window.FUND_HEAVY_STOCK_TRENDS?.[code]) return normalize(window.FUND_HEAVY_STOCK_TRENDS[code]);
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/heavy_stock/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 重仓股走势`, () => window.FUND_HEAVY_STOCK_TRENDS?.[code] || null).then(normalize);
}

function enrichDeepHoldingCharacteristics(analysis) {
  const apply = (date, holdings) => (holdings || []).forEach((holding) => {
    const dateValues = window.FUND_HOLDING_CHARACTERISTICS?.[date];
    const values = FundResearch.securityValue(dateValues,holding.source_code || holding.code);
    if (!values) return;
    holding.characteristics = {
      ...(holding.characteristics || {}),
      market_value: values[0], free_float_market_value: values[1],
      pe_ttm: values[2], pb_mrq: values[3], roe_ttm: values[4], growth_ttm_pit: values[5],
    };
  });
  apply(analysis.latest_top10?.report_date, analysis.latest_top10?.holdings);
  apply(analysis.full_holdings?.report_date, analysis.full_holdings?.holdings);
  for (const scope of ["quarterly", "full"]) {
    for (const period of analysis.holding_analysis_history?.[scope] || []) apply(period.report_date, period.holdings);
  }
}

function normalizeGenericBondHistory(raw) {
  if (!raw) return null;
  const securities=raw.s || [];
  let previous=null;
  return FundResearch.selectReportVersions(raw.p || []).map(period => {
    const scope=period.scope || ((period.h || []).length<=5?'reported_top5_bonds':'reported_bond_rows_not_full_portfolio');
    const holdings=(period.h || []).map(item=>({code:securities[item[0]]?.[0] || "—",name:securities[item[0]]?.[1] || "—",market_value:item[1],quantity:item[2],weight:item[3]}));
    const usable=holdings.length>0?holdings.every(h=>isFiniteValue(h.weight)&&Number(h.weight)>=0):period.total_bond_weight_nav===0;
    const comparable=Boolean(previous && previous.usable && usable && scope===previous.scope && scope!=='reported_bond_rows_not_full_portfolio');
    const current=new Map(holdings.map(h=>[h.code,h.weight]));
    for(const holding of holdings){
      const oldWeight=previous?.weights.get(holding.code),difference=isFiniteValue(holding.weight)&&isFiniteValue(oldWeight)?Number(holding.weight)-Number(oldWeight):null;
      holding.change=!comparable?null:!previous.weights.has(holding.code)?'新进':difference===null?null:difference>0.0001?'加仓':difference< -0.0001?'减仓':'持平';
    }
    const result={report_date:period.d || period.report_date,announcement_date:period.a || period.announcement_date,available_at:period.available_at,acquired_at:period.acquired_at,source:period.source,scope,holdings,comparison_status:comparable?'comparable':'not_computed_incomparable_disclosure',entered:comparable?holdings.filter(h=>h.change==='新进').map(h=>({code:h.code,name:h.name})):null,exited:comparable?previous.holdings.filter(h=>!current.has(h.code)).map(h=>({code:h.code,name:h.name})):null,turnover_proxy:comparable?period.t:null,rolling_4q_turnover_proxy:comparable?period.r:null,convertible_turnover_proxy:comparable?period.c:null,convertible_rolling_4q_turnover_proxy:comparable?period.q:null};
    previous={scope,usable,weights:current,holdings};return result;
  });
}

function loadGenericBondHistory(code) {
  const read = () => { const value = window.FUND_BOND_HISTORY?.[code]; if (!value || !Array.isArray(value.p)) throw new Error(`${code} 债券持仓资料尚未同步就绪，请重试`); return normalizeGenericBondHistory(value); };
  if (window.FUND_BOND_HISTORY?.[code]) return Promise.resolve(read());
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/bond_history/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 债券持仓`, read);
}

function loadPureBondKalmanDuration(code) {
  const read = () => { const value = window.FUND_PURE_BOND_DURATION?.[code]; return value || null; };
  if (window.FUND_PURE_BOND_DURATION?.[code]) return Promise.resolve(read());
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pure_bond_duration/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}-m2-12f`, `${code} 日频久期`, read);
}

function loadPureBondResearch(code) {
  const numericCode = Number(String(code || "").split(".")[0]);
  if (!Number.isInteger(numericCode)) return Promise.resolve(null);
  const shard = (numericCode % PURE_BOND_RESEARCH_SHARD_COUNT).toString(16);
  const existing = window.FUND_PURE_BOND_RESEARCH?.[shard]?.[code];
  if (existing) return Promise.resolve(existing);
  if (pureBondResearchPromises.has(shard)) {
    return pureBondResearchPromises.get(shard).then(() => window.FUND_PURE_BOND_RESEARCH?.[shard]?.[code] || null);
  }
  const promise = loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pure_bond_research/${encodeURIComponent(shard)}.js?v=${DASHBOARD_DATA_VERSION}`, `纯债研究 ${shard}`, () => window.FUND_PURE_BOND_RESEARCH?.[shard] || null).catch((error) => {
    pureBondResearchPromises.delete(shard);
    throw error;
  });
  pureBondResearchPromises.set(shard, promise);
  return promise.then(() => window.FUND_PURE_BOND_RESEARCH?.[shard]?.[code] || null);
}

function loadGenericDocuments(code) {
  const read = () => { const value = window.FUND_DOCUMENTS?.[code]; return value || null; };
  if (window.FUND_DOCUMENTS?.[code]) return Promise.resolve(read());
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/documents/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 公告`, read);
}

function loadGenericCampisi(code) {
  const read = () => { const value = window.FUND_CAMPISI?.[code]; return value || null; };
  if (window.FUND_CAMPISI?.[code]) return Promise.resolve(read());
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/campisi/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} 业绩归因`, read);
}

function normalizeGenericBrinson(raw) {
  if (!raw || raw.v !== 2) return raw;
  const industryFields = ["industry", "average_portfolio_weight", "average_benchmark_weight", "linked_allocation_effect", "linked_stock_selection_effect", "linked_active_effect"];
  const periodFields = ["period_start", "period_end", "disclosed_stock_weight", "disclosed_a_share_weight", "priced_a_share_weight", "a_share_holding_count", "priced_a_share_count", "benchmark_constituent_count", "benchmark_weight_coverage", "portfolio_a_share_return", "benchmark_return", "active_return", "allocation_effect", "selection_effect", "interaction_effect", "stock_selection_effect", "unmapped_portfolio_weight", "unmapped_benchmark_weight", "benchmark_name", "benchmark_code"];
  const detailFields = ["period_start", "period_end", "industry", "portfolio_weight", "benchmark_weight", "portfolio_return", "benchmark_return", "allocation_effect", "selection_effect", "interaction_effect", "active_effect"];
  const decode = (values, fields) => values.map((row) => Object.fromEntries(fields.map((field, index) => [field, row[index]])));
  return {
    method: raw.method,
    scope: raw.scope,
    summary: raw.s,
    industries: decode(raw.i || [], industryFields),
    periods: decode(raw.p || [], periodFields),
    period_industries: decode(raw.d || [], detailFields),
  };
}

function loadGenericBrinson(code) {
  const read = () => { const value = window.FUND_BRINSON?.[code]; return normalizeGenericBrinson(value); };
  if (window.FUND_BRINSON?.[code]) return Promise.resolve(read());
  const snapshot=window.FUND_RESEARCH_COVERAGE;
  const latest=window.FUND_DETAIL_DATA?.[code]?.nav?.at(-1)?.[0];
  if (snapshot?.schema===1 && latest && snapshot.asOf>=latest && snapshot.missingBrinson?.includes(code)) return Promise.resolve(null);
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/brinson/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}`, `${code} Brinson归因`, read, `${code} Brinson归因未能取得结果，可能尚未生成或网络连接失败，请稍后重试`);
}

function loadGenericMultiAssetAttribution(code) {
  const read = () => { const value = window.FUND_MULTI_ASSET_ATTRIBUTION?.[code]; return value || null; };
  if (window.FUND_MULTI_ASSET_ATTRIBUTION?.[code]) return Promise.resolve(read());
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/multi_asset_attribution/${encodeURIComponent(code)}.js?v=${DASHBOARD_DATA_VERSION}-three-methods-v1`, `${code} 多资产归因`, read, `${code} 多资产归因未能取得结果，可能尚未生成或网络连接失败，请稍后重试`);
}

function bindGenericBrinson(brinson) {
  bindBrinsonRange(brinson);
}

function showError(message) {
  page.innerHTML = `<div class="page-error"><h1>无法打开基金分析</h1><p>${escapeHTML(message)}</p><button type="button" class="button button-primary" data-page-retry>重新加载</button><a class="button" href="index.html#samples">返回基金列表</a></div>`;
  page.querySelector("[data-page-retry]")?.addEventListener("click", () => window.location.reload());
}

async function ensureFundPresentationHelpers() {
  if (!window.BondCBFusion?.adaptDetail) {
    await loadDataScript('bond-cb-fusion.js', '基金详情组件', () => window.BondCBFusion?.adaptDetail ? window.BondCBFusion : null);
  }
  if (!window.ReviewCore?.matches || !window.ReviewCore?.scale) {
    await loadDataScript('review-core.js', '图表与检索工具', () => window.ReviewCore?.matches && window.ReviewCore?.scale ? window.ReviewCore : null);
  }
  if (!window.FundResearch?.range) {
    await loadDataScript('research-core.js', '指标工具', () => window.FundResearch?.range ? window.FundResearch : null);
  }
}

async function ensureFundLifecycleData() {
  const valid = value => value?.schema_version === 1 && value.records && value.aliases;
  if (window.FUND_LIFECYCLE_DATA) {
    if (!valid(window.FUND_LIFECYCLE_DATA)) throw new Error("基金状态资料格式不正确，请刷新重试。");
    return window.FUND_LIFECYCLE_DATA;
  }
  return loadDataScript(`https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_lifecycle_overlay.js?v=${DASHBOARD_DATA_VERSION}`, "基金状态资料", () => {
    if (!valid(window.FUND_LIFECYCLE_DATA)) throw new Error("基金状态资料未能生成有效内容，请重试。");
    return window.FUND_LIFECYCLE_DATA;
  });
}

function startInitialFundRequests(code) {
  // Start only the requested view and selected pair, never a whole peer list.
  const detail = loadGenericDetail(code);
  const optional = [loadResearchSummary(code)];
  const tab = query.get('tab');
  const peer = query.get('compare');
  const paired = FundLifecycle.currentCompareEligible(code) && FundLifecycle.currentCompareEligible(peer) && tab === 'correlation' && /^\d{6}\.(?:OF|SH|SZ)$/.test(peer || '') && peer !== code;
  if (tab === 'correlation') optional.push(loadCorrelationMetrics(code));
  if ((tab === 'profile' && !window.BOND_CB_FUSION_INDEX?.equity_shards?.includes(code)) || paired) optional.push(loadProfileDetails(code));
  if (paired) optional.push(loadGenericDetail(peer), loadProfileDetails(peer));
  // Optional failures remain retryable in their own UI and cannot reject NAV.
  for (const request of optional) void request.catch(() => {});
  return detail;
}

// Capture deferred-script readiness before fast cached detail requests resolve.
// The bond index and adapter follow fund.js in the document.
const bondPresentationReady = document.readyState === 'complete' ? Promise.resolve() :
  new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));

if (!fundId && !fundCode) {
  window.location.replace("index.html#samples");
} else {
  const loadCatalogData = async () => {
    if (window.FUND_DASHBOARD_CATALOG) return window.FUND_DASHBOARD_CATALOG;
    await loadDashboardAsset("fund_catalog.js");
    return window.FUND_DASHBOARD_CATALOG;
  };
  Promise.resolve()
    .then(async () => {
      let normalizedCode = String(fundCode || "").toUpperCase();
      let catalogData = null;
      let fallbackFund = null;
      if (!normalizedCode) {
        catalogData = await loadCatalogData();
        fallbackFund = (catalogData.funds || []).find((item) => item.id === fundId || item.code.split(".")[0] === fundId);
        normalizedCode = String(fallbackFund?.code || "").toUpperCase();
      }
      if (fallbackFund?.category === 'index-enhanced') {
        window.location.replace("index.html?notice=category-updated#samples");
        return;
      }
      if (!normalizedCode) throw new Error("没有找到该基金的研究数据");
      await ensureFundPresentationHelpers();
      await ensureFundLifecycleData();
      normalizedCode = FundLifecycle.canonicalCode(normalizedCode);
      // All products, including former deep samples, use the same current lazy data sources.
      const genericDetail = BondCBFusion.adaptDetail(await startInitialFundRequests(normalizedCode));
      let catalogFund = genericDetail?.fund || fallbackFund;
      if (!catalogFund) {
        catalogData = catalogData || await loadCatalogData();
        catalogFund = (catalogData.funds || []).find((item) =>
          item.code === normalizedCode || item.id === fundId || item.code.split(".")[0] === fundId
        );
      }
      if (!catalogFund) throw new Error("没有找到该基金的研究数据");
      if (catalogFund.category === 'index-enhanced') {
        window.location.replace("index.html?notice=category-updated#samples");
        return;
      }
      if (!genericDetail) throw new Error("该基金的净值详情尚未生成");
      if (['hybrid-bond', 'convertible-bond'].includes(catalogFund.category)) await bondPresentationReady;
      renderGenericFund(catalogFund, genericDetail);
      page.insertAdjacentHTML("afterbegin", FundLifecycle.notice(catalogFund, fundCode));
      bindHistoricalControls();
    })
    .catch((error) => showError(error.message));
}
