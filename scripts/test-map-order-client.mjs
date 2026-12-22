// 菜單頁送單流程（依 /api/map-order 回應分流）的 node 檢查（map 沒有測試 runner）。
// 用法：node scripts/test-map-order-client.mjs
// 1) lib/map-order-client.ts 的純函式；2) 從 index.tsx 抽出真正的 confirmAndSend，
//    在 vm 裡以 stub 執行（fetch／GA4／Discord／LINE 導頁全部攔截，不送任何外部請求）；
// 3) api/notify-discord-order.ts 的訊息內容（global fetch 換成 stub，不連 Discord）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build, transformSync } from 'esbuild';

const toModule = async (code) => import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const { outputFiles: clientFiles } = await build({
  entryPoints: [new URL('../lib/map-order-client.ts', import.meta.url).pathname],
  bundle: true, format: 'esm', target: 'es2022', write: false,
});
const client = await toModule(clientFiles[0].text);
const plain = (value) => JSON.parse(JSON.stringify(value)); // 跨 vm realm 比對用

const CART = [
  { name: '巴斯克乳酪蛋糕', spec: '6吋', price: '$1,890', count: 2 }, // 畫面上的舊價
  { name: '月島餅乾', spec: '標準', price: '$120', count: 1 },
];
const SERVER_ORDER = {
  order_id: 'ORD-SERVER-1', order_number: 'ORD-SERVER-1', total_price: 4100,
  items: [
    { id: 'a', name: '巴斯克乳酪蛋糕', variant_name: '6吋', price: 1990, quantity: 2 },
    { id: 'b', name: '月島餅乾', variant_name: '標準', price: 120, quantity: 1 },
  ],
};
const REJECT_MESSAGE = '商品「門市展示禮盒」（一般）為門市限定，無法線上預訂';
// 400 的結帳視窗訊息：伺服器原因 + 固定的「問題持續就聯繫門市」提示（只是文字，不自動開 LINE）。
const REJECT_UI_MESSAGE = `${REJECT_MESSAGE}。${client.LINE_CONTACT_HINT}`;

// ── 1. 純函式：依 API 回應決定下一步 ─────────────────────────────────────────
{
  const resolve = (status, body, cart = CART) => client.resolveMapOrderOutcome({ status, body, proposedOrderId: 'ORD-PROP', cart });
  assert.deepEqual(plain(resolve(400, { error: REJECT_MESSAGE })), { kind: 'rejected', message: REJECT_UI_MESSAGE });
  for (const body of [{ error: 'Invalid total_amount: must be a finite positive number <= 100000' }, null, { error: '' }, { error: '超'.repeat(201) }]) {
    assert.equal(resolve(400, body).message, client.ORDER_REJECTED_FALLBACK_MESSAGE);
  }
  // 400 一律以「聯繫門市」提示收尾，而且只出現一次：伺服器中文訊息、已帶句號的訊息、通用說明都一樣。
  for (const body of [{ error: REJECT_MESSAGE }, { error: `${REJECT_MESSAGE}。` }, { error: '找不到商品「X」，請重新整理菜單後再試' }, { error: 'Invalid payment_status' }, null, { error: '' }]) {
    const { message } = resolve(400, body);
    assert.ok(message.endsWith(client.LINE_CONTACT_HINT), `400 message must end with the LINE hint: ${message}`);
    assert.match(message, /LINE/);
    assert.equal(message.split(client.LINE_CONTACT_HINT).length - 1, 1, `hint must appear exactly once: ${message}`);
    assert.doesNotMatch(message, /。。/);
  }
  assert.equal(resolve(400, { error: `${REJECT_MESSAGE}。` }).message, REJECT_UI_MESSAGE);
  for (const status of [null, 401, 404, 429, 500, 502, 503]) {
    assert.deepEqual(plain(resolve(status, { error: 'x' })), { kind: 'unconfirmed', orderNumber: 'ORD-PROP' });
  }
  const confirmed = resolve(200, { success: true, order: SERVER_ORDER });
  assert.equal(confirmed.kind, 'confirmed');
  assert.equal(confirmed.total, 4100);
  assert.equal(confirmed.orderNumber, 'ORD-SERVER-1');
  assert.equal(confirmed.priceUpdated, true);
  const samePriceCart = [{ ...CART[0], price: '$1,990' }, CART[1]];
  assert.equal(resolve(200, { order: SERVER_ORDER }, samePriceCart).priceUpdated, false);
  // 2xx 但沒有可信的伺服器金額：不拿前端金額冒充已確認。
  assert.equal(resolve(200, { order: { ...SERVER_ORDER, total_price: undefined } }).kind, 'unconfirmed');
  assert.equal(resolve(200, { order: { ...SERVER_ORDER, total_price: 1 } }).kind, 'unconfirmed');
  assert.equal(resolve(200, { order: { ...SERVER_ORDER, items: [] } }).kind, 'unconfirmed');
  assert.equal(resolve(200, null).kind, 'unconfirmed');
}

