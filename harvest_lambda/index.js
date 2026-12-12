
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const __intrinio = require('./intrinio-adapter');
const __iv30 = require('./iv30'); // [2026-10-04] IV30 — 30일 고정 만기 ATM IV (정의·호출 비용은 iv30.js 머리말)
const { optionHistoryDate } = require('./option-history-date');
const { DynamoDBDocumentClient, PutCommand, BatchWriteCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const https = require('https');
const { Redis } = require('@upstash/redis');

// Upstash Redis — direct REST API (no VPC needed)
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL || '';
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
let redisClient = null;

function getRedis() {
  if (redisClient) return redisClient;
  if (!UPSTASH_URL || !UPSTASH_TOKEN) {
    console.warn('[Redis] Upstash not configured — flow cache warming disabled');
    return null;
  }
  redisClient = new Redis({ url: UPSTASH_URL, token: UPSTASH_TOKEN });
  console.log('[Redis] Upstash client initialized');
  return redisClient;
}

async function redisGet(key) {
  const r = getRedis();
  if (!r) return null;
  try {
    return await r.get(key);
  } catch (e) {
    console.warn('[Redis] get(' + key + ') failed: ' + e.message);
    return null;
  }
}

async function redisSet(key, value, ttlSec) {
  const r = getRedis();
  if (!r) return false;
  try {
    if (ttlSec) await r.setex(key, ttlSec, value);
    else await r.set(key, value);
    return true;
  } catch (e) {
    console.warn('[Redis] set(' + key + ') failed: ' + e.message);
    return false;
  }
}

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }), {
  marshallOptions: { removeUndefinedValues: true }
});

async function httpsGet(url, timeoutMs) {
  // ── [2026-08-29] Intrinio 라우팅 ──────────────────────────────
  // Massive 계정이 약관 위반으로 차단(시세 403). 대응 가능한 요청은 Intrinio 로.
  // 뉴스(/v2/reference/news)는 어댑터가 undefined 를 돌려주므로 아래 기존 경로로 간다.
  // 정본: .agent/INTRINIO_MIGRATION.md
  //
  // ⚠️ [2026-08-30] 이 라우팅에 **타임아웃이 없었다.**
  //   아래 https.get 경로만 timeoutMs 로 보호되고, 이관 때 앞에 끼워 넣은
  //   이 호출은 무한정 매달릴 수 있었다. 그러면 배치의 Promise.all 이
  //   영원히 안 끝나고 Lambda 가 **900초 한도까지 타서 강제 종료**된다.
  //   실측(signum-harvest): [FlowWarm] 450/506 에서 멈춘 채
  //   Duration 900000.00 ms 로 매 실행이 죽었고, 그 뒤 단계인
  //   cache:analysis 쓰기까지 못 가서 분석 캐시가 **37시간** 묵었다.
  //   → 기존 경로와 같은 예산으로 감싼다.
  try {
    // 라우팅은 내부에서 **여러 번** 호출한다(옵션 체인 = 만기목록 1 + 체인 6).
    //   호출부의 단건 예산(8~12초)을 그대로 쓰면 정상 요청까지 죽는다
    //   (실측: 예산 12초로 걸었더니 GEX 99종목이 전부 ROUTE_TIMEOUT).
    //   무한 대기만 막으면 되므로 넉넉하되 **유한한** 상한을 준다.
    const __budget = Math.max(timeoutMs || 15000, 60000);
    const __routed = await Promise.race([
      __intrinio.routeMassiveUrl(url),
      new Promise((_, rj) => setTimeout(() => rj(new Error('ROUTE_TIMEOUT')), __budget)),
    ]);
    if (__routed !== undefined) return __routed;
  } catch (__e) {
    console.warn('[Intrinio] route fail:', __e && __e.message);
  }

  return new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('TIMEOUT')), timeoutMs || 15000);
    https.get(url, { headers: { 'User-Agent': 'SIGNUM-HQ/5.0' } }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => { clearTimeout(to); try { resolve(JSON.parse(data)); } catch { resolve(data); } });
    }).on('error', (e) => { clearTimeout(to); reject(e); });
  });
}

const POLYGON_KEY = process.env.POLYGON_API_KEY || '';
const FINNHUB_KEY = process.env.FINNHUB_API_KEY || '';
const UNIVERSE = ["AAPL","ABBV","ABNB","ABT","ACN","ADBE","ADI","ADP","AEP","AFRM","AI","AMAT","AMD","AMGN","AMZN","ANET","ANSS","APD","ARE","ARM","ASML","ASTS","AVGO","AWK","AXP","BA","BAC","BBY","BIIB","BKNG","BLK","BMY","BSX","C","CARR","CAT","CCI","CCJ","CDNS","CEG","CF","CHTR","CL","CMCSA","COIN","COP","COST","CPRT","CRM","CRWD","CTAS","CTSH","CVS","CVX","D","DASH","DD","DDOG","DE","DELL","DHR","DIS","DKNG","DLR","DOV","DOW","DPZ","DUK","DVN","DXCM","EA","EBAY","ECL","EL","EMR","ENPH","EOG","EQIX","EQR","ETN","FAST","FCX","FDX","FSLR","FTNT","FTV","GD","GE","GEV","GILD","GIS","GM","GOOGL","GRMN","GS","HAL","HCA","HD","HON","HOOD","HSIC","HSY","HUBS","HUM","IBM","ICE","IDXX","IFF","ILMN","INCY","INTC","IONQ","IP","IQV","IR","ISRG","IT","ITW","JNJ","JPM","KDP","KEY","KHC","KLAC","KMB","KO","KR","KTOS","LDOS","LIN","LLY","LMT","LOW","LRCX","LULU","LUNR","LVS","LYB","LYV","MA","MAR","MARA","MBLY","MCD","MCHP","MCO","MDB","MDLZ","MDT","MELI","MET","META","MGM","MNST","MO","MPC","MPWR","MRK","MRNA","MRVL","MS","MSCI","MSFT","MSI","MSTR","MTB","MTD","MU","NDAQ","NDSN","NEE","NEM","NET","NFLX","NKE","NOC","NOW","NSC","NTRS","NUE","NVDA","NVO","O","ODFL","OKTA","ON","ORCL","ORLY","OTIS","OXY","PANW","PARA","PATH","PAYX","PCAR","PCG","PEAK","PEG","PEP","PFE","PG","PHM","PL","PLD","PLTR","PM","PNC","PONY","POOL","PPG","PSA","PSX","PTC","PWR","PYPL","QCOM","REGN","RIOT","RIVN","RKLB","ROK","ROKU","ROP","ROST","RSG","RTX","S","SBAC","SBUX","SCHW","SE","SEDG","SERV","SHOP","SHW","SLB","SMCI","SMR","SNA","SNOW","SNPS","SO","SOFI","SPG","SQ","SRE","STE","STT","STX","STZ","SWK","SWKS","SYK","SYM","SYY","T","TDG","TEAM","TEL","TER","TFC","TJX","TMO","TMUS","TRGP","TROW","TRV","TSLA","TSM","TT","TTWO","TWLO","TXN","TYL","UBER","UNH","UNP","UPS","UPST","URI","USB","V","VFC","VICI","VKTX","VLO","VMC","VRSK","VRTX","VST","VTR","VTRS","VZ","WDAY","WELL","WFC","WMT","XOM","XYZ","ZS","AAL","ACHR","AFL","AIG","AKAM","ALB","ALGN","ALL","ALLY","AMPH","APA","APH","APO","APTV","ARKG","AWR","AZN","AZO","BALL","BDX","BEN","BG","BILL","BIO","BK","BR","BRK.B","BURL","BWA","BYND","CB","CELH","CHWY","CI","CINF","CIVI","CLF","CLX","CME","CMG","CMI","CNC","CNP","COF","COHR","CPNG","CR","CRL","CSCO","CSX","CTRA","CTVA","DAL","DECK","DFS","DG","DLTR","DOC","DOCU","DRI","DT","DUOL","DVA","EFX","EIX","ELV","EMN","ENTG","EPAM","EQT","ES","ESS","ESTC","ETSY","EVR","EXPE","F","FANG","FE","FI","FICO","FIS","FIVE","FLT","FMC","FOX","FROG","FRT","FUBO","GAP","GEN","GLOB","GLW","GNRC","GPC","GOOG","GPS","GWW","HAS","HIG","HIMS","HLT","HPE","HPQ","HRL","HSBC","HST","HUBB","HWM","HXL","IAC","IEX","IOVA","IPG","IRM","IVZ","J","JBHT","JCI","JKHY","KEYS","KIM","KMI","KMX","KNX","KVUE","L","LBRDA","LH","LI","LKQ","LSCC","LYFT","LZB","MAA","MANH","MAS","MASI","MKTX","MLM","MMC","MMM","MOH","MPLN","MRO","MTN","MTTR","NCLH","NIO","NTNX","NTRA","NVR","NWL","NWS","OC","OLED","OMC","OPEN","ORI","OSK","OTEX","OVV","PAYC","PEN","PINS","PNR","PNW","PODD","PSTG","PVH","RBLX","RCL","RE","RFP","RGLD","RHI","RL","RMD","RPM","RVTY","SAIA","SCI","SEB","SFM","SIRI","SKX","SNAP","SSNC","STLD","SWAV","SWN","TAP","TECK","TFX","TGT","TPR","SPY","QQQ","IWM","DIA","XLF","XLE","XLK","XLV","GLD","TLT","AXON","BABA","SPCX"];
const GEX_TICKERS = ["AAPL","MSFT","AMZN","NVDA","GOOGL","META","TSLA","AMD","AVGO","PLTR","SMCI","ARM","COIN","AI","MRVL","MU","TSM","ASML","SERV","PL","TER","SYM","RKLB","ISRG","CEG","VST","GEV","PWR","CCJ","SMR","ETN","LLY","NVO","VRTX","REGN","VKTX","AMGN","GILD","CRWD","PANW","FTNT","ZS","S","OKTA","NET","LMT","RTX","AXON","KTOS","LDOS","ASTS","LUNR","SNOW","IONQ","DELL","PATH","TWLO","XYZ","PYPL","SOFI","AFRM","HOOD","UPST","CRM","NOW","DDOG","WDAY","MDB","TEAM","HUBS","JPM","BAC","GS","WFC","V","MA","XOM","CVX","UNH","JNJ","MRK","HD","COST","WMT","DIS","NFLX","BA","CAT","GE","MSTR","MARA","RIOT","SPY","QQQ","IWM","UBER","ABNB","SHOP","BABA","SPCX","GLD","SLV","TLT","XLF","SMH","ARKK","RGTI","QBTS"];
// ★ [2026-10-04] ETF 6개(GLD·SLV·TLT·XLF·SMH·ARKK)를 GEX 목록에 넣었다 — 앱·웹 Flow 의 IV 랭크(signum-gex-history atmIv 이력)가
//   이 목록 밖이라 이력 0건 → «미제공»이었다. SLV·SMH·ARKK 는 가격 유니버스(UNIVERSE)에 없다: UNIVERSE 에 넣으면
//   FlowWarm(Redis 커서)·상세(FMP/Finnhub)·SMA·종가 기록까지 늘어나므로, 가격은 GEX 단계 전용 맵(gexPriceMap)으로만 넘긴다.
//   (9/04 AXON·SPCX: GEX 목록에만 있고 가격 맵에 없어 6일째 «조용히» 건너뛰었다 — 이제 가격 없음도 실패 사유로 남긴다.)
// ★ [2026-10-07] 앱 Intel «퀀텀 엣지» 카드의 설정 목록은 IONQ·RGTI·QBTS 인데 RGTI·QBTS 가 이 목록에 없어 옵션 지표(GEX·P/C)가 1/3 이었다(RGTI 의 최신 행은 8/28).
//   앱 Intel 설정 목록 56종목 전체를 이 목록과 대조해 빠진 2종목(RGTI·QBTS)만 넣었다. 둘 다 가격 유니버스(UNIVERSE) 밖 → 위 ETF 와 같이 GEX 전용 가격 맵(gexPriceMap)만 쓴다
//   (UNIVERSE 는 그대로 — FlowWarm·상세·SMA·종가 기록 불변). 부하: 종목당 Intrinio 8콜(만기 목록 1 + 실시간가 1 + 체인 6)/회차 → +16콜/회차 · 정규장 30회차/일 → +480콜/일(GEX 하루 25,440콜의 +1.9%), DynamoDB 쓰기 +4/회차.
const DETAIL_TICKERS = ["AAPL","MSFT","AMZN","NVDA","GOOGL","META","TSLA","AMD","AVGO","PLTR","SMCI","ARM","COIN","AI","MRVL","MU","TSM","ASML","SERV","PL","TER","SYM","RKLB","ISRG","CEG","VST","GEV","PWR","CCJ","SMR","ETN","LLY","NVO","VRTX","REGN","VKTX","AMGN","GILD","CRWD","PANW","FTNT","ZS","S","OKTA","NET","LMT","RTX","AXON","KTOS","LDOS","ASTS","LUNR","SNOW","IONQ","DELL","PATH","TWLO","XYZ","PYPL","SOFI","AFRM","HOOD","UPST","CRM","NOW","DDOG","WDAY","MDB","TEAM","HUBS","JPM","BAC","GS","WFC","V","MA","XOM","CVX","UNH","JNJ","MRK","HD","COST","WMT","DIS","NFLX","BA","CAT","GE","MSTR","MARA","RIOT","SPY","QQQ","IWM","UBER","ABNB","SHOP","BABA"];

