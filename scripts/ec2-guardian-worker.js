#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════
 * SIGNUM HQ — EC2 Guardian Background Worker
 * ══════════════════════════════════════════════════════════════
 * 
 * Runs on EC2 as a persistent daemon. Harvests Guardian data
 * from Polygon/Yahoo/CBOE APIs every 30s during market hours,
 * computes RLSI/GEX/Sector flows, stores results in ElastiCache,
 * and publishes real-time updates via Pub/Sub.
 * 
 * Usage: node ec2-guardian-worker.js
 * PM2:   pm2 start ec2-guardian-worker.js --name guardian-worker
 */

const Redis = require("ioredis");
const https = require("https");
const http = require("http");

// ★ 2026-10-14: 이 워커는 Bedrock 을 직접 부르지 않는다. EC2 는 Node 16 이라 AWS SDK v3 가 요구하는 TransformStream 이 없어
//   (5/18 지연 로드로 워커 크래시만 피했다) 모닝 브리핑은 «Bedrock SDK not available (Node 16 TransformStream limitation)» 로
//   10/12 재배포 뒤에도 매 시도 실패 → 템플릿 저장이었다. 생성은 Vercel 라우트(/api/guardian/briefing/generate)가 맡는다 —
//   크레딧 Haiku 5.5 → Bedrock Haiku 4.5 사다리 + 날짜 앵커 + 금융 공통어 + 출구 가드. Node 업그레이드는 하지 않는다
//   (같은 머신의 price-ws · guardian-ws · redis-proxy 위험).

// DynamoDB History Module (Phase 4)
let dynamo = null;
try {
    dynamo = require("./ec2-guardian-dynamo.js");
    console.log("[Guardian Worker] ✅ DynamoDB module loaded");
} catch (e) {
    console.warn("[Guardian Worker] ⚠️ DynamoDB module not available:", e.message);
}

// ══════════════════════════════════════════════════════════════
// CONFIGURATION
// ══════════════════════════════════════════════════════════════

const CONFIG = {
    // ElastiCache (direct connection from same VPC)
    ELASTICACHE_HOST: process.env.ELASTICACHE_HOST || "signum-redis.dhzfzt.0001.use1.cache.amazonaws.com",
    ELASTICACHE_PORT: parseInt(process.env.ELASTICACHE_PORT || "6379"),

    // Polygon API
    // [2026-08-29] Massive 차단으로 무효. polygonGet() 은 현재 호출처가 없는
    // 죽은 코드이며, 실제 데이터는 Vercel API 를 거쳐 Intrinio 에서 온다.
    // 하드코딩 키만 제거하고 정의는 남겨 둔다(참조 안전).
    POLYGON_API_KEY: process.env.POLYGON_API_KEY || "",
    POLYGON_BASE_URL: "https://api.polygon.io",

    // Vercel Production (fallback for complex calculations)
    VERCEL_API_URL: process.env.VERCEL_API_URL || "https://www.signumhq.com",

    // Timing
    REG_INTERVAL_MS: 30 * 1000,      // 30s during regular session
    EXT_INTERVAL_MS: 30 * 1000,       // 30s during ALL sessions — real-time
    HISTORY_INTERVAL_MS: 5 * 60 * 1000, // 5min for DynamoDB writes

    // Redis keys
    SNAPSHOT_KEY_PREFIX: "guardian:snapshot:v3:",
    ALERT_CHANNEL: "guardian:alert",
    UPDATE_CHANNEL: "guardian:update",
    RLSI_HISTORY_KEY: "guardian:rlsi_history",
    AI_VERDICT_KEY: "guardian:ai_verdict",
    SNAPSHOT_TTL: 600, // 10 minutes
    LOCALES: ["ko", "en", "ja"],
};

// ══════════════════════════════════════════════════════════════
// REDIS CONNECTION
// ══════════════════════════════════════════════════════════════

const SECTOR_NAMES_EN = {
    XLK: "Technology",
    XLC: "Communication Services",
    XLY: "Consumer Discretionary",
    XLE: "Energy",
    XLF: "Financials",
    XLV: "Health Care",
    XLI: "Industrials",
    XLB: "Materials",
    XLP: "Consumer Staples",
    XLRE: "Real Estate",
    XLU: "Utilities",
    AI_PWR: "AI Power Grid",
    SMH: "Semiconductors",
    HACK: "Cybersecurity",
    ICLN: "Clean Energy",
    SAFE_HAVEN: "Safe Haven Assets",
};

const HANGUL_RE = /[\u3131-\u318E\uAC00-\uD7A3]/;
const JAPANESE_KANA_RE = /[\u3040-\u30FF]/;

function sectorNameForBriefing(sector) {
    const id = String(sector?.id || sector?.sectorId || sector?.ticker || "").toUpperCase();
    if (id && SECTOR_NAMES_EN[id]) return SECTOR_NAMES_EN[id];

    const rawName = typeof sector?.name === "string" ? sector.name.trim() : "";
    if (rawName && /^[\x20-\x7E]+$/.test(rawName)) return rawName;

    return id || "Sector";
}

function isBriefingUsableForLocale(locale, briefing) {
    if (!briefing || typeof briefing.briefing !== "string" || briefing.briefing.length < 50) return false;
    if (locale === "en") return !HANGUL_RE.test(briefing.briefing) && !JAPANESE_KANA_RE.test(briefing.briefing);
    if (locale === "ja") return !HANGUL_RE.test(briefing.briefing);
    return true;
}

// ── briefing route helpers — tests/briefingWorkerRoute.test.js 가 이 구간만 떼어 시험한다(순수 함수만 둘 것) ──
// 모닝 브리핑 생성은 Vercel 라우트가 한다(위 설명). 라우트는 만든 글을 Redis 에도 직접 저장하고 {success, briefing:{ko,en,ja}, …} 를 돌려준다.
// 워커는 «진짜 AI 글인가»만 판정한다 — 라우트는 AI 가 실패해도 success:true 로 템플릿을 돌려주기 때문에(화면을 비우지 않으려는 설계),
// degraded / source(template-error · template-validation)를 반드시 본다. 여기서 던지면 재시도 루프가 받는다.
const BRIEFING_ROUTE_TIMEOUT_MS = 65000;   // 라우트 maxDuration 60초 + 여유
const BRIEFING_LOCALES = ["ko", "en", "ja"];

function isBriefingTextInvalid(text) {
    if (!text || text.length < 50) return true;
    const lower = text.toLowerCase();
    return lower.includes("temporarily unavailable") ||
           lower.includes("cannot generate") ||
           lower.includes("할 수 없습니다") ||
           lower.includes("불가능");
}

