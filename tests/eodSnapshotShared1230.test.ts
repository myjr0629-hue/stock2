import assert from 'node:assert/strict';

// 전 종목 종가 묶음 읽기 — 동시 호출은 한 번, 실패는 짧게만 기억, staleOk 는 새로 읽는 동안 가진 사본을 준다.
const realFetch = globalThis.fetch;
const realNow = Date.now;
let now = 1_798_600_000_000;
let calls = 0;
let mode: 'ok' | 'fail' = 'fail';
let date = '2026-12-29';
Date.now = () => now;
globalThis.fetch = (async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 5));
    if (mode === 'fail') return { ok: false } as any;
    return { ok: true, json: async () => ({ result: JSON.stringify({ date, rows: [['MU', 1, 1, 1, 100, 5, 1, 1.5], ['ZERO', 0, 0, 0, 0, 0, 0, 0]] }) }) } as any;
}) as any;

(async () => {
    const { readEodCloses } = await import('../src/services/eodSnapshot');
    assert.equal(await readEodCloses(), null);
    assert.equal(calls, 1);
    now += 10_000; assert.equal(await readEodCloses(), null); assert.equal(calls, 1, '실패 뒤 30초 안에는 다시 묻지 않는다');
    now += 25_000; mode = 'ok';
    const many = await Promise.all([readEodCloses(), readEodCloses({ staleOk: true }), readEodCloses()]);
    assert.equal(calls, 2, '동시 호출은 한 번만 읽는다');
    for (const m of many) { assert.equal(m?.date, '2026-12-29'); assert.equal(m?.rows.get('MU')?.c, 100); assert.equal(m?.rows.has('ZERO'), false); }
    now += 60_000; await readEodCloses(); assert.equal(calls, 2, '5분 안은 가진 사본');

    now += 6 * 60_000; date = '2026-12-30';
    assert.equal((await readEodCloses({ staleOk: true }))?.date, '2026-12-29', '새로 읽는 동안 가진 사본');
    assert.equal((await readEodCloses())?.date, '2026-12-30', '기본 호출은 새 값을 기다린다');
    assert.equal(calls, 3);

    now += 6 * 60_000; mode = 'fail';
    assert.equal(await readEodCloses(), null, '기본 호출은 실패를 그대로 알린다');
    assert.equal((await readEodCloses({ staleOk: true }))?.date, '2026-12-30', '실패해도 30분 안의 사본은 남는다');
    now += 31 * 60_000;
    assert.equal(await readEodCloses({ staleOk: true }), null, '30분을 넘긴 사본은 주지 않는다');

    globalThis.fetch = realFetch; Date.now = realNow;
    console.log('eodSnapshotShared1230: ok');
})().catch((e) => { console.error(e); process.exit(1); });
