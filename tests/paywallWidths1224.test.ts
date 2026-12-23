import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';

test('체험 혜택 둘째 줄 · Apple 시스템 글꼴 폭', { skip: process.platform !== 'darwin' }, t => {
  const css = postcss.parse(readFileSync('src/components/app/ProPaywall.module.css', 'utf8'));
  const px = (selector: string, prop: string, i = 0) => {
    let value = NaN;
    css.walkRules(selector, r => { r.walkDecls(prop, d => { value = parseFloat(d.value.split(' ')[i]); }); });
    return value;
  };
  const lines = Array.from(readFileSync('src/components/app/ProPaywall.tsx', 'utf8')
    .matchAll(/trialVals: \['[^']+', '([^']+)'\]/g), m => m[1]);
  assert.equal(lines.length, 3);
  const measure = `
    import AppKit
    let font = NSFont.systemFont(ofSize: Double(CommandLine.arguments[1])!)
    for text in CommandLine.arguments.dropFirst(2) {
      print((text as NSString).size(withAttributes: [.font: font]).width)
    }
  `;
  const small = '.vals .val:nth-child(2)';
  let breakpoint = 0;
  css.walkRules(small, rule => {
    if (rule.parent?.type === 'atrule') breakpoint = Number(rule.parent.params.match(/max-width: (\d+)px/)?.[1]);
  });
  assert.equal(px(small, 'line-height'), px('.val', 'font-size') * px('.val', 'line-height'));
  const measureWidths = (size: number) => execFileSync('/usr/bin/swift', ['-e', measure, String(size), ...lines],
    { encoding: 'utf8' }).trim().split(/\s+/).map(Number);
  const regular = measureWidths(px('.val', 'font-size'));
  const narrow = measureWidths(px(small, 'font-size'));
  for (const screen of [375, 360, breakpoint + 1, 320]) {
    const widths = screen <= breakpoint ? narrow : regular;
    assert.equal(widths.length, lines.length);
    const available = Math.min(screen - 2 * px('.overlay', 'padding'), px('.sheet', 'max-width'))
      - 2 * (px('.sheet', 'border') + px('.sheet', 'padding', 1)) - px('.val', 'padding-left');
    t.diagnostic(`${screen}px 폭 · 본문 ${available}px · ko/en/ja ${widths.join(' / ')}`);
    assert.ok(widths.every(w => w <= available));
  }
});