async function getAllOptions(ticker) {
  let allResults = [];
  let url = 'https://api.polygon.io/v3/snapshot/options/' + ticker + '?limit=250&apiKey=' + POLYGON_KEY;
  let pages = 0;
  let partial = false;
  while (url && pages < 20) {
    const data = await httpsGet(url);
    partial = partial || !!data?.partial;
    if (data && data.results) allResults = allResults.concat(data.results);
    url = data && data.next_url ? data.next_url + '&apiKey=' + POLYGON_KEY : null;
    pages++;
  }
  allResults.partial = partial || !!url; // 만기 조회 실패·페이지 상한을 완결 EOD로 쓰지 않는다.
  return allResults;
}

async function batchWrite(tableName, items) {
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i + 25);
    try {
      await client.send(new BatchWriteCommand({
        RequestItems: { [tableName]: batch.map(item => ({ PutRequest: { Item: item } })) }
      }));
    } catch (e) {
      for (const item of batch) {
        await client.send(new PutCommand({ TableName: tableName, Item: item })).catch(() => {});
      }
    }
  }
}

// [REMOVED] filterSsrProtected — Legacy score writing removed entirely.
// Context Score is written exclusively by Vercel cron (V4.6 SSR engine).

// ====== RLSI Self-Calculation ======
function computeRSI(closes, period) {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i]-closes[i-1]; if(d>0) gains+=d; else losses-=d; }
  let ag = gains/period, al = losses/period;
  for (let i = period+1; i < closes.length; i++) { const d = closes[i]-closes[i-1]; ag=(ag*(period-1)+(d>0?d:0))/period; al=(al*(period-1)+(d<0?-d:0))/period; }
  if (al === 0) return 100;
  return 100 - (100 / (1 + ag / al));
}

async function computeRlsi() {
  console.log('RLSI self-calculation...');
  try {
    const today = new Date().toISOString().slice(0,10);
    const ago = new Date(Date.now() - 30*86400000).toISOString().slice(0,10);
    const [spyAgg, iwmAgg, vixSnap] = await Promise.all([
      httpsGet('https://api.polygon.io/v2/aggs/ticker/SPY/range/1/day/'+ago+'/'+today+'?adjusted=true&sort=asc&limit=30&apiKey='+POLYGON_KEY),
      httpsGet('https://api.polygon.io/v2/aggs/ticker/IWM/range/1/day/'+ago+'/'+today+'?adjusted=true&sort=asc&limit=30&apiKey='+POLYGON_KEY),
      httpsGet('https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers/VIX?apiKey='+POLYGON_KEY).catch(()=>null),
    ]);
    const sc = (spyAgg.results||[]).map(r=>r.c);
    const ic = (iwmAgg.results||[]).map(r=>r.c);
    const rsi = computeRSI(sc, 14);
    const mom = Math.round((rsi/100)*25);
    const s5 = sc.length>=5 ? (sc[sc.length-1]/sc[sc.length-6]-1)*100 : 0;
    const i5 = ic.length>=5 ? (ic[ic.length-1]/ic[ic.length-6]-1)*100 : 0;
    const part = Math.max(0, Math.min(25, Math.round(12.5+(i5-s5)*2.5)));
    const sma20 = sc.length>=20 ? sc.slice(-20).reduce((a,b)=>a+b,0)/20 : 0;
    const cur = sc[sc.length-1]||0;
    const trend = Math.max(0, Math.min(25, Math.round(12.5+((cur-sma20)/sma20)*100*5)));
    let vix = 20; try { const vd = vixSnap?.ticker; vix = vd?.lastTrade?.p || vd?.day?.c || 20; } catch {}
    const sent = Math.max(0, Math.min(25, Math.round(37.5-vix*0.75)));
    const rlsi = mom+part+trend+sent;
    const regime = rlsi>=70?'BULLISH':rlsi>=45?'NEUTRAL':'BEARISH';
    await client.send(new PutCommand({ TableName: 'signum-rlsi-history', Item: { pk:'MARKET', timestamp:Date.now(), rlsi, momentum:mom, participation:part, priceTrend:trend, sentiment:sent, regime, vix:Math.round(vix*100)/100, spyRsi:Math.round(rsi*100)/100, spyPrice:cur, sma20:Math.round(sma20*100)/100 }}));
    console.log('RLSI: '+rlsi+' ('+regime+')');
    return { rlsi, regime };
  } catch (e) { console.error('RLSI err:', e.message); return { error: e.message }; }
}

// ====== Alpha Score ======
function computeAlphaScore(priceData, gexData) {
  let s = 50;
  const c = priceData.changePct||0;
  if(c>3) s+=15; else if(c>1) s+=10; else if(c>0) s+=5; else if(c<-3) s-=15; else if(c<-1) s-=10; else if(c<0) s-=5;
  if(priceData.volume>50000000) s+=5; else if(priceData.volume>20000000) s+=3;
  if(gexData) { if(gexData.gammaRegime==='POSITIVE') s+=5; else if(gexData.gammaRegime==='NEGATIVE') s-=5; if(gexData.pcr<0.7) s+=5; else if(gexData.pcr>1.3) s-=5; }
  return Math.max(0, Math.min(100, Math.round(s)));
}

// ====== Step 1: Prices ======
async function harvestPrices() {
  console.log('Step 1: Price snapshot ' + UNIVERSE.length + ' tickers...');
  const today = new Date().toISOString().slice(0,10);
  const snap = await httpsGet('https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers?apiKey='+POLYGON_KEY);
  const all = snap?.tickers || [];
  const items = [], priceMap = {}, snapshotMap = {};
  const us = new Set(UNIVERSE);
  // GEX 전용 — UNIVERSE 밖 GEX 종목(ETF)의 가격. priceMap·snapshotMap(다른 단계 입력)은 그대로 둔다.
  const gexOnly = new Set(GEX_TICKERS.filter((t) => !us.has(t)));
  const gexExtra = {};
  for (const t of all) {
    if (gexOnly.has(t.ticker)) {
      const gp = t.lastTrade?.p || t.day?.c || t.prevDay?.c || 0;
      if (gp > 0) gexExtra[t.ticker] = gp;
      continue;
    }
    if (!us.has(t.ticker)) continue;
    const p = t.lastTrade?.p || t.day?.c || t.prevDay?.c || 0;
    const ch = t.todaysChangePerc || 0;
    priceMap[t.ticker] = p;
    snapshotMap[t.ticker] = { changePct:ch, volume:t.day?.v||0, price:p };
    // [REMOVED] Legacy alpha-history write — Context Score is exclusively from Vercel cron V4.6
  }
  console.log('Prices: '+Object.keys(priceMap).length+'/'+UNIVERSE.length+' · GEX 전용 '+Object.keys(gexExtra).length+'/'+gexOnly.size);
  const gexPriceMap = Object.assign({}, priceMap, gexExtra);
  return { count:Object.keys(priceMap).length, priceMap, snapshotMap, gexPriceMap };
}

// ====== IV30 보강 (실행 끝) — [2026-10-04] ======
// GEX 단계에서 6만기가 30일에 못 닿고 캐시도 없던 종목 — 실행 끝(FlowWarm 뒤, Intrinio 가 한가한 구간)에
//   만기 목록 1 + 두 만기 체인 2 를 받아 Redis 에 두고(체인 날짜당 1회), 이번 회차 GEX 행에 IV30 을 채워 다시 쓴다.
const IV30_CACHE_PREFIX = 'harvest:iv30br:v1:';
const IV30_CACHE_TTL = 5 * 86400;
let __iv30Pending = [];
async function refreshIv30Pending(context) {
  const list = __iv30Pending.splice(0);
  let ok = 0, calls = 0;
  const fail = [];
  for (const p of list) {
    if (context && typeof context.getRemainingTimeInMillis === 'function' && context.getRemainingTimeInMillis() < 60000) { fail.push(p.ticker + ':시간부족'); continue; }
    try {
      const r = await __iv30.refreshBracket({
        ticker: p.ticker, chainDate: p.chainDate, spot: p.spot,
        fetchExpirations: (t, after) => __intrinio.callIntrinio('options/expirations/' + t + '/eod', { after }).then((x) => (x && x.expirations) || []),
        fetchChain: (t, exp) => __intrinio.getOptionChain(t, { expiration: exp, underlyingPrice: p.spot }).then((x) => (x && x.results) || []),
      });
      calls += r.calls;
      if (!r.cache) { fail.push(p.ticker + ':' + r.reason); continue; }
      await redisSet(IV30_CACHE_PREFIX + p.ticker, r.cache, IV30_CACHE_TTL);
      const v = __iv30.fromBracket(
        r.cache.n ? { exp: r.cache.n.e, days: r.cache.n.t, smile: r.cache.n.s } : null,
        r.cache.f ? { exp: r.cache.f.e, days: r.cache.f.t, smile: r.cache.f.s } : null,
        p.spot, p.chainDate, 'refresh');
      if (v.iv30 == null) { fail.push(p.ticker + ':' + v.reason); continue; }
      await client.send(new PutCommand({ TableName: 'signum-gex-history', Item: Object.assign(p.item, __iv30.rowFields(v)) }));
      ok++;
    } catch (e) { fail.push(p.ticker + ':' + String(e && e.message || e).slice(0, 40)); }
  }
  console.log('IV30 보강: ' + ok + '/' + list.length + ' · Intrinio ' + calls + '회' + (fail.length ? ' · 실패 ' + fail.slice(0, 12).join(' | ') : ''));
  return { ok, total: list.length, calls, fail: fail.length };
}