function readBriefingRouteResult(result) {
    if (!result || result.success !== true) throw new Error("API returned success=false or empty briefing");
    if (result.degraded === true) {
        throw new Error(`route saved a degraded template (source=${result.source || "template-error"}${result.warning ? `: ${String(result.warning).slice(0, 120)}` : ""})`);
    }
    // 성공 응답에는 source 가 없다. 있는데 claude 가 아니면 템플릿(template-validation 등)이다.
    if (result.source && result.source !== "claude") throw new Error(`route returned source=${result.source}`);
    const b = result.briefing;
    if (!b || typeof b !== "object") throw new Error("route response has no briefing object");
    for (const loc of BRIEFING_LOCALES) {
        if (typeof b[loc] !== "string" || isBriefingTextInvalid(b[loc])) {
            throw new Error(`AI generated invalid/refusal response (briefing.${loc}, intercepted by EC2)`);
        }
    }
    if (!isBriefingUsableForLocale("en", { briefing: b.en }) || !isBriefingUsableForLocale("ja", { briefing: b.ja })) {
        throw new Error("AI generated invalid/refusal response (mixed locale text, intercepted by EC2)");
    }
    return {
        texts: { ko: b.ko, en: b.en, ja: b.ja },
        newsCount: Number(result.newsCount) || 0,
        calendarCount: Number(result.calendarCount) || 0,
        elapsedMs: Number(result.elapsedMs) || 0,
    };
}
// ── /briefing route helpers ──

const redis = new Redis({
    host: CONFIG.ELASTICACHE_HOST,
    port: CONFIG.ELASTICACHE_PORT,
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => Math.min(times * 500, 5000),
});

// Separate connection for Pub/Sub (Redis requires dedicated connection for subscribe)
const redisPub = new Redis({
    host: CONFIG.ELASTICACHE_HOST,
    port: CONFIG.ELASTICACHE_PORT,
    maxRetriesPerRequest: 3,
});

redis.on("connect", () => console.log("[Guardian Worker] ✅ ElastiCache connected (data)"));
redis.on("error", (e) => console.error("[Guardian Worker] ❌ Redis error:", e.message));
redisPub.on("connect", () => console.log("[Guardian Worker] ✅ ElastiCache connected (pub)"));

// ══════════════════════════════════════════════════════════════
// MARKET SESSION DETECTION
// ══════════════════════════════════════════════════════════════

function getETNow() {
    const now = new Date();
    const etStr = now.toLocaleString("en-US", { timeZone: "America/New_York" });
    const et = new Date(etStr);
    const hour = et.getHours();
    const minute = et.getMinutes();
    const day = et.getDay(); // 0=Sun, 6=Sat
    const isWeekend = day === 0 || day === 6;
    const etMinutes = hour * 60 + minute;

    let session = "CLOSED";
    if (!isWeekend) {
        if (etMinutes >= 240 && etMinutes < 570) session = "PRE";      // 4:00-9:29
        else if (etMinutes >= 570 && etMinutes < 960) session = "REG"; // 9:30-15:59
        else if (etMinutes >= 960 && etMinutes < 1200) session = "POST"; // 16:00-19:59
    }

    return { hour, minute, day, isWeekend, session, etMinutes };
}

// ══════════════════════════════════════════════════════════════
// POLYGON API HELPERS
// ══════════════════════════════════════════════════════════════

function fetchJSON(url, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(url);
        const lib = parsedUrl.protocol === "https:" ? https : http;

        const req = lib.get(url, { timeout: timeoutMs }, (res) => {
            // Decode once after collection: a UTF-8 character may span chunks.
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                const data = Buffer.concat(chunks).toString("utf8");
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(new Error(`JSON parse error: ${data.substring(0, 200)}`));
                }
            });
        });

        req.on("error", reject);
        req.on("timeout", () => {
            req.destroy();
            reject(new Error("Request timeout"));
        });
    });
}

function postJSON(url, bodyData, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(url);
        const lib = parsedUrl.protocol === "https:" ? https : http;
        const payload = JSON.stringify(bodyData);
        
        const options = {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload)
            },
            timeout: timeoutMs
        };

        const req = lib.request(url, options, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                const data = Buffer.concat(chunks).toString("utf8");
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    return reject(new Error(`Server responded with status ${res.statusCode}: ${data.substring(0, 200)}`));
                }
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    reject(new Error(`JSON parse error: ${data.substring(0, 200)}`));
                }
            });
        });

        req.on("error", reject);
        req.on("timeout", () => {
            req.destroy();
            reject(new Error("Request timeout"));
        });

        req.write(payload);
        req.end();
    });
}


function polygonGet(endpoint, params = {}) {
    const url = new URL(`${CONFIG.POLYGON_BASE_URL}${endpoint}`);
    url.searchParams.set("apiKey", CONFIG.POLYGON_API_KEY);
    for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, String(v));
    }
    return fetchJSON(url.toString());
}

// ══════════════════════════════════════════════════════════════
// CORE DATA HARVESTER — Calls Vercel API for complex computation
// (Phase 1a: Pre-fetcher approach. Phase 1b will port engines to EC2)
// ══════════════════════════════════════════════════════════════

let lastSnapshots = {}; // Per-locale cache for change detection
let consecutiveErrors = 0;

async function harvestGuardianData(locale = "ko") {
    const startTime = Date.now();
    const url = `${CONFIG.VERCEL_API_URL}/api/debug/guardian?force=false&locale=${locale}`;

    try {
        const response = await fetchJSON(url, 55000); // 55s timeout (Vercel max is 60s)

        if (!response.success || !response.data) {
            console.warn(`[Harvest] ⚠️ API returned no data for ${locale}`);
            return null;
        }

        const snapshot = response.data;
        const elapsed = Date.now() - startTime;
        consecutiveErrors = 0;

        // Store in ElastiCache
        const key = `${CONFIG.SNAPSHOT_KEY_PREFIX}${locale}`;
        const enriched = {
            ...snapshot,
            _workerTimestamp: new Date().toISOString(),
            _workerLatencyMs: elapsed,
            _source: "ec2-worker",
        };

        await redis.setex(key, CONFIG.SNAPSHOT_TTL, JSON.stringify(enriched));

        // Publish update via Pub/Sub
        const hasChanged = JSON.stringify(snapshot.rlsi?.score) !== JSON.stringify(lastSnapshots[locale]?.rlsi?.score)
            || Math.sign(snapshot.gammaShield?.netGex ?? 0) !== Math.sign(lastSnapshots[locale]?.gammaShield?.netGex ?? 0)
            || JSON.stringify(snapshot.gammaShield?.gexIndex) !== JSON.stringify(lastSnapshots[locale]?.gammaShield?.gexIndex);

        if (hasChanged) {
            await redisPub.publish(CONFIG.UPDATE_CHANNEL, JSON.stringify({
                locale,
                type: "snapshot_update",
                snapshot: enriched,
                timestamp: new Date().toISOString(),
            }));
            console.log(`[Harvest] 📡 Published update for ${locale} (RLSI: ${snapshot.rlsi?.score?.toFixed(0)}, GEX: ${snapshot.gammaShield?.gexIndex?.toFixed(0) || "N/A"})`);
        }

        lastSnapshots[locale] = snapshot;

        console.log(`[Harvest] ✅ ${locale} harvested in ${elapsed}ms | RLSI: ${snapshot.rlsi?.score?.toFixed(0)} | Session: ${snapshot.rlsi?.session}`);
        return snapshot;

    } catch (err) {
        consecutiveErrors++;
        console.error(`[Harvest] ❌ ${locale} failed (consecutive: ${consecutiveErrors}):`, err.message);

        // If persistent failure, serve stale data
        if (consecutiveErrors >= 3) {
            console.warn(`[Harvest] ⚠️ 3+ consecutive failures. Serving stale data.`);
        }
        return null;
    }
}

