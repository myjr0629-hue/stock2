// ============================================================================
// EC2 Redis HTTP proxy — ElastiCache behind a bearer-authenticated HTTP API.
// Deployed at /opt/signum-ws/redis-proxy.js (pm2 name: redis-proxy, Node 16).
//
// Security model (2026-09-16 hardening — .agent/ALPHA_SCORE_FULL_REPORT §7):
//   • REDIS_PROXY_KEY is REQUIRED. There is no built-in default any more; a
//     missing key exits at startup (fail closed) instead of silently accepting
//     a token that was printed in docs and 49 source files.
//   • REDIS_PROXY_KEY_PREV (optional) is accepted during a rotation window so
//     Vercel/Lambda/cron can move to the new key without a read gap. Remove it
//     from the env file and restart once every consumer has switched.
//   • Writes to `trade:*` (killswitch, auto config, the real-money arm key)
//     from a REMOTE client must carry an HMAC over the request, signed with
//     EXECUTOR_SECRET — the same secret and header scheme the Toss executor
//     uses (X-Exec-Ts + X-Exec-Sign = HMAC_SHA256(secret, ts + "." + rawBody),
//     ±30s replay window). The bearer key alone can no longer touch trade:*.
//     Loopback clients (the resident engine on this box) are exempt because
//     they already hold the key files; set REDIS_PROXY_TRUST_LOOPBACK=0 if
//     this proxy is ever fronted by nginx on the same host.
//   • Values are never logged; rejected requests are logged with peer + path.
//
// Config is read from process.env first, then from the .env file next to
// this script (/opt/signum-ws/.env) so a pm2 resurrect without env still
// starts with the right key. No dotenv dependency (box has none).
// ============================================================================
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Redis = require("ioredis");

// ── .env (next to the script) → process.env, without overriding real env ──
(function loadEnvFile() {
    const p = process.env.REDIS_PROXY_ENV_FILE || path.join(__dirname, ".env");
    try {
        for (const line of fs.readFileSync(p, "utf8").split("\n")) {
            const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
            if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
        }
    } catch { /* no file: env only */ }
})();

// ── Configuration ──
const PORT = parseInt(process.env.REDIS_PROXY_PORT || "8081", 10);
const BIND = process.env.REDIS_PROXY_BIND || "0.0.0.0";
const ELASTICACHE_HOST = process.env.ELASTICACHE_HOST || "signum-redis.dhzfzt.0001.use1.cache.amazonaws.com";
const ELASTICACHE_PORT = parseInt(process.env.ELASTICACHE_PORT || "6379", 10);
const TRUST_LOOPBACK = (process.env.REDIS_PROXY_TRUST_LOOPBACK || "1") !== "0";
const REPLAY_WINDOW_MS = 30_000;
const PROTECTED_KEY = /^trade:/;

const ACCEPTED_KEYS = [process.env.REDIS_PROXY_KEY, process.env.REDIS_PROXY_KEY_PREV]
    .map((k) => (k || "").trim())
    .filter((k) => k.length >= 16);
if (!process.env.REDIS_PROXY_KEY || process.env.REDIS_PROXY_KEY.trim().length < 16) {
    console.error("[Redis Proxy] FATAL: REDIS_PROXY_KEY is missing or shorter than 16 chars — refusing to start (fail closed).");
    process.exit(1);
}
if (ACCEPTED_KEYS.length > 1) {
    console.warn("[Redis Proxy] rotation window: REDIS_PROXY_KEY_PREV is still accepted — remove it once all consumers use the new key");
}
const WRITE_SECRET = (process.env.EXECUTOR_SECRET || "").trim();
if (!WRITE_SECRET) {
    console.warn("[Redis Proxy] EXECUTOR_SECRET not set — remote trade:* writes will be REJECTED until it is configured");
}

const redis = new Redis({ host: ELASTICACHE_HOST, port: ELASTICACHE_PORT, maxRetriesPerRequest: 2 });
redis.on("connect", () => console.log(`[Redis Proxy] Connected to ElastiCache ${ELASTICACHE_HOST}:${ELASTICACHE_PORT}`));
redis.on("error", (e) => console.error("[Redis Proxy] Redis error:", e.message));

// ★ 2026-11-06 T56c — 같은 키 동시 GET 합치기 + 큰 값(≥256KB) 2초 메모 (근거: scripts/lib/redis-read-coalescer.js 머리말).
//   모듈이 없으면(배포 누락) 예전처럼 매 요청 직접 읽는다 — 프록시가 못 뜨는 일은 없게.
const coalescer = (() => {
    for (const p of ["./redis-read-coalescer", "./lib/redis-read-coalescer"]) {
        try { return require(p).createReadCoalescer(); } catch (e) { if (e && e.code !== "MODULE_NOT_FOUND") console.error("[Redis Proxy] coalescer load failed:", e.message); }
    }
    console.warn("[Redis Proxy] read coalescer unavailable — direct reads");
    return null;
})();
if (coalescer) setInterval(() => coalescer.sweep(), 10_000).unref();

