/* Active equities. Keep released holdings, normalized allocation and NAV weights distinct. */
window.IndustryAllocation=(()=>{
'use strict';
const styles=":host{\n display:block; min-width:0; color-scheme:light;\n --text:#1d3147;--sub:#546576;--rule:#dfdfd9;--paper:#fbfaf7;--red:#aa2534;--green:#226959;--blue:#284e72;--bg:#fffefd;--linechart:#22537c;\n color:var(--text);font:14px/1.55 \"PingFang SC\",\"Microsoft YaHei\",\"Noto Sans CJK SC\",sans-serif;\n font-variant-numeric:tabular-nums;letter-spacing:normal\n}\n*,*::after,*::before{box-sizing:border-box}\n[hidden]{display:none!important}\n.i{background:var(--bg);border:1px solid var(--rule);border-radius:5px;container:iv / inline-size;text-align:left;min-width:0}\n.in{padding:22px 24px 17px;min-width:0}\nh2,h3,h4,p,figure,fieldset{margin:0;padding:0}\nh2{font-size:23px;line-height:1.35;letter-spacing:.015em;font-weight:660}\nh3{font-size:16px;font-weight:650;line-height:1.4}\nbutton,input,select{color:inherit;font:inherit;cursor:pointer;letter-spacing:inherit;min-width:0}\nbutton,select{background:none;border:0;border-radius:3px;line-height:1.4;margin:0;padding:0}\nbutton,select,summary{-webkit-tap-highlight-color:transparent;touch-action:manipulation}\nbutton:not(:disabled):hover,summary:hover{color:var(--red)}\n:is(button,summary,select,input,.graph):focus-visible{outline:2px solid #916321;outline-offset:2px;z-index:4}\nsvg{display:block;flex:none}\n.num,.pct,.change,.rnk,.day,.large{font-family:\"Manrope\",\"Helvetica Neue\",\"PingFang SC\",sans-serif;font-variant-numeric:tabular-nums lining-nums}\nbutton:disabled{cursor:default;color:var(--sub)}\n.small,small{font-size:12px;color:var(--sub)}\n.up{color:var(--red)}\n.down{color:var(--green)}\n.ink{color:var(--text)}\n.muted{color:var(--sub)}\n.row,.menu,.filters,.title,.legend,.right,.bar-line,.sect-title,.moves,.source,.plot-head,.total,.lab,.tabs,.switch,.ticker,.point,.shift-head{display:flex;align-items:center}\n.row,.filters,.title,.right,.bar-line,.sect-title,.plot-head,.source,.ticker,.point,.shift-head{justify-content:space-between;gap:12px;flex-wrap:wrap}\n.title{gap:18px}\n.sect-title{align-items:flex-start}\n.header{margin-bottom:17px}\n.menu{gap:18px;flex-wrap:wrap}\n.source{margin-top:7px;gap:4px 20px;font-size:13px;color:var(--sub);font-variant-numeric:tabular-nums}\n.source b{font-weight:600;color:var(--text)}\n.source .row{gap:4px 16px;justify-content:flex-start}\n.tabs{gap:19px;flex-wrap:wrap}\n.tabs button{position:relative;color:var(--sub);font-weight:500;padding:6px 1px 8px;border-radius:0}\n.tabs button[aria-pressed=true]{color:var(--red);font-weight:650}\n.tabs button[aria-pressed=true]::after{content:\"\";position:absolute;inset:auto 0 0;height:2px;background:currentColor}\n.switch{gap:2px;background:#f2f2ee;padding:3px;border-radius:5px;font-size:13px;line-height:1.45;align-self:center}\n.switch button{padding:6px 11px;color:#4b5a69;white-space:nowrap;min-height:30px}\n.switch button[aria-pressed=true]{color:var(--text);background:var(--bg);box-shadow:0 0 0 1px #dfdfd9,0 1px 2px #362e260d;font-weight:630}\nselect,.download{background-color:var(--bg);border:1px solid #d7d8d3;padding:7px 9px;min-height:35px;font-size:13px;max-width:100%}\nselect:hover,.download:hover{border-color:#adaca7}\n.download{display:inline-flex;align-items:center;gap:7px;font-weight:520}\n.filters{border-block:1px solid var(--rule);padding:11px 0;gap:10px 16px}\n.right{gap:10px;justify-content:flex-start}\n.stage{display:grid;grid-template-columns:minmax(0,1.93fr) minmax(355px,1fr);gap:24px;margin-top:19px;align-items:stretch}\n.stage>*{min-width:0}\n.plot-head{margin-bottom:11px;min-height:24px;gap:6px 8px}\n.legend{font-size:12px;gap:6px;color:var(--sub);flex-wrap:wrap}\n.legend i{width:16px;height:10px;border-radius:1px}\n.swatches{display:flex;gap:2px;align-items:center}\n.mosaic{position:relative;isolation:isolate;min-width:0}\n.map{position:relative;height:403px;min-width:0;overflow:visible;margin:-1px}\n.tile{position:absolute;padding:0;text-align:center;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.3;overflow:hidden;white-space:nowrap;border-radius:2px;isolation:isolate;gap:2px}\n.tile:hover{filter:brightness(.96)}\n.tile[aria-pressed=true]::after{content:\"\";position:absolute;inset:1px;border-radius:2px;box-shadow:inset 0 0 0 2px #fafbf9,inset 0 0 0 4px #203b52;pointer-events:none}\n.tile:focus-visible{filter:none;outline:2px solid #c28617;outline-offset:1px}\n.tile span,.tile b{display:block;pointer-events:none;white-space:pre}\n.tile b{font-weight:630;font-size:1.08em}\n.tile span:first-child{font-weight:550}\n.tile .shift{font-weight:450;font-size:.88em}\n.tile .cap{font-size:.8em}\n.tile.big{gap:5px}\n.tile.big b{font-size:1.5em;line-height:1.16;font-weight:620;letter-spacing:-.02em}\n.tile.big .shift{font-size:.75em}\n.tip{position:absolute;z-index:5;background:#182d41;color:#fafbf9;border-radius:4px;padding:7px 11px;font-size:13px;line-height:1.65;box-shadow:0 2px 12px #0b254024;pointer-events:none;max-width:96%}\n.tip b{font-weight:600}\n.map-note{display:flex;flex-wrap:wrap;justify-content:space-between;gap:3px 10px;margin:9px 0 0;font-size:12px;color:var(--sub)}\n.detail{border-left:1px solid var(--rule);padding-left:22px;scroll-margin-top:130px;display:flex;flex-direction:column;gap:10px}\n.ticker{flex-wrap:nowrap;gap:8px}\n.ticker select{font-size:18px;font-weight:660;padding:1px 3px 1px 0;border:0;color:var(--text);margin-left:-3px;min-height:28px;flex-shrink:1}\n.ticker small{white-space:nowrap}\n.total{align-items:baseline;gap:4px 12px;flex-wrap:wrap;font-size:13px}\n.large{font-size:31px;letter-spacing:-.023em;line-height:1.14;font-weight:620}\n.total span b{font-weight:570}\n.point{font-size:12px;color:var(--sub);gap:4px}\n.point strong{color:var(--text);font-weight:600}\n.graph{width:100%;display:block;touch-action:pan-y;cursor:crosshair;color:#5a6a79;height:144px;margin-top:3px}\n.graph text{font-size:11.5px;fill:currentColor;font-variant-numeric:tabular-nums}\n.graph text.tag{font-size:11px;fill:#fbfbfa}\n.line-section{margin-top:1px}\n.peers{border-top:1px solid var(--rule);padding-top:12px;flex:1;display:flex;flex-direction:column;gap:7px;justify-content:space-evenly}\n.peers h4{font-size:13px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px}\n.peers h4 small{font-weight:400}\n.peer{display:grid;grid-template-columns:6.6em 1fr 4.7em;gap:8px;align-items:center;min-height:22px;line-height:1.25;width:100%;font-size:13px;text-align:left}\n.peer[aria-pressed=true]{font-weight:650;color:var(--blue)}\n.peer .num{text-align:right}\n.peer:last-child{margin-bottom:2px}\n.rail{display:block;background:#f0f1ef;overflow:hidden;height:7px;border-radius:1px;position:relative}\n.rail i{display:block;height:100%;background:#98aabb}\n.peer[aria-pressed=true] i,.rail.active i{background:#315879}\n.disclosure-dot{display:inline-block;background:#1b517a;width:8px;height:8px;border-radius:50%;margin-right:4px}\n.disclosure-dot.alt{background:#bd7430}\n.fact{font-size:13px;color:var(--sub)}\n.fact b{font-weight:600;color:var(--text)}\n.moves{border-block:1px solid var(--rule);padding:12px 0;margin-top:15px;align-items:center;font-size:13px;gap:10px 22px;flex-wrap:wrap}\n.move-group{display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 16px}\n.move-group b{font-weight:600}\n.jump{color:var(--text);display:inline-flex;gap:5px;align-items:baseline}\n.jump:hover{text-decoration:underline;text-underline-offset:4px}\n.jump .num{font-weight:540}\n.panel{margin-top:17px}\n.panel .row{gap:8px 16px}\n.panel .tabs{font-size:15px}\n.query{position:relative;display:flex;align-items:center;gap:6px;border-bottom:1px solid #cdd0ce;color:var(--sub);padding:1px 0 4px}\n.query input{width:115px;background:none;appearance:none;outline-offset:2px;padding:3px 1px;border:0;font-size:13px;cursor:text;line-height:1.45}\n.query input::placeholder{color:#5a6976}\n.caption{margin:9px 0;color:var(--sub);font-size:13px}\n.order{display:flex;align-items:center;gap:10px;flex-wrap:wrap}\n.order select{font-size:12px;min-height:32px;padding:4px 5px}\ntable{border-collapse:collapse;width:100%;font-size:13px;line-height:1.45;text-align:right;white-space:nowrap}\ntd,th{padding:10px 11px;vertical-align:middle}\nthead th{background:#f4f4f0;color:#4c5e6c;font-weight:550}\nthead button{width:100%;text-align:inherit;line-height:1.5}\nthead button[aria-pressed=true]{font-weight:650;color:#223c56}\ntbody th,tbody td{border-bottom:1px solid #e9eae5}\ntbody th,thead th:first-child{text-align:left}\ntbody th{font-weight:500}\ntbody tr:hover{background:#f8f8f4}\ntr.picked{background:#f1f5f7}\ntr.picked th{font-weight:650}\ntd span{display:inline-block}\ntd .pct{min-width:4.7em;text-align:right}\ntd .rail{height:7px;width:clamp(54px,11cqi,165px)}\ntd .rail i{background:#6687a5}\ntd .rail.active i{background:#284e72}\ntbody button{display:flex;align-items:center;text-align:left;width:100%;min-height:24px}\n.rnk{width:25px;color:#657586;font-size:12px;font-weight:450;flex:none}\n.bar-line{flex-wrap:nowrap;gap:7px;justify-content:flex-end}\n.delta-bar{position:relative;display:block;height:13px;width:clamp(60px,8cqi,118px)}\n.delta-bar::after{position:absolute;inset:0 auto 0 50%;width:1px;background:#bdbdb7}\n.delta-bar i{position:absolute;top:3px;height:7px}\n.spark{width:86px;height:25px;margin-left:auto}\n.note{color:var(--sub);line-height:1.8;font-size:13px}\ndetails.method{margin-top:15px;font-size:13px;color:var(--sub);border-top:1px solid var(--rule);padding-top:14px}\n.method p{max-width:80em;margin-top:6px}\n.method summary{cursor:pointer;font-size:14px;color:var(--text);font-weight:600}\n.sr{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}\n.no-result{padding:32px 0;text-align:center;white-space:normal}\n.mobile-label{display:none}\n@container iv (max-width:1120px){\n  .stage{gap:16px;grid-template-columns:minmax(0,1.7fr) minmax(295px,1fr)}\n  .detail{padding-left:16px}\n  .in{padding:17px 16px}\n  td,th{padding:9px 7px}\n  .tabs{gap:13px}\n}\n@container iv (max-width:945px){\n  .filters .right{width:100%;justify-content:space-between}\n  .stage{grid-template-columns:1fr}\n  .detail{border:none;border-top:1px solid var(--rule);padding:14px 0 0;display:grid;grid-template-columns:1fr 1fr;gap:10px 22px}\n  .peers{grid-column:2;grid-row:1/4;border:none;padding:0}\n  .detail>div:not(.peers){grid-column:1}\n  .map{height:390px}\n  .fact{grid-column:1/-1}\n  .moves{gap:8px}\n  .move-group{flex:1 1 100%;gap:6px 12px}\n}\n@container iv (max-width:825px){\n  td .rail,td .delta-bar{display:none}\n  td,th{padding-inline:6px}\n  .spark{width:66px}\n}\n@container iv (max-width:665px){\n  .in{padding:15px 12px}\n  .header{margin-bottom:11px}\n  h2{font-size:20px}\n  .menu{gap:8px;justify-content:space-between;flex:1}\n  .title{gap:9px}\n  .filters{gap:9px}\n  .filters .right{gap:8px;justify-content:flex-start}\n  .header .sect-title{align-items:center;gap:7px 15px}\n  .source{font-size:12px}\n  .download{font-size:12px;padding:6px 8px;min-height:32px}\n  .switch button{padding:6px 9px}\n  .detail{display:flex;gap:8px;padding-top:10px;scroll-margin-top:80px}\n  .peers{padding-top:10px;border-top:1px solid var(--rule)}\n  .peer{min-height:27px}\n  .legend{font-size:11.5px;gap:4px}\n  .plot-head{gap:5px 10px}\n  .map{height:375px}\n  .moves{gap:10px}\n  .move-group{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px 9px}\n  .move-group b{grid-column:1/-1}\n  .jump{display:flex;flex-wrap:wrap;gap:2px 4px;font-size:13px;white-space:normal;text-align:left}\n  .jump .num{display:block}\n  .panel .tabs{font-size:14px;gap:13px}\n  table,tbody{display:block;width:100%}\n  thead{display:none}\n  tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:11px 0;border-bottom:1px solid var(--rule);gap:7px}\n  tbody th,tbody td{display:block;border:none;padding:0;white-space:normal;text-align:left;min-width:0}\n  tbody th{grid-column:1/-1;font-weight:640;font-size:14px}\n  td .bar-line{justify-content:start}\n  td .pct{min-width:0}\n  td .mobile-label{display:block;font-size:12px;color:var(--sub);margin-bottom:3px}\n  .spark{width:100%;max-width:92px;margin:0}\n  tr.picked{background:transparent}\n  tr.picked th{color:#255a83}\n  td.no-result{grid-column:1/-1}\n  td.tint{padding:4px}\n  .order{width:100%;justify-content:space-between}\n  .caption{font-size:12px}\n  .graph{height:150px}\n}\n@container iv (max-width:488px){\n .type{display:grid;grid-template-columns:1fr 1fr;width:100%;gap:2px 9px}\n .type button{padding:6px 0}\n .filters .right{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px 6px}\n .right .period{grid-column:1/-1}\n .filters .right .period button{flex:1}\n .right>select{padding-inline:4px;width:100%}\n .right .switch:not(.period){font-size:12px}\n .right .switch:not(.period) button{padding:5px 6px}\n .map{height:362px}\n .source .row{gap:0 10px}\n .query{flex:1}\n .query input{width:100%}\n .graph text{font-size:11px}\n}\n@container iv (max-width:360px){\n .in{padding:12px 9px}\n .menu{width:100%;flex-wrap:wrap}\n .menu button{font-size:12px}\n .menu .switch button{padding-inline:7px}\n .download svg{display:none}\n .filters .right{display:flex}\n .filters .right select{width:auto;max-width:100%}\n .filters .right .period{width:100%}\n .map{height:336px}\n .panel .tabs{font-size:13px;gap:9px}\n tbody tr{grid-template-columns:repeat(2,minmax(0,1fr))}\n .order{gap:6px}\n .order select{max-width:50%}\n .move-group{grid-template-columns:1fr 1fr}\n}\n@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}\n.lab{gap:12px;flex-wrap:wrap}\n.layout{background:#f4f4f1;padding:2px}\n.layout button{font-size:12px;padding:4px 9px;min-height:25px}\n.map.grid .tile{gap:2px;line-height:1.21}\n.map.grid .tile .shift{font-size:12px}\n.stage:has(.grid) .detail{align-self:start;position:sticky;top:120px}\n@container iv (max-width:945px){\n .stage:has(.grid) .detail{position:static;align-self:stretch}\n}\n@container iv (max-width:665px){\n .in{padding-top:13px}\n .menu{flex-basis:100%}\n .header .sect-title{gap:8px}\n .source{margin-top:7px}\n .source .row{gap:0 12px}\n .plot-head{margin-bottom:9px}\n .stage{margin-top:13px;gap:12px}\n}\n@container iv (min-width:471px) and (max-width:665px){.menu{flex:0 1 auto}}\n@container iv (max-width:488px){\n .right .switch:not(.period) button{padding-inline:6px}\n .type button{min-height:33px}\n .lab{width:100%;justify-content:space-between}\n .graph{text-rendering:optimizeLegibility}\n}\n@container iv (max-width:380px){\n .filters .right select{font-size:12px;padding-inline:3px}\n .right .switch:not(.period) button{padding-inline:4px}\n .menu{flex:1 1 100%}\n}\n@container iv (max-width:315px){\n .menu .download{padding-inline:5px}\n .layout button{padding-inline:5px}\n .right .switch:not(.period) button{padding-inline:7px}\n}\n";
const disclosureStyles=`
.industry-details{margin-top:15px;border-top:1px solid var(--rule)}
.industry-details>summary{display:flex;gap:14px;align-items:center;min-height:48px;cursor:pointer;list-style:none;font-size:15px;font-weight:600}
.industry-details>summary::-webkit-details-marker{display:none}
.industry-details>summary small{font-size:13px;font-weight:400;color:var(--sub)}
.industry-details>summary .action{display:flex;align-items:center;gap:9px;margin-left:auto;padding-right:5px;color:var(--blue);font-size:13px;font-weight:500}
.industry-details>summary .action::after{content:"";width:7px;height:7px;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:translateY(-2px) rotate(45deg)}
.industry-details[open]>summary .action::after{transform:translateY(2px) rotate(225deg)}
.industry-details>summary:hover .action{color:inherit}
.industry-details[open] .when-closed,.industry-details:not([open]) .when-open{display:none}
.industry-details .moves,.industry-details:not([open])+.method{margin-top:0}
@container iv (max-width:420px){.industry-details>summary small{display:none}}
`;
const types={all:'全部主动权益',stock:'普通股票型',tilt:'偏股混合型',flex:'灵活配置型'};
const terms={'1w':'近一周','1m':'近一月','3m':'近三月'},weights={asset:'规模加权',equal:'基金等权'};
const bases={nav:'占基金净值',mix:'占已映射行业'};
const fmt=(r,d=2)=>Number.isFinite(r)?(r*100).toFixed(d):'—';
const pct=r=>Number.isFinite(r)?(r>0&&r<.00005?'<0.01%':fmt(r)+'%'):'—';
const pp=r=>!Number.isFinite(r)?'—':Math.abs(r)<1e-10?'0.00':(r<0?'−':'+')+(Math.abs(r)<.00005?'<0.01':fmt(Math.abs(r)));
const color=x=>x>1e-10?'up':x< -1e-10?'down':'';
const nfmt=n=>Number(n).toLocaleString('zh-CN');
const sum=a=>a.reduce((x,y)=>x+y,0);
const cap=(x,m,M)=>Math.min(Math.max(x,m),M);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day=s=>s.slice(5).replace('-','/');
const dateLabel=d=>d.slice(0,4)+(d.slice(5,7)==='06'?' 中报':' 年报');
const shades=['#155f56','#347b6e','#7ab5a2','#c0dfd2','#deede6','#ebece6','#fae7e1','#f4ccbd','#ecac96','#be564c','#a1313c'];
function shade(d){
 const k=!Number.isFinite(d)?0:Math.abs(d);
 const i=k<.0001?0:k<.0005?1:k<.001?2:k<.0025?3:k<.005?4:5;
 return {bg:shades[5+(d<0?-i:i)],fg:i>=4?'#fffdf6':d<0?'#133e38':i?'#592623':'#293e49'};
}
const icon={download:'<path d="M8 1v9m-4-4 4 4 4-4M2 10v4h12v-4"/>',search:'<circle cx="6.6" cy="6.6" r="4.9"/><path d="m10 10 4.5 4.5"/>'};
const svgIcon=key=>`<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon[key]}</svg>`;
const buttons=(obj,key,val,label,cls='switch')=>`<div role="group" aria-label="${label}" class="${cls}">${Object.entries(obj).map(([id,name])=>`<button type="button" data-${key}="${id}" aria-pressed="${val===id}">${esc(name)}</button>`).join('')}</div>`;
const options=(o,v)=>Object.entries(o).map(([id,t])=>`<option value="${id}" ${id===String(v)?'selected':''}>${esc(t)}</option>`).join('');
const select=(obj,key,val,label)=>`<select data-${key} aria-label="${label}">${options(obj,val)}</select>`;
const rail=(v,top,highlight=false)=>`<span class="rail ${highlight?'active':''}" aria-hidden="true"><i style="width:${100*v/(top||1)}%"></i></span>`;
// Squarify the ordered weights into strips with similar aspect ratios. Raw weights drive all areas.
function layout(rows,width,height){
 const remaining=rows.filter(d=>d.value>0).map(r=>({...r,area:width*height*r.value/sum(rows.map(v=>v.value))}));
 let x=0,y=0,w=width,h=height;
 const out=[];
 while(remaining.length){
  const side=Math.min(w,h);
  const strip=[];
  let worst=Infinity,total=0;
  while(remaining.length){
   const next=remaining[0],t=total+next.area;
   const score=Math.max(side**2*(strip[0]||next).area/(t*t),t*t/(side**2*next.area));
   if(strip.length&&score>worst)break;
   worst=score;total=t;strip.push(remaining.shift());
  }
  const wide=w>=h,len=total/side;
  let offset=0;
  strip.forEach(r=>{
   const span=r.area/len;
   out.push({...r,x:x+(wide?0:offset),y:y+(wide?offset:0),w:wide?len:span,h:wide?span:len});
   offset+=span;
  });
  if(wide){x+=len;w-=len}else{y+=len;h-=len}
 }
 return out;
}
function spark(y){
 if(y.length<2)return '—';
 const lo=Math.min(...y),hi=Math.max(...y);
 const p=y.map((v,i)=>(2+86*i/(y.length-1))+","+(23-20*(v-lo)/(hi-lo||1))).join(' ');
 const tint=y.at(-1)>=y[0]?'#ad323c':'#267766';
 return `<svg class="spark" viewBox="0 0 90 26" preserveAspectRatio="none" aria-hidden="true"><path d="M1 24H89" stroke="#e3e6e4"/><polyline fill="none" stroke="${tint}" points="${p}" vector-effect="non-scaling-stroke" stroke-width="1.45" stroke-linejoin="round"/></svg>`;
}
function mount(host,payload){
 const root=host.shadowRoot||host.attachShadow({mode:'open'});
 const $=q=>root.querySelector(q),$$=q=>Array.from(root.querySelectorAll(q));
 if(!payload||payload.schema!==1||payload.names?.length!==30||payload.windows?.['1m']?.dates.at(-1)!==payload.end||!payload.periods?.length){
  root.textContent='行业配置数据缺失或版本不符，暂不展示。';return ()=>{};
 }
 const {names,windows,periods}=payload;
 let s={shape:'area',mode:'daily',group:'all',weight:'asset',period:'1m',basis:'nav',idx:-1,report:periods.length-1,tab:'rank',order:'value',asc:false,q:''};
 let chart=null,box=null,session=null,cleaned=false,frame,latestW=0;
 const events=new AbortController();
 const on=(el,name,fn,opts={})=>el.addEventListener(name,fn,{...opts,signal:events.signal});
 const dateOptions=Object.fromEntries(periods.map((p,i)=>[i,dateLabel(p.date)]));
 const daily=()=>s.mode==='daily';
 const group=(id=s.group)=>windows[s.period].groups[id];
 const pair=(id=s.group)=>group(id)[s.weight];
 const label=()=>daily()?bases[s.basis]:'占基金净值';
 const shortPeriod=()=>daily()?terms[s.period]:'较上期';
 function compute(){
  const w=windows[s.period],isDaily=daily(),p=periods[s.report],g=group();
  const dates=isDaily?w.dates:periods.slice(0,s.report+1).map(r=>r.date);
  const values=isDaily?pair()[s.basis]:periods.slice(0,s.report+1).map(r=>r[s.weight].actual);
  const from=isDaily?0:values.length-2;
  const rows=names.map((name,i)=>{
    const path=values.map(v=>v[i]),value=path.at(-1),first=path[from]??null;
    const model=p[s.weight].estimate[i];
    const nav=pair().nav.map(v=>v[i]),mix=pair().mix.map(v=>v[i]);
    return {name,i,path,value,first,change:first===null?null:value-first,model,bias:model-value,up:g.up[i]/g.n,
      nav:nav.at(-1),navChange:nav.at(-1)-nav[0],mix:mix.at(-1),mixChange:mix.at(-1)-mix[0],
      passive:pair().passive[i],residual:pair().residual[i],
      ...Object.fromEntries(Object.keys(types).map(id=>[id,pair(id)[s.basis].at(-1)[i]])),
      ...Object.fromEntries(periods.map((r,j)=>['report'+j,r[s.weight].actual[i]]))};
  }).sort((a,b)=>b.value-a.value||a.i-b.i);
  rows.forEach((v,i)=>v.rank=i+1);
  if(s.idx<0)s.idx=rows[0].i;
  session={w,dates,rows,p,n:isDaily?g.n:p.n,total:sum(values.at(-1)),top:sum(rows.slice(0,5).map(r=>r.value)),current:rows.find(r=>r.i===s.idx)};
 }
 const head=()=>{
  const {w,dates,p,n,total,top}=session;
  return `<header class="header">
    <div class="sect-title"><div class="title"><h2>行业配置全景</h2></div>
     <div class="menu">${buttons({daily:'日频估计',report:'完整披露'},'mode',s.mode,'数据来源')}
     <button class="download" type="button" data-export>${svgIcon('download')}导出明细</button></div>
    </div>
    <div class="source">
      <div class="row">${daily()?`<span>${dates[0]} 至 ${payload.end}</span><span>固定样本 <b>${nfmt(n)}</b> 只</span><span>${payload.algorithm} · 收盘后估计</span>`:`<span>${p.date} · 全部主动权益</span><span>完整披露样本 <b>${nfmt(n)}</b> 只</span><span>半年报与年报 · 逐股汇总</span>`}</div>
      <div class="row">${!daily()||s.basis==='nav'?`<span>已映射行业占净值 <b data-total>${pct(total)}</b></span>`:''}<span>前五行业${daily()&&s.basis==='mix'?'占已映射行业':'占净值'} <b data-top>${pct(top)}</b></span></div>
    </div></header>
    <div class="filters">
      ${daily()?buttons(types,'group',s.group,'基金分类','tabs type'):`<div class="right">${select(dateOptions,'report',s.report,'披露报告期')}<span class="muted">中信一级行业 · 占基金净值</span></div>`}
      <div class="right">
       ${select(weights,'weight',s.weight,'汇总权重')}
       ${daily()?buttons(bases,'basis',s.basis,'行业权重分母')+buttons(terms,'period',s.period,'观察窗口','switch period'):'<span class="small">各期样本独立，跨期差值包含样本变化</span>'}
      </div>
    </div>`;
 };
 function summary(){
   const {rows}=session;
   if(rows[0].change===null)return '<div class="moves">当前为可核验的首个披露期，没有更早的可比数据。</div>';
   const half=k=>{
     const a=rows.filter(r=>r.change*k>0).sort((x,y)=>k*(y.change-x.change)).slice(0,3);
     return `<div class="move-group"><b>${k>0?'增幅':'降幅'}居前</b>${a.map(r=>`<button type="button" class="jump" data-goto="${r.i}">${esc(r.name)} <span class="num ${color(r.change)}">${pp(r.change)}</span></button>`).join('')||'无'}</div>`;
   };
   return `<div class="moves">${half(1)}${half(-1)}<small>单位为百分点</small></div>`;
 }
 function paint(){
   const oldOpen=$('.method')?.open;
   const detailsOpen=$('.industry-details')?.open;
   compute();
   root.innerHTML=`<style>${styles}${disclosureStyles}</style><div class="i"><div class="in">${head()}
    <div class="stage"><div class="mosaic">
     <div class="plot-head"><div class="lab"><h3>30 行业分布</h3>${buttons({area:'面积图',grid:'等格图'},'shape',s.shape,'行业图布局','switch layout')}</div>${session.rows[0].change===null?'<span class="small">无上期对照</span>':`<div class="legend">${daily()?terms[s.period]+'变化':'较上期变化'}<span>减少</span><span class="swatches" aria-hidden="true">${[0,1,3,5,7,9,10].map(i=>`<i style="background:${shades[i]}"></i>`).join('')}</span>增加</div>`}</div>
     <div class="map ${s.shape}" role="group" aria-label="30 行业配置图，选择行业查看走势"></div>
     <div class="tip" hidden></div>
     <div class="map-note"><span>${s.shape==='grid'?'按权重从高到低排列':'面积表示权重'} · ${label()}</span><span>选择色块查看详情</span></div>
    </div><div class="detail" aria-label="所选行业趋势"></div></div>
    <details class="industry-details" ${detailsOpen?'open':''}>
     <summary>行业明细<small class="when-closed">${daily()?'配置排名 · 类型对比 · 变化分解':'历次完整披露'}</small>
      <span class="action" aria-hidden="true"><span class="when-closed">展开</span><span class="when-open">收起</span></span>
     </summary>
     ${summary()}<section class="panel"></section>
    </details>
    <details class="method" ${oldOpen?'open':''}><summary>数据来源与计算口径</summary>${method()}</details>
    </div></div>`;
   drawMap();detail();tableMenu();latestW=$('.i').clientWidth;
 }
 function method(){
   return `<p>${daily()?`当前按${types[s.group]}的固定样本汇总。期末池 ${nfmt(group().pool)} 只，窗口内净值、规模和每日模型数据完整的有 ${nfmt(group().n)} 只。规模加权使用期初已知的 ${group().period} 组合净资产，等权使用相同样本。各窗口重新定样定权，同一日的期末值可能不同。`:`仅使用半年报和年报的完整逐股持仓，每期采用可配对的全市场样本。各期分母独立计算，不能据此推断真实买卖。估计采用报告期末最后交易日的同样本模型值。`}</p>
    <p>行业图仅覆盖可映射到中信一级的 A 股。港股、未知残余和未映射项不分配到行业。占基金净值为直接汇总的行业权重。行业内占比为各行业权重除以当日 30 行业合计，合计 100%。两种口径的色块面积相同，读数和变化不同。数字独立舍入，变化用未舍入权重计算。</p>
    <p>权重增加和减少分别用红、绿表示，颜色深浅按变化绝对值分档，分界为 0.01、0.05、0.10、0.25 和 0.50 个百分点。极小色块不显示文字，切换到等格图可同时查看全部行业。</p>
    <p>净值权重上升比例按基金只数计算，比较期末和期初的行业净值权重。配置变化会受价格、披露更新和估计误差影响。分类依据为 ${payload.classification.asof} 的 Wind 记录，${payload.classification.other} 只未归入三个子类的基金保留在全市场母体。当前目录回看有存续偏差。${payload.algorithm} 使用当日收盘数据，无法完整核实历史首发时间，不能作为盘前预测。</p>`;
 }

 function drawMap(){
   const map=$('.map');if(!map||!map.clientWidth)return;
   const grid=s.shape==='grid';
   const cols=map.clientWidth>=600?6:map.clientWidth>=445?5:map.clientWidth>=380?3:map.clientWidth>=275?3:2;
   const cell=map.clientWidth/cols;
   if(grid)map.style.height=Math.ceil(30/cols)*(cell>=113?84:cell>=88?92:96)+'px';
   const line=map.clientHeight/Math.ceil(30/cols);
   const rects=grid?session.rows.map((r,j)=>({...r,x:(j%cols)*cell,y:Math.floor(j/cols)*line,w:cell,h:line})):layout(session.rows,map.clientWidth,map.clientHeight);
   map.innerHTML=rects.map(r=>{
    const w=r.w-2.5,h=r.h-2.5,skin=shade(r.change);
    const big=w>=126&&h>118;
    let size=big?Math.min(22,Math.floor((w-14)/r.name.length)):w>=92&&h>=80?16:w>=62&&h>=60?14:12;
    size=grid?(w>120?15:w>100?14:12):cap(size,12,22);
    // Keep the whole name, including the longest labels. Small rectangles stay interactive.
    const maxName=Math.floor((w-11)/size);
    const full=r.name.length<=maxName;
    const wrapped=!full&&maxName>=2&&r.name.length<=maxName*2&&h>size*2.7+8;
    const showName=grid||(full&&h>size*1.4+7)||wrapped;
    const showValue=grid||(showName&&w>4.25*size+6&&h>(wrapped?4.3:3.05)*size+8);
    const showDelta=(grid||(showValue&&w>=size*5.1&&h>=(wrapped?5.9:4.55)*size+11))&&r.change!==null;
    const divide={'电力设备及新能源':4,'电力及公用事业':3,'非银行金融':3,'消费者服务':3};
    const at=divide[r.name]||Math.ceil(r.name.length/2);
    const text=wrapped?r.name.slice(0,at)+'\n'+r.name.slice(at):r.name;
    const label=esc(r.name+' '+pct(r.value)+(r.change!==null?'，变化 '+pp(r.change)+' 个百分点':''));
    return `<button type="button" class="tile ${big?'big':''}" aria-label="${label}" aria-pressed="${s.idx===r.i}" data-sector="${r.i}" style="left:${r.x+1.25}px;top:${r.y+1.25}px;width:${Math.max(.1,w)}px;height:${Math.max(.1,h)}px;color:${skin.fg};background-color:${skin.bg};font-size:${size}px">
    ${showName?`<span>${esc(text)}</span>`:''}${showValue?`<b class="num">${pct(r.value)}</b>`:''}${showDelta?`<span class="shift">${pp(r.change)}${big&&w>=189?' 个百分点':''}</span>`:''}</button>`;
   }).join('');
 }
 function hover(el,ev){
   const tip=$('.tip');if(!tip)return;
   if(!el){tip.hidden=true;return}
   const r=session.rows.find(x=>x.i===Number(el.dataset.sector));
   const outer=$('.mosaic').getBoundingClientRect(),b=el.getBoundingClientRect();
   tip.innerHTML=`<b>${esc(r.name)}　${pct(r.value)}</b><br>${r.change==null?'首期披露':shortPeriod()+' '+pp(r.change)+' 个百分点'}`;
   tip.hidden=false;
   const x=(ev?.clientX??(b.left+b.width/2))-outer.left;
   const y=(ev?.clientY??b.top)-outer.top;
   tip.style.left=cap(x+12,2,outer.width-tip.offsetWidth-2)+'px';
   tip.style.top=(y>tip.offsetHeight+14?y-tip.offsetHeight-10:y+16)+'px';
 }
 function detail(){
   const r=session.current,g=group(),order=Object.fromEntries(names.map((name,i)=>[i,name]));
   const peers=Object.entries(types).map(([id,name])=>({id,name,v:r[id]}));
   const highest=Math.max(...peers.map(x=>x.v));
   const {p}=session;
   const aside=daily()?`<div class="peers"><h4>各类基金的${esc(r.name)}配置<small>${label()}</small></h4>
    ${peers.map(({id,name,v})=>`<button type="button" class="peer" data-peer="${id}" aria-pressed="${s.group===id}"><span>${name}</span>${rail(v,highest)}<span class="num">${pct(v)}</span></button>`).join('')}</div>
    <p class="fact">${nfmt(g.up[r.i])} / ${nfmt(g.n)} 只基金的${esc(r.name)}净值权重上升，占 <b>${pct(r.up)}</b>。</p>`:
    `<div class="peers"><h4>同一批基金的期末对照<small>估计日 ${p.estimateDay}</small></h4>
     <div class="peer"><span>实际披露</span>${rail(r.value,Math.max(r.value,r.model),true)}<span class="num">${pct(r.value)}</span></div>
     <div class="peer"><span>模型估计</span>${rail(r.model,Math.max(r.value,r.model))}<span class="num">${pct(r.model)}</span></div>
     <p class="fact">模型估计减实际披露为 <b>${pp(r.bias)}</b> 个百分点。</p></div>
     <p class="fact">完整持仓按报告期末汇总，披露时间晚于报告期。</p>`;
   $('.detail').innerHTML=`<div class="ticker">${select(order,'industry',r.i,'选择行业')}<small>配置排名　<b>${r.rank}</b> / 30</small></div>
     <div class="total"><strong class="large" data-value>${pct(r.value)}</strong><span class="${color(r.change)}">${r.change===null?'首期披露':shortPeriod()+' <b>'+pp(r.change)+'</b> 个百分点'}</span></div>
     <div class="line-section">
     <div class="point"><span>${label()} · ${daily()?'日频估计':'历次披露'}</span><span data-cursor></span></div>
     <svg class="graph" tabindex="0" role="slider" aria-label="${esc(r.name)}行业配置走势" aria-valuemin="1" aria-valuemax="${r.path.length}"></svg>
     </div>${aside}`;
   graph();
 }
 function graph(){
   const svg=$('.graph');if(!svg||svg.clientWidth<20)return;
   const {current:r,dates}=session,ys=r.path,last=ys.length-1,width=svg.clientWidth,height=svg.clientHeight;
   const a=Math.min(...ys),b=Math.max(...ys);
   const range=Math.max(b-a,.0005),emin=Math.max(0,a-range*.1),emax=b+range*.10;
   const left=width<295?47:52,right=width-20,high=13,low=height-30;
   const x=i=>last?left+i*(right-left)/last:(left+right)/2;
   const y=v=>low-(v-emin)/(emax-emin)*(low-high);
   const path=ys.map((v,i)=>(i?'L':'M')+x(i)+' '+y(v)).join(' ');
   const ticks=width<270?3:width<380?4:5,count=Math.min(ticks,ys.length);
   const tickset=Array.from({length:count},(_,i)=>Math.round(i*last/(count-1||1)));
   const xdate=d=>daily()?day(d):d.slice(2,4)+'.'+d.slice(5,7);
   svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
   svg.innerHTML=Array.from({length:4},(_,i)=>{
     const v=emin+i*(emax-emin)/3;
     return `<path d="M${left} ${y(v)}H${right}" stroke="#dfe4e4" stroke-dasharray="3 3"/><text x="${left-7}" y="${y(v)+4}" text-anchor="end">${fmt(v,range<.0008?3:2)}%</text>`;
   }).join('')+tickset.map(i=>`<text text-anchor="middle" x="${x(i)}" y="${height-7}">${xdate(dates[i])}</text>`).join('')+
    `<path d="${path} L${x(last)} ${low} H${x(0)} Z" fill="#345d80" opacity=".075"/>
     <path d="${path}" stroke="var(--linechart)" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" fill="none"/>
     ${!daily()?ys.map((v,i)=>`<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="var(--linechart)"/>`).join(''):''}
     <g><path data-vert stroke="#4f687e" stroke-dasharray="3 3"/><circle data-dot r="4.5" fill="var(--linechart)" stroke="#fffefd" stroke-width="1.5"/></g>`;
   chart={x,y,last,read:i=>{
      i=cap(i,0,last);chart.index=i;
      $('[data-vert]').setAttribute('d',`M${x(i)} ${high}V${low}M${left} ${y(ys[i])}H${x(i)}`);
      $('[data-dot]').setAttribute('cx',x(i));$('[data-dot]').setAttribute('cy',y(ys[i]));
      $('[data-cursor]').innerHTML=`${dates[i]}　<strong>${pct(ys[i])}</strong>`;
      svg.setAttribute('aria-valuenow',i+1);svg.setAttribute('aria-valuetext',dates[i]+' '+pct(ys[i]));
   },locate:ev=>{
      const b=svg.getBoundingClientRect();
      const i=Math.round(((ev.clientX-b.left)*width/b.width-left)/Math.max(right-left,1)*last);
      chart.read(i);
   }};
   chart.read(last);
 }
 function cols(){
   if(!daily())return [['name','行业'],...periods.map((p,i)=>['report'+i,dateLabel(p.date)]),['bias','估计偏差']];
   if(s.tab==='type')return [['name','行业'],...Object.entries(types),['spread','细类极差']];
   if(s.tab==='price')return [['name','行业'],['mix','期末行业占比'],['mixChange','总变化'],['passive','价格漂移'],['residual','剩余变化']];
   return [['name','行业'],['value','期末权重'],['first','期初权重'],['change','权重变化'],['line','区间走势'],['up','上升基金占比']];
 }
 function tableMenu(){
    const tabs=daily()?buttons({rank:'配置排名',type:'类型对比',price:'变化分解'},'tab',s.tab,'明细类型','tabs'):'<h3>历次完整披露</h3>';
    const opts=Object.fromEntries(cols().filter(([k])=>!['line','name'].includes(k)));
    const caption=!daily()?`各期按实际披露汇总。估计偏差为 ${session.p.date} 同样本的估计减披露，单位为百分点。`:
      s.tab==='price'?'仅在已映射的 30 行业内归一至 100%。总变化 = 价格漂移 + 剩余变化，单位为百分点。价格按行业成份股等权收益推算，剩余项包含模型误差。':
      s.tab==='type'?`${label()} · 每行底色越深表示该类型配置越高。细类极差为三个子类中最高值减最低值，单位为百分点。`:
      `${types[s.group]} · ${label()}。权重变化以百分点计。上升基金占比按净值权重上升的基金只数计算。`;
    $('.panel').innerHTML=`<div class="row">${tabs}<div class="order"><label class="query">${svgIcon('search')}<input type="search" aria-label="搜索行业" placeholder="搜索行业" autocomplete="off" value="${esc(s.q)}"></label>
      <select data-sort aria-label="排序方式">${Object.entries(opts).flatMap(([k,t])=>['desc','asc'].map(dir=>`<option value="${k}:${dir}" ${s.order===k&&s.asc===(dir==='asc')?'selected':''}>${t} ${dir==='asc'?'↑':'↓'}</option>`)).join('')}</select></div></div>
      <p class="caption">${caption}</p><div class="ledger"></div>`;
    table();
 }
 function table(){
   const c=cols(),rows=session.rows.map(r=>{
    const values=[r.stock,r.tilt,r.flex];return {...r,spread:Math.max(...values)-Math.min(...values)};
   }).filter(r=>r.name.includes(s.q.trim())).sort((x,y)=>(s.asc?1:-1)*(x[s.order]-y[s.order])||x.rank-y.rank);
   const limit=Math.max(...session.rows.map(r=>Math.abs(r.change??0)),.0001);
   const cells=r=>c.map(([k,title])=>{
      let text='',style='';
      if(k==='name')return `<th scope="row"><button type="button" data-goto="${r.i}" aria-label="查看${esc(r.name)}"><span class="rnk">${String(r.rank).padStart(2,'0')}</span>${esc(r.name)}</button></th>`;
      if(k==='line')text=spark(r.path);
      else if(k==='value')text=`<div class="bar-line">${rail(r.value,session.rows[0].value,r.i===s.idx)}<b class="pct">${pct(r.value)}</b></div>`;
      else if(k==='change'){
        const len=Math.abs(r.change)/limit*50;
        text=`<div class="bar-line"><span class="delta-bar" aria-hidden="true"><i style="background:${r.change>=0?'#b55655':'#428773'};left:${r.change>=0?50:50-len}%;width:${len}%"></i></span><span class="pct ${color(r.change)}">${pp(r.change)}</span></div>`;
      }else if(['mixChange','passive','residual','bias'].includes(k))text=`<span class="num ${color(r[k])}">${pp(r[k])}</span>`;
      else if(k==='spread')text=fmt(r[k]);
      else{
        text=pct(r[k]);
        if(Object.hasOwn(types,k)){
         const nums=Object.keys(types).map(id=>r[id]),min=Math.min(...nums),max=Math.max(...nums);
         style=` class="tint" style="background:rgba(47,99,146,${.03+.18*(r[k]-min)/(max-min||1)})"`;
        }
        if(k==='report'+s.report)style=' class="tint" style="background:#eaf1f5;font-weight:600"';
      }
      return `<td${style} data-col="${k}"><span class="mobile-label">${title}</span>${text}</td>`;
   }).join('');
   $('.ledger').innerHTML=`<table><thead><tr>${c.map(([k,title])=>{
      const selected=s.order===k;
      return `<th scope="col" ${selected?'aria-sort="'+(s.asc?'ascending':'descending')+'"':''}>${['name','line'].includes(k)?title:`<button type="button" data-order="${k}" aria-pressed="${selected}">${title}${selected?s.asc?' ↑':' ↓':''}</button>`}</th>`;
    }).join('')}</tr></thead>
    <tbody>${rows.map(r=>`<tr class="${r.i===s.idx?'picked':''}" data-row="${r.i}">${cells(r)}</tr>`).join('')||`<tr><td class="no-result" colspan="${c.length}">没有匹配的行业。<button type="button" data-clear>清空搜索</button></td></tr>`}</tbody></table>`;
 }

 function choose(i,jump=false){
    s.idx=i;session.current=session.rows.find(x=>x.i===i);
    $$('.tile').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.sector)===i)));
    $$('[data-row]').forEach(el=>el.classList.toggle('picked',Number(el.dataset.row)===i));
    detail();hover(null);
    if(jump){const target=$('.i').clientWidth>945?$('.stage'):$('.detail');target.scrollIntoView({block:'center',behavior:'instant'});$('[data-industry]').focus({preventScroll:true})}
 }
 function resetOrder(){s.asc=false;s.order=daily()?(s.tab==='type'?s.group:s.tab==='price'?'residual':'value'):'report'+s.report}
 function download(){
   const {rows,n,dates,p}=session;
   const money=weights[s.weight],asof=dates.at(-1);
   const data=[['主动权益行业配置',daily()?'日频估计':'完整披露',asof,money,daily()?types[s.group]:types.all,n,'只',payload.algorithm]];
   if(daily()){
    data.push(['期初日期',dates[0],'规模报告期',group().period,'当前分母',label()],
     ['占净值为模型估计。价格分解使用已映射行业归一占比，剩余项不能直接解释为交易。'],
     ['行业','期末占净值%','净值权重变化百分点','期末行业内占比%','行业内变化百分点','价格漂移百分点','剩余变化百分点','净值权重上升基金只数','占比%'],
     ...rows.map(r=>[r.name,...[r.nav,r.navChange,r.mix,r.mixChange,r.passive,r.residual].map(v=>v*100),group().up[r.i],100*r.up]),
     [],['期末配置对比',label()],['行业',...Object.values(types)],...rows.map(r=>[r.name,...Object.keys(types).map(id=>r[id]*100)]),
     [],['每日权重%',label()],['日期',...names],...dates.map((d,i)=>[d,...pair()[s.basis][i].map(z=>z*100)]));
   }else{
    data.push(['各期分母不同，差异包含样本变化。'],['报告日','估计日','基金只数','行业','披露占净值%','估计占净值%','估计偏差百分点'],
     ...periods.flatMap(t=>names.map((name,i)=>[t.date,t.estimateDay,t.n,name,t[s.weight].actual[i]*100,t[s.weight].estimate[i]*100,(t[s.weight].estimate[i]-t[s.weight].actual[i])*100])));
   }
   const csv=data.map(r=>r.map(c=>typeof c==='number'?String(Number(c.toFixed(8))):'"'+String(c).replace(/"/g,'""')+'"').join(',')).join('\r\n');
   const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
   const link=document.createElement('a');link.download=[daily()?types[s.group]:'完整披露',money,daily()?terms[s.period]:'历史行业',asof].join('-')+'.csv';
   link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
 }
 function restore(selector){$(selector)?.focus({preventScroll:true})}
 on(root,'click',ev=>{
    const el=ev.target.closest('button');if(!el)return;
    const d=el.dataset;
    if('sector'in d){choose(Number(d.sector),$('.i').clientWidth<=945&&ev.detail>0);return}
    if('goto'in d){choose(Number(d.goto),true);return}
    if('export'in d){download();return}
    if('clear'in d){s.q='';$('.query input').value='';table();restore('.query input');return}
    if('order'in d){
      s.asc=s.order===d.order?!s.asc:false;s.order=d.order;tableMenu();restore('[data-order="'+d.order+'"]');return;
    }
    if('tab'in d){if(s.tab===d.tab)return;s.tab=d.tab;resetOrder();tableMenu();restore('[data-tab="'+s.tab+'"]');return}
    const key=['mode','period','group','peer','basis','shape'].find(k=>k in d);if(!key)return;
    const prop=key==='peer'?'group':key;
    if(s[prop]===d[key])return;
    const pos=el.getBoundingClientRect().top;
    s[prop]=d[key];
    if(key==='mode'){s.q='';s.tab='rank';resetOrder()}
    if(prop==='group'&&s.tab==='type')resetOrder();
    paint();
    const selector='[data-'+key+'="'+d[key]+'"]';restore(selector);
    if(key==='peer'&&$(selector))window.scrollBy({top:$(selector).getBoundingClientRect().top-pos,behavior:'instant'});
 });
 on(root,'change',ev=>{
    const d=ev.target.dataset;
    if('industry'in d){choose(Number(ev.target.value));restore('[data-industry]')}
    if('weight'in d){s.weight=ev.target.value;paint();restore('[data-weight]')}
    if('report'in d){s.report=Number(ev.target.value);resetOrder();paint();restore('[data-report]')}
    if('sort'in d){const [k,dir]=ev.target.value.split(':');s.order=k;s.asc=dir==='asc';table()}
 });
 on(root,'input',ev=>{if(ev.target.matches('.query input')){s.q=ev.target.value;table()}});
 on(root,'pointermove',ev=>{
    if(ev.target.closest('.graph')&&chart){chart.locate(ev);return}
    const b=ev.target.closest('.tile');
    if(ev.pointerType!=='touch')hover(b,ev);
 });
 on(root,'pointerout',ev=>{
    const next=ev.relatedTarget;
    if(ev.target.closest('.tile')&&!next?.closest?.('.tile'))hover(null);
    if(ev.target.closest('.graph')&&!next?.closest?.('.graph')&&ev.pointerType!=='touch'&&chart)chart.read(chart.last);
 });
 on(root,'pointerdown',ev=>{const graph=ev.target.closest('.graph');if(graph&&chart){graph.setPointerCapture(ev.pointerId);chart.locate(ev)}});
 on(root,'focusin',ev=>{if(ev.target.matches('.tile:focus-visible'))hover(ev.target)});
 on(root,'focusout',ev=>{if(ev.target.matches('.tile'))hover(null)});
 on(root,'keydown',ev=>{
    if(ev.target.matches('.graph')&&chart){
       const idx={Home:0,End:chart.last,ArrowRight:chart.index+1,ArrowLeft:chart.index-1};
       if(ev.key in idx){ev.preventDefault();chart.read(idx[ev.key])}
    }else if(ev.target.matches('.tile')){
       const tiles=$$('.tile'),i=tiles.indexOf(ev.target);
       const idx={Home:0,End:tiles.length-1,ArrowRight:i+1,ArrowLeft:i-1,ArrowDown:i+1,ArrowUp:i-1};
       if(ev.key in idx){ev.preventDefault();tiles[cap(idx[ev.key],0,tiles.length-1)].focus()}
    }
 });
 paint();
 box=new ResizeObserver(()=>{
    if(cleaned)return;
    cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
      if(cleaned||!$('.i')?.clientWidth)return;
      if($('.i').clientWidth!==latestW||$('.map')?.clientWidth&&!$('.tile')){
         latestW=$('.i').clientWidth;hover(null);drawMap();graph();
      }
    });
 });
 box.observe(host);
 return ()=>{cleaned=true;events.abort();box.disconnect();cancelAnimationFrame(frame);root.replaceChildren()};
}
return {mount};
})();
