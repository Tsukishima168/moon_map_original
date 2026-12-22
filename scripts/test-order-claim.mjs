// 訪客訂單存進護照：憑證、API 與前端記號的 node 檢查。不連資料庫、不打網路。
import assert from 'node:assert/strict';
import { build } from 'esbuild';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'offline-fixture-key';
const load = async (path) => {
  const { outputFiles } = await build({
    entryPoints: [new URL(path, import.meta.url).pathname], bundle: true, platform: 'node', format: 'esm', target: 'es2022', write: false,
    plugins: [{ name: 'stub', setup(b) {
      b.onResolve({ filter: /supabase-admin\.js$/ }, () => ({ path: 'supabase-admin', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createAdminClient = () => globalThis.__DB__;', loader: 'js' }));
    } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
};
const { orderClaimCookie, hasOrderClaim, ORDER_CLAIM_TTL_S } = await load('../api/_utils/order-claim.ts');
const { default: handler } = await load('../api/claim-map-order.ts');
const client = await load('../lib/order-claim-client.ts');
console.error = () => {};

const setCookie = orderClaimCookie('ORD-A');
const cookie = setCookie.split(';')[0];
for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/api/claim-map-order']) assert.ok(setCookie.includes(flag), flag);
assert.equal(hasOrderClaim(`x=1; ${cookie}; y=2`, 'ORD-A'), true);
assert.equal(hasOrderClaim(cookie, 'ORD-B'), false);
assert.equal(hasOrderClaim(cookie.replace(/=.*/, `=${cookie.split('=')[1].replace(/.$/, (c) => (c === '0' ? '1' : '0'))}`), 'ORD-A'), false);
assert.equal(hasOrderClaim(cookie, 'ORD-A', Date.now() + ORDER_CLAIM_TTL_S * 1000 + 1000), false);
assert.equal(hasOrderClaim(undefined, 'ORD-A'), false);
// 把 ORD-A 的簽章搬到 ORD-B 的 cookie 名稱也不行。
assert.equal(hasOrderClaim(`${orderClaimCookie('ORD-B').split('=')[0]}=${cookie.split('=')[1]}`, 'ORD-B'), false);

const rows = [{ order_id: 'ORD-A', checkout_site: 'map', user_id: null }, { order_id: 'ORD-S', checkout_site: 'shop', user_id: null }];
globalThis.__DB__ = {
  auth: { getUser: async (token) => (token.startsWith('user-') ? { data: { user: { id: token } }, error: null } : { data: { user: null }, error: {} }) },
  from: () => {
    const filters = [];
    let patch = null;
    const match = () => rows.filter((row) => filters.every(([key, value]) => row[key] === value));
    const query = {
      update(value) { patch = value; return query; },
      eq(key, value) { filters.push([key, value]); return query; },
      is(key, value) { filters.push([key, value]); return query; },
      select() { return query; },
      maybeSingle: async () => ({ data: match()[0] ?? null, error: null }),
      then(resolve) { const hit = match(); hit.forEach((row) => Object.assign(row, patch)); resolve({ data: hit, error: null }); },
    };
    return query;
  },
};
const call = async (orderId, { token, cookies, origin = 'https://map.kiwimu.com', method = 'POST' } = {}) => {
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method, headers: { origin, cookie: cookies, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: { order_id: orderId } }, res);
  return res.code;
};
assert.equal(await call('ORD-A', { method: 'GET' }), 405);
assert.equal(await call('ORD-A', { token: 'user-1', cookies: cookie, origin: 'https://evil.invalid' }), 401);
assert.equal(await call('ORD-A', { cookies: cookie }), 401);
assert.equal(await call('ORD-A', { token: 'user-1' }), 403);
assert.equal(await call('ORD-A', { token: 'expired', cookies: cookie }), 401);
assert.equal(rows[0].user_id, null);
assert.equal(await call('ORD-A', { token: 'user-1', cookies: cookie }), 200);
assert.equal(await call('ORD-A', { token: 'user-1', cookies: cookie }), 200, '重按');
assert.equal(await call('ORD-A', { token: 'user-2', cookies: cookie }), 409);
assert.equal(rows[0].user_id, 'user-1');
assert.equal(await call('ORD-S', { token: 'user-1', cookies: orderClaimCookie('ORD-S').split(';')[0] }), 409, '不碰商城訂單');
assert.equal(rows[1].user_id, null);

const memory = new Map();
const store = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
client.rememberOrderClaim('ORD-A', store, 1000);
assert.equal(client.takeOrderClaim(store, 2000), 'ORD-A');
assert.equal(client.takeOrderClaim(store, 2000), null, '只用一次');
client.rememberOrderClaim('ORD-A', store, 1000);
assert.equal(client.takeOrderClaim(store, 1000 + 16 * 60_000), null, '過期不自動存');
memory.set('moonmoon_pending_order_claim', '{bad');
assert.equal(client.takeOrderClaim(store), null);
console.log('Order claim: only the ordering browser plus a signed-in member can attach an unowned map order; no DB or network accessed.');
