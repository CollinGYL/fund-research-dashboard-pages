/* Pure calculations shared by the detail page and the offline replay tests. */
(function (root, create) {
  const api = Object.freeze(create());
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ResearchMath = api;
})(globalThis, function () {
  'use strict';
  const finite = Number.isFinite;
  const day = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && finite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
  const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);
  const fieldMap = {allocation:'allocation_effect', selection:'selection_effect', interaction:'interaction_effect'};
  const effects = Object.keys(fieldMap);
  const requireData = (check, message) => { if (!check) throw new Error(message); };
  const validReturn = n => finite(n) && n > -1;
  const pair = r => r.period_start + '/' + r.period_end;
  const limit = 1e-6; // decimal return, or 0.0001 percentage point, after source rounding

  function blocks(list) {
    const spans = [];
    for (const p of list) {
      const last = spans.at(-1);
      requireData(day(p.period_start) && day(p.period_end) && p.period_start < p.period_end, '归因期间的日期不完整。');
      requireData(!last || last.end <= p.period_start, '归因期间重叠或顺序异常，无法累计。');
      if (last && last.end === p.period_start) {
        last.end = p.period_end;
        last.count++;
      } else spans.push({start:p.period_start, end:p.period_end, count:1});
    }
    return spans;
  }

  function coefficient(p, b) {
    requireData(validReturn(p) && validReturn(b), '期间收益缺失或超出可链接范围。');
    const diff = p - b;
    return diff === 0 ? 1 / (1 + p) : Math.log1p(diff / (1 + b)) / diff;
  }

  function contributions(r, factor) {
    const result = {};
    for (const key of effects) {
      const value = r[fieldMap[key]];
      requireData(finite(value) && finite(factor), '归因三项不完整，本段暂不汇总。');
      result[key] = value * factor;
    }
    result.joint = result.selection + result.interaction;
    result.total = result.allocation + result.joint;
    return result;
  }

  function link(brinson, start, end, sectorMap = null) {
    const data = brinson.periods;
    const spans = blocks(data);
    requireData(start < end, '起点需要早于终点。');
    requireData(spans.some(s => s.start <= start && end <= s.end), '选定期间有缺口，请选择同一连续段内的起点和终点。');
    const chosen = data.filter(p => p.period_start >= start && p.period_end <= end);
    requireData(chosen[0]?.period_start === start && chosen.at(-1)?.period_end === end, '所选日期不是完整归因期的起止日期。');
    const compound = key => Math.expm1(chosen.reduce((n, p) => {
      requireData(validReturn(p[key]), '期间收益缺失或超出可链接范围。');
      return n + Math.log1p(p[key]);
    }, 0));
    const portfolio = compound('portfolio_a_share_return');
    const benchmark = compound('benchmark_return');
    const diff = portfolio - benchmark;
    const k = coefficient(portfolio, benchmark);
    const groups = new Map(), details = new Map();
    for (const r of brinson.period_industries || []) {
      if (!details.has(pair(r))) details.set(pair(r), []);
      details.get(pair(r)).push(r);
    }
    const periods = chosen.map(p => {
      const factor = coefficient(p.portfolio_a_share_return, p.benchmark_return) / k;
      const linked = contributions(p, factor);
      const members = details.get(pair(p));
      requireData(members?.length, '缺少期间行业明细，暂不显示汇总。');
      const seen = new Set();
      const checks = members.map(row => {
        const name = String(row.industry || '').replace(/[（(]中信[)）]$/, '');
        requireData(name && !seen.has(name), '行业字段缺失或重复，暂不显示汇总。');
        seen.add(name);
        const label = sectorMap ? (Object.hasOwn(sectorMap, name) ? sectorMap[name] : name) : name;
        const part = contributions(row, factor);
        requireData([row.portfolio_weight, row.benchmark_weight].every(x => finite(x) && x >= 0), '期间行业权重缺失。');
        if (!groups.has(label)) groups.set(label, {
          name:label, portfolio:0, benchmark:0, allocation:0, selection:0, interaction:0, joint:0, total:0, details:[]
        });
        const group = groups.get(label);
        group.portfolio += row.portfolio_weight / chosen.length;
        group.benchmark += row.benchmark_weight / chosen.length;
        for (const key of Object.keys(part)) group[key] += part[key];
        group.details.push({name, raw:row, factor, ...part});
        return part;
      });
      const active = p.portfolio_a_share_return - p.benchmark_return;
      requireData(Math.abs(active * factor - linked.total) <= limit &&
        effects.every(key => Math.abs(sum(checks,key) - linked[key]) <= limit),
        '当期收益与行业明细未通过核对，暂停展示本区间。');
      const coverage = finite(p.priced_a_share_weight) && p.disclosed_a_share_weight > 0 ?
        p.priced_a_share_weight / p.disclosed_a_share_weight : null;
      return {raw:p, active, factor, coverage, ...linked};
    });
    const rows = Array.from(groups.values());
    const totals = Object.fromEntries([...effects, 'joint', 'total'].map(key => [key, sum(periods, key)]));
    const residual = Math.max(Math.abs(diff - totals.total), Math.abs(diff - sum(rows, 'total')),
      ...effects.map(key => Math.abs(totals[key] - sum(rows,key))));
    requireData(residual <= limit, '链接贡献与收益差未通过核对，暂停展示本区间。');
    return {portfolio, benchmark, diff, totals, periods, rows, residual};
  }

  // Match the production filter to later disclosures, never to the legacy predictions.
  function matchReports(daily, published, detail, tradingDays = []) {
    const result = {matched:[], excluded:[]};
    const names = daily?.names || [];
    const estimates = new Map();
    const days = tradingDays.filter(day).sort();
    const code = daily?.code;
    requireData(code && code === published?.code && (!detail?.code || detail.code === code), '基金代码与验证数据不一致。');
    requireData(daily.algorithm_version === 'corrected-v2' && daily.configuration?.initialization === 'legacy-a-prefix',
      '该模型版本尚未建立可比的披露核对口径。');
    for (const seg of daily.segments || []) {
      seg.dates.forEach((date, i) => estimates.set(date,
        estimates.has(date) ? null : {weights:seg.weights[i], prior:seg.diagnostics?.public_prior}));
    }
    const seen = new Set(), duplicate = new Set();
    for (const e of published.endpoints || []) {
      if (seen.has(e.report)) duplicate.add(e.report);
      seen.add(e.report);
    }
    for (const e of published.endpoints || []) {
      const {day:date, report, available} = e;
      const exclude = reason => result.excluded.push({date, report, reason});
      const record = estimates.get(date);
      const prior = record?.prior;
      if (!record || duplicate.has(report)) { exclude('未找到唯一的配对记录'); continue; }
      if (![date, report, available, prior?.asset_report, prior?.asset_available].every(day) ||
          date > report || Date.parse(report) - Date.parse(date) > 4*86400000 ||
          available < report || available <= date || prior.asset_available > date || prior.asset_report >= report ||
          prior.asset_report > prior.asset_available) { exclude('披露时点或先验时点不合格'); continue; }
      if (days.length && days[0] <= date && days.at(-1) >= report && days.findLast(d => d <= report) !== date) {
        exclude('估计日与报告期末交易日不符'); continue;
      }
      if (e.names?.length !== 31 || new Set(e.names).size !== 31 || !e.names.includes('未映射') ||
        !e.names.every(n => names.includes(n) && !['未知残余','港股','债券'].includes(n)) ||
        new Set(names).size !== names.length || !['港股','债券','未知残余'].every(n=>names.includes(n)) || e.truth?.length !== 31 || !e.truth.every(x => finite(x) && x >= 0) ||
        record.weights?.length !== names.length || !record.weights.every(x => finite(x) && x >= 0) ||
        !finite(e.true_hk) || e.true_hk < 0) { exclude('行业、港股或估计值不完整'); continue; }
      const asset = detail?.asset_history?.findLast(x => x.date === report);
      const stock = asset?.stock;
      if (!finite(stock) || Math.abs(e.truth.reduce((n, v) => n+v, e.true_hk) - stock) > .01) {
        exclude('披露股票仓位缺失，或与行业加港股之差超过 1 个百分点'); continue;
      }
      const value = n => record.weights[names.indexOf(n)];
      const rows = e.names.map((name, i) => ({
        name, estimate:value(name), truth:e.truth[i], diff:value(name) - e.truth[i]
      })).sort((a,b) => Math.abs(b.diff) - Math.abs(a.diff));
      const halfL1 = rows.reduce((n,r) => n + Math.abs(r.diff), 0) / 2;
      result.matched.push({date,report,available,prior,rows,halfL1,stock,
        estimateA:sum(rows,'estimate'),actualA:sum(rows,'truth'),unknown:value('未知残余'),
        estimateHK:value('港股'), actualHK:e.true_hk, estimateBond:value('债券'),
        actualBond:finite(e.true_bond) ? e.true_bond : null});
    }
    result.matched.sort((a,b) => a.report.localeCompare(b.report));
    // Static comparison: require the immediately preceding half-year statement,
    // published before the estimate. Never skip an excluded report or fill a
    // missing industry with zero. Mapping by name makes a reordered report safe.
    const byPeriod=new Map(result.matched.map(m=>[m.report,m]));
    for(const current of result.matched){
      const year=Number(current.report.slice(0,4));
      const previous=current.report.endsWith('-06-30')?String(year-1)+'-12-31':
                     current.report.endsWith('-12-31')?String(year)+'-06-30':'';
      const reference=byPeriod.get(previous);
      if(!reference || reference.available>=current.date)continue;
      const weights=new Map(reference.rows.map(r=>[r.name,r.truth]));
      if(!current.rows.every(r=>finite(weights.get(r.name))))continue;
      let distance=0;
      for(const row of current.rows){
        row.priorTruth=weights.get(row.name);
        distance+=Math.abs(row.priorTruth-row.truth)/2;
      }
      current.frozen={report:reference.report,available:reference.available,halfL1:distance,
                      gain:distance-current.halfL1};
    }
    return result;
  }
  function changeWindow(points, point, gaps, count = 5) {
    const step = Number(count) === 20 ? 20 : 5;
    const at = point ? points.indexOf(point) : -1;
    const previous = at >= step ? points[at-step] : null;
    const unavailable = reason => ({step,reason,previous:null,deltas:null});
    if (!point) return unavailable('当日没有可用估计');
    if (!previous) return unavailable('当前范围内不足 '+step+' 个前序估计日');
    if (point.segment !== previous.segment || points.slice(at-step,at).some(r => r.segment !== point.segment))
      return unavailable('两端使用的披露先验不同');
    if (gaps.some(g=>g.end>previous.date && g.start<point.date))
      return unavailable('这段时间内存在估计缺口');
    const names = Object.keys(point.groups);
    if (!names.length || names.some(name=>!finite(point.groups[name]) || !finite(previous.groups[name])))
      return unavailable('比较日期的分类不完整');
    const deltas=Object.fromEntries(names.map(name=>[name,point.groups[name]-previous.groups[name]]));
    return {step,previous,deltas,reason:''};
  }
  // Separately calibrated total stock exposure. No change to the industry filter,
  // the daily weights or the historical disclosure comparison. Inputs are NAV ratios.
  // Model total-v1. Frozen coefficients are in the research archive, stock-sealed/model.json.
  const stockModel = Object.freeze({
    version:'total-v1', lastLabel:'2025-10-28', modelSha256:'f3619a7eaa67b9d8b301e4e71d73b28d97cbdea84ce3c6ed518d34818a29671d',
    columns:Object.freeze(['last','median4','passive','raw','recent5','bias_adjusted','middle']),
    coefficients:Object.freeze([
      -0.024073316492663494,0.5569394860083706,-0.2581230952514791,0.605592341467038,-0.8183252815233936,-0.19069919249677625,0.128689058288888,
      0.1425162701041629,0.6340311605368847,1.6977844623054847,-1.5028113115462578,0.3759414055110338,-0.9964069863125632,-0.3510550005987591,
      0.034652892918492904,0.7635186959955556,0.28290759879673477,-0.9062019008528168,0.33605368325833107,-0.49666933212059633,-0.014261637995710239,
      0.614758306287288,-1.2780953138165236,0.7719450763085345,0.4719077665280851,0.6201154348062083,-0.023286384527906503,-1.1773448855856878,
      0.2123904743665199,-0.41199939029935445,-0.16438224040915153,-0.22017949304326184,0.5089044307457623,0.10173015126063122,-0.02646393262115711,
      0.18995341455933984,-0.3361717902755693,0.20891033035942236,0.3654105190668174,-0.2717591975927836,0.09437524354833049,-0.25071851966557585,
      -0.34805743843323383,0.561026192026714,-0.13687969708517947,0.1258607345270621,-0.2363633352573258,-0.21766981656223486,0.25208336078420335,
      -0.3746090157814614,-0.10558012277006723,-0.0599121762172849,-0.39166380649030225,0.3443413175397678,-0.15904144367699904,0.7464652473963391,
      -0.075779680519188,0.37522316823425295,-0.041212790502410175,0.12639727171078335,-0.2381565755383272,-0.20460155791682205,0.05813016453170089,
      -1.264726610713956,0.23212921309170156,1.095200847893256,1.2768970989781117,-0.9534558888485567,0.2238625298597169,-0.6099071902602738,
      0.045907725953000224,0.560518720706185,0.5934112477340978,-0.5164128289133493,-0.23214940052245853,-0.4915023873000439,0.040226922342556044,
      -0.20482013414513675,0.30910341901446603,0.19643806398775676,-0.14298344108443986,-0.43711505929284916,-0.194574850635522,0.47395200215571504,
      0.20274701359147868,0.5071404122029441,-0.000523081511793594,-1.0426259788576355,-0.03527452489825071,0.06799010741753267,0.3005460520557226,
      0.1029387556059043,1.0977327240351646,0.22450383522471615,-0.1497793023585662,-0.6008405072448615,-0.21157918307463633,-0.46297632218773216,
      0.5052849231935699,-0.04238785177290719,0.07810409425483658,0.9229538858282508,-0.9812649640908865,0.5362719741803696,-1.0189620615932289,
      0.31546876968320764,0.15263383073544268,0.1360065484430079,0.5947411680366446,-0.05558677771742792,-0.9100724952996273,-0.23319104388125153,
      -0.6527895931711425,-0.10770614122328875,0.12513588121981362,0.25155827103938594,0.08115737472684798,0.25653938191964865,0.046104825488732806,
      -0.0169625768791019,0.23575251351304866,-0.04583784999531663,0.0604061039280361,0.01617165194254048,-0.03475626690343027,-0.2147735756057769,
      0.3888943410327962,-0.4565892055055152,0.06123503018888477,0.548882618399812,-0.31764907956672345,-0.014154023460471959,-0.21061968108878212,
      0.018422945342896128,0.22548549913833799,0.34208029404785284,-0.4289480248084015,0.12716494853179422,-0.21248043029978864,-0.07172523195268525,
      0.46454784406237526,-0.15496484500961677,0.26360132221761384,0.0914084742908479,-0.8066574853132313,0.7189444247989305,-0.5768797350469096
    ])
  });
  const daysApart=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
  function knownDay(row,key) {
    if (!row?.[key]) return null;
    const values=[row[key],row.available_at,row.available_date,row.version_available_at].filter(Boolean);
    let latest='';
    for(const value of values) {
      if(typeof value!=='string'||!day(value.slice(0,10)))return null;
      if(value.length===10){if(value>latest)latest=value;continue;}
      // Explicit instants use Shanghai time irrespective of the browser time zone.
      // A naive timestamp represents the local market clock, as in availability_day.
      if(!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[zZ]|[+-]\d\d:?\d\d)?$/.test(value))return null;
      const iso=value.replace(' ','T');
      const ms=Date.parse(iso+(/[zZ]$|[+-]\d\d:?\d\d$/.test(iso)?'':'+08:00'));
      if(!finite(ms))return null;
      const local=ms+8*3600000;
      const pastClose=new Date(local).toISOString().slice(11,19)>'15:00:00';
      const stamp=new Date(local+(pastClose?86400000:0)).toISOString().slice(0,10);
      if(stamp>latest)latest=stamp;
    }
    return latest;
  }
  function publicAnchors(detail,hold,t) {
    const known=new Map();
    function record(date,available,value,type){
      const prev=known.get(date);
      if(type==='full' && prev && prev.type!=='full')return;
      if(prev?.available===available && Math.abs(prev.value-value)>(type==='asset'?0:1e-10)){
        known.set(date,{date,available,type:'conflict',value:null});return;
      }
      if(!prev||available>prev.available)known.set(date,{date,available,value,type});
    }
    for (const row of detail.asset_history||[]) {
      if(!day(row.date)||row.date>=t||!finite(row.stock)||row.stock<0||!row.announcement_date||row.announcement_date.slice(0,10)>=t)continue;
      const available=knownDay(row,'announcement_date');
      if(available&&available<t&&available>=row.date)record(row.date,available,row.stock,'asset');
    }
    for (const row of hold.f||[]) {
      if(!day(row.d)||!row.a||row.a>=t||row.d>row.a||!row.h?.length)continue;
      const available=knownDay(row,'a');
      if(!available||available>=t||available<row.d)continue;
      if(!row.h.every(p=>p.length>=2&&finite(p[1])&&p[1]>=0)||new Set(row.h.map(p=>p[0])).size!==row.h.length)continue;
      record(row.d,available,row.h.reduce((s,p)=>s+p[1],0),'full');
    }
    return Array.from(known.values()).filter(z=>z.value!==null&&daysApart(t,z.date)<=1098)
      .sort((a,b)=>a.date.localeCompare(b.date)).slice(-8);
  }
  const clip=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  const mean=xs=>xs.reduce((a,v)=>a+v,0)/xs.length;
  function stdev(xs) {
    const m=mean(xs);
    return Math.sqrt(mean(xs.map(v=>(v-m)**2)));
  }
  function median(xs) {
    if(!xs.length)return null;
    const v=xs.slice().sort((a,b)=>a-b),n=v.length;
    return (v[(n-1)>>1]+v[n>>1])/2;
  }
  function blendStock(z) {
    const {raw:r,priorStock:a,med4:m,drift,age,points,errorN,recentN}=z;
    const bias=errorN>=2?clip(z.errorMed,-.10,.10):0;
    const f=[1,(a-.82)*5,Math.max(a-.9,0)*35,(a-m)*10,z.prevStd*12,(z.avgChange??.035)*10,
      points/8,errorN/6,(z.errAbs??.055)*10,(r-a)*8,Math.abs(r-a)*8,z.hk*4,z.bond*4,
      z.recentStd*30,z.slope*12,bias*12,(drift-a)*25,(age-90)/90,+(points<=2),+(recentN<=5),
      (r-z.recent20)*15].map(v=>clip(v,-3,3));
    const values=[a,m,drift,r,z.recent5,r-bias,median([r,m,a])];
    requireData(values.every(finite)&&f.every(finite)&&f.length*values.length===stockModel.coefficients.length,'总仓校准输入不完整。');
    const logits=values.map((_,j)=>f.reduce((s,x,i)=>s+x*stockModel.coefficients[i*values.length+j],0));
    const exp=logits.map(z=>Math.exp(z-Math.max(...logits))),den=exp.reduce((s,v)=>s+v,0);
    const weights=exp.map(v=>v/den);
    const value=values.reduce((s,v,i)=>s+v*weights[i],0);
    return {estimate:clip(value,0,1.05),weights,values};
  }
  function stockReader(daily,detail,hold,market) {
    const {code,names}=daily;
    requireData(code&&detail?.code===code&&hold?.code===code,'总仓校准的基金代码不同。');
    requireData(daily.algorithm_version==='corrected-v2'&&daily.configuration?.initialization==='legacy-a-prefix',
      '当前模型版本不在总仓校准范围内。');
    requireData(Array.isArray(detail.nav)&&Array.isArray(detail.asset_history)&&Array.isArray(hold.f),'缺少净值或已披露持仓。');
    requireData(new Set(names).size===names.length&&['港股','债券','未知残余','未映射'].every(n=>names.includes(n)),'总仓所需的资产分组不完整。');
    const days=Array.from(new Set(market.map(r=>Array.isArray(r)?r[0]:r).filter(day))).sort();
    const nav=new Map(detail.nav.filter(row=>finite(row[1])&&row[1]>0).map(row=>[row[0],row[1]]));
    const byDate=new Map(),hk=names.indexOf('港股'),bond=names.indexOf('债券');
    for(const segment of daily.segments) {
      const prior=segment.diagnostics?.public_prior;
      if(!day(prior?.asset_available)||!day(prior.asset_report)||prior.asset_report>prior.asset_available)continue;
      for(let i=0;i<segment.dates.length;i++){
        const t=segment.dates[i],w=segment.weights[i];
        if(prior.asset_available>t)continue;
        requireData(!byDate.has(t)&&w?.length===names.length&&w.every(v=>finite(v)&&v>=0),'总仓的估计日重复或有缺项。');
        byDate.set(t,{raw:w.reduce((s,v,j)=>j===bond?s:s+v,0),hk:w[hk],bond:w[bond],start:segment.start,prior:prior.asset_report});
      }
    }
    function closeIndex(t) {
      let lo=0,hi=days.length;
      while(lo<hi){const i=(lo+hi)>>1;if(days[i]<=t)lo=i+1;else hi=i;}
      return lo-1;
    }
    function refDay(t) {
      const index=closeIndex(t);
      return index>=0&&daysApart(t,days[index])<=4?days[index]:null;
    }
    return function read(t) {
      if(!day(t)||t<=stockModel.lastLabel)return {reason:'所选日期早于校准模型可评估区间，只展示原估计。'};
      const end=closeIndex(t),p=byDate.get(t);
      if(!p||p.prior>=t||!nav.has(t)||days[end]!==t)return {reason:'当日估计、净值、交易日或先验缺少匹配，暂无校准值。'};
      const anchors=publicAnchors(detail,hold,t),ref=anchors.at(-1);
      if(!ref||daysApart(t,ref.date)>186)return {reason:'近 186 天内缺少可核对的前期仓位，仅保留原估计。',raw:p.raw};
      const h=anchors.map(a=>a.value),last=h.slice(-4),a=ref.value;
      const base=nav.get(refDay(ref.date)),growth=base?nav.get(t)/base:null;
      const drift=growth>.5&&growth<2?1-(1-a)/growth:a;
      const errors=[];
      for(const item of anchors){
        const then=byDate.get(refDay(item.date));
        if(then)errors.push(then.raw-item.value);
      }
      const err=errors.slice(-6);
      const recent=days.slice(Math.max(0,end-19),end+1).map(d=>byDate.get(d)).filter(v=>v&&v.start===p.start).map(v=>v.raw);
      requireData(recent.length>0,'没有同一段的有效日估计。');
      const z={raw:p.raw,hk:p.hk,bond:p.bond,referenceDate:ref.date,referenceKnown:ref.available,
        referenceType:ref.type,priorStock:a,points:h.length,age:daysApart(t,ref.date),med4:median(last),prevStd:stdev(last),
        avgChange:median(h.slice(1).map((v,i)=>Math.abs(v-h[i]))),errorN:err.length,errorMed:median(err),
        errAbs:median(err.map(Math.abs)),drift,recentN:recent.length,recentStd:stdev(recent),
        recent5:median(recent.slice(-5)),recent20:median(recent),slope:recent.at(-1)-recent[0]};
      return {...z,...blendStock(z),date:t,code,version:stockModel.version};
    };
  }

  // Scoring only. This routine is not called from the forecast function.
  function checkStockReports(read, detail, asOf) {
    return ['2026-03-31','2026-09-30'].flatMap(report=>{
      if(!day(asOf)||report>=asOf)return [];
      const eligible=(detail.asset_history||[]).filter(row=>row.date===report&&finite(row.stock)&&row.stock>=0)
        .map(row=>({value:row.stock,available:knownDay(row,'announcement_date')}))
        .filter(r=>r.available>report&&r.available<=asOf).sort((a,b)=>b.available.localeCompare(a.available));
      if(!eligible.length)return [];
      const {available,value}=eligible[0];
      if(eligible.some(r=>r.available===available&&r.value!==value))return [];
      const pred=read(report);
      if(!finite(pred?.estimate))return [];
      return [{report,available,actual:value,raw:pred.raw,estimate:pred.estimate,
        rawError:Math.abs(pred.raw-value),error:Math.abs(pred.estimate-value)}];
    });
  }
  return {checkStockReports, knownDay, stockReader, stockModel, blocks, coefficient, link, matchReports, changeWindow, limit};
});
