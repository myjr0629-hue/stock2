import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
require.extensions['.css'] = (m: any) => { m.exports = {}; };
const { TodayPickRow } = require('../src/components/app/TodayPicksCard');

const base = { id: 'x', kind: 'uoa', ticker: 'ZZZ', label: '다크풀', what: '장외 비중 61.0%', asOf: '12/24', watched: false, ai: false };
const html = (p: object, locked = false) => renderToStaticMarkup(React.createElement(TodayPickRow as any, { p: { ...base, ...p }, ui: { aiAria: 'AI' }, locale: 'ko', locked, onOpen() {} })).replace(/<[^>]*>/g, '');
const count = (s: string) => s.split('장외 비중 61.0%').length - 1;
assert.equal(count(html({ why: base.what })), 1, '같은 줄은 한 번');
assert.equal(count(html({ why: '평소 45%보다 높습니다' })), 1);
assert.ok(html({ why: '평소 45%보다 높습니다' }).includes('평소 45%보다 높습니다'), '다른 이유는 그대로');
assert.ok(renderToStaticMarkup(React.createElement(TodayPickRow as any, { p: { ...base, why: base.what }, ui: { aiAria: 'AI' }, locale: 'ko', locked: true, onOpen() {} })).length > 0, '잠금 표시는 그대로');
console.log('todayPickSameLine1227 ok');