// ══════════════════════════════════════════════════════════════
// CROSS-INTELLIGENCE ALERT ENGINE (Multi-Locale + Compliance)
// ══════════════════════════════════════════════════════════════

let lastAlertState = {};
let preEventGexSnapshot = null; // GEX before event release

// ── Multi-locale alert templates (compliance-safe: observation only) ──

const ALERT_TEXT = {
    TRIPLE_DANGER: {
        ko: (m) => ({
            title: "⚠️ 다중 위험 신호 동시 활성",
            description: `RLSI ${m.rlsi.toFixed(0)} + 숏 감마 (GEX ${m.gex.toFixed(0)}) + VIX ${m.vix.toFixed(1)} — 3중 위험 지표가 동시에 관찰됨`,
        }),
        en: (m) => ({
            title: "⚠️ TRIPLE RISK SIGNALS ACTIVE",
            description: `RLSI ${m.rlsi.toFixed(0)} + Short Gamma (GEX ${m.gex.toFixed(0)}) + VIX ${m.vix.toFixed(1)} — Three risk indicators simultaneously observed`,
        }),
        ja: (m) => ({
            title: "⚠️ トリプルリスクシグナル同時発生",
            description: `RLSI ${m.rlsi.toFixed(0)} + ショートガンマ (GEX ${m.gex.toFixed(0)}) + VIX ${m.vix.toFixed(1)} — 3重リスク指標が同時に観測`,
        }),
    },
    HIDDEN_DIVERGENCE: {
        ko: (m) => ({
            title: "🔍 히든 다이버전스 관찰",
            description: `지수 양호 (RLSI ${m.rlsi.toFixed(0)}) 그러나 내부 체력 약세 (Breadth ${m.breadth.toFixed(0)}%) — 표면 강세 이면 섹터 약세 동시 관찰`,
        }),
        en: (m) => ({
            title: "🔍 HIDDEN DIVERGENCE OBSERVED",
            description: `Index positive (RLSI ${m.rlsi.toFixed(0)}) with weak internals (Breadth ${m.breadth.toFixed(0)}%) — Surface strength coincides with sector weakness`,
        }),
        ja: (m) => ({
            title: "🔍 ヒドゥンダイバージェンス観測",
            description: `指数は良好 (RLSI ${m.rlsi.toFixed(0)}) ですが内部体力は弱い (Breadth ${m.breadth.toFixed(0)}%) — 表面の強さとセクターの弱さが同時に観測`,
        }),
    },
    SQUEEZE_ALERT: {
        ko: (m) => ({
            title: "🔥 감마 스퀴즈 압력 감지",
            description: `Squeeze Risk ${m.squeeze.toFixed(0)}% + 숏 감마 (GEX ${m.gex.toFixed(0)}) — 높은 스퀴즈 압력과 숏 감마 구간이 동시 관찰됨`,
        }),
        en: (m) => ({
            title: "🔥 GAMMA SQUEEZE PRESSURE DETECTED",
            description: `Squeeze Risk ${m.squeeze.toFixed(0)}% + Short Gamma (GEX ${m.gex.toFixed(0)}) — High squeeze pressure with short gamma simultaneously observed`,
        }),
        ja: (m) => ({
            title: "🔥 ガンマスクイーズ圧力検出",
            description: `Squeeze Risk ${m.squeeze.toFixed(0)}% + ショートガンマ (GEX ${m.gex.toFixed(0)}) — 高いスクイーズ圧力とショートガンマが同時に観測`,
        }),
    },
    FULL_BULL: {
        ko: (m) => ({
            title: "🟢 전 지표 긍정 정렬 확인",
            description: `RLSI ${m.rlsi.toFixed(0)} + 롱 감마 (GEX ${m.gex.toFixed(0)}) + Breadth ${m.breadth.toFixed(0)}% — 매크로·마이크로 지표 동시 긍정 관찰`,
        }),
        en: (m) => ({
            title: "🟢 FULL POSITIVE ALIGNMENT CONFIRMED",
            description: `RLSI ${m.rlsi.toFixed(0)} + Long Gamma (GEX ${m.gex.toFixed(0)}) + Breadth ${m.breadth.toFixed(0)}% — Macro and micro indicators simultaneously positive`,
        }),
        ja: (m) => ({
            title: "🟢 全指標ポジティブ整列確認",
            description: `RLSI ${m.rlsi.toFixed(0)} + ロングガンマ (GEX ${m.gex.toFixed(0)}) + Breadth ${m.breadth.toFixed(0)}% — マクロ・ミクロ指標が同時にポジティブ`,
        }),
    },
    GEX_FLIP: {
        ko: (m) => ({
            title: `⚡ 감마 전환: ${m.direction}`,
            description: `GEX ${m.prevGex.toFixed(0)} → ${m.gex.toFixed(0)} 전환 관찰 — 딜러 헤징 체제 변경 감지`,
        }),
        en: (m) => ({
            title: `⚡ GAMMA FLIP: ${m.direction}`,
            description: `GEX shifted from ${m.prevGex.toFixed(0)} to ${m.gex.toFixed(0)} — Dealer hedging regime change observed`,
        }),
        ja: (m) => ({
            title: `⚡ ガンマフリップ: ${m.direction}`,
            description: `GEX ${m.prevGex.toFixed(0)} → ${m.gex.toFixed(0)} に転換 — ディーラーヘッジ体制の変更を観測`,
        }),
    },
    EVENT_IMPACT: {
        ko: (m) => ({
            title: `📊 지표 발표 임팩트: ${m.eventName}`,
            description: `발표값 ${m.actual} (예상 ${m.estimate}) — 발표 후 GEX ${m.gexBefore.toFixed(0)} → ${m.gexAfter.toFixed(0)} 변동 관찰 (${m.gexDelta > 0 ? "+" : ""}${m.gexDelta.toFixed(0)}pt)${m.regimeChange ? ", 감마 체제 전환 감지" : ""}`,
        }),
        en: (m) => ({
            title: `📊 EVENT IMPACT: ${m.eventName}`,
            description: `Actual ${m.actual} (Est ${m.estimate}) — Post-release GEX ${m.gexBefore.toFixed(0)} → ${m.gexAfter.toFixed(0)} observed (${m.gexDelta > 0 ? "+" : ""}${m.gexDelta.toFixed(0)}pt)${m.regimeChange ? ", gamma regime change detected" : ""}`,
        }),
        ja: (m) => ({
            title: `📊 指標発表インパクト: ${m.eventName}`,
            description: `実績値 ${m.actual} (予想 ${m.estimate}) — 発表後GEX ${m.gexBefore.toFixed(0)} → ${m.gexAfter.toFixed(0)} 変動観測 (${m.gexDelta > 0 ? "+" : ""}${m.gexDelta.toFixed(0)}pt)${m.regimeChange ? "、ガンマ体制転換を検出" : ""}`,
        }),
    },
};

