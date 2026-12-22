// 建單成功 → user_events.order_placed 的 node 檢查。
// 打包真正的 api/map-order.ts 與 api/_utils/order-placed-event.ts；資料庫與網路全部 stub。
import { withOrderCapacity } from './order-capacity-fixture.mjs';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createClient } from '@supabase/supabase-js';

const bundle = async (entry) => {
  const { outputFiles } = await build({
    entryPoints: [new URL(entry, import.meta.url).pathname],
    bundle: true, platform: 'node', format: 'esm', target: 'es2022', write: false,
    plugins: [{
      name: 'stub-supabase-admin',
      setup(b) {
        b.onResolve({ filter: /supabase-admin\.js$/ }, () => ({ path: 'supabase-admin', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export const createAdminClient = () => globalThis.__MAP_ORDER_TEST_CLIENT__;', loader: 'js',
        }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
};
const { default: handler } = await bundle('../api/map-order.ts');
const { recordOrderPlaced } = await bundle('../api/_utils/order-placed-event.ts');

const errors = [];
console.error = (...args) => errors.push(args);
globalThis.fetch = async () => { throw new Error('測試不可連外'); };

function stubClient({ insertError = null, rpcResult = { error: null }, rpcThrows = false } = {}) {
  const inserts = [], events = [];
  return {
    inserts, events,
    from(table) {
      if (table === 'business_settings') return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      if (table === 'orders') return { select: () => { const q = { eq: () => q, gte: () => q, order: () => q, limit: async () => ({ data: [], error: null }) }; return q; }, insert(row) {
        inserts.push(structuredClone(row));
        return { select: () => ({ single: async () => insertError ? { data: null, error: insertError } : { data: { id: 'db-uuid', ...row }, error: null } }) };
      } };
      const rows = table === 'menu_items'
        ? [{ id: 'item-cake', name: '巴斯克乳酪蛋糕', category_id: 'cakes', is_available: true }]
        : [{ id: 'v-cake-6', menu_item_id: 'item-cake', spec: '6吋', price: '1990' }];
      return { select: async () => ({ data: rows, error: null }) };
    },
    rpc(name, args) {
      if (rpcThrows) throw new Error('rpc boom');
      events.push({ name, args: structuredClone(args) });
      return { abortSignal: async (signal) => { assert.ok(signal instanceof AbortSignal); return rpcResult; } };
    },
  };
}
async function submit(client, order = {}, headers = {}) {
  const res = { statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  globalThis.__MAP_ORDER_TEST_CLIENT__ = withOrderCapacity(client);
  await handler({ method: 'POST', headers: { origin: 'https://map.kiwimu.com', ...headers }, body: {
    order: {
      order_number: 'ORD1101120000TEST', customer_name: '測試顧客', customer_phone: '0912345678', customer_email: 'guest@example.test',
      total_amount: 1, pickup_date: '2026-11-17', order_note: '私人備註', user_id: null, payment_status: 'pending', source: 'moon_map', ga_client_id: null, ...order,
    },
    items: [{ item_name: '巴斯克乳酪蛋糕', item_spec: '6吋', unit_price: 1990, quantity: 2, subtotal: 3980 }],
  } }, res);
  return res;
}

// 訪客訂單：剛好一筆，金額用伺服器重算值，欄位固定、沒有個資。
{
  const client = stubClient();
  const res = await submit(client, { mbti_type: 'ESTJ-A' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(client.events, [{ name: 'insert_user_event_for_user', args: {
    p_user_id: null, p_event_type: 'order_placed', p_site: 'map',
    p_metadata: { order_id: client.inserts[0].order_id, total_price: 3980, item_count: 1, mbti_type: 'ESTJ-A', from_mbti_test: true },
  } }]);
}
// 前端自報的 user_id 不可變成別人的足跡；無效 MBTI 存 null。
{
  const client = stubClient();
  await submit(client, { user_id: '11111111-1111-4111-8111-111111111111', mbti_type: '<img>' });
  assert.equal(client.inserts[0].user_id, null);
  assert.equal(client.events[0].args.p_user_id, null);
  assert.equal(client.events[0].args.p_metadata.mbti_type, null);
  assert.equal(client.events[0].args.p_metadata.from_mbti_test, false);
}
{
  const client = stubClient();
  const id = '11111111-1111-4111-8111-111111111111';
  client.auth = { getUser: async token => ({ data: { user: token === 'fixture' ? { id } : null } }) };
  const headers = { authorization: 'Bearer fixture' };
  assert.equal((await submit(client, { user_id: 'other' }, headers)).statusCode, 400);
  assert.equal((await submit(client, {}, { authorization: 'Bearer expired' })).statusCode, 400);
  assert.equal(client.inserts.length, 0);
  assert.equal(client.events.length, 0);
  assert.equal((await submit(client, { user_id: id }, headers)).statusCode, 200);
  assert.equal(client.inserts[0].user_id, id);
  assert.equal(client.events[0].args.p_user_id, id);
  assert.ok(!JSON.stringify(client.events).includes('fixture'));
}
// 回應前必須等事件寫完（serverless 回應後會凍結）。
{
  let settled = false;
  const client = stubClient();
  client.rpc = () => ({ abortSignal: () => new Promise((resolve) => setTimeout(() => { settled = true; resolve({ error: null }); }, 100)) });
  assert.equal((await submit(client)).statusCode, 200);
  assert.equal(settled, true, '回應送出時事件應已寫完');
}
// 建單失敗：不把資料庫錯誤回給客人；伺服器紀錄留得到原因但不含個資；沿用 5xx 重送與 LINE 確認流程。
{
  const { resolveMapOrderOutcome, shouldRetryMapOrder } = await bundle('../lib/map-order-client.ts');
  for (const insertError of [
    { code: '23502', message: 'null value in column "pickup_time" of relation "orders" violates not-null constraint', details: 'Failing row contains (測試顧客, 0912345678, guest@example.test, 私人備註)' },
    { code: '22P02', message: 'invalid input syntax for type uuid: "0912345678"', details: null },
  ]) {
    errors.length = 0;
    const res = await submit(stubClient({ insertError }));
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { error: '訂單暫時無法送出，請稍後再試' }, '回應不可帶資料庫錯誤');
    const logged = JSON.stringify(errors);
    assert.match(logged, new RegExp(insertError.code));
    assert.match(logged, /ORD1101120000TEST/);
    assert.doesNotMatch(logged, /0912345678|測試顧客|guest@|私人備註/);
    assert.equal(shouldRetryMapOrder(res.statusCode), true);
    assert.equal(resolveMapOrderOutcome({ status: res.statusCode, body: res.body, proposedOrderId: 'ORD-X', cart: [] }).kind, 'unconfirmed');
  }
}
// 最後一個名額被商城取走，須留在結帳畫面，不重試、不通知。
{
  const client = stubClient({ insertError: { code: 'P0001', message: 'private capacity data' } });
  const res = await submit(client);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { error: '這一天的預訂已額滿，請選其他取貨日' });
  assert.equal(client.events.length, 0);
}
// 建單失敗：不留事件。
{
  const client = stubClient({ insertError: { code: 'XX000', message: 'db down' } });
  assert.equal((await submit(client)).statusCode, 500);
  assert.equal(client.events.length, 0);
}
// 事件寫入回錯或拋錯：訂單照樣成功，log 不含個資。
for (const options of [{ rpcResult: { error: { message: 'rpc denied' } } }, { rpcThrows: true }]) {
  errors.length = 0;
  const client = stubClient(options);
  assert.equal((await submit(client)).statusCode, 200);
  const logged = errors.filter(([first]) => String(first).includes('order_placed 未記錄'));
  assert.equal(logged.length, 1);
  assert.doesNotMatch(JSON.stringify(logged), /0912345678|測試顧客|guest@|私人備註/);
}
// 真的 supabase-js：資料庫卡住時約 3 秒放棄，不會無限等待。
{
  const hanging = createClient('https://stub.invalid', 'stub-key', { auth: { persistSession: false }, global: {
    fetch: (_url, { signal }) => new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => reject(new Error('沒有收到逾時訊號')), 8000);
      signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(signal.reason); });
    }),
  } });
  const started = Date.now();
  assert.equal(await recordOrderPlaced(hanging, { orderId: 'ORD', totalPrice: 1, itemCount: 1, mbtiType: null }), false);
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 2500 && elapsed < 6000, `逾時應約 3 秒，實際 ${elapsed}ms`);
}
console.log('Map order_placed: one server-side event per created order, client user_id ignored, no PII, failures and timeout never block the order; no DB or network accessed.');
