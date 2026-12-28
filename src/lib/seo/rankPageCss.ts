/** 순위형 공개 화면(실적 뒤 변동폭·연간 등락률)이 함께 쓰는 모양 */
export const RANK_CSS = `
.mv{max-width:720px;margin:0 auto;padding:28px 16px 64px;font-family:Pretendard,system-ui,-apple-system,'Segoe UI',sans-serif;color:#17191E;line-height:1.6;word-break:keep-all;overflow-wrap:break-word}
.mv:lang(ja){word-break:normal}
.mv *{box-sizing:border-box}
.mv-k{font-size:12px;font-weight:800;color:#C2410C}
.mv h1{font-size:26px;line-height:1.3;font-weight:900;margin:6px 0 10px}
.mv h1{text-wrap:balance}
.mv h1:lang(ja){word-break:auto-phrase}
.mv h2{font-size:19px;font-weight:850;margin:32px 0 6px}
.mv h3{font-size:16px;font-weight:800;margin:16px 0 2px}
.mv p{font-size:15.5px;color:#3A424C;margin:0}
.mv table{width:100%;border-collapse:collapse}
.mv th{font-size:12px;font-weight:700;color:#66707B;text-align:left;padding:8px 0}
.mv td{padding:11px 0;border-top:1px solid #EEE9E0;vertical-align:top}
.mv .n{width:34px;font-size:14px;font-weight:700;color:#66707B;font-variant-numeric:tabular-nums;padding-top:13px}
.mv td a{display:block;font-size:15.5px;font-weight:750;line-height:1.4;color:#17191E;text-decoration:none}
.mv td small{display:block;font-size:13px;color:#66707B;margin-top:2px}
.mv th:last-child,.mv td:last-child{text-align:right;white-space:nowrap;padding-left:12px}
.mv td:last-child{font-size:17px;font-weight:850;font-variant-numeric:tabular-nums}
.mv .note{font-size:13px;color:#66707B;margin-top:12px}
.mv-app{margin:28px 0 0;padding:16px;border:1px solid #E7E3DA;border-radius:14px;background:#FAF8F3}
.mv-app b{display:block;font-size:17px;margin-bottom:10px}
.mv-app a{display:block;text-align:center;background:#17191E;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:13px 16px}
.mv-app p{font-size:13px;color:#66707B;text-align:center;margin:8px 0 0}
.mv-more a{display:block;font-size:15.5px;font-weight:700;color:#17191E;text-decoration:none;border-top:1px solid #EEE9E0;padding:12px 0}
.mv footer{font-size:12.5px;color:#66707B;margin-top:24px;border-top:1px solid #EEE9E0;padding-top:12px}
`;

/** 락업 해제 일정 화면(앤트로픽·스페이스X) */
export const LOCKUP_CSS = `
.lock-top{background:#FAF8F3;border:1px solid #E7E3DA;border-radius:14px;padding:16px}
.lock-top span{display:block;font-size:13px;font-weight:800;color:#C2410C}
.lock-top b{display:block;font-size:28px;line-height:1.3;font-weight:900}
.lock-top b.long{font-size:20px;line-height:1.4;margin:2px 0 4px}
.lock-top strong{display:block;font-size:18px;font-weight:800;margin-bottom:8px}
.lock table{table-layout:fixed}
.lock th:first-child{width:auto}
.lock :is(th,td):last-child{width:36%}
.lock td b{display:block;font-size:15.5px;font-weight:800;line-height:1.4}
.lock td:last-child{font-size:15.5px;white-space:normal}
.lock td:last-child small{font-weight:500}
.lock td em{font-style:normal;font-size:12px;font-weight:800;color:#66707B;margin-left:6px}
.lock tr.on td em{color:#C2410C}
.lock tr.past td{color:#66707B}
.lock .src a{color:#17191E}
`;