function getAlertText(id, locale, metrics) {
    const template = ALERT_TEXT[id];
    if (!template) return { title: id, description: "" };
    const fn = template[locale] || template.en;
    return fn(metrics);
}

async function runCrossIntelligence(snapshot) {
    if (!snapshot?.rlsi || !snapshot?.gammaShield) return;

    const rlsi = snapshot.rlsi.score;
    const gex = snapshot.gammaShield?.gexIndex || 0;
    const vix = snapshot.rlsi.components?.vix || 0;
    const squeeze = snapshot.gammaShield?.squeezeRisk || 0;
    const breadth = snapshot.breadth?.breadthPct || 50;
    const session = snapshot.rlsi.session;

    if (session !== "REG") return; // Only during regular session

    const alerts = [];

    // ── TRIPLE DANGER: RLSI < 20 + Short Gamma + VIX > 25 ──
    if (rlsi < 20 && gex < -20 && vix > 25) {
        const metrics = { rlsi, gex, vix };
        for (const locale of CONFIG.LOCALES) {
            const text = getAlertText("TRIPLE_DANGER", locale, metrics);
            alerts.push({ ...text, id: "TRIPLE_DANGER", severity: "CRITICAL", metrics, color: "#ef4444", locale });
        }
    }

    // ── HIDDEN DIVERGENCE: RLSI high + Breadth weak ──
    if (rlsi > 70 && breadth < 40) {
        const metrics = { rlsi, breadth };
        for (const locale of CONFIG.LOCALES) {
            const text = getAlertText("HIDDEN_DIVERGENCE", locale, metrics);
            alerts.push({ ...text, id: "HIDDEN_DIVERGENCE", severity: "WARNING", metrics, color: "#f59e0b", locale });
        }
    }

    // ── SQUEEZE ALERT: Extreme squeeze + Short Gamma ──
    if (squeeze > 70 && gex < -10) {
        const metrics = { squeeze, gex };
        for (const locale of CONFIG.LOCALES) {
            const text = getAlertText("SQUEEZE_ALERT", locale, metrics);
            alerts.push({ ...text, id: "SQUEEZE_ALERT", severity: "HIGH", metrics, color: "#ef4444", locale });
        }
    }

    // ── FULL BULL: Strong RLSI + Long Gamma + Good Breadth ──
    if (rlsi > 70 && gex > 30 && breadth > 65) {
        const metrics = { rlsi, gex, breadth };
        for (const locale of CONFIG.LOCALES) {
            const text = getAlertText("FULL_BULL", locale, metrics);
            alerts.push({ ...text, id: "FULL_BULL", severity: "INFO", metrics, color: "#10b981", locale });
        }
    }

    // ── GEX FLIP: Gamma regime change ──
    const prevGex = lastSnapshots.ko?.gammaShield?.gexIndex ?? null;
    const prevNet = lastSnapshots.ko?.gammaShield?.netGex;
    const net = snapshot.gammaShield.netGex;
    if (Number.isFinite(prevGex) && ((prevNet > 0 && net < 0) || (prevNet < 0 && net > 0))) {
        const direction = net > 0 ? "SHORT → LONG" : "LONG → SHORT";
        const metrics = { prevGex, gex, direction };
        for (const locale of CONFIG.LOCALES) {
            const text = getAlertText("GEX_FLIP", locale, metrics);
            alerts.push({ ...text, id: "GEX_FLIP", severity: "HIGH", metrics: { prevGex, gex }, color: net > 0 ? "#10b981" : "#ef4444", locale });
        }
    }

    // Publish alerts (only new ones, per locale)
    for (const alert of alerts) {
        const dedupeKey = `${alert.id}_${alert.locale}`;
        if (lastAlertState[dedupeKey] && Date.now() - lastAlertState[dedupeKey] < 5 * 60 * 1000) {
            continue; // Dedupe: same alert within 5 minutes
        }
        lastAlertState[dedupeKey] = Date.now();

        await redisPub.publish(CONFIG.ALERT_CHANNEL, JSON.stringify(alert));
        console.log(`[CrossIntel] 🚨 ${alert.locale}: ${alert.title}`);
    }

    // Store latest alerts per locale
    for (const locale of CONFIG.LOCALES) {
        const localeAlerts = alerts.filter(a => a.locale === locale);
        if (localeAlerts.length > 0) {
            await redis.setex(`guardian:latest_alerts:${locale}`, 600, JSON.stringify(localeAlerts));
        }
    }
    // Also store default key for backward compat
    const koAlerts = alerts.filter(a => a.locale === "ko");
    if (koAlerts.length > 0) {
        await redis.setex("guardian:latest_alerts", 600, JSON.stringify(koAlerts));
    }

    return alerts;
}

// ══════════════════════════════════════════════════════════════
// EVENT IMPACT ENGINE — Economic Release + Gamma Shield Reaction
// ══════════════════════════════════════════════════════════════

let lastEventImpactCheck = 0;
/** fmp:econ-calendar 한 줄(date 'YYYY-MM-DD' · time 'HH:MM', 둘 다 UTC) → 발표 시점 UTC ms. 모양이 틀리면 null */
function fmpEventMs(evt) {
    const d = String((evt && evt.date) || "").trim();
    const t = String((evt && evt.time) || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{1,2}:\d{2}$/.test(t)) return null;
    const ms = Date.parse(`${d}T${t.padStart(5, "0")}:00Z`);
    return Number.isFinite(ms) ? ms : null;
}
/**
 * 지표 반응(GEX)을 잴 수 있는 발표인가 — 정규장 안(09:35~15:50 ET)에 나오는 것만.
 *   GEX 는 옵션 체결로 움직이는데 미국 주식 옵션은 09:30 ET 에 열린다 → 08:30 ET 지표(CPI·고용 등)는 발표 전후 GEX 가 같은 값이라
 *   «반응»을 잴 수 없다(이 엔진은 정규장 루프에서만 돈다 — 발표 5분 전 기록·2~10분 뒤 비교가 모두 정규장 안이어야 한다).
 */
function eventInRegularWindow(eventMs) {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(eventMs));
    const g = (t) => Number((p.find((x) => x.type === t) || {}).value);
    const m = g("hour") * 60 + g("minute");
    return m >= 9 * 60 + 35 && m <= 15 * 60 + 50;
}
let pendingEvent = null;   // Event we're watching

