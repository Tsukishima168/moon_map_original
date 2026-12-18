// 下單 API 來源白名單：舊正式別名必須放行（12/18 查到舊網址 30 天 13 次結帳、0 筆寫入），
// 其他 *.vercel.app、偽造來源仍要擋。
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const out = await build({ entryPoints: ['api/_utils/verifyTrustedRequest.ts'], bundle: true, format: 'esm', platform: 'node', write: false, external: ['@vercel/node'] });
const { verifyTrustedRequest } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const req = (origin) => ({ headers: { origin }, method: 'POST' });
delete process.env.ALLOWED_ORIGINS; delete process.env.ALLOWED_PREVIEW_ORIGIN;
let n = 0;
for (const ok of ['https://map.kiwimu.com', 'https://kiwimu.com', 'https://moon-map-original.vercel.app']) { assert.equal(verifyTrustedRequest(req(ok)), true, ok); n++; }
for (const bad of ['https://moon-map-original-git-x.vercel.app', 'https://evil.vercel.app', 'https://moon-map-original.vercel.app.evil.com', 'http://moon-map-original.vercel.app', undefined]) { assert.equal(verifyTrustedRequest(req(bad)), false, String(bad)); n++; }
console.log(`trusted origins: ${n} checks passed`);