// ── 1b. 購物車單價解析：正常格式照讀，解析不出來回 0，不產生 NaN ────────────────
{
  const p = client.parseCartUnitPrice;
  assert.equal(p('$1,990'), 1990);
  assert.equal(p('NT$ 150'), 150);
  assert.equal(p('nt$ 150'), 150);
  assert.equal(p('1990'), 1990);
  assert.equal(p('$1,490.5'), 1490.5); // 舊算法會讀成 14905
  assert.equal(p('時價'), 0);
  assert.equal(p(''), 0);
  assert.equal(p('1.2.3'), 0);
  assert.equal(p(299), 299);
  assert.equal(p(Number.NaN), 0);
  assert.equal(p(-5), 0);
  // index.tsx 不再自己用 parseInt 解析價格，全部走同一個函式
  const indexSource = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(indexSource, /parseInt\([^)]*price/i);
}

// ── 2. 真正的 confirmAndSend（從 index.tsx 抽出），所有外部請求都攔截 ─────────────
const indexSrc = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8');
const confirmAndSendSrc = indexSrc.match(/const confirmAndSend = (async \(\) => \{[\s\S]*?\n  \});/)[1];
const confirmAndSendCode = transformSync(`(${confirmAndSendSrc})()`, { loader: 'ts' }).code;
const LINE_PREFIX = 'https://line.me/R/oaMessage/%40kiwimu/?';

async function runCheckout(responses, { mobile = true, cart = CART, pickupTime = '14:00' } = {}) {
  const calls = { waits: 0, fetch: [], ga: [], discord: [], notices: [], checkoutErrors: [], cleared: 0, orderMessage: null, desktopSuccess: false, submitting: [] };
  const window = { setTimeout: (done) => { calls.waits += 1; done(); }, location: { href: 'https://map.kiwimu.com/menu' }, open() { throw new Error('window.open must not be called'); } };
  const context = {
    ...client,
    cart, submitting: false, submitLockRef: { current: false }, user: null, orderNote: '',
    customerName: '測試顧客', customerPhone: '0912345678', pickupDate: new Date(2026, 9, 25), pickupTime,
    setSubmitting: (value) => calls.submitting.push(value),
    setCheckoutError: (value) => calls.checkoutErrors.push(value),
    setShowCheckoutConfirm() {},
    showUiNotice: (message, tone) => calls.notices.push({ message, tone }),
    setCheckoutFieldErrors: (value) => { calls.fieldErrors = plain(value); },
    focusFirstCheckoutError: (fields) => { calls.focused = plain(fields); },
    setCustomerPhone: (value) => { calls.phoneSet = value; },
    track: (name, payload) => calls.ga.push({ name, payload: plain(payload) }),
    generateOrderNumberCandidate: () => 'ORD-PROP',
    calculateTotal: () => cart.reduce((sum, item) => sum + client.parseCartUnitPrice(item.price) * item.count, 0),
    getGAClientId: () => null,
    storedUTMParams: null,
    getUTMParams: () => ({ utm_source: null, utm_medium: null, utm_campaign: null, utm_content: null, utm_term: null, referrer: null }),
    getOrderAttribution: () => ({ utm_source: null, utm_medium: null, utm_campaign: null, utm_content: null, utm_term: null, mbti_type: null, from_mbti_test: false }),
    fetch: async (url, init) => {
      if (url !== '/api/map-order') throw new Error(`unexpected external request: ${url}`);
      calls.fetch.push(JSON.parse(init.body));
      // 陣列＝依序回應（測自動重試）；單一值＝每次都一樣
      const api = Array.isArray(responses) ? responses[calls.fetch.length - 1] : responses;
      if (api === 'network') throw new TypeError('Failed to fetch');
      return { ok: api.status >= 200 && api.status < 300, status: api.status, json: async () => (api.body === undefined ? Promise.reject(new SyntaxError('not json')) : api.body) };
    },
    sendReliableGaEvent: async (name, payload) => { calls.ga.push({ name, payload: plain(payload) }); },
    notifyDiscordOrder: async (payload) => { calls.discord.push(plain(payload)); },
    clearCart: () => { calls.cleared += 1; },
    isMobileDevice: () => mobile,
    window,
    setOrderMessage: (value) => { calls.orderMessage = value; },
    setShowDesktopOrderSuccess: (value) => { calls.desktopSuccess = value; },
    setOrderUnconfirmed: (value) => { calls.orderUnconfirmed = value; },
    setGuestOrderId: (value) => { calls.guestOrderId = value; },
    setOrderClaimStatus() {}, setOrderClaimMessage() {},
    console: { error() {}, warn() {}, log() {} },
  };
  await vm.runInNewContext(confirmAndSendCode, context);
  const href = window.location.href;
  const lineMessage = href.startsWith(LINE_PREFIX) ? decodeURIComponent(href.slice(LINE_PREFIX.length)) : null;
  if (lineMessage !== null) assert.ok(!lineMessage.startsWith("text="), "LINE must open with the order itself");
  return { calls, href, lineMessage };
}