async function checkEventImpact(snapshot) {
    if (!Number.isFinite(snapshot?.gammaShield?.gexIndex)) return;
    const now = Date.now();

    // Only check every 30 seconds
    if (now - lastEventImpactCheck < 25 * 1000) return;
    lastEventImpactCheck = now;

    const currentGex = snapshot.gammaShield.gexIndex;

    // ── Phase 1: Check if any HIGH impact event is about to happen ──
    if (!pendingEvent) {
        try {
            const calRaw = await redis.get("fmp:econ-calendar");
            if (!calRaw) return;
            const calendar = JSON.parse(calRaw);
            const events = calendar.events || [];

            // Find next HIGH impact event within 10 minutes
            for (const evt of events) {
                if (evt.impact !== "HIGH") continue;

                // [2026-11-02 서머타임 종료 감사] fmp:econ-calendar 의 date·time 은 «UTC» 다(src/lib/fmpCalendarTime.ts 10/07 실측).
                //   예전엔 그 시각을 ET 분으로 읽어 지표 발표 4시간(EDT)·5시간(EST) 뒤의 GEX 변화를 «지표 반응»으로 알렸다.
                //   → 발표 시점을 UTC ms 로 만들어 지금과 비교한다(날짜 비교도 같은 ms 로 — ET/UTC 날짜 어긋남 없음).
                const eventMs = fmpEventMs(evt);
                if (eventMs == null || !eventInRegularWindow(eventMs)) continue;
                const diff = (eventMs - now) / 60000;

                // 5 minutes before event: capture pre-event GEX
                if (diff > 0 && diff <= 5) {
                    pendingEvent = {
                        name: evt.event,
                        eventMs,
                        estimate: evt.estimate,
                        preGex: currentGex, preNetGex: snapshot.gammaShield.netGex,
                        capturedAt: now,
                    };
                    preEventGexSnapshot = currentGex;
                    console.log(`[EventImpact] 📋 Pre-event GEX captured: ${currentGex.toFixed(0)} (${evt.event} in ${diff}min)`);
                    break;
                }
            }
        } catch (e) {
            console.warn("[EventImpact] Calendar read error:", e.message);
        }
        return;
    }

    // ── Phase 2: After event time, measure GEX reaction ──
    const timeSinceEvent = (now - pendingEvent.eventMs) / 60000;

    // Wait 2-10 minutes after event for GEX to react
    if (timeSinceEvent >= 2 && timeSinceEvent <= 10) {
        const gexDelta = currentGex - pendingEvent.preGex;
        const gexBefore = pendingEvent.preGex;
        const gexAfter = currentGex;
        const netBefore = pendingEvent.preNetGex, netAfter = snapshot.gammaShield.netGex;
        const regimeChange = (netBefore > 0 && netAfter < 0) || (netBefore < 0 && netAfter > 0);

        // Only fire if GEX moved significantly (>5pt)
        if (Math.abs(gexDelta) > 5) {
            // Get actual value from FMP (re-fetch calendar)
            let actualValue = "N/A";
            try {
                const calRaw = await redis.get("fmp:econ-calendar");
                if (calRaw) {
                    const cal = JSON.parse(calRaw);
                    const evt = (cal.events || []).find(e => e.event === pendingEvent.name && fmpEventMs(e) === pendingEvent.eventMs);
                    if (evt?.actual != null && evt.actual !== "" && evt.actual !== "--") {
                        actualValue = String(evt.actual);
                    }
                }
            } catch { }

            const metrics = {
                eventName: pendingEvent.name,
                actual: actualValue,
                estimate: pendingEvent.estimate || "N/A",
                gexBefore,
                gexAfter,
                gexDelta,
                regimeChange,
            };

            const severity = Math.abs(gexDelta) > 15 ? "CRITICAL" : regimeChange ? "HIGH" : "WARNING";

            // Publish EVENT_IMPACT alerts for all locales
            for (const locale of CONFIG.LOCALES) {
                const text = getAlertText("EVENT_IMPACT", locale, metrics);
                const alert = {
                    ...text,
                    id: "EVENT_IMPACT",
                    severity,
                    metrics: { gexBefore, gexAfter, gexDelta },
                    color: gexDelta < 0 ? "#ef4444" : "#10b981",
                    locale,
                };
                await redisPub.publish(CONFIG.ALERT_CHANNEL, JSON.stringify(alert));
                await redis.setex(`guardian:event_impact:${locale}`, 3600, JSON.stringify(alert));
                console.log(`[EventImpact] 🚨 ${locale}: ${text.title}`);
            }

            console.log(`[EventImpact] 📊 ${pendingEvent.name}: GEX ${gexBefore.toFixed(0)} → ${gexAfter.toFixed(0)} (Δ${gexDelta > 0 ? "+" : ""}${gexDelta.toFixed(0)})`);
        } else {
            console.log(`[EventImpact] ℹ️ ${pendingEvent.name}: GEX change minor (${gexDelta.toFixed(1)}pt), no alert`);
        }

        // Reset pending event
        pendingEvent = null;
        preEventGexSnapshot = null;
    }

    // Timeout: if 15 minutes passed without significant move, reset
    if (timeSinceEvent > 15) {
        console.log(`[EventImpact] ⏰ ${pendingEvent.name}: timeout, resetting`);
        pendingEvent = null;
        preEventGexSnapshot = null;
    }
}

// ══════════════════════════════════════════════════════════════
// RLSI HISTORY ACCUMULATOR
// ══════════════════════════════════════════════════════════════

async function appendRlsiHistory(snapshot) {
    if (!snapshot?.rlsi || snapshot.rlsi.session !== "REG") return;

    const score = Math.round(snapshot.rlsi.score);
    const now = new Date();
    const todayStr = now.toISOString().split("T")[0];

    let history = [];
    try {
        const raw = await redis.get(CONFIG.RLSI_HISTORY_KEY);
        if (raw) history = JSON.parse(raw);
    } catch { }

    // Auto-reset on new trading day
    if (history.length > 0) {
        const lastDate = history[0].time.split("T")[0];
        if (lastDate !== todayStr) {
            console.log(`[History] New trading day (${lastDate} → ${todayStr}), resetting RLSI history`);
            history = [];
        }
    }

    // Dedup: skip if within 2 minutes of last entry
    const lastEntry = history[history.length - 1];
    if (lastEntry) {
        const lastTime = new Date(lastEntry.time).getTime();
        if (now.getTime() - lastTime < 2 * 60 * 1000) return;
    }

    history.push({ time: now.toISOString(), score });

    // Cap at 78 entries (6.5h / 5min)
    if (history.length > 78) history = history.slice(-78);

    await redis.setex(CONFIG.RLSI_HISTORY_KEY, 24 * 60 * 60, JSON.stringify(history));
    console.log(`[History] RLSI entry: ${score} (total: ${history.length})`);
}

// ══════════════════════════════════════════════════════════════
// AI MORNING BRIEFING GENERATOR (08:00 ET Daily)
// Narrative-driven: News + Data woven into story via Claude
// [FIX] Redis-based dedup (not memory) + 1-hour window + retry until success
// ══════════════════════════════════════════════════════════════

