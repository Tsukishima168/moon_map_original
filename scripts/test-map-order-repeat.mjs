// /api/map-order 重複送單的 node 檢查：真正的 handler ＋ 記憶體 orders 表，不連資料庫、不打網路。
// 用法：node scripts/test-map-order-repeat.mjs
import { withOrderCapacity } from './order-capacity-fixture.mjs';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: [new URL('../api/map-order.ts', import.meta.url).pathname],
  bundle: true, platform: 'node', format: 'esm', target: 'es2022', write: false,
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /supabase-admin\.js$/ }, () => ({ path: 'supabase-admin', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createAdminClient = () => globalThis.__DB__;', loader: 'js' }));
  } }],
});
const { default: handler } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

process.env.SUPABASE_SERVICE_ROLE_KEY = 'offline-fixture-key';
process.env.DISCORD_WEBHOOK_URL = 'https://discord.invalid/hook';
delete process.env.DISCORD_TOKEN;
let discord = 0;
let lastCookie = null;
globalThis.fetch = async (url) => {
  assert.ok(String(url).startsWith('https://discord.invalid/'), `測試不可連外：${url}`);
  discord += 1;
  return new Response(JSON.stringify({ id: '1' }), { status: 200 });
};
console.warn = () => {};
console.error = () => {};

function db({ lookupFails = false, hideFromLookup = false } = {}) {
  const rows = [];
  const events = [];
  return {
    rows, events,
    rpc: (name) => { events.push(name); return { abortSignal: async () => ({ error: null }) }; },
    from(table) {
      if (table === 'business_settings') return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      if (table === 'menu_items') return { select: async () => ({ data: [{ id: 'cake', name: '巴斯克', category_id: 'cakes', is_available: true }], error: null }) };
      if (table === 'menu_variants') return { select: async () => ({ data: [{ id: 'v4', menu_item_id: 'cake', spec: '4吋', price: '299' }, { id: 'v6', menu_item_id: 'cake', spec: '6吋', price: '990' }], error: null }) };
      return {
        select() {
          const filters = [];
          const query = {
            eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
            gte: (key, value) => { filters.push((row) => row[key] >= value); return query; },
            order: () => query,
            limit: async () => (lookupFails
              ? { data: null, error: { message: 'timeout' } }
              : { data: hideFromLookup ? [] : rows.filter((row) => filters.every((match) => match(row))), error: null }),
            maybeSingle: async () => ({ data: rows.find((row) => filters.every((match) => match(row))) ?? null, error: null }),
          };
          return query;
        },
        insert(row) {
          const taken = rows.some((existing) => existing.order_id === row.order_id);
          const stored = { id: `uuid-${rows.length}`, created_at: new Date().toISOString(), admin_notes: '內部備註', ...structuredClone(row) };
          if (!taken) rows.push(stored);
          return { select: () => ({ single: async () => (taken ? { data: null, error: { code: '23505' } } : { data: stored, error: null }) }) };
        },
      };
    },
  };
}

async function submit(client, order = {}, items = [{ item_name: '巴斯克', item_spec: '4吋', unit_price: 299, quantity: 1, subtotal: 299 }]) {
  const res = { statusCode: 0, body: null, cookie: null, setHeader(name, value) { assert.equal(name, 'Set-Cookie'); this.cookie = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  globalThis.__DB__ = withOrderCapacity(client);
  await handler({ method: 'POST', headers: { origin: 'https://map.kiwimu.com' }, body: {
    order: {
      order_number: 'ORD-A', customer_name: '測試顧客', customer_phone: '0912345678', customer_email: null, total_amount: 299,
      pickup_date: '2026-12-25 16:00', order_note: null, user_id: null, payment_status: 'pending', source: 'moon_map', ga_client_id: null, ...order,
    },
    items,
  } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  lastCookie = res.cookie;
  return res.body;
}

// 1. 隔一陣子又送一次相同內容：沿用原編號，不多一筆、不再通知、不再記足跡，也不回傳資料庫其他欄位。
{
  const client = db();
  discord = 0;
  await submit(client);
  assert.match(lastCookie, /^map_claim_/, '訪客新訂單發存入憑證');
  client.rows[0].created_at = new Date(Date.now() - 84 * 60_000).toISOString(); // 11/22 那組隔了 84 分鐘
  const second = await submit(client, { order_number: 'ORD-B' });
  assert.equal(client.rows.length, 1);
  assert.equal(second.duplicate, true);
  assert.equal(lastCookie, null, '沿用既有訂單不發憑證');
  assert.equal(second.order.order_number, 'ORD-A');
  assert.deepEqual(Object.keys(second.order).sort(), ['items', 'order_id', 'order_number', 'total_price']);
  assert.equal(discord, 1);
  assert.equal(client.events.length, 1);
}
// 2. 同一個編號重送（自動重試）：是同一張，不提示「重複」。前一次還在寫入、查不到時，靠編號唯一擋下。
for (const hideFromLookup of [false, true]) {
  const client = db({ hideFromLookup });
  await submit(client);
  const retry = await submit(client);
  assert.equal(client.rows.length, 1, `hideFromLookup=${hideFromLookup}`);
  assert.equal(retry.duplicate, false);
  assert.equal(retry.order.order_number, 'ORD-A');
}
// 3. 只要有一項不同，就是新訂單。
const six = [{ item_name: '巴斯克', item_spec: '6吋', unit_price: 990, quantity: 1, subtotal: 990 }];
const two = [{ item_name: '巴斯克', item_spec: '4吋', unit_price: 299, quantity: 2, subtotal: 598 }];
for (const [label, order, items] of [
  ['姓名', { customer_name: '另一位' }], ['電話', { customer_phone: '0987654321' }], ['日期', { pickup_date: '2026-12-26 16:00' }],
  ['時間', { pickup_date: '2026-12-25 17:00' }], ['備註', { order_note: '要蠟燭' }], ['規格', {}, six], ['數量', {}, two],
]) {
  const client = db();
  await submit(client);
  const other = await submit(client, { order_number: 'ORD-B', ...order }, items);
  assert.equal(client.rows.length, 2, label);
  assert.notEqual(other.duplicate, true, label);
}
// 4. 超過 2 小時、或原訂單已付款／取消：視為新訂單。
for (const change of [{ created_at: new Date(Date.now() - 121 * 60_000).toISOString() }, { status: 'paid' }, { status: 'cancelled' }]) {
  const client = db();
  await submit(client);
  Object.assign(client.rows[0], change);
  await submit(client, { order_number: 'ORD-B' });
  assert.equal(client.rows.length, 2, JSON.stringify(change));
}
// 5. 別人剛好撞到同一個編號：照舊換新編號，不會拿到別人的訂單。
{
  const client = db();
  await submit(client);
  const other = await submit(client, { customer_name: '另一位', customer_phone: '0987654321' });
  assert.equal(client.rows.length, 2);
  assert.notEqual(other.order.order_number, 'ORD-A');
}
// 6. 查詢重複失敗：不擋正常下單。
{
  const client = db({ lookupFails: true });
  await submit(client);
  assert.equal(client.rows.length, 1);
}
console.log('Map order repeat: identical resubmits within 2h and same-number retries reuse the existing order; any difference creates a new one; no DB or network accessed.');