// 2a. 400：停下、顯示 API 訊息；不轉 LINE、不發 Discord、不送 GA4、購物車保留。
{
  const { calls, href, lineMessage } = await runCheckout({ status: 400, body: { error: REJECT_MESSAGE } });
  assert.equal(calls.fetch.length, 1);
  assert.equal(calls.checkoutErrors.at(-1), REJECT_UI_MESSAGE);
  assert.ok(calls.checkoutErrors.at(-1).endsWith(client.LINE_CONTACT_HINT), 'rejected UI must end with the LINE contact hint');
  assert.deepEqual(calls.notices, [{ message: REJECT_UI_MESSAGE, tone: 'error' }]);
  assert.equal(calls.discord.length, 0, 'rejected order must not notify Discord');
  assert.equal(calls.ga.length, 0, 'rejected order must not send GA4 purchase');
  assert.equal(lineMessage, null, 'rejected order must not redirect to LINE');
  assert.equal(href, 'https://map.kiwimu.com/menu');
  assert.equal(calls.cleared, 0);
  assert.equal(calls.orderMessage, null);
  assert.equal(calls.submitting.at(-1), false);
}
// 2b. 400 但訊息不是給顧客看的（英文技術訊息）→ 顯示通用說明，同樣停下。
{
  const { calls, lineMessage } = await runCheckout({ status: 400, body: { error: 'Invalid payment_status' } });
  assert.equal(calls.checkoutErrors.at(-1), client.ORDER_REJECTED_FALLBACK_MESSAGE);
  assert.equal(lineMessage, null);
  assert.equal(calls.discord.length, 0);
}
// 2c. 5xx／網路失敗：照常轉 LINE，金額標成預估、待門市確認；Discord 標未確認；不送 GA4。
for (const api of [{ status: 500, body: { error: 'Internal server error' } }, { status: 502 }, 'network']) {
  const { calls, lineMessage } = await runCheckout(api);
  assert.ok(lineMessage, 'fallback must still redirect to LINE');
  assert.match(lineMessage, /預估金額：\$3900（系統暫時無法確認，待門市確認）/);
  assert.match(lineMessage, /請等門市回覆金額後再轉帳/);
  assert.doesNotMatch(lineMessage, /總金額：/);
  assert.match(lineMessage, /訂單編號：ORD-PROP/);
  assert.equal(calls.ga.length, 0);
  assert.equal(calls.discord.length, 1);
  assert.equal(calls.discord[0].amountConfirmed, false);
  assert.equal(calls.guestOrderId, null, '沒進資料庫的訂單不能提供存進護照');
  assert.equal(calls.discord[0].totalAmount, 3900);
  assert.equal(calls.discord[0].pickupDate, '2026-10-25 14:00', '備援 Discord 要帶取貨時間');
  assert.match(lineMessage, /取貨日期：2026-10-25\n取貨時間：14:00\n/);
  assert.equal(calls.cleared, 1);
  assert.equal(calls.checkoutErrors.at(-1), null);
}
// 2d. 200：LINE、GA4 一律用伺服器 total_price 與逐項價格；價格不同要提示顧客；前端不發 Discord。
{
  const { calls, lineMessage } = await runCheckout({ status: 200, body: { success: true, order: SERVER_ORDER } });
  assert.match(lineMessage, /訂單編號：ORD-SERVER-1/);
  assert.match(lineMessage, /總金額：\$4100\n（金額已依最新菜單更新）/);
  assert.match(lineMessage, /● 巴斯克乳酪蛋糕 \| 6吋 x 2（單價 \$1990）/);
  assert.doesNotMatch(lineMessage, /3900|預估金額|待門市確認/);
  assert.match(lineMessage, /取貨日期：2026-10-25\n取貨時間：14:00\n/);
  assert.equal(calls.fetch[0].order.pickup_date, '2026-10-25 14:00', '建單要把取貨時間送進 pickup_date');
  assert.deepEqual(calls.ga, [{ name: 'purchase', payload: {
    transaction_id: 'ORD-SERVER-1', value: 4100, currency: 'TWD',
    items: [
      { item_name: '巴斯克乳酪蛋糕', item_variant: '6吋', price: 1990, quantity: 2 },
      { item_name: '月島餅乾', item_variant: '標準', price: 120, quantity: 1 },
    ],
  } }]);
  // 建單成功的 Discord 通知改由 /api/map-order 在伺服器端發，前端不再發。
  assert.equal(calls.discord.length, 0, 'confirmed order must not notify Discord from the browser');
  assert.ok(calls.notices.some((notice) => notice.message === client.PRICE_UPDATED_NOTICE));
  assert.equal(calls.cleared, 1);
}
// 2e. 200 且價格與畫面一致：不提示；桌機顯示訂單訊息、不導頁。
{
  const cart = [{ ...CART[0], price: '$1,990' }, CART[1]];
  const { calls, href } = await runCheckout({ status: 200, body: { order: SERVER_ORDER } }, { mobile: false, cart });
  assert.equal(href, 'https://map.kiwimu.com/menu');
  assert.equal(calls.desktopSuccess, true);
  assert.match(calls.orderMessage, /總金額：\$4100\n取貨日期：2026-10-25\n取貨時間：14:00/);
  assert.equal(calls.notices.length, 0);
  assert.equal(calls.ga.length, 1);
}
// 2e2. 沒選取貨時間：停下並標在時間欄位，不建單、不轉 LINE。
{
  const { calls, lineMessage } = await runCheckout({ status: 200, body: { order: SERVER_ORDER } }, { pickupTime: '' });
  assert.equal(calls.fetch.length, 0);
  assert.equal(lineMessage, null);
  assert.deepEqual(calls.fieldErrors, { time: '請選擇取貨時間' });
  assert.deepEqual(calls.focused, ['time']);
  assert.equal(calls.notices.length, 0);
}
// 2e3. 整點時段：週二至五 13–18、週六 11–19、週日 11–18（可選到打烊整點）。
assert.deepEqual(plain(client.getPickupTimeSlots(new Date(2026, 9, 25))), ['11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00']); // 週日
assert.deepEqual(plain(client.getPickupTimeSlots(new Date(2026, 9, 24))), ['11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00']); // 週六
assert.deepEqual(plain(client.getPickupTimeSlots(new Date(2026, 9, 27))), ['13:00', '14:00', '15:00', '16:00', '17:00', '18:00']); // 週二
// 舊呼叫端沒帶 pickupTime：訊息不出現取貨時間行，Discord 只帶日期。
{
  const contact = { customerName: 'A', customerPhone: '0912345678', pickupDate: '2026-10-25', orderNote: '' };
  assert.doesNotMatch(client.buildLineOrderMessage({ kind: 'unconfirmed', orderNumber: 'X' }, contact, CART), /取貨時間/);
  assert.equal(client.buildDiscordOrderPayload({ kind: 'unconfirmed', orderNumber: 'X' }, contact, CART).pickupDate, '2026-10-25');
}
// 2e4. 第一次失敗、重試成功：同一個訂單編號再送一次，照正常訂單處理，不發「未確認」通知。
for (const first of ['network', { status: 500, body: null }, { status: 504 }]) {
  const { calls, lineMessage } = await runCheckout([first, { status: 200, body: { order: SERVER_ORDER } }]);
  assert.equal(calls.fetch.length, 2);
  assert.deepEqual(calls.fetch[0], calls.fetch[1], '重試要送一模一樣的內容（含訂單編號）');
  assert.equal(calls.waits, 1);
  assert.equal(calls.discord.length, 0);
  assert.equal(calls.ga.length, 1);
  assert.match(lineMessage, /總金額：\$4100/);
}
// 2e5. 兩次都失敗才走備援；4xx 不重試。
assert.equal((await runCheckout('network')).calls.fetch.length, 2);
for (const status of [400, 401, 429]) assert.equal((await runCheckout({ status, body: null })).calls.fetch.length, 1);
// 2e6. 伺服器認出重複送單：沿用原編號、提示客人、LINE 訊息註明，不再送一次 GA4 purchase。
{
  const { calls, lineMessage } = await runCheckout({ status: 200, body: { duplicate: true, order: SERVER_ORDER } });
  assert.match(lineMessage, /訂單編號：ORD-SERVER-1\n（重複送出，與先前是同一張訂單）/);
  assert.equal(calls.ga.length, 0);
  assert.deepEqual(calls.notices, [{ message: client.REPEATED_ORDER_NOTICE, tone: 'info' }]);
}
// 2f. 200 但回應缺金額：當成未確認（不送 GA4、金額標待確認），沿用訂單編號。
{
  const { calls, lineMessage } = await runCheckout({ status: 200, body: { order: { order_number: 'ORD-SERVER-2' } } });
  assert.equal(calls.ga.length, 0);
  assert.match(lineMessage, /訂單編號：ORD-SERVER-2[\s\S]*預估金額：\$3900（系統暫時無法確認，待門市確認）/);
  assert.equal(calls.discord[0].amountConfirmed, false);
}