// ====== Step 2: GEX ======
async function harvestGex(priceMap) {
  console.log('Step 2: GEX '+GEX_TICKERS.length+' tickers...');
  const ts = Date.now();
  const gexMap = {};
  let ok = 0;
  const gexFail = [];
  __iv30Pending = [];
  const iv30Stat = { chain: 0, cache: 0, miss: [] };
  for (let i = 0; i < GEX_TICKERS.length; i += 5) {
    const batch = GEX_TICKERS.slice(i, i+5);
    await Promise.all(batch.map(async (ticker) => {
      try {
        const price = priceMap[ticker]; if(!price) { gexFail.push(ticker + ':가격없음'); return; }
        // ⚠️ [2026-09-04] 아래 `catch {}` 가 실패를 통째로 삼켜, AXON·SPCX 가
        //   **6일째** 안 채워지는데 이유가 안 보였다. 사유를 남긴다.
        const opts = await getAllOptions(ticker);
        if(!opts.length) { gexFail.push(ticker + ':체인0'); return; }
        // ⚠️ [2026-09-01] 옵션 «계약 거래량»(optionVolume)을 추가한다.
        //    지금까지 저장한 건 프리미엄(달러)뿐이라 「평소의 몇 배가 거래됐나」를
        //    계약 수로 물을 수 없었다. 달러는 주가·IV 에 같이 흔들려서
        //    「거래가 늘었다」와 「비싸졌다」를 구분 못 한다. 계약 수가 있어야 나뉜다.
        let gex=0, cw=null, pf=null, mp=null, maxCOI=0, maxPOI=0, tCOI=0, tPOI=0, mpMin=Infinity, tVol=0;
        let callPrem=0, putPrem=0;
        const strikes = new Set();
        for (const o of opts) {
          const s=o.details?.strike_price; if(!s) continue;
          strikes.add(s);
          const g=o.greeks?.gamma||0, oi=o.open_interest||0, t=o.details?.contract_type;
          tVol += o.day?.volume || 0;
          // 프리미엄(달러) = 계약수 × 계약가 × 100. 콜·풋을 나눠 모은다.
          const _px = Number(o.last_trade?.price ?? o.day?.close ?? o.close ?? 0);
          const _vol = Number(o.day?.volume || 0);
          if (_px > 0 && _vol > 0) {
            const prem = _px * _vol * 100;
            if (t === 'call') callPrem += prem; else putPrem += prem;
          }
          if(t==='call'){gex+=g*oi*100*price;tCOI+=oi;if(oi>maxCOI){maxCOI=oi;cw=s;}} else {gex-=g*oi*100*price;tPOI+=oi;if(oi>maxPOI){maxPOI=oi;pf=s;}}
        }
        for (const ts2 of [...strikes].sort((a,b)=>a-b)) { let c2=0; for(const o of opts){const s2=o.details?.strike_price;const oi2=o.open_interest||0;if(!s2||!oi2)continue;if(o.details.contract_type==='call')c2+=Math.max(0,ts2-s2)*oi2;else c2+=Math.max(0,s2-ts2)*oi2;} if(c2<mpMin){mpMin=c2;mp=ts2;} }
        const fl=cw&&pf?(cw+pf)/2:null, gr=gex>0?'POSITIVE':gex<0?'NEGATIVE':'NEUTRAL', pcr=tCOI>0?tPOI/tCOI:0;

        // ====== ATM IV + IV Skew ======
        let atmIv = null, ivSkew = null, impliedMovePct = null;
        try {
          // ⚠️ [2026-09-01] IV 를 «greeks 안»에서 찾고 있었다. 어댑터(Intrinio)도
          //    Polygon 도 implied_volatility 를 greeks 의 «형제»로 준다:
          //      { greeks:{delta,gamma,theta,vega}, implied_volatility: 0.57, ... }
          //    그래서 o.greeks.implied_volatility 는 늘 undefined 였고,
          //    atmIv·ivSkew 가 100/100 NULL 로 저장돼 왔다(감마는 정상이었다).
          //    IV 랭크·IV 스큐가 이 한 줄 때문에 통째로 죽어 있었다.
          const ivOf = (o) => Number(o?.implied_volatility ?? o?.greeks?.implied_volatility ?? 0);
          // ⚠️ [2026-09-04] 예전엔 **전 만기**에서 행사가 거리만 보고 골랐다.
          //   그러면 ATM 콜과 ATM 풋이 **서로 다른 만기**에서 뽑혀 스큐가 말이 안 된다
          //   (실측: SERV −103.88 · PL 60.97 · SMCI −14.2 — 화면 필터 ±2.0 에 걸려 «—»).
          //   같은 만기의 콜·풋을 비교해야 «스큐»다. 가장 가까운 만기 안에서 고른다.
          const todayIso = new Date().toISOString().slice(0, 10);
          const nearExp = [...new Set(opts.map(o => o.details?.expiration_date).filter(e => e && e >= todayIso))].sort()[0] || null;
          const pool = nearExp ? opts.filter(o => o.details?.expiration_date === nearExp) : opts;
          const byDist = (type) => pool
            .filter(o => o.details?.contract_type === type && ivOf(o) > 0)
            .sort((a, b) => Math.abs(a.details.strike_price - price) - Math.abs(b.details.strike_price - price));
          const atmCall = byDist('call')[0];
          const atmPut = byDist('put')[0];
          if (atmCall) atmIv = Math.round(ivOf(atmCall) * 10000) / 100; // as %

          // ★★ [2026-09-04] IV 스큐의 «정의»가 정본과 달랐다.
          //   정본(alphaEngine.computeIVSkew)은 **비율** — ATM 대역(±3%) 평균
          //   풋IV ÷ 콜IV (예 1.12). 여기서는 **차이(퍼센트포인트)**를 저장했다.
          //   같은 필드에 두 정의가 들어가니 화면의 정상범위 필터(≤2.0)에 걸려
          //   전부 «—» 가 됐다(실측 SERV −103.88 · PL 60.97 · SMCI −14.2).
          //   → 정본과 **똑같이** 계산한다. 한 필드는 한 정의여야 한다.
          const band = price * 0.03;
          const cIv = [], pIv = [];
          for (const o of pool) {
            const st = o.details?.strike_price; const v = ivOf(o);
            if (!st || !(v > 0) || Math.abs(st - price) > band) continue;
            if (o.details?.contract_type === 'call') cIv.push(v); else pIv.push(v);
          }
          if (cIv.length && pIv.length) {
            const ac = cIv.reduce((a, b) => a + b, 0) / cIv.length;
            const ap = pIv.reduce((a, b) => a + b, 0) / pIv.length;
            if (ac > 0) ivSkew = Math.round((ap / ac) * 100) / 100;
          }

          // ====== 예상 변동폭 (ATM 스트래들) ======
          // ★ [2026-09-04] 인텔의 IMP MOVE 타일이 70종목 중 **28개만** 채워졌다(40%).
          //   그 값은 웹의 analysisCache 만 갖고 있었고, 거기 없는 종목은 «—» 였다.
          //   여기엔 체인이 이미 있으므로 **정본과 같은 방식**으로 계산해 저장한다:
          //     예상 변동폭 = (ATM 콜 + ATM 풋) / 현재가
          //   ⚠️ IV × √(일수/365) 로 «환산»하면 정본과 다른 값이 되어 같은 칸에
          //     두 정의가 섞인다. 시장이 실제로 매긴 값만 쓴다.
          // ⚠️ getAllOptions 는 **전 만기**를 가져온다. 행사가 거리만 보고 ATM 을 고르면
          //   먼 만기(LEAP)가 뽑혀 스트래들이 비싸지고 값이 부풀어 오른다
          //   (실측: ASML 16.1% · SNOW 17.4% — 주간 예상 변동폭일 수 없는 값).
          //   예상 변동폭은 «가장 가까운 만기»의 값이어야 한다. 그 만기로 좁힌다.
          // 가격 출처 — 체결이 없으면 호가 중간값을 쓴다. 근월 계약은 장 초반에
          // 체결이 없는 일이 흔해서, last_trade 만 보면 값이 통째로 빈다(SPY 실측).
          const px = (o) => {
            const t = Number(o?.last_trade?.price ?? o?.day?.close ?? o?.close ?? 0);
            if (t > 0) return t;
            const b = Number(o?.last_quote?.bid ?? 0), a = Number(o?.last_quote?.ask ?? 0);
            return b > 0 && a > 0 ? (b + a) / 2 : 0;
          };
          const today = new Date().toISOString().slice(0, 10);
          // 가까운 만기부터 차례로 본다 — 첫 만기에 값이 없으면 다음 만기로 넘어간다.
          const exps = [...new Set(opts.map(o => o.details?.expiration_date).filter(e => e && e >= today))].sort();
          for (const exp of exps.slice(0, 4)) {
            const front = opts.filter(o => o.details?.expiration_date === exp);
            const near = (type) => front
              .filter(o => o.details?.contract_type === type && px(o) > 0)
              .sort((a, b) => Math.abs(a.details.strike_price - price) - Math.abs(b.details.strike_price - price))[0];
            const fc = near('call'), fp = near('put');
            if (!fc || !fp || !(price > 0)) continue;
            const im = ((px(fc) + px(fp)) / price) * 100;
            // 체인 오염 방어 — 근월 스트래들이 주가의 30% 일 수는 없다
            if (im > 0 && im < 30) { impliedMovePct = Math.round(im * 10) / 10; break; }
          }
        } catch {}

        // ====== Squeeze Score ======
        // ====== IV30 — 30일 고정 만기 ATM IV  [2026-10-04] ======
        //   IV 랭크의 «만기 점프»(금요일 만기 뒤 다음 주 만기 IV 가 창의 최솟값 → 0%)를 없앤다. atmIv(가장 가까운 만기)는
        //   다른 소비처(스퀴즈·랭킹)를 위해 그대로 둔다. 이 단계에선 Intrinio 를 더 부르지 않는다(캐시 없으면 실행 끝 보강).
        let iv30r = null;
        try {
          iv30r = __iv30.planIv30(opts, price, null);
          if (iv30r.need === 'refresh') iv30r = __iv30.planIv30(opts, price, await redisGet(IV30_CACHE_PREFIX + ticker));
        } catch (e) { iv30r = { iv30: null, reason: 'ERR ' + String(e && e.message || e).slice(0, 40) }; }
        if (iv30r && iv30r.iv30 != null) iv30Stat[iv30r.src === 'cache' ? 'cache' : 'chain']++;
        else if (!(iv30r && iv30r.need === 'refresh')) iv30Stat.miss.push(ticker + ':' + (iv30r && iv30r.reason));

        let squeezeScore = 0;
        // Factor 1: Gamma regime (negative gamma = higher squeeze risk)
        if (gr === 'NEGATIVE') squeezeScore += 35;
        else if (gr === 'NEUTRAL') squeezeScore += 15;
        // Factor 2: PCR (high = more puts = squeeze risk)
        if (pcr > 1.5) squeezeScore += 25;
        else if (pcr > 1.0) squeezeScore += 15;
        else if (pcr > 0.7) squeezeScore += 5;
        // Factor 3: Proximity to the wall midpoint (not a gamma crossing)
        if (fl && price) {
          const distPct = Math.abs(price - fl) / price * 100;
          if (distPct < 1) squeezeScore += 20;
          else if (distPct < 3) squeezeScore += 10;
        }
        // Factor 4: High IV = elevated squeeze risk
        if (atmIv && atmIv > 80) squeezeScore += 20;
        else if (atmIv && atmIv > 50) squeezeScore += 10;
        squeezeScore = Math.min(100, squeezeScore);

        // ====== V8: DEX (Net Delta Exposure) ======
        // Σ(call_delta × call_OI × 100) - Σ(put_delta × put_OI × 100)
        let dexVal = 0;
        for (const o of opts) {
          const delta = o.greeks?.delta || 0;
          const oi = o.open_interest || 0;
          const ct = o.details?.contract_type;
          if (ct === 'call') dexVal += delta * oi * 100;
          else if (ct === 'put') dexVal += delta * oi * 100; // put delta is negative
        }
        dexVal = Math.round(dexVal);

        // ====== V8: Whale Score ======
        // Count concentrated OI at ATM ±10% strikes (top 5% threshold)
        const atmRange = price * 0.10;
        const atmLow = price - atmRange, atmHigh = price + atmRange;
        const oiValues = opts
          .filter(o => (o.open_interest || 0) > 0 && o.details?.strike_price >= atmLow && o.details?.strike_price <= atmHigh)
          .map(o => o.open_interest);
        let whaleVal = 0;
        if (oiValues.length > 0) {
          oiValues.sort((a, b) => a - b);
          const p95Idx = Math.floor(oiValues.length * 0.95);
          const threshold = oiValues[p95Idx] || oiValues[oiValues.length - 1];
          // Count how many ATM contracts exceed the 95th percentile
          const whaleContracts = oiValues.filter(v => v >= threshold).length;
          // Normalize: 0-5 whales=low, 5-15=medium, 15+=high
          // Score range: -25 to +25 (positive = call whale dominance, negative = put)
          let callWhaleOI = 0, putWhaleOI = 0;
          for (const o of opts) {
            const s = o.details?.strike_price;
            const oi = o.open_interest || 0;
            if (!s || oi < threshold || s < atmLow || s > atmHigh) continue;
            if (o.details.contract_type === 'call') callWhaleOI += oi;
            else putWhaleOI += oi;
          }
          const whaleTotal = callWhaleOI + putWhaleOI;
          if (whaleTotal > 0) {
            whaleVal = Math.round(((callWhaleOI - putWhaleOI) / whaleTotal) * 25);
          }
        }

        // ====== V8: Smart Money Score ======
        // Factor 1: Unusual volume/OI ratio (high volume vs low OI = unusual activity)
        // Factor 2: IV Skew direction
        let smartVal = 0;
        let totalVol = 0, totalOI = 0;
        for (const o of opts) {
          totalVol += o.day?.volume || 0;
          totalOI += o.open_interest || 0;
        }
        const volOiRatio = totalOI > 0 ? totalVol / totalOI : 0;
        // Normal vol/OI ratio is ~0.1-0.3, unusual is >0.5
        if (volOiRatio > 1.0) smartVal += 5;
        else if (volOiRatio > 0.5) smartVal += 3;
        else if (volOiRatio > 0.3) smartVal += 1;
        // IV Skew direction: positive skew (puts more expensive) = bearish smart money
        if (ivSkew !== null) {
          if (ivSkew > 5) smartVal -= 4; // Puts significantly more expensive: bearish
          else if (ivSkew > 2) smartVal -= 2;
          else if (ivSkew < -5) smartVal += 4; // Calls more expensive: bullish
          else if (ivSkew < -2) smartVal += 2;
        }
        smartVal = Math.max(-10, Math.min(10, smartVal));

        // ====== V8: Composite Score ======
        // Weighted combination matching FlowRadar.tsx factor breakdown
        const opi = tCOI - tPOI;
        const opiNorm = tCOI + tPOI > 0 ? (opi / (tCOI + tPOI)) * 25 : 0; // OPI: max ±25
        const squeezeNorm = Math.min(15, squeezeScore * 0.15); // Squeeze: max 15
        const skewNorm = ivSkew ? Math.max(-15, Math.min(15, -ivSkew)) : 0; // IV Skew: max ±15
        const pcrNorm = pcr > 1.3 ? 5 : pcr < 0.7 ? -5 : 0; // P/C: max ±5
        const dexNorm = dexVal > 0 ? Math.min(10, 5) : dexVal < 0 ? Math.max(-10, -5) : 0; // DEX: max ±10
        const compositeVal = Math.round(
          opiNorm + whaleVal + squeezeNorm + skewNorm + smartVal + dexNorm + pcrNorm
        );
        const compositeClamped = Math.max(-100, Math.min(100, compositeVal));

        gexMap[ticker] = { gex, pcr, gammaRegime:gr, atmIv, squeezeScore };
        const gexItem = {ticker,timestamp:ts,gex:Math.round(gex),producer:'harvest_lambda',expiryScope:'ALL',modelVersion:3,signConvention:'CALL_POS_PUT_NEG',flipMethod:'NONE',flipLevel:null,callWall:cw,putFloor:pf,maxPain:mp,price,gammaRegime:gr,totalContracts:opts.length,totalCallOI:tCOI,totalPutOI:tPOI,pcr:Math.round(pcr*100)/100,atmIv:atmIv,ivSkew:ivSkew,impliedMovePct:impliedMovePct,squeezeScore:squeezeScore,optionVolume:tVol};
        const historyDate = optionHistoryDate(opts);
        historyDate.partial = !!opts.partial;
        Object.assign(gexItem, historyDate);
        Object.assign(gexItem, __iv30.rowFields(iv30r));
        if (iv30r && iv30r.need === 'refresh' && iv30r.chainDate) __iv30Pending.push({ ticker, chainDate: iv30r.chainDate, spot: price, item: gexItem });
        await client.send(new PutCommand({ TableName:'signum-gex-history', Item: gexItem }));
        // ⚠️ [2026-09-04] 이 표는 **두 Lambda 가 같이 쓴다**(여기 + signum-flow-history 하베스터).
        //   그런데 여기서는 netPremium 을 안 실었고, 소비처는 «가장 최신 행»을 읽는다.
        //   → 이 Lambda 가 뒤에 쓸 때마다 netPremium 이 사라진 행이 최신이 됐다.
        //   인텔의 NET PREM 이 «—» 였던 이유다. 같은 표에 쓰려면 같은 모양이어야 한다.
        const netPrem = Math.round(callPrem - putPrem);
        await client.send(new PutCommand({ TableName:'signum-flow-history', Item:{ticker,timestamp:ts,...historyDate,premiumBasis:'volume-trade-or-close',compositeScore:compositeClamped,opi:opi,whaleScore:whaleVal,dex:dexVal,ivSkew:ivSkew||0,squeezeProbability:squeezeScore,smartMoneyScore:smartVal,totalCallOI:tCOI,totalPutOI:tPOI,pcr:Math.round(pcr*100)/100,optionVolume:tVol,netPremium:netPrem,callPremium:Math.round(callPrem),putPremium:Math.round(putPrem),totalPremium:Math.round(callPrem+putPrem)}})).catch(()=>{});
        ok++;
      } catch (e) { gexFail.push(ticker + ':' + String(e && e.message || e).slice(0, 40)); }
    }));
  }
  if (gexFail.length) console.log('GEX 실패 ' + gexFail.length + '건: ' + gexFail.slice(0, 12).join(' | '));
  console.log('GEX: '+ok+'/'+GEX_TICKERS.length);
  console.log('IV30: 체인 ' + iv30Stat.chain + ' · 캐시 ' + iv30Stat.cache + ' · 실행 끝 보강 대기 ' + __iv30Pending.length + (iv30Stat.miss.length ? ' · 없음 ' + iv30Stat.miss.length + ': ' + iv30Stat.miss.slice(0, 8).join(' ') : ''));
  return gexMap;
}

