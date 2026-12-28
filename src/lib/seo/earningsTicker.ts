// ============================================================================
// 종목 페이지(/[locale]/flow/[ticker])의 «실적 시즌» 메타 — 회사명 + 실적 + 옵션 예상 변동 (2026-10-25, TRACKER T28)
//
// 왜: 실적 주간에 사람들은 «마이크로소프트 실적 옵션 예상 변동»·«アマゾン 決算 予想変動»·«Microsoft earnings expected move»로 찾는다.
//   종목 페이지 제목은 «MSFT 맥스페인 …»이라 회사명·실적 의도와 이어지지 않았다(코덱스 감사 seo-gift-loop-audit-1025 P0).
//
// 지키는 것(대표 규칙):
//   · 화면 문구·라벨은 바꾸지 않는다 — 여기서 만드는 문장은 <title>·description·OG·JSON-LD(기계가 읽는 곳)에만 쓴다.
//   · 산출 방식(ATM 스트래들·이벤트 분리 등)은 실적 주간 화면처럼 이름 붙이지 않는다 — 만기·기준 세션만(관문 10251320: 이벤트 분리값을 «ATM 스트래들»로 적었다).
//   · JSON-LD 에 실적·예상 변동 문장을 넣지 않는다 — 본문에 없는 내용의 마크업 금지(구글 구조화 데이터 지침, 관문 10251320). 회사 엔티티(about)만.
//   · 값을 만들지 않는다 — 일정은 회사 공지 목록(CONFIRMED_EARNINGS)만, 예상 변동은 실적 주간 페이지와 «같은 행»
//     (getEarningsWeek({readOnly:true}) — T26 정본, 장외엔 같은 만기 마감 관측)의 impliedMovePct 를 같은 표기(pctText)로.
//   · 값이 없거나 발표가 끝났으면(phaseOf = done) null → 호출부는 기존 메타 그대로.
//   · 새 공급사 호출·AI 생성·Redis 쓰기 0. 확인된 실적이 이번 주에 없는 종목은 저장본조차 읽지 않는다(6,700장 중 대부분 비용 0).
//
// 회사명은 공식 표기(각 회사의 한국어·일본어 공식 사이트·주요 매체 통용 표기). 이번 주·다음 주 실적 대형주 위주로 둔다.
// 순수 함수와 읽기 함수만 둔다. 비밀값 금지 — 이 저장소는 공개다.
// ============================================================================

import { CONFIRMED_EARNINGS, type ConfirmedEarnings } from '@/lib/earningsConfirmed';
import { COPY, mdw, pctText, phaseOf, selectWeekEntries, toLoc, weekRangeET, type Loc } from '@/lib/earningsWeek';
import type { EarningsWeekRow } from '@/services/earningsWeekService';

export interface CompanyName { en: string; ko: string; ja: string }

