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
