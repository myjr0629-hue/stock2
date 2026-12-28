#!/usr/bin/env python3
"""연간 주가 등락률 자료(src/data/yearReturns2026.json)를 만든다. 공개 차트 API 의 정규장 종가만 쓴다.
사용: python3 scripts/build-year-returns.py <종목 목록 파일> [있어야 할 마지막 날짜, 예: 2026-12-31]
- 1y 범위는 마지막 252회차만 준다. 새해 첫 거래일이 지나면 기준일(전년 12/31)이 빠지므로 max(5년)를 쓴다.
- 마지막 날짜가 기대와 다르거나, 앞서 실린 종목이 하나라도 빠지면 쓰지 않고 멈춘다.
- 분할은 회사 공시·보도로 확인한 비율만 적용하고, 실제 단절이 그 비율과 맞을 때만 나눈다(이미 보정된 자료면 그대로).
- 기업분리가 있던 종목은 주가만으로는 주주 수익을 말할 수 없어 뺀다.
- 설명되지 않은 큰 단절(×1.9 이상·÷1.9 이하)이 있으면 멈춘다.
"""
import concurrent.futures as cf, json, math, sys, urllib.request
BASE, YEAR = '2025-12-31', 2026
SPLITS = {'BKNG': ('2026-04-06', 25), 'CVNA': ('2026-05-08', 5), 'KLAC': ('2026-06-12', 10), 'CRWD': ('2026-07-02', 4),
          'MNST': ('2026-08-11', 2), 'APH': ('2026-09-03', 2), 'SNDK': ('2026-11-20', 8), 'AMCR': ('2026-01-15', 1/5), 'DD': ('2026-06-24', 1/3)}
SPINOFFS = {'HON', 'FDX', 'APTV', 'CMCSA', 'BDX', 'SPGI', 'CTVA', 'TTC', 'MIDD', 'REZI', 'NVRI', 'RNA', 'ANAB', 'MSGS', 'IP'}
# 차트 자료의 기준일 종가가 거래소 종가와 다른 종목 — 540종목 전수 대조(2026-12-28)에서 하나뿐이었다(전환 전 91.93달러 × 2)
BASE_FIX = {'AZN': 183.86}
# 「내 종목 2026 성적표」에서 고를 수 있는 ETF — 순위에는 넣지 않는다
ETFS = {'QQQ', 'VOO', 'VTI', 'SCHD', 'DIA', 'IWM', 'SMH', 'TQQQ', 'SOXL', 'QQQM', 'QLD', 'TSLL', 'JEPQ', 'JEPI', 'SGOV', 'SPYM'}
NEWS_MOVES = {('MRNA', '2026-08-19')}          # 임상 3상 발표로 실제로 움직인 날

def get(t):
    for _ in range(3):
        try:
            u = urllib.request.Request(f'https://www.signumhq.com/api/chart?symbol={t}&range=max', headers={'User-Agent': 'year-returns/1.0'})
            return t, [(p['etDate'], p['close']) for p in json.load(urllib.request.urlopen(u, timeout=60))['data'] if p.get('close')]
        except Exception: pass
    return t, []

def main():
    tickers = sorted({x.strip() for x in open(sys.argv[1]) if x.strip()} | {'SPY'} | ETFS)
    with cf.ThreadPoolExecutor(3) as ex: data = dict(ex.map(get, tickers))
    as_of = max(v[-1][0] for v in data.values() if v)
    as_of = min(as_of, f'{YEAR}-12-31')
    if len(sys.argv) > 2 and as_of != sys.argv[2]: sys.exit(f'마지막 날짜가 {as_of} — {sys.argv[2]} 자료가 아직 없다')
    old = json.load(open('src/data/yearReturns2026.json'))
    rows, skipped, bad = {}, [], []
    for t, v in data.items():
        v = [x for x in v if BASE <= x[0] <= as_of]
        if t in SPINOFFS or not v or v[0][0] != BASE or v[-1][0] != as_of: skipped.append(t); continue
        if t in BASE_FIX: v[0] = (BASE, BASE_FIX[t])
        if t in SPLITS:
            day, k = SPLITS[t]; i = next((n for n, x in enumerate(v) if x[0] >= day), 0)
            raw = math.log(v[i][1] / v[i-1][1]) if i else 0
            if i and abs(raw + math.log(k)) < min(abs(raw), math.log(1.35)): v = [(d, c / k) if n < i else (d, c) for n, (d, c) in enumerate(v)]
        days = [(b[0], (b[1] / a[1] - 1) * 100) for a, b in zip(v, v[1:])]
        for d, p in days:
            if (p > 90 or p < -47.4) and (t, d) not in NEWS_MOVES: bad.append((t, d, round(p, 1)))
        best, worst = max(days, key=lambda x: x[1]), min(days, key=lambda x: x[1])
        rows[t] = [round(v[0][1], 2), round(v[-1][1], 2), best[0], round(best[1], 1), worst[0], round(worst[1], 1)]
    if bad: sys.exit(f'설명되지 않은 단절: {bad}')
    lost = sorted((set(old['rows']) | set(old['etfs']) | {'SPY'}) - set(rows))
    if lost: sys.exit(f'앞서 실린 종목이 빠졌다(자료 없음·마지막 날짜 다름): {lost}')
    spy = rows.pop('SPY')
    etfs = {t: rows.pop(t)[:2] for t in sorted(ETFS) if t in rows}
    out = {'asOf': as_of, 'base': BASE, 'spy': spy[:2], 'etfs': etfs, 'rows': dict(sorted(rows.items()))}
    s = json.dumps(out, separators=(',', ':')).replace('],"', '],\n"')
    open('src/data/yearReturns2026.json', 'w').write(s + '\n')
    r = sorted(((v[1] / v[0] - 1) * 100, t) for t, v in rows.items())
    print(as_of, len(rows), 'SPY', round((spy[1] / spy[0] - 1) * 100, 1), '제외', skipped); print(r[::-1][:32]); print(r[:12]); print('ETF', {t: round((v[1] / v[0] - 1) * 100, 1) for t, v in etfs.items()})
main()