// 오늘(ET)의 «진짜 AI» 브리핑이 없는 로케일 목록. 비면 ko/en/ja 모두 끝난 것이다.
async function briefingMissingLocales(etDateStr) {
    const missingLocales = [];
    for (const locale of CONFIG.LOCALES) {
        const existingRaw = await redis.get(`guardian:morning_briefing:v3:${locale}`);
        let existing = null;
        if (existingRaw) {
            try {
                existing = JSON.parse(existingRaw);
            } catch {
                existing = null;
            }
        }
        // ★ 「있다/없다」가 아니라 「진짜냐/땜빵이냐」로 본다.
        //   AI 실패 시 저장되는 템플릿(source: template / template-error)도 글자는 멀쩡해서
        //   usable 판정을 통과한다 → 예전엔 여기서 «다 됐다»가 되어 재시도가 죽었다.
        const isRealAi = existing && existing.source === "claude" && existing.degraded !== true;
        if (!existing || existing.date !== etDateStr || !isRealAi || !isBriefingUsableForLocale(locale, existing)) {
            missingLocales.push(locale);
        }
    }
    return missingLocales;
}

// 라우트가 저장한 오늘 진짜 AI 글이 ko/en/ja 전부 있나 — 읽기 실패는 «없다»로 본다(템플릿 폴백은 계속 진행)
async function savedRealAiAlready(etDateStr) {
    try {
        const missing = await briefingMissingLocales(etDateStr);
        if (missing.length === 0) {
            console.log("[Briefing] ✅ 라우트가 이미 오늘 AI 브리핑(ko/en/ja)을 저장했다 — 응답만 놓침. 재시도·템플릿 저장을 건너뜀");
            return true;
        }
    } catch { /* 읽기 실패 = 모른다 */ }
    return false;
}

async function generateMorningBriefing() {
    const { hour, isWeekend } = getETNow();
    if (isWeekend) return;

    // [FIX] 08:00~08:59 ET window (was 08:00~08:05 — too narrow, single failure killed the day)
    // ★ [2026-09-10] 그래도 좁았다. 한 시간 안에 Bedrock 이 계속 막히면(스로틀 폭주 때 실제로 그랬다)
    //   그날은 끝이었다. 게다가 아래 폴백 저장이 «오늘 것이 있다»를 만들어 남은 시도까지 전부 건너뛰었다.
    //   → 창을 08~15 ET(장 마감까지) 로 넓히고, 폴백은 아래 판정에서 «없는 것»으로 친다.
    //     대표가 본 장면이 «저녁까지 템플릿»이었으므로 아침에만 고쳐선 안 된다.
    //     비용은 아래 게이트(10분 간격·하루 12사이클)가 묶는다.
    if (hour < 8 || hour > 15) return;

    const now = new Date();
    const etDateStr = now.toLocaleDateString("en-US", { timeZone: "America/New_York" });

    // Check all locale caches. A single Korean briefing is not enough: the app
    // must have clean ko/en/ja text before the daily job is considered complete.
    try {
        const missingLocales = await briefingMissingLocales(etDateStr);
        if (missingLocales.length === 0) return;
        console.log(`[Briefing] Regenerating; missing/stale/contaminated/degraded locales: ${missingLocales.join(", ")}`);
    } catch (e) {
        console.warn("[Briefing] Redis check error (will attempt generation):", e.message);
    }

    // ══════════════════════════════════════════════════════════
    // ★ [2026-09-10] 재시도 고삐.
    //
    //   창을 08~11 ET 로 넓히고 «폴백=미생성» 으로 판정을 바꾸자 새 위험이 생겼다 —
    //   메인 루프는 30초마다 돌기 때문에, Bedrock 이 계속 막히면 4시간 동안
    //   480회 × 3재시도 = 1,440콜을 때리게 된다. 그건 우리가 방금 없앤 스로틀 폭주다.
    //   → «10분에 한 번, 하루 12사이클»로 묶는다. 실패해도 커버는 4시간 내내 유지되고,
    //     비용은 최악의 경우에도 36콜을 넘지 않는다.
    // ══════════════════════════════════════════════════════════
    const GATE_KEY = `briefing:worker:gate:${etDateStr}`;
    const GATE_MIN_GAP_MS = 10 * 60 * 1000;
    const GATE_MAX_TRIES = 12;
    let gate = { last: 0, tries: 0 };
    try {
        const raw = await redis.get(GATE_KEY);
        if (raw) gate = JSON.parse(raw);
    } catch { /* 게이트를 못 읽으면 시도는 한다 — 브리핑이 없는 게 더 나쁘다 */ }

    if (gate.tries >= GATE_MAX_TRIES) {
        console.warn(`[Briefing] ⛔ 오늘 재생성 시도 ${gate.tries}회로 상한 도달 — 더 두드리지 않는다`);
        return;
    }
    if (gate.last && Date.now() - gate.last < GATE_MIN_GAP_MS) return;

    gate = { last: Date.now(), tries: (gate.tries || 0) + 1 };
    try {
        await redis.setex(GATE_KEY, 12 * 60 * 60, JSON.stringify(gate));
    } catch { /* 기록 실패는 치명적이지 않다 */ }

    console.log(`[Briefing] 🌅 Generating narrative morning briefing... (cycle ${gate.tries}/${GATE_MAX_TRIES})`);

    // Get current snapshot from Redis
    const snapshotRaw = await redis.get(`${CONFIG.SNAPSHOT_KEY_PREFIX}ko`);
    const snapshot = snapshotRaw ? JSON.parse(snapshotRaw) : null;

    // Get RLSI history
    const historyRaw = await redis.get(CONFIG.RLSI_HISTORY_KEY);
    const rlsiHistory = historyRaw ? JSON.parse(historyRaw) : [];

    // ══════════════════════════════════════════════════════════
    // RETRY LOGIC: 3 attempts with exponential backoff
    // Attempt 1: immediate, Attempt 2: +15s, Attempt 3: +30s
    // Total window: ~60s — well within PRE session
    // ══════════════════════════════════════════════════════════
    const MAX_RETRIES = 3;
    const RETRY_DELAYS = [0, 15000, 30000]; // ms delays before each attempt
    let lastError = null;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        if (attempt > 1) {
            const delay = RETRY_DELAYS[attempt - 1] || 30000;
            console.log(`[Briefing] ⏳ Retry ${attempt}/${MAX_RETRIES} in ${delay / 1000}s...`);
            await new Promise(resolve => setTimeout(resolve, delay));
            // 라우트가 저장은 끝냈는데 응답만 못 받았다면(타임아웃) 다시 부르지 않는다 — 크레딧 이중 지출·덮어쓰기 방지
            if (await savedRealAiAlready(etDateStr)) return;
        }

        try {
            const apiUrl = `${CONFIG.VERCEL_API_URL}/api/guardian/briefing/generate`;

            // 1. Vercel 라우트가 생성한다 — 크레딧 Haiku 5.5 → Bedrock Haiku 4.5 사다리, 날짜 앵커, 금융 공통어, 출구 가드.
            //    라우트는 같은 Redis 키(guardian:morning_briefing:v3:{ko,en,ja} · guardian:morning_briefing:v3)에 직접 저장도 한다.
            //    (예전: 프롬프트만 받아 이 머신에서 Bedrock 을 불렀는데 Node 16 이라 SDK 가 없어 매 시도 실패했다.)
            const result = await postJSON(apiUrl, { snapshot, rlsiHistory }, BRIEFING_ROUTE_TIMEOUT_MS);

            // 2. 진짜 AI 글인가 — 템플릿(degraded · template-error · template-validation)이면 던져 재시도 루프가 받게 한다
            const { texts: briefingTexts, newsCount, calendarCount, elapsedMs } = readBriefingRouteResult(result);

            // 3. 저장 — 라우트의 저장본과 같은 모양을 한 번 더 쓴다(라우트의 쓰기가 Upstash 폴백으로 갔어도 앱·푸시·자가복구가 읽는 ElastiCache 에는 반드시 있게)
            const generatedAt = new Date().toISOString();
            for (const locale of CONFIG.LOCALES) {
                const briefing = {
                    date: etDateStr,
                    generatedAt,
                    briefing: briefingTexts[locale] || briefingTexts.en,
                    source: "claude",
                    degraded: false,
                    newsCount,
                    calendarCount,
                };
                await redis.setex(`guardian:morning_briefing:v3:${locale}`, 24 * 60 * 60, JSON.stringify(briefing));
                await redis.setex(`guardian:morning_briefing:v3:lastgood:${locale}`, 7 * 24 * 60 * 60, JSON.stringify(briefing));
            }

            // Also store default key (backward compat)
            await redis.setex("guardian:morning_briefing:v3", 24 * 60 * 60, JSON.stringify({
                date: etDateStr,
                generatedAt,
                text: briefingTexts.ko || briefingTexts.en,
                briefing: briefingTexts.ko || briefingTexts.en,
                source: "claude",
                degraded: false,
                preMarket: {
                    preMarketRlsi: snapshot?.rlsi?.score || null,
                    gexIndex: snapshot?.gammaShield?.gexIndex ?? null,
                    vix: snapshot?.rlsi?.components?.vix || null,
                },
            }));

            // 4. Publish to WebSocket clients
            for (const locale of CONFIG.LOCALES) {
                await redisPub.publish(CONFIG.UPDATE_CHANNEL, JSON.stringify({
                    locale,
                    type: "morning_briefing",
                    briefing: briefingTexts[locale],
                    timestamp: new Date().toISOString(),
                }));
            }

            console.log(`[Briefing] ✅ Narrative briefing generated on attempt ${attempt}/${MAX_RETRIES} (${newsCount} news, ${calendarCount} calendar) in ${elapsedMs}ms`);
            return; // SUCCESS — exit retry loop

        } catch (e) {
            lastError = e;
            console.error(`[Briefing] ❌ Attempt ${attempt}/${MAX_RETRIES} failed:`, e.message);
        }
    }

    // ══════════════════════════════════════════════════════════
    // ALL RETRIES EXHAUSTED — Use data-driven template fallback
    // Users should NEVER see "temporarily unavailable"
    // ══════════════════════════════════════════════════════════
    console.error(`[Briefing] 🔴 All ${MAX_RETRIES} attempts failed. Using template fallback. Last error:`, lastError?.message);
    // 라우트가 이미 진짜 AI 글을 저장했다면(응답만 놓친 경우) 템플릿으로 덮지 않는다
    if (await savedRealAiAlready(etDateStr)) return;

    try {
        const fallbackTexts = generateFallbackBriefing(snapshot, etDateStr);
        for (const locale of CONFIG.LOCALES) {
            await redis.setex(`guardian:morning_briefing:v3:${locale}`, 24 * 60 * 60, JSON.stringify({
                date: etDateStr,
                generatedAt: new Date().toISOString(),
                briefing: fallbackTexts[locale] || fallbackTexts.en,
                source: "template",
                // ★ 읽는 쪽(앱·헬스체크)과 다음 시도가 «이건 땜빵»임을 알아야 교체가 일어난다.
                degraded: true,
            }));
        }
        await redis.setex("guardian:morning_briefing:v3", 24 * 60 * 60, JSON.stringify({
            date: etDateStr,
            generatedAt: new Date().toISOString(),
            text: fallbackTexts.ko || fallbackTexts.en,
            briefing: fallbackTexts.ko || fallbackTexts.en,
            source: "template",
            degraded: true,
        }));
        console.log("[Briefing] ⚠️ Template fallback saved (users will see data-driven briefing, not an error)");
    } catch (fallbackErr) {
        console.error("[Briefing] 🔴 Even template fallback failed:", fallbackErr.message);
    }
}