// ====== Intrinio 분당 상한 — SMA 단계 분산 [2026-10-04] ======
// 7일 «Intrinio 429» 8,217건이 전부 실행 첫 1분의 SMA 단계(technicals/sma, 실행 30~90초)였다(10/4 실측 — GEX 단계 0건).
//   어댑터 토큰 버킷(분당 1,200)은 «가득 찬 채» 시작해 첫 1분에 최대 2,400회를 허용한다. GEX 856회(0~25초) 직후
//   SMA 1,018회(509종목 × 50·200일)가 10종목(20회)씩 몰려 계정 한도(분당 2,000 — 다른 소비처와 공유)를 넘었다.
// → 이 프로세스의 Intrinio 호출 시각(최근 60초)을 세고, SMA 는 그 합이 SMA_ROLLING_CAP(한도의 65% = 1,300) 아래일 때만
//   보낸다(동시 SMA_CONCURRENCY 종목). 환경변수가 아니라 코드 상수다(환경변수 무변경 원칙). 어댑터는 그대로 둔다.
const INTRINIO_LIMIT_PER_MIN = 2000;
const SMA_ROLLING_CAP = Math.floor(INTRINIO_LIMIT_PER_MIN * 0.65);
const SMA_CONCURRENCY = 6;
const __intrinioHost = (() => { try { return new URL(process.env.INTRINIO_BASE_URL || 'https://api-v2.intrinio.com').host; } catch { return 'intrinio.com'; } })();
const __intrinioTs = [];
let __intrinioPeak = 0;
function intrinioLast60s(now) {
  while (__intrinioTs.length && __intrinioTs[0] <= now - 60000) __intrinioTs.shift();
  return __intrinioTs.length;
}
// 어댑터는 전역 fetch 로 부른다 — 세기만 하고 동작은 그대로 넘긴다
(function countIntrinioCalls() {
  const f = globalThis.fetch;
  if (typeof f !== 'function' || f.__signumCount) return;
  const counted = function (input) {
    try {
      const u = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
      if (String(u).indexOf(__intrinioHost) !== -1) {
        const now = Date.now();
        __intrinioTs.push(now);
        const n = intrinioLast60s(now);
        if (n > __intrinioPeak) __intrinioPeak = n;
      }
    } catch {}
    return f.apply(this, arguments);
  };
  counted.__signumCount = true;
  globalThis.fetch = counted;
})();
/** SMA 호출 n 개를 보내도 최근 60초 합이 상한 아래일 때까지 기다린다 — 기다린 ms 를 돌려준다 */
async function smaGate(n) {
  let waited = 0;
  for (;;) {
    const now = Date.now();
    if (intrinioLast60s(now) + n <= SMA_ROLLING_CAP) return waited;
    const ms = Math.min(1000, Math.max(20, __intrinioTs[0] + 60000 - now + 5));
    await new Promise((r) => setTimeout(r, ms));
    waited += ms;
  }
}

