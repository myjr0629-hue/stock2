import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { WHY_BAR_LINE, WhyAppBar } from '../src/components/seo/WhyAppBar';

test('자료 화면 앱 띠 — 서버 HTML 은 비어 있고 화면마다 표식이 있다', () => {
  for (const l of ['en', 'ko', 'ja'] as const) {
    const el = WhyAppBar({ l, from: 'seo_dogs2027' });
    assert.equal(el.props.href, `/app?from=seo_dogs2027_sticky&l=${l}`);
    assert.equal(el.props.line, WHY_BAR_LINE[l]);
    assert.ok(el.props.button && el.props.sub && el.props.closeLabel);
    assert.equal(renderToStaticMarkup(el), '');
  }
  for (const p of ['dogs-of-the-dow-2027', 'stock-splits-2027', 'stock-split-history/[symbol]', 'my-2026']) {
    assert.match(readFileSync(`src/app/[locale]/${p}/page.tsx`, 'utf8'), /<WhyAppBar l=\{l\} from=/, p);
  }
  assert.match(readFileSync('src/components/seo/YearRankPage.tsx', 'utf8'), /<WhyAppBar l=\{l\} from=\{K\.tag\} \/>/);
});
