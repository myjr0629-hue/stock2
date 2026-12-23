// 앱 화면 «실제 page.tsx»를 브라우저 없이 돌리는 작은 틀 — 느린 응답 시험용(12/24).
// 화면 컴포넌트의 상태·이펙트만 여기서 돌리고, 자식은 진짜 react-dom/server 로 글자까지 그린다. 시간은 node:test 의 가짜 시계.
import Module from 'node:module';
import { mock } from 'node:test';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

type Stubs = Record<string, any>;
const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise<void>(r => setImmediate(r)); };

export async function openScreen(file: string, hooks: Stubs, answer: (url: URL, nth: number) => { ms: number; body?: any; status?: number }, props?: Stubs) {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2026-12-23T16:00:00Z') });   // 11:00 ET 정규장
    const calls: string[] = [];
    const g = globalThis as any;
    const saved = { fetch: g.fetch, window: g.window, document: g.document, localStorage: g.localStorage };
    const store = { getItem: () => null, setItem() {}, removeItem() {} };
    g.window = { location: { origin: 'http://x', search: '', href: 'http://x/' }, localStorage: store, sessionStorage: store, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) };
    g.document = { addEventListener() {}, removeEventListener() {}, querySelector: () => null, visibilityState: 'visible' };
    g.localStorage = store;
    g.fetch = (input: string) => {
        const url = new URL(String(input), 'http://x');
        calls.push(url.pathname + url.search);
        const a = answer(url, calls.filter(c => c.split('?')[0] === url.pathname).length);
        return new Promise((resolve, reject) => setTimeout(() => {
            if (a.status === 0) return reject(new TypeError('network'));
            resolve({ ok: (a.status ?? 200) < 400, status: a.status ?? 200, json: async () => { if (a.body === undefined) throw new SyntaxError('not json'); return structuredClone(a.body); } });
        }, a.ms));
    };

    // ── 화면 컴포넌트 전용 훅 ──
    let cells: any[] = [], at = 0, inPage = false, dirty = false;
    const pending: (() => void)[] = [];
    const cell = (init: () => any) => { const i = at++; if (!(i in cells)) cells[i] = init(); return cells[i]; };
    const own: Stubs = {
        useState: (init: any) => { const c = cell(() => ({ v: typeof init === 'function' ? init() : init, set: null as any })); c.set ??= (n: any) => { const v = typeof n === 'function' ? n(c.v) : n; if (!Object.is(v, c.v)) { c.v = v; dirty = true; } }; return [c.v, c.set]; },
        useRef: (v: any) => cell(() => ({ current: v })),
        useMemo: (f: any, d: any[]) => { const c = cell(() => ({})); if (!same(c.d, d)) { c.v = f(); c.d = d; } return c.v; },
        useCallback: (f: any, d: any[]) => own.useMemo(() => f, d),
        useEffect: (f: any, d?: any[]) => { const c = cell(() => ({ effect: true })); if (!same(c.d, d)) { c.d = d; pending.push(() => { c.stop?.(); c.stop = f(); }); } },
        useId: () => 'id',
    };
    own.useLayoutEffect = own.useEffect;
    const shim: Stubs = { ...React };
    for (const k of Object.keys(own)) shim[k] = (...a: any[]) => (inPage ? own[k] : (React as any)[k])(...a);
    shim.default = shim; shim.__esModule = true;
    const Nothing = () => null;
    const blank = (name: string) => name.startsWith('use') ? () => null : Nothing;
    const stubModule = (id: string) => new Proxy({ __esModule: true } as Stubs, { get: (t, k) => k in t ? (t as any)[k] : typeof k !== 'string' ? undefined : k in hooks ? hooks[k] : k === 'default' ? (hooks[id] ?? Nothing) : blank(k), has: () => true });

    const target = path.resolve(file);
    const M = Module as any, load = M._load;
    M._load = function (id: string, parent: any, ...rest: any[]) {
        if (id.endsWith('.css')) return new Proxy({}, { get: (_t, k) => k === '__esModule' ? true : k === 'default' ? new Proxy({}, { get: (_x, c) => String(c) }) : String(k) });
        if (id === 'next/dynamic') return { __esModule: true, default: () => Nothing };
        if (/^next(\/|-intl)/.test(id)) return stubModule(id);
        if (parent?.filename === target) {
            if (id === 'react') return shim;
            if (/^swr|^@\/(i18n\/|components|hooks|providers|contexts|lib\/app\/watchlist$)|^\.\//.test(id)) return stubModule(id);
        }
        const real = load.call(this, id, parent, ...rest);
        // 화면이 직접 부르는 lib 의 훅도 시험 값으로(진짜 훅은 React 밖에서 못 돈다)
        return parent?.filename === target && id.startsWith('@/lib/') ? new Proxy({}, { get: (_t, k) => typeof k === 'string' && k.startsWith('use') ? hooks[k] ?? (() => null) : real[k] }) : real;
    };
    delete require.cache[target];
    let page: any;
    try { page = require(target).default; } finally { M._load = load; }
    // props 를 주면 «<Suspense><주소 읽는 겉/></Suspense>» 로 감싼 화면이다 — 겉을 벗기고 속 화면에 props 를 넣는다
    const Screen = props ? page().props.children.type({}).type : page;

    let tree: any;
    const settle = async () => {
        for (let i = 0; i < 40; i++) {
            await flush();
            if (!dirty && i > 0 && !pending.length) return;
            dirty = false; at = 0; inPage = true;
            try { tree = Screen({ ...props }); } finally { inPage = false; }
            for (const run of pending.splice(0)) run();
        }
        throw new Error('화면이 멈추지 않고 다시 그려진다');
    };
    await settle();
    return {
        calls,
        /** 가짜 시계를 ms 만큼 0.5초씩 돌린다 */
        async wait(ms: number) { for (let left = ms; left > 0; left -= 500) { mock.timers.tick(Math.min(500, left)); await settle(); } },
        /** 속 화면의 props(종목)를 바꿔 다시 그린다 */
        async show(next: Stubs) { props = next; dirty = true; await settle(); },
        text: () => renderToStaticMarkup(tree).replace(/<(style|title)[\s\S]*?<\/\1>/g, '').replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'),
        close() { for (const c of cells) c?.stop?.(); mock.timers.reset(); Object.assign(g, saved); },
    };
}