// ====== Step 3: SMA 50/200 for ALL tickers ======
async function harvestSMA(priceMap) {
  console.log('Step 3: SMA 50/200...');
  const today = new Date().toISOString().slice(0,10);
  const tickers = Object.keys(priceMap);
  const items = [];
  const t0 = Date.now();
  let gateWaitMs = 0;
  // [2026-10-04] 10종목(20회)씩 몰아 보내던 것을 «최근 60초 상한 + 동시 SMA_CONCURRENCY 종목»으로 — 위 [Intrinio 분당 상한]
  const one = async (ticker) => {
      try {
        const [s50, s200] = await Promise.all([
          httpsGet('https://api.polygon.io/v1/indicators/sma/'+ticker+'?timespan=day&adjusted=true&window=50&series_type=close&limit=2&apiKey='+POLYGON_KEY, 8000),
          httpsGet('https://api.polygon.io/v1/indicators/sma/'+ticker+'?timespan=day&adjusted=true&window=200&series_type=close&limit=2&apiKey='+POLYGON_KEY, 8000),
        ]);
        const sma50 = s50?.results?.values?.[0]?.value || null;
        const sma200 = s200?.results?.values?.[0]?.value || null;
        const prevSma50 = s50?.results?.values?.[1]?.value || sma50;
        const prevSma200 = s200?.results?.values?.[1]?.value || sma200;
        let cross = 'NONE', crossType = '';
        if (sma50 && sma200) {
          const dist = ((sma50-sma200)/sma200)*100;
          if (sma50 > sma200) { cross = 'GOLDEN'; crossType = prevSma50 <= prevSma200 ? 'NEW' : Math.abs(dist) < 0.5 ? 'TIGHT' : 'EST'; }
          else { cross = 'DEAD'; crossType = prevSma50 >= prevSma200 ? 'NEW' : Math.abs(dist) < 0.5 ? 'TIGHT' : 'EST'; }
        }
        return { ticker, sma50: sma50 ? Math.round(sma50*100)/100 : null, sma200: sma200 ? Math.round(sma200*100)/100 : null, cross, crossType };
      } catch { return { ticker, sma50:null, sma200:null, cross:'NONE', crossType:'' }; }
  };
  const results = new Array(tickers.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= tickers.length) return;
      gateWaitMs += await smaGate(2);
      results[i] = await one(tickers[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SMA_CONCURRENCY, tickers.length) }, worker));
  // 결측 재시도 1회 — 429 같은 일시 실패는 같은 상한 아래에서 한 번 더 부른다(10/2 19:17Z 실측: 429 706회 → SMA 130/483)
  const retry = results.map((r, i) => (r && r.sma50 && r.sma200 ? -1 : i)).filter((i) => i >= 0);
  let retried = 0, recovered = 0;
  if (retry.length && Date.now() - t0 < 180000) {
    let k = 0;
    const rworker = async () => {
      for (;;) {
        const j = k++;
        if (j >= retry.length) return;
        gateWaitMs += await smaGate(2);
        const r = await one(tickers[retry[j]]);
        retried++;
        if (r && r.sma50 && r.sma200) { results[retry[j]] = r; recovered++; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SMA_CONCURRENCY, retry.length) }, rworker));
  }
  for (const r of results) {
    items.push({ ticker:r.ticker, date:today, sma50:r.sma50, sma200:r.sma200, cross:r.cross, crossType:r.crossType, close:priceMap[r.ticker]||0, changePct:0, open:0, high:0, low:0, volume:0, vwap:0, gex:0, pcr:0, alphaScore:0, qualityTier:'SMA' });
  }
  console.log('SMA 분산: 호출 ' + Math.round((Date.now() - t0) / 1000) + '초 · 상한 대기 합 ' + Math.round(gateWaitMs / 1000) + '초 · Intrinio 최근60초 최대 ' + __intrinioPeak + '회(상한 ' + SMA_ROLLING_CAP + ') · 결측 재시도 ' + retried + ' → 복구 ' + recovered);
  // Write SMA data — this overwrites alpha-history with SMA fields added
  // We need to merge with existing price data, so use individual puts
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i+25);
    for (const item of batch) {
      try {
        // Read existing, merge SMA, write back
        const existing = await client.send(new QueryCommand({ TableName:'signum-alpha-history', KeyConditionExpression:'ticker=:tk AND #d=:d', ExpressionAttributeValues:{':tk':item.ticker,':d':item.date}, ExpressionAttributeNames:{'#d':'date'}, Limit:1 }));
        const merged = { ...(existing.Items?.[0]||{}), sma50:item.sma50, sma200:item.sma200, cross:item.cross, crossType:item.crossType };
        await client.send(new PutCommand({ TableName:'signum-alpha-history', Item:merged }));
      } catch {}
    }
  }
  const withSMA = items.filter(i => i.sma50 && i.sma200).length;
  console.log('SMA: '+withSMA+'/'+items.length+' with both SMA50+200');
  return withSMA;
}

// ====== Step 4: Analyst + Earnings + Fundamentals (daily) ======
async function harvestDetails() {
  if (!FINNHUB_KEY) { console.log('SKIP details: no Finnhub key'); return { analyst:0, earnings:0 }; }
  console.log('Step 4: Details (Analyst+Earnings+Fund+Related) for '+UNIVERSE.length+' tickers...');
  const today = new Date().toISOString().slice(0,10);
  let analystOk = 0, earningsOk = 0;
  
  // Rate limit: Finnhub free = 60/min. Process 2 at a time with 2.5s delay
  for (let i = 0; i < UNIVERSE.length; i += 2) {
    const batch = UNIVERSE.slice(i, i+2);
    await Promise.all(batch.map(async (ticker) => {
      try {
        // Analyst recommendations
        const recs = await httpsGet('https://finnhub.io/api/v1/stock/recommendation?symbol='+ticker+'&token='+FINNHUB_KEY, 8000);
        if (Array.isArray(recs) && recs.length > 0) {
          const latest = recs[0];
          const total = (latest.strongBuy||0)+(latest.buy||0)+(latest.hold||0)+(latest.sell||0)+(latest.strongSell||0);
          const bullishPct = total > 0 ? Math.round(((latest.strongBuy||0)+(latest.buy||0))/total*100) : 0;
          let consensus = 'N/A';
          if (total > 0) {
            const ws = ((latest.strongBuy||0)*5+(latest.buy||0)*4+(latest.hold||0)*3+(latest.sell||0)*2+(latest.strongSell||0))/total;
            consensus = ws>=4.3?'STRONG BUY':ws>=3.5?'BUY':ws>=2.5?'HOLD':ws>=1.7?'SELL':'STRONG SELL';
          }
          await client.send(new PutCommand({ TableName:'signum-pattern-db', Item:{ pattern:'ANALYST:'+ticker, timestamp:Date.now(), consensus, totalAnalysts:total, bullishPct, breakdown:latest, period:latest.period||null }}));
          analystOk++;
        }
      } catch {}
      try {
        // Earnings calendar
        const from = today;
        const toDate = new Date(Date.now()+180*86400000).toISOString().slice(0,10);
        const eData = await httpsGet('https://finnhub.io/api/v1/calendar/earnings?symbol='+ticker+'&from='+from+'&to='+toDate+'&token='+FINNHUB_KEY, 8000);
        const events = eData?.earningsCalendar || [];
        if (events.length > 0) {
          const next = events.sort((a,b) => new Date(a.date).getTime()-new Date(b.date).getTime())[0];
          const daysUntil = Math.ceil((new Date(next.date).getTime()-new Date(today).getTime())/(86400000));
          await client.send(new PutCommand({ TableName:'signum-pattern-db', Item:{ pattern:'EARNINGS:'+ticker, timestamp:Date.now(), nextDate:next.date, daysUntil, epsEstimate:next.epsEstimate||null, quarter:next.quarter||null, year:next.year||null, hour:next.hour||null }}));
          earningsOk++;
        }
      } catch {}
    }));
    // Rate limit pause (Finnhub: 60/min → ~1 req/sec)
    if (i % 10 === 0 && i > 0) await new Promise(r => setTimeout(r, 2500));
  }
  
  // Fundamentals from Polygon (company details — rarely changes)
  let fundOk = 0;
  for (let i = 0; i < UNIVERSE.length; i += 5) {
    const batch = UNIVERSE.slice(i, i+5);
    await Promise.all(batch.map(async (ticker) => {
      try {
        const data = await httpsGet('https://api.polygon.io/v3/reference/tickers/'+ticker+'?apiKey='+POLYGON_KEY, 5000);
        const r = data?.results;
        if (r) {
          await client.send(new PutCommand({ TableName:'signum-pattern-db', Item:{ pattern:'FUND:'+ticker, timestamp:Date.now(), name:r.name||ticker, marketCap:r.market_cap||null, shareCount:r.share_class_shares_outstanding||null, description:r.description?.slice(0,500)||null, sector:r.sic_description||null, exchange:r.primary_exchange||null, locale:r.locale||null }}));
          fundOk++;
        }
      } catch {}
    }));
  }
  
  // Related tickers from Polygon
  let relOk = 0;
  for (let i = 0; i < UNIVERSE.length; i += 5) {
    const batch = UNIVERSE.slice(i, i+5);
    await Promise.all(batch.map(async (ticker) => {
      try {
        const data = await httpsGet('https://api.polygon.io/v1/related-companies/'+ticker+'?apiKey='+POLYGON_KEY, 5000);
        const rels = data?.results || [];
        if (rels.length > 0) {
          await client.send(new PutCommand({ TableName:'signum-pattern-db', Item:{ pattern:'RELATED:'+ticker, timestamp:Date.now(), tickers: rels.slice(0,10).map(r => r.ticker) }}));
          relOk++;
        }
      } catch {}
    }));
  }
  
  console.log('Details: analyst='+analystOk+' earnings='+earningsOk+' fund='+fundOk+' related='+relOk);
  return { analyst:analystOk, earnings:earningsOk, fundamentals:fundOk, related:relOk };
}

// ====== Step 5: Backtesting Data Pipeline (V9) ======
// Context Score는 Vercel V5.0 SSR 엔진이 독점 기록.
// Lambda는 공식 종가(close)만 기록 + 3일 전 record에 close_3d backfill.
// 이를 통해 매일 자동으로 백테스팅 데이터가 축적됨.
async function recordCloseAndBackfill(priceMap) {
  console.log('[V9] Recording close prices + 3-day backfill...');
  const today = new Date().toISOString().slice(0,10);
  
  // Calculate trading date 3 days ago (skip weekends)
  const getTrading3dAgo = () => {
    const d = new Date();
    let tradingDays = 0;
    while (tradingDays < 3) {
      d.setDate(d.getDate() - 1);
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) tradingDays++;
    }
    return d.toISOString().slice(0,10);
  };
  const date3dAgo = getTrading3dAgo();
  
  let closeRecorded = 0, backfilled = 0, errors = 0;
  const tickers = Object.keys(priceMap);
  
  // Process in batches of 25 to avoid throttling
  for (let i = 0; i < tickers.length; i += 25) {
    const batch = tickers.slice(i, i + 25);
    await Promise.all(batch.map(async (ticker) => {
      const closePrice = priceMap[ticker];
      if (!closePrice || closePrice <= 0) return;
      
      try {
        // Step A: Record today's close price into alpha-history
        // Uses conditional update to NOT overwrite if Vercel SSR already wrote score data
        const existing = await client.send(new QueryCommand({
          TableName: 'signum-alpha-history',
          KeyConditionExpression: 'ticker=:tk AND #d=:d',
          ExpressionAttributeValues: { ':tk': ticker, ':d': today },
          ExpressionAttributeNames: { '#d': 'date' },
          Limit: 1
        }));
        
        if (existing.Items && existing.Items.length > 0) {
          // Record exists (SSR or SMA wrote it) — merge close price
          const merged = { ...existing.Items[0], close: closePrice };
          await client.send(new PutCommand({ TableName: 'signum-alpha-history', Item: merged }));
        } else {
          // No record yet — create minimal close-only record
          await client.send(new PutCommand({ TableName: 'signum-alpha-history', Item: {
            ticker, date: today, close: closePrice, qualityTier: 'CLOSE_SNAPSHOT'
          }}));
        }
        closeRecorded++;
      } catch { errors++; }
      
      try {
        // Step B: Backfill 3-day-ago record with today's close as close_3d
        const old = await client.send(new QueryCommand({
          TableName: 'signum-alpha-history',
          KeyConditionExpression: 'ticker=:tk AND #d=:d',
          ExpressionAttributeValues: { ':tk': ticker, ':d': date3dAgo },
          ExpressionAttributeNames: { '#d': 'date' },
          Limit: 1
        }));
        
        if (old.Items && old.Items.length > 0 && !old.Items[0].close_3d) {
          const rec = old.Items[0];
          const oldClose = rec.close;
          if (oldClose && oldClose > 0) {
            const return3d = Math.round(((closePrice - oldClose) / oldClose) * 10000) / 100;
            const merged = { ...rec, close_3d: closePrice, return_3d: return3d };
            await client.send(new PutCommand({ TableName: 'signum-alpha-history', Item: merged }));
            backfilled++;
          }
        }
      } catch { /* backfill is best-effort */ }
    }));
  }
  
  console.log('[V9] Close recorded: ' + closeRecorded + ', Backfilled: ' + backfilled + ' (3d ago: ' + date3dAgo + '), Errors: ' + errors);
  return { closeRecorded, backfilled, date3dAgo, errors };
}
// ====== Redis Cache Warming Orchestrator ======
// Triggers Vercel /api/cron/warm-command for all 30 batches (300 tickers)
// This ensures all universe tickers have complete unified data in Redis (0ms access)
const VERCEL_URL = process.env.VERCEL_URL || 'https://signumhq.com';
const TOTAL_BATCHES = 50; // 500 tickers / 10 per batch

