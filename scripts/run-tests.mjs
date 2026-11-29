// 依序執行 scripts/test-*.mjs（npm test 與 CI 共用）。
// 每支測試都是獨立的 node 腳本：不讀 .env、不連外部網路（fetch／Supabase／Discord 皆 stub）。
// 任何一支失敗就以非零代碼結束，並列出失敗清單。
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const TEST_FILE = /^test-[\w-]+\.mjs$/;

const files = readdirSync(scriptsDir).filter((name) => TEST_FILE.test(name)).sort();
if (files.length === 0) {
  console.error('[test] 找不到任何 scripts/test-*.mjs');
  process.exit(1);
}

const failed = [];
for (const name of files) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [join(scriptsDir, name)], { stdio: 'inherit' });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status === 0) {
    console.log(`[test] ✓ ${name}（${seconds}s）`);
  } else {
    console.error(`[test] ✗ ${name}（exit ${result.status ?? result.signal}，${seconds}s）`);
    failed.push(name);
  }
}

console.log(`[test] ${files.length - failed.length}/${files.length} 通過`);
if (failed.length > 0) {
  console.error(`[test] 失敗：${failed.join(', ')}`);
  process.exit(1);
}