// ── helpers ──
function safeEqual(a, b) {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    if (x.length !== y.length) return false;
    try { return crypto.timingSafeEqual(x, y); } catch { return false; }
}
function bearerOk(req) {
    const auth = req.headers["authorization"] || "";
    if (!auth.startsWith("Bearer ")) return false;
    const token = auth.slice(7).trim();
    return ACCEPTED_KEYS.some((k) => safeEqual(k, token));
}
function isLoopback(req) {
    const ip = (req.socket && req.socket.remoteAddress) || "";
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}
// Same scheme as scripts/ec2-toss-executor.js verify(): X-Exec-Ts + X-Exec-Sign
function writeSignatureOk(req, raw) {
    if (!WRITE_SECRET) return false;
    const ts = req.headers["x-exec-ts"];
    const sign = req.headers["x-exec-sign"];
    if (!ts || !sign) return false;
    if (!/^\d+$/.test(String(ts)) || Math.abs(Date.now() - Number(ts)) > REPLAY_WINDOW_MS) return false;
    const h = crypto.createHmac("sha256", WRITE_SECRET).update(String(ts) + "." + raw).digest("hex");
    return safeEqual(h, sign);
}
// Protected writes: loopback (trusted) OR a valid HMAC over the raw request.
function writeAllowed(req, raw, keys) {
    if (!keys.some((k) => PROTECTED_KEY.test(String(k)))) return true;
    if (TRUST_LOOPBACK && isLoopback(req)) return true;
    return writeSignatureOk(req, raw);
}
function deny(req, res, code, msg) {
    console.warn(`[Redis Proxy] ${code} ${msg} peer=${(req.socket && req.socket.remoteAddress) || "?"} ${req.method} ${req.url.split("?")[0]}`);
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: msg }));
}
async function readBody(req) {
    // ★ 2026-09-18 — 청크마다 문자열로 바꾸면(`body += chunk`) TCP 청크 경계에 걸린
    //   다바이트 UTF-8 글자(한·일·이모지)가 U+FFFD 로 깨진 채 ElastiCache 에 «쓰기 시점»에
    //   박혔다. 실측: 한글 4.7KB·7KB·18.8KB·28KB 페이로드 깨짐, 1.2KB·2.3KB·9.4KB 는 멀쩡
    //   (경계 위치에 따라 비결정적). 바이트를 다 모은 뒤 한 번에 디코드한다.
    //   HMAC(writeAllowed) 는 이 문자열을 서명하므로, 클라이언트가 보낸 원문과 바이트 단위로
    //   동일해져 비ASCII trade:* 페이로드의 서명 불일치도 함께 사라진다.
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8");
}

// Keep identical to src/services/redisClient.ts. This script remains standalone on EC2.
const ASOF_CAS_LUA = `
local incoming = cjson.decode(ARGV[1])
local raw = redis.call('GET', KEYS[1])
if raw then
    local ok, previous = pcall(cjson.decode, raw)
    if ok and type(previous) == 'table' and type(previous.value) == 'number'
        and type(previous.asOf) == 'string' and previous.asOf >= incoming.asOf then
        if previous.asOf == incoming.asOf then
            redis.call('EXPIRE', KEYS[1], ARGV[2])
        end
        return 0
    end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return 1
`;