/** 티커 → 회사명(영·한·일). 이름이 티커와 같은 회사(KLA·UPS 등)는 넣지 않는다 — 검색어에 더하는 것이 없다. */
export const COMPANY_NAMES: Readonly<Record<string, CompanyName>> = {
  ANT: { en: 'Anthropic', ko: '앤트로픽', ja: 'アンソロピック' },
  CSCO: { en: 'Cisco', ko: '시스코', ja: 'シスコシステムズ' },
  ADI: { en: 'Analog Devices', ko: '아날로그디바이스', ja: 'アナログ・デバイセズ' },
  INTU: { en: 'Intuit', ko: '인튜이트', ja: 'インテュイット' },
  ANET: { en: 'Arista Networks', ko: '아리스타 네트웍스', ja: 'アリスタネットワークス' },
  WDC: { en: 'Western Digital', ko: '웨스턴디지털', ja: 'ウエスタンデジタル' },
  STX: { en: 'Seagate', ko: '씨게이트', ja: 'シーゲイト' },
  ON: { en: 'ON Semiconductor', ko: '온세미컨덕터', ja: 'オン・セミコンダクター' },
  MCHP: { en: 'Microchip Technology', ko: '마이크로칩 테크놀로지', ja: 'マイクロチップ・テクノロジー' },
  NXPI: { en: 'NXP Semiconductors', ko: 'NXP 반도체', ja: 'NXPセミコンダクターズ' },
  DASH: { en: 'DoorDash', ko: '도어대시', ja: 'ドアダッシュ' },
  CVNA: { en: 'Carvana', ko: '카바나', ja: 'カーバナ' },
  F: { en: 'Ford', ko: '포드', ja: 'フォード' },
  GM: { en: 'General Motors', ko: '제너럴모터스', ja: 'ゼネラルモーターズ' },
  SCHW: { en: 'Charles Schwab', ko: '찰스슈왑', ja: 'チャールズ・シュワブ' },
  COF: { en: 'Capital One', ko: '캐피털원', ja: 'キャピタル・ワン' },
  BMY: { en: 'Bristol Myers Squibb', ko: '브리스톨마이어스스큅', ja: 'ブリストル・マイヤーズ スクイブ' },
  MRNA: { en: 'Moderna', ko: '모더나', ja: 'モデルナ' },
  CVS: { en: 'CVS Health', ko: 'CVS헬스', ja: 'CVSヘルス' },
  CMG: { en: 'Chipotle', ko: '치폴레', ja: 'チポトレ' },
  FDX: { en: 'FedEx', ko: '페덱스', ja: 'フェデックス' },
  PLUG: { en: 'Plug Power', ko: '플러그파워', ja: 'プラグパワー' },
  ADSK: { en: 'Autodesk', ko: '오토데스크', ja: 'オートデスク' },
  DAL: { en: 'Delta Air Lines', ko: '델타항공', ja: 'デルタ航空' },
  UAL: { en: 'United Airlines', ko: '유나이티드항공', ja: 'ユナイテッド航空' },
  AAL: { en: 'American Airlines', ko: '아메리칸항공', ja: 'アメリカン航空' },
  LUV: { en: 'Southwest Airlines', ko: '사우스웨스트항공', ja: 'サウスウエスト航空' },
  RIVN: { en: 'Rivian', ko: '리비안', ja: 'リビアン' },
  LCID: { en: 'Lucid', ko: '루시드', ja: 'ルーシッド' },
  NIO: { en: 'NIO', ko: '니오', ja: 'ニオ' },
  SNAP: { en: 'Snap', ko: '스냅', ja: 'スナップ' },
  PINS: { en: 'Pinterest', ko: '핀터레스트', ja: 'ピンタレスト' },
  JD: { en: 'JD.com', ko: '징둥닷컴', ja: 'JDドットコム' },
  BABA: { en: 'Alibaba', ko: '알리바바', ja: 'アリババ' },
  GME: { en: 'GameStop', ko: '게임스톱', ja: 'ゲームストップ' },
  AMC: { en: 'AMC Entertainment', ko: 'AMC 엔터테인먼트', ja: 'AMCエンターテインメント' },
  DKNG: { en: 'DraftKings', ko: '드래프트킹스', ja: 'ドラフトキングス' },
  SNDK: { en: 'Sandisk', ko: '샌디스크', ja: 'サンディスク' },
  RGTI: { en: 'Rigetti Computing', ko: '리게티 컴퓨팅', ja: 'リゲッティ・コンピューティング' },
  SOUN: { en: 'SoundHound AI', ko: '사운드하운드', ja: 'サウンドハウンド' },
  EBAY: { en: 'eBay', ko: '이베이', ja: 'イーベイ' },
  KHC: { en: 'Kraft Heinz', ko: '크래프트하인즈', ja: 'クラフト・ハインツ' },
  MAR: { en: 'Marriott', ko: '메리어트', ja: 'マリオット' },
  HLT: { en: 'Hilton', ko: '힐튼', ja: 'ヒルトン' },
  ABNB: { en: 'Airbnb', ko: '에어비앤비', ja: 'エアビーアンドビー' },
  LVS: { en: 'Las Vegas Sands', ko: '라스베이거스 샌즈', ja: 'ラスベガス・サンズ' },
  CCL: { en: 'Carnival', ko: '카니발', ja: 'カーニバル' },
  ULTA: { en: 'Ulta Beauty', ko: '울타뷰티', ja: 'アルタ・ビューティー' },
  BBY: { en: 'Best Buy', ko: '베스트바이', ja: 'ベスト・バイ' },
  DG: { en: 'Dollar General', ko: '달러제너럴', ja: 'ダラー・ゼネラル' },
  DLTR: { en: 'Dollar Tree', ko: '달러트리', ja: 'ダラー・ツリー' },
  HAL: { en: 'Halliburton', ko: '할리버튼', ja: 'ハリバートン' },
  OXY: { en: 'Occidental Petroleum', ko: '옥시덴탈 페트롤리엄', ja: 'オキシデンタル・ペトロリアム' },
  EA: { en: 'Electronic Arts', ko: '일렉트로닉 아츠', ja: 'エレクトロニック・アーツ' },
  TTWO: { en: 'Take-Two Interactive', ko: '테이크투 인터랙티브', ja: 'テイクツー・インタラクティブ' },
  WBD: { en: 'Warner Bros. Discovery', ko: '워너브라더스 디스커버리', ja: 'ワーナー・ブラザース・ディスカバリー' },
  MNST: { en: 'Monster Beverage', ko: '몬스터 베버리지', ja: 'モンスタービバレッジ' },
  CPRT: { en: 'Copart', ko: '코파트', ja: 'コパート' },
  AAPL: { en: 'Apple', ko: '애플', ja: 'アップル' },
  ABBV: { en: 'AbbVie', ko: '애브비', ja: 'アッヴィ' },
  AFRM: { en: 'Affirm', ko: '어펌', ja: 'アファーム' },
  AMGN: { en: 'Amgen', ko: '암젠', ja: 'アムジェン' },
  AMZN: { en: 'Amazon', ko: '아마존', ja: 'アマゾン' },
  ARM: { en: 'Arm Holdings', ko: 'Arm 홀딩스', ja: 'アーム・ホールディングス' },
  BA: { en: 'Boeing', ko: '보잉', ja: 'ボーイング' },
  BKNG: { en: 'Booking Holdings', ko: '부킹홀딩스', ja: 'ブッキング・ホールディングス' },
  CAT: { en: 'Caterpillar', ko: '캐터필러', ja: 'キャタピラー' },
  CCJ: { en: 'Cameco', ko: '카메코', ja: 'カメコ' },
  COIN: { en: 'Coinbase', ko: '코인베이스', ja: 'コインベース' },
  COP: { en: 'ConocoPhillips', ko: '코노코필립스', ja: 'コノコフィリップス' },
  CVX: { en: 'Chevron', ko: '셰브론', ja: 'シェブロン' },
  DD: { en: 'DuPont', ko: '듀폰', ja: 'デュポン' },
  DDOG: { en: 'Datadog', ko: '데이터독', ja: 'データドッグ' },
  ENPH: { en: 'Enphase Energy', ko: '엔페이즈 에너지', ja: 'エンフェーズ・エナジー' },
  FCX: { en: 'Freeport-McMoRan', ko: '프리포트맥모란', ja: 'フリーポート・マクモラン' },
  FSLR: { en: 'First Solar', ko: '퍼스트솔라', ja: 'ファースト・ソーラー' },
  FTNT: { en: 'Fortinet', ko: '포티넷', ja: 'フォーティネット' },
  GEV: { en: 'GE Vernova', ko: 'GE 버노바', ja: 'GEベルノバ' },
  GILD: { en: 'Gilead Sciences', ko: '길리어드 사이언스', ja: 'ギリアド・サイエンシズ' },
  GOOG: { en: 'Alphabet (Google)', ko: '알파벳(구글)', ja: 'アルファベット(グーグル)' },
  GOOGL: { en: 'Alphabet (Google)', ko: '알파벳(구글)', ja: 'アルファベット(グーグル)' },
  HOOD: { en: 'Robinhood', ko: '로빈후드', ja: 'ロビンフッド' },
  INTC: { en: 'Intel', ko: '인텔', ja: 'インテル' },
  KO: { en: 'Coca-Cola', ko: '코카콜라', ja: 'コカ・コーラ' },
  LIN: { en: 'Linde', ko: '린데', ja: 'リンデ' },
  LLY: { en: 'Eli Lilly', ko: '일라이릴리', ja: 'イーライリリー' },
  MA: { en: 'Mastercard', ko: '마스터카드', ja: 'マスターカード' },
  MCD: { en: "McDonald's", ko: '맥도날드', ja: 'マクドナルド' },
  META: { en: 'Meta Platforms', ko: '메타 플랫폼스', ja: 'メタ・プラットフォームズ' },
  MO: { en: 'Altria', ko: '알트리아', ja: 'アルトリア' },
  MRK: { en: 'Merck', ko: '머크', ja: 'メルク' },
  MSFT: { en: 'Microsoft', ko: '마이크로소프트', ja: 'マイクロソフト' },
  NFLX: { en: 'Netflix', ko: '넷플릭스', ja: 'ネットフリックス' },
  NOW: { en: 'ServiceNow', ko: '서비스나우', ja: 'サービスナウ' },
  NVDA: { en: 'NVIDIA', ko: '엔비디아', ja: 'エヌビディア' },
  NVO: { en: 'Novo Nordisk', ko: '노보 노디스크', ja: 'ノボ ノルディスク' },
  PFE: { en: 'Pfizer', ko: '화이자', ja: 'ファイザー' },
  PLTR: { en: 'Palantir', ko: '팔란티어', ja: 'パランティア' },
  PYPL: { en: 'PayPal', ko: '페이팔', ja: 'ペイパル' },
  QCOM: { en: 'Qualcomm', ko: '퀄컴', ja: 'クアルコム' },
  REGN: { en: 'Regeneron', ko: '리제네론', ja: 'リジェネロン' },
  SBUX: { en: 'Starbucks', ko: '스타벅스', ja: 'スターバックス' },
  SMCI: { en: 'Super Micro Computer', ko: '슈퍼마이크로컴퓨터', ja: 'スーパー・マイクロ・コンピューター' },
  SOFI: { en: 'SoFi Technologies', ko: '소파이', ja: 'ソーファイ' },
  TMUS: { en: 'T-Mobile US', ko: 'T모바일', ja: 'Tモバイル' },
  TSLA: { en: 'Tesla', ko: '테슬라', ja: 'テスラ' },
  UPST: { en: 'Upstart', ko: '업스타트', ja: 'アップスタート' },
  V: { en: 'Visa', ko: '비자', ja: 'ビザ' },
  VRTX: { en: 'Vertex Pharmaceuticals', ko: '버텍스 파마슈티컬스', ja: 'バーテックス・ファーマシューティカルズ' },
  VZ: { en: 'Verizon', ko: '버라이즌', ja: 'ベライゾン' },
  XOM: { en: 'Exxon Mobil', ko: '엑슨모빌', ja: 'エクソンモービル' },
};

