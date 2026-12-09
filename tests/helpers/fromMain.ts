import { execFileSync } from 'node:child_process';
import Module from 'node:module';
import path from 'node:path';

export function fromMain(file: string, ref = 'origin/main') {
  const ts = require('typescript');
  const source = execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' });
  const filename = path.resolve(file);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  // main이 앞서 새 모듈을 도입했으면 비교본의 그 의존성도 같은 ref에서 읽는다.
  const localRequire = mod.require.bind(mod);
  mod.require = (id: string) => {
    if (id.startsWith('@/')) {
      try { require.resolve(id); } catch { return fromMain('src/' + id.slice(2) + '.ts', ref); }
    }
    return localRequire(id);
  };
  const js = ts.transpileModule(source, { fileName: filename, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  (mod as any)._compile(js, filename);
  return mod.exports;
}