// ── 3. Discord 通知內容（global fetch 換成 stub，不連 Discord）─────────────────
{
  const { outputFiles } = await build({
    entryPoints: [new URL('../api/notify-discord-order.ts', import.meta.url).pathname],
    bundle: true, platform: 'node', format: 'esm', target: 'es2022', write: false,
  });
  const { default: notifyHandler } = await toModule(outputFiles[0].text);
  for (const key of ['DISCORD_TOKEN', 'DISCORD_NOTIFY_SIGNING_SECRET', 'DISCORD_NOTIFY_REQUIRE_SIGNATURE', 'INTERNAL_API_TOKEN']) delete process.env[key];
  process.env.DISCORD_WEBHOOK_URL = 'https://discord.invalid/test-webhook';
  const sent = [];
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://discord.invalid/test-webhook'), 'only the stub webhook may be called');
    sent.push(JSON.parse(init.body).content);
    return { ok: true, status: 204, statusText: 'No Content', json: async () => null };
  };
  const notify = async (body) => {
    const res = { statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    // 測試環境沒有 Supabase env，handler 會 console.error 一個帶堆疊的錯誤；堆疊裡含整段
    // data: URL 打包程式碼（每行 >1MB），會灌爆 CI 紀錄。這裡只收第一個參數字串，不印出來。
    const originalError = console.error;
    const errors = [];
    console.error = (first) => { errors.push(String(first)); };
    try {
      await notifyHandler({ method: 'POST', headers: { origin: 'https://map.kiwimu.com' }, body }, res);
    } finally {
      console.error = originalError;
    }
    assert.ok(errors.every((line) => line.length < 500), 'console.error 不應印出超長內容');
    assert.equal(res.statusCode, 200);
    return sent.at(-1);
  };
  const contact = { customerName: '測試顧客', customerPhone: '0912345678', pickupDate: '2026-10-25', orderNote: '' };
  const unconfirmed = await notify(client.buildDiscordOrderPayload({ kind: 'unconfirmed', orderNumber: 'ORD-PROP' }, contact, CART));
  assert.match(unconfirmed, /⚠️ 金額未經系統確認/);
  assert.match(unconfirmed, /💰 預估金額：\$3900（待門市確認）/);
  assert.doesNotMatch(unconfirmed, /總金額|單價/);
  const confirmedOutcome = client.resolveMapOrderOutcome({ status: 200, body: { order: SERVER_ORDER }, proposedOrderId: 'ORD-PROP', cart: CART });
  const confirmedMsg = await notify(client.buildDiscordOrderPayload(confirmedOutcome, contact, CART));
  // 備援端點只給「訂單不在資料庫」的情況用：就算請求說已確認，也一律標未確認。
  assert.match(confirmedMsg, /⚠️ 金額未經系統確認/);
  assert.match(confirmedMsg, /💰 預估金額：\$4100（待門市確認）/);
  assert.match(confirmedMsg, /• 巴斯克乳酪蛋糕 \| 6吋 x 2（單價 \$1990）/);
  // 舊格式呼叫（沒有 amountConfirmed、price 是字串）：照樣出訊息，價格字串不顯示。
  const legacy = await notify({ orderId: 'X', totalAmount: 100, items: [{ name: 'A', spec: 'B', count: 1, price: '$100' }] });
  assert.match(legacy, /💰 預估金額：\$100（待門市確認）/);
  assert.match(legacy, /• A \| B x 1$/m);
}

console.log('Map order client: outcome routing (400 stop / 5xx+network fallback / 200 server prices), real confirmAndSend in vm, Discord labels passed; all external requests stubbed.');