export const companyName = (ticker: string, loc: string): string | null => COMPANY_NAMES[ticker]?.[toLoc(loc)] ?? null;

/** «마이크로소프트(MSFT)» · «Microsoft (MSFT)» — 이름에 이미 괄호가 있으면 «알파벳(구글) GOOGL». 이름이 없으면 티커만. */
export function nameTag(ticker: string, loc: string): string {
  const n = companyName(ticker, loc);
  if (!n) return ticker;
  if (n.includes('(')) return `${n} ${ticker}`;
  return toLoc(loc) === 'en' ? `${n} (${ticker})` : `${n}(${ticker})`;
}

/** 이번 주(주말이면 다음 주 — 실적 주간 페이지와 같은 주) 회사 공지 목록의 그 종목 항목. 없으면 null — 저장본을 읽을지 가르는 값싼 문. */
export function confirmedThisWeek(ticker: string, nowMs: number = Date.now(), list: readonly ConfirmedEarnings[] = CONFIRMED_EARNINGS): ConfirmedEarnings | null {
  const r = weekRangeET(nowMs);
  return selectWeekEntries(list, r.start, r.end).find((c) => c.ticker === ticker) ?? null;
}

export interface EarningsSeo {
  /** 제목 후보 — 긴 것부터(맥스페인 포함 → 발표일 포함 → 최소). 호출부가 길이 상한으로 고른다 */
  titles: string[];
  /** 설명문 맨 앞에 붙는 문장들(문장 단위) */
  lead: string[];
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const md = (ymd: string, loc: Loc) => (loc === 'en' ? `${MON[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}` : `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`);
const isYmd = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);

