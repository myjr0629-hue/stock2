// 실적 허브의 본문·빈 상태와 종목별 실적의 2열 행·판정 배지.
export const CSS = `
.esc{max-width:960px;margin:0 auto;padding:28px 16px 72px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;background:#fff;line-height:1.6;overflow-wrap:anywhere}
.esc,.esc *{box-sizing:border-box}
.esc a{color:#075985}
.esc .eh-kicker{font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#C2410C}
.esc h1{font-size:26px;line-height:1.28;font-weight:900;margin:6px 0 8px}
.esc .eh-lead{font-size:15px;color:#55606B;margin:0 0 16px}
.esc .eh-langs{display:flex;gap:12px;flex-wrap:wrap;font-size:13px;margin:0 0 8px}
.esc h2{font-size:18px;font-weight:900;margin:28px 0 10px}
.esc .eh-empty,.esc dd{font-size:14px;color:#55606B}
.esc .eh-note,.esc small{display:block;font-size:12.5px;font-weight:400;color:#55606B;margin:0 0 8px}
.esc small{margin:0}
.esc table{width:100%;border-collapse:collapse;text-align:left;font-size:14px;font-variant-numeric:tabular-nums;border-top:1px solid #E7E3DA}
.esc tr{border-bottom:1px solid #EEE9E0}
.esc th,.esc td{padding:10px 6px}
.esc th{color:#55606B;font-size:13px}
.esc td a{font-weight:900}
.esc .ep-badge{display:inline-block;border:1px solid;border-radius:6px;padding:1px 8px;font-size:13px}
.esc .ep-badge[data-range="within"]{color:#166534;background:#f0fdf4}
.esc .ep-badge[data-range="outside"]{color:#9a3412;background:#fff7ed}
.esc .ep-read dt{font-size:14px;font-weight:800;margin-top:10px}
.esc .ep-read dd{margin:2px 0 0}
.esc .eh-foot{font-size:12px;color:#55606B;margin-top:26px;border-top:1px solid #EEE9E0;padding-top:14px}
@media(min-width:760px){.esc h1{font-size:34px}}
@media(max-width:759px){
.esc table,.esc tbody{display:block}
.esc thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.esc tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;padding:12px 2px}
.esc td{display:block;min-width:0;padding:0;font-size:15px;font-weight:800}
.esc td:before{content:attr(data-label);display:block;font-size:11.5px;font-weight:700;color:#55606B}
.esc td:last-child:nth-child(odd){grid-column:1/-1}
}
`;
