/* ===== 纯债看板渲染器（移植自 纯债基金.html，5 个 tab 整体替换）===== */
(function(){

const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const P=(x,d=2,options={})=>FundResearch.percent(x,d,false,options);
const NN=(x,d=2)=>(x==null||Number.isNaN(x))?"—":Number(x).toFixed(d);
const pcls=x=>x==null?"":(x>=0?"value-positive":"value-negative");
/* ★2026-08-17 券种/大类按「市场生态统计」页模块九的四层科目树重做。
   券种八项合计≈固定收益投资(实测闭合 99.71%,原四项只有 55.99%);
   「未明细」是差额兜底,现在通常为 0——若某期它明显>0,说明那期没披露券种明细。
   ⚠ 不要再加 政策性金融债 / 地方政府债:它们已含在 金融债 / 国债 里,加了就是重复计。 */
const SC={gov:"var(--c-gov)",fin:"var(--c-fin)",corp:"var(--c-corp)",cp:"#99734d",mtn:"#a79c5b",enterprise:"#ca9954",unscoped_corporate:"#9c9989",cb:"var(--c-cb)",
          bill:"var(--c-bill)",absv:"var(--c-abs)",cds:"var(--c-cds)",othbd:"var(--c-othbd)",
          other:"var(--c-other)"};
const SCN={gov:"国债及地方政府债",fin:"金融债",corp:"信用债（含企业债、短融、中票）",cp:"短期融资券",mtn:"中期票据",enterprise:"企业债",unscoped_corporate:"企业／信用债（口径待核）",cb:"可转债",
           bill:"央行票据",absv:"资产支持证券",cds:"同业存单",othbd:"其他债券",
           other:"未分项债券"};
const SKEYS=["gov","fin","corp","enterprise","unscoped_corporate","cb","bill","absv","cds","othbd","other"];
/* 大类六项,合计=杠杆率×100(实测 100.00% 相等),不是 100 */
const AC={bond:"var(--c-bond)",cash:"var(--c-cash)",stk:"var(--c-stk)",
          othasset:"var(--c-othasset)",fund:"var(--c-fund)",mm:"var(--c-mm)",repo:"#aa78a5"};
const ACN={bond:"固定收益投资",cash:"现金",stk:"股票",
           othasset:"其他资产",fund:"基金",mm:"货币市场工具",repo:"买入返售"};
const AKEYS=["bond","cash","stk","repo","othasset","fund","mm"];
const FACN={level:"利率",slope:"斜率",curve:"凸度",credit:"信用",default:"违约"};

/* ===== 悬浮提示(tooltip) ===== */
const tt=document.getElementById("tt");
function showTT(html,e){
  const scope=e.target?.closest?.('.pb-scope')||Array.from(document.querySelectorAll('.pb-scope')).find(node=>node.getClientRects().length);
  if(scope&&!scope.contains(tt))scope.appendChild(tt);
  tt.classList.add('tt');tt.style.position='fixed';tt.style.pointerEvents='none';tt.style.zIndex='1000';tt.style.width='max-content';tt.style.maxWidth='calc(100vw - 20px)';tt.style.boxSizing='border-box';tt.style.whiteSpace='normal';
  tt.setAttribute('role','tooltip');tt.setAttribute('aria-hidden','false');
  tt.innerHTML=html;tt.style.opacity=1;moveTT(e);
}
function moveTT(e){tt.style.left=Math.max(10,Math.min(e.clientX+12,innerWidth-tt.offsetWidth-10))+"px";tt.style.top=Math.max(10,Math.min(e.clientY+12,innerHeight-tt.offsetHeight-10))+"px";}
function hideTT(){tt.style.opacity=0;tt.setAttribute('aria-hidden','true');}
document.addEventListener("mousemove",e=>{if(tt.style.opacity==="1")moveTT(e);});

/* ===== SVG 图表 ===== */
function xTicks(x0,x1){
  const d0=new Date(x0),d1=new Date(x1),span=(d1-d0)/864e5,out=[];
  if(span>550){for(let y=d0.getFullYear()+1;y<=d1.getFullYear();y++)out.push([`${y}-01-01`,String(y)]);}
  else if(span>40){let y=d0.getFullYear(),m=d0.getMonth();for(let i=0;i<24;i++){m++;if(m>11){m=0;y++;}const dt=`${y}-${String(m+1).padStart(2,"0")}-01`;if(new Date(dt)>d0&&new Date(dt)<d1)out.push([dt,`${String(y).slice(2)}-${String(m+1).padStart(2,"0")}`]);}}
  else{for(let i=1;i<6;i++){const t=new Date(d0.getTime()+(d1-d0)*i/6);out.push([t.toISOString().slice(0,10),t.toISOString().slice(5,10)]);}}
  return out;
}
let __chartSeq=900000;
const CHART_GEOM={};
function lineChart(series,opt={}){
  const id=__chartSeq++;
  // ★2026-08-05用户需求(参照旧看板"基金研究系统看板_本地版"的画法):回撤阴影要"从天花板
  // (0%)倒挂下来"、用独立右轴表现,不能跟净值曲线共用一个量程——净值累计收益能到100%+,
  // 回撤只有±5%量级,共轴的话回撤会被压成贴着0线的一条细线,完全看不出"悬垂"的效果。
  // 系列里标了rightAxis:true的,单独算一套y-scale(0在顶、当前窗口最深回撤在底),
  // 用polygon从顶边→回撤曲线→顶边收口画阴影(不额外画描边线,阴影本身自带细边框)。
  // 没有任何系列标rightAxis时这段逻辑完全不生效,不影响其他图表(资产配置/久期/因子等)。
  const rightSeries=series.filter(s=>s.rightAxis);
  const mainSeries=series.filter(s=>!s.rightAxis);
  const w=opt.w||700,h=opt.h||210,pl=46,pr=rightSeries.length?46:14,pt=12,pb=24,pw=w-pl-pr,ph=h-pt-pb;
  // ★2026-07-30修复(用户实测发现):forceX强制统一时间轴时,若某条series的原始数据范围
  // 比forceX的[x0,x1]更宽(比如国债收益率曲线2002年起,但资产配置tab统一对齐到基金自己
  // 的成立日~现在),原来的绘图逻辑不会裁掉窗口外的点,这些点算出来的像素坐标会跑到绘图区
  // 之外,画出一段"超出画面"的线段。改成:有forceX时,先按[x0,x1]裁剪掉窗口外的点,
  // 且y轴量程也只按裁剪后的可见点计算(否则窗口外的极值会把y轴撑得过松,浪费可见区域的分辨率)。
  const x0=opt.forceX?opt.forceX.x0:null,x1=opt.forceX?opt.forceX.x1:null;
  const inRange=t=>x0==null||(t>=x0&&t<=x1);
  const clipped=mainSeries.map(s=>({...s,points:s.points.filter(p=>p[1]!=null&&inRange(+new Date(p[0])))}));
  const clippedRight=rightSeries.map(s=>({...s,points:s.points.filter(p=>p[1]!=null&&inRange(+new Date(p[0])))}));
  // ★2026-08-07新增 opt.bands:区间带(如同类P25~P75分布带),画在折线【下面】当背景。
  // 形如 [{lo:[[dt,v]..], hi:[[dt,v]..], color, opacity, name}]。lo/hi 必须等长同日期。
  // 只在传了 opt.bands 时生效,不影响任何既有调用方。
  const bands=(opt.bands||[]).map(b=>({...b,
    lo:b.lo.filter(p=>p[1]!=null&&inRange(+new Date(p[0]))),
    hi:b.hi.filter(p=>p[1]!=null&&inRange(+new Date(p[0])))}));
  let all=[];clipped.forEach(s=>s.points.forEach(p=>all.push(p[1])));
  bands.forEach(b=>{b.lo.forEach(p=>all.push(p[1]));b.hi.forEach(p=>all.push(p[1]));});  // 带子也要进量程
  if(!all.length&&!clippedRight.some(s=>s.points.length))return `<div class="method-note">无数据</div>`;
  if(opt.refLine!=null)all.push(opt.refLine);   // ★2026-07-30:保证参考线(如杠杆1x)落在可视量程内
  let ymin=all.length?Math.min(...all):0,ymax=all.length?Math.max(...all):1;
  if(opt.zero)ymin=Math.min(ymin,0);
  const pad=(ymax-ymin)*0.1||0.01;ymin-=pad;ymax+=pad;
  if(opt.floor!=null)ymin=Math.max(ymin,opt.floor);
  if(opt.ceil!=null)ymax=Math.min(ymax,opt.ceil);   // ★2026-08-07:分位图要把量程夹在0~100%
  if(opt.integerTicks){ymin=0;ymax=Math.max(4,Math.ceil(ymax/4)*4);}
  const navAxis=opt.navDisplay?performanceNavAxis(all.map(fund=>({fund}))):null;
  if(navAxis){ymin=navAxis.min;ymax=navAxis.max;}
  const leftTicks=navAxis?performanceNeatTicks(ymin,ymax).ticks:Array.from({length:5},(_,i)=>ymin+(ymax-ymin)*i/4);
  const allx=clipped.flatMap(s=>s.points.map(p=>+new Date(p[0]))).concat(clippedRight.flatMap(s=>s.points.map(p=>+new Date(p[0]))));
  const x0f=x0!=null?x0:Math.min(...allx),x1f=x1!=null?x1:Math.max(...allx);
  const X=t=>pl+(x1f===x0f?pw/2:(t-x0f)/(x1f-x0f)*pw),Y=v=>pt+ph-(v-ymin)/(ymax-ymin)*ph;
  const rAll=clippedRight.flatMap(s=>s.points.map(p=>p[1]));
  const rMin=rAll.length?Math.min(0,...rAll,opt.navDisplay?-0.000001:-0.0001):-0.0001;   // 右轴永远以0为天花板,不留padding
  const YR=v=>pt+(Math.abs(v)/Math.abs(rMin))*ph;
  let svg=`<svg class="${opt.navDisplay?"unified-performance-comparison":""}" viewBox="0 0 ${w} ${h}" id="svg_${id}">`;
  for(const v of leftTicks){const y=Y(v);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#e1e8ec"/><text x="${pl-5}" y="${(y+3).toFixed(1)}" text-anchor="end" font-size="11" fill="#7b8a98">${opt.navDisplay?performanceTickLabel(1+v):opt.pctY?P(v,1):NN(v,opt.dp??2)}</text>`;}
  if(ymin<0&&ymax>0){const y=Y(0);svg+=`<line x1="${pl}" y1="${y}" x2="${w-pr}" y2="${y}" stroke="#aeb9c2"/>`;}
  if(opt.refLine!=null){const y=Y(opt.refLine);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="${opt.refLineColor||"#c0392b"}" stroke-width="1.4" stroke-dasharray="5,4"/>`;}
  const navDates=opt.navDisplay?[...new Set(allx)].sort((a,b)=>a-b):[];
  const dateTicks=opt.navDisplay?performanceHalfYearTicks(new Date(x0f).toISOString().slice(0,10),new Date(x1f).toISOString().slice(0,10),pw).filter(t=>t.label).map(t=>[t.date,t.date]):xTicks(x0f,x1f);
  // The comparison SVG can shrink to 520 CSS pixels while its date font stays at 12px.
  const labelScale=Math.min(1,520/w);
  let lastLabelX=-Infinity;
  dateTicks.forEach(([dt,lb])=>{
    const x=X(+new Date(dt));
    if(opt.navDisplay && (x-lastLabelX)*labelScale < 82)return;
    lastLabelX=x;
    svg+=`<text x="${x.toFixed(1)}" y="${h-7}" text-anchor="middle" font-size="11" fill="#7b8a98">${lb}</text>`;});
  // 区间带画在最底层(网格之上、折线之下),上沿沿hi正向走、下沿沿lo逆向回来,闭合成多边形
  bands.forEach(b=>{
    if(b.lo.length<2||b.hi.length!==b.lo.length)return;
    const up=b.hi.map(p=>`${X(+new Date(p[0])).toFixed(1)},${Y(p[1]).toFixed(1)}`);
    const dn=b.lo.slice().reverse().map(p=>`${X(+new Date(p[0])).toFixed(1)},${Y(p[1]).toFixed(1)}`);
    svg+=`<polygon points="${up.concat(dn).join(" ")}" fill="${b.color}" fill-opacity="${b.opacity!=null?b.opacity:0.16}" stroke="none"/>`;
  });
  if(rightSeries.length){
    for(let i=0;i<=4;i++){const v=rMin*i/4,y=YR(v);svg+=`<text x="${w-pr+8}" y="${(y+4).toFixed(1)}" font-size="11" fill="#7b8a98">${opt.navDisplay?navPercentLabel(v,navPercentDigits(rMin/4)):P(v,0)}</text>`;}
  }
  clippedRight.forEach(s=>{
    const drawPoints=opt.navDisplay?navExtremaSample(s.points,[1]):s.points;
    const pts=drawPoints.map(p=>[X(+new Date(p[0])),YR(p[1])]);
    if(!pts.length)return;
    const poly=`${pts[0][0].toFixed(1)},${pt} `+pts.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")+` ${pts[pts.length-1][0].toFixed(1)},${pt}`;
    svg+=`<polygon points="${poly}" fill="${s.color}" fill-opacity="0.18" stroke="${s.color}" stroke-opacity="0.55" stroke-width="1"/>`;
  });
  clipped.forEach(s=>{
    const drawPoints=opt.navDisplay?navExtremaSample(s.points,[1]):s.points;
    const pts=drawPoints.map(p=>[X(+new Date(p[0])),Y(p[1])]);
    if(!pts.length)return;
    if(s.fill){svg+=`<path d="${"M"+pts.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" L")} L${pts[pts.length-1][0].toFixed(1)},${Y(Math.max(ymin,0)).toFixed(1)} L${pts[0][0].toFixed(1)},${Y(Math.max(ymin,0)).toFixed(1)} Z" fill="${s.color}" opacity="0.1"/>`;}
    if(s.sw!==0){
      let commands="M"+pts.map((p,i)=>(i?"L":"")+p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ");
      if(opt.breakOnMissing){
        let next="M";
        commands=series.find(source=>source.name===s.name).points.filter(p=>inRange(+new Date(p[0]))).map(p=>{
          if(p[1]==null){next="M";return "";}
          const command=next+X(+new Date(p[0])).toFixed(1)+","+Y(p[1]).toFixed(1);
          next="L";return command;
        }).join(" ");
      }
      svg+=`<path d="${commands}" fill="none" stroke="${s.color}" stroke-width="${s.sw||2.6}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    // ★2026-08-31:s.dots=true 的系列画成离散圆点(半年频披露真值这类低频观测,连成线会让人
    // 误以为每天都有值)。只在系列显式声明 dots 时生效,不影响任何既有调用方。
    if(s.dots)pts.forEach(p=>{svg+=`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.8" fill="${s.color}" stroke="#fff" stroke-width="1.3"/>`;});
  });
  svg+=`<rect class="hit" id="hit_${id}" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/>`;
  svg+=`<line id="vl_${id}" pointer-events="none" x1="${pl}" y1="${pt}" x2="${pl}" y2="${pt+ph}" stroke="#8a99a8" stroke-width="1" opacity="0"/>`;
  svg+=`</svg>`;
  // ★2026-08-07:图例过去只列折线,区间带没有条目——用户看到图②的阴影只能开口问那是什么,
  // 这是缺陷不是风格。带子(有name的)也进图例,色块画成矮胖半透明方块以区别于折线的细长条。
  const lgItems=series.map(s=>`<span><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>`)
    .concat(bands.filter(b=>b.name).map(b=>
      `<span><i class="sw sw-band" style="background:${b.color};opacity:${Math.min(1,(b.opacity!=null?b.opacity:0.16)*2.6)}"></i>${esc(b.name)}</span>`));
  const lg=lgItems.length>1?`<div class="chart-legend">`+lgItems.join("")+`</div>`:"";
  // ★2026-07-30用户需求:图表下方可加一条"缩放滑条"控制时间轴展示范围(不是在图上拖拽框选,
  // 是图片下方独立的拖拽横条,参考股票软件的时间轴缩放条)。opt.sliderId给了才渲染,
  // 由调用方(如idxCompareChart)提供完整时间范围+onChange回调,具体交互见 zoomSlider()/wireZoomSlider()。
  const slider=opt.slider?zoomSlider(id,opt.slider.fullX0,opt.slider.fullX1,x0f,x1f):"";
  CHART_GEOM[id]={pl,pr,pt,pb,pw,ph,x0:x0f,x1:x1f};
  lineChart.lastId=id;
  setTimeout(()=>{
    if(opt.navDisplay){const svg=document.getElementById('svg_'+id);if(svg){const scale=svg.getBoundingClientRect().width/w;if(scale>0)svg.querySelectorAll('text').forEach(t=>t.setAttribute('font-size',12/scale));}}
    wireLineChart(id,clipped.concat(clippedRight),{pl,pr,pt,pb,pw,ph,x0:x0f,x1:x1f,pctY:opt.pctY,dp:opt.dp,navDisplay:opt.navDisplay});
    if(opt.slider)wireZoomSlider(id,opt.slider.fullX0,opt.slider.fullX1,opt.slider.onChange);
  },0);
  return `<div class="chart-wrap">${svg}</div>${lg}${slider}`;
}
function wireLineChart(id,series,g){
  const hit=document.getElementById("hit_"+id),vl=document.getElementById("vl_"+id);
  if(!hit||!vl)return;
  // ★2026-08-07性能修复:同类百分位改日频后单条series有3200+点,原来每次mousemove都对
  // 每个点重新 new Date(p[0]) 解析字符串(5条线×3227点=16k次/帧),鼠标一动就卡。
  // 时间戳只跟数据有关、不随鼠标变,这里在wire时一次性解析好缓存成数字数组。
  // 对原有的小图(几十~几百点)同样有效,只是原来感觉不出来。
  series.forEach(s=>{if(!s._ts)s._ts=s.points.map(p=>+new Date(p[0]));});
  hit.addEventListener("mousemove",ev=>{
    const r=hit.getBoundingClientRect();
    let fraction=r.width?(ev.clientX-r.left)/r.width:0;
    if(g.navDisplay){
      const svg=hit.ownerSVGElement,matrix=svg.getScreenCTM();if(!matrix)return;
      const p=svg.createSVGPoint();p.x=ev.clientX;p.y=ev.clientY;
      try{fraction=(p.matrixTransform(matrix.inverse()).x-g.pl)/g.pw;}catch{return;}
    }
    const f=Math.max(0,Math.min(1,fraction));
    const sx=g.pl+f*g.pw,t=g.x0+f*(g.x1-g.x0);
    vl.setAttribute("x1",sx);vl.setAttribute("x2",sx);vl.setAttribute("opacity","1");
    let bestDate="",bestDist=Infinity;const lines=[];
    series.forEach(s=>{
      let b=null,bd=Infinity;
      for(let i=0;i<s.points.length;i++){
        const p=s.points[i];if(p[1]==null)continue;
        const dd=Math.abs(s._ts[i]-t);if(dd<bd){bd=dd;b=p;}
      }
      if(b){if(bd<bestDist){bestDist=bd;bestDate=b[0];}lines.push(`<span style="color:${s.color}">●</span> ${esc(s.name)}: <b>${g.navDisplay?(s.rightAxis?navPercentLabel(b[1],4):Number(1+b[1]).toFixed(4)):g.pctY?P(b[1],1):NN(b[1],g.dp||2)}</b>`);}
    });
    showTT(`<div style="opacity:.75">${esc(bestDate)}</div>${lines.join("<br>")}`,ev);
  });
  hit.addEventListener("mouseleave",()=>{hideTT();vl.setAttribute("opacity","0");});
}
/* 时间轴缩放横条(★2026-07-30用户需求:不在图上拖拽框选,改成图片下方独立的拖拽横条控制展示范围)。
   横条本身始终按"完整时间范围"(fullX0~fullX1)画,中间那块高亮"窗口"代表当前展示的子区间——
   拖窗口中段=平移(pan),拖窗口两端手柄=缩放(resize)。松手时把新的[t0,t1]回调给上层重新画图。 */
function zoomSlider(id,fullX0,fullX1,curX0,curX1){
  const span=fullX1-fullX0||1;
  const leftPct=Math.max(0,Math.min(100,(curX0-fullX0)/span*100));
  const rightPct=Math.max(0,Math.min(100,(curX1-fullX0)/span*100));
  const fmtDt=t=>new Date(t).toISOString().slice(0,10);
  // ★2026-08-05用户反馈:光有两端手柄,拖之前完全看不出某个位置对应哪个日期,没法"预先"
  // 瞄准想看的区间(比如2019~2025)。借xTicks()的分档逻辑在横条上加刻度线+年份/月份标签:
  // 刻度线逐个画(方便精确对位),但文字标签太密会挤在一起,超过7个就隔几个才标一次文字。
  // 标签放在横条上方(bottom:100%),下面那行"起始/提示/结束"精确日期原样保留,两者不打架。
  const allTicks=xTicks(fullX0,fullX1);
  const labelEvery=allTicks.length>7?Math.ceil(allTicks.length/7):1;
  const ticksHtml=allTicks.map(([dt,lb],i)=>{
    const pct=(+new Date(dt)-fullX0)/span*100;
    if(pct<2||pct>98)return "";   // 太靠边的刻度会被裁掉一半标签,干脆不画
    return `<div class="zoom-tick" style="left:${pct.toFixed(2)}%">${i%labelEvery===0?`<span>${lb}</span>`:""}</div>`;
  }).join("");
  return `<div class="zoom-slider">
    <div class="zoom-track" id="zt_${id}">
      ${ticksHtml}
      <div class="zoom-window" id="zw_${id}" style="left:${leftPct.toFixed(2)}%;width:${Math.max(0.8,rightPct-leftPct).toFixed(2)}%">
        <div class="zoom-handle zoom-handle-l"></div>
        <div class="zoom-handle zoom-handle-r"></div>
      </div>
    </div>
    <div class="zoom-track-labels"><span>${fmtDt(fullX0)}</span><span>拖动横条中段可平移，拖两端手柄可缩放</span><span>${fmtDt(fullX1)}</span></div>
  </div>`;
}
function wireZoomSlider(id,fullX0,fullX1,onChange){
  const track=document.getElementById("zt_"+id),win=document.getElementById("zw_"+id);
  if(!track||!win||!onChange)return;
  const span=fullX1-fullX0||1,MIN_W=1.5;   // MIN_W:窗口最小宽度(占整条百分比),防止缩到看不见/取不到点
  const pctToT=pct=>fullX0+pct/100*span;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  let mode=null,startClientX=0,startLeftPct=0,startWidthPct=0;
  const beginDrag=(m,ev)=>{
    mode=m;startClientX=ev.clientX;
    startLeftPct=parseFloat(win.style.left)||0;startWidthPct=parseFloat(win.style.width)||0;
    ev.preventDefault();ev.stopPropagation();
  };
  win.querySelector(".zoom-handle-l").addEventListener("mousedown",ev=>beginDrag("l",ev));
  win.querySelector(".zoom-handle-r").addEventListener("mousedown",ev=>beginDrag("r",ev));
  win.addEventListener("mousedown",ev=>{if(!ev.target.classList.contains("zoom-handle"))beginDrag("move",ev);});
  window.addEventListener("mousemove",ev=>{
    if(!mode)return;
    const r=track.getBoundingClientRect();
    const dxPct=r.width?(ev.clientX-startClientX)/r.width*100:0;
    let newLeft=startLeftPct,newWidth=startWidthPct;
    if(mode==="move"){
      newLeft=clamp(startLeftPct+dxPct,0,100-startWidthPct);
    }else if(mode==="l"){
      newLeft=clamp(startLeftPct+dxPct,0,startLeftPct+startWidthPct-MIN_W);
      newWidth=startLeftPct+startWidthPct-newLeft;
    }else if(mode==="r"){
      newWidth=clamp(startWidthPct+dxPct,MIN_W,100-startLeftPct);
    }
    win.style.left=newLeft.toFixed(2)+"%";
    win.style.width=newWidth.toFixed(2)+"%";
  });
  window.addEventListener("mouseup",()=>{
    if(!mode)return;
    mode=null;
    const leftPct=parseFloat(win.style.left),widthPct=parseFloat(win.style.width);
    onChange(pctToT(leftPct),pctToT(leftPct+widthPct));
  });
}
function linkCharts(idA,idB){
  const hitA=document.getElementById("hit_"+idA),hitB=document.getElementById("hit_"+idB);
  const vlA=document.getElementById("vl_"+idA),vlB=document.getElementById("vl_"+idB);
  const gA=CHART_GEOM[idA],gB=CHART_GEOM[idB];
  if(!hitA||!hitB||!vlA||!vlB||!gA||!gB)return;
  hitA.addEventListener("mousemove",ev=>{
    const r=hitA.getBoundingClientRect();
    const f=Math.max(0,Math.min(1,r.width?(ev.clientX-r.left)/r.width:0));
    const x=gB.pl+f*gB.pw;
    vlB.setAttribute("x1",x);vlB.setAttribute("x2",x);vlB.setAttribute("opacity","0.55");
  });
  hitA.addEventListener("mouseleave",()=>vlB.setAttribute("opacity","0"));
  hitB.addEventListener("mousemove",ev=>{
    const r=hitB.getBoundingClientRect();
    const f=Math.max(0,Math.min(1,r.width?(ev.clientX-r.left)/r.width:0));
    const x=gA.pl+f*gA.pw;
    vlA.setAttribute("x1",x);vlA.setAttribute("x2",x);vlA.setAttribute("opacity","0.55");
  });
  hitB.addEventListener("mouseleave",()=>vlA.setAttribute("opacity","0"));
}
/* 多图联动(★2026-07-29:资产配置tab 3张图统一时间轴,悬停任意一张同步十字线到其余全部) */
function linkChartsMulti(ids){
  const items=ids.map(id=>({id,hit:document.getElementById("hit_"+id),vl:document.getElementById("vl_"+id),g:CHART_GEOM[id]}))
    .filter(it=>it.hit&&it.vl&&it.g);
  if(items.length<2)return;
  items.forEach(cur=>{
    cur.hit.addEventListener("mousemove",ev=>{
      const r=cur.hit.getBoundingClientRect();
      const f=Math.max(0,Math.min(1,r.width?(ev.clientX-r.left)/r.width:0));
      items.forEach(other=>{
        if(other.id===cur.id)return;
        const x=other.g.pl+f*other.g.pw;
        other.vl.setAttribute("x1",x);other.vl.setAttribute("x2",x);other.vl.setAttribute("opacity","0.55");
      });
    });
    cur.hit.addEventListener("mouseleave",()=>items.forEach(other=>{if(other.id!==cur.id)other.vl.setAttribute("opacity","0");}));
  });
}
/* 三轴联合折线图(★2026-07-30用户需求:杠杆演变/久期时间序列/10年期国债收益率 合并成一幅图三条线。
   三者量纲不同(倍数/年/百分点),各自独立算Y轴量程,左轴给series[0],右侧两条轴依次给series[1]/[2]；
   网格线统一按行高画,每行同时标出三条轴各自在该行的取值(颜色跟对应折线一致,一眼对上是哪条线)。) */
function tripleAxisChart(seriesArr,opt={}){
  const id=__chartSeq++;
  const w=opt.w||780,h=opt.h||300,pl=50,pr=130,pt=14,pb=26,pw=w-pl-pr,ph=h-pt-pb;
  const x0=opt.forceX?opt.forceX.x0:null,x1=opt.forceX?opt.forceX.x1:null;
  const inRange=t=>x0==null||(t>=x0&&t<=x1);
  const clipped=seriesArr.map(s=>({...s,points:s.points.filter(p=>p[1]!=null&&inRange(+new Date(p[0])))}));
  if(!clipped.some(s=>s.points.length))return `<div class="method-note">无数据</div>`;
  const allx=clipped.flatMap(s=>s.points.map(p=>+new Date(p[0])));
  const x0f=x0!=null?x0:Math.min(...allx),x1f=x1!=null?x1:Math.max(...allx);
  const X=t=>pl+(x1f===x0f?pw/2:(t-x0f)/(x1f-x0f)*pw);
  const scales=clipped.map(s=>{
    const vs=s.points.map(p=>p[1]);
    let mn=Math.min(...vs),mx=Math.max(...vs);
    if(s.refLine!=null){mn=Math.min(mn,s.refLine);mx=Math.max(mx,s.refLine);}
    const pad=(mx-mn)*0.15||Math.abs(mx)*0.1||1;
    return {min:mn-pad,max:mx+pad};
  });
  const Ys=clipped.map((s,i)=>v=>pt+ph-(v-scales[i].min)/(scales[i].max-scales[i].min)*ph);
  const fmt=(s,v)=>NN(v,s.dp!=null?s.dp:2)+(s.unit||"");
  let svg=`<svg viewBox="0 0 ${w} ${h}" id="svg_${id}">`;
  // ★2026-07-30修复(用户实测发现:第3根轴的%单位没显示出来):原来axisX[2]=w-8跟axisX[1]
  // 几乎挤在同一块窄margin里,anchor="start"往右长的文字(带%号更长)会超出viewBox右边界被裁掉,
  // 视觉上看起来就是"没显示单位"。改成axisX[2]贴在画布最右边、anchor="end"往左长,
  // 配合pr加宽到130,两根右轴各自留够独立空间,不再互相挤占/裁切。
  const axisX=[pl,w-pr+8,w-6],axisAnchor=["end","start","end"];
  for(let i=0;i<=4;i++){
    const frac=i/4,y=pt+ph*frac;
    svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#e1e8ec"/>`;
    clipped.forEach((s,si)=>{
      const v=scales[si].max-(scales[si].max-scales[si].min)*frac;
      svg+=`<text x="${axisX[si].toFixed(1)}" y="${(y+3).toFixed(1)}" text-anchor="${axisAnchor[si]}" font-size="10" fill="${s.color}">${fmt(s,v)}</text>`;
    });
  }
  xTicks(x0f,x1f).forEach(([dt,lb])=>{const x=X(+new Date(dt));svg+=`<text x="${x.toFixed(1)}" y="${h-8}" text-anchor="middle" font-size="11" fill="#7b8a98">${lb}</text>`;});
  clipped.forEach((s,si)=>{
    if(s.refLine!=null){const y=Ys[si](s.refLine);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#c0392b" stroke-width="1.2" stroke-dasharray="5,4" opacity="0.6"/>`;}
  });
  clipped.forEach((s,si)=>{
    const pts=s.points.map(p=>[X(+new Date(p[0])),Ys[si](p[1])]);
    if(!pts.length)return;
    svg+=`<path d="${"M"+pts.map((p,i)=>(i?"L":"")+p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  });
  svg+=`<rect class="hit" id="hit_${id}" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/>`;
  svg+=`<line id="vl_${id}" pointer-events="none" x1="${pl}" y1="${pt}" x2="${pl}" y2="${pt+ph}" stroke="#8a99a8" stroke-width="1" opacity="0"/>`;
  svg+=`</svg>`;
  const lg=`<div class="chart-legend">`+clipped.map(s=>`<span><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")+`</div>`;
  CHART_GEOM[id]={pl,pr,pt,pb,pw,ph,x0:x0f,x1:x1f};
  tripleAxisChart.lastId=id;
  setTimeout(()=>wireTripleAxisChart(id,clipped),0);
  return `<div class="chart-wrap">${svg}</div>${lg}`;
}
function wireTripleAxisChart(id,series){
  const hit=document.getElementById("hit_"+id),vl=document.getElementById("vl_"+id),g=CHART_GEOM[id];
  if(!hit||!vl||!g)return;
  hit.addEventListener("mousemove",ev=>{
    const r=hit.getBoundingClientRect();
    const f=Math.max(0,Math.min(1,r.width?(ev.clientX-r.left)/r.width:0));
    const sx=g.pl+f*g.pw,t=g.x0+f*(g.x1-g.x0);
    vl.setAttribute("x1",sx);vl.setAttribute("x2",sx);vl.setAttribute("opacity","1");
    let bestDate="",bestDist=Infinity;const lines=[];
    series.forEach(s=>{
      let b=null,bd=Infinity;
      s.points.forEach(p=>{if(p[1]==null)return;const dd=Math.abs(+new Date(p[0])-t);if(dd<bd){bd=dd;b=p;}});
      if(b){if(bd<bestDist){bestDist=bd;bestDate=b[0];}lines.push(`<span style="color:${s.color}">●</span> ${esc(s.name)}: <b>${NN(b[1],s.dp!=null?s.dp:2)}${s.unit||""}</b>`);}
    });
    showTT(`<div style="opacity:.75">${esc(bestDate)}</div>${lines.join("<br>")}`,ev);
  });
  hit.addEventListener("mouseleave",()=>{hideTT();vl.setAttribute("opacity","0");});
}
function stackArea(rows,keys,opt={}){
  const id=__chartSeq++;
  const w=opt.w||Math.min(700,Math.max(280,window.innerWidth-72));
  const h=opt.h||220,pl=42,pr=14,pt=12,pb=24,pw=w-pl-pr,ph=h-pt-pb;
  if(!rows.length)return `<div class="method-note">无数据</div>`;
  const dates=rows.map(row=>row.dt), slots=ReviewCore.quarterSlots(dates);
  const geometryKeys=opt.bottomKeys?[...opt.bottomKeys,...keys.filter(k=>!opt.bottomKeys.includes(k))]:keys;
  const reports=ReviewCore.stackColumns(dates,rows.map(row=>geometryKeys.map(k=>{
    if(row[k]<0 || (nonpositiveAssetNav(row) && (opt.assetAllocation || row.denominator_basis==='nav')))return null;
    return row[k];
  })));
  const ymax=Math.max(100,...reports.map(report=>report.total));
  const Y=v=>pt+ph-v/ymax*ph;
  let svg=`<svg viewBox="0 0 ${w} ${h}" id="svg_${id}" ${opt.coverageRemainder?'data-pb-quarter-bonds':'data-pb-quarter-assets'} style="min-width:0">`;
  // Match the 900-unit mini-chart axes after this SVG is scaled to its container.
  const axisText=opt.matchMiniAxes?`class="chart-axis-label" style="font-size:${w<500?11:10*w/900}px"`:`font-size="11" fill="#7b8a98"`;
  const regularTicks=Array.from({length:5},(_,i)=>ymax*i/4);
  // Keep the reference value explicit and avoid a near-duplicate tick beside it.
  const ref=Number.isFinite(opt.refLine)&&opt.refLine>=0&&opt.refLine<=ymax?opt.refLine:null;
  const ticks=ref==null?regularTicks:[...regularTicks.filter(v=>Math.abs(v-ref)>ymax/4*.15),ref].sort((a,b)=>a-b);
  ticks.forEach(v=>{const y=Y(v);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#e1e8ec"/><text x="${pl-5}" y="${(y+3).toFixed(1)}" text-anchor="end" ${axisText}>${v.toFixed(0)}%</text>`;});
  if(opt.refLine!=null){const y=Y(opt.refLine);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#c0392b" stroke-width="1.4" stroke-dasharray="5,4"/>`;}
  const tickCount=Math.min(w<500?3:5,slots.length);
  const dateTicks=Array.from({length:tickCount},(_,i)=>slots[Math.round(i*(slots.length-1)/Math.max(1,tickCount-1))]);
  for(const tick of dateTicks){
    const cx=pl+(tick.start+tick.end)*pw/2;
    svg+=`<text x="${cx}" y="${h-7}" text-anchor="${tick===slots[0]?'start':tick===slots.at(-1)?'end':'middle'}" ${axisText}>${esc(tick.label)}</text>`;
  }
  const colors=opt.colors||SC,names=opt.names||SCN;
  for(const slot of slots){
    if(slot.index===null)continue;
    const report=reports[slot.index];
    for(const band of report.bands){
      if(band.value<=0)continue;
      const k=geometryKeys[band.layer];
      svg+=`<rect data-stack-report="${report.date}" data-stack-layer="${k}" x="${pl+slot.start*pw}" y="${Y(band.upper)}" width="${(slot.end-slot.start)*pw}" height="${Y(band.lower)-Y(band.upper)}" fill="${colors[k]}" opacity="0.85"><title>${report.date} · ${esc(names[k])} ${NN(band.value,2)}%</title></rect>`;
    }
  }
  svg+=`<rect class="hit" id="hit_${id}" x="${pl}" y="${pt}" width="${pw}" height="${ph}" fill="transparent"/>`;
  svg+=`<line id="vl_${id}" pointer-events="none" x1="${pl}" y1="${pt}" x2="${pl}" y2="${pt+ph}" stroke="#8a99a8" stroke-width="1" opacity="0"/>`;
  svg+=`</svg>`;
  setTimeout(()=>wireStackArea(id,rows,keys,{pl,pw,colors,names,emptyPercentZero:opt.emptyPercentZero,slots,assetAllocation:opt.assetAllocation}),0);
  // ★2026-08-17 全期为 0 的科目:图例保留但灰化。判据是该键在所有报告期都不>0。
  const missingValue=v=>typeof v!=="number" || !Number.isFinite(v);
  const lgZero=k=>rows.every(r=>!missingValue(r[k]) && r[k]===0);
  const lgMissing=k=>rows.every(r=>missingValue(r[k]));
  const latestMissing=k=>missingValue(rows.at(-1)[k]);
  return `<div class="chart-wrap">${svg}</div><div class="chart-legend">`+keys.map(k=>{
    const z=opt.emptyLegendLabel?rows.every(r=>missingValue(r[k])||r[k]<=0):lgZero(k),missing=latestMissing(k),zeroEmpty=opt.emptyPercentZero&&!rows.at(-1).denominator_missing;
    return `<span class="${z?"lg-zero":""}"${z?(opt.emptyLegendLabel?' title="现有记录中无正值"':' title="现有记录中该科目全期为0%"'):missing&&zeroEmpty?' title="源字段为空，按显示设置展示0.00%"':""}>`
      +`<i class="sw" style="height:10px;width:10px;border-radius:2px;background:${colors[k]}"></i>${names[k]}`
      +`${opt.emptyLegendLabel?(z?"（"+esc(opt.emptyLegendLabel)+"）":""):opt.legendNamesOnly?"":k==="enterprise"&&typeof rows.at(-1).enterprise_detail==="number"&&typeof rows.at(-1).corp==="number"?"（计入信用债）":rows.at(-1).denominator_missing&&rows.at(-1).known_numerators?.includes(k)?"（—）":lgMissing(k)||missing?(zeroEmpty?"（0.00%）":"（—）"):z?(opt.emptyPercentZero?"（0.00%）":"（0%）"):""}</span>`;
  }).join("")+`</div>`;
}
function wireStackArea(id,rows,keys,g){
  const hit=document.getElementById("hit_"+id),vl=document.getElementById("vl_"+id);
  if(!hit||!vl)return;
  const move=ev=>{
    const r=hit.getBoundingClientRect();
    const f=Math.max(0,Math.min(1,r.width?(ev.clientX-r.left)/r.width:0));
    const sx=g.pl+f*g.pw;
    vl.setAttribute("x1",sx);vl.setAttribute("x2",sx);vl.setAttribute("opacity","1");
    const slot=g.slots.find(s=>f<s.end)||g.slots.at(-1);
    if(slot.index===null){showTT(`<div>${esc(slot.label)}</div>当季报告缺失`,ev);return;}
    const row=rows[slot.index];
    // The zero display convention is limited to bond components with a known denominator.
    const percent=value=>typeof value==='number'&&Number.isFinite(value)
      ?(g.emptyPercentZero&&value===0?'0.00%':NN(value,4)+'%')
      :g.emptyPercentZero&&!row.denominator_missing?'0.00%':'—';
    const lines=keys.map(k=>`<span style="color:${g.colors[k]}">●</span> ${g.names[k]}: <b>${typeof row[k]==="number" && Number.isFinite(row[k])?((row[k]<0)?String(Number(row[k].toPrecision(7)))+'%':percent(row[k])):row.credit_parent_known&&['enterprise','cp','mtn'].includes(k)?"计入信用债":percent(row[k])}</b>`).join("<br>");
    const details=keys.includes('corp')?[['enterprise_detail','企业债'],['commercial_paper_detail','短期融资券'],['medium_term_note_detail','中期票据']]:[];
    const detailHTML=details.some(([k])=>typeof row[k]==='number'&&Number.isFinite(row[k]))
      ?`<div style="margin-top:6px;opacity:.75">信用债细项 · 占净值</div>`+details.map(([k,label])=>`${label}: <b>${percent(row[k])}</b>`).join('<br>'):'';
    const scope=keys.includes('bond')&&row.asset_bond_scope
      ?`<div style="margin-top:6px;opacity:.75">${row.asset_bond_scope==='excluding_abs'?'本期色带为债券（不含ABS）；ABS：—':'本期固定收益含ABS'}</div>`:'';
    const empty=keys.every(k=>!Number.isFinite(row[k]))?'<div>本期分项比例均不可用</div>':'';
    showTT(`<div style="opacity:.75">${esc(row.dt)}</div>${empty}${lines}${detailHTML}${scope}${quarterStackReadout(row,keys,g.assetAllocation)}`,ev);
  };
  hit.addEventListener('pointermove',move);
  const clear=()=>{hideTT();vl.setAttribute("opacity","0");};
  const outside=ev=>{if(ev.target!==hit)clear();};
  hit.addEventListener('pointerdown',ev=>{
    move(ev);
    if(ev.pointerType==='touch')document.addEventListener('pointerdown',outside,{once:true,capture:true});
  });
  hit.addEventListener('pointercancel',clear);
  hit.addEventListener('pointerleave',ev=>{if(ev.pointerType!=='touch')clear();});
}
function barChart(items,opt={}){
  const w=opt.w||700,h=opt.h||200,pl=44,pr=14,pt=16,pb=30,pw=w-pl-pr,ph=h-pt-pb;
  if(!items.length)return `<div class="method-note">无数据</div>`;
  const vals=items.map(it=>it.v);
  let ymin=Math.min(0,...vals),ymax=Math.max(0,...vals);const pad=(ymax-ymin)*0.15||0.01;ymax+=pad;ymin-=pad;
  const Y=v=>pt+ph-(v-ymin)/(ymax-ymin)*ph,bw=Math.max(pw/items.length*0.6,4);
  const X=i=>pl+(i+0.5)/items.length*pw;
  let svg=`<svg viewBox="0 0 ${w} ${h}">`;
  for(let i=0;i<=4;i++){const v=ymin+(ymax-ymin)*i/4,y=Y(v);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#e1e8ec"/><text x="${pl-5}" y="${(y+3).toFixed(1)}" text-anchor="end" font-size="11" fill="#7b8a98">${opt.pctY?P(v,1):NN(v,2)}</text>`;}
  const yz=Y(0);svg+=`<line x1="${pl}" y1="${yz}" x2="${w-pr}" y2="${yz}" stroke="#aeb9c2"/>`;
  items.forEach((it,i)=>{const y=Y(it.v),top=Math.min(y,yz),hh=Math.abs(y-yz);const col=it.color||(it.v>=0?"var(--pos)":"var(--neg)");
    svg+=`<rect x="${(X(i)-bw/2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(hh,0.5).toFixed(1)}" fill="${col}" opacity="0.9" rx="1.5"/>`;
    svg+=`<text x="${X(i).toFixed(1)}" y="${h-8}" text-anchor="middle" font-size="10" fill="#7b8a98">${esc(it.label)}</text>`;
  });
  svg+=`</svg>`;return `<div class="chart-wrap">${svg}</div>`;
}
function heatColor(v){
  if(v==null)return "#f1f4f3";
  const cap=0.02,t=Math.max(-1,Math.min(1,v/cap));
  if(t>=0)return `rgba(188,85,74,${0.1+0.62*t})`;      /* 正=红(涨) */
  return `rgba(74,139,104,${0.1+0.62*(-t)})`;           /* 负=绿(跌) */
}
function monthlyHeatmap(mh){
  if(!mh.rows||!mh.rows.length)return `<div class="method-note">无数据</div>`;
  let html=`<div style="overflow-x:auto"><table class="hm"><thead><tr><th>年</th>`+
    ["1","2","3","4","5","6","7","8","9","10","11","12"].map(m=>`<th>${m}月</th>`).join("")+`<th>全年</th></tr></thead><tbody>`;
  mh.rows.forEach(r=>{
    html+=`<tr><td class="y">${r.year}</td>`+
      r.months.map(v=>`<td style="background:${heatColor(v)}">${v==null?"":(v*100).toFixed(1)}</td>`).join("")+
      `<td class="tot" style="background:${heatColor(r.annual==null?null:r.annual/6)}">${r.annual==null?"—":(r.annual*100).toFixed(1)+"%"}</td></tr>`;
  });
  html+=`</tbody></table></div><div class="method-note">单位 %（月度收益）。红=正/绿=负（红涨绿跌），色深表示幅度（±2% 封顶）。</div>`;
  return html;
}

/* ===== 变动徽章 / 指数对比 辅助函数 ===== */
function changeBadge(label,arr,field,unit,dp){
  if(!arr||!arr.length)return "";
  const last=arr[arr.length-1][field];
  if(last==null)return "";
  const prevRow=arr.length>=2?arr[arr.length-2]:null;
  const prev=prevRow?prevRow[field]:null;
  let diffHtml="";
  if(prev!=null){
    const diff=last-prev;
    const arrow=diff>0?"▲":diff<0?"▼":"–";
    const col=diff>0?"var(--pos)":diff<0?"var(--neg)":"var(--muted)";
    const sign=diff>0?"+":"";
    // ★2026-07-30用户要求:变动箭头要标注是相比哪一期(季报口径,通常是上一季度),不能只给个孤零零的箭头
    diffHtml=` <span class="chg-badge" style="color:${col}">${arrow}${sign}${NN(diff,dp)}${unit}</span><span style="color:var(--muted);font-weight:400">（较${esc(prevRow.dt)}）</span>`;
  }
  return `${label} ${NN(last,dp)}${unit}${diffHtml}`;
}
function matchIndexBucket(duration){
  const lib=window.BOND_INDEX_LIB;
  if(!lib)return null;
  if(duration==null)return lib.total;
  if(duration<1)return "CBA00111.CS";
  if(duration<3)return "CBA00121.CS";
  if(duration<5)return "CBA00131.CS";
  if(duration<7)return "CBA00141.CS";
  if(duration<10)return "CBA00151.CS";
  return "CBA00161.CS";
}
function rebaseIndexToFund(points,fundStart){
  if(!points||!points.length)return [];
  let i=points.findIndex(p=>p[0]>=fundStart);
  if(i<0)i=points.length-1;
  const base=points[i][1];
  return points.slice(i).map(p=>[p[0],(1+p[1])/(1+base)-1]);
}
let navZoom=null;   // ★2026-08-05新增:净值走势&动态回撤图的当前缩放区间(null=完整区间)
/* ★2026-08-08 用户需求:净值走势加区间按钮,含【按基金经理任期】切段。
   任期分段直接移植深度页 _manager_seg.py::scan_line_segments() 的 scan-line 算法:
   把所有经理的 start/leave 去重排序成边界点,逐段判定在任者 —— 这样才能把【共管期】切出来。
   ★陷阱20(深度页实测):110037 肉眼数是3段,scan-line 切出来是【7段】(4独任+3共管),
     其中有一段只有 63 天的极短重叠(胡剑+张雅君)极易漏看。所以绝不能按"经理条目"直接切。
   共管期单独标注,不并入任何一人 —— 这是深度页已拍板的口径,这里沿用。 */
function managerSegments(d){
  const mg=(d.head.managers||[]).filter(m=>m.start);
  if(!mg.length)return [];
  const asof=d.head.asof||(d.perf.curve.nav||[]).slice(-1)[0]?.[0];
  const iv=mg.map(m=>({nm:m.nm,s:m.start,e:m.leave||asof,
                       esc:m.escrow||null,es:m.escrow_start||null,ee:m.escrow_leave||null}));
  // ★2026-08-08 代管期必须参与切段(用户追问结构完整性时查出来的)。
  //   Wind 有 F_INFO_ESCROW_FUNDMANAGER 字段:名义经理休产假/借调时,职责由他人"代为履行"。
  //   实测纯债产品池 2457 只中【303 只(12.3%)有代管记录,共 319 条】,
  //   代管期从几个月到【六年半】都有(000074.OF 何秀红→李娜 2019-10~2026-06)。
  //   不切进来的话,按钮上写着名义经理的名字,而那段时间实际管钱的是另一个人 —— 与事实不符。
  //   深度页 _manager_seg.py 原本只把 escrow 当注释、不参与切段,这里补上。
  const bounds=[...new Set(iv.flatMap(x=>{
    const b=[x.s,x.e];
    if(x.esc&&x.es){b.push(x.es); b.push(x.ee||x.e);}
    return b;
  }))].sort();
  const segs=[];
  for(let i=0;i<bounds.length-1;i++){
    const t0=bounds[i],t1=bounds[i+1];
    const act=iv.filter(x=>x.s<=t0&&t1<=x.e);
    if(!act.length||t0===t1)continue;
    // 该段内每位在任者:若其代管期覆盖本段,则实际履职人是代管人
    const who=[],escNote=[];
    act.forEach(x=>{
      const covered=x.esc&&x.es&&x.es<=t0&&t1<=(x.ee||x.e);
      if(covered){who.push(x.esc);escNote.push(`${x.esc} 代 ${x.nm}`);}
      else who.push(x.nm);
    });
    const isEsc=escNote.length>0;
    segs.push({s:t0,e:t1,who,escNote,
               kind:isEsc?"代管":(who.length===1?"独任":"共管"),
               days:Math.round((new Date(t1)-new Date(t0))/86400000)});
  }
  return segs;
}
/* 区间按钮:预设窗口 + 现任经理任职以来 + 逐段任期 */
function navRangeBar(d){
  const navPts=(d.perf.curve.nav||[]).filter(p=>p[1]!=null);
  if(!navPts.length)return "";
  const first=navPts[0][0], last=navPts[navPts.length-1][0];
  const asof=new Date(last);
  const ymd=x=>x.toISOString().slice(0,10);
  const back=n=>{const t=new Date(asof);t.setFullYear(t.getFullYear()-n);return ymd(t);};
  const presets=[
    ["全部",first,last],
    ["今年以来",`${asof.getFullYear()}-01-01`,last],
    ["近1月",FundResearch.monthStart(last,1),last],
    ["近1年",back(1),last],
    ["近3年",back(3),last],
    ["近5年",back(5),last],
  ];
  // 现任经理任职以来(可能多人共管 → 取最早的那位现任)
  const cur=(d.head.managers||[]).filter(m=>m.current&&m.start);
  let curBtn="";
  if(cur.length){
    const s=cur.map(m=>m.start).sort()[0];
    const nm=cur.map(m=>m.nm).join("、");
    curBtn=`<button type="button" class="rng-btn rng-cur${navRangeKey==="cur"?" on":""}"
      data-pb-onclick="setNavRange('cur','${s}','${last}')" title="${esc(nm)} 自 ${s} 起">现任经理任职以来<small>${esc(nm)}</small></button>`;
  }
  const segs=managerSegments(d);
  const segButtons=segs.map((g,i)=>{
    const k="seg"+i;
    const who=g.who.join("、");
    const cls=g.kind==="共管"?"rng-co":(g.kind==="代管"?"rng-esc":"");
    const tip=g.kind==="代管"?`代管期 · ${esc(g.escNote.join("；"))} · ${g.s} ~ ${g.e} · ${g.days}天`
                             :`${g.kind} · ${esc(who)} · ${g.s} ~ ${g.e} · ${g.days}天`;
    return `<button type="button" class="rng-btn rng-seg performance-manager ${cls}${navRangeKey===k?" on":""}"
      data-pb-onclick="setNavRange('${k}','${g.s}','${g.e}')" title="${tip}">
      ${esc(who)}<small>${g.kind}·${g.days}天</small></button>`;
  });
  const segBtns=`<div class="performance-manager-list">${segButtons.slice(-3).join("")}</div>${segButtons.length>3?`<details class="performance-manager-more"><summary>更早任期（${segButtons.length-3}段）</summary><div class="performance-manager-list">${segButtons.slice(0,-3).join("")}</div></details>`:""}`;
  return `<div class="rng-bar performance-presets">
      <span class="rng-lab">区间</span>
      ${presets.map(([lb,a,b])=>`<button type="button" class="rng-btn${navRangeKey===lb?" on":""}" data-pb-onclick="setNavRange('${lb}','${a}','${b}')">${lb}</button>`).join("")}
      ${curBtn}
    </div>`+
    (segs.length?`<div class="rng-bar rng-bar2 unified-performance-tenure">
      <span class="rng-lab performance-control-label">按任期<small>独任 / 共管 / 代管</small></span><div class="performance-tenure-body">${segBtns}</div>
    </div>`:
    // ★全市场纯债有 51 只基金 Wind 无经理记录 —— 必须说明是"没数据"而不是功能坏了
    `<div class="rng-bar rng-bar2"><span class="rng-lab">按任期</span>
      <span class="rng-empty">本基金在 Wind 基金经理表中无任职记录，无法按任期切段（全市场纯债有 51 只属此情况）</span>
    </div>`);
}
let navRangeKey="全部";
function setNavRange(key,s,e){
  navRangeKey=key;
  navZoom={x0:+new Date(s),x1:+new Date(e)};
  refreshNavPerf();
}
function navPerfChart(d){
  const navPts=(d.perf.curve.nav||[]).filter(p=>p[1]!=null);
  if(!navPts.length)return `<div class="method-note">无数据</div>`;
  const selected=navWindowReturns(navPts,navZoom);
  const points=navPts.filter(p=>1+Number(p[1])>0).map(([date,value])=>({date,fund:1+Number(value),benchmark:null}));
  if(selected.nav.length<2)return navRangeBar(d)+'<p class="method-note">所选区间净值不足。</p>';
  const range={start:selected.nav[0][0],end:selected.nav.at(-1)[0]};
  setTimeout(()=>{
    const host=document.getElementById('navPerfWrap');if(!host)return;
    let initial=true;
    bindNavChartZoom(points,d.head.name,'',host,(start,end)=>{
      if(initial){initial=false;return;}
      navZoom={x0:Date.parse(start),x1:Date.parse(end)};navRangeKey=null;
      host.querySelectorAll('.rng-btn.on').forEach(b=>b.classList.remove('on'));
    });
  },0);
  return navRangeBar(d)+renderZoomableNavChart(points,d.head.name,'',{range,axisOffset:1});
}

function zoomNavPerf(t0,t1){
  navZoom={x0:t0,x1:t1};
  navRangeKey=null;            // 手动拖过之后不再高亮任何预设按钮
  refreshNavPerf();
}
function resetNavZoom(){
  navZoom=null;
  navRangeKey="全部";          // 按钮高亮同步复位
  refreshNavPerf();
}
function refreshNavPerf(){
  const wrap=document.getElementById("navPerfWrap");
  if(wrap&&CURRENT)wrap.innerHTML=navPerfChart(CURRENT);
}
let idxZoom=null;   // ★2026-07-30新增:指数对比图的当前缩放区间(null=完整区间)
function idxCompareChart(d,bucketCode){
  const lib=window.BOND_INDEX_LIB,contract=bucketCode==='__contract__'?d.contract_benchmark:null;
  const navPts=(d.perf.curve.nav||[]).filter(p=>p[1]!=null);
  const rawIndex=contract?.series||window.FUND_COMMON_BENCHMARKS?.benchmarks?.[bucketCode]?.series||(lib?.series?.[bucketCode]?.points||[]).map(([date,value])=>[date,1+Number(value)]);
  const error=!contract&&window.PURE_BOND_COMMON_BENCHMARK_ERROR;
  const lastIndexDate=rawIndex.filter(p=>isFiniteValue(p[1])&&Number(p[1])>0).at(-1)?.[0]||"无有效日期";
  const warning=error?`<div class="simulation-warning" role="status">最新公共指数未能加载：${esc(error)}。当前同代码指数历史截止 ${esc(lastIndexDate)}，仅比较实际共同日期，未视为最新。<button type="button" class="text-button" data-pb-common-benchmark-retry data-pb-onclick="retryPureBondComparisonBenchmark()">仅重试公共指数</button></div>`:"";
  const indexMap=new Map(rawIndex.filter(p=>isFiniteValue(p[1])&&Number(p[1])>0).map(([date,v])=>[date,Number(v)]));
  const common=navPts.filter(p=>indexMap.has(p[0])).map(([date,value])=>({date,fund:1+Number(value),benchmark:indexMap.get(date)}));
  if(!common.length)return warning+`<div class="method-note">所选指数与基金无共同有效日期</div>`;
  const selected=rebaseNavPoints(common.filter(p=>!idxZoom||(+new Date(p.date)>=idxZoom.x0&&+new Date(p.date)<=idxZoom.x1)));
  if(!selected.length)return warning+`<div class="method-note">所选区间无共同有效日期</div><button type="button" class="zoom-reset" data-pb-onclick="resetIdxZoom()">↺ 重置缩放</button>`;
  const label=contract?.name||`${lib?.labels?.[bucketCode]||bucketCode}·中债新综合财富指数（研究参照）`;
  const fullX0=+new Date(common[0].date),fullX1=+new Date(common.at(-1).date);
  const actual={x0:+new Date(selected[0].date),x1:+new Date(selected.at(-1).date)};
  const resetBtn=idxZoom?`<button type="button" class="zoom-reset" data-pb-onclick="resetIdxZoom()">↺ 重置缩放</button>`:"";
  return warning+resetBtn+`<div class="method-note">实际共同区间 ${esc(selected[0].date)} — ${esc(selected.at(-1).date)}；首日归一为0%。</div>`+lineChart([
    {name:"基金区间收益",color:"var(--teal)",points:selected.map(p=>[p.date,p.fund-1]),fill:"var(--teal)",sw:3},
    {name:label,color:"var(--gold)",points:selected.map(p=>[p.date,p.benchmark-1]),sw:2}
  ],{h:220,pctY:true,navDisplay:true,forceX:actual,slider:{fullX0,fullX1,onChange:zoomIdxCompare}});
}
function zoomIdxCompare(t0,t1){
  idxZoom={x0:t0,x1:t1};
  refreshIdxCompare();
}
function resetIdxZoom(){
  idxZoom=null;
  refreshIdxCompare();
}
function refreshIdxCompare(){
  const wrap=document.getElementById("idxCompareWrap");
  const sel=document.getElementById("idxBucketSel");
  if(wrap&&CURRENT)wrap.innerHTML=idxCompareChart(CURRENT,sel?sel.value:matchIndexBucket((CURRENT.alloc.duration||[]).slice(-1)[0]&&(CURRENT.alloc.duration||[]).slice(-1)[0].dur));
}
function idxNoteText(duration,bucketCode,d=CURRENT){
  const contract=d?.contract_benchmark;
  if(bucketCode==='__contract__'&&contract)return `当前优先展示${esc(contract.name)}；来源：${esc(contract.source)}。仅展示合同数据有效覆盖期的共同日期。`;
  const lib=window.BOND_INDEX_LIB,matched=matchIndexBucket(duration);
  const matchedLabel=lib&&matched?(lib.labels[matched]||matched):"总值";
  const curLabel=lib?.labels?.[bucketCode]||bucketCode;
  const durDate=(d?.alloc?.duration||[]).slice(-1)[0]?.dt||'日期未记录';
  return `合同基准：${esc(d?.head?.benchmark||'未记录')}。${contract?'可切换至已核验合同基准。':'暂缺可靠合同基准行情。'}当前为研究参照：按最新披露久期${duration!=null?NN(duration,2)+'年':'缺失'}（${esc(durDate)}）匹配「${esc(matchedLabel)}」，当前「${esc(curLabel)}」；这一最新期限匹配不代表全部历史的合同基准。按所选区间首个共同有效日归一。`;
}

function sub(title,rightNote,body){
  return `<div class="subpanel"><div class="subpanel-heading"><h3>${title}</h3>${rightNote?`<span>${rightNote}</span>`:""}</div>${body}</div>`;
}
function panelIntro(eyebrow,title,rightP){
  return `<div class="panel-intro"><div><p class="eyebrow">${eyebrow}</p><h2>${title}</h2></div>${rightP?`<p>${rightP}</p>`:""}</div>`;
}

/* ===== 模块 ===== */
function renderHead(d){
  const h=d.head;
  const st=Object.fromEntries((d.perf.stage||[]).map(s=>[s.stage,s]));
  const styleLast=(d.alloc.style||[]).slice(-1)[0]||{};
  const durLast=(d.alloc.duration||[]).slice(-1)[0]||{};
  const since=st["成立以来"]||{},y1=st["近1年"]||{};
  return `<section class="fund-page">
    <div class="fund-page-hero">
      <div>
        <p class="eyebrow">中长期纯债型基金</p>
        <h1>${esc(h.name||d.code)}<span class="code">${d.code}${h.fullname?" ／ "+esc(h.fullname):""}</span></h1>
        <p class="fund-page-summary">管理人 ${esc(h.corp||"—")} · 现任经理 ${esc((h.cur_managers||[]).join("、")||"—")} · 成立 ${esc(h.setup||"—")} · 数据截至 ${esc(h.asof||"—")}</p>
      </div>
      <dl class="hero-facts">
        <div><dt>业绩比较基准</dt><dd>${esc(h.benchmark||"—")}</dd></div>
        <div><dt>规模(A+C合计)</dt><dd>${h.scale!=null?NN(h.scale,2)+" 亿元":"—"}</dd></div>
        <div><dt>管理费 / 托管费</dt><dd>${h.mgmt_fee!=null?NN(h.mgmt_fee,2)+"% / "+NN(h.cust_fee,2)+"%":"—"}</dd></div>
      </dl>
    </div>
    <div class="fund-page-metrics">
      <div><span>成立以来收益</span><strong class="${since.cum>=0?'pos':'neg'}">${P(since.cum)}</strong></div>
      <div><span>近1年收益</span><strong class="${y1.cum>=0?'pos':'neg'}">${P(y1.cum)}</strong></div>
      <div><span>成立以来最大回撤</span><strong class="neg">${P(since.mdd,2,{preserveSmall:true})}</strong></div>
      <div><span>最新杠杆</span><strong>${styleLast.lev!=null?NN(styleLast.lev,2)+"x":"—"}</strong>${styleLast.dt?`<small>${esc(styleLast.dt)} 季报</small>`:""}</div>
      <div><span>披露反推久期</span><strong>${durLast.dur!=null?NN(durLast.dur,2)+"y":"—"}</strong>${durLast.dt?`<small>${esc(durLast.dt)}</small>`:""}</div>
      <div><span>券种占净值(国/金/企)</span><strong style="font-size:16px">${styleLast.gov!=null?`${NN(styleLast.gov,0)}%/${NN(styleLast.fin,0)}%/${NN(styleLast.corp,0)}%`:"—"}</strong>${styleLast.dt?`<small>${esc(styleLast.dt)} 季报</small>`:""}</div>
    </div>
  </section>`;
}

/* ===== 同类排名(★2026-08-05用户新需求) =====
   数据来自 _peerrank.py,窗口/收益口径与「阶段表现」表严格一致(同一套算法)。
   ★2026-08-05用户要求:去掉原来每个窗口一条的"分位带"图(peerRankBar,含最差/P25/中位/P75/最好
   标尺),说明文字也只保留"已剔除""局限"两条(原「同类范围」「收益口径」两条删去)。
   注:payload 里的 p25/p75/best/worst 字段现在前端不再展示,但保留在数据层不动——
   数据侧留着不碍事,以后想加回分位带不用重跑 build.py。 */
/* ★2026-08-08 路径B访问器:rank/corr 不再内联进每只基金的 js,改从共享层取。
   仍然优先读 d.* —— 自包含单文件导出时是内联的,那种场景要能离线自洽。 */
function getRank(d){
  if(d.perf&&d.perf.peer_rank&&d.perf.peer_rank.length)return d.perf.peer_rank;
  const S=window.RANK_SNAP;return (S&&S[d.code])||[];
}
function getCorr(d){
  if(d.corr&&d.corr.windows)return d.corr;
  const value=window.CORR_SNAP?.[d.code];return value&&value.windows&&typeof value.windows==="object"?value:null;
}
function getIndexCorr(d){return getCorr(d)?.index_windows||d.index_corr;}
/* corr 分片按需加载:只在打开"相关性"tab 时拉本基金所在的那一片(约 640 KB),
   首屏不载 —— 这是路径B的另一半收益(首屏 192->165 KB)。 */
// Keep this renderer usable without fund.js. Share only in-flight requests;
// failed attempts release their script/timer so an explicit retry can recover.
const PB_SHARD_LOADS=new Map();
function loadPBShard(kind,code,src,read,cb){
  const cached=read();
  if(cached){cb(cached,null);return;}
  const key=kind+":"+code,active=PB_SHARD_LOADS.get(key);
  if(active?.status==="pending"){active.callbacks.push(cb);return;}
  const state={status:"pending",error:null,callbacks:[cb]};
  PB_SHARD_LOADS.set(key,state);
  let attempts=0;
  const finish=(value,error)=>{
    if(PB_SHARD_LOADS.get(key)!==state||state.status!=="pending")return;
    state.status=error?"error":"ready";state.error=error;
    const callbacks=state.callbacks.splice(0);
    callbacks.forEach(fn=>fn(value,error));
  };
  const attempt=()=>{
    if(PB_SHARD_LOADS.get(key)!==state||state.status!=="pending")return;
    const available=read();if(available){finish(available,null);return;}
    attempts++;
    // A previous renderer may have left a failed node behind.
    document.querySelector(`script[data-${kind}="${code}"]`)?.remove();
    const sc=document.createElement("script");
    sc.dataset[kind]=code;sc.src=src+"?v="+Date.now();
    let ended=false,timer;
    const settle=(error,retryable=false)=>{
      if(ended)return;ended=true;
      clearTimeout(timer);sc.onload=null;sc.onerror=null;sc.remove();
      if(PB_SHARD_LOADS.get(key)!==state||state.status!=="pending")return;
      if(error&&retryable&&attempts<2){setTimeout(attempt,500);return;}
      finish(error?null:read(),error);
    };
    sc.onload=()=>settle(read()?null:new Error("文件已加载，但未取得有效数据："+src));
    sc.onerror=()=>settle(new Error("网络加载失败："+src),true);
    timer=setTimeout(()=>settle(new Error("数据加载超时："+src),true),20000);
    document.head.appendChild(sc);
  };
  attempt();
}
function pbShardFailure(kind,code,label){
  const error=PB_SHARD_LOADS.get(kind+":"+code)?.error;
  return `<div class="method-note" role="alert"><b>${esc(label)}未能加载。</b>暂时不能据此判断是否有研究结果，未加载不表示数值为零。<br>${esc(error?.message||"请稍后重试。")} <button type="button" class="text-button" data-pb-retry="${kind}" data-pb-code="${esc(code)}">重新加载${esc(label)}</button></div>`;
}
function ensureCorrShard(code,cb){
  loadPBShard("corr",code,"https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pb_corr/"+code+".js",()=>{
    const value=window.CORR_SNAP?.[code];return value&&value.windows&&typeof value.windows==="object"?value:null;
  },(value,error)=>cb(!!value,error));
}
/* Legacy reference renderer. Production duration comes from the versioned
   pure_bond_duration shard. Keep older reference assets explicitly labelled. */
function durKFData(code){
  const value=window.DURKF_STORE?.[code];
  return value&&Array.isArray(value.dates)&&Array.isArray(value.dur)&&value.dates.length===value.dur.length&&value.meta?value:null;
}
function ensureDurKF(code,cb){
  if(!window.DURKF_STORE?.[code]&&window.DURKF_MISS?.[code]){cb(false,null);return;}
  loadPBShard("durkf",code,"https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pb_durkf/"+code+".js",()=>durKFData(code),(value,error)=>cb(!!value,error));
}
/* 优先读取经核验的配对。最多回查四个自然日。 */
function durKFPair(K){
  if(Array.isArray(K.core_evaluation?.points))return K.core_evaluation.points.filter(r=>!r.excluded_reason&&Number.isFinite(r.actual)&&Number.isFinite(r.estimate)).map(r=>({dt:r.report_date,real:r.actual,est:r.estimate,estimate_date:r.estimate_date,gap_days:Math.round((Date.parse(r.report_date)-Date.parse(r.estimate_date))/86400000)}));
  const idx=new Map();K.dates.forEach((d,i)=>idx.set(d,i));
  const out=[];
  (K.truth||[]).forEach(t=>{
    if(t.dur==null||t.dur===""||!Number.isFinite(Number(t.dur))||Number(t.dur)<0||Number(t.dur)>30)return;
    const time=Date.parse(t.dt+"T00:00:00Z");if(!Number.isFinite(time))return;
    for(let k=0;k<=4;k++){
      const day=new Date(time-k*86400000).toISOString().slice(0,10),j=idx.get(day);
      if(j!==undefined&&Number.isFinite(K.dur[j])){out.push({dt:t.dt,real:Number(t.dur),est:K.dur[j],estimate_date:day,gap_days:k});break;}
    }
  });
  return out;
}
function durKFBlock(d){
  const K=durKFData(d.code);
  if(!K){
    const why=(window.DURKF_MISS||{})[d.code];
    return why?`<div class="method-note"><b>本基金没有日频久期估计。</b>${esc(why)}</div>`
              :PB_SHARD_LOADS.get("durkf:"+d.code)?.status==="error"?pbShardFailure("durkf",d.code,"久期日频拟合数据")
              :`<div class="method-note">久期日频拟合数据加载中…</div>`;
  }
  const line=K.dates.map((dt,i)=>[dt,Number.isFinite(K.dur[i])?K.dur[i]:null]).filter(p=>p[0]>="2018-01-01");
  const truth = new Map((K.truth||[]).map(row=>[row.dt,row]));
  durKFPair(K).forEach(row=>truth.set(row.dt,{dt:row.dt,dur:row.real}));
  const tin=[...truth.values()].filter(t=>t.dt>="2018-01-01"&&Number.isFinite(t.dur)&&t.dur>=0&&t.dur<=30);
  const series=[{name:"卡尔曼日频估计",color:"var(--teal)",points:line,dp:2,unit:"年",sw:1.5}];
  if(tin.length)series.push({name:"披露对照（半年频）",color:"var(--gold)",
    points:tin.map(t=>[t.dt,t.dur]),dp:2,unit:"年",sw:0,dots:true});
  const chart=lineChart(series,{h:220,dp:2});
  const pair=durKFPair(K);
  const mafe=pair.length?pair.reduce((a,p)=>a+Math.abs(p.est-p.real),0)/pair.length:null;
  const bias=pair.length?pair.reduce((a,p)=>a+(p.est-p.real),0)/pair.length:null;
  const cards=[["最新久期",NN(K.dur[K.dur.length-1],2)+" 年"],
               ["估计区间",K.meta.d0+" ~ "+K.meta.d1],
               ["输出日期数",K.dates.length.toLocaleString()],
               ["可配对披露",pair.length+" 期"],
               ["平均绝对误差",mafe==null?"—":NN(mafe,3)+" 年"],
               ["平均偏差",bias==null?"—":(bias>=0?"+":"")+NN(bias,3)+" 年"]];
  const grid=`<div class="metric-grid-in" style="grid-template-columns:repeat(6,1fr);margin-top:12px">`+
    cards.map(([k,v])=>`<div class="rmetric"><span>${k}</span><strong>${v}</strong></div>`).join("")+`</div>`;
  const fl=Object.entries(K.flags||{}).filter(([,v])=>v).map(([k])=>k);
  const bound=K.duration_bounds?.at(-1),quality=K.quality?.at(-1);
  const ambiguous=quality?.duplicate_proxy_active&&Array.isArray(bound)&&bound.length===2&&bound.every(Number.isFinite);
  const warning=ambiguous?`<p class="method-note" data-duration-identification>两条债券代理近期收益相同，无法仅靠净值区分。保持其他估计不变时，最新久期可能落在 <strong>${NN(bound[0],2)}—${NN(bound[1],2)} 年</strong>；这是条件范围，不是置信区间，单点估计不能当成真实久期。</p>`:"";
  const method=window.FundResearch?.durationM2;
  const m2=method?.matches(K.meta),carry=method?.carry(K.meta,K.dates.at(-1)),inputs=method?.inputCarry(K.meta,K.dates.at(-1));
  const rows=[`<div class="fg-row"><b>模型估计</b><span>${m2?'M2 按复权净值、12 条债券财富指数及动态修正久期估计。历史曲线含事后重建。':'历史版卡尔曼净值估计，非当前 M2 结果。'}${carry?esc(carry):''}${inputs?esc(inputs):''}</span></div>`,
    `<div class="fg-row"><b>披露对照</b><span>由半年报或年报利率敏感性反推，仅作事后对照。估计日期最多早 4 个自然日。</span></div>`];

  rows.push(`<div class="fg-row" data-bond-all-scope><b>覆盖范围</b><span>全部纯债组合，A/C等份额共用结果；不按规模、开放方式等筛选。保留有效净值样本及披露对照的日期、数值检查。</span></div>`);
  return warning+chart+grid+`<div class="factor-glossary" style="margin-top:14px">${rows.join("")}</div>`;
}
function refreshDurKF(){
  const w=document.getElementById("durkfWrap");
  if(w&&CURRENT)w.innerHTML=durKFBlock(CURRENT);
}
function peerRankBlock(d){
  if(window.WarmPerformance) return window.WarmPerformance.peer({code:d.code},(d.perf.curve.nav||[]).map(p=>({date:p[0]})));
  const rows=getRank(d);
  if(!rows.length)return `<div class="method-note">同类排名数据未生成（需重跑 build.py）。</div>`;
  let tbl=`<div class="rt-wrap"><table class="rt pb-rank-table"><thead><tr>
      <th>窗口</th><th>区间</th><th>本基金收益</th><th>同类排名</th><th>击败同类</th><th>分档</th><th>同类中位</th></tr></thead><tbody>`;
  rows.forEach(r=>{
    const qcls=r.pctl>=0.5?"value-positive":"value-negative";
    tbl+=`<tr><td>${esc(r.label)}</td><td class="pr-range">${esc(r.d0)} ~ ${esc(r.d1)}</td>
      <td class="${pcls(r.fund_ret)}">${P(r.fund_ret)}</td>
      <td><b>${r.rank}</b> <span class="pr-dim">/ ${r.n}</span></td>
      <td class="${qcls}">${P(r.pctl,1)}</td><td>${esc(r.quartile)}</td>
      <td>${P(r.p50)}</td></tr>`;
  });
  tbl+=`</tbody></table></div>`;
  return tbl;
}
/* ===== 阶段表现(★2026-08-07用户需求:原来只有 收益率/最大回撤/年化 三列,
   现补齐 区间 · 累计收益 · 年化收益 · 年化波动 · 最大回撤 · Sharpe · Calmar) =====
   口径全部在 _metrics.py::_seg_return_mdd,与 _cfg.perf_metrics 一致
   (收益按日历年化CAGR、波动按实际观测频率年化 opy=min(n/yrs,252))。
   短窗口(<300自然日,即近1月/3月/6月/今年以来)的 年化收益/Sharpe/Calmar 是外推值,
   沿用原计算口径并直接展示数值。 */
function stageTable(rows){
  if(!rows.length)return `<div class="method-note">阶段表现数据未生成（需重跑 build.py）。</div>`;
  let tbl=`<div class="rt-wrap"><table class="rt stage-tbl"><thead><tr>
      <th>阶段</th><th>区间</th><th>累计收益</th><th>年化收益</th><th>年化波动</th>
      <th>最大回撤</th><th>Sharpe</th><th>Calmar</th></tr></thead><tbody>`;
  rows.forEach(s=>{
    tbl+=`<tr><td>${esc(s.stage)}</td>
      <td>${s.d0?`<span class="pr-range">${esc(s.d0)} ~ ${esc(s.d1)}</span><br><span class="pr-dim">${s.n} 个净值日</span>`:"—"}</td>
      <td class="${pcls(s.cum)}"><strong>${P(s.cum)}</strong></td>
      <td>${P(s.ann)}</td>
      <td>${P(s.vol)}</td>
      <td class="${s.mdd!=null?"value-negative":""}">${P(s.mdd,2,{preserveSmall:true})}</td>
      <td>${NN(s.sharpe)}</td>
      <td>${NN(s.calmar)}</td></tr>`;
  });
  tbl+=`</tbody></table></div><p class="method-note">本表Sharpe：Rf=1.5%/年；通用业绩表Rf=0%/年，不能直接横比。不足年限的收益保留在可得历史；短期年化指标仅作辅助。</p>`;
  return tbl;
}

function annualPeerRankBlock(perf){
  const rows=(perf.annual_rank_metrics||perf.annual||[]).filter(row=>row.end).slice().reverse();
  if(!rows.length)return '';
  const ranks=new Map((perf.annual_peer_ranks||[]).map(r=>[r[0],r]));
  const yearToDate=(perf.annual_peer_as_of||rows[0]?.end||'').slice(0,4);
  return `<div class="rt-wrap"><table class="rt stage-tbl" data-pb-annual-ranks><thead><tr>
    <th>年度</th><th>收益率</th><th>年化波动率</th><th>最大回撤</th><th>夏普</th><th>卡马</th><th>同类收益排名</th>
    </tr></thead><tbody>${rows.map(r=>{
      const rank=ranks.get(r.year);
      const label=String(r.year)===yearToDate?`${r.year}年迄今`:String(r.year);
      const ranking=rank&&rank[1]===r.end?`<b>${rank[2]}</b> / ${rank[3]}`:'—';
      return `<tr><td>${label}${r.partial?'<br><span class="pr-dim">年初净值不足</span>':''}
        <br><span class="pr-dim">截至 ${esc(r.end)}</span></td>
        <td class="${pcls(r.cum)}">${P(r.cum)}</td><td>${P(r.vol)}</td>
        <td class="value-negative">${P(r.mdd,2,{preserveSmall:true})}</td>
        <td>${NN(r.sharpe)}</td><td>${NN(r.calmar)}</td><td>${ranking}</td></tr>`;
    }).join('')}</tbody></table></div>
    <p class="method-note">以复权净值计算；夏普、卡马使用年化收益，夏普的无风险利率为 1.5%／年。收益排名按现行长债／短债分类、每基金一个份额，同年同日且净值覆盖完整才入榜，未纳入已退出现行目录的产品。样本不足或排名资料未就绪时留空。</p>`;
}

function renderPerf(d, initialRange=null){
  if(initialRange){navRangeKey=null;navZoom={x0:Date.parse(initialRange.start),x1:Date.parse(initialRange.end)};}
  const p=d.perf;
  const navChart=`<div id="navPerfWrap">${navPerfChart(d)}</div>`;
  const annualRows=p.annual||[], lastYear=annualRows.at(-1);
  const annualEnd=lastYear?.end || p.curve?.nav?.at(-1)?.[0];
  const annBar=window.WarmPerformance?.annualSeriesChart ? window.WarmPerformance.annualSeriesChart(annualRows.map(a=>({
    year:a.year,value:a.cum,start:a.start,end:a.end,partial:a.partial||String(a.year)===annualEnd?.slice(0,4)
  })),annualEnd) : barChart(annualRows.map(a=>({label:a.year+(a.partial?"*":""),v:a.cum})),{h:200,pctY:true});
  const stageTbl=stageTable(p.stage||[]);
  const durLast=(d.alloc.duration||[]).slice(-1)[0]||{};
  const lib=window.BOND_INDEX_LIB;
  let idxHtml=`<div class="method-note">指数库未加载（缺 data/bond_index_lib.js）</div>`;
  if(lib||d.contract_benchmark){
    const defBucket=d.contract_benchmark?"__contract__":matchIndexBucket(durLast.dur)||lib.total;
    const codes=[...(d.contract_benchmark?["__contract__"]:[]),...(lib?[lib.total,...lib.buckets]:[])];
    const opts=codes.map(c=>`<option value="${c}"${c===defBucket?" selected":""}>${esc(c==="__contract__"?d.contract_benchmark.name:lib.labels[c]||c)}</option>`).join("");
    idxHtml=`<select class="period" id="idxBucketSel" data-pb-onchange="switchIndexBucket(this.value)">${opts}</select>
      <div id="idxCompareWrap" style="margin-top:12px">${idxCompareChart(d,defBucket)}</div>
      <div class="method-note" id="idxCompareNote">${idxNoteText(durLast.dur,defBucket,d)}</div>`;
  }
  return `<p class="tab-lead">净值走势 · 动态回撤 · 年度表现 · 阶段表现 · 月度表现 · 同类排名 · 指数对比</p>`+
    `${/* ★2026-09-01 版式重排(用户拍板"方案B+c"):
          原来 ①净值走势 与 ②年度表现 并排,②内容只有 256px 却被等高网格拉到 473px,
          白空 217px;而 ⑤同类排名 7列×4行、内容高 265px 却独占整行 1180px,又宽又扁。
          改成:①独占整行(净值图 528→1126 宽,13年走势看得清)、②与⑤并排(256 vs 265 天然等高)。
          ③阶段表现(8列)/④月度表现(14列热力图) 压到半幅必横滚,仍保持整行不动。 */""}
    ${sub("净值走势与区间回撤","区间首日净值 = 1",navChart).replace('class="subpanel"','class="subpanel unified-performance-panel"')}
    <div class="two-column">
      ${sub("年度表现","分年度收益率",annBar)}
      ${sub("同类排名","当前同类产品 · 相同净值截止日",peerRankBlock(d))}
    </div>
    ${sub("历年同类排名","自然年度风险收益 · 同类收益名次",annualPeerRankBlock(p))}
    ${sub("阶段表现","区间 · 累计收益 · 年化收益 · 年化波动 · 最大回撤 · Sharpe · Calmar",stageTbl)}
    ${sub("月度表现","年 × 月收益热力图",monthlyHeatmap(p.monthly))}
    ${sub("指数对比","vs 中债新综合财富指数（按久期匹配期限档）",idxHtml)}`;
}

function pureBondAssetRows(style) {
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  return style.map(row => {
    if (row.bond_denominators_status !== 'same_report_typed') return {...row};
    const fixed = row.fixed_income_total_including_abs;
    // One fixed-income band retains the known amount and its report scope.
    return {...row, bond:finite(fixed) ? fixed : row.bond_total_excluding_abs,
      asset_bond_scope:finite(fixed) ? 'including_abs' : 'excluding_abs'};
  });
}

function nonpositiveAssetNav(row){
  return Number.isFinite(row.na) && row.na<=0;
}
function quarterStackReadout(row,keys,assetAllocation){
  if(nonpositiveAssetNav(row) && (assetAllocation || row.denominator_basis==='nav'))return '<div>本期净资产非正，占净资产构成留空。以上为来源记录的比率。</div>';
  if(!keys.some(k=>row[k]<0))return '';
  const positive=keys.reduce((sum,k)=>sum+(row[k]>0?row[k]:0),0);
  const signed=keys.reduce((sum,k)=>sum+(Number.isFinite(row[k])?row[k]:0),0);
  const total=assetAllocation
    ?`报告总资产／净资产：${Number.isFinite(row.lev)?NN(row.lev*100,2)+'%':'—'}`
    :`报告持债合计：${Number.isFinite(row.report_total)?NN(row.report_total,4)+'%':'—'}`;
  const digits=assetAllocation?2:4;
  return `<div>负值按来源列示，仅正值计入色带。</div><div>绘图正项合计：${NN(positive,digits)}%<br>已披露分项带符号合计：${NN(signed,digits)}%<br>${total}</div>`;
}
function renderAlloc(d,options={}){
  const style=pureBondAssetRows(d.alloc.style||[]);
  const partial=style.filter(r=>r.asset_bond_scope==='excluding_abs');
  const names=partial.length?{...ACN,bond:'债券及ABS（已披露部分）'}:ACN;
  const assetChart=stackArea(style,AKEYS,{h:220,assetAllocation:true,colors:AC,names,refLine:100,bottomKeys:["cash","othasset"],matchMiniAxes:true,emptyLegendLabel:"无正值"});
  const flagged=style.filter(row=>nonpositiveAssetNav(row)||AKEYS.some(k=>row[k]<0)).length;
  const note=flagged?`<p class="method-note">${flagged} 期含负值或净资产非正。选中对应季度可核对原始比例。正净资产季度仅堆叠正值，净资产非正的季度留空。</p>`:'';
  return sub("资产分布","各季度末披露快照 · 占净资产，可超过100% · 空白季度无可画数据",assetChart+note)+
    (options.includeDuration===false?"":sub("日频久期估计","年",`<div id="durkfWrap">${durKFBlock(d)}</div>`));
}


function pureBondCreditDisplayStyle(style){
  const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
  return style.map(row=>{
    const enterprise=finite(row.enterprise_detail)?row.enterprise_detail:finite(row.enterprise)?row.enterprise:null;
    const cp=finite(row.commercial_paper)?row.commercial_paper:null;
    const mtn=finite(row.medium_term_note)?row.medium_term_note:null;
    const out={...row,enterprise_detail:enterprise,cp:null,mtn:null};
    if(finite(row.corp)){out.enterprise=null;return out;}
    // The three explicitly named classes are disjoint within the same report.
    // Keep unverified corporate scope separate rather than assuming it is a child.
    if(!finite(row.unscoped_corporate)){
      if([enterprise,cp,mtn].every(finite)){
        out.corp=enterprise+cp+mtn;out.enterprise=null;
        out.credit_parent_source='same_report_enterprise_cp_mtn';
      }else{out.enterprise=enterprise;out.cp=cp;out.mtn=mtn;}
    }
    return out;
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
    const out = {dt:r.dt, na:r.na, denominator, denominator_basis:basis, enterprise_detail:r.enterprise_detail, commercial_paper_detail:r.commercial_paper, medium_term_note_detail:r.medium_term_note, credit_parent_known:finite(r.corp), credit_partial:!finite(r.corp)&&[r.enterprise_detail,r.commercial_paper,r.medium_term_note].some(finite), denominator_missing:!valid,
      known_numerators:keys.filter(k=>finite(r[k])), denominator_status:typed ? 'same_report_typed' : 'legacy_fixed_income'};
    keys.forEach(k => {out[k] = valid && finite(r[k]) ? r[k]/denominator*100 : null;});
    const total = basis === 'nav'
      ? r.bond_source_scope === 'bonds_excluding_abs' && finite(r.bond)
        ? r.bond + (finite(r.absv) ? r.absv : 0)
        : r.bond_denominators_status === 'same_report_typed'
        ? (finite(r.fixed_income_total_including_abs) ? r.fixed_income_total_including_abs : r.bond_total_excluding_abs)
        : r.bond
      : denominator;
    const known = keys.filter(k=>k!=='other' && finite(out[k])).reduce((sum,k)=>sum+out[k],0);
    const scaledTotal = valid && finite(total) ? total/denominator*100 : null;
    out.report_total = scaledTotal;
    out.other = finite(scaledTotal) && scaledTotal-known>=-.0003 ? Math.max(0,scaledTotal-known) : null;
    out.total_conflict = finite(scaledTotal) && scaledTotal-known<-.0003;

    return out;
  });
}
function pureBondStructurePanel(d,basis){
  const displayStyle=pureBondCreditDisplayStyle(d.alloc.style||[]);
  const keys=SKEYS.filter(k=>basis!=='bonds'||k!=='absv');
  const extra=['cp','mtn'].filter(k=>displayStyle.some(r=>typeof r[k]==='number'&&Number.isFinite(r[k])));
  keys.splice(keys.indexOf('unscoped_corporate'),0,...extra);
  const bStyle=pureBondStructureRows(displayStyle,basis,keys);
  const last=bStyle.at(-1),source=displayStyle.at(-1);
  const label={fixed_income:'固定收益投资市值（含ABS）',bonds:'债券市值（不含ABS）',nav:'基金净资产'}[basis];
  const valid=v=>typeof v==='number'&&Number.isFinite(v);
  const chart=bStyle.length?stackArea(bStyle,keys,{h:320,colors:SC,names:SCN,refLine:100,coverageRemainder:true,emptyPercentZero:true}):'<div class="method-note">无报告期数据</div>';
  const missingPeriods=bStyle.filter(r=>r.denominator_missing).length;
  const conflicts=bStyle.filter(r=>r.total_conflict);
  const note=last?`<p class="method-note" data-bond-denominator>最新报告期 ${esc(last.dt)} · 分母：${label}${basis==='nav'?'':valid(last.denominator)?'，占净值 '+NN(last.denominator,4)+'%':'—'}。${basis==='bonds'?'本口径不包含ABS。':''}${basis==='nav'?`图示持债合计 ${valid(last.report_total)?NN(last.report_total,2)+'%':'—'}；同报告期基金杠杆 ${valid(source?.lev)?NN(source.lev*100,2)+'%':'—'}。色带为持债比例。`:missingPeriods?` ${missingPeriods}期分母缺失，内部比例显示“—”。`:''}</p>`:'';
  const emptyPercent=last?.denominator_missing?'—':'0.00%';
  const summary=last?'<div class="metric-grid-in" style="grid-template-columns:repeat(4,1fr)">'+keys.filter(k=>k!=='other'&&!(k==='enterprise'&&valid(last.corp))&&!(k==='unscoped_corporate'&&!valid(source?.unscoped_corporate)&&(valid(source?.corp)||valid(source?.enterprise)))).map(k=>`<div class="rmetric"><span>${SCN[k]}</span><strong>${k==='enterprise'&&valid(source?.enterprise_detail)&&valid(source?.corp)?'计入信用债':valid(last[k])?NN(last[k],2)+'%':emptyPercent}</strong></div>`).join('')+'</div>':'';
  const creditDetails=source&&['enterprise_detail','commercial_paper','medium_term_note'].some(k=>valid(source[k]))?'<details class="selection-method"><summary>信用债细项 · 占基金净值</summary><div class="metric-grid-in" style="grid-template-columns:repeat(3,1fr)">'+[['enterprise_detail','企业债'],['commercial_paper','短期融资券'],['medium_term_note','中期票据']].map(([k,label])=>`<div class="rmetric"><span>${label}</span><strong>${valid(source[k])?NN(source[k],4)+'%':'0.00%'}</strong></div>`).join('')+'</div></details>':'';
  const conflictNote=conflicts.length?`<p class="method-note">${conflicts.length}期已知券种合计与报告总额不一致，保留原数值供核对，未按100%调整。</p>`:'';
  const flagged=bStyle.filter(r=>keys.some(k=>r[k]<0) || (basis==='nav'&&nonpositiveAssetNav(r))).length;
  const signedNote=flagged?`<p class="method-note">${flagged}期含负比例或非正净资产。选中季度可核对带符号的比例和报告合计；负比例不绘成色带。</p>`:'';
  return note+conflictNote+chart+signedNote+summary+creditDetails;
}
function switchPureBondBasis(basis){
  const host=document.getElementById('pureBondStructureChart');
  if(CURRENT&&host&&['fixed_income','bonds','nav'].includes(basis))host.innerHTML=pureBondStructurePanel(CURRENT,basis);
}
function defaultPureBondBasis(){return 'nav';}
function renderBondStruct(d,{deferHoldings=false}={}){
  const initialBasis=defaultPureBondBasis();
  const structureControls=`<label>显示口径 <select class="period" aria-label="券种分布口径" data-pb-onchange="switchPureBondBasis(this.value)"><option value="fixed_income"${initialBasis==='fixed_income'?' selected':''}>占固定收益市值（含资产支持证券）</option><option value="bonds"${initialBasis==='bonds'?' selected':''}>占债券市值（剔除资产支持证券）</option><option value="nav"${initialBasis==='nav'?' selected':''}>占基金净值</option></select></label>`;
  const structureBody=`<div id="pureBondStructureChart">${pureBondStructurePanel(d,initialBasis)}</div>`;
  const main=sub("券种分布","按报告期和所选分母展示",structureControls+structureBody);
  if(deferHoldings) return main+'<div data-pb-holdings-status></div><div data-pb-holdings-body></div>';
  return main+renderPureBondHoldingSections(d);
}
function renderPureBondHoldingSections(d, reportDate){
  const bonds=d.bonds||[];
  const index=bonds.findIndex(period=>period.dt===reportDate);
  const selected=index<0?bonds.length-1:index;
  const last=bonds[selected];
  let holdHtml='<p class="method-note">当前没有取得重仓债券明细。</p>';
  if(last){
    const opts=bonds.map((b,i)=>`<option data-report-date="${esc(b.dt)}" value="${i}"${i===selected?" selected":""}>${b.dt}（${b.n}只，全部披露合计${NN(b.wt_sum,1)}%）</option>`).join("");
    holdHtml=`<label>报告期 <select class="period" id="bondPeriod" data-pb-onchange="switchBondPeriod(this.value)">${opts}</select></label><div id="bondTbl" style="margin-top:12px">${bondTable(last)}</div>`;
  }
  let concHtml='<p class="method-note">当前没有取得季度数据。</p>';
  if(bonds.length){
    concHtml=lineChart([{name:"可得非ABS债券前五/净资产",color:"var(--teal)",points:bonds.map(b=>{
      const total=disclosedBondTotals(b).top5;
      return [b.dt,total===null?null:total/100];
    }),fill:"var(--teal)",sw:2.6}],{h:190,pctY:true,dp:1})+
      '<p class="method-note">按基金净资产计算。资产支持证券（ABS）单列；缺少或无法确认券种时保留缺项。</p>';
  }
  return sub("重仓债券","按报告期查看",holdHtml)+sub("前五只债券占比","可得披露口径 · 占基金净资产",concHtml);
}
function disclosedBondTotals(period) {
  const rows=period.bonds||[], valid=v=>typeof v==='number'&&Number.isFinite(v);
  const isABS=b=>b.scode==='100003008'||/资产支持|资产证券化|\bABS\b/i.test([b.sectype,b.scode_nm,b.btype].filter(Boolean).join(' '));
  const knownBond=b=>!isABS(b)&&(b.bcode==='100003000'||/债|票据|存单/.test([b.sectype,b.btype].filter(Boolean).join(' ')));
  const sum=xs=>xs.length&&xs.every(b=>valid(b.wt))?xs.reduce((n,b)=>n+b.wt,0):null;
  const ranked=rows.filter(knownBond).slice().sort((a,b)=>(b.wt??-Infinity)-(a.wt??-Infinity));
  const unknown=rows.filter(b=>!knownBond(b)&&!isABS(b)).length;
  return {top5:unknown?null:sum(ranked.slice(0,5)),top5_count:Math.min(5,ranked.length),abs:sum(rows.filter(isABS)),all:sum(rows),unknown};
}
function turnoverChart(bonds){
  const rows=bonds.map(b=>{
    if(b.turnover_available===false)return {dt:b.dt,neu:null,add:null,cut:null,clr:null};
    let neu=0,add=0,cut=0;
    (b.bonds||[]).forEach(x=>{
      if(!x.chg)return;
      if(x.chg.includes("新进"))neu++;
      else if(x.chg==="加仓")add++;
      else if(x.chg==="减仓")cut++;
    });
    return {dt:b.dt,neu,add,cut,clr:(b.cleared||[]).length};
  });
  if(!rows.some(r=>r.neu!==null))return '<p class="method-note">暂无连续两期可比名单。</p>';
  return lineChart([
    {name:"新出现于披露",color:"var(--f-curve)",points:rows.map(r=>[r.dt,r.neu]),dots:true},
    {name:"披露权重增加",color:"var(--f-level)",points:rows.map(r=>[r.dt,r.add]),dots:true},
    {name:"披露权重减少",color:"var(--f-slope)",points:rows.map(r=>[r.dt,r.cut]),dots:true},
    {name:"不再出现于披露",color:"var(--f-default)",points:rows.map(r=>[r.dt,r.clr]),dots:true}
  ],{h:190,dp:0,floor:0,integerTicks:true,breakOnMissing:true,
    forceX:{x0:Date.parse(rows[0].dt),x1:Date.parse(rows.at(-1).dt)}});
}
function bondTable(period){
  // Only the grade is shown; original ratings and dated sources stay in the data.
  const rat=b=>b.rating?esc(b.rating.split('（')[0].replace(/pi$/i,'')):'—';
  // 主体类型:企业性质为主,城投/次级另加小标签
  const nat=b=>{
    if(!b.nature&&!b.muni) return "—";
    let t=b.nature?esc(b.nature):"—";
    if(b.muni==="是") t+=`<span class="btag" style="background:#f6e7c9;color:#8a6412">城投</span>`;
    if(b.sub==="是")  t+=`<span class="btag" style="background:#e7ddf3;color:#5b3f8a">次级</span>`;
    return t;
  };
  const columns=[9,13,9,7,7,10,23,10,12];
  const head=`<div class="rt-wrap"><table class="rt pb-bond-table"><colgroup>${columns.map(width=>`<col style="width:${width}%">`).join("")}</colgroup><thead><tr><th>债券代码</th><th>债券名称</th><th>券种</th>`+
    `<th>剩余期限</th><th>评级</th><th>主体类型</th><th>发行人</th><th>市值占净值</th><th>环比</th></tr></thead><tbody>`;
  const rows=period.bonds.map(b=>
    `<tr><td style="font-family:ui-monospace,Consolas">${esc(b.code)}</td>`+
      `<td>${esc(b.name||"—")}</td>`+
      `<td>${esc(b.btype||b.sectype||"—")}</td>`+
      `<td>${b.ptm==null?"—":NN(b.ptm,2)+" 年"}</td>`+
      `<td>${rat(b)}</td>`+
      `<td style="font-size:11px">${nat(b)}</td>`+
      `<td style="font-size:11px;color:var(--muted)">${esc((b.issuer||"—").split("（名录参考：")[0])}</td>`+
      `<td><b>${NN(b.wt,2)}%</b></td>`+
      `<td style="color:var(--muted);font-size:11px">${esc((b.chg||"—").replace(/疑似新进|新进/g,"新出现于披露").replace(/加仓/g,"披露权重增加").replace(/减仓/g,"披露权重减少").replace(/清仓/g,"不再出现于披露"))}</td></tr>`
  );
  const miss=period.attr_miss?`<b>本页有 ${period.attr_miss} 条持仓未匹配到个券属性</b>（属性列显示「—」）；全样本命中率：持仓行 99.82%、按权重 99.85%，未命中集中在 2024 年后新券。`:"";
  const tail=`</tbody></table></div>`;
  // Some historical disclosures contain many rows; retain every row on expansion.
  const previewRows=8;
  const table=values=>head+values.join("")+tail;
  const h=rows.length<=previewRows?table(rows):
    `<div class="research-table-preview" data-table-total="${rows.length}" data-table-preview="${previewRows}" style="--research-table-columns:9">${table(rows.slice(0,previewRows))}<details class="research-table-more"><summary><span class="table-more-closed">展开其余 ${rows.length-previewRows} 条持仓（本期共 ${rows.length} 条）</span><span class="table-more-open">收起明细，仅显示前 ${previewRows} 条持仓</span></summary>${table(rows.slice(previewRows))}</details></div>`;
  const sums=disclosedBondTotals(period),show=v=>v===null?'—':NN(v,2)+'%';
  return `<div class="method-note">报告期 ${esc(period.dt)}；可得非ABS债券前五/净资产 ${show(sums.top5)}；ABS披露合计/净资产 ${show(sums.abs)}；全部披露合计/净资产 ${show(sums.all)}；券种未匹配 ${sums.unknown}只。名单变化对比相邻可得披露期，不代表实际买卖。</div>`+h+(period.source_note?`<div class="method-note">${esc(period.source_note)} 公告日 ${esc(period.announcement_date||"—")}</div>`:"")+(miss?`<div class="method-note">${miss}</div>`:"");
}

const CWL={"1m":"近1月","2m":"近2月","3m":"近3月","6m":"近6月","ytd":"今年以来","1y":"近1年","3y":"近3年","5y":"近5年","all":"成立以来"};
function renderCorr(d){
  let fundHtml=`<div class="method-note">无相关性数据</div>`;
  const CO=getCorr(d);
  // A transport failure cannot establish that the fund has no research result.
  if(!CO&&d.code){
    if(PB_SHARD_LOADS.get("corr:"+d.code)?.status==="error"){
      fundHtml=pbShardFailure("corr",d.code,"相关性数据");
    }else{
      setTimeout(()=>{
        const panel=document.querySelector('.fund-tab-panel[data-panel="corr"]');
        if(!panel||CURRENT!==d)return;
        ensureCorrShard(d.code,()=>{
          if(CURRENT!==d||document.querySelector('.fund-tab-panel[data-panel="corr"]')!==panel)return;
          panel.innerHTML=renderCorr(CURRENT);
        });
      },0);
      fundHtml=`<div class="loading-state">加载相关性数据 …</div>`;
    }
  }
  if(CO&&CO.windows){
    const wins=Object.keys(CO.windows).filter(k=>CO.windows[k].pos&&CO.windows[k].pos.length);
    const def=wins.includes("3y")?"3y":wins[wins.length-1];
    const opts=wins.map(k=>`<option value="${k}"${k===def?" selected":""}>${CWL[k]||k}</option>`).join("");
    // ★2026-08-07:补口径说明。这个榜单原来会被同一产品的多个份额刷屏(实测近1年负相关top15里
    // 某只纯债的A/C/E三个份额同时占榜,15个席位实际只有约7个产品),现已按产品口径去重。
    fundHtml=`<select class="period" aria-label="全市场基金相关性窗口" id="corrWin" data-pb-onchange="switchCorrWin(this.value)">${opts}</select><div id="corrTbl" style="margin-top:12px">${corrTable(CO.windows[def])}</div>`
      +`<div class="method-note">
        从全市场公募基金的 Wind 初始份额中筛选，按基金全称剔除自身其他份额。<br>
        使用日复权净值收益，按原研究方法对基金单日涨跌幅作 ±10% 截尾。缺失不补。<br>
        共同观察数下限为区间自然日数 × 5/7 × 60% 向下取整，最少 10 日。
      </div>`;
  }
  let idxHtml=`<div class="method-note">无相关性数据</div>`;
  const IC=getIndexCorr(d);
  if(IC){
    const wins=Object.keys(IC).filter(k=>IC[k].pos&&IC[k].pos.length);
    const def=wins.includes("3y")?"3y":wins[wins.length-1];
    const opts=wins.map(k=>`<option value="${k}"${k===def?" selected":""}>${CWL[k]||k}</option>`).join("");
    idxHtml=`<select class="period" aria-label="债券指数相关性窗口" id="indexCorrWin" data-pb-onchange="switchIndexCorrWin(this.value)">${opts}</select><div id="indexCorrTbl" style="margin-top:12px">${indexCorrTable(IC[def])}</div>`;
  }
  return `<h2 class="sr-only">全市场基金与债券指数相关性</h2>`+
    `<div class="two-column">
      ${sub("全市场基金","日收益相关系数降序",fundHtml)}
      ${sub("债券指数","财富与全价 · 按系数降序",idxHtml)}
    </div>`;
}
function corrTable(win){ return pbPairedTable(win,false); }
function indexCorrTable(win){ return pbPairedTable(win,true); }
function pbPairedTable(win,index){
  if(!win?.pos?.length)return `<div class="method-note">该窗口没有足够的共同样本。</div>`;
  let h=`<div class="rt-wrap"><table class="rt rv-pb-pairs"><thead><tr><th>${index?"指数 / 口径":"基金 / 管理人"}</th><th>相关系数 / 共同样本</th></tr></thead><tbody>`;
  for(const r of win.pos.slice(0,12)){
    const sample=Number.isInteger(r.n)?`<span class="rv-sample-count">${r.n} 日</span>`:"";
    const dates=r.actual_start && r.actual_end ? `<span>${esc(r.actual_start)}</span> <wbr><span>至 ${esc(r.actual_end)}</span>`
      : r.actual_end ? `观测截至 ${esc(r.actual_end)}` : "未记录共同日期";
    h+=`<tr><td><b>${esc(r.nm||r.code)}</b><small class="rv-peer-meta">${esc(r.code)} · ${esc((index?r.koujing:r.corp)||"—")}</small></td><td><span class="rv-pair-value"><b>${NN(r.corr,3)}</b> ${sample}</span><small class="rv-pair-dates">${dates}</small></td></tr>`;
  }
  return h+`</tbody></table></div><div class="method-note">${esc(win.start||"—")} 至 ${esc(win.end||"—")} · 达标 ${win.n_valid??"—"} ${index?"条指数":"只基金"}，至少 ${win.min_obs||"—"} 个共同观察日。${index?"财富和全价分别计算，不纳入净价。":""}</div>`;
}

/* 瀑布图(收益贡献分解) —— 照抄深度页 因子正交化版/index.html::waterfall() 的设计,
   利率/斜率/凸度/信用/违约/Alpha 逐项累加,末尾"合计"柱单独显示总和。
   ★2026-07-30用户要求删掉"残差"柱(理论上恒等于0,OLS回归带常数项时残差和必为0,
   参见对话里已验证过的解释)——"合计"柱直接取自contrib.total,不依赖是否画出残差柱,删掉不影响合计数值的正确性。 */
function waterfallChart(contrib,opt={}){
  const w=Math.min(opt.w||700,Math.max(250,(window.innerWidth||774)-74)),h=opt.h||220,pl=44,pr=14,pt=16,pb=30,pw=w-pl-pr,ph=h-pt-pb;
  const comps=[["利率",contrib.level,"var(--f-level)"],["斜率",contrib.slope,"var(--f-slope)"],
    ["凸度",contrib.curve,"var(--f-curve)"],["信用",contrib.credit,"var(--f-credit)"],
    ["违约",contrib.default,"var(--f-default)"],["Alpha",contrib.alpha,"var(--muted)"]];
  let cum=0;const steps=[];
  comps.forEach(([n,v,col])=>{v=v||0;steps.push({n,v,col,f:cum,t:cum+v});cum+=v;});
  steps.push({n:"合计",v:contrib.total,col:"var(--navy)",f:0,t:contrib.total,tot:true});
  const all=steps.flatMap(s=>[s.f,s.t]).concat(0);
  let ymin=Math.min(...all),ymax=Math.max(...all);const pad=(ymax-ymin)*0.15||0.01;ymax+=pad;ymin-=pad;
  const Y=v=>pt+ph-(v-ymin)/(ymax-ymin)*ph,bw=Math.max(pw/steps.length*0.62,4);
  const X=i=>pl+(i+0.5)/steps.length*pw;
  let svg=`<svg class="pb-contribution-svg" role="img" aria-label="因子收益贡献，含合计" viewBox="0 0 ${w} ${h}">`;
  for(let i=0;i<=4;i++){const v=ymin+(ymax-ymin)*i/4,y=Y(v);svg+=`<line x1="${pl}" y1="${y.toFixed(1)}" x2="${w-pr}" y2="${y.toFixed(1)}" stroke="#e1e8ec"/><text x="${pl-5}" y="${(y+3).toFixed(1)}" text-anchor="end" font-size="11" fill="#7b8a98">${P(v,1)}</text>`;}
  const yz=Y(0);svg+=`<line x1="${pl}" y1="${yz}" x2="${w-pr}" y2="${yz}" stroke="#aeb9c2"/>`;
  steps.forEach((st,i)=>{const yt=Y(Math.max(st.f,st.t)),yb=Y(Math.min(st.f,st.t));
    svg+=`<rect x="${(X(i)-bw/2).toFixed(1)}" y="${yt.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1,yb-yt).toFixed(1)}" fill="${st.col}" opacity="${st.tot?1:0.9}" rx="2"/>`;
    svg+=`<text x="${X(i).toFixed(1)}" y="${(st.v>=0?yt-4:yb+13).toFixed(1)}" text-anchor="middle" font-size="11" fill="var(--ink)">${(st.v*100).toFixed(2)}</text>`;
    svg+=`<text x="${X(i).toFixed(1)}" y="${h-8}" text-anchor="middle" font-size="11" fill="#7b8a98">${st.n}</text>`;
  });
  svg+=`</svg>`;return `<div class="chart-wrap">${svg}</div>`;
}
/* 同类百分位定位条 —— 照抄深度页 distStrip() 设计,横轴=该因子在同类中的取值区间,
   阴影带=P25~P75,竖线=P50,圆点=本基金所处位置,右侧数字=百分位 */
function distStrip(key,fac){
  if(!fac||fac.pctl==null)return `<div class="pctl-row"><div class="pctl-head"><span>${FACN[key]}</span><b style="color:var(--muted)">数据不足</b></div></div>`;
  const pos=Math.max(1,Math.min(99,fac.pctl*100));
  return `<div class="pctl-row">
    <div class="pctl-head"><span>${FACN[key]} <span style="color:var(--muted)">β=${NN(fac.fund,4)}</span></span><b style="color:var(--f-${key})">第${(fac.pctl*100).toFixed(0)}百分位</b></div>
    <div class="pctl-track">
      <div class="base-line"></div>
      ${fac.p10!=null?`<div class="iqr-band outer" style="left:10%;width:80%;background:var(--f-${key})"></div>`:""}
      <div class="iqr-band" style="left:25%;width:50%;background:var(--f-${key})"></div>
      <div class="p50-mark"></div>
      <div class="fund-mark" style="left:${pos.toFixed(1)}%;background:var(--f-${key})"></div>
    </div>
    <div class="pctl-scale">${fac.p10!=null?`<span>P10 ${NN(fac.p10,4)}</span>`:""}<span>P25 ${NN(fac.p25,4)}</span><span>P50 ${NN(fac.p50,4)}</span><span>P75 ${NN(fac.p75,4)}</span>${fac.p90!=null?`<span>P90 ${NN(fac.p90,4)}</span>`:""}</div>
  </div>`;
}
/* ===== 同类百分位定位 · 日频版(★2026-08-07用户需求) =====
   数据 campisi.peer_beta_ts 从"季末行式数组"改成"日频列式对象",结构:
     {freq:"daily", roll:60, dt:[...T], n:[...T], f:{level:{p25:[],p50:[],p75:[],fund:[],pctl:[]}, ...}}
   列式是为了压体积——3227个锚点如果还用 {dt,n,level:{...},...} 的行式对象,光重复的key名
   就占一大半(实测行式562字节/条 → 列式约230字节/条,fund js从预估2MB降到751KB)。
   peerAt() 负责把列式还原成老的行式记录,这样 distStrip()/peerPctlSentence() 一行都不用改。 */
const FAC_KEYS=["level","slope","curve","credit","default"];
// 逐字段还原,不写死字段名:_peerbeta.py 的 EXPORT_FIELDS 以后再增减(如这次加 p10/p90),
// 这里不用跟着改——之前写死成 p25/p50/p75 导致加了 p10/p90 后分位条读不到,是个真实踩过的坑。
/* ★2026-08-07 体积优化:p10~p90 是【全池共用】的分位带,所有基金一模一样。
   过去每只基金的 js 里各存一份(单只980KB里占567KB),2461只就重复2461遍=2.26GB。
   现在拆成共用文件 data/peer_dist_{sector}.js(0.6MB,挂 window.PEER_DIST),
   本基金 js 只留 fund/pctl。这里按日期把两边接回原来的结构,
   所以 distStrip()/peerBetaChart()/peerPctlSentence() 全都不用改。
   共用文件没加载时自动降级:只画分位线(图①)和本基金β线,分布带缺失但不报错。 */
function peerDistFor(ts){
  if(!ts)return null;
  if(ts.__dist!==undefined)return ts.__dist;          // 只对齐一次,缓存
  const store=window.PEER_DIST;
  const d=store&&ts.sector?store[ts.sector]:null;
  if(!d){ts.__dist=null;return null;}
  const pos={};d.dt.forEach((s,j)=>pos[s]=j);
  ts.__dist={d,map:ts.dt.map(s=>pos[s]!==undefined?pos[s]:-1)};
  return ts.__dist;
}
function peerAt(ts,i){
  if(!ts||!ts.dt||i==null||i<0||i>=ts.dt.length)return null;
  const rec={dt:ts.dt[i],n:ts.n[i]};
  const D=peerDistFor(ts), j=D?D.map[i]:-1;
  FAC_KEYS.forEach(k=>{
    const c=ts.f[k],o={};
    for(const q in c)o[q]=c[q][i];                     // fund / pctl(+单文件导出时的分位)
    if(j>=0){const dc=D.d.f[k];for(const q in dc)if(o[q]===undefined)o[q]=dc[q][j];}
    rec[k]=o;
  });
  return rec;
}
/* 给图②取整条分位序列(与 ts.dt 对齐,缺失处为 null) */
function peerDistSeries(ts,key,q){
  const D=peerDistFor(ts);
  if(D&&D.d.f[key]&&D.d.f[key][q])return D.map.map(j=>j>=0?D.d.f[key][q][j]:null);
  const c=ts.f[key];
  return c[q]?c[q]:null;                               // 自包含单文件导出时分位就在本地
}
/* 图1 分位视角:5个因子的同类百分位各一条线。回答"这只基金在同类里的相对位置怎么变"。
   ★2026-08-07用户需求:5条线同框太挤(尤其几条线分位接近时纠缠在一起分不开),
   上方加一排因子开关,勾哪些画哪些。y轴量程恒定夹在0~100%(floor/ceil),
   所以增删曲线时纵轴不会跳,不同勾选组合之间可以直接对比高低。 */
function peerPctlChart(ts){
  const on=FAC_KEYS.filter(k=>peerPctlOn[k]);
  if(!on.length)return `<div class="method-note">已全部取消勾选——请至少选一个因子。</div>`;
  const series=on.map(k=>({name:FACN[k],color:`var(--f-${k})`,sw:1.6,
    points:ts.dt.map((d,i)=>[d,ts.f[k].pctl[i]])}));
  return lineChart(series,{h:250,w:780,pctY:true,dp:0,floor:0,ceil:1,
    refLine:0.5,refLineColor:"#9aa7b2"});
}
function peerPctlChips(){
  return FAC_KEYS.map(k=>`<button type="button" class="fac-chip${peerPctlOn[k]?" on":""}" data-fac="${k}"
    style="--chip:var(--f-${k})" data-pb-onclick="togglePeerPctlFac('${k}')"><i></i>${FACN[k]}</button>`).join("")
    +`<button type="button" class="fac-chip chip-all" data-pb-onclick="togglePeerPctlFac('*')">全选</button>`;
}
function togglePeerPctlFac(k){
  if(k==="*"){const allOn=FAC_KEYS.every(x=>peerPctlOn[x]);FAC_KEYS.forEach(x=>peerPctlOn[x]=!allOn);}
  else peerPctlOn[k]=!peerPctlOn[k];
  const wrap=document.getElementById("peerPctlWrap"),chips=document.getElementById("peerPctlChips");
  if(!wrap||!CURRENT)return;
  const ts=CURRENT.campisi.peer_beta_ts;
  if(chips)chips.innerHTML=peerPctlChips();
  const before=lineChart.lastId;
  wrap.innerHTML=peerPctlChart(ts);
  const id=lineChart.lastId;
  if(id===before)return;              // 一条没勾,只渲染了提示文字,没有新图可挂
  peerChartIds[0]=id;
  setTimeout(()=>{
    wirePeerCursor([id],ts);
    if(peerChartIds[1]!=null)linkChartsMulti([id,peerChartIds[1]]);
  },0);
}
/* 图2 绝对值视角:选中因子的 β 本身。本基金实线 + 同类P25~P75分布带 + P50中位虚线。
   这幅图是日频改造最大的增量——季末快照只能看到"分位从30%升到70%",分不清是本基金
   自己下沉了、还是整个同类集体上移把它衬托出来了;有了同类分布带就一眼能分。 */
function peerBetaChart(ts,key){
  const c=ts.f[key];
  const series=[
    {name:"本基金 β",color:`var(--f-${key})`,sw:2.2,points:ts.dt.map((d,i)=>[d,c.fund[i]])},
  ];
  // 分位序列可能来自共用文件(peerDistSeries 负责),不再假定 c 里一定有 p10~p90
  const S=q=>peerDistSeries(ts,key,q);
  const p50=S("p50");
  if(p50)series.unshift({name:"同类中位(P50)",color:"#8a99a8",sw:1.4,points:ts.dt.map((d,i)=>[d,p50[i]])});
  const seg=(a,b)=>{const lo=S(a),hi=S(b);
    return lo&&hi?{lo:ts.dt.map((d,i)=>[d,lo[i]]),hi:ts.dt.map((d,i)=>[d,hi[i]])}:null;};
  // ★2026-08-07 双层带:外层P10~P90(同类中间80%) + 内层P25~P75(中间50%)。
  // 同色叠加,内层因为两层重叠自然更深,不用额外调色。粗线穿出【外】带才算真极端。
  // (为什么不用 min~max:见 _peerbeta.py 顶部的长注释——极值带宽被同类只数撑大,且尾部是
  //  低频披露基金炸出来的伪值,会把y轴撑到 -7~13 让整幅图作废。)
  // seg() 在共用分位文件缺失时返回 null,必须过滤掉——展开 null 会得到没有 lo/hi 的对象,
  // lineChart 里 b.lo.filter 直接抛错(共用文件没加载时整个 tab 白屏)。
  const bands=[[seg("p10","p90"),"同类P10~P90（中间80%）",0.10],
               [seg("p25","p75"),"同类P25~P75（中间50%）",0.16]]
    .filter(x=>x[0])
    .map(([sg,nm,op])=>({...sg,name:nm,color:`var(--f-${key})`,opacity:op}));
  return lineChart(series,{h:250,w:780,dp:3,zero:true,bands:bands});
}
/* 光标定位:在任意一幅图上移动鼠标 → 解析出最近的锚点下标 → 重画下方5根分位条+评价语。
   用 rAF 节流,且下标没变就不重画(日频下相邻像素常落在同一天)。 */
function wirePeerCursor(ids,ts){
  const T=ts.dt.length;
  const tsNum=ts.dt.map(d=>+new Date(d));
  let pending=false,queued=null;
  const apply=()=>{
    pending=false;
    if(queued==null||queued===curPeerIdx)return;
    curPeerIdx=queued;renderPeerCursor(ts);
  };
  ids.forEach(id=>{
    const hit=document.getElementById("hit_"+id),g=CHART_GEOM[id];
    if(!hit||!g)return;
    hit.addEventListener("mousemove",ev=>{
      const r=hit.getBoundingClientRect();
      const f=Math.max(0,Math.min(1,r.width?(ev.clientX-r.left)/r.width:0));
      const t=g.x0+f*(g.x1-g.x0);
      let lo=0,hi=T-1;                       // 日期已排序,二分找最近点
      while(lo<hi){const m=(lo+hi)>>1;if(tsNum[m]<t)lo=m+1;else hi=m;}
      if(lo>0&&Math.abs(tsNum[lo-1]-t)<Math.abs(tsNum[lo]-t))lo--;
      queued=lo;
      if(!pending){pending=true;requestAnimationFrame(apply);}
    });
  });
}
function renderPeerCursor(ts){
  const cur=peerAt(ts,curPeerIdx);
  if(!cur)return;
  const rows=document.getElementById("pctlRows");
  const lab=document.getElementById("peerCursorLabel");
  const sen=document.getElementById("peerSentence");
  if(rows)rows.innerHTML=FAC_KEYS.map(k=>distStrip(k,cur[k])).join("");
  if(lab)lab.innerHTML=`定位到 <b>${esc(cur.dt)}</b>（当日同类 <b>n=${cur.n}</b> · 产品口径）`;
  if(sen)sen.textContent=peerPctlSentence(cur.dt,cur);
}
function switchPeerFac(k){
  curPeerFac=k;
  const wrap=document.getElementById("peerBetaWrap");
  if(!wrap||!CURRENT)return;
  const ts=CURRENT.campisi.peer_beta_ts;
  wrap.innerHTML=peerBetaChart(ts,k);
  const id=lineChart.lastId;
  setTimeout(()=>{wirePeerCursor([id],ts);if(peerChartIds[0]!=null)linkChartsMulti([peerChartIds[0],id]);peerChartIds[1]=id;},0);
}
let peerChartIds=[null,null];
const FAC_WIN_LABEL={ytd:"今年以来","1y":"近1年","3y":"近3年","5y":"近5年",all:"成立以来"};
// Five-factor dates come from the model itself, never head.asof (refreshed by NAV).
function campisiDate(value){
  return typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value:null;
}
function campisiDateNote(d,reg,label){
  const latest=values=>values.map(campisiDate).filter(Boolean).sort().at(-1)||null;
  const start=campisiDate(reg?.start),end=campisiDate(reg?.end);
  const rollEnd=latest((d.campisi?.roll||[]).map(row=>row?.[0]));
  const peerEnd=latest(d.campisi?.peer_beta_ts?.dt||[]);
  const catalogFund=Array.isArray(window.FUND_DASHBOARD_CATALOG?.funds)?window.FUND_DASHBOARD_CATALOG.funds.find(f=>f.code===d.code):null;
  const navEnd=latest([...(d.perf?.curve?.nav||[]).map(row=>row?.[0]),catalogFund?.performance?.latest_date]);
  const oldDates=[end,rollEnd,peerEnd].filter(Boolean).filter(date=>navEnd&&date<navEnd);
  const windowText=end?`${start?esc(start)+" 至 ":""}<b>${esc(end)}</b>`:"回归日期待补";
  return `<div class="method-note pb-campisi-date-note"><b>${esc(label||"五因子数据日期")}</b>：${windowText}。`+
    `滚动回归截至 ${esc(rollEnd||"未提供")}；同类 β 序列截至 ${esc(peerEnd||"未提供")}。`+
    (navEnd?`已载入净值截至 ${esc(navEnd)}。`:"净值日期待补。")+
    (oldDates.length?` <span>五因子结果日期：${esc(end||"待补")}。</span>`:"")+`</div>`;
}
function renderCampisi(d){
  const c=d.campisi;
  if(!c||!c.full)return `<p class="tab-lead">五因子净值归因（Campisi / RBA）</p>`+campisiDateNote(d,null)+
    sub("业绩归因","净值回归",`<div class="data-boundary"><p class="eyebrow">历史不足</p><h3>净值历史过短</h3><p>该基金共同净值样本不足60个有效观测，暂无五因子回归结果。</p></div>`);
  const regWin=c.reg_win||{};
  const availWins=Object.keys(FAC_WIN_LABEL).filter(k=>regWin[k]);
  if(!curFacWin||!regWin[curFacWin])curFacWin=availWins.includes("ytd")?"ytd":availWins[0];
  const fr=regWin[curFacWin]||c.full;
  const winOpts=Object.keys(FAC_WIN_LABEL).map(k=>`<option value="${k}"${!regWin[k]?" disabled":""}${k===curFacWin?" selected":""}>${FAC_WIN_LABEL[k]}${!regWin[k]?"（历史不足）":""}</option>`).join("");

  // ⑬收益贡献分解(照抄深度页设计,窗口切换瀑布图)
  // ★2026-07-29用户追问:"合计"这个数字跟"业绩表现"tab看到的年化收益不是一回事,必须写清楚区别
  const stageMatch=(d.perf.stage||[]).find(s=>s.stage===FAC_WIN_LABEL[curFacWin]);
  const realAnn=stageMatch?stageMatch.ann:null;
  const realCum=stageMatch?stageMatch.cum:null;
  const arithAnn=fr.contrib?fr.contrib.total:null;
  const isAnnualized=fr.annualized!==false;
  // ★2026-07-30用户需求:"今年以来"窗口不再年化外推,后端直接给未年化真实拆分(Σ日收益率,
  // 不除以年数),此处"合计"应等于窗口内真实累计收益,可与"业绩表现"tab的cum直接对照
  // (两者天数略有出入——回归窗口需与因子数据交集,起始日略晚于自然年1月1日,故不完全相等)。
  const samePerfWindow=Boolean(campisiDate(fr.start)&&campisiDate(fr.end)&&stageMatch?.d0===fr.start&&stageMatch?.d1===fr.end);
  const capNote=arithAnn==null?"":`<p class="pb-contribution-total"><strong>贡献合计 ${P(arithAnn,2)}</strong> · ${isAnnualized?"算术年化":"日收益之和"} · ${esc(fr.start||"—")}—${esc(fr.end||"—")}${stageMatch?`<br>业绩窗口 ${esc(stageMatch.d0||"—")}—${esc(stageMatch.d1||"—")} · ${isAnnualized?"复利年化":"累计收益"} ${P(isAnnualized?realAnn:realCum,2)}`:""}</p>`;
  const winSelectorBlock=`<div class="fac-win-bar"><span>选择窗口</span><select class="period" data-pb-onchange="switchFacWin(this.value)">${winOpts}</select></div>`;
  const contribBlock=sub("收益贡献分解",`${isAnnualized?"年化":"未年化·日收益之和"} · ${fr.start} 至 ${fr.end} · ${fr.n} 个有效观测`,
    capNote+`<details class="pb-contribution-method"><summary>计算口径与拟合度</summary><p>贡献按因子敏感度乘因子收益合计计算。拟合度 R² ${NN(fr.r2,3)}。</p></details><div>${waterfallChart(fr.contrib,{w:700,h:220})}</div>`);

  // 自动生成的画像总结句
  const sentence=(c.profile_sentences&&c.profile_sentences[curFacWin])||null;
  const profileBlock=sentence
    ?`<div class="campisi-profile-summary"><strong>基金画像</strong><p>${esc(sentence)}</p><small>${esc(FAC_WIN_LABEL[curFacWin])} · 五因子收益贡献</small></div>`
    :`<p class="method-note">该窗口暂无贡献数据。</p>`;
  // ★2026-07-30用户要求:五因子含义说明改分段展示(每个因子独立一行,不再挤在一段话里),
  // 字体从method-note默认的11.5px放大,跟"基金画像自动总结"的字号呼应,视觉权重更接近。
  // ★2026-08-05用户要求:五因子说明改成表格,补「多头/空头」两列,原释义挪到第四列。
  // 多空腿照抄实现代码 因子库/bond_five_factor.py 的 FACTOR_LEGS / CURVE_WINGS / CURVE_BELLY,
  // 不是照抄设计稿——注意同工作区还有个旧的 取数脚本/02_固化五因子配置.py,里面凸度腿写的是
  // 「多CBA00611(1年以下)+CBA00651 / 空CBA00631+CBA00641」,那是已被推翻的早期方案:
  // CBA00611在Choice没有INDEXCR/久期数据(bond_five_factor.py第48行注明),短翼实际改用了1-3年。
  // 以 bond_five_factor.py 为准。
  const factorGlossary=sub("五因子含义说明","债券指数与多空权重",`<div class="rt-wrap"><table class="rt rt-text">
      <thead><tr><th>因子</th><th>多头</th><th>空头</th><th>含义</th></tr></thead>
      <tbody>
        <tr><td>利率水平 level</td><td>国债总 <span class="fg-code">CBA00601</span></td><td>—（不做空）</td><td>收益率曲线<b>平行移动</b>的变化，反映久期的暴露</td></tr>
        <tr><td>斜率 slope</td><td>国债1-3年 <span class="fg-code">CBA00621</span></td><td>国债7-10年 <span class="fg-code">CBA00651</span></td><td>长端与短端利率的<b>相对</b>变化，反映曲线陡峭化/平坦化的暴露</td></tr>
        <tr><td>凸度 curve</td><td>蝶式两翼（各50%）：国债1-3年 <span class="fg-code">CBA00621</span> ＋ 国债10年以上 <span class="fg-code">CBA00661</span></td><td>腹部：国债5-7年 <span class="fg-code">CBA00641</span></td><td>中段利率相对两端利率的变化，反映哑铃型/子弹型配置的(蝶式)暴露</td></tr>
        <tr><td>信用 credit</td><td>AAA企业债 <span class="fg-code">CBA04201</span></td><td>国债总 <span class="fg-code">CBA00601</span></td><td>对「AAA企业债－国债」<b>信用利差</b>的暴露，反映信用下沉暴露</td></tr>
        <tr><td>违约 default</td><td>高收益企业债 <span class="fg-code">CBA03801</span></td><td>AAA企业债 <span class="fg-code">CBA04201</span></td><td>对「高收益债－AAA企业债」<b>违约利差</b>的暴露，反映深度信用下沉暴露</td></tr>
      </tbody></table></div>
    <div class="method-note">除利率水平直接取多头收益外，其余四个因子都是<b>久期中性</b>多空：空头腿按久期比缩放后再相减（r<sub>多</sub> － D<sub>多</sub>/D<sub>空</sub> × r<sub>空</sub>），不是1:1对冲。全部为中债财富(总值)指数口径。</div>`);

  // ★2026-08-05用户要求:五因子说明之后补α说明。
  // ★2026-08-05用户要求删除末尾的「怎么读·三个常见误读」折叠块,只保留定义/参照系/费用口径三行。
  const alphaGlossary=sub("α（阿尔法）含义说明","",`<div class="factor-glossary">
      <div class="fg-row"><b>定义</b><span>回归的<b>常数项</b>——五因子解释完后剩下的日均收益；页面值＝日α×252（简单年化）</span></div>
      <div class="fg-row"><b>参照系</b><span>相对「按水平因子β倍持有国债总财富指数＋四个久期中性多空」的<b>复制组合</b>，非现金、非业绩比较基准</span></div>
      <div class="fg-row"><b>费用口径</b><span>净值已扣管理费/托管费/销售服务费，α为<b>扣费后</b>口径</span></div>
    </div>`);

  // 同类百分位定位(★2026-08-07改日频:原来是"季末下拉框选一期",3227个日频锚点没法做下拉,
  // 改成"两幅时间序列图 + 鼠标在图上定位到任意一天,下方分位条跟着走")
  const ts=c.peer_beta_ts;
  let pctlBlock;
  if(!ts||!ts.dt||!ts.dt.length){
    pctlBlock=sub("因子敏感度在同类中的位置","",`<div class="method-note">暂无同类分位数据。</div>`);
  }else{
    const T=ts.dt.length;
    if(curPeerIdx==null||curPeerIdx<0||curPeerIdx>=T)curPeerIdx=T-1;   // 默认停在最新净值日
    if(!curPeerFac)curPeerFac="credit";   // 默认看信用——纯债基金里最能体现主动风格差异的因子
    const cur=peerAt(ts,curPeerIdx);
    const facOpts=FAC_KEYS.map(k=>`<option value="${k}"${k===curPeerFac?" selected":""}>${FACN[k]}因子 β</option>`).join("");
    const c1=peerPctlChart(ts);const id1=lineChart.lastId;
    const c2=peerBetaChart(ts,curPeerFac);const id2=lineChart.lastId;
    peerChartIds=[id1,id2];
    setTimeout(()=>{wirePeerCursor([id1,id2],ts);linkChartsMulti([id1,id2]);},0);
    pctlBlock=sub("因子敏感度在同类中的位置",
      `每次用最近 60 个交易日 · 对比 ${ts.sector==="2001010302000000"?"短期纯债":"中长期纯债"}同类（${esc(ts.dt[0])} ~ ${esc(ts.dt[T-1])}，共 ${T} 个交易日锚点）`,
      `<div class="subpanel-note">五因子同类分位
        <span class="fac-chips" id="peerPctlChips">${peerPctlChips()}</span></div>`+
      `<div id="peerPctlWrap">${c1}</div>`+
      `<div class="subpanel-note" style="margin-top:18px">因子敏感度（β）与同类分布
        <select class="period" id="peerFacSel" style="margin-left:10px" data-pb-onchange="switchPeerFac(this.value)">${facOpts}</select></div>`+
      `<div id="peerBetaWrap">${c2}</div>`+
      `<div class="peer-cursor" id="peerCursorLabel">定位到 <b>${esc(cur.dt)}</b>（当日同类 <b>n=${cur.n}</b> · 产品口径）</div>`+
      `<div class="auto-note" id="peerSentence">${esc(peerPctlSentence(cur.dt,cur))}</div>`+
      `<div class="pctl-rows" id="pctlRows" style="margin-top:12px">${FAC_KEYS.map(k=>distStrip(k,cur[k])).join("")}</div>`+
      `<p class="method-note">深色带 P25–P75 · 浅色带 P10–P90 · 灰线 P50 · 实线为本基金</p>`);
  }

  setTimeout(wireCmpBox,0);
  return `<p class="tab-lead">五因子净值归因 · 画像总结 / 五因子含义 / 收益贡献分解 / 因子敏感度在同类中的位置 / 基金对比</p>`+
    winSelectorBlock+campisiDateNote(d,fr,`${FAC_WIN_LABEL[curFacWin]||"可得历史"}五因子回归`)+profileBlock+factorGlossary+alphaGlossary+contribBlock+pctlBlock+comparePanel(d);
}

/* ===== 基金对比 · 五因子 β(★2026-08-08用户需求) =====
   只比 5 个因子 β,不比收益/持仓(用户决议)。
   ★不另建数据层:对比基金的 js 里本来就带着它自己完整的日频 β(peer_beta_ts.f[k].fund),
     动态 <script src> 加载即可,B2窗口快照和C日频曲线两样一起白送。
   ★β 与同类池无关——β 是本基金对五因子回归的结果,只有"分位"才需要池子。
     所以对比不涉及池子口径,两只基金即使不同子类也能比 β(但要标注分类)。 */
let CMP=null;                      // 对比基金的 payload
let cmpRequest=0;                  // Ignore an older selection after another query/clear.
// The online detail page does not include the legacy FUNDS_LIST asset.
// Reuse the public catalog on demand, without adding a first-screen dependency.
function compareFunds(){
  if(Array.isArray(window.FUNDS_LIST)&&window.FUNDS_LIST.length)return window.FUNDS_LIST;
  const funds=window.FUND_DASHBOARD_CATALOG?.funds;
  return Array.isArray(funds)?funds.filter(f=>f.category==="pure-bond").map(f=>({
    code:f.code,name:f.name,scale:Number.isFinite(f.asset?.net_asset)?f.asset.net_asset/1e8:null
  })):[];
}
function ensureCompareFunds(cb){
  loadPBShard("comparelist","catalog","https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/fund_catalog.js",()=>{
    const funds=compareFunds();return funds.length?funds:null;
  },cb);
}
function comparePanel(d){
  const opts=compareFunds().length;
  // ★2026-08-08 用户反馈:原来必须先敲一只基金才有东西看,不友好。
  //   改成【进来就画本基金自己的雷达图】,对比基金是可选叠加。
  //   选择器给两条路:①文本框(可打代码或名称,带 datalist 联想) ②下拉滚动选择。
  //   两者都【懒加载】—— 2457 个 option 一次性建会拖慢首屏,首次聚焦/展开时才填充。
  setTimeout(()=>{renderCompare();},0);
  return sub("基金对比",`本基金五因子 β 雷达图；可叠加纯债基金对比（${opts?`候选 ${opts} 只`:'输入或选择时加载候选'}；能否对比以实际研究数据为准）`,
    `<div class="cmp-bar">
       <input id="cmpBox" class="cmp-input" list="cmpList" placeholder="输入代码或名称对比，如 110037 / 易方达纯债"
              autocomplete="off" data-pb-onfocus="fillCmpOptions()" data-pb-onkeydown="if(event.key==='Enter')doCompare()">
       <datalist id="cmpList"></datalist>
       <select id="cmpSel" class="cmp-select" data-pb-onfocus="fillCmpOptions()" data-pb-onchange="if(this.value){document.getElementById('cmpBox').value=this.value;doCompare();}">
         <option value="">▼ 滚动选择…</option>
       </select>
       <button type="button" class="cmp-btn" data-pb-onclick="doCompare()">对比</button>
       <button type="button" class="cmp-btn cmp-clear" data-pb-onclick="clearCompare()">清除对比</button>
     </div>
     <div id="cmpPoolStatus" class="method-note" role="status"></div>
     <div id="cmpWrap"></div>`);
}
/* Each regenerated comparison panel owns its populated selector state. */
function fillCmpOptions(){
  const dl=document.getElementById("cmpList"),sel=document.getElementById("cmpSel"),status=document.getElementById("cmpPoolStatus"),current=CURRENT;
  if(!dl||!sel||dl.dataset.pbOptionsFilled&&sel.dataset.pbOptionsFilled)return;
  if(status)status.innerHTML="正在加载纯债候选列表…";
  ensureCompareFunds((list,error)=>{
    if(CURRENT!==current||document.getElementById("cmpList")!==dl||document.getElementById("cmpSel")!==sel)return;
    if(error){if(status)status.innerHTML=`候选列表未能加载。${esc(error.message)} <button type="button" class="text-button" data-pb-retry="comparelist" data-pb-code="${esc(current?.code||'')}">重试候选列表</button>`;return;}
    const html=list.filter(f=>f.code!==current?.code).map(f=>
      `<option value="${f.code}">${esc(f.name||"")}${f.scale!=null?"  "+NN(f.scale,1)+"亿":""}</option>`).join("");
    dl.innerHTML=html;sel.innerHTML=`<option value="">▼ 滚动选择…</option>`+html;
    dl.dataset.pbOptionsFilled="1";sel.dataset.pbOptionsFilled="1";
    if(status)status.innerHTML="候选来自纯债目录，能否对比以实际研究数据为准。";
  });
}
function cmpCandidates(q){
  const L=compareFunds();
  if(!q)return L.slice(0,12);
  const s=q.trim().toLowerCase();
  return L.filter(f=>f.code.toLowerCase().includes(s)||(f.name||"").toLowerCase().includes(s)).slice(0,12);
}
function clearCompare(){
  cmpRequest++;
  CMP=null;
  const box=document.getElementById("cmpBox"), sel=document.getElementById("cmpSel");
  if(box)box.value=""; if(sel)sel.value="";
  renderCompare();                     // ★回到"只看本基金"的雷达图,不是一句空提示
}
/* 对比搜索框的补全下拉。renderCampisi 每次重绘都要重新挂,故用事件委托挂在 document 上一次。 */
function wireCmpBox(){
  if(wireCmpBox.done)return; wireCmpBox.done=true;
  document.addEventListener("input",e=>{
    if(e.target.id!=="cmpBox")return;
    const dd=document.getElementById("cmpDD");if(!dd)return;
    const list=cmpCandidates(e.target.value);
    dd.innerHTML=list.map(f=>`<div class="item" data-code="${f.code}"><span>${esc(f.name||f.code)}</span><code>${f.code}</code></div>`).join("")
      ||`<div class="item" style="color:var(--muted)">无匹配</div>`;
    dd.classList.add("show");
  });
  document.addEventListener("click",e=>{
    const dd=document.getElementById("cmpDD");if(!dd)return;
    const it=e.target.closest("#cmpDD .item[data-code]");
    if(it){document.getElementById("cmpBox").value=it.dataset.code;dd.classList.remove("show");doCompare();return;}
    if(!e.target.closest(".cmp-bar"))dd.classList.remove("show");
  });
}
function doCompare(){
  const request=++cmpRequest,current=CURRENT;
  const box=document.getElementById("cmpBox"),w=document.getElementById("cmpWrap");
  if(!box||!w)return;
  const raw=box.value.trim();
  const active=()=>request===cmpRequest&&CURRENT===current&&document.getElementById("cmpWrap")===w;
  const fail=(label,error)=>{w.innerHTML=`<div class="method-note" role="alert">${esc(label)}未能加载，暂时不能判断是否有可用结果。${esc(error.message)} <button type="button" class="cmp-btn" data-pb-onclick="doCompare()">重新加载对比数据</button></div>`;};
  const compare=()=>{
    if(!active())return;
    const hit=cmpCandidates(raw)[0];
    const code=(raw.match(/^\d{6}\.[A-Z]{2}$/)?raw:(hit?hit.code:null));
    if(!code){w.innerHTML=`<div class="method-note">没找到匹配的纯债基金，请输入 6 位代码（如 110037）或名称关键词。</div>`;return;}
    if(current&&code===current.code){w.innerHTML=`<div class="method-note">不能和自己对比。</div>`;return;}
    CMP=null;
    w.innerHTML=`<div class="loading-state">加载 ${esc(code)} …</div>`;
    loadCompareFund(code,(p,error)=>{
      if(!active())return;
      if(error){fail(code+" 的对比数据",error);return;}
      CMP=p;renderCompare();
    });
  };
  if(!raw){w.innerHTML=`<div class="method-note">请输入 6 位代码（如 110037）或名称关键词。</div>`;return;}
  if(!/^\d{6}\.[A-Z]{2}$/.test(raw)&&!compareFunds().length){
    w.innerHTML=`<div class="loading-state">加载纯债候选列表…</div>`;
    ensureCompareFunds((list,error)=>{
      if(!active())return;
      if(error){fail("纯债候选列表",error);return;}
      fillCmpOptions();compare();
    });
    return;
  }
  compare();
}
/* ★2026-08-08 五因子 β 雷达图(用户需求:一张图里两只基金)。
   ⚠ 难点:β 有负值(实测凸度 -0.053/-0.092、违约 -0.259),普通雷达图画不了负数。
   解法:【不做归一化,把 0 画成一个显式的虚线圈】——
     · 半径量程取 [min(所有β,0)*1.15 , max*1.15],圆心是负的下界而非 0
     · 在 β=0 处画一圈加粗虚线,落在圈内=负暴露,圈外=正暴露
   这样既保住了负值的可读性,又不用把数据归一化失真(归一化会让"谁更高"变成看不懂的相对量)。
   |t|<2 的点画成【空心】,与表格里的标灰一致 —— 不显著就别比大小。 */
function betaRadar(A,B,ra,rb){
  const W=560,H=380,cx=W/2,cy=H/2+6,R=126;
  const vals=[];
  FAC_KEYS.forEach(k=>{[ra,rb].forEach(r=>{const v=r&&r.betas?r.betas[k]:null;if(Number.isFinite(v))vals.push(v);});});
  // ★B 可为 null(只画本基金)
  if(!vals.length)return `<div class="method-note">无可比 β 数据。</div>`;
  const vmax=Math.max(...vals,0)*1.15||1, vmin=Math.min(...vals,0)*1.15;
  const rad=v=>R*(v-vmin)/(vmax-vmin);
  const ang=i=>-Math.PI/2+i*2*Math.PI/FAC_KEYS.length;
  const pt=(i,v)=>[cx+rad(v)*Math.cos(ang(i)),cy+rad(v)*Math.sin(ang(i))];
  let s=`<svg viewBox="0 0 ${W} ${H}" class="radar-svg">`;
  // 同心网格
  for(let g=1;g<=4;g++){
    const rr=R*g/4;
    s+=`<polygon points="${FAC_KEYS.map((_,i)=>[cx+rr*Math.cos(ang(i)),cy+rr*Math.sin(ang(i))].map(x=>x.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#e1e8ec" stroke-width="1"/>`;
  }
  // 轴线 + 因子标签
  FAC_KEYS.forEach((k,i)=>{
    const e=[cx+R*Math.cos(ang(i)),cy+R*Math.sin(ang(i))];
    s+=`<line x1="${cx}" y1="${cy}" x2="${e[0].toFixed(1)}" y2="${e[1].toFixed(1)}" stroke="#dbe3e8"/>`;
    const L=[cx+(R+26)*Math.cos(ang(i)),cy+(R+26)*Math.sin(ang(i))];
    s+=`<text x="${L[0].toFixed(1)}" y="${(L[1]+4).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="var(--f-${k})">${FACN[k]}</text>`;
  });
  // ★β=0 的参考圈(负值落在圈内)
  const r0=rad(0);
  if(r0>2){
    s+=`<polygon points="${FAC_KEYS.map((_,i)=>[cx+r0*Math.cos(ang(i)),cy+r0*Math.sin(ang(i))].map(x=>x.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#8a99a8" stroke-width="1.8" stroke-dasharray="5,4"/>`;
    s+=`<text x="${(cx+r0*Math.cos(ang(0))+4).toFixed(1)}" y="${(cy+r0*Math.sin(ang(0))-6).toFixed(1)}" font-size="11" fill="#8a99a8">β=0</text>`;
  }
  // 两只基金的多边形
  [[ra,'var(--navy)'],[rb,'#c06a58']].forEach(([r,col])=>{
    if(!r||!r.betas)return;
    const pts=FAC_KEYS.map((k,i)=>Number.isFinite(r.betas[k])?pt(i,r.betas[k]):null);
    if(pts.every(Boolean))s+=`<polygon points="${pts.map(p=>p.map(x=>x.toFixed(1)).join(',')).join(' ')}" fill="${col}" fill-opacity="0.13" stroke="${col}" stroke-width="2.2" stroke-linejoin="round"/>`;
    FAC_KEYS.forEach((k,i)=>{
      const p=pts[i];
      if(!p)return;
      s+=`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.2" fill="${col}" stroke="${col}" stroke-width="1.8"/>`;
    });
  });
  s+=`</svg>`;
  const lg=`<div class="chart-legend">
    <span><i class="sw" style="background:var(--navy)"></i>${esc(A.head.name||A.code)}</span>`+
    (B?`<span><i class="sw" style="background:#c06a58"></i>${esc(B.head.name||B.code)}</span>`:"")+`
    <span style="color:var(--muted)">虚线圈＝β&thinsp;=&thinsp;0，圈内为负暴露</span>
  </div>`;
  return `<div class="radar-wrap">${s}</div>${lg}`;
}

/* 两只基金五因子 β 对比。三件事:①雷达图+窗口快照并排+差值 ②日频β演变叠加 ③陷阱提示 */
window.cmpWin="1y";window.cmpFac="credit";
function renderCompare(){
  const w=document.getElementById("cmpWrap");
  if(!w||!CURRENT)return;
  const A=CURRENT,B=CMP;                       // ★B 可以为 null:只画本基金
  const ra=(A.campisi.reg_win||{})[cmpWin],rb=B?(B.campisi.reg_win||{})[cmpWin]:null;
  const winOpts=Object.keys(FAC_WIN_LABEL).map(k=>{
    const ok=(A.campisi.reg_win||{})[k]&&(!B||(B.campisi.reg_win||{})[k]);
    return `<option value="${k}"${!ok?" disabled":""}${k===cmpWin?" selected":""}>${FAC_WIN_LABEL[k]}${!ok?"（一方历史不足）":""}</option>`;
  }).join("");
  const facOpts=FAC_KEYS.map(k=>`<option value="${k}"${k===cmpFac?" selected":""}>${FACN[k]}因子</option>`).join("");

  let head=`<div class="cmp-head">
      <span class="cmp-tag cmp-a">${esc(A.head.name||A.code)} <small>${A.code}</small></span>`+
      (B?`<span class="cmp-vs">vs</span><span class="cmp-tag cmp-b">${esc(B.head.name||B.code)} <small>${B.code}</small></span>`:
          `<span class="cmp-hint">未选对比基金 · 当前只看本基金</span>`)+
      `<select class="period" data-pb-onchange="cmpWin=this.value;renderCompare()">${winOpts}</select>
    </div>`;

  // ---- ① 窗口快照:并排 + 差值 ----
  let tbl=`<div class="method-note">该窗口数据不足，换个窗口。</div>`;
  let warn="";
  if(ra&&!B){
    // ★单只模式:只列本基金的 β 与 t 值,没有差值列
    tbl=`<div class="rt-wrap"><table class="rt"><thead><tr>
        <th>因子</th><th>β</th></tr></thead><tbody>`;
    FAC_KEYS.forEach(k=>{
      const b=ra.betas?ra.betas[k]:null;
      tbl+=`<tr><td><b style="color:var(--f-${k})">${FACN[k]}</b></td><td>${Number.isFinite(b)?NN(b,3):"—"}</td></tr>`;
    });
    tbl+=`</tbody></table></div>`;
    warn=`<div class="cmp-range">区间 <b>${esc(ra.start)} ~ ${esc(ra.end)}</b> · R² ${NN(ra.r2,2)} · n ${ra.n}</div>`;
  }else if(ra&&rb){
    // ★共同区间:两只基金成立日不同,必须取交集并显著标注,否则等于拿不同期间的β在比
    const s=(ra.start>rb.start?ra.start:rb.start), e=(ra.end<rb.end?ra.end:rb.end);
    const mismatch=(ra.start!==rb.start||ra.end!==rb.end);
    tbl=`<div class="rt-wrap"><table class="rt"><thead><tr>
        <th>因子</th><th>${esc(A.head.name||A.code)}</th><th>${esc(B.head.name||B.code)}</th><th>差值 Δβ</th><th>谁更高</th></tr></thead><tbody>`;
    FAC_KEYS.forEach(k=>{
      const ba=ra.betas?ra.betas[k]:null, bb=rb.betas?rb.betas[k]:null;
      const dv=(ba!=null&&bb!=null)?ba-bb:null;
      tbl+=`<tr><td><b style="color:var(--f-${k})">${FACN[k]}</b></td>
        <td>${Number.isFinite(ba)?NN(ba,3):"—"}</td>
        <td>${Number.isFinite(bb)?NN(bb,3):"—"}</td>
        <td class="${dv==null?"":(dv>0?"value-positive":"value-negative")}"><b>${dv!=null?(dv>0?"+":"")+NN(dv,3):"—"}</b></td>
        <td>${dv==null?"—":(Math.abs(dv)<0.05?"接近":(dv>0?esc(A.head.name||A.code):esc(B.head.name||B.code)))}</td></tr>`;
    });
    tbl+=`</tbody></table></div>`;
    warn=`<div class="cmp-range">${esc(A.head.name||A.code)}：${esc(ra.start)}—${esc(ra.end)} · ${esc(B.head.name||B.code)}：${esc(rb.start)}—${esc(rb.end)} · R² ${NN(ra.r2,2)} / ${NN(rb.r2,2)} · n ${ra.n} / ${rb.n}</div>`;
  }

  // ---- ② 日频 β 演变叠加 ----
  const ta=A.campisi.peer_beta_ts, tb2=B?B.campisi.peer_beta_ts:null;
  let chart=`<div class="method-note">缺日频 β 序列。</div>`;
  if(ta&&ta.f){
    const series=[{name:esc(A.head.name||A.code),color:`var(--f-${cmpFac})`,sw:2.0,
                   points:ta.dt.map((s,i)=>[s,ta.f[cmpFac].fund[i]])}];
    if(tb2&&tb2.f){
      const mb={};tb2.dt.forEach((s,i)=>mb[s]=i);
      series.push({name:esc(B.head.name||B.code),color:"#c06a58",sw:2.0,
                   points:ta.dt.map(s=>[s,mb[s]!==undefined?tb2.f[cmpFac].fund[mb[s]]:null])});
    }
    chart=lineChart(series,{h:250,w:780,dp:3,zero:true});
  }
  const sameSec=(!B)||(ta&&tb2&&ta.sector===tb2.sector);
  const secNote=sameSec?"":`<span class="cmp-warn">⚠ 两只基金不属于同一子类（中长期纯债 / 短期纯债），久期定位本就不同，β 差异有相当部分来自子类而非主动风格</span>`;

  // ★雷达图看"形状差异",表格看"精确数值+t值",两者互补不重复
  const radar=ra?betaRadar(A,B,ra,rb):"";
  w.innerHTML=head+campisiDateNote(A,ra,`${A.head.name||A.code} · ${FAC_WIN_LABEL[cmpWin]||cmpWin}回归`)+(B?campisiDateNote(B,rb,`${B.head.name||B.code} · ${FAC_WIN_LABEL[cmpWin]||cmpWin}回归`):"")+radar+tbl+warn+
    `<div class="subpanel-note" style="margin-top:16px">β 演变${B?"对比":""}
       <select class="period" style="margin-left:8px" data-pb-onchange="cmpFac=this.value;renderCompare()">${facOpts}</select></div>`+
    chart;
}
function loadCompareFund(code,cb){
  loadPBShard("fund",code,"https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pb_funds/"+code+".js",()=>{
    const value=fundData(code);return value&&value.code===code&&value.head&&value.campisi?value:null;
  },cb);
}
/* 同类百分位定位的自动评价语(★2026-07-30新增,2026-08-07改日频后仍原样复用):
   把光标定位到的那一天、5个因子各自的同类分位翻译成一句话,
   直接读distStrip已经在用的cur[k].pctl,纯前端拼句子,不需要额外数据。 */
function peerPctlSentence(dt,cur){
  const keys=["level","slope","curve","credit","default"];
  const parts=keys.map(k=>{
    const pctl=cur[k]&&cur[k].pctl!=null?cur[k].pctl:null;
    if(pctl==null)return `${FACN[k]}缺数据`;
    const tag=pctl>=0.75?"同类较高":pctl>=0.6?"偏高":pctl<=0.25?"同类较低":pctl<=0.4?"偏低":"中性";
    return `${FACN[k]}${tag}(${Math.round(pctl*100)}%)`;
  });
  return `${dt}期，该基金五因子同类定位：${parts.join("、")}。`;
}

/* ===== 交互 ===== */
let CURRENT=null;
// ★2026-08-07:curPeerDt(季末下拉的选中日期)已废弃,改成 curPeerIdx(日频锚点下标)+curPeerFac(图②看哪个因子)
let curFacWin=null,curPeerIdx=null,curPeerFac=null;
// ★2026-08-07:图①(分位视角)的因子开关,默认5个全开
let peerPctlOn={level:true,slope:true,curve:true,credit:true,default:true};
function switchFacWin(k){
  curFacWin=k;
  const panel=document.querySelector('.fund-tab-panel[data-panel="campisi"]');
  if(CURRENT&&panel)panel.innerHTML=renderCampisi(CURRENT);
}
function switchBondPeriod(i){CURRENT&&(document.getElementById("bondTbl").innerHTML=bondTable(CURRENT.bonds[+i]));}
function switchCorrWin(k){const CO=CURRENT&&getCorr(CURRENT);CO&&(document.getElementById("corrTbl").innerHTML=corrTable(CO.windows[k]));}
function switchIndexCorrWin(k){CURRENT&&(document.getElementById("indexCorrTbl").innerHTML=indexCorrTable(getIndexCorr(CURRENT)?.[k]));}
function switchIndexBucket(code){
  if(!CURRENT)return;
  idxZoom=null;   // 切换对比指数时重置缩放,避免旧区间跟新指数的数据范围对不上
  const wrap=document.getElementById("idxCompareWrap");
  if(wrap)wrap.innerHTML=idxCompareChart(CURRENT,code);
  const note=document.getElementById("idxCompareNote");
  if(note){
    const durLast=(CURRENT.alloc.duration||[]).slice(-1)[0]||{};
    note.innerHTML=idxNoteText(durLast.dur,code);
  }
}

/* ===== 加载 ===== */
const TABS=[
  {k:"perf",label:"业绩表现",fn:renderPerf},
  {k:"alloc",label:"资产配置",fn:renderAlloc},
  {k:"bond",label:"券种结构",fn:renderBondStruct},
  {k:"corr",label:"相关性分析",fn:renderCorr},
  {k:"campisi",label:"业绩归因",fn:renderCampisi},
];
function render(d){
  CURRENT=d;
  idxZoom=null;   // 切换基金时重置指数对比图的缩放区间
  navZoom=null;   // 切换基金时重置净值走势图的缩放区间
  let html=renderHead(d);
  html+=`<nav class="fund-tab-nav">`+TABS.map((t,i)=>
    `<button data-tab="${t.k}"${i===0?' class="active"':''} data-pb-onclick="switchTab('${t.k}')">${t.label}</button>`).join("")+`</nav>`;
  html+=`<div class="fund-tab-content">`+TABS.map((t,i)=>
    `<div class="fund-tab-panel" data-panel="${t.k}"${i===0?'':' hidden'}>${t.fn(d)}</div>`).join("")+`</div>`;
  document.getElementById("app").innerHTML=html;
  window.scrollTo(0,0);
  // 久期日频拟合分片按需加载(每只约20KB),到位后只重绘 #durkfWrap,不重渲整页
  ensureDurKF(d.code,()=>{if(CURRENT&&CURRENT.code===d.code)refreshDurKF();});
}
function switchTab(k){
  document.querySelectorAll(".fund-tab-nav button").forEach(b=>b.classList.toggle("active",b.dataset.tab===k));
  document.querySelectorAll(".fund-tab-panel").forEach(p=>p.hidden=(p.dataset.panel!==k));
}
function fundData(code){return (window.FUND_STORE||{})[code];}
function loadFund(code){
  document.getElementById("app").innerHTML=`<div class="loading-state">加载 ${esc(code)} …</div>`;
  if(fundData(code)){render(fundData(code));return;}
  let sc=document.querySelector(`script[data-fund="${code}"]`);
  if(!sc){
    sc=document.createElement("script");
    sc.src="https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/pb_funds/"+code+".js?v="+Date.now();
    sc.dataset.fund=code;
    sc.onerror=()=>{sc.dataset.failed="1";};
    document.head.appendChild(sc);
  }
  let tries=0;
  (function poll(){
    if(fundData(code)){render(fundData(code));return;}
    if(sc.dataset.failed){showMissing(code);return;}
    if(++tries>200){showMissing(code);return;}
    setTimeout(poll,40);
  })();
}
function showMissing(code){
  document.getElementById("app").innerHTML=`<section class="fund-page"><div class="data-boundary"><p class="eyebrow">数据未生成</p><h3>${esc(code)}</h3><p>当前为模板演示版，仅预生成了部分基金数据。批量 ETL 后所有在册纯债基金均可查看。</p></div></section>`;
}


document.addEventListener("click",event=>{
  const button=event.target.closest?.("[data-pb-retry]");
  if(!button||!CURRENT||button.dataset.pbCode!==CURRENT.code)return;
  const kind=button.dataset.pbRetry,code=CURRENT.code,current=CURRENT;
  if(kind==="comparelist"){fillCmpOptions();return;}
  if(!["corr","durkf"].includes(kind)||PB_SHARD_LOADS.get(kind+":"+code)?.status==="pending")return;
  PB_SHARD_LOADS.delete(kind+":"+code);
  if(kind==="corr"){
    const panel=document.querySelector('.fund-tab-panel[data-panel="corr"]');
    if(panel)panel.innerHTML=renderCorr(current);
  }else{
    ensureDurKF(code,()=>{if(CURRENT===current)refreshDurKF();});
    refreshDurKF();
  }
});


window.__PB={refreshIdxCompare:refreshIdxCompare,renderHead:renderHead,setCompareWindow:function(v){cmpWin=v;renderCompare();},setCompareFactor:function(v){cmpFac=v;renderCompare();},renderPerf:renderPerf,renderAlloc:renderAlloc,renderBondStruct:renderBondStruct,renderBondDetails:renderPureBondHoldingSections,renderCorr:renderCorr,renderCampisi:renderCampisi,ensureDurKF:ensureDurKF,ensureCorrShard:ensureCorrShard,refreshDurKF:refreshDurKF,setCurrent:function(d){CURRENT=d;idxZoom=null;navZoom=null;}};
window.setNavRange=setNavRange;window.togglePeerPctlFac=togglePeerPctlFac;window.resetNavZoom=resetNavZoom;window.resetIdxZoom=resetIdxZoom;window.switchIndexBucket=switchIndexBucket;window.switchBondPeriod=switchBondPeriod;window.switchPureBondBasis=switchPureBondBasis;window.switchCorrWin=switchCorrWin;window.switchIndexCorrWin=switchIndexCorrWin;window.switchFacWin=switchFacWin;window.switchPeerFac=switchPeerFac;window.doCompare=doCompare;window.clearCompare=clearCompare;window.switchTab=switchTab;window.fillCmpOptions=fillCmpOptions;window.renderCompare=renderCompare;
})();