/**
 * 실적 메타 문장 — row 는 실적 주간 행(같은 값), maxPain 은 호출부가 «현재 판본»일 때만 넘긴 표기('$525').
 *   null = 기존 메타 그대로(값 없음 · 발표 완료 · 행 없음 · 날짜 형식 이상).
 */
export function earningsSeo(ticker: string, locale: string, row: EarningsWeekRow | null | undefined, opts: { nowMs?: number; maxPain?: string | null } = {}): EarningsSeo | null {
  if (!row || row.ticker !== ticker || !isYmd(row.date)) return null;
  const nowMs = opts.nowMs ?? Date.now();
  if (phaseOf(row.date, row.hour, nowMs) === 'done') return null;
  const pct = Number(row.impliedMovePct);
  if (!(Number.isFinite(pct) && pct > 0)) return null;
  const loc = toLoc(locale);
  const c = COPY[loc];
  const mv = pctText(pct);
  const tag = nameTag(ticker, loc);
  const day = mdw(row.date, loc);
  const hr = row.hour === 'bmo' ? c.hourBmo : row.hour === 'amc' ? c.hourAmc : null;
  const exp = isYmd(row.impliedExpiry) ? md(row.impliedExpiry, loc) : null;
  const ses = isYmd(row.impliedSession) ? md(row.impliedSession, loc) : null;
  const live = row.impliedBasis === 'live';
  const mp = opts.maxPain || null;

  if (loc === 'ko') {
    const head = `${tag} 실적 옵션 예상 변동폭 ${mv}`;
    const basis = [exp ? `${exp} 만기` : null, live ? '장중 호가 기준' : ses ? `${ses} 마감 호가 기준` : null].filter(Boolean).join(', ');
    const lead = [`${tag} 실적 발표 ${day}${hr ? ` ${hr}` : ''}(회사 공지).`, `옵션이 반영한 예상 변동폭 ${mv}${basis ? ` — ${basis}` : ''}.`];
    return { titles: [mp ? `${head} · ${day} 발표 · 맥스페인 ${mp}` : '', `${head} · ${day} 발표`, head].filter(Boolean), lead };
  }
  if (loc === 'ja') {
    const head = `${tag} 決算の予想変動幅${mv}`;
    const basis = [exp ? `${exp}満期` : null, live ? '場中気配基準' : ses ? `${ses}引け気配基準` : null].filter(Boolean).join('、');
    const lead = [`${tag}の決算発表は${day}${hr ? `${hr}` : ''}(企業告知)。`, `オプションが織り込む予想変動幅は${mv}${basis ? `(${basis})` : ''}。`];
    return { titles: [mp ? `${head}・${day}発表・マックスペイン${mp}` : '', `${head}・${day}発表`, head].filter(Boolean), lead };
  }
  const head = `${tag} Earnings Expected Move ${mv}`;
  const basis = [exp ? `${exp} expiry` : null, live ? 'live quotes' : ses ? `${ses} closing quotes` : null].filter(Boolean).join(', ');
  const hrEn = row.hour === 'bmo' ? ' before the open' : row.hour === 'amc' ? ' after the close' : '';
  const lead = [`${tag} reports earnings ${md(row.date, 'en')}${hrEn} (company-announced).`, `Options imply a ${mv} move${basis ? ` (${basis})` : ''}.`];
  return { titles: [mp ? `${head} · Reports ${md(row.date, 'en')} · Max Pain ${mp}` : '', `${head} · Reports ${md(row.date, 'en')}`, head].filter(Boolean), lead };
}