// Keep identical to src/services/redisClient.ts. Fixed script, cash-close keys only.
const FUTURES_CASH_CLOSE_LUA = `
local incoming = cjson.decode(ARGV[1])
local close = tonumber(ARGV[3])
local function at(value)
    if type(value) ~= 'string' or not string.match(value, '^%d%d%d%d%-%d%d%-%d%dT%d%d:%d%d:%d%d%.%d%d%dZ$')
        or string.sub(value, 1, 10) ~= incoming.sessionDate then return nil end
    local hour = tonumber(string.sub(value, 12, 13))
    local minute = tonumber(string.sub(value, 15, 16))
    local second = tonumber(string.sub(value, 18, 19))
    if hour > 23 or minute > 59 or second > 59 then return nil end
    return hour * 3600000 + minute * 60000 + second * 1000 + tonumber(string.sub(value, 21, 23))
end
local raw = redis.call('GET', KEYS[1])
if raw then
    local ok, previous = pcall(cjson.decode, raw)
    if ok and type(previous) == 'table' and previous.symbol == incoming.symbol
        and previous.sessionDate == incoming.sessionDate and type(previous.price) == 'number'
        and previous.price > 0 and previous.price < math.huge then
        local previousAt = at(previous.asOf)
        if previousAt then
            local oldDistance = math.abs(previousAt - close)
            local newDistance = math.abs(at(incoming.asOf) - close)
            if oldDistance <= 180000 and (oldDistance < newDistance
                or (oldDistance == newDistance and previous.asOf <= incoming.asOf)) then return 0 end
        end
    end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return 1
`;
function validCashCloseWrite(key, value, closeAt, ttl) {
    const canonical = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)
        && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
    return !!value && (value.symbol === 'NQ=F' || value.symbol === 'ES=F')
        && typeof value.sessionDate === 'string'
        && key === `yahoo:cash-close:${value.symbol === 'NQ=F' ? 'nq' : 'es'}:${value.sessionDate}`
        && typeof value.price === 'number' && Number.isFinite(value.price) && value.price > 0
        && canonical(value.asOf) && canonical(closeAt)
        && value.asOf.slice(0, 10) === value.sessionDate && closeAt.slice(0, 10) === value.sessionDate
        && /T(?:17|18|20|21):00:00\.000Z$/.test(closeAt)
        && Math.abs(Date.parse(value.asOf) - Date.parse(closeAt)) <= 180000
        && Number.isInteger(ttl) && ttl >= 1 && ttl <= 2_147_483_647;
}

const NIGHT_CAS_LUA = `
local current = redis.call('GET', KEYS[1]) or ''
if current ~= ARGV[1] then return 0 end
if ARGV[2] == '' then
    redis.call('DEL', KEYS[1])
else
    redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
end
return 1
`;