async function warmRedisCache() {
  console.log('[CacheWarm] Starting full Redis cache warming — ' + TOTAL_BATCHES + ' batches...');
  const start = Date.now();
  const CONCURRENCY = 3; // 3 concurrent Vercel function invocations
  let success = 0, fail = 0;

  for (let i = 0; i < TOTAL_BATCHES; i += CONCURRENCY) {
    const batchPromises = [];
    for (let j = 0; j < CONCURRENCY && (i + j) < TOTAL_BATCHES; j++) {
      const batchNum = i + j;
      const url = VERCEL_URL + '/api/cron/warm-command?batch=' + batchNum;
      batchPromises.push(
        httpsGet(url.replace('http://', 'https://'), 55000)
          .then(r => { success++; return r; })
          .catch(e => { fail++; console.warn('[CacheWarm] Batch ' + batchNum + ' failed: ' + e.message); })
      );
    }
    await Promise.all(batchPromises);
    // Small delay between batch groups to avoid overwhelming
    if (i + CONCURRENCY < TOTAL_BATCHES) {
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  const duration = Math.round((Date.now() - start) / 1000);
  console.log('[CacheWarm] Done: ' + success + ' ok, ' + fail + ' fail in ' + duration + 's');
  return { success, fail, duration };
}

// ====== Flow Cache Warming — DIRECT Polygon→Redis (No Vercel) ======
// Lambda directly fetches options chain from Polygon and writes to Redis
// Eliminates Vercel 60s timeout bottleneck entirely
// [2026-09-27] flow:ticker:lite:{ticker} 쓰기는 없앴다(8/31 부터 읽는 곳 없음). 지금 이 단계가 남기는 것은
//   옵션 자금 이력(DynamoDB signum-flow-history)과 이어받기 커서(flow:warm:cursor)다.

async function warmFlowCache(snapshotMap, lambdaContext) {
  const redis = getRedis();
  if (!redis) {
    console.log('[FlowWarm] SKIP: Redis not configured');
    return { success: 0, fail: 0, duration: 0 };
  }

  const start = Date.now();
  const CONCURRENCY = 5;
  const CACHE_TTL = 900; // 15 minutes

  // ══════════════════════════════════════════════════════════════════
  // [2026-08-31] 커서 + 데드라인 — CloudWatch `signum-harvest-slow` 대응
  //
  // 증상: 매 실행이 Duration 900000ms(=타임아웃)로 강제 종료. 실측 로그상
  //   350~450/506 에서 죽었다. 스케줄이 rate(15 minutes) 로 **타임아웃과 같아서**
  //   죽기 전에 다음 실행이 시작됐고, 3~4개가 겹쳐 돌며 같은 벤더 API 를 때려
  //   서로를 더 느리게 만드는 악순환이 있었다.
  //
  // 원인: 506종목 × 동시 5 × (만기목록 1 + 체인 여러 개) 가 900초에 안 들어간다.
  //   실측 종목당 약 1.8초 → 506종목 ≈ 911초. **간발의 차로 초과**한다.
  //   게다가 항상 0번부터 시작하므로 **뒤쪽 약 150종목은 영원히 안 데워졌다**
  //   (그 종목들만 앱에서 MAX PAIN·GAMMA FLIP 이 늦게 뜨는 원인).
  //
  // 해결: ①데드라인 전에 «스스로» 깨끗이 멈춘다(타임아웃 없음 → 겹침 없음)
  //       ②멈춘 자리를 Redis 커서에 남겨 다음 실행이 이어받는다
  //         → 커버리지가 «회전»하므로 늘 같은 종목만 차갑게 남지 않는다
  //   동시 실행 수는 올리지 않는다 — 벤더 레이트리밋이 더 큰 위험이다.
  // ══════════════════════════════════════════════════════════════════
  // ⚠️ [2026-08-31 2차] 처음엔 «FlowWarm 자기 시작 시점»부터 11분으로 쟀는데,
  //    강제 실행 실측에서 앞 단계(GEX·SMA·Details)가 **9분 15초**를 먹어
  //    FlowWarm 이 5분 만에 타임아웃으로 죽었다. 정규장(13:30~21:00 UTC)에도
  //    같은 단계들이 도니 같은 일이 난다.
  //    → 기준을 **Lambda 에 남은 시간**으로 바꾼다. 앞 단계가 얼마를 쓰든 안전하다.
  const SAFETY_MS = Number(process.env.FLOWWARM_SAFETY_MS || 120000); // 마무리·커서 저장 여유 2분
  const hasRemaining = lambdaContext && typeof lambdaContext.getRemainingTimeInMillis === 'function';
  const outOfTime = () => hasRemaining
    ? lambdaContext.getRemainingTimeInMillis() < SAFETY_MS
    : (Date.now() - start) > 660000;   // context 가 없으면(로컬 테스트) 예전 기준
  const CURSOR_KEY = 'flow:warm:cursor';
  let startIdx = 0;
  const rawCursor = await redisGet(CURSOR_KEY);
  const parsedCursor = Number(rawCursor);
  if (Number.isFinite(parsedCursor) && parsedCursor >= 0 && parsedCursor < UNIVERSE.length) {
    startIdx = Math.floor(parsedCursor);
  }
  // 커서에서 시작해 한 바퀴 도는 순서를 만든다
  const ORDER = [];
  for (let k = 0; k < UNIVERSE.length; k++) ORDER.push(UNIVERSE[(startIdx + k) % UNIVERSE.length]);

  console.log('[FlowWarm] Starting — ' + UNIVERSE.length + ' tickers from cursor ' + startIdx
    + ' (remaining ' + (hasRemaining ? Math.round(lambdaContext.getRemainingTimeInMillis() / 1000) + 's' : 'n/a')
    + ', safety ' + Math.round(SAFETY_MS / 1000) + 's)');
  let success = 0, fail = 0;
  let processed = 0, stoppedEarly = false;

  // ====== PRE-CALCULATE weekly expiry ONCE (not per-ticker) ======
  // Use ET timezone for market-accurate date
  const now = new Date();
  const etStr = now.toLocaleString('en-US', { timeZone: 'America/New_York' });
  const etNow = new Date(etStr);
  const etDay = etNow.getDay();
  const etHour = etNow.getHours();

  let daysToFri = (5 - etDay + 7) % 7;
  if (daysToFri === 0 && etHour >= 16) daysToFri = 7;

  const pad = (n) => String(n).padStart(2, '0');
  const calcDate = (addDays) => {
    const d = new Date(etNow.getFullYear(), etNow.getMonth(), etNow.getDate() + addDays);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  };

  // Determine correct weekly expiry using SPY as pilot (most liquid, always has options)
  const candidates = [
    calcDate(daysToFri),       // Friday
    calcDate(daysToFri - 1),   // Thursday (Good Friday etc.)
    calcDate(daysToFri - 2),   // Wednesday (rare)
  ];

  let globalWeeklyExpiry = null;
  for (const candidate of candidates) {
    const pilotUrl = 'https://api.polygon.io/v3/snapshot/options/SPY?limit=5&expiration_date=' + candidate + '&apiKey=' + POLYGON_KEY;
    const pilotRes = await httpsGet(pilotUrl, 8000).catch(() => null);
    if (pilotRes?.results?.length > 0) {
      globalWeeklyExpiry = candidate;
      break;
    }
  }
  if (!globalWeeklyExpiry) globalWeeklyExpiry = candidates[0]; // ultimate fallback
  console.log('[FlowWarm] Weekly expiry determined: ' + globalWeeklyExpiry + ' (candidates: ' + candidates.join(', ') + ')');
  const todayStr = now.toISOString().slice(0, 10);

  for (let i = 0; i < ORDER.length; i += CONCURRENCY) {
    // 데드라인을 넘기 전에 스스로 멈춘다. 타임아웃으로 죽으면 커서도 못 남긴다.
    if (outOfTime()) { stoppedEarly = true; break; }
    const batch = ORDER.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async (ticker) => {
      try {
        const snap = snapshotMap[ticker];
        const price = snap?.price || 0;
        if (price <= 0) { fail++; return; }


        // Use pre-calculated globalWeeklyExpiry (determined via SPY pilot)
        let weeklyExpiry = globalWeeklyExpiry;
        let results = [];
        let probeResults = [];

        // Fetch probe for allExpiryChain (all expirations, for OI mode)
        const probeUrl = 'https://api.polygon.io/v3/snapshot/options/' + ticker
          + '?limit=250&expiration_date.gte=' + todayStr
          + '&sort=expiration_date&order=asc&apiKey=' + POLYGON_KEY;
        const probeRes = await httpsGet(probeUrl, 12000).catch(() => null);
        probeResults = probeRes?.results || [];

        // Fetch exact weekly chain using globalWeeklyExpiry
        const exactUrl = 'https://api.polygon.io/v3/snapshot/options/' + ticker
          + '?limit=250&expiration_date=' + weeklyExpiry + '&apiKey=' + POLYGON_KEY;
        const exactRes = await httpsGet(exactUrl, 12000).catch(() => null);
        results = exactRes?.results || [];
        let resultsPartial = !!exactRes?.partial || !!exactRes?.next_url;

        // Fallback: if no results for globalWeeklyExpiry, use first expiration from probe
        if (results.length === 0 && probeResults.length > 0) {
          const expirations = [...new Set(probeResults.map(c => c.details?.expiration_date).filter(Boolean))].sort();
          if (expirations.length > 0) {
            weeklyExpiry = expirations[0];
            results = probeResults.filter(c => c.details?.expiration_date === weeklyExpiry);
            resultsPartial = !!probeRes?.partial || !!probeRes?.next_url;
          }
        }

        if (results.length === 0) { fail++; return; }

        const allExpirations = [...new Set(probeResults.map(c => c.details?.expiration_date).filter(Boolean))].sort();

        // Calculate flow metrics (matching centralDataHub._fetchOptionsChain format)
        let callPremium = 0, putPremium = 0, totalGamma = 0, contractsProcessed = 0;
        let hasLiveVolume = false;

        for (const c of results) {
          const gamma = c.greeks?.gamma || 0;
          const oi = c.open_interest || 0;
          const cType = c.details?.contract_type;
          if (cType === 'call') totalGamma += (gamma * oi * 100);
          else if (cType === 'put') totalGamma -= (gamma * oi * 100);

          const vol = c.day?.volume || 0;
          const priceUsed = c.day?.close || c.details?.close_price || 0;
          if (vol > 0 && priceUsed > 0) {
            hasLiveVolume = true;
            const premium = vol * priceUsed * 100;
            if (cType === 'call') callPremium += premium;
            else if (cType === 'put') putPremium += premium;
            contractsProcessed++;
          }
        }

        // Fallback: if no live volume, use OI * prev close
        if (!hasLiveVolume && results.length > 0) {
          callPremium = 0; putPremium = 0; contractsProcessed = 0;
          for (const c of results) {
            const oi = c.open_interest || 0;
            const priceUsed = c.day?.previous_close || c.details?.prev_close || 0;
            const cType = c.details?.contract_type;
            if (!oi || !priceUsed) continue;
            const val = oi * priceUsed * 100;
            if (cType === 'call') callPremium += val;
            else if (cType === 'put') putPremium += val;
            contractsProcessed++;
          }
        }

        // Calc MaxPain, CallWall, PutFloor, PinZone
        let maxCOI = 0, maxPOI = 0, callWall = null, putFloor = null;
        const strikeOI = {};
        for (const c of results) {
          const s = c.details?.strike_price; if (!s) continue;
          const oi = c.open_interest || 0;
          if (c.details.contract_type === 'call' && oi > maxCOI) { maxCOI = oi; callWall = s; }
          if (c.details.contract_type === 'put' && oi > maxPOI) { maxPOI = oi; putFloor = s; }
          strikeOI[s] = (strikeOI[s] || 0) + oi;
        }
        let pinZone = null, maxTotalOI = 0;
        for (const [s, oi] of Object.entries(strikeOI)) {
          if (oi > maxTotalOI) { maxTotalOI = oi; pinZone = parseFloat(s); }
        }

        // MaxPain calculation
        const strikes = Object.keys(strikeOI).map(Number).sort((a, b) => a - b);
        let maxPain = null, minPain = Infinity;
        for (const pp of strikes) {
          let pain = 0;
          for (const c of results) {
            const K = c.details?.strike_price; if (!K) continue;
            const oi = c.open_interest || 0;
            if (c.details.contract_type === 'call' && pp > K) pain += (pp - K) * oi;
            else if (c.details.contract_type === 'put' && pp < K) pain += (K - pp) * oi;
          }
          if (pain < minPain) { minPain = pain; maxPain = pp; }
        }

        // Slim chain (matching slimOptionChain format from live/ticker)
        const rawChain = results.map(opt => ({
          details: {
            strike_price: opt.details?.strike_price,
            contract_type: opt.details?.contract_type,
            expiration_date: opt.details?.expiration_date,
          },
          open_interest: opt.open_interest,
          greeks: { delta: opt.greeks?.delta, gamma: opt.greeks?.gamma, implied_volatility: opt.greeks?.implied_volatility },
          day: { volume: opt.day?.volume, close: opt.day?.close, open_interest: opt.day?.open_interest },
          implied_volatility: opt.implied_volatility,
          ...(opt.last_quote?.midpoint !== undefined ? { last_quote: { midpoint: opt.last_quote.midpoint } } : {}),
        }));
        const allExpiryChain = probeResults.map(opt => ({
          details: { strike_price: opt.details?.strike_price, contract_type: opt.details?.contract_type, expiration_date: opt.details?.expiration_date },
          open_interest: opt.open_interest,
          greeks: { delta: opt.greeks?.delta, gamma: opt.greeks?.gamma },
          day: { volume: opt.day?.volume },
        }));

        const dataSource = hasLiveVolume ? 'LIVE' : contractsProcessed > 0 ? 'CALCULATED' : 'NONE';

        // [2026-09-27] flow:ticker:lite:{ticker} 쓰기를 뺐다.
        //   live/ticker 는 2026-08-31(6096e6d29 → b1e472adc)부터 flow:ticker:lite:v3:{ticker} 를 읽는다.
        //   그 뒤로 이 키는 아무도 읽지 않는데 Upstash 에만 하루 약 3.27만 SETEX·4.8GB 를 썼다
        //   (9/26 Monitor 전수 481키/회 × CloudWatch 68회/일 실측). 아래 옵션 «자금» 이력(DynamoDB)은 그대로다.

        // ── 옵션 «자금» 이력 ────────────────────────────────────────────
        // [2026-09-01] 프리미엄은 여기서 매번 계산되는데 «저장»이 없었다.
        // 그래서 「이 종목의 평소 옵션 자금 대비 오늘은 몇 배인가」를 물을 수
        // 없었다 — 절대 순위(프리미엄 TOP)는 시가총액을 따라가서 매일 같은
        // 이름만 나오고, 정보가 되는 건 «그 종목 자신의 평소 대비 이탈»이다.
        // 지금부터 쌓아야 몇 주 뒤에 랭킹을 만들 수 있다.
        //
        // 없는 값은 «0» 이 아니라 «넣지 않는다» — 0 을 쓰면 실제로 0 인 것과
        // 구분되지 않고, 그게 죽은 데이터가 살아 있는 척하는 경로다.
        try {
          const _tp = Math.round(callPremium + putPremium);
          // ⚠️ OI 를 같이 넣어야 한다. 랭킹은 «그날 총 OI 가 가장 큰 스냅샷»을
          //    대표로 고르는데(실행마다 다른 만기가 걸려 OI 가 20배 널뛰기 때문),
          //    OI 가 없는 행은 대표가 될 수 없어 프리미엄이 영원히 랭킹에 못 든다.
          let _cOI = 0, _pOI = 0, _vol = 0;
          for (const c of results) {
            const oi = c.open_interest || 0;
            _vol += c.day?.volume || 0;
            if (c.details?.contract_type === 'call') _cOI += oi;
            else if (c.details?.contract_type === 'put') _pOI += oi;
          }
          if (_tp > 0) {
            await client.send(new PutCommand({ TableName: 'signum-flow-history', Item: {
              ticker, timestamp: Date.now(),
              ...optionHistoryDate(results),
              premiumBasis: hasLiveVolume ? 'volume-close' : 'oi-prev-close',
              partial: resultsPartial,
              totalCallOI: _cOI, totalPutOI: _pOI, optionVolume: _vol,
              ...(_cOI > 0 ? { pcr: Math.round((_pOI / _cOI) * 100) / 100 } : {}),
              callPremium: Math.round(callPremium),
              putPremium: Math.round(putPremium),
              totalPremium: _tp,
              netPremium: Math.round(callPremium - putPremium),
              ...(maxPain ? { maxPain } : {}),
              ...(callWall ? { callWall } : {}),
              ...(putFloor ? { putFloor } : {}),
              src: 'flowwarm',      // 프리미엄이 들어 있는 행을 골라내는 표식
            }})).catch(() => {});
          }
        } catch {}
        success++;
      } catch (e) {
        fail++;
        if (fail <= 5) console.warn('[FlowWarm] ' + ticker + ' failed: ' + e.message);
      }
    }));

    processed += batch.length;

    // Small delay between batches to respect Polygon rate limits
    if (i + CONCURRENCY < ORDER.length) {
      await new Promise(r => setTimeout(r, 500));
    }

    // Progress log every 50 tickers
    if (processed % 50 === 0) {
      console.log('[FlowWarm] Progress: ' + processed + '/' + ORDER.length + ' (' + success + ' ok, ' + fail + ' fail)');
    }
  }

  // 다음 실행이 이어받을 자리. 한 바퀴를 다 돌았으면 0 으로 되돌린다.
  const nextCursor = processed >= UNIVERSE.length ? 0 : (startIdx + processed) % UNIVERSE.length;
  await redisSet(CURSOR_KEY, String(nextCursor), 86400);

  const duration = Math.round((Date.now() - start) / 1000);
  console.log('[FlowWarm] Done: ' + success + ' ok, ' + fail + ' fail, '
    + processed + '/' + UNIVERSE.length + ' in ' + duration + 's'
    + (stoppedEarly ? ' (deadline, next cursor ' + nextCursor + ')' : ' (full pass)'));
  return { success, fail, duration, processed, startIdx, nextCursor, stoppedEarly };
}

