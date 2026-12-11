import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const root = process.cwd();
const app = 'src/app/[locale]/app-view';
const catalogs = ['ko', 'en', 'ja'].map(locale =>
  JSON.parse(fs.readFileSync(path.join(root, 'src/messages', locale + '.json'), 'utf8')));
const guardSources = ['src/components/ConsentGuard.tsx', 'src/components/DeactivationGuard.tsx',
  'src/components/AuthGuard.tsx', 'src/contexts/TierContext.tsx', 'src/contexts/DeviceContext.tsx',
  'src/components/ChunkErrorRecovery.tsx', 'src/components/native/NativeAppProvider.tsx',
  'src/components/native/NativePullToRefresh.tsx', 'src/components/guardian/GuardianProvider.tsx',
  'src/providers/WebSocketProvider.tsx', app + '/layout.tsx'];

type Usage = { imports: string[]; keys: Map<string, Set<string>> };
const cache = new Map<string, Usage>();

// Include optional sheets and charts reachable through dynamic imports as well as the initial tree.
function inspect(file: string): Usage {
  const cached = cache.get(file);
  if (cached) return cached;
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const modules = new Set<string>();
  const bindings = new Map<string, string>();
  const keys = new Map<string, Set<string>>();
  function visit(n: ts.Node) {
    if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly && ts.isStringLiteral(n.moduleSpecifier)) {
      modules.add(n.moduleSpecifier.text);
    }
    if (ts.isExportDeclaration(n) && !n.isTypeOnly && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      modules.add(n.moduleSpecifier.text);
    }
    if (ts.isCallExpression(n)) {
      const arg = n.arguments[0];
      const fn = n.expression.getText(source);
      if ((fn === 'import' || fn === 'require') && arg && ts.isStringLiteral(arg)) modules.add(arg.text);
      if (fn === 'useTranslations') {
        assert.ok(arg && ts.isStringLiteral(arg), file + ' needs an explicit namespace');
        keys.set(arg.text, keys.get(arg.text) ?? new Set());
        if (ts.isVariableDeclaration(n.parent)) bindings.set(n.parent.name.getText(source), arg.text);
      }
      const ns = bindings.get(fn);
      if (ns && arg && ts.isStringLiteral(arg)) keys.get(ns)!.add(arg.text);
    }
    ts.forEachChild(n, visit);
  }
  visit(source);
  const imports = [...modules].flatMap(id => {
    if (!id.startsWith('.') && !id.startsWith('@/')) return [];
    const base = id.startsWith('@/') ? 'src/' + id.slice(2) : path.join(path.dirname(file), id);
    const f = [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx']
      .find(p => /\.tsx?$/.test(p) && fs.existsSync(p));
    return f ? [f] : [];
  });
  const result = { imports, keys };
  cache.set(file, result);
  return result;
}

function checkTree(entries: string[], namespaces: string[]) {
  const seen = new Set<string>();
  function visit(f: string) {
    if (seen.has(f)) return;
    seen.add(f);
    const { imports, keys } = inspect(f);
    for (const [ns, paths] of keys) {
      assert.ok(namespaces.includes(ns), f + ' missing namespace ' + ns);
      for (const catalog of catalogs) {
        assert.ok(catalog[ns], ns);
        for (const key of paths) assert.ok(key.split('.').reduce((v, k) => v?.[k], catalog[ns]) != null, f + ' ' + ns + '.' + key);
      }
    }
    imports.forEach(visit);
  }
  entries.forEach(visit);
}

test('all app-view pages and deferred components retain their translation namespaces in ko/en/ja', () => {
  const { appGuardMessages } = require('../src/i18n/AppPageMessages');
  const shared = Object.keys(appGuardMessages(catalogs[0]));
  assert.deepEqual(shared.sort(), ['legal', 'settings']);
  checkTree(guardSources, shared);
  function visitDir(dir: string, inherited: string[]) {
    const layout = dir + '/layout.tsx';
    // A nested NextIntlClientProvider replaces its parent's messages.
    const scopes = dir !== app && fs.existsSync(layout)
      ? require(path.resolve(layout)).default({ children: null }).props.namespaces : inherited;
    const page = dir + '/page.tsx';
    if (fs.existsSync(page)) checkTree([page], scopes);
    for (const child of fs.readdirSync(dir, { withFileTypes: true })) {
      if (child.isDirectory()) visitDir(path.join(dir, child.name), scopes);
    }
  }
  visitDir(app, shared);
});

test('a soft navigation from the app to a web page restores the full locale dictionary', async () => {
  const React = require('react');
  const { NextIntlClientProvider, useTranslations } = require('next-intl');
  const { renderToPipeableStream } = require('react-dom/server');
  const { PassThrough } = require('node:stream');
  const { LayoutRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime');
  const { AppViewMessages } = require('../src/i18n/AppViewMessages');
  const { appGuardMessages } = require('../src/i18n/AppPageMessages');
  const h = React.createElement;
  function WebLabel() { return useTranslations('dashboard')('convStrong'); }
  for (const [i, locale] of ['ko', 'en', 'ja'].entries()) {
    const catalog = catalogs[i];
    const output = new PassThrough();
    const body: Buffer[] = [];
    output.on('data', (part: Buffer) => body.push(part));
    const ready = new Promise<void>((resolve, reject) => {
      output.on('end', resolve);
      output.on('error', reject);
      const stream = renderToPipeableStream(
        h(LayoutRouterContext.Provider, { value: { parentTree: ['locale', { children: ['pricing', {}] }] } },
          h(NextIntlClientProvider, { locale, timeZone: 'UTC', messages: appGuardMessages(catalog) },
            h(AppViewMessages, null, h(WebLabel)))),
        { onAllReady() { stream.pipe(output); }, onError: reject });
    });
    await ready;
    assert.equal(Buffer.concat(body).toString(), catalog.dashboard.convStrong);
  }
});
