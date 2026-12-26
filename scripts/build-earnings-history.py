#!/usr/bin/env python3
"""지난 실적 발표일과 주가 반응(src/data/earningsHistory.json) 만들기.

발표일·시각: SEC 8-K Item 2.02 접수 시각(공개 자료). 주가: 우리 공개 차트(/api/chart, 정규장 종가).
확실하지 않은 회차는 넣지 않는다 — 장중 접수, 정기보고서와 짝이 안 맞는 것, 간격이 이상한 것.
쓰는 법: python3 scripts/build-earnings-history.py <티커 목록 파일> <티커→CIK json> <출력.json>
"""
import datetime as dt, json, sys, time, urllib.error, urllib.request
from zoneinfo import ZoneInfo

ET = ZoneInfo('America/New_York')
SINCE = '2024-09-01'


def get(url, headers=None, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=40) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if i == tries - 1:
                raise RuntimeError(f'HTTP {e.code}') from None
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise RuntimeError(type(e).__name__) from None
        time.sleep(3 * (i + 1))


def sec(url):
    time.sleep(0.25)
    return get(url, {'User-Agent': 'research-client/1.0'})


def filings(cik, ticker):
    d = sec(f'https://data.sec.gov/submissions/CIK{cik:010d}.json')
    if not d or ticker.replace('.', '-') not in d.get('tickers', []):
        raise RuntimeError('CIK 와 티커가 다름')
    blocks = [d['filings']['recent']]
    oldest = min(blocks[0]['filingDate'], default='9999')
    for f in d['filings'].get('files', []):
        if oldest < SINCE or f['filingTo'] < SINCE:
            continue
        blocks.append(sec('https://data.sec.gov/submissions/' + f['name']))
    return [r for b in blocks for r in zip(b['form'], b['items'], b['acceptanceDateTime'], b['filingDate'], b['reportDate'])]


def reports(rows):
    """정기보고서(10-Q·10-K)마다 그 직전(최대 50일 전~2일 뒤)의 마지막 2.02 공시 하나."""
    ann = sorted((dt.datetime.fromisoformat(a.replace('Z', '+00:00')).astimezone(ET), rd)
                 for f, i, a, _, rd in rows if f == '8-K' and '2.02' in i.split(','))
    out = []
    for q in sorted({d for f, _, _, d, _ in rows if f in ('10-Q', '10-K') and d >= SINCE}):
        qd = dt.date.fromisoformat(q)
        c = [a for a in ann if -2 <= (qd - a[0].date()).days <= 50 and a not in out]
        if c:
            # 보고서 당일 이전 것이 있으면 그중 마지막, 없으면 가장 이른 것
            before = [a for a in c if a[0].date() <= qd]
            out.append(before[-1] if before else c[0])
    # 방금 발표해 정기보고서가 아직 안 나온 회차 — 직전 발표에서 75일 넘게 지난 첫 2.02(그보다 가까우면 월별 자료일 수 있다)
    new = [a for a in ann if out and (a[0].date() - out[-1][0].date()).days >= 75]
    if new:
        out.append(new[0])
    return out


def hour_of(t):
    m = t.hour * 60 + t.minute
    return 'bmo' if m < 570 else 'amc' if m >= 960 else ''


def relabel(rows, days):
    """전날 저녁에 서류를 낸 회차(사건 날짜 = 다음 거래일)는 그날 장전 발표로 고쳐 적는다 — 반응한 정규장은 같아 변동 값은 그대로.

    반대(아침 접수 · 사건은 전날)는 고치지 않는다. 사건 날짜를 하루 이르게 적는 회사가 많다(ADI·WMT·STZ 는 늘 아침 발표).
    rows = [날짜, 시간대, 변동, 8-K 사건 날짜]
    """
    nxt = dict(zip(days, days[1:]))
    return [[e, 'bmo', p] if h == 'amc' and e == nxt.get(d) else [d, h, p] for d, h, p, e in rows]


def settle(rows):
    """최신순 회차에서 이어진 구간만 최대 8개. 늘 장전에 내던 회사의 드문 «마감 후»는 늦은 접수일 수 있어 종목째 뺀다."""
    keep = rows[:1]
    for a, b in zip(rows, rows[1:]):
        if (dt.date.fromisoformat(a[0]) - dt.date.fromisoformat(b[0])).days > 130:
            break
        keep.append(b)
    keep = keep[:8]
    late = sum(r[1] == 'amc' for r in keep)
    return [] if 0 < late <= len(keep) / 4 else keep


def prices(t):
    time.sleep(1.2)
    d = get(f'https://www.signumhq.com/api/chart?symbol={t}&range=max', {'User-Agent': 'earnings-history-build/1.0'})
    return [(p['etDate'], p['close']) for p in (d or {}).get('data', []) if p.get('close') and p.get('etDate')]


def main(src, cik_file, dst):
    ciks = json.load(open(cik_file))
    out, log = {}, []
    for t in open(src).read().split():
        try:
            cik = ciks.get(t) or ciks.get(t.replace('-', '.'))
            rep = reports(filings(cik, t)) if cik else []
            if len(rep) < 4:
                log.append(f'{t} 공시 {len(rep)}회 — 제외'); continue
            gaps = [(b[0].date() - a[0].date()).days for a, b in zip(rep, rep[1:])]
            if any(g < 55 or g > 130 for g in gaps):
                log.append(f'{t} 간격 이상 {gaps} — 제외'); continue
            px = prices(t); days = [p[0] for p in px]
            rows = []
            for a, event in rep:
                h, d = hour_of(a), a.date().isoformat()
                if not h or d not in days:
                    log.append(f'{t} {d} {a:%H:%M} — 회차 제외'); continue
                i = days.index(d) + (1 if h == 'amc' else 0)
                if i < 1 or i >= len(px):
                    continue
                pct = (px[i][1] / px[i - 1][1] - 1) * 100
                if abs(pct) > 45:  # 종가는 액면분할을 반영하지 않는다 — 분할과 겹쳤을 수 있는 회차는 뺀다
                    log.append(f'{t} {d} {pct:.1f}% — 회차 제외'); continue
                rows.append([d, h, round(pct, 2) + 0.0, event])
            rows = settle(relabel(rows[::-1], days))
            if len(rows) >= 4:
                out[t] = rows
            else:
                log.append(f'{t} 쓸 수 있는 회차 {len(rows)} — 제외')
        except Exception as e:  # noqa: BLE001
            log.append(f'{t} 실패 {type(e).__name__} {e}')
    body = ',\n'.join(f'  {json.dumps(k)}: {json.dumps(v, separators=(",", ":"))}' for k, v in sorted(out.items()))
    open(dst, 'w').write('{\n' + body + '\n}\n')
    print(len(out), '종목 저장'); print('\n'.join(log))


if __name__ == '__main__':
    main(*sys.argv[1:4])
