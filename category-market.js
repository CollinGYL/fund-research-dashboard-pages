/* Category market dashboard. Sources and dates are supplied by the published data slice. */
window.CategoryMarket=(()=>{
const keys={'active-equity':'equity','pure-bond':'pure','hybrid-bond':'hybrid','primary-bond':'first','secondary-bond':'second','convertible-bond':'cb'};
const marketLayout = `
/* Stock exposure uses the market chart's palette and controls, scoped to this shadow panel. */
.sm-shortcut{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 16px;padding:9px 0;border-bottom:1px solid var(--line,#e3dfd8);font-size:13px}
.sm-shortcut b{color:var(--ink,#253247);font-weight:600}
.sm-shortcut .linkbtn{margin-left:auto;font-weight:550}
#stock-monitor{scroll-margin-top:calc(var(--desktop-top-height,104px) + 12px);--sm-line:var(--line,#e3dfd8);--sm-sub:var(--muted,#625b55);--sm-blue:#39587c;--sm-bg:#f7f6f2}
#stock-monitor button,#stock-monitor summary,#stock-cross{scroll-margin-block:calc(var(--desktop-top-height,104px) + 8px) 36px}
#stock-monitor [hidden]{display:none}
#stock-monitor [tabindex="-1"]:focus{outline:none}
#stock-monitor h3{margin:0;font-size:16px;font-weight:600}
#stock-monitor .sm-title,#stock-monitor .sm-nav,#stock-monitor .sm-subhead,#stock-monitor .sm-chart-menu,#stock-monitor .sm-when{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px}
#stock-monitor .sm-title{align-items:flex-start}
.sm-surface{container:stock / inline-size;min-width:0}
.sm-title .caption{margin:3px 0 0}
.sm-title .caption,.sm-result{display:flex;flex-wrap:wrap;gap:1px 0}
.sm-title .caption>span,.sm-result>span{display:inline-block;white-space:nowrap}
.sm-title .caption>span+span::before,.sm-result>span+span::before{content:"·";margin-inline:6px}
.sm-metrics button,.sm-compare button{cursor:pointer}
#stock-monitor :is(button,summary,select):focus-visible{outline:2px solid #496d81;outline-offset:1px}
.sm-nav .sm-result{min-width:0}
.sm-title .kicker{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}
.sm-title .kicker span{letter-spacing:normal;color:var(--sm-sub);font-weight:400}
.sm-title button{font-size:13px;font-weight:550;border-radius:3px;padding:6px 11px}
.sm-nav{padding:13px 0;margin:0;border-bottom:1px solid var(--sm-line)}
.sm-choice{min-width:0;display:flex;flex-wrap:wrap;gap:4px 14px}
.sm-choice button{font-size:14px;border:0;border-bottom:2px solid transparent;padding:4px 0;color:var(--sm-sub);background:transparent;border-radius:0;white-space:nowrap}
.sm-choice button[aria-pressed=true]{color:var(--market-accent);font-weight:600;border-color:currentColor}
.sm-choice button:hover{color:var(--market-accent)}
.sm-choice.sm-weight{gap:2px;background:var(--sm-bg);border:1px solid var(--sm-line);border-radius:4px;padding:2px}
.sm-choice.sm-weight button{border:1px solid transparent;padding:5px 12px;font-size:13px;border-radius:3px}
.sm-choice.sm-weight button[aria-pressed=true]{background:white;border-color:var(--sm-line);color:var(--ink,#253247)}
.sm-columns{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(484px,.92fr);align-items:start;gap:0 24px;padding:16px 0}
.sm-columns>*{min-width:0}
.sm-summary{border-left:1px solid var(--sm-line);padding-left:22px}
.sm-title h2,.sm-summary h3{overflow-wrap:anywhere}
.sm-metrics{margin:10px 0 0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;border-block:1px solid var(--sm-line)}
.sm-metrics button{display:grid;gap:2px;justify-items:start;border:0;border-radius:0;border-bottom:2px solid transparent;text-align:left;padding:8px 10px;color:var(--ink,#253247);min-width:0;line-height:1.4}
.sm-metrics button[aria-pressed=true]{border-color:var(--metric);background:#f6f8fa}
.sm-metrics .sm-name,.sm-metrics .sm-change,.sm-when,.sm-result,.sm-definition{font-size:13px}
.sm-name{display:flex;align-items:center;gap:6px}
.sm-name::before{content:"";height:3px;width:12px;background:var(--metric)}
.sm-metrics strong{font-size:clamp(18px,4.1cqi,26px);line-height:1.3;font-weight:600;white-space:nowrap;letter-spacing:-.02em}
.sm-metrics .sm-change{line-height:1.4;display:flex;flex-wrap:wrap;align-items:baseline;column-gap:4px}
.sm-metrics .sm-change span{white-space:nowrap}
.sm-when{color:var(--sm-sub);padding:9px 0 7px}
.sm-when strong{color:var(--ink,#253247)}
.sm-when time{white-space:nowrap}
.sm-chart-menu .sm-choice button{font-size:13px;padding-block:4px}
.sm-chart-menu strong{font-size:16px;font-weight:600}
.sm-legend{display:inline-flex;align-items:center;gap:6px;color:var(--sm-sub)}
.sm-legend::before{content:"";width:17px;border-top:2px dashed #ad7337}
.sm-elbow{padding-top:7px;min-width:0;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;justify-content:space-between;font-size:12px;color:var(--sm-sub)}
#stock-monitor .sm-elbow button{font-size:13px;padding:5px 9px;border-radius:3px}
.sm-elbow button:disabled{cursor:default;color:#777;background:#f7f6f2;border-color:var(--sm-line)}
.sm-elbow .sm-steps{display:flex;gap:4px}
#stock-cross{display:block;width:100%;height:215px;touch-action:pan-y;cursor:crosshair;overflow:visible;color:var(--sm-sub);font-size:12px}
#stock-cross:focus-visible{outline:2px solid #496d81;outline-offset:2px}
#stock-cross text{font-size:12px;fill:currentColor}
#stock-cross .sm-guide line{stroke:#625b55;stroke-width:1;stroke-dasharray:4 3}
#stock-cross .sm-guide rect{fill:#253247}
#stock-cross .sm-guide text{fill:#fff;font-size:11px}
.sm-accuracy{font-size:13px;line-height:1.7;background:var(--sm-bg);padding:9px 12px;color:var(--sm-sub)}
.sm-accuracy strong,.sm-accuracy b{color:var(--ink,#253247);font-weight:600}
.sm-accuracy strong{white-space:nowrap;margin-right:6px}
.sm-accuracy .linkbtn{white-space:nowrap;font-size:13px}
.sm-notice{padding:9px 12px;border-left:3px solid #ba843d;background:#fff6e8;color:#774510;margin:10px 0 2px;line-height:1.6;font-size:13px}
.sm-period-note{padding:12px 0 0;font-size:13px;color:var(--sm-sub)}
.sm-compare{font-size:13px;margin:10px 0 0}
.sm-compare-head,.sm-compare button{display:grid;grid-template-columns:minmax(95px,1.22fr) repeat(4,minmax(0,1fr));column-gap:4px;align-items:center;text-align:right;width:100%;padding:10px 7px;line-height:1.5}
.sm-compare-head{padding-block:7px;background:var(--sm-bg);font-size:12px;color:var(--sm-sub)}
.sm-compare-head span:first-child,.sm-compare .sm-group{text-align:left}
.sm-compare button{border:0;border-bottom:1px solid var(--sm-line);border-radius:0;color:var(--ink,#253247);font-size:13px}
.sm-compare button[aria-pressed=true]{background:#f6f8fa;box-shadow:inset 3px 0 var(--sm-blue)}
.sm-compare button[aria-pressed=true] .sm-group{font-weight:650}
.sm-compare b{font-weight:600}
.sm-compare .sm-mobile{display:none}
.sm-compare button>span,.sm-compare b{white-space:nowrap}
.sm-group small{display:block;font-size:12px;color:var(--sm-sub);font-weight:400}
.sm-anchor{margin-top:14px;padding:12px 14px;background:var(--sm-bg);border-left:3px solid #ad7337}
.sm-anchor-line{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 16px;font-size:13px}
.sm-anchor-line b{margin-left:5px;font-size:16px;white-space:nowrap;font-weight:600}
.sm-anchor p{margin:5px 0 0;font-size:12px;color:var(--sm-sub)}
.sm-definition{color:var(--sm-sub);line-height:1.65;margin:7px 0 0}
.sm-lower{border-top:1px solid var(--sm-line);padding:14px 0 0}
.sm-lower+.sm-lower{margin-top:14px}
.sm-lower .sm-definition{margin:3px 0}
.sm-leaders{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 18px;margin:12px 0}
.sm-leaders .sm-leader-name{display:flex;align-items:baseline;justify-content:space-between;gap:4px 8px;flex-wrap:wrap}
.sm-leaders small{display:block;font-size:12px}
.sm-track{height:5px;background:#efeeea;margin:6px 0}
.sm-track span{display:block;height:100%;background:var(--sm-blue)}
.sm-subhead label{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--sm-sub)}
.sm-subhead select{font-size:13px}
.sm-table{margin-top:9px;min-width:0}
.sm-table table{font-size:13px;text-align:right;font-variant-numeric:tabular-nums}
.sm-table :is(td,th){white-space:nowrap;text-align:right;padding:8px 10px;font-weight:400}
.sm-table tr>th:first-child{text-align:left;color:var(--ink,#253247);font-weight:550}
.sm-table thead th{color:var(--sm-sub);font-weight:550;background:#f7f5f1}
.sm-table tbody tr:hover{background:#f7f9fa}
.sm-table .sm-tdname{display:none}
.sm-table caption{text-align:left;font-size:14px;font-weight:600;color:var(--ink,#253247);padding:5px 0}
.sm-table .sm-range{font-size:12px}
.sm-terms>summary{font-size:14px}
.sm-terms+details{border-top:1px solid var(--sm-line);padding-top:10px}
@container stock (max-width:1000px){
  .sm-columns{grid-template-columns:minmax(0,1fr);gap:16px}
  .sm-summary{padding:14px 0 0;border-block-start:1px solid var(--sm-line);border-inline-start:0}
  .sm-chart-menu .sm-choice button{padding-block:6px}
  .sm-metrics strong{font-size:clamp(20px,4cqi,25px)}
}
@container stock (max-width:1075px){
  .sm-table.sm-errors :is(table,tbody){display:block;min-width:0}
  .sm-table.sm-errors caption{display:block}
  .sm-table.sm-errors thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .sm-table.sm-errors tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:10px;row-gap:6px;border-top:1px solid var(--sm-line);padding:8px 0}
  .sm-table.sm-errors :is(th,td){white-space:normal;text-align:left;border:0;padding:0;overflow-wrap:anywhere}
  .sm-table.sm-errors th{grid-column:1/-1}
  .sm-table.sm-errors .sm-tdname{display:block;color:var(--sm-sub);font-size:12px}
  .sm-table.sm-errors td:last-child{grid-column:1/-1}
}
@container stock (max-width:600px){
  .sm-table.sm-sectors :is(table,tbody){display:block;min-width:0}
  .sm-table.sm-sectors caption{display:block}
  .sm-table.sm-sectors thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .sm-table.sm-sectors tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 8px;border-top:1px solid var(--sm-line);padding:9px 0}
  .sm-table.sm-sectors :is(th,td){white-space:normal;text-align:left;border:0;padding:0;overflow-wrap:anywhere}
  .sm-table.sm-sectors .sm-tdname{display:block;color:var(--sm-sub);font-size:12px}
  .sm-table.sm-sectors th{align-self:center}
  .sm-table.sm-sectors tbody tr:nth-child(2n){background:#fafafa}
  .sm-leaders{grid-template-columns:1fr}
  .sm-leaders .sm-leader-name{font-size:13px}
  .sm-track{margin:4px 0}
  .sm-metrics button{padding:8px 6px}
  .sm-nav .sm-choice{gap:4px 10px}
  .sm-title .caption,.sm-result{display:grid;gap:1px}
  .sm-title .caption>span+span::before,.sm-result>span+span::before{content:none}
  .sm-title .caption>span,.sm-result>span{white-space:normal}
  .sm-result b{white-space:nowrap}
}
@container stock (max-width:475px){
  .sm-metrics .sm-change{font-size:12px;display:grid}
  .sm-metrics button{padding:8px 3px}
  .sm-metrics strong{font-size:clamp(15px,5.2cqi,21px)}
  .sm-name{font-size:12px;gap:4px}
  .sm-name::before{width:9px}
  .sm-compare-head{display:none}
  .sm-compare button{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 4px;padding:9px 7px}
  .sm-compare button .sm-group{grid-column:1/3;display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px}
  .sm-compare .sm-mobile{display:block;font-size:12px;color:var(--sm-sub)}
  .sm-compare button>span:not(.sm-group){text-align:left}
  .sm-compare b{font-size:15px}
  .sm-compare-head+button{border-top:1px solid var(--sm-line)}
  .sm-elbow .sm-steps{margin-left:auto}
  .sm-chart-menu .sm-choice button,.sm-weight button{min-height:36px}
  .sm-title .caption,.sm-accuracy,.sm-definition,.sm-period-note{font-size:12px}
  .sm-accuracy strong{display:block}
  #stock-cross{height:190px}
  .sm-anchor{padding:10px}
  .sm-table.sm-errors tbody tr{grid-template-columns:repeat(2,minmax(0,1fr))}
  .sm-table.sm-errors .sm-range{font-size:12px}
}


.period-picker{display:flex;align-items:center;gap:8px}.period-label{display:none}
#dates .date-status:not(:empty)::before{content:" · "}
.holding-choice,.holding-group-size{display:none}
@media(max-width:680px){
  #stock-monitor{scroll-margin-top:6px}
  .period{display:grid;grid-template-columns:minmax(0,1fr);justify-content:stretch;gap:4px}
  .period-picker{grid-row:1;min-width:0;justify-content:space-between;flex-wrap:wrap}
  .period-label{display:inline;font-weight:600}
  .period #dates{display:grid;gap:2px;white-space:normal;text-align:left;font-size:12px;line-height:1.5}
  #dates .date-window{color:var(--ink,#253247);font-size:13px}
  #dates .date-status:empty{display:none}
  #dates .date-status:not(:empty)::before{content:none}
  .holding-choice{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0;font-size:13px}
  .holding-choice select{min-height:38px;max-width:100%}
  .holdings-table,.smalltbl.holdings-table{min-width:0;width:100%}
  .holdings-table th,.holdings-table td{padding-inline:4px}
  .holdings-table th:first-child,.holdings-table td:first-child{padding-inline-start:0}
  .holdings-table th:last-child,.holdings-table td:last-child{padding-inline-end:0}
  .holdings-table .holding-group-size{display:block;font-size:12px;font-weight:400;color:var(--muted,#625b55)}
  .holdings-table .holding-group-column,.holdings-table [data-mobile-omit]{display:none}
  .holdings-table .holding-sample{white-space:normal}
}
`;
const shell="<style>\n:host{--paper:#f7f6f2;--market-accent:var(--accent,#b01625);--up:#a02b39;--down:#27715c}*{box-sizing:border-box}:host{display:block;margin:0;background:var(--paper);color:var(--ink,#253247);font:inherit;font-size:14px;line-height:1.55;font-variant-numeric:tabular-nums}button,input,select{font:inherit}button,select,summary{cursor:pointer}button,a,select,input,summary{touch-action:manipulation}button:focus-visible,a:focus-visible,select:focus-visible,summary:focus-visible,input:focus-visible{outline:3px solid var(--market-accent);outline-offset:2px}button{border:1px solid #ccc5ba;border-radius:6px;background:#fff;color:var(--market-accent);padding:7px 13px}button:hover{background:#f7f4f0}a{color:var(--market-accent);text-underline-offset:3px}.shell{width:min(1220px,100%);margin:auto;padding:0 32px}.top{background:var(--nav);color:#edf5ef}.top .shell{min-height:52px;display:flex;align-items:center;justify-content:space-between}.brand{font-weight:650;letter-spacing:.05em}.status{font-size:13px;color:#cee0d7}.tabs{display:flex;gap:24px;overflow:auto;scrollbar-width:thin;padding-block:0}.tabwrap{background:#fff;border-bottom:1px solid var(--line,#e3dfd8)}.tabs button{border:0;border-bottom:3px solid transparent;border-radius:0;padding:12px 2px 10px;white-space:nowrap;color:#625b55}.tabs button[aria-pressed=true]{border-color:var(--market-accent);color:var(--ink,#253247);font-weight:700}.mast{margin:25px 0 14px;display:flex;justify-content:space-between;align-items:center;gap:15px}.mast h1{font-size:clamp(26px,4vw,39px);margin:0;letter-spacing:-.05em;font-family:\"Songti SC\",\"STSong\",serif}.period{display:flex;align-items:center;gap:12px}.period small,.muted,.caption,small{color:var(--muted,#625b55)}.seg{display:inline-flex;white-space:nowrap}.seg button{border-radius:0;padding:5px 10px}.seg button:first-child{border-radius:5px 0 0 5px}.seg button:last-child{border-left:0;border-radius:0 5px 5px 0}.seg button[aria-pressed=true]{background:var(--market-accent);color:white}.summary{margin:0 0 12px;font-size:16px;font-weight:500}.cards{display:grid;grid-template-columns:repeat(3,1fr);background:#fff;border:1px solid var(--line,#e3dfd8);border-radius:4px;overflow:hidden}.card{padding:14px 20px;border-left:1px solid var(--line,#e3dfd8)}.card:first-child{border-left:0}.card strong{font-weight:550;font-size:clamp(22px,2.3vw,29px);line-height:1.2;display:block;margin:4px 0;letter-spacing:-.04em}.card .cap{font-weight:600}.up{color:var(--up)}.down{color:var(--down)}.lookup{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:12px 0 16px}.lookup label{font-weight:650}.lookup input{width:min(245px,100%);border:1px solid #c9c2b8;border-radius:5px;background:white;padding:6px 10px;color:var(--ink,#253247)}.linkbtn{background:transparent;border:0;text-decoration:underline;text-underline-offset:3px;padding:3px 0}.result{display:none;margin:-5px 0 15px;border-left:3px solid #b01625;padding:8px 12px;background:#f7f4f0}.result.show{display:block}.result button{margin:3px 6px 3px 0}.grid{display:grid;grid-template-columns:1.1fr 1fr;gap:14px;align-items:start}.box{min-width:0;background:#fff;border:1px solid var(--line,#e3dfd8);border-radius:4px;padding:17px 20px;margin-bottom:14px}.box h2{margin:0 0 4px;font-size:18px;font-weight:600;letter-spacing:0}.box h3{margin:8px 0 0;font-size:16px}.caption{margin:0 0 9px;font-size:13px}.legend{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:13px}.legend b{display:inline-block;width:14px;height:3px;vertical-align:middle;margin-right:4px}.chart{width:100%;display:block;max-height:200px}.chart text{font:11px sans-serif;fill:#625b55}.marketlist{margin-top:6px;border-top:1px solid var(--line,#e3dfd8)}.r{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px solid #eeeae4}.r:last-child{border:0}.r b{white-space:nowrap}.sectorrow{width:100%;border:0;border-radius:0;display:grid;grid-template-columns:minmax(75px,1fr) minmax(50px,1.2fr) 71px;align-items:center;gap:8px;text-align:left;padding:4px;color:var(--ink,#253247);background:none}.sectorrow:hover,.sectorrow[aria-pressed=true]{background:#f7f4f0}.sectorrow strong{text-align:right}.track{height:9px;background:linear-gradient(90deg,transparent 49.6%,#c9c2b8 49.6%,#c9c2b8 50.4%,transparent 50.4%);position:relative}.track i{position:absolute;height:6px;top:2px;border-radius:2px}.pos{left:50%;background:#b66b5c}.neg{right:50%;background:#75a58e}details{margin-top:10px}summary{color:var(--market-accent);font-weight:550}.detailscopy{font-size:14px;color:var(--muted,#625b55);margin:7px 0}.fofhead{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:end}.fofhead label{font-size:13px;color:var(--muted,#625b55)}select{padding:5px 8px;border:1px solid #ccc5ba;border-radius:4px;background:white;color:var(--ink,#253247)}table{border-collapse:collapse;text-align:left;width:100%;font-size:14px}th{color:#4b625c;font-size:13px}td,th{border-bottom:1px solid #e4e9e3;padding:7px 5px}td:first-child,th:first-child{padding-left:0}.tablewrap{max-width:100%;overflow-x:auto}.smalltbl{min-width:530px}.tip{background:#edf3ed;border-radius:5px;padding:9px 12px;margin:9px 0}.peek{max-width:100%;height:auto;display:block;margin-top:12px;border:1px solid var(--line,#e3dfd8)}.tail{margin:10px 0 34px}.tail details{border-top:1px solid var(--line,#e3dfd8);padding:10px 0}.rail{display:flex;gap:12px;flex-wrap:wrap}.chip{display:inline-block;font-size:13px;margin-right:12px;color:var(--muted,#625b55)}.mono{font-variant-numeric:tabular-nums}.kicker{color:var(--market-accent);font-size:12px;letter-spacing:.08em;font-weight:650;margin-bottom:2px}.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}.two>div{min-width:0}.endnote{font-size:13px;color:var(--muted,#625b55);margin:8px 0 0}.rule{height:1px;border:0;background:var(--line,#e3dfd8);margin:9px 0}.tail img{max-width:100%}.subfoot{font-size:13px;margin:4px 0 0;color:var(--muted,#625b55)}\n@media(max-width:820px){.shell{padding:0 18px}.grid{grid-template-columns:1fr 1fr}.period{flex-direction:column-reverse;gap:2px;align-items:flex-end}.card{padding:11px 12px}.box{padding:14px}.tabs{gap:20px}}@media(max-width:680px){.shell{padding:0 14px}.tabs{gap:15px}.mast{align-items:flex-start;gap:6px;margin:19px 0 8px}.summary{font-size:16px}.cards{grid-template-columns:repeat(3,minmax(0,1fr))}.card{padding:10px 7px}.card .cap,.card small{font-size:12px;line-height:1.35;display:block}.card strong{font-size:23px}.grid{grid-template-columns:1fr;gap:0}.box{margin-bottom:10px}.lookup{gap:6px 10px}.lookup input{flex:1;min-width:120px;width:125px}.lookup label,.lookup button{font-size:13px}.caption{margin-bottom:6px}.two{grid-template-columns:1fr}.period small{font-size:11px}.status{font-size:12px}.fofhead{align-items:start}.chart{max-height:185px}.smalltbl{min-width:490px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}\n.range{font-size:.72em;white-space:normal}.range em{font-size:.65em;font-weight:500;font-style:normal;color:var(--muted,#625b55)}@media(max-width:680px){.range{line-height:1.45;display:block}} @media(max-width:680px){.mast{display:block}.period{flex-direction:row-reverse;align-items:center;justify-content:space-between;margin-top:7px}.period small{white-space:nowrap;font-size:12px}.range{font-size:.66em}.cards .cap{min-height:2.7em}} \n.eqhead{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;margin-bottom:4px}\n.eqhead h2{margin:0}\n.eqhead .add-index{white-space:nowrap}\n#market-cross{width:100%;display:block;touch-action:pan-y;cursor:crosshair;overflow:visible}\n#market-cross:focus-visible{outline:2px solid #496d81;outline-offset:2px}\n#market-cross text{font:12px -apple-system,sans-serif;fill:#625b55}\n#cross-guides line{stroke:#625b55;stroke-width:1;stroke-dasharray:4 3}\n#cross-guides rect{fill:#253247}\n#cross-guides text{fill:white;font-size:11px}\n.eqread{margin:10px 0 7px}\n.eqdate{display:flex;align-items:baseline;justify-content:space-between;gap:8px;color:var(--muted,#625b55);font-size:12px}\n.eqvalues{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,125px),1fr));gap:6px 0;list-style:none;margin:4px 0 0;padding:6px 0;border-block:1px solid var(--line,#e3dfd8)}\n.eqvalues li{display:flex;min-width:0;flex-direction:column;justify-content:space-between;padding:0 8px;border-inline-start:1px solid var(--line,#e3dfd8)}\n.eqvalues li:first-child{border-inline-start:0}\n.eqvalues span{font-size:13px;line-height:1.4;overflow-wrap:anywhere}\n.eqvalues .index-qualifier{display:inline-block;white-space:nowrap}.eqvalues i{display:inline-block;vertical-align:middle;width:12px;height:3px;margin-inline-end:5px}\n.eqvalues b{margin-top:3px;font-size:16px;line-height:1.25;white-space:nowrap;font-variant-numeric:tabular-nums}\n.seg button+button{border-left:0}\n@media(max-width:680px){.eqhead h2{font-size:18px}.period{gap:6px}.period small{font-size:11px}.seg button{padding:5px 7px}}\n@media(max-width:680px){#market-cross text{font-size:15px}#cross-guides text{font-size:12px}} .mixed-nav{display:flex;gap:4px;margin:16px 0 0}.mixed-nav[hidden]{display:none}.mixed-nav button{font-size:14px;padding:6px 14px}.mixed-nav button[aria-pressed=true]{background:var(--market-accent);color:#fff;border-color:var(--market-accent)}.mixed-choices{display:grid;grid-template-columns:1fr 1fr;gap:16px}.mixed-choice .choice-ret{font-size:28px}.mixed-choice button{margin-top:10px;background:var(--market-accent);color:#fff;border:1px solid var(--market-accent)}.mixed-choice .caption{margin-bottom:4px}.mixed-choice{margin-bottom:0}.mixed-choices{margin-bottom:16px}.add-index{font-size:13px;color:var(--muted,#625b55);display:inline-flex;align-items:center;gap:5px;cursor:pointer}.add-index input{accent-color:var(--market-accent)}.mixed-nav+.mast{margin-top:16px}#title:focus{outline:0}#body>.eqmarket #market-cross{max-height:250px} @media(max-width:680px){.mixed-choices{grid-template-columns:1fr;gap:8px}.mixed-choice{padding:11px 13px}.mixed-choice button{margin-top:5px}.mixed-nav{margin:10px 0 0}.mixed-choice .choice-ret{font-size:24px}}  .shell{max-width:none;width:100%;padding:0}.mast{margin-top:6px}.mast h1{display:none}:host{background:transparent}\n/* Follow the workbench navigation and table controls inside the shadow root. */\n.mast{justify-content:flex-end;margin:10px 0 12px}\n.period{align-items:center}\n.seg,.mixed-nav{gap:6px}\n.seg button,.seg button:first-child,.seg button:last-child,.mixed-nav button{\n  color:var(--muted,#625b55);background:transparent;border:0;border-radius:0;\n  border-bottom:2px solid transparent;padding:5px 8px;font-size:13px\n}\n.seg button[aria-pressed=true],.mixed-nav button[aria-pressed=true]{\n  background:transparent;color:var(--market-accent);border-color:var(--market-accent);font-weight:600\n}\n.cards{border:0;border-radius:0;border-block:1px solid var(--line,#e3dfd8);padding-block:10px}\n.card{padding:2px 16px}.card:first-child{padding-left:0}.card strong{font-variant-numeric:tabular-nums}\n.lookup input,select{border-radius:3px}\n.box{padding:16px}.smalltbl th{color:var(--muted,#625b55);background:#f7f5f1}\n.seg button:focus-visible,.mixed-nav button:focus-visible{outline-offset:-2px}\n@media(max-width:680px){.mast{display:block}.period{align-items:center;flex-wrap:wrap}.card{padding:2px 7px}.box{padding:12px}.cards .cap{min-height:2.7em}}\n@media(max-width:480px){\n  .eqvalues{grid-template-columns:repeat(2,minmax(0,1fr))}\n  .eqvalues li:nth-child(odd){border-inline-start:0}\n  .cards{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:8px;padding-block:8px}\n  .cards .cap{min-height:0}\n  .cards .card:last-child{grid-column:1/-1;display:grid;grid-template-columns:auto 1fr;align-items:baseline;gap:2px 8px;border-left:0;border-top:1px solid var(--line,#e3dfd8);padding:6px 0 0}\n  .card:last-child strong{white-space:nowrap;text-align:right;margin:0}\n  .card:last-child small{grid-column:1/-1}\n  .card:last-child .range{font-size:17px}\n}\n:host, :host *{font-family:var(--dashboard-font,sans-serif)!important}:host h2{font-size:var(--dashboard-card-size,18px);font-weight:600;line-height:1.45}.holding-value,.holding-sample{display:block;font-variant-numeric:tabular-nums;white-space:nowrap}.holding-sample{font-size:12px;color:var(--muted,#625b55);line-height:1.45;margin-top:2px}.holding-low{font-weight:600;color:var(--ink,#253247)}.holdings-table th:not(:first-child),.holdings-table td:not(:first-child){text-align:right}.holdings-table td{vertical-align:top}@media(max-width:680px){.holdings-table th,.holdings-table td{padding-inline:7px}.holdings-table th{white-space:normal}.holdings-table td:first-child{white-space:normal}.holding-sample{font-size:12px}}" + marketLayout + "</style><main class=\"shell\"><nav id=\"mixed-nav\" class=\"mixed-nav\" aria-label=\"混合债基子类\" hidden></nav><div class=\"mast\"><h1 id=\"title\" tabindex=\"-1\"></h1><div class=\"period\"><small id=\"dates\"><span class=\"date-window\"></span><span class=\"date-status\"></span></small><div class=\"period-picker\"><span class=\"period-label\">观察区间</span><span class=\"seg\" role=\"group\" aria-label=\"全页观察区间\"></span></div></div></div><div id=\"body\"></div></main>";
function render(host,root,data,initial,previousPeriod,carry,onSubtype,pureScope){
const names={equity:'主动权益',pure:'纯债',hybrid:'混合债基',first:'一级债基',second:'二级债基',cb:'转债基金'};
const funds={equity:'主动权益基金',pure:'纯债基金',first:'一级债基',second:'二级债基',cb:'转债基金',hybrid:'混合债基'};
const groupLabels=['收益前20%','前20%～40%','中间20%','后20%～40%','收益后20%'];
const lookupExamples={equity:'000541',pure:'000015',first:'000014',hybrid:'000014'};
const bonds='CBA00101.CS',cb='000832.SH',large='000300.SH',small='000852.SH',red='000922.CSI';
const categories={equity:[large,small,red,'000001.SH'],pure:[bonds,'CBA00601.CS','CBA02001.CS'],first:[bonds,cb],second:[bonds,cb,large],hybrid:[bonds,cb,large],cb:[cb,'000906.SH',bonds]};
const color=['#39587c','#ad7337','#756790','#a23445'];
let k=initial, industry='', chosen=carry;
let period=previousPeriod;
const holdingSelection={};
const shanghai='000001.SH';
const showShanghai={pure:false,first:false,second:true,hybrid:true,cb:true};
const mixed=()=>['hybrid','first','second'].includes(k);
const plottedCodes=()=>k==='equity'||!showShanghai[k]?categories[k]:[...categories[k],shanghai];
const chartTitle={equity:'上证、大小盘与红利走势',pure:'综合债市、国债与企业债走势',hybrid:'一级、二级共同面对的市场',first:'普通债与转债走势',second:'普通债、转债与股票走势',cb:'转债、股票与普通债走势'};
const extraIndices=()=>k==='equity'?['000905.SH','399006.SZ','000688.SH','HSI.HI']:k==='cb'?[]:['CBA07501.CS','CBA01201.CS','CBA00601.CS','CBA02001.CS'].filter(c=>!categories[k].includes(c));
const $=s=>root.querySelector(s),w=()=>data.windows[period],g=()=>w().groups[k],idx=c=>w().baseline[c],T=n=>Number(n).toLocaleString('zh-CN'),valid=Number.isFinite;
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const pc=(v,sign=true,dp=2)=>valid(v)?((v<0?'−':sign&&v>0?'+':'')+Math.abs(v*100).toFixed(dp)+'%'):'暂无';
const pp=v=>(v<0?'−':v>0?'+':'')+Math.abs(v*100).toFixed(2)+' 个百分点';
const tint=v=>v<0?'down':v>0?'up':'';
const ink=v=>`<b class="${tint(v)}">${pc(v)}</b>`;
const row=(a,b)=>`<div class="r"><span>${a}</span><b>${b}</b></div>`;
const note=s=>`<p class="endnote">${s}</p>`;
const card=(cap,value,sub,cls='')=>`<div class="card"><span class="cap">${cap}</span><strong class="${cls}">${value}</strong><small>${sub}</small></div>`;
const box=(h,desc,inner)=>`<section class="box"><h2>${h}</h2><p class="caption">${desc}</p>${inner}</section>`;
const date=d=>d.slice(5);
const focusIndustry=()=>Object.entries(g().bins[0].industries).sort(([a,x],[b,y])=>Math.abs(y-g().bins[4].industries[b])-Math.abs(x-g().bins[4].industries[a]))[0]?.[0]||'银行';
function chart(series){
 const pts=series.flatMap(q=>q.points),v=pts.map(x=>x[1]*100),min=Math.floor(Math.min(0,...v)*10)/10,max=Math.ceil(Math.max(0,...v)*10)/10,h=max-min||1;
 const start=Date.parse(w().start),end=Date.parse(data.end),x=d=>49+451*(Date.parse(d)-start)/(end-start),y=n=>11+120*(max-n)/h;
 const ticks=[max,(max+min)/2,min];
 return `<div class="legend">${series.map((s,i)=>`<span><b style="background:${color[i]}"></b>${esc(s.name)}</span>`).join('')}</div><svg class="chart" viewBox="0 0 525 155" role="img" aria-label="所选区间累计涨跌幅，起点为零。区间结果见数据表"><title>${series.map(s=>s.name+' '+pc(s.points.at(-1)[1])).join('，')}</title>${ticks.map(a=>`<line x1="49" x2="500" y1="${y(a)}" y2="${y(a)}" stroke="#dce4de"/><text x="1" y="${y(a)+4}">${a.toFixed(1)}%</text>`).join('')}${series.map((s,i)=>`<polyline fill="none" stroke="${color[i]}" stroke-width="2.8" stroke-linejoin="round" points="${s.points.map(([d,n])=>x(d)+','+y(n*100)).join(' ')}"/>`).join('')}<text x="49" y="151">${date(w().start)}</text><text x="465" y="151">${date(data.end)}</text></svg>`;
}
function market(){
 const more=extraIndices();
 const series=plottedCodes().map(code=>({...idx(code),name:code==='000001.SH'?'上证指数':idx(code).name}));
 const prices=series.flatMap(s=>s.points.map(p=>p[1]));
 const lo=Math.min(0,...prices),hi=Math.max(0,...prices);
 const raw=(hi-lo||.01)/4,unit=10**Math.floor(Math.log10(raw));
 const step=([1,2,2.5,5,10].find(v=>v>=raw/unit)||10)*unit;
 const bottom=Math.floor(lo/step)*step,top=Math.max(bottom+step,Math.ceil(hi/step)*step);
 const width=540,left=53,right=515,upper=13,lower=174;
 const dates=series[0].points.map(p=>p[0]),n=dates.length;
 const x=i=>left+(right-left)*i/(n-1),y=v=>lower-(v-bottom)/(top-bottom)*(lower-upper);
 const grid=[];
 for(let i=0;i<=Math.round((top-bottom)/step);i++){
   const val=bottom+i*step,yy=y(val);
   grid.push(`<line x1="${left}" x2="${right}" y1="${yy}" y2="${yy}" stroke="${Math.abs(val)<1e-9?'#bcb6ac':'#e8e4de'}"/><text x="${left-6}" y="${yy+4}" text-anchor="end">${Math.abs(val)<1e-9?'0':Number((val*100).toFixed(2))}%</text>`);
 }
 const ticks=[0,Math.round((n-1)/3),Math.round((n-1)*2/3),n-1].map(i=>`<text x="${x(i)}" y="195" text-anchor="middle">${date(dates[i])}</text>`);
 const lines=series.map((s,j)=>`<polyline class="index-line" points="${s.points.map((p,i)=>x(i).toFixed(2)+','+y(p[1]).toFixed(2)).join(' ')}" fill="none" stroke="${color[j]}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
 const indexName=name=>esc(name).replace(/（[^（）]+）$/,qualifier=>`<wbr><span class="index-qualifier">${qualifier}</span>`);
 const readout=series.map((s,j)=>`<li><span><i aria-hidden="true" style="background:${color[j]}"></i>${indexName(s.name)}</span><b class="${tint(s.ret)}">${pc(s.ret)}</b></li>`).join('');
 const shanghaiToggle=k==='equity'?'':`<label class="add-index"><input type="checkbox" id="with-shanghai" ${showShanghai[k]?'checked':''}> 对照上证指数</label>`;
 const markers=series.map((s,j)=>`<circle r="4" fill="${color[j]}" stroke="white" stroke-width="1.5"/>`).join('');
 return `<section class="box eqmarket" id="market-chart"><div class="eqhead"><h2>${chartTitle[k]}</h2>${shanghaiToggle}</div>
   <p class="caption">${dates[0]} 至 ${dates[n-1]} · 从起点收盘起累计涨跌</p>
   <div class="eqread"><div class="eqdate"><strong id="read-title">区间收盘</strong><time id="read-date">${dates[n-1]}</time></div>
     <ul class="eqvalues" role="list" aria-label="所选日期各指数累计涨跌">${readout}</ul></div>
   <svg id="market-cross" viewBox="0 0 ${width} 200" tabindex="0" role="slider" aria-label="指数走势，逐交易日查看" aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${n}" aria-describedby="cross-hint" data-plot="${[left,right,upper,lower,bottom,top].join(',')}">${grid.join('')}${lines}${ticks.join('')}<g id="cross-guides" display="none" pointer-events="none"><line class="cross-v" y1="${upper}" y2="${lower}"/><line class="cross-h" x1="${left}" x2="${right}"/>${markers}<g class="cross-x-label"><rect x="-32" y="0" width="64" height="17" rx="3"/><text text-anchor="middle" y="12"/></g><g class="cross-y-label"><rect x="0" y="-8" width="51" height="16" rx="3"/><text x="48" y="4" text-anchor="end"/></g></g></svg>
   <p class="endnote" id="cross-hint">移动鼠标、在图中横向拖动或使用 ← → 键，查看同一天的累计涨跌。</p>${more.length?`<details><summary>更多${k==='equity'?'宽基、板块与港股':'债券指数'}</summary>${more.map(c=>row(esc(idx(c).name)+' · 区间收盘',ink(idx(c).ret))).join('')}</details>`:''}</section>`;
}
function wireMarket(){
 const svg=$('#market-cross');if(!svg)return;
 const codes=plottedCodes(),series=codes.map(idx), dates=series[0].points.map(p=>p[0]),last=dates.length-1;
 const [left,right,upper,lower,min,max]=svg.dataset.plot.split(',').map(Number);
 const x=i=>left+(right-left)*i/last,y=v=>lower-(v-min)/(max-min)*(lower-upper);
 const clamp=(z,a,b)=>Math.max(a,Math.min(b,z));
 const guides=$('#cross-guides'),vertical=guides.querySelector('.cross-v'),horizontal=guides.querySelector('.cross-h');
 const dots=[...guides.querySelectorAll('circle')], values=[...root.querySelectorAll('.eqvalues b')];
 const axisTicks=[...svg.querySelectorAll(':scope > text')];
 const xLabel=guides.querySelector('.cross-x-label'),yLabel=guides.querySelector('.cross-y-label');
 let selected=last,activePointer=null;
 function show(i,py,active=true){
   selected=clamp(i,0,last);
   const xx=x(selected),ys=series.map(s=>y(s.points[selected][1]));
   const nearest=py==null?0:ys.reduce((best,v,j)=>Math.abs(v-py)<Math.abs(ys[best]-py)?j:best,0);
   const yy=ys[nearest];
   const day=dates[selected];
   guides.setAttribute('display',active?'inline':'none');
   for(const attr of ['x1','x2'])vertical.setAttribute(attr,xx);
   for(const attr of ['y1','y2'])horizontal.setAttribute(attr,yy);
   xLabel.setAttribute('transform',`translate(${clamp(xx,left+6,right-8)},179)`);
   xLabel.querySelector('text').textContent=date(day);
   yLabel.setAttribute('transform',`translate(0,${yy})`);
   yLabel.querySelector('text').textContent=pc(series[nearest].points[selected][1]);
   for(const tick of axisTicks){
     const xTick=tick.getAttribute('text-anchor')==='middle';
     const intersects=xTick?Math.abs(Number(tick.getAttribute('x'))-clamp(xx,left+6,right-8))<54:Math.abs(Number(tick.getAttribute('y'))-4-yy)<16;
     tick.style.visibility=active&&intersects?'hidden':'visible';
   }
   $('#read-title').textContent=active?'十字线读数':'区间收盘';
   $('#read-date').textContent=day;
   const spoken=[];
   series.forEach((s,j)=>{
     const ret=s.points[selected][1];
     dots[j].setAttribute('cx',xx);dots[j].setAttribute('cy',ys[j]);dots[j].setAttribute('r',j===nearest?5.4:4);
     values[j].textContent=pc(ret);values[j].className=tint(ret);
     spoken.push((codes[j]===shanghai?'上证指数':s.name)+' '+pc(ret));
   });
   svg.setAttribute('aria-valuenow',String(selected+1));
   svg.setAttribute('aria-valuetext',day+'，'+spoken.join('，'));
 }
 function point(e){
   const matrix=svg.getScreenCTM();if(!matrix)return;
   const st=svg.createSVGPoint();st.x=e.clientX;st.y=e.clientY;
   const p=st.matrixTransform(matrix.inverse());
   const i=Math.round(clamp((p.x-left)/(right-left),0,1)*last);
   show(i,p.y);
 }
 svg.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0)return;
   activePointer=e.pointerId;svg.setPointerCapture(e.pointerId);point(e);
 });
 svg.addEventListener('pointermove',e=>{
   if(e.isPrimary&&(e.pointerType==='mouse'||e.pointerId===activePointer))point(e);
 });
 svg.addEventListener('pointerup',e=>{
   if(e.pointerId===activePointer){point(e);activePointer=null;}
 });
 svg.addEventListener('pointercancel',()=>{activePointer=null;show(last,null,false);});
 svg.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&activePointer===null)show(last,null,false);});
 svg.addEventListener('focus',()=>show(selected));
 svg.addEventListener('blur',()=>show(last,null,false));
 svg.addEventListener('keydown',e=>{
   const keys={Home:0,End:last,ArrowLeft:selected-1,ArrowRight:selected+1};
   if(Object.hasOwn(keys,e.key)){e.preventDefault();show(keys[e.key]);}
   if(e.key==='Escape')show(last,null,false);
 });
 show(last,null,false);
}

function sectors(){
 const list=Object.entries(w().industries).sort((a,b)=>b[1].ret-a[1].ret),limit=Math.max(...list.map(a=>Math.abs(a[1].ret)))||1;
 const r=([n,o])=>`<button class="sectorrow" data-ind="${esc(n)}" aria-pressed="${industry===n}"><span>${esc(n)}</span><span class="track"><i class="${o.ret<0?'neg':'pos'}" style="width:${Math.abs(o.ret)/limit*49}%"></i></span><strong class="${tint(o.ret)}">${pc(o.ret)}</strong></button>`;
 return box('哪些行业收益靠前，哪些靠后？',`30 个中信一级行业的 A 股等权样本 · ${list.filter(a=>a[1].ret>0).length} 个上涨`,list.slice(0,3).map(r).join('')+'<hr class="rule">'+list.slice(-3).map(r).join('')+`<details id="sectorMore"><summary>展开中间 24 个行业</summary>${list.slice(3,-3).map(r).join('')}</details>`+note('点行业可联动下方走势与基金持仓。行业涨跌按可得成分股等权计算。'));
}
function holdingView(columns){
 const selected=columns.some(([key])=>holdingSelection[k]===key)?holdingSelection[k]:columns[0]?.[0];
 const attrs=key=>`data-holding-metric="${esc(key)}"${key===selected?'':' data-mobile-omit'}`;
 const picker=columns.length>1?`<label class="holding-choice">持仓指标<select id="holding-metric">${columns.map(([key,label])=>`<option value="${esc(key)}"${key===selected?' selected':''}>${esc(label)}</option>`).join('')}</select></label>`:'';
 return {attrs,picker};
}
function holdingCell(value, known, total, asYears=false){
 const enoughData=known>0&&valid(value);
 const label=!enoughData?'暂无数据':asYears?value.toFixed(2)+' 年':pc(value,false);
 const lowCoverage=known>0&&known*2<total;
 return `<span class="holding-value">${label}</span><small class="holding-sample${lowCoverage?' holding-low':''}">有效 ${T(known)} / ${T(total)} 只${lowCoverage?'<br>覆盖不足半数':''}</small>`;
}
function equityEvidence(){
 const b=g().bins,n=industry,o=w().industries[n];
 const view=holdingView([['industry',n+'重仓占净资产'],['conc','前十大集中度']]);
 return `<section class="box" id="evidence"><div class="fofhead"><div><div class="kicker">基金持仓</div><h2>收益靠前和靠后的基金，此前重仓什么？</h2></div><label>查看行业 <select id="chooseInd">${Object.keys(w().industries).sort((a,b)=>a.localeCompare(b,'zh')).map(s=>`<option ${s===n?'selected':''}>${esc(s)}</option>`).join('')}</select></label></div><div class="tip">${esc(n)}股票样本同期 ${pc(o.ret)}。收益前、后两组此前披露的${esc(n)}重仓分别占基金净资产 <b>${pc(b[0].industries[n],false)}</b> 和 <b>${pc(b[4].industries[n],false)}</b>。</div><p class="caption">按全部有效基金区间收益排序。行业重仓占基金净资产，取组内均值。前十大集中度取组内中位数。持仓报告期 ${w().period}。</p>${view.picker}<div class="tablewrap" tabindex="0" aria-label="收益分组与披露持仓"><table class="smalltbl holdings-table"><thead><tr><th>收益分组</th><th>收益中位数</th><th ${view.attrs('industry')}>${esc(n)}重仓占净资产</th><th ${view.attrs('conc')}>前十大集中度</th></tr></thead><tbody>${b.map((v,i)=>`<tr><td>${groupLabels[i]}</td><td>${ink(v.mid)}</td><td ${view.attrs('industry')}>${holdingCell(v.industries[n],v.known,v.n)}</td><td ${view.attrs('conc')}>${holdingCell(v.metrics.conc.v,v.metrics.conc.n,v.n)}</td></tr>`).join('')}</tbody></table></div><details id="stockproof"><summary>两端组最常见的重仓股</summary><div class="two">${[0,4].map(i=>`<div><h3>${groupLabels[i]}</h3>${b[i].common.map(s=>row(esc(s.name),T(s.n)+' / '+T(b[i].known)+' 只持有')).join('')}</div>`).join('')}</div></details><details id="sectortrend"><summary>看${esc(n)}的逐日走势与样本覆盖</summary>${chart([{name:n+'等权样本',points:o.points},idx(large)])}<p class="endnote">各日可得成分股比例最低 ${pc(o.minCoverage,false,1)}。季报只列前十大，未列某行业时仅在披露重仓中计零；基金可能在报告期之后调仓。持仓差异提供核查线索，实际收益贡献还取决于区间持仓和交易。</p></details></section>`;
}
function subtype(){
 const explain={first:'债券为主，先看普通债底仓与转债带来的波动。',second:'可直接配置股票，除了债券和转债，还要看股市波动。'};
 return '<div class="mixed-choices">'+['first','second'].map(id=>{
   const group=w().groups[id];return `<section class="box mixed-choice"><h2>${names[id]}</h2><p class="caption">${explain[id]}</p><strong class="choice-ret ${tint(group.mid)}">${pc(group.mid)}</strong> <span class="caption">收益中位数</span>${row('中间六成基金收益',pc(group.lo)+' 至 '+pc(group.hi))}${row('取得正收益',group.up+' / '+T(group.n)+' 只')}<small>有效收益样本 ${T(group.n)} / 目录 ${T(group.total)} 只</small><br><button data-jump="${id}">进入${names[id]} →</button></section>`;
 }).join('')+'</div>';
}
function debtMarket(){
 const d=w(),a=g();
 if(k==='pure'){
   if(!d.yields?.every(r=>Number.isFinite(r?.[2])&&Number.isFinite(r?.[4])))return box('国债收益率','本窗口缺少可比收益率。','');const [y,z]=d.yields;return box('短债和中长期纯债都这样吗？','基金按正式站子类分别统计。',Object.entries(a.sub).map(([n,s])=>row(n,ink(s.mid)+' · '+s.up+'/'+s.n+' 只上涨')).join('')+'<hr class="rule">'+row('1 年国债收益率',z[4].toFixed(3)+'%')+row('10 年国债收益率',z[2].toFixed(3)+'%')+note(`10 年期收益率从 ${y[2].toFixed(3)}% 变至 ${z[2].toFixed(3)}%，变动 ${((z[2]-y[2])*100).toFixed(2)} 个基点。其他条件相同时，利率上行对久期长的债券价格影响更大。`));
 }
 if(k==='cb'){
   if(!d.cbPrice?.every(Boolean)||!d.cbPremium?.every(Boolean))return box('转债价格与溢价','本窗口缺少可核对的期初或期末样本。','');const [p,q]=d.cbPrice,[u,v]=d.cbPremium;return box('转债价格和溢价怎么变？',`固定样本 ${v[2]} 只转债，区间内持续有行情。`,row('价格中位数',p[1].toFixed(2)+' → '+q[1].toFixed(2)+' 元')+row('转股溢价率中位数',pc(u[1],false)+' → '+pc(v[1],false))+row('溢价率变化',pp(v[1]-u[1]))+note('转股溢价表示买入转债比按当日正股价值换股多付的比例。样本按全段行情可得性固定，覆盖范围小于全部上市转债。'));
 }
 const refs=k==='first'?[bonds,cb]:[bonds,cb,large];
 return box(k==='first'?'一级债基与普通债、转债表现如何？':'股票、转债的波动传到了基金吗？','对照同一窗口的基金收益分布和市场回报。',row('基金收益中位数',ink(a.mid))+row('中间六成基金的收益',pc(a.lo)+' 至 '+pc(a.hi))+row('获得正收益',T(a.up)+' / '+T(a.n)+' 只')+note(refs.map(c=>idx(c).name+' '+pc(idx(c).ret)).join('，')+'。各基金持有的资产比例会影响净值反应。'));
}
function debtEvidence(){
 const s=g(),b=s.bins;
 const spec=k==='pure'?[['duration','期初估计久期']]:k==='first'?[['conv','转债占净资产']]:[['conv','转债占净资产'],['stock','股票占净资产']];
 const cols=spec.filter(([key])=>b.some(v=>v.metrics[key].n));
 const view=holdingView(cols);
 const title={pure:'收益靠前的纯债基金，期初久期有多长？',first:'哪些收益组在期初披露了更多转债？',second:'两端基金的股票和转债暴露差多少？',cb:'不同收益组的转债基金，期初持仓有何差异？'}[k];
 const detail=cols.length?(k==='pure'?'久期为区间起点的净值模型估计，单位为年。':`仓位报告期 ${w().bondPeriod}，按期初可核对的披露统计。`)+' 每格显示中位数，下方为有效只数 / 组内总数。':`本窗口起点 ${w().start} 。当前样本缺少可核验的同期资产记录，以下展示净值分布。`;
 return box(title,detail,view.picker+`<div class="tablewrap" tabindex="0" aria-label="收益分组与持仓指标"><table class="holdings-table"><thead><tr><th>收益分组</th><th class="holding-group-column">组内只数</th><th>收益中位数</th>${cols.map(([key,label])=>`<th ${view.attrs(key)}>${label}</th>`).join('')}</tr></thead><tbody>${b.map((v,i)=>`<tr><td>${groupLabels[i]}<small class="holding-group-size">组内 ${T(v.n)} 只</small></td><td class="holding-group-column">${T(v.n)}</td><td>${ink(v.mid)}</td>${cols.map(([key])=>{const m=v.metrics[key];return `<td ${view.attrs(key)}>${holdingCell(m.v,m.n,v.n,key==='duration')}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`+note(k==='pure'?'净值对利率的敏感程度可用于解释不同基金为何涨跌有别。估计久期与实际持仓久期可能有差异。':'缺失仓位不按零处理。覆盖较少的组尤其需要回到单基金报告复核。'));
}
function top(){
 const scoped=k==='pure'&&pureScope?g().sub?.[pureScope]:null;
 const a=scoped||g(), share=a.n>0?a.up/a.n:null;
 const code=k==='equity'?large:k==='cb'?cb:bonds;
 const base=idx(code)?.ret;
 const label=k==='equity'?'沪深300':k==='cb'?'中证转债':'中债新综合财富（总值）';
 const secondary=k==='equity'?['中证1000',small]:k==='cb'?['中证800','000906.SH']:mixed()?['中证转债',cb]:null;
 let line=`${label} ${pc(base)}`;
 if(secondary) line+=`，${secondary[0]} ${pc(idx(secondary[1])?.ret)}`;
 if(valid(a.mid)&&valid(base)){
   const difference=a.mid-base, gap=Math.abs(difference*100).toFixed(2);
   line+=Number(gap)===0?`。同类基金收益中位数与${label}基本持平。`:
     `。同类基金收益中位数比${label}${difference>0?'高':'低'} ${gap} 个百分点。`;
 } else line+='。';
 const cards=card('同类基金收益中位数',pc(a.mid),`有效 ${T(a.n)}${scoped?'':' / '+T(a.total)} 只`,tint(a.mid))+card('正收益基金占比',pc(share,false,1),`${T(a.up)} 只取得正收益`)+card('中间六成基金的收益',`<span class="range">${pc(a.lo)} <em>至</em> ${pc(a.hi)}</span>`,'排除两端各 20% 后的范围');
 const scopeText=scoped?pureScope:'全部纯债';
 const scope=k==='pure'?`<p class="caption">基金概况范围 <strong>${esc(scopeText)}</strong>${scoped?' · 下方定位、收益分组与久期仍覆盖全部纯债':''}</p>`:'';
 return scope+`<p class="summary">${line}</p><div class="cards">${cards}</div>`;
}
function searchBox(){
 const members=k==='hybrid'?data.hybridDirectory:g().members;
 const example=lookupExamples[k]||g().lookupExample||members?.[Math.floor(members.length/2)]?.[0]?.slice(0,6)||'';
 return `<div class="lookup"><label for="lookup">${k==='hybrid'?'我的基金属于哪一类？':'我的基金在什么位置？'}</label><input type="search" id="lookup" placeholder="输入基金名称或代码" autocomplete="off"><button class="linkbtn" id="example" data-q="${esc(example)}">试查 ${esc(example)}</button></div><div id="result" class="result" aria-live="polite"></div>`;
}
let lookupData=null;
function showSearch(query){
 const out=$('#result'),members=k==='hybrid'?data.hybridDirectory:(g().members||lookupData?.windows?.[period]?.[k]);
 if(!query.trim()){out.className='result';out.innerHTML='';return;}
 if(!Array.isArray(members)){
   const input=$('#lookup');
   out.className='result show';out.textContent='正在读取同类基金位置…';
   loadLookup(data.lookup_version).then(value=>{
     lookupData=value;
     if($('#lookup')===input && input.value===query)showSearch(query);
   }).catch(error=>{
     if($('#lookup')!==input || input.value!==query)return;
     out.textContent=error.message+' ';
     const retry=document.createElement('button');retry.type='button';retry.textContent='重试基金定位';
     retry.onclick=()=>showSearch(input.value);out.append(retry);
   });
   return;
 }
 const matches=members.filter(r=>r[0].toLowerCase().includes(query.trim().toLowerCase())||r[1].includes(query.trim()));
 out.className='result show';
 if(!matches.length){
   if(k==='first'||k==='second'){
     const exact=data.hybridDirectory.find(r=>r[2]===k&&(r[0]===query.toUpperCase()||r[0].split('.')[0]===query||r[1]===query));
     if(exact){out.innerHTML=`<strong>${esc(exact[1])}</strong> · ${names[k]}。本窗口缺少有效起止净值，同类分组暂无。 <a href="fund.html?code=${encodeURIComponent(exact[0])}">查看基金详情 →</a>`;return;}
   }
   if(k==='hybrid'){out.textContent='混合债基当前目录中没有匹配基金。可尝试基金简称或代表份额代码。';return;}
   out.textContent='当前分类、所选区间的有效样本中没有匹配基金。可尝试简称、六位代码或切换分类。';return;}
 if(matches.length>1){out.innerHTML=`匹配 ${T(matches.length)} 只。${matches.slice(0,6).map(r=>`<button data-find="${esc(r[0])}">${esc(r[1])} · ${esc(r[0])}</button>`).join('')}`;return;}
 const r=matches[0];
 if(k==='hybrid'){
   out.innerHTML=`<strong>${esc(r[1])}</strong> · ${esc(r[0])} · ${names[r[2]]}　<button data-jump="${r[2]}" data-carry="${esc(r[0])}">进入${names[r[2]]}查看这只基金 →</button>`;return;
 }
 const diff=r[2]-g().mid;
 out.innerHTML=`<strong>${esc(r[1])}</strong> · ${esc(r[0])}　区间收益 ${ink(r[2])}，位于<strong>${groupLabels[r[3]]}</strong>。比${funds[k]}中位数${diff>=0?'高':'低'} ${Math.abs(diff*100).toFixed(2)} 个百分点。${r[4]?.length?`<br>${w().period} 披露重仓中，占净资产较高的行业为 ${r[4].map(([n,v])=>esc(n)+' '+pc(v,false)).join('、')}。`:''} <a href="fund.html?code=${encodeURIComponent(r[0])}">查看基金详情 →</a>`;
}
// This panel has its own valuation dates. Never pair an index close with a later fund estimate.
const monitor=data.stockMonitor;
const smPeriods={'1w':'近一周','1m':'近一月','3m':'近三月'};
const smGroups=['all','stock','tilt','flex'];
const smMetrics=['总股票','A 股','港股'];
const smWeights={asset:'规模加权',equal:'基金等权'};
const smOrders={end:'期末权重',total:'总变化',residual:'剩余变化',passive:'价格推动'};
const smTrace=data.disclosureEvidence?.stockEvidence;
const sm={group:smGroups.includes(host.dataset.stockGroup)?host.dataset.stockGroup:'all',
 weight:host.dataset.stockWeight==='equal'?'equal':'asset',metric:0,order:'end'};
const smWin=()=>monitor.windows[period],smGroup=()=>smWin().groups[sm.group],smPair=()=>smGroup()[sm.weight];
const smSub=(id,win=period)=>monitor.windows[win].groups[id][sm.weight];
const smChange=series=>series.points.at(-1)[1]-series.points[0][1];
const smScope=()=>smGroup().name+' · '+smWeights[sm.weight];
const smPeriodText=()=>smWin().start+' 至 '+smWin().end;
const smLatest=()=>smPair().points.at(-1)[1];
const smHistory=()=>smTrace?.periods?.length&&smTrace.algorithm===monitor.algorithm?smTrace.periods:[];
const smTestKey=()=>sm.weight==='asset'?'size':'equal';
const smAlerts=()=>(monitor.alertDetails||monitor.alerts||[]).filter(v=>v.window===period&&v.group===sm.group&&v.weight===sm.weight);
const smReady=()=>monitor?.algorithm&&monitor.classification&&smPeriods[period]&&smGroups.every(id=>Object.keys(smPeriods).every(term=>{
 const block=monitor.windows?.[term],g=block?.groups?.[id];
 return block?.end===monitor.end&&g?.n>0&&Object.keys(smWeights).every(key=>{
   const m=g[key],a=m?.points;
   return m?.rows?.length===30&&a?.length>=2&&a[0][0]===block.start&&a.at(-1)[0]===block.end&&
     a.every(r=>r.length===4&&valid(r[1])&&valid(r[2])&&valid(r[3]));
 });
}));
const smNum=(v,sign=false,digits=2)=>{
 if(!valid(v))return '—';
 const x=Math.abs(v),dp=x>0&&x<.01?Math.min(5,Math.max(3,-Math.floor(Math.log10(x)))):digits;
 if(x>0&&x<.000005)return '≈0';
 const t=x.toFixed(dp);
 return (v<0?'−':v>0&&sign?'+':'')+t;
};
const smPct=v=>valid(v)?smNum(v*100)+'%':'—';
const smMove=v=>valid(v)?smNum(v*100,true):'—';
const smSummary=()=>k==='equity'&&smReady()?`<div class="sm-shortcut"><span>股票总仓估计 <b>${smPct(smLatest())}</b> · ${esc(smScope())}</span><span class="muted">${esc(monitor.end)} · ${smPeriods[period]}固定样本</span><button type="button" class="linkbtn" data-stock-jump>查看仓位与行业 ↓</button></div>`:'';
function smCompare(){
 const name=smWin().groups;
 const changes=Object.keys(smPeriods),header=changes.map(p=>`<span>${smPeriods[p]}</span>`).join('');
 const buttons=smGroups.map(id=>{
   const value=smSub(id).points.at(-1)[1],g=name[id],selected=id===sm.group;
   const diff=changes.map(p=>{
     const x=smChange(smSub(id,p));
     return `<span class="${tint(x)}" data-stock-delta="${p}" data-value="${x}"><span class="sm-mobile">${smPeriods[p]}</span>${smMove(x)}</span>`;
   }).join('');
   const spoken=changes.map(p=>smPeriods[p]+'变化 '+smMove(smChange(smSub(id,p)))+' 个百分点');
   return `<button type="button" aria-pressed="${selected}" data-stock-group="${id}" aria-label="${esc(g.name)}，${T(g.n)}只，期末总仓${smPct(value)}，${spoken.join('，')}">
     <span class="sm-group">${esc(g.name)}<small>${T(g.n)} 只</small></span><b data-value="${value}"${selected?' data-stock-current':''}>${smPct(value)}</b>${diff}</button>`;
 }).join('');
 return `<section class="sm-summary">
   <div class="sm-subhead"><h3>各类基金股票总仓</h3><small>变化单位为百分点</small></div>
   <div class="sm-compare" role="group" aria-label="选择基金类型，联动走势与行业">
     <div class="sm-compare-head" aria-hidden="true"><span>选择类型</span><span>本窗期末</span>${header}</div>${buttons}
   </div><div class="sm-period-note">点击分类查看走势与行业。期末总仓和只数取${smPeriods[period]}固定样本。各列变化用对应区间的固定样本${sm.weight==='asset'?'和期初规模':''}，切换区间后，即使在同一天，估计值也可能不同。</div>
   ${smAnchor()}
 </section>`;
}
function smAnchor(){
 const g=smGroup(),pair=smPair();
 if(!g.anchorN||!valid(pair.anchor)||!valid(pair.anchorEstimate))return `<div class="sm-anchor">当前样本暂无可配对的季报仓位。</div>`;
 return `<div class="sm-anchor" data-stock-anchor>
   <div class="sm-anchor-line"><span>季报披露<b data-stock-disclosed>${smPct(pair.anchor)}</b></span><span>同组期末估计<b>${smPct(pair.anchorEstimate)}</b></span></div>
   <p>${esc(g.anchorPeriod)} 期末 · ${T(g.anchorN)} 只可比，最晚于 ${esc(g.anchorKnown)} 可得。按同一组权重重新归一。日期不同，两值之差不能用来评估模型误差。</p>
 </div>`;
}
function smChart(){
 const q=smPair(),a=q.points.at(-1),d=q.points[0];
 const controls=Object.entries(smPeriods).map(([id,n])=>`<button type="button" data-stock-period="${id}" aria-pressed="${period===id}">${n}</button>`).join('');
 const metrics=smMetrics.map((label,i)=>{
   const diff=a[i+1]-d[i+1];
   return `<button type="button" data-stock-metric="${i}" aria-pressed="${sm.metric===i}" style="--metric:${color[i]}"><span class="sm-name">${label}</span>
     <strong data-stock-read="${i}">${smPct(a[i+1])}</strong><span class="sm-change ${tint(diff)}"><span>${smMove(diff)}</span><span>个百分点</span></span></button>`;
 }).join('');
 return `<section class="sm-trend">
   <div class="sm-chart-menu"><strong>${esc(smGroup().name)} · ${smMetrics[sm.metric]}仓位</strong>
    <div class="sm-choice" role="group" aria-label="切换全页观察区间">${controls}</div>
   </div><div class="sm-metrics" role="group" aria-label="选择曲线，变化均相对区间起点">${metrics}</div>
   <div class="sm-when"><span><strong data-stock-tracking>${smPeriods[period]}期末估计</strong> · <time data-stock-day>${esc(a[0])}</time></span>
    ${sm.metric===0&&valid(q.anchor)?`<span class="sm-legend">季报披露均值 ${smPct(q.anchor)}</span>`:''}
   </div>
   <svg id="stock-cross" role="slider" tabindex="0" aria-label="${esc(smGroup().name)}${smMetrics[sm.metric]}每日仓位" aria-valuemin="1" aria-valuemax="${q.points.length}" aria-valuenow="${q.points.length}" aria-describedby="sm-hint"></svg>
   <div class="sm-elbow"><span id="sm-hint">点选指标切换曲线。拖动或用方向键读数，变化相对期初。</span>
    <div class="sm-steps"><button type="button" data-stock-step="-1">上一日</button><button type="button" data-stock-step="1">下一日</button><button type="button" data-stock-step="0">最新</button></div>
   </div>
 </section>`;
}
function smTable(headers,rows,caption,kind){
 const head=headers.map(label=>`<th scope="col">${label}</th>`).join('');
 const body=rows.map(cells=>`<tr>${cells.map((s,j)=>j===0?`<th scope="row">${s}</th>`:`<td><span class="sm-tdname" aria-hidden="true">${headers[j]}</span>${s}</td>`).join('')}</tr>`).join('');
 return `<div class="sm-table ${kind}"><table><caption>${caption}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const smRank=key=>smPair().rows.slice().sort((a,b)=>b[key]-a[key]||a.name.localeCompare(b.name,'zh-CN'));
function smSectorTable(){
 const diff=v=>`<span class="${tint(v)}">${smMove(v)}</span>`;
 return smTable(['中信一级行业','期初','期末','价格推动','剩余变化','总变化'],
   smRank(sm.order).map(s=>[esc(s.name),smPct(s.start),smPct(s.end),diff(s.passive),diff(s.residual),diff(s.total)]),
   esc(smScope())+' · '+smPeriods[period]+' · 按'+smOrders[sm.order]+'降序','sm-sectors');
}
function smSectors(){
 const top=smRank('end').slice(0,3);
 const leaders=top.map(v=>`<div><div class="sm-leader-name"><span>${esc(v.name)}</span><strong>${smPct(v.end)}</strong></div>
   <div class="sm-track" aria-hidden="true"><span style="width:${top[0].end?100*v.end/top[0].end:0}%"></span></div>
   <small>较期初 <b class="${tint(v.total)}">${smMove(v.total)}</b> 个百分点</small></div>`).join('');
 return `<section class="sm-lower">
   <div class="sm-subhead"><h3>30 行业配置变化</h3><small>${esc(smScope())} · ${smPeriods[period]}</small></div>
   <p class="sm-definition">期末前三行业占已映射 A 股的比例，横条相对第一名。行业权重合计 100%，分母与股票总仓不同。</p>
   <div class="sm-leaders">${leaders}</div>
   <details data-stock-sectors data-sm-expand="sectors"><summary>查看全部 30 个行业及变化分解</summary>
     <div class="sm-subhead"><p class="sm-definition">变化单位为百分点。价格推动按期初行业权重随行情漂移估算。剩余变化含调仓、样本内结构变动与模型误差，无法据此确认交易。</p>
     <label>排序<select data-stock-sort>${Object.entries(smOrders).map(([key,v])=>`<option value="${key}"${key===sm.order?' selected':''}>${v}</option>`).join('')}</select></label></div>
     <div data-stock-rows>${smSectorTable()}</div>
   </details>
 </section>`;
}
function smAccuracy(){
 const rows=smHistory(),key=smTestKey();
 if(!rows.length)return '';
 const mean=field=>rows.every(r=>valid(r[key]?.[field]))?rows.reduce((sum,r)=>sum+r[key][field],0)/rows.length:null;
 const error=mean('absError'),single=mean('individual'),baseline=mean('latestKnownError');
 if(!valid(error)||!valid(single))return '';
 const compare=ref=>smNum(error)===smNum(ref)?'接近':error<ref?'低于':'高于';
 const base=valid(baseline)?`，沿用估计日已披露的最近一期为 <b data-stock-baseline>${smNum(baseline)}</b> 个百分点`:'';
 const result=valid(baseline)?`聚合误差${compare(single)}单只均值，${compare(baseline)}沿用披露的误差。`:'';
 return `<aside class="sm-accuracy"><strong>全市场回看 · ${smWeights[sm.weight]}</strong>
   近 ${T(rows.length)} 期总仓平均绝对误差 <b data-stock-mae>${smNum(error)}</b> 个百分点${base}。${result}
   收盘后估计，历史首发时间未完整核实。<button type="button" class="linkbtn" data-stock-check>逐期核验 ↓</button></aside>`;
}
function smHistoryTables(){
 const rows=smHistory().slice().reverse(),key=smTestKey();
 if(!rows.length)return note('当前模型版本尚无匹配的全市场披露核对。');
 const ci=d=>`<span class="sm-range">[${smNum(d.ci[0],false,3)}, ${smNum(d.ci[1],false,3)}]</span>`;
 const last=rows[0],d=last[key];
 const sector=rows.filter(v=>v.industry?.[key]);
 const mean=(items,read)=>smNum(items.reduce((sum,r)=>sum+read(r),0)/items.length,false,3);
 const full='各期等权平均，'+rows.length+' 期总仓绝对误差 '+mean(rows,r=>r[key].absError)+' 个百分点，同组单只平均绝对误差 '+mean(rows,r=>r[key].individual)+' 个百分点。';
 const industries=sector.length?sector.length+' 期行业平均绝对误差 '+mean(sector,r=>r.industry[key].mae)+' 个百分点，同组单只为 '+mean(sector,r=>r.industry[key].individual)+' 个百分点。':'';
 const back=smTable(['报告期','样本数','总仓估计','实际披露','有向偏差','绝对误差','沿用披露误差','单只平均绝对误差','误差缩小','缩小量 95% 区间'],
  rows.map(v=>{const r=v[key];return [esc(v.date),T(v.n),smNum(r.estimate)+'%',smNum(r.actual)+'%',smNum(r.bias,true),smNum(r.absError),smNum(r.latestKnownError),smNum(r.individual),smNum(r.gain,true),ci(r)]}),
  '总股票仓位 · 全部主动权益 · '+smWeights[sm.weight],'sm-errors');
 const ind=sector.length?smTable(['报告期','样本数','行业 MAE','单只均 MAE','误差缩小','缩小量 95% 区间'],
  sector.map(v=>{const r=v.industry[key];return [esc(v.date),T(v.industry.n),smNum(r.mae,false,3),smNum(r.individual,false,3),smNum(r.gain,true,3),ci(r)]}),
  '30 行业占净值的平均绝对误差 · 全部主动权益 · '+smWeights[sm.weight],'sm-errors'):'';
 return `<details data-stock-history data-sm-expand="history" class="sm-terms">
   <summary>全市场历史披露核验 · ${T(rows.length)} 期 · ${smWeights[sm.weight]}</summary>
   <p class="sm-definition">${esc(last.date)} 总仓绝对误差 ${smNum(d.absError)} 个百分点，同组单只平均绝对误差 ${smNum(d.individual)} 个百分点。此处始终为全部主动权益，随权重口径切换。</p>
   <p class="sm-definition">${full}${industries}</p>
   <p class="sm-definition">${esc(smTrace.algorithm)} 历史快照回放。规模按当时公告日期回溯，未完整核实历史首发时间。估计采用收盘后数据，不代表事前预测。偏差为估计减披露，误差单位为百分点。</p>
   <p class="sm-definition">“沿用披露误差”取同样本、同权重，沿用估计日已披露的最近一期仓位，计算它与本期实际披露之差的绝对值。</p>
   ${back}${ind}
   <p class="sm-definition">行业按基金净值计算每格绝对误差后在 30 个行业平均，仅在有完整披露的报告期核对。与上方按已映射行业归一的配置变化口径不同。</p>
   <p class="sm-definition">误差缩小量为同样本、同权重的单只平均绝对误差减去聚合后的绝对误差。按基金组合聚类重抽 ${T(smTrace.bootstrap)} 次，区间跨零时不能确认改善。不同基金的正负偏差相互抵消，聚合误差下降不能证明模型预测能力提升。</p>
 </details>`;
}
function smLegacy(periods){
 if(!periods.length)return '';
 return `<details data-sm-expand="legacy" class="sm-terms"><summary>原行业配置回放 · 归一权重偏差（至 ${esc(periods.at(-1).date)}）</summary>
   ${smTable(['报告期','配对基金','全市场配置偏差','单只平均偏差'],
     periods.slice().reverse().map(v=>[esc(v.date),T(v.equityN),smNum(v.totalVariation),smNum(v.fundMean)]),
     '已映射 A 股行业 · 规模加权 · 单位为百分点','sm-errors sm-legacy')}
   <p class="sm-definition">此表沿用原核验方法。将 30 个已映射 A 股行业权重归一后，与半年报或年报完整持仓比较。配置偏差为各行业权重差绝对值之和的一半，正负偏差可在不同基金间抵消。各期使用同一组可配对基金与规模权重，可能遗漏已退出目录的基金。</p>
 </details>`;
}
function smPanel(previous){
 const group=smGroup(),dateMismatch=monitor.end!==data.end;
 const warn=smAlerts();
 const weights=Object.entries(smWeights).map(([id,label])=>`<button type="button" data-stock-weight="${id}" aria-pressed="${sm.weight===id}">${label}</button>`).join('');
 const version=esc(monitor.algorithm);
 const classification=monitor.classification;
 const caution=warn.length?`<div class="sm-notice" data-stock-alert>单日总仓变化幅度达到 2 个百分点，待核查${warn.length>1?'（'+T(warn.length)+' 次）':''}。${warn.map(w=>esc(w.date)+' '+smMove(w.change)+' 个百分点'+(w.comparable===group.n&&w.updated?'，其中 '+T(w.updated)+' 只基金当天更新了模型所用的披露信息，合计贡献 '+smMove(w.contribution)+' 个百分点':'')).join('。')}。变化可能受模型更新影响，不能据此认定基金集中调仓。</div>`:'';
 return `<section id="stock-monitor" class="box" aria-labelledby="stock-title"><div class="sm-surface">
   <div class="sm-title"><div><div class="kicker">模型监测 <span>${version} · 收盘后估计</span></div>
     <h2 id="stock-title" tabindex="-1">公募主动权益股票总仓位监测</h2>
     <p class="caption" data-stock-range><span>${esc(smPeriodText())}</span>${dateMismatch?'<span>上方收益与指数截至 '+esc(data.end)+'</span>':''}</p></div>
     <button type="button" data-stock-export>导出明细 ↓</button>
   </div>
   <div class="sm-nav"><div class="sm-choice sm-weight" role="group" aria-label="选择汇总权重">${weights}</div>
     <span class="sm-result" data-stock-sample><span>${esc(group.name)} · 固定样本 <b>${T(group.n)} / ${T(group.pool)} 只</b></span><span>${sm.weight==='asset'?esc(group.period)+' 期末净资产':'每只基金权重相同'}</span></span>
   </div>${smAccuracy()}${caution}
   <div class="sm-columns">${smChart()}${smCompare()}</div>
   ${smSectors()}
   <div class="sm-lower">${smHistoryTables()}${previous}
     <details class="sm-terms" data-sm-expand="method"><summary>样本、权重与数据日期</summary>
       <p class="sm-definition">${esc(smScope())}。共 ${T(group.pool)} 只，${T(group.known)} 只具备期初可得的 ${esc(group.period)} 期末规模。仅保留期初与期末均符合条件、窗口内每天都有净值和估计的 ${T(group.n)} 只。两种权重口径共用相同样本，规模权重不随行情变动。</p>
       <p class="sm-definition">总股票仓位为 A 股与港股相加，占基金净资产。${valid(smPair().endUnmapped)?`A 股估计含未映射项及未知残余，期末两项合计占净资产 ${smPct(smPair().endUnmapped)}。`:''}季度披露均值为事后参照，虚线从可比样本披露齐备后的首个可用交易日起展示。模型使用当日收盘净值，可能漏掉大幅调仓。</p>
       <p class="sm-definition">${esc(classification.label)} · 分类截至 ${esc(classification.asof)}。另有 ${T(smWin().other??classification.other)} 只未纳入三个子类，仍保留在全部主动权益池。当前目录回看存在存续偏差。模型池含因名称带“量化”“多因子”等字样未进入上方收益分组的基金。</p>
       <p class="sm-definition">仓位监测按独立交易日区间计算，起止日期见本面板。切换窗口会同步改变上方市场图的观察区间，两个模块的数据截止日可能不同。</p>
     </details>
   </div>
 </div></section>`;
}


function smExport(){
 const g=smGroup(),series=smPair(),key=smTestKey(),classify=monitor.classification;
 const records=[
  ['仓位模型','范围','观察起点','观察终点','权重口径','对应规模报告期','固定样本','有效规模','候选只数','分类日','分类依据'],
  [monitor.algorithm,g.name,smWin().start,smWin().end,smWeights[sm.weight],g.period,g.n,g.known,g.pool,classify.asof,classify.label],
  ['使用限制','收盘后估计，当前目录回看，季报均值为事后参照，不作为事前预测。'],
  ['期末 A 股中的未映射及未知残余占净资产%',smPcValue(series.endUnmapped)],
  ...smAlerts().map(v=>['单日总仓变化',v.date,'更新披露信息的基金数',v.updated,'该组贡献百分点',smPcValue(v.contribution)]),
  [],['季报日期','最晚可得日','可比基金数','披露总仓均值%','同样本最新估计%'],
  [g.anchorPeriod,g.anchorKnown,g.anchorN,smPcValue(series.anchor),smPcValue(series.anchorEstimate)],
  [],['估计日期','总股票仓位%','A 股仓位%','港股仓位%','单日变化待核查'],
  ...series.points.map(([d,t,a,h])=>[d,t*100,a*100,h*100,smAlerts().some(v=>v.date===d)?'是':'否']),
  [],['范围','区间','起点','终点','期初规模报告期','候选只数','可配对只数','期初总仓%','期末总仓%','变化百分点'],
  ...smGroups.flatMap(id=>Object.keys(smPeriods).map(term=>{
   const win=monitor.windows[term],group=win.groups[id],pair=group[sm.weight];
   return [group.name,smPeriods[term],win.start,win.end,group.period,group.pool,group.n,
     pair.points[0][1]*100,pair.points.at(-1)[1]*100,smChange(pair)*100];
  })),
  [],['中信一级行业','期初占映射行业%','期末占映射行业%','价格推动百分点','剩余变化百分点','总变化百分点'],
  ...smRank(sm.order).map(row=>[row.name,...['start','end','passive','residual','total'].map(p=>row[p]*100)])
 ];
 function smPcValue(x){return valid(x)?x*100:null}
 const periods=smHistory();
 if(periods.length){
   records.push([],['全市场披露核验','全部主动权益',smWeights[sm.weight],smTrace.algorithm,'历史快照回放，未完整核实历史首发时间。'],
     ['报告期','实际估计日','起始日','期初可得规模报告期','配对只数','估计%','披露%','有向偏差百分点','绝对误差百分点','沿用估计日最近披露误差百分点','沿用期初最近披露误差百分点','单只平均绝对误差百分点','误差缩小百分点','95% 下限','95% 上限'],
     ...periods.map(p=>{const r=p[key];return [p.date,p.estimateDay,p.start,p.weightReport,p.n,r.estimate,r.actual,r.bias,r.absError,r.latestKnownError,r.staticError,r.individual,r.gain,...r.ci]}),
     [],['报告期','行业配对只数','30 行业净值口径 MAE 百分点','单只平均 MAE 百分点','误差缩小百分点','95% 下限','95% 上限'],
     ...periods.filter(p=>p.industry?.[key]).map(p=>{const r=p.industry[key];return [p.date,p.industry.n,r.mae,r.individual,r.gain,...r.ci]}));
 }
 const cell=v=>{
   if(v==null)return '';
   if(typeof v==='number')return valid(v)?String(v):'';
   const s=String(v);
   return '"'+(/^\s*[=+\-@]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
 };
 const csv=records.map(row=>row.map(cell).join(',')).join('\r\n');
 const a=document.createElement('a');
 const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8;'}));
 a.href=url;a.download=[g.name,monitor.algorithm,smWeights[sm.weight],period,monitor.end].join('-')+'.csv';
 a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
let disconnectStock=()=>{};
function wireStock(){
 disconnectStock();
 const svg=$('#stock-cross');if(!svg)return;
 const series=smPair(),points=series.points,last=points.length-1,pos=sm.metric+1;
 const values=points.map(r=>r[pos]),anchor=pos===1&&valid(series.anchor)?series.anchor:null;
 const firstKnown=anchor===null?-1:points.findIndex(row=>row[0]>=smGroup().anchorKnown);
 const extrema=firstKnown<0?values:[...values,anchor];
 const low=Math.min(...extrema),high=Math.max(...extrema),band=Math.max(.001,high-low);
 const raw=band/4,unit=10**Math.floor(Math.log10(raw)),step=unit*([1,2,2.5,5,10].find(x=>x>=raw/unit)||10);
 const bottom=Math.max(0,Math.floor((low-band*.07)/step)*step),top=Math.ceil((high+band*.07)/step)*step;
 const [left,upper]=[63,15],clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 let at=last,pinned=last,capture=null,renderedWidth=0,renderedHeight=0;
 let lower,right,gridLayer,hair,vert,flat,dot,xBadge,yBadge;
 const x=i=>left+i*(right-left)/last,y=v=>lower-(v-bottom)*(lower-upper)/(top-bottom);
 const steps=[...root.querySelectorAll('[data-stock-step]')];
 const show=(i,active)=>{
   at=clamp(i,0,last);
   const row=points[at],xx=x(at),yy=y(row[pos]);
   const badgeX=clamp(xx,left+30,right-6),badgeY=clamp(yy,upper,lower);
   hair.setAttribute('display',active?'inline':'none');
   for(const key of ['x1','x2'])vert.setAttribute(key,xx);
   for(const key of ['y1','y2'])flat.setAttribute(key,yy);
   dot.setAttribute('cx',xx);dot.setAttribute('cy',yy);
   xBadge.setAttribute('transform',`translate(${badgeX},${lower+22})`);
   yBadge.setAttribute('transform',`translate(0,${badgeY})`);
   xBadge.querySelector('text').textContent=date(row[0]);yBadge.querySelector('text').textContent=smPct(row[pos]);
   gridLayer.querySelectorAll('text').forEach(t=>{
     const collide=t.dataset.tick==='x'?Math.abs(Number(t.getAttribute('x'))-badgeX)<57:Math.abs(Number(t.getAttribute('y'))-4-badgeY)<18;
     t.style.visibility=active&&collide?'hidden':'visible';
   });
   $('[data-stock-day]').textContent=row[0];
   $('[data-stock-tracking]').textContent=active?'十字线读数':smPeriods[period]+'期末估计';
   const spoken=smMetrics.map((label,j)=>{
     const val=smPct(row[j+1]),delta=row[j+1]-points[0][j+1];
     const b=$('[data-stock-read="'+j+'"]'),d=b.nextElementSibling;
     b.textContent=val;d.firstElementChild.textContent=smMove(delta);d.className='sm-change '+tint(delta);
     return label+' '+val;
   });
   svg.setAttribute('aria-valuenow',String(at+1));
   svg.setAttribute('aria-valuetext',row[0]+'，'+spoken.join('，'));
   steps.forEach(b=>{b.disabled=Number(b.dataset.stockStep)<0?at===0:at===last});
 };
 function layout(){
   const width=svg.clientWidth||540,height=svg.clientHeight||215;
   if(renderedWidth===width&&renderedHeight===height)return;
   renderedWidth=width;renderedHeight=height;right=width-25;lower=height-36;
   svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
   const grid=[],n=Math.round((top-bottom)/step);
   for(let i=0;i<=n;i++){
     const val=bottom+i*step,yy=y(val);
     grid.push(`<line x1="${left}" x2="${right}" y1="${yy}" y2="${yy}" stroke="#e8e4de"/><text data-tick="y" x="${left-7}" y="${yy+4}" text-anchor="end">${Number((val*100).toFixed(3))}%</text>`);
   }
   const groups=Math.min(4,Math.max(1,Math.floor((right-left)/82)),last);
   for(let i=0;i<=groups;i++){
     const j=Math.round(last*i/groups);
     grid.push(`<text data-tick="x" x="${x(j)}" y="${lower+26}" text-anchor="middle">${date(points[j][0])}</text>`);
   }
   const marks=pos===1?smAlerts().map(evt=>{
     const i=points.findIndex(row=>row[0]===evt.date);
     return i<0?'':`<circle data-stock-warning cx="${x(i)}" cy="${y(points[i][pos])}" r="5" stroke="#a75a13" stroke-width="2" fill="#fff6e8"/>`;
   }).join(''):'';
   const line=points.map((r,j)=>x(j).toFixed(2)+','+y(r[pos]).toFixed(2)).join(' ');
   svg.innerHTML=`<g class="sm-grid">${grid.join('')}</g>
    ${firstKnown>=0?`<line data-stock-reference x1="${x(firstKnown)}" x2="${right}" y1="${y(anchor)}" y2="${y(anchor)}" stroke="#ad7337" stroke-width="1.6" stroke-dasharray="6 4"/>`:''}
    <polyline data-stock-line points="${line}" stroke="${color[sm.metric]}" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
    ${marks}<g class="sm-guide" display="none" pointer-events="none"><line y1="${upper}" y2="${lower}"/><line x1="${left}" x2="${right}"/>
     <g class="sm-x"><rect x="-30" y="-9" width="60" height="18" rx="3"/><text text-anchor="middle" y="4"/></g>
     <g class="sm-y"><rect x="0" y="-9" width="60" height="18" rx="3"/><text text-anchor="end" x="55" y="4"/></g>
    </g>
    <circle class="sm-dot" r="4.5" fill="${color[sm.metric]}" stroke="white" stroke-width="1.5"/>`;
   gridLayer=svg.querySelector('.sm-grid');hair=svg.querySelector('.sm-guide');dot=svg.querySelector('.sm-dot');
   [vert,flat]=hair.querySelectorAll('line');xBadge=hair.querySelector('.sm-x');yBadge=hair.querySelector('.sm-y');
   show(at,at!==last);
 }
 layout();
 const observer=new ResizeObserver(()=>{if(svg.isConnected)layout();else observer.disconnect()});
 observer.observe(svg);
 disconnectStock=()=>observer.disconnect();
 function point(e){
   const box=svg.getBoundingClientRect();
   return Math.round((e.clientX-box.left-left)/(right-left)*last);
 }
 function select(i){pinned=clamp(i,0,last);show(pinned,pinned!==last)}
 svg.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0)return;
   capture=e.pointerId;svg.setPointerCapture(e.pointerId);show(point(e),true);
 });
 svg.addEventListener('pointermove',e=>{if(e.isPrimary&&(e.pointerType==='mouse'||capture===e.pointerId))show(point(e),true)});
 svg.addEventListener('pointerup',e=>{if(capture===e.pointerId){select(point(e));capture=null;}});
 svg.addEventListener('pointercancel',()=>{capture=null;select(pinned)});
 svg.addEventListener('pointerleave',e=>{if(capture===null&&e.pointerType==='mouse')select(pinned)});
 svg.addEventListener('keydown',e=>{
   const next={Home:0,End:last,ArrowLeft:at-1,ArrowRight:at+1,ArrowDown:at-1,ArrowUp:at+1,Escape:last};
   if(Object.hasOwn(next,e.key)){e.preventDefault();select(next[e.key]);}
 });
 steps.forEach(b=>b.addEventListener('click',()=>{
   const inc=Number(b.dataset.stockStep);select(inc?at+inc:last);
   if(b.disabled)svg.focus({preventScroll:true});
 }));
}
function smAction(b){
 if(b.hasAttribute('data-stock-jump')){
   $('#stock-title')?.focus({preventScroll:true});$('#stock-monitor')?.scrollIntoView({block:'start'});return;
 }
 if(b.hasAttribute('data-stock-check')){
   const details=$('[data-stock-history]');
   if(details){details.open=true;const summary=details.querySelector('summary');summary.focus({preventScroll:true});summary.scrollIntoView({block:'start'});}
   return;
 }
 if(b.hasAttribute('data-stock-export')){smExport();return;}
 const area=$('#stock-monitor');if(!area)return;
 const key=['weight','period','group','metric'].find(t=>b.hasAttribute('data-stock-'+t));
 if(!key)return;
 const value=b.getAttribute('data-stock-'+key);
 if(b.getAttribute('aria-pressed')==='true')return;
 const position=b.getBoundingClientRect().top;
 const expanded=[...area.querySelectorAll('details[open]')].map(d=>d.dataset.smExpand).filter(Boolean);
 if(key==='period')setWindow(value);
 else{
   if(key==='group')host.dataset.stockGroup=sm.group=value;
   if(key==='weight')host.dataset.stockWeight=sm.weight=value;
   if(key==='metric')sm.metric=Number(value);
   area.outerHTML=modelOverview();
   $('.sm-shortcut').outerHTML=smSummary();
   wireStock();
 }
 for(const id of expanded){const d=$('[data-sm-expand="'+id+'"]');if(d)d.open=true}
 const next=$('[data-stock-'+key+'="'+value+'"]');
 if(next){
   next.focus({preventScroll:true});
   const drift=next.getBoundingClientRect().top-position;
   if(Math.abs(drift)>1)window.scrollBy({top:drift,behavior:'instant'});
 }
}


function modelOverview(){
 const equity=k==='equity', win=w();
 if(!(equity?win.equityModels||monitor:win.bondModels))return '';
 const e=win.equityModels, bond=win.bondModels;
 const table=(headers,rows)=>`<div class="tablewrap" tabindex="0" aria-label="可横向滚动的数据表"><table><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(cells=>`<tr>${cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
 const unit=v=>valid(v)?v.toFixed(2)+' 年':'—';
 const durationWindow=win.bondModelWindow;
 const scope=((!equity && durationWindow ? durationWindow.period : win.bondPeriod)||'暂无')+' 报告期、期初已知净资产加权。当前目录回看，两端使用同一组基金。';
 const periods=data.disclosureEvidence?.periods || [];
 const method=window.FundResearch?.durationM2;
 const m2=!equity&&method?.matches(data);
 const carry=m2&&method.carry(data,durationWindow?.end);
 // Archived bondBias fields measure the previous model only.
 const backtest=m2?method.details(data,durationWindow?.end):periods.length?`<details><summary>估算与实际披露相差多少？（至 ${esc(periods.at(-1).date)}）</summary>${equity?
  table(['报告期','配对基金','全市场配置偏差','单只平均偏差'],periods.slice().reverse().map(v=>[esc(v.date),T(v.equityN),v.totalVariation.toFixed(2)+' 个百分点',v.fundMean.toFixed(2)+' 个百分点'])):
  table(['报告期','原报告复核只数','久期偏差','扩展字段只数','扩展字段偏差'],periods.slice().reverse().map(v=>[esc(v.date),T(v.bondN),unit(v.bondBias),T(v.extendedN),unit(v.extendedBias)]))}
  ${note(equity?'30 个已映射 A 股行业权重归一后，与半年报或年报完整持仓比较。配置偏差为各行业权重差绝对值之和的一半。市场汇总会抵消不同基金的偏差。':'偏差为模型估算减披露参照，以年计。原报告组核过双向利率敏感性；扩展组含仅有披露参考字段的基金。样本较少时，市场代表性有限。')}${note('历史核验采用当期可配对样本及同一组规模权重，可能遗漏已退出目录的基金。')}</details>`:'';
 if(equity){
  if(monitor){
    const prior=smLegacy(periods);
    return smReady()?smPanel(prior):box('公募主动权益股票总仓位监测','本批仓位数据不完整，暂不展示估计。',prior);
  }
  const rows=e.rows.map(x=>[esc(x.name),pc(x.start,false),pc(x.end,false),pp(x.passive),pp(x.residual),pp(x.total)]);
  const leaders=e.rows.slice(0,3).map(r=>esc(r.name)+' '+pc(r.end,false)).join('、');
  return box('主动权益基金的行业配置怎样变化？',leaders?'占已映射 A 股行业的期末模型权重前三为'+leaders+'。':'本窗口缺少两端均可核验的模型样本。',
   row('模型样本 / 主动权益全池',T(e.n)+' / '+T(e.pool)+' 只')+
   (rows.length?`<details><summary>查看全部 ${rows.length} 个行业</summary>${table(['中信一级行业','期初','期末','价格推动','剩余变化','总变化'],rows)}</details>`:'')+
   note(scope+' 模型池涵盖当前有效的主动权益基金，含因名称带“量化”“多因子”等字样而未进入收益分组的基金。价格推动按期初持仓随行业行情漂移估算，剩余变化含模型误差，无法据此确认基金买卖。')+backtest);
 }
 const periodText=durationWindow?('久期区间 '+durationWindow.start+' 至 '+durationWindow.end+(durationWindow.end!==data.end?' · 后续交易日的久期估计待补，自动更新会在数据齐备后续算。':'。')):'';
 return box('纯债基金的久期拉长还是缩短？',(m2?'M2 日频估计 · ':'')+periodText+scope,
   table(['基金范围','期初久期','期末久期','变化','有效 / 候选'],bond.map(r=>[esc(r.type),unit(r.start),unit(r.end),unit(valid(r.start)&&valid(r.end)?r.end-r.start:null),T(r.n)+' / '+T(r.pool)]))+
   (carry?`<p class="endnote" data-duration-carry>${esc(carry)}</p>`:'')+
   note('久期越长，利率变动对净值的影响通常越大。数值来自每日净值模型，缺少规模或任一端估算的基金不参与均值。')+backtest);
}
function methods(){
 return `<details><summary>数据来源、样本与计算方法</summary><p class="detailscopy">目录截至 ${data.asof}。同类收益使用列表当前可见且有效的代表份额，按产品 ID 去重。近一月、近三月按日历回推，取对应日期前一个交易日收盘为起点，计入对应日的涨跌。基金、指数和行业共用图上标注的起止日。基金任一端缺少有效复权净值时不纳入分组。各基金等权，当前名单回看，含存续偏差。分组按收益从高到低均分五组，同收益按代码排序；中间六成显示第20与第80百分位。</p><p class="detailscopy">市场使用本站行情缓存。股票指数为价格涨跌，普通债为财富回报；恒生指数按港元。行业按历史中信一级行业归属，逐日对有复权行情的 A 股等权后复利。季报行业统计仅覆盖披露重仓股，以基金净资产为分母；已披露组内按基金等权。本窗口权益重仓报告期 ${w().period}，债券基金仓位报告期 ${w().bondPeriod}。按期初已公告或已入库数据统计。持仓、市场行情与净值均来自本项目，股票仓位只在适用的分组研究中出现。${k==='equity'&&smReady()?'仓位监测的日期与样本另见对应面板。':''}</p></details>`;
}
function draw(){
 const d=w(); if(k==='equity'&&!industry)industry=focusIndustry();
 $('#mixed-nav').hidden=!mixed();
 $('#mixed-nav').innerHTML=mixed()?['hybrid','first','second'].map(id=>`<button data-sub="${id}" aria-pressed="${k===id}">${id==='hybrid'?'两类总览':names[id]}</button>`).join(''):'';
 root.querySelector('.seg').innerHTML=Object.entries({'1w':'近一周','1m':'近一月','3m':'近三月'}).map(([id,label])=>`<button data-win="${id}" aria-pressed="${id===period}">${label}</button>`).join('');
 $('#title').textContent=k==='hybrid'?'混合债基 · 选择研究类别':funds[k]+'市场概览';const catalogDate=window.FUND_DASHBOARD_CATALOG?.as_of || window.FUND_HOME_FIRST_PAGE?.as_of || window.FUND_HOME_PERFORMANCE?.as_of || data.asof;
 $('#dates .date-window').textContent=d.start+' 至 '+data.end;
 $('#dates .date-status').textContent=[catalogDate>data.end?(k==='equity'&&smReady()?'目录截至 '+catalogDate+'，仓位监测截至 '+monitor.end:'目录截至 '+catalogDate+'，概览等待同期数据'):'',k==='pure'&&d.bondModelWindow?.end<data.end?'久期至 '+d.bondModelWindow.end+'，等待因子数据':'',k==='pure'&&window.FundResearch?.durationM2?.carry(data,d.bondModelWindow?.end)?'久期部分指数沿用前值':''].filter(Boolean).join(' · ');
 if(k==='hybrid'){
   $('#body').innerHTML=searchBox()+subtype()+market()+methods();
 }else{
   const companion=k==='equity'?sectors():debtMarket();
   const list='';
   $('#body').innerHTML=top()+smSummary()+searchBox()+`<div class="grid">${market()}${companion}</div>`+(k==='equity'?equityEvidence():debtEvidence())+((k==='equity'||k==='pure')?modelOverview():'')+list+methods();
 }
 wireMarket();wireStock();
 if(chosen){$('#lookup').value=chosen;showSearch(chosen);}
}
function setWindow(next){
 period=next; host.dataset.period=next;
 const url=new URL(location.href);url.searchParams.set('marketPeriod',next);
 history.replaceState(history.state,'',url);host.dispatchEvent(new CustomEvent('market-period'));
 draw();
}
function updateIndustry(n,source){
 industry=n;const keepTrend=source==='rank'||$('#sectortrend').open;
 $('#evidence').outerHTML=equityEvidence();
 $('#sectortrend').open=keepTrend;
 root.querySelectorAll('[data-ind]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ind===n));
 if(source==='rank')$('#evidence').scrollIntoView({block:'start'});else $('#chooseInd').focus({preventScroll:true});
}
root.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.closest('#stock-monitor,.sm-shortcut')){smAction(b);return;}
 const id=b.dataset.tab||b.dataset.sub||b.dataset.jump;
 if(id){
   if(id!==k){onSubtype({first:'primary_bond',second:'secondary_bond',hybrid:'all'}[id], b.dataset.carry||'');return;}
   k=id;industry='';chosen=b.dataset.carry||'';draw();
   if(b.dataset.jump||b.dataset.sub){$('#title').focus({preventScroll:true});}
 }
 else if(b.dataset.win){setWindow(b.dataset.win);root.querySelector('[data-win="'+period+'"]').focus({preventScroll:true});}
 else if(b.dataset.ind)updateIndustry(b.dataset.ind,'rank');
 else if(b.id==='example'||b.dataset.find){chosen=b.dataset.q||b.dataset.find;$('#lookup').value=chosen;showSearch(chosen);}
});
root.addEventListener('change',e=>{
 if(e.target.hasAttribute('data-stock-sort')){sm.order=e.target.value;$('[data-stock-rows]').innerHTML=smSectorTable();return;}
 if(e.target.id==='holding-metric'){
   holdingSelection[k]=e.target.value;
   root.querySelectorAll('[data-holding-metric]').forEach(cell=>cell.toggleAttribute('data-mobile-omit',cell.dataset.holdingMetric!==e.target.value));
 }else if(e.target.id==='with-shanghai'){showShanghai[k]=e.target.checked;$('#market-chart').outerHTML=market();wireMarket();$('#with-shanghai').focus({preventScroll:true});}else if(e.target.id==='chooseInd')updateIndustry(e.target.value,'select')});
root.addEventListener('input',e=>{if(e.target.id==='lookup'){chosen=e.target.value;showSearch(chosen);}});

draw();
}
let marketVersion, marketRequest, lookupVersion, lookupRequest;
function loadLookup(version) {
 if(!lookupRequest||lookupVersion!==version){
  lookupVersion=version;
  const check=()=>window.FUND_HOME_MARKET_LOOKUP?.version===version?window.FUND_HOME_MARKET_LOOKUP:null;
  const request=loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_market_lookup.js?v='+encodeURIComponent(version),'市场基金位置',check);
  lookupRequest=request;
  request.catch(()=>{if(lookupRequest===request)lookupRequest=null;});
 }
 return lookupRequest;
}
function loadMarket(version) {
 if (!marketRequest || marketVersion !== version) {
  marketVersion = version;
  const query = '?v='+encodeURIComponent(version||'')+'-m2-12f';
  const request = loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/home_market_charts.js'+query,'分类市场行情',()=>window.FUND_HOME_MARKET_CHARTS?.lookup_version?window.FUND_HOME_MARKET_CHARTS:null,{timeout:30000,retry:false})
   .catch(()=>loadHomepageScript('https://fund-research-dashboard-gy-2026.oss-cn-hongkong.aliyuncs.com/data/fund_dashboard/category_market.js'+query,'分类市场行情',()=>window.FUND_CATEGORY_MARKET));
  marketRequest = request;
  request.catch(()=>{if(marketRequest===request)marketRequest=null;});
 }
 return marketRequest;
}
function keepListPosition(){
 const list=document.getElementById('samples');
 if(!list || !window.scrollY)return;
 const rect=list.getBoundingClientRect();
 if(rect.bottom<=0 || rect.top>=window.innerHeight || (rect.top>window.innerHeight/2 && !list.contains(document.activeElement)))return;
 const previous=rect.top;
 return ()=>{
   const dy=list.getBoundingClientRect().top-previous;
   if(Math.abs(dy)>1)window.scrollBy({top:dy,behavior:'instant'});
 };
}
function update(host,key,cutoff,version,change,pureScope){
 const view=keys[key];if(!view)return;
 const token=JSON.stringify([view,cutoff,version,pureScope]);
 if(host.dataset.request===token)return;
 host.dataset.request=token;
 const shadow=host.shadowRoot||host.attachShadow({mode:'open'});
 const panel=document.createElement('div');shadow.replaceChildren(panel);
 delete host.dataset.state;
 if(cutoff){host.dataset.state='historical';panel.textContent='当前按 '+cutoff+' 回看净值。分类市场概览可切回最新净值日查看。';return;}

 loadMarket(version)
 .then(data=>{
   if(host.dataset.request!==token)return;
   const restore=keepListPosition();
   host.dataset.state='ready';
   panel.innerHTML=shell;
   const carry=host.dataset.carry||'';delete host.dataset.carry;
   render(host,panel,data,view,host.dataset.period||(['1w','1m','3m'].includes(new URLSearchParams(location.search).get('marketPeriod'))?new URLSearchParams(location.search).get('marketPeriod'):'3m'),carry,(v,query)=>{host.dataset.carry=query;change(v);},pureScope);
   restore?.();
 }).catch(error=>{
   if(host.dataset.request!==token)return;
   const restore=keepListPosition();
   host.dataset.state='error';
   panel.textContent=error.message+' ';const retry=document.createElement('button');retry.textContent='重新加载市场概览';
   retry.onclick=()=>{delete host.dataset.request;update(host,key,cutoff,version,change,pureScope);};panel.append(retry);restore?.();
 });
}
return {update};
})();