// ====== V8: GICS Sector Mapping ======
const SECTOR_MAP = {
  'Technology':['AAPL','MSFT','GOOGL','META','NVDA','AMD','AVGO','ASML','TSM','MU','MRVL','INTC','CRM','NOW','ORCL','ADBE','SNPS','CDNS','ANET','DELL','QCOM','TXN','KLAC','LRCX','AMAT','ARM','SMCI','PLTR','CRWD','PANW','FTNT','ZS','NET','OKTA','DDOG','SNOW','WDAY','TEAM','HUBS','MDB','PATH','TWLO','SHOP','COIN','MSTR','MARA','RIOT','SQ','IONQ'],
  'Healthcare':['LLY','NVO','UNH','JNJ','MRK','ABT','ABBV','AMGN','GILD','VRTX','REGN','ISRG','BSX','DHR','SYK','DXCM','BIIB','MRNA','VKTX','MDT','HCA','ILMN','IDXX'],
  'Financials':['JPM','BAC','GS','WFC','MS','V','MA','BLK','SCHW','AXP','C','BK','MCO','ICE','CME','COF','MET','AIG','ALL','PNC','USB','TFC','SOFI','AFRM','HOOD','UPST'],
  'Consumer':['AMZN','TSLA','HD','COST','WMT','MCD','NKE','SBUX','LOW','TJX','BKNG','DIS','NFLX','ABNB','CMG','LULU','ROST','DPZ','LVS','MGM','DKNG','DASH','UBER','LYFT'],
  'Energy':['XOM','CVX','COP','EOG','SLB','DVN','OXY','HAL','MPC','VLO','PSX','FSLR','ENPH','CEG','VST','GEV','CCJ','SMR','NEE','DUK','SO','AEP','D','PCG'],
  'Industrials':['BA','CAT','GE','HON','RTX','LMT','DE','GD','NOC','ETN','EMR','ITW','IR','FDX','UPS','LDOS','KTOS','AXON','PWR','CARR','OTIS'],
  'Materials':['LIN','APD','SHW','ECL','FCX','NUE','DOW','DD','VMC','MLM','CF','NEM'],
  'RealEstate':['PLD','EQIX','DLR','SPG','O','WELL','CCI','PSA','SBAC','ARE','VTR'],
  'ETFs':['SPY','QQQ','IWM','DIA','XLF','XLE','XLK','XLV','GLD','TLT'],
};

// ====== V8 Step 5B: Sector Daily Aggregation ======
async function computeSectorDaily(gexMap, snapshotMap) {
  console.log('[V8] Computing sector daily aggregation...');
  const today = new Date().toISOString().slice(0,10);
  const ts = Date.now();
  let written = 0;
  for (const [sector, tickers] of Object.entries(SECTOR_MAP)) {
    let sumGex=0, sumPcr=0, sumComposite=0, sumAlpha=0, count=0;
    let totalCallOI=0, totalPutOI=0;
    for (const t of tickers) {
      const g = gexMap[t];
      const s = snapshotMap[t];
      if (!g && !s) continue;
      count++;
      if (g) { sumGex += g.gex || 0; sumPcr += g.pcr || 0; }
      if (s) { sumAlpha += s.changePct || 0; }
    }
    if (count === 0) continue;
    try {
      await client.send(new PutCommand({ TableName:'signum-sector-daily', Item: {
        pk: today, sk: sector, timestamp: ts,
        avgGex: Math.round(sumGex / count),
        avgPcr: Math.round((sumPcr / count) * 100) / 100,
        avgChangePct: Math.round((sumAlpha / count) * 100) / 100,
        tickerCount: count,
        sector: sector,
      }}));
      written++;
    } catch {}
  }
  console.log('[V8] Sector daily: ' + written + ' sectors written');
  return written;
}

