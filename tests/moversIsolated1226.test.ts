import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? files(join(dir, e.name)) : /^(route|page|layout)\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
const limitOf = (f: string) => readFileSync(f, 'utf8').match(/^export const maxDuration\s*=\s*(\d+)/m)?.[1];

test('무버 API 의 실행 한도는 다른 어떤 화면·API 와도 같지 않다(같으면 한 서버에 묶인다)', () => {
  const root = join(__dirname, '..', 'src', 'app');
  const movers = join(root, 'api', 'market', 'movers', 'route.ts');
  const limit = limitOf(movers);
  assert.ok(Number(limit) >= 40 && Number(limit) <= 60, `한도 ${limit}`);
  assert.deepEqual(files(root).filter((f) => f !== movers && limitOf(f) === limit), []);
});
