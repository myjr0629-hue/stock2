/**
 * 운영 세션 전용. 환경변수는 실행 프로세스에서 상속한다.
 * node -r ./scripts/offline-test-typescript.cjs scripts/wl-insight-measure.ts SOXL ANT
 * stdout = 종목별 JSONL + 요약. WL_VARIANT=b 면 해석 B 판(근거→의미 세 줄). 읽기 전용 경계는 이 CLI 프로세스 안에서만 설치한다.
 */
import { attempt, measure } from '../src/services/watchlistInsightMeasure';
export { measure };


/** price 배치의 캐시 보수·계측, 사다리 원장·캡처도 외부에 쓰지 않는다.
 * Upstash SDK의 읽기 파이프라인은 같은 명령의 REST GET으로 옮긴다. */
export function measurementFetch(send: typeof fetch, upstashUrls: string[], proxyUrl: string): typeof fetch {
    const stores = new Set(upstashUrls.map(url => new URL(url).origin));
    const proxy = new URL(proxyUrl).origin;
    const denied = () => Response.json({ error: 'measurement-read-only' }, { status: 400 });
    return async (input, init) => {
        const req = new Request(input, init);
        const u = new URL(req.url);
        if (stores.has(u.origin)) {
            if (req.method !== 'POST' || !['/', '/pipeline'].includes(u.pathname)) return denied();
            const body = await req.json();
            const pipeline = u.pathname === '/pipeline';
            const cmds = pipeline ? body : [body];
            if (!Array.isArray(cmds) || !cmds.every(c => Array.isArray(c) && /^(get|mget)$/i.test(c[0]) &&
                c.length >= 2 && c.slice(1).every((key: unknown) => typeof key === 'string'))) return denied();
            const reads = await Promise.all(cmds.map((c: string[]) => send(
                u.origin + '/' + c.map(encodeURIComponent).join('/'),
                { headers: req.headers, signal: req.signal, redirect: 'error' },
            )));
            if (!pipeline || reads.some(r => !r.ok)) return reads.find(r => !r.ok) ?? reads[0];
            return Response.json(await Promise.all(reads.map(r => r.json())));
        }
        if (req.method === 'GET' && (u.origin !== proxy || ['/get', '/mget'].includes(u.pathname))) {
            return send(req, { redirect: 'error' });
        }
        const slot = attempt.getStore();
        const provider = req.url === 'https://api.anthropic.com/v1/messages' ? 'a55'
            : req.url === 'https://api.openai.com/v1/responses' ? 'oa' : null;
        if (req.method !== 'POST' || !provider || !slot || slot.provider) return denied();
        slot.provider = provider;
        return send(req, { redirect: 'error' });
    };
}

async function main() {
    // 라이브 모듈이 URL이나 원격 오류를 console에 쓸 수 있어 결과만 명시적으로 출력한다.
    console.log = console.info = console.warn = console.error = console.debug = () => {};
    process.env.OPS_ALERT_FORCE = '0';
    delete process.env.VERCEL_ENV; // 대상은 로컬 측정. 운영 SNS 경보를 보내지 않는다.
    globalThis.fetch = measurementFetch(fetch,
        [process.env.UPSTASH_REDIS_REST_URL, process.env.KV_REST_API_URL].filter((u): u is string => !!u),
        process.env.EC2_REDIS_PROXY_URL || 'http://52.23.98.13:8081');
    // CJS 로더로 이 프로세스의 쓰기 진입점만 교체한 뒤 배치·생성 서비스를 로드한다.
    const redis = require('../src/services/redisClient') as typeof import('../src/services/redisClient');
    redis.setInCache = async () => false;
    const { upstashStore } = require('../src/lib/ai/llmStore') as typeof import('../src/lib/ai/llmStore');
    // 상한·차단기는 실제 값을 읽고, 이번 표본의 원장 증가와 캡처는 보내지 않는다.
    const skip = async () => {};
    Object.assign(upstashStore, { setEx: skip, incrByFloat: async () => null, rpush: skip, lpushTrim: skip, del: skip });
    const { processWatchlistBatch } = require('../src/services/watchlistBatchService') as typeof import('../src/services/watchlistBatchService');
    const { readWatchlistEvidence } = require('../src/services/watchlistAiLineService') as typeof import('../src/services/watchlistAiLineService');
    const { callBedrock } = require('../src/services/bedrockClient') as typeof import('../src/services/bedrockClient');
    const starts: number[] = [];
    await measure(process.argv.slice(2), {
        batch: processWatchlistBatch, evidence: readWatchlistEvidence,
        model: async options => {
            while (true) {
                const now = Date.now();
                while (starts.length && starts[0] <= now - 60_000) starts.shift();
                if (starts.length < 10) { starts.push(now); break; }
                await new Promise(resolve => setTimeout(resolve, starts[0] + 60_001 - now));
            }
            return callBedrock(options);
        },
    }, row => process.stdout.write(JSON.stringify(row) + '\n'), { variant: process.env.WL_VARIANT === 'b' ? 'b' : undefined });
}
if (require.main === module) main().catch(() => {
    process.stderr.write('측정 실행 실패. 티커 목록과 실행 환경을 확인하세요.\n');
    process.exitCode = 1;
});
