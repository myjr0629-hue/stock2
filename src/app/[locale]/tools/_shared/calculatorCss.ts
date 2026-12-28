export const CALCULATOR_CSS = `
.is-app-view .avg-page .mv-app,html.native-app .avg-page .mv-app{display:none}
.mv.avg-page{box-sizing:border-box;width:100%;min-width:0;overflow-wrap:anywhere}
.avg{font-variant-numeric:tabular-nums}
.avg-card,.avg-results{padding:16px;margin-top:14px;border:1px solid #E7E3DA;border-radius:14px}
.avg-card{background:#FAF8F3;display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.avg h2,.avg .note{margin:0}
.avg h2{font-size:17px}
.avg>.note{margin-top:12px}
.avg-pair{display:flex;gap:12px;align-items:end}
.avg label{flex:1 1 0;min-width:0;font-size:14px;font-weight:700}
.avg input,.avg button{min-height:44px;border:1px solid #CFC9BB;color:#17191E;border-radius:10px;background:#fff;font:inherit;font-size:16px;padding:8px 10px}
.avg input{display:block;width:100%;min-width:0;margin-top:4px;text-align:right}
.avg input[list]{text-align:left}
.avg button{cursor:pointer;font-weight:700}
.avg button:disabled{opacity:.6;cursor:default}
.avg :focus-visible{outline:2px solid #C2410C;outline-offset:2px}
.avg input[aria-invalid=true]{border-color:#B93812}
.avg .avg-error{color:#9A3412}
.avg .avg-quote{font-size:14px;text-align:right}
.avg-results strong{display:block;color:#9A3412;font-size:28px;line-height:1.4}
.avg dl{margin:0}
.avg dl div{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;border-top:1px solid #E7E3DA;padding-top:8px;margin-top:8px}
.avg dt{font-size:15px;color:#3A424C}
.avg dd{font-weight:750;margin:0 0 0 auto;text-align:right;min-width:0;max-width:100%}
.avg small{display:inline-block;margin-left:8px;max-width:95%;color:#55606B;font-size:14px;font-weight:500}
@media(max-width:440px){.avg-pair{gap:8px}.avg-card,.avg-results{padding:12px}.avg input,.avg button{padding:8px}}
`;

export const LOSS_CSS = `
.wash-strip{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:10px 0 18px;text-align:center;font-size:14px;font-weight:700;background:#FAF8F3;border-radius:10px}
.wash-strip div{min-width:0;padding:8px 0;overflow-wrap:anywhere}
.wash-strip div:nth-child(2){background:#FFEDD5;color:#9A3412}
.wash-strip time{display:block;font-size:clamp(12px,3.4vw,15px)}
.mv .wash-status{margin-top:14px}
.avg-results dd b{color:#9A3412;font-size:19px}
.wash-how p+p{margin-top:10px}
.avg-results time{white-space:nowrap}
.mv .note a{text-decoration:underline}
`;