function generateFallbackBriefing(snapshot, dateStr) {
    // Generate locale-aware readable briefings (not raw data dumps)
    const rlsi = snapshot?.rlsi?.score ?? null;
    const vix = snapshot?.rlsi?.components?.vix ?? null;
    const gex = snapshot?.gammaShield?.gexIndex ?? null;
    const squeeze = snapshot?.gammaShield?.squeezeRisk ?? null;
    const breadth = snapshot?.breadth?.breadthPct ?? null;
    const regime = snapshot?.tripleA?.regime ?? "N/A";

    // Risk assessment
    const riskLevel = rlsi != null
        ? (rlsi >= 70 ? "low" : rlsi >= 45 ? "moderate" : rlsi >= 25 ? "elevated" : "high")
        : "unknown";

    // Sectors
    const sectors = (snapshot?.sectors || [])
        .sort((a, b) => Math.abs(b.change || 0) - Math.abs(a.change || 0))
        .slice(0, 3)
        .map(s => `${sectorNameForBriefing(s)}(${s.change >= 0 ? "+" : ""}${(s.change || 0).toFixed(1)}%)`)
        .join(", ");

    const net = snapshot?.gammaShield?.netGex;
    const gammaDesc = Number.isFinite(net) && net !== 0 ? (net > 0 ? "롱 감마" : "숏 감마") : null;
    const gammaDescEN = Number.isFinite(net) && net !== 0 ? (net > 0 ? "long gamma" : "short gamma") : null;
    const gammaDescJA = Number.isFinite(net) && net !== 0 ? (net > 0 ? "ロングガンマ" : "ショートガンマ") : null;

    return {
        ko: [
            `프리마켓 시장 상태 요약 (${dateStr}).`,
            rlsi != null ? `종합 시장 건강도(RLSI) ${rlsi.toFixed(0)}으로 ${riskLevel === "low" ? "안정적" : riskLevel === "moderate" ? "보통" : riskLevel === "elevated" ? "주의" : "위험"} 구간에서 관찰됨.` : "",
            vix != null ? `VIX ${vix.toFixed(1)} 수준${vix > 25 ? "으로 변동성 확대 구간" : vix > 20 ? "으로 경계 구간" : "으로 안정 구간"}에 위치.` : "",
            gammaDesc && gex != null ? `감마 체제 ${gammaDesc} (GEX ${gex.toFixed(0)})${squeeze != null && squeeze > 50 ? `, 스퀴즈 리스크 ${squeeze.toFixed(0)}%로 주의 필요` : ""}.` : "",
            breadth != null ? `시장 참여폭 ${breadth.toFixed(0)}%로 ${breadth >= 60 ? "양호한 매수세" : breadth >= 45 ? "혼조세" : "약세 참여"} 관찰됨.` : "",
            sectors ? `주요 움직임 섹터: ${sectors}.` : "",
        ].filter(Boolean).join(" "),
        en: [
            `Pre-market conditions as of ${dateStr}.`,
            rlsi != null ? `Market health (RLSI) at ${rlsi.toFixed(0)}, indicating ${riskLevel} risk levels.` : "",
            vix != null ? `VIX at ${vix.toFixed(1)}${vix > 25 ? " signaling elevated volatility" : vix > 20 ? " in cautionary territory" : " in stable range"}.` : "",
            gammaDescEN && gex != null ? `Gamma regime in ${gammaDescEN} (GEX ${gex.toFixed(0)})${squeeze != null && squeeze > 50 ? ` with squeeze risk at ${squeeze.toFixed(0)}%` : ""}.` : "",
            breadth != null ? `Market breadth at ${breadth.toFixed(0)}% showing ${breadth >= 60 ? "healthy participation" : breadth >= 45 ? "mixed conditions" : "weak participation"}.` : "",
            sectors ? `Notable sector moves: ${sectors}.` : "",
        ].filter(Boolean).join(" "),
        ja: [
            `プレマーケット市場状況 (${dateStr}).`,
            rlsi != null ? `市場健全性(RLSI) ${rlsi.toFixed(0)}で${riskLevel === "low" ? "安定的" : riskLevel === "moderate" ? "中立" : riskLevel === "elevated" ? "注意" : "警戒"}な水準が観測.` : "",
            vix != null ? `VIX ${vix.toFixed(1)}${vix > 25 ? "でボラティリティ拡大" : vix > 20 ? "で警戒圏" : "で安定圏"}に位置.` : "",
            gammaDescJA && gex != null ? `ガンマ体制${gammaDescJA} (GEX ${gex.toFixed(0)})${squeeze != null && squeeze > 50 ? `、スクイーズリスク${squeeze.toFixed(0)}%` : ""}.` : "",
            breadth != null ? `市場参加幅${breadth.toFixed(0)}%で${breadth >= 60 ? "良好な買い参加" : breadth >= 45 ? "混在" : "弱い参加"}が観測.` : "",
        ].filter(Boolean).join(" "),
    };
}