// ── HTTP Server ──
const server = http.createServer(async (req, res) => {
    // CORS
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Exec-Ts, X-Exec-Sign");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

    // Auth check
    if (!bearerOk(req)) { deny(req, res, 401, "Unauthorized"); return; }

    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const path_ = url.pathname;
    const gone = () => !!(req.socket && req.socket.destroyed);   // 호출자가 시간 초과로 끊었는가(대기열 읽기 건너뛰기)

    try {
        // GET /get?key=xxx
        if (path_ === "/get" && req.method === "GET") {
            const key = url.searchParams.get("key");
            if (!key) { res.writeHead(400); res.end(JSON.stringify({ error: "key required" })); return; }
            const read = async () => { const val = await redis.get(key); return JSON.stringify({ result: val ? JSON.parse(val) : null }); };
            const body = coalescer ? await coalescer.get(key, read, gone) : await read();
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(body);
            return;
        }

        if (path_ === "/night-cas" && req.method === "POST") {
            const { key, expected, next, ttl } = JSON.parse(await readBody(req));
            const match = typeof key === 'string' && /^app:night:v2:\d{4}-\d{2}-\d{2}:[A-Z][A-Z0-9.-]{0,9}(:lock:owner)?$/.exec(key);
            const lease = match && !!match[1];
            if (!match || !Number.isInteger(ttl) || ttl < 1 || ttl > (lease ? 5 : 86400)
                || (lease ? ![expected, next].every(v => v === null || typeof v === 'string')
                    : !next || !Number.isFinite(next.fetchedAt))) {
                res.writeHead(400); res.end(JSON.stringify({ error: "invalid night update" })); return;
            }
            if (coalescer) coalescer.invalidate([key]);
            const result = await redis.eval(NIGHT_CAS_LUA, 1, key, expected === null ? '' : JSON.stringify(expected),
                next === null ? '' : JSON.stringify(next), ttl);
            if (coalescer) coalescer.invalidate([key]);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ result }));
            return;
        }

        // POST /set-if-newer: fixed Lua only, scoped to macro v2 (no arbitrary EVAL).
        if (path_ === "/set-if-newer" && req.method === "POST") {
            const body = await readBody(req);
            const { key, value, ttl } = JSON.parse(body);
            const date = value && value.asOf;
            if (typeof key !== "string" || !key.startsWith("macro:economy:lastgood:v2:")
                || !value || typeof value.value !== "number" || !Number.isFinite(value.value)
                || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
                || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))
                || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
                || !Number.isInteger(ttl) || ttl < 1 || ttl > 2_147_483_647) {
                res.writeHead(400); res.end(JSON.stringify({ error: "invalid macro CAS record" })); return;
            }
            if (coalescer) coalescer.invalidate([key]);
            const result = await redis.eval(ASOF_CAS_LUA, 1, key, JSON.stringify(value), ttl);
            if (coalescer) coalescer.invalidate([key]);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ result }));
            return;
        }

        // No arbitrary script or key: the proxy and Upstash use the same atomic selection.
        if (path_ === "/set-futures-cash-close" && req.method === "POST") {
            const { key, value, closeAt, ttl } = JSON.parse(await readBody(req));
            if (!validCashCloseWrite(key, value, closeAt, ttl)) {
                res.writeHead(400); res.end(JSON.stringify({ error: "invalid futures cash-close record" })); return;
            }
            if (coalescer) coalescer.invalidate([key]);
            const result = await redis.eval(FUTURES_CASH_CLOSE_LUA, 1, key, JSON.stringify(value), ttl, Date.parse(closeAt) % 86400000);
            if (coalescer) coalescer.invalidate([key]);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ result }));
            return;
        }

        // POST /set  body: { key, value, ttl? }
        if (path_ === "/set" && req.method === "POST") {
            const body = await readBody(req);
            const { key, value, ttl } = JSON.parse(body);
            if (!key) { res.writeHead(400); res.end(JSON.stringify({ error: "key required" })); return; }
            if (!writeAllowed(req, body, [key])) { deny(req, res, 403, "trade:* writes require a signed request"); return; }
            const serialized = JSON.stringify(value);
            if (coalescer) coalescer.invalidate([key]);
            if (ttl) await redis.setex(key, ttl, serialized);
            else await redis.set(key, serialized);
            if (coalescer) coalescer.invalidate([key]);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        // GET /mget?keys=key1,key2,key3
        if (path_ === "/mget" && req.method === "GET") {
            const keysParam = url.searchParams.get("keys");
            if (!keysParam) { res.writeHead(400); res.end(JSON.stringify({ error: "keys required" })); return; }
            const keys = keysParam.split(",");
            const read = async () => { const vals = await redis.mget(...keys); return JSON.stringify({ results: vals.map(v => v ? JSON.parse(v) : null) }); };
            const body = coalescer ? await coalescer.mget(keys, read, gone) : await read();
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(body);
            return;
        }

        // POST /mset  body: { items: [{ key, value, ttl? }, ...] }
        // Batch SET via Redis pipeline — used by Lambda for efficient bulk writes
        if (path_ === "/mset" && req.method === "POST") {
            const body = await readBody(req);
            const { items } = JSON.parse(body);
            if (!items || !Array.isArray(items)) { res.writeHead(400); res.end(JSON.stringify({ error: "items array required" })); return; }
            if (!writeAllowed(req, body, items.map((i) => i && i.key))) { deny(req, res, 403, "trade:* writes require a signed request"); return; }
            const pipeline = redis.pipeline();
            for (const { key, value, ttl } of items) {
                const serialized = JSON.stringify(value);
                if (ttl) pipeline.setex(key, ttl, serialized);
                else pipeline.set(key, serialized);
            }
            const written = items.map((i) => i && i.key);
            if (coalescer) coalescer.invalidate(written);
            await pipeline.exec();
            if (coalescer) coalescer.invalidate(written);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, count: items.length }));
            return;
        }

        // DELETE /del?key=xxx  (protected keys: sign ts + "." + key)
        if (path_ === "/del" && req.method === "DELETE") {
            const key = url.searchParams.get("key");
            if (!key) { res.writeHead(400); res.end(JSON.stringify({ error: "key required" })); return; }
            if (!writeAllowed(req, key, [key])) { deny(req, res, 403, "trade:* writes require a signed request"); return; }
            if (coalescer) coalescer.invalidate([key]);
            await redis.del(key);
            if (coalescer) coalescer.invalidate([key]);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        // POST /publish  body: { channel, data }
        // Lambda calls this to push real-time data via ElastiCache Pub/Sub
        if (path_ === "/publish" && req.method === "POST") {
            const body = await readBody(req);
            const { channel, data } = JSON.parse(body);
            if (!channel || !data) {
                res.writeHead(400);
                res.end(JSON.stringify({ error: "channel and data required" }));
                return;
            }
            const subscribers = await redis.publish(channel, JSON.stringify(data));
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, channel, subscribers }));
            return;
        }

        // GET /health
        if (path_ === "/health") {
            const ping = await redis.ping();
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
                status: "ok", redis: ping, uptime: process.uptime(),
                keysAccepted: ACCEPTED_KEYS.length, tradeWriteSigning: Boolean(WRITE_SECRET), trustLoopback: TRUST_LOOPBACK,
                coalescer: coalescer ? coalescer.snapshot() : null,
            }));
            return;
        }

        res.writeHead(404);
        res.end(JSON.stringify({ error: "Not found" }));
    } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
    }
});

server.listen(PORT, BIND, () => console.log(`[Redis Proxy] HTTP server on ${BIND}:${PORT} (keys=${ACCEPTED_KEYS.length}, tradeWriteSigning=${Boolean(WRITE_SECRET)}, trustLoopback=${TRUST_LOOPBACK})`));