/** schema.org Corporation(이 페이지의 주제 회사) — 이름이 등록된 종목만. 현지어 이름을 name, 나머지 표기는 alternateName. */
export function corporationLd(ticker: string, locale: string): Record<string, unknown> | null {
  const n = COMPANY_NAMES[ticker];
  if (!n) return null;
  const loc = toLoc(locale);
  const alt = Array.from(new Set([n.en, n.ko, n.ja].filter((x) => x !== n[loc])));
  return { '@type': 'Corporation', name: n[loc], alternateName: alt, tickerSymbol: ticker };
}

/** 저장본 읽기 상한 — 넘으면 기존 메타(페이지가 매달리지 않게) */
export const EARNINGS_SEO_TIMEOUT_MS = 2500;

/**
 * 실적 주간 행 읽기 — 이번 주 회사 공지가 있는 종목만. 실적 주간 페이지·공유 카드와 같은 문(getEarningsWeek readOnly: 저장본만·보강 예약 없음).
 *   어떤 실패(읽기 오류·시간 초과·모듈 오류)도 null — 던지지 않는다.
 */
export async function readEarningsRow(ticker: string, nowMs: number = Date.now()): Promise<EarningsWeekRow | null> {
  if (!confirmedThisWeek(ticker, nowMs)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { getEarningsWeek } = await import('@/services/earningsWeekService');
    const week = await Promise.race([
      getEarningsWeek({ readOnly: true }),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), EARNINGS_SEO_TIMEOUT_MS); }),
    ]);
    return week?.rows.find((r) => r.ticker === ticker) ?? null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