// ══════════════════════════════════════════════════════════════
// MAIN LOOP
// ══════════════════════════════════════════════════════════════

let isRunning = false;
let lastDynamoWrite = 0;

async function mainLoop() {
    if (isRunning) {
        console.log("[Worker] ⏭️ Skipping — previous cycle still running");
        return;
    }
    isRunning = true;

    try {
        const { session } = getETNow();
        const isActive = session === "REG" || session === "PRE";

        // Harvest all locales (ko first, then en/ja in parallel)
        const koSnapshot = await harvestGuardianData("ko");

        // [FIX] Always harvest en/ja — users visit Guardian page in all locales at all times.
        // Previously only harvested during REG/PRE, causing en/ja cache to expire on weekends.
        Promise.all([
            harvestGuardianData("en"),
            harvestGuardianData("ja"),
        ]).catch((e) => console.warn("[Worker] Secondary locale harvest failed:", e.message));

        // Cross-intelligence alerts (based on ko snapshot)
        if (koSnapshot && session === "REG") {
            await runCrossIntelligence(koSnapshot);
            await appendRlsiHistory(koSnapshot);
            await checkEventImpact(koSnapshot); // Event Impact: GEX reaction to economic releases

            // DynamoDB history write (every 5 min during REG)
            if (dynamo && (!lastDynamoWrite || Date.now() - lastDynamoWrite > CONFIG.HISTORY_INTERVAL_MS)) {
                try {
                    await dynamo.writeSnapshot(koSnapshot);
                    lastDynamoWrite = Date.now();
                } catch (e) {
                    console.warn("[Worker] DynamoDB write failed:", e.message);
                }
            }
        }

        // Morning briefing — 창(08~11 ET)은 generateMorningBriefing 안에서 정한다.
        // PRE 는 09:30 에 끝나므로 여기서 PRE 로 묶으면 09:30 이후 복구 시도가 통째로 사라진다.
        if (session === "PRE" || session === "REG") {
            await generateMorningBriefing().catch(e =>
                console.warn("[Worker] Morning briefing error:", e.message)
            );
        }

    } catch (err) {
        console.error("[Worker] Main loop error:", err.message);
    } finally {
        isRunning = false;
    }
}

// ══════════════════════════════════════════════════════════════
// HEALTH CHECK SERVER (port 8083)
// ══════════════════════════════════════════════════════════════

const healthServer = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/health") {
        const { session } = getETNow();
        const ping = await redis.ping().catch(() => "FAIL");
        res.writeHead(200);
        res.end(JSON.stringify({
            status: "ok",
            service: "guardian-worker",
            redis: ping,
            session,
            consecutiveErrors,
            uptime: process.uptime(),
            lastHarvest: lastSnapshots.ko?._workerTimestamp || null,
        }));
    } else {
        res.writeHead(404);
        res.end(JSON.stringify({ error: "Not found" }));
    }
});

// ══════════════════════════════════════════════════════════════
// STARTUP
// ══════════════════════════════════════════════════════════════

async function start() {
    console.log("═══════════════════════════════════════════════");
    console.log("  SIGNUM HQ — Guardian Background Worker v2.0  ");
    console.log("═══════════════════════════════════════════════");
    console.log(`  ElastiCache: ${CONFIG.ELASTICACHE_HOST}:${CONFIG.ELASTICACHE_PORT}`);
    console.log(`  Vercel API:  ${CONFIG.VERCEL_API_URL}`);
    console.log(`  REG interval: ${CONFIG.REG_INTERVAL_MS / 1000}s`);
    console.log(`  EXT interval: ${CONFIG.EXT_INTERVAL_MS / 1000}s`);
    console.log("═══════════════════════════════════════════════");

    // Health server
    healthServer.listen(8083, () => console.log("[Worker] Health server on :8083"));

    // Init DynamoDB table
    if (dynamo) {
        try {
            await dynamo.ensureTable();
            console.log("[Worker] DynamoDB history table ready");
        } catch (e) {
            console.warn("[Worker] DynamoDB table init failed (will retry):", e.message);
        }
    }

    // Initial harvest immediately
    await mainLoop();

    // Adaptive interval based on session
    const scheduleNext = () => {
        const { session } = getETNow();
        const interval = (session === "REG" || session === "PRE")
            ? CONFIG.REG_INTERVAL_MS
            : CONFIG.EXT_INTERVAL_MS;

        setTimeout(async () => {
            await mainLoop();
            scheduleNext();
        }, interval);
    };

    scheduleNext();
}

// Graceful shutdown
process.on("SIGINT", () => {
    console.log("\n[Worker] Shutting down...");
    redis.quit();
    redisPub.quit();
    healthServer.close();
    process.exit(0);
});

process.on("SIGTERM", () => {
    console.log("\n[Worker] SIGTERM received, shutting down...");
    redis.quit();
    redisPub.quit();
    healthServer.close();
    process.exit(0);
});

start().catch((err) => {
    console.error("[Worker] Failed to start:", err);
    process.exit(1);
});