// ====== V8 Step 5C: IV Surface ======
async function computeIvSurface(priceMap) {
  console.log('[V8] Computing IV surface for detail tickers...');
  const ts = Date.now();
  let written = 0;
  // Use first 20 detail tickers to avoid timeout
  const ivTickers = DETAIL_TICKERS.slice(0, 20);
  for (let i = 0; i < ivTickers.length; i += 5) {
    const batch = ivTickers.slice(i, i+5);
    await Promise.all(batch.map(async (ticker) => {
      try {
        const price = priceMap[ticker]; if (!price) return;
        const opts = await getAllOptions(ticker); if (!opts.length) return;
        // Group by expiration date
        const byExp = {};
        for (const o of opts) {
          const exp = o.details?.expiration_date;
          if (!exp) continue;
          if (!byExp[exp]) byExp[exp] = { calls: [], puts: [] };
          if (o.details.contract_type === 'call') byExp[exp].calls.push(o);
          else byExp[exp].puts.push(o);
        }
        // For each expiration, find ATM IV and 25-delta IVs
        const surface = [];
        for (const [exp, data] of Object.entries(byExp)) {
          const dte = Math.ceil((new Date(exp).getTime() - Date.now()) / 86400000);
          if (dte < 0 || dte > 90) continue;
          // ATM Call IV
          const sortedCalls = data.calls
            .filter(o => o.greeks?.implied_volatility > 0)
            .sort((a,b) => Math.abs(a.details.strike_price-price) - Math.abs(b.details.strike_price-price));
          const sortedPuts = data.puts
            .filter(o => o.greeks?.implied_volatility > 0)
            .sort((a,b) => Math.abs(a.details.strike_price-price) - Math.abs(b.details.strike_price-price));
          const atmCallIv = sortedCalls[0]?.greeks?.implied_volatility;
          const atmPutIv = sortedPuts[0]?.greeks?.implied_volatility;
          // 25-delta: find options closest to 0.25 delta
          const d25Call = data.calls
            .filter(o => o.greeks?.delta > 0)
            .sort((a,b) => Math.abs((a.greeks?.delta||0)-0.25) - Math.abs((b.greeks?.delta||0)-0.25))[0];
          const d25Put = data.puts
            .filter(o => o.greeks?.delta < 0)
            .sort((a,b) => Math.abs(Math.abs(a.greeks?.delta||0)-0.25) - Math.abs(Math.abs(b.greeks?.delta||0)-0.25))[0];
          surface.push({
            expiration: exp, dte,
            atmCallIv: atmCallIv ? Math.round(atmCallIv*10000)/100 : null,
            atmPutIv: atmPutIv ? Math.round(atmPutIv*10000)/100 : null,
            d25CallIv: d25Call?.greeks?.implied_volatility ? Math.round(d25Call.greeks.implied_volatility*10000)/100 : null,
            d25PutIv: d25Put?.greeks?.implied_volatility ? Math.round(d25Put.greeks.implied_volatility*10000)/100 : null,
            skew: (atmPutIv && atmCallIv) ? Math.round((atmPutIv-atmCallIv)*10000)/100 : null,
          });
        }
        if (surface.length > 0) {
          await client.send(new PutCommand({ TableName:'signum-iv-surface', Item: {
            ticker, timestamp: ts, price, surface: surface.slice(0, 8), // max 8 expirations
          }}));
          written++;
        }
      } catch {}
    }));
  }
  console.log('[V8] IV Surface: ' + written + ' tickers written');
  return written;
}

// ====== V8 Step 5D: Economic Calendar ======
async function harvestEconomicCalendar() {
  if (!FINNHUB_KEY) { console.log('[V8] SKIP economic calendar: no Finnhub key'); return 0; }
  console.log('[V8] Fetching economic calendar...');
  try {
    const from = new Date().toISOString().slice(0,10);
    const to = new Date(Date.now()+7*86400000).toISOString().slice(0,10);
    const data = await httpsGet('https://finnhub.io/api/v1/calendar/economic?from='+from+'&to='+to+'&token='+FINNHUB_KEY, 10000);
    const events = data?.economicCalendar || [];
    let written = 0;
    for (const evt of events.slice(0, 50)) { // max 50 events
      try {
        await client.send(new PutCommand({ TableName:'signum-economic-calendar', Item: {
          pk: evt.date || from,
          sk: (evt.event || 'unknown') + ':' + (evt.time || '00:00'),
          timestamp: Date.now(),
          event: evt.event || '',
          country: evt.country || '',
          impact: evt.impact || '',
          actual: evt.actual ?? null,
          estimate: evt.estimate ?? null,
          prev: evt.prev ?? null,
          unit: evt.unit || '',
          time: evt.time || '',
        }}));
        written++;
      } catch {}
    }
    console.log('[V8] Economic calendar: ' + written + ' events written');
    return written;
  } catch (e) {
    console.error('[V8] Economic calendar error:', e.message);
    return 0;
  }
}


// 시험 전용(운영 경로 무관) — SMA 분산 게이트
exports.__smaPacing = { smaGate, intrinioLast60s, SMA_ROLLING_CAP, SMA_CONCURRENCY, peak: () => __intrinioPeak };

exports.handler = async (event, context) => {
  const start = Date.now();
  __intrinioPeak = 0; // 웜 컨테이너 재사용 — 실행마다 새로 잰다
  console.log('SIGNUM Harvest Lambda v9.0 — ' + new Date().toISOString());
  const hour = new Date().getUTCHours();
  const minute = new Date().getUTCMinutes();
  const utcMin = hour*60+minute;
  const isExtended = (utcMin >= 8*60) || (utcMin <= 1*60);
  const isRegular = (utcMin >= 13*60+30 && utcMin <= 21*60);
  const forceRun = event && event.forceRun;
  // [2026-10-04] 배포 검증 전용 — 가격 + GEX(IV30) + IV30 보강만. 예약 실행(EventBridge)의 이벤트엔 이 플래그가 없다.
  if (event && event.gexOnly === true) {
    const p = await harvestPrices();
    const g = await harvestGex(p.gexPriceMap || p.priceMap);
    const iv30Refresh = __iv30Pending.length ? await refreshIv30Pending(context) : null;
    return { statusCode:200, body:JSON.stringify({ gexOnly:true, gex:Object.keys(g).length, iv30Refresh, duration:Math.round((Date.now()-start)/1000) }) };
  }
  if (!isExtended && !forceRun) {
    return { statusCode:200, body:JSON.stringify({ skipped:true, reason:'Markets closed', utcHour:hour }) };
  }
  const results = {};
  
  // Always: Prices + RLSI
  const { count, priceMap, snapshotMap, gexPriceMap } = await harvestPrices();
  results.prices = count;
  results.rlsi = await computeRlsi();
  
  // Regular hours: GEX + Alpha + SMA + V8(Sector + IV Surface)
  let gexMap = {};
  if (isRegular || forceRun) {
    gexMap = await harvestGex(gexPriceMap || priceMap);
    results.gex = Object.keys(gexMap).length;
    results.alpha = '[V9] Score via Vercel V5.0 SSR';
    // V9: Record close prices + backfill 3-day returns for backtesting
    try { results.backtesting = await recordCloseAndBackfill(priceMap); }
    catch (e) { results.backtesting = { error: e.message }; }
    results.sma = await harvestSMA(priceMap);
    // V8: Sector daily aggregation (uses gexMap + snapshotMap)
    try { results.sectorDaily = await computeSectorDaily(gexMap, snapshotMap); }
    catch (e) { results.sectorDaily = { error: e.message }; }
    // V8: IV Surface (uses priceMap + options chain, top 20 tickers)
    try { results.ivSurface = await computeIvSurface(priceMap); }
    catch (e) { results.ivSurface = { error: e.message }; }
  } else {
    results.gex = 'SKIP:extended';
    results.sma = 'SKIP:extended';
    results.sectorDaily = 'SKIP:extended';
    results.ivSurface = 'SKIP:extended';
  }
  
  // Daily details + V8 economic calendar: run once at 14:30 UTC (market open + 1hr)
  const isDailyDetailTime = (utcMin >= 14*60+25 && utcMin <= 14*60+45);
  if (isDailyDetailTime || forceRun) {
    results.details = await harvestDetails();
    // V8: Economic calendar (Finnhub, once daily)
    try { results.economicCalendar = await harvestEconomicCalendar(); }
    catch (e) { results.economicCalendar = { error: e.message }; }
  } else {
    results.details = 'SKIP:not_daily_window';
    results.economicCalendar = 'SKIP:not_daily_window';
  }

  // V8/Phase F: Pre-market history enhancement
  // During pre-market (08:00-13:29 UTC = 04:00-09:29 ET), record pre-market specific data
  const isPreMarket = (utcMin >= 8*60 && utcMin < 13*60+30);
  if (isPreMarket) {
    try {
      const today = new Date().toISOString().slice(0,10);
      let preMarketUpdated = 0;
      for (const [ticker, snapData] of Object.entries(snapshotMap)) {
        if (!snapData || !snapData.changePct) continue;
        try {
          await client.send(new PutCommand({ TableName:'signum-alpha-history', Item: {
            ticker, date: today + ':PRE',
            preMarketChange: Math.round(snapData.changePct * 100) / 100,
            preMarketVolume: snapData.volume || 0,
            preMarketPrice: snapData.price || 0,
            timestamp: Date.now(),
            qualityTier: 'PRE_MARKET',
          }}));
          preMarketUpdated++;
        } catch {}
      }
      results.preMarket = preMarketUpdated;
      console.log('[V8] Pre-market: ' + preMarketUpdated + ' tickers recorded');
    } catch (e) {
      results.preMarket = { error: e.message };
    }
  } else {
    results.preMarket = 'SKIP:not_premarket';
  }

  // Command Cache Warming: regular hours only (GEX/options data)
  if (isRegular || forceRun) {
    try {
      results.cacheWarm = await warmRedisCache();
    } catch (e) {
      results.cacheWarm = { error: e.message };
    }
  } else {
    results.cacheWarm = 'SKIP:extended';
  }

  // Flow Cache Warming: Pre + Regular + Post (all extended hours)
  // Flow data is critical during pre/post market trading
  if (isExtended || forceRun) {
    try {
      results.flowWarm = await warmFlowCache(snapshotMap, context);
    } catch (e) {
      results.flowWarm = { error: e.message };
    }
  } else {
    results.flowWarm = 'SKIP:closed';
  }
  
  // [2026-10-04] IV30 보강 — GEX 단계에서 캐시가 없던 종목(6만기가 30일 못 닿는 18개)의 두 만기를 한가한 구간에 받는다
  if (__iv30Pending.length) {
    try { results.iv30Refresh = await refreshIv30Pending(context); }
    catch (e) { results.iv30Refresh = { error: e.message }; }
  }

  const duration = Math.round((Date.now()-start)/1000);
  console.log('Done in '+duration+'s · Intrinio 최근60초 최대 '+__intrinioPeak+'회');
  return { statusCode:200, body:JSON.stringify({ success:true, version:'9.0', timestamp:new Date().toISOString(), duration, results }) };
};
