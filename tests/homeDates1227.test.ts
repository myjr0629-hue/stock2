// 홈 맨 아래 일정 연결 — 원래 배치 «뒤 끝»에만 붙고, 기간이 지난 연결은 스스로 사라지며, 일정 자료가 화면 묶음(클라이언트)에 실리지 않는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const stub = (p: string, exports: unknown) => { const id = require.resolve(p); require.cache[id] = { id, filename: id, loaded: true, exports } as any; };
stub('../src/lib/net/publicBase', { publicBase: () => 'https://local.test' });
stub('../src/lib/marketing/pageViewMark', { markPageView: async () => {} });
stub('../src/components/marketing/PhLaunchBanner', { __esModule: true, default: () => null });
const Home = require('../src/app/[locale]/(home)/layout').default;

(async () => {
  const links = async (locale: string, iso: string) => {
    Date.now = () => Date.parse(iso);
    const h = renderToStaticMarkup(await Home({ children: createElement('i', { id: 'page' }), params: Promise.resolve({ locale }) }));
    assert.ok(h.endsWith('</nav>') && h.indexOf('id="page"') < h.indexOf('<nav') && h.lastIndexOf('play.google.com') < h.indexOf('<nav'), '기존 배치 뒤 끝');
    return [...h.slice(h.indexOf('<nav')).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  };
  const all = ['bank-earnings-dates', 'big-tech-earnings-dates', 'fomc-cpi-jobs-dates-2027', 'options-expiration-dates-2027'].map((s) => `/learn/${s}`);
  for (const l of ['ko', 'en', 'ja']) {
    const at = (xs: string[]) => xs.map((x) => `/${l}${x}`);
    assert.deepEqual(await links(l, '2026-12-27T00:00:00Z'), at(all));
    assert.deepEqual(await links(l, '2027-02-02T00:00:00Z'), at(all.slice(1)));
    assert.deepEqual(await links(l, '2027-03-02T00:00:00Z'), at(all.slice(2)));
    assert.deepEqual(await links(l, '2027-12-13T00:00:00Z'), at(all.slice(3)));
    Date.now = () => Date.parse('2027-12-20T00:00:00Z');
    assert.doesNotMatch(renderToStaticMarkup(await Home({ children: null, params: Promise.resolve({ locale: l }) })), /<nav/);
  }
  const page = fs.readFileSync(path.join(__dirname, '../src/app/[locale]/(home)/page.tsx'), 'utf8');
  assert.doesNotMatch(page, /bankEarnings|bigTechEarnings|macroDates2027/);
  console.log('홈 일정 연결 통과');
})().catch((e) => { console.error(e); process.exitCode = 1; });
