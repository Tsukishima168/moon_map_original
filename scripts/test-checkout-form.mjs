// 訂購表單檢查（lib/map-order-client.ts）＋ confirmAndSend 在欄位不完整時的行為。
// 用法：node scripts/test-checkout-form.mjs（不連外部網路）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build, transformSync } from 'esbuild';

const toModule = async (code) => import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const { outputFiles } = await build({
  entryPoints: [new URL('../lib/map-order-client.ts', import.meta.url).pathname],
  bundle: true, format: 'esm', target: 'es2022', write: false,
});
const client = await toModule(outputFiles[0].text);
const plain = (value) => JSON.parse(JSON.stringify(value));

// 1. 手機號碼整理
const phoneCases = [
  ['0912345678', '0912345678'],
  ['0912 345 678', '0912345678'],
  ['0912-345-678', '0912345678'],
  ['+886 912 345 678', '0912345678'],
  ['+886-0912-345-678', '0912345678'],
  ['886912345678', '0912345678'],
  ['912345678', '0912345678'],
  ['０９１２３４５６７８', '0912345678'],
  ['(09)12-345678', '0912345678'],
];
for (const [raw, want] of phoneCases) assert.equal(client.normalizeTwMobile(raw), want, `normalize ${raw}`);
for (const bad of ['', '0212345678', '091234567', '09123456789', 'abc']) {
  const r = client.validateCheckoutForm({ customerName: '王小明', customerPhone: bad, pickupDate: new Date(), pickupTime: '13:00' });
  assert.equal(r.ok, false, `phone ${bad} should fail`);
  assert.ok(r.errors.phone, `phone ${bad} has message`);
}

// 2. 一次列出全部缺漏，順序固定
const empty = client.validateCheckoutForm({ customerName: ' ', customerPhone: '', pickupDate: null, pickupTime: '' });
assert.deepEqual(client.listCheckoutErrorFields(empty.errors), ['name', 'phone', 'date', 'time']);
const ok = client.validateCheckoutForm({ customerName: ' 王小明 ', customerPhone: '0912 345 678', pickupDate: new Date(), pickupTime: '13:00' });
assert.equal(ok.ok, true);
assert.equal(ok.phone, '0912345678');
assert.equal(ok.name, '王小明');

// 3. 真正的 confirmAndSend：欄位不完整時不送單、標出全部錯誤、送 checkout_form_error
const indexSrc = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8');
const src = indexSrc.match(/const confirmAndSend = (async \(\) => \{[\s\S]*?\n  \});/)[1];
const code = transformSync(`(${src})()`, { loader: 'ts' }).code;
const calls = { track: [], fetch: 0, submitting: [] };
await vm.runInNewContext(code, {
  ...client,
  cart: [{ name: '巴斯克', spec: '6吋', price: '$1,890', count: 1 }],
  submitting: false, submitLockRef: { current: false },
  customerName: '', customerPhone: '0912 345', pickupDate: null, pickupTime: '',
  setSubmitting: (v) => calls.submitting.push(v), setCheckoutError() {},
  showUiNotice: () => { throw new Error('欄位錯誤不應再用浮動提示'); },
  setShowCheckoutConfirm() {},
  setCheckoutFieldErrors: (v) => { calls.fieldErrors = plain(v); },
  focusFirstCheckoutError: (f) => { calls.focused = plain(f); },
  setCustomerPhone() {},
  track: (name, payload) => calls.track.push({ name, payload: plain(payload) }),
  fetch: async () => { calls.fetch += 1; throw new Error('不應送單'); },
  console: { error() {}, warn() {}, log() {} },
});
assert.equal(calls.fetch, 0);
assert.deepEqual(Object.keys(calls.fieldErrors), ['name', 'phone', 'date', 'time']);
assert.deepEqual(calls.focused, ['name', 'phone', 'date', 'time']);
assert.deepEqual(calls.track, [{ name: 'checkout_form_error', payload: { error_fields: 'name,phone,date,time', error_count: 4, first_error_field: 'name' } }]);
assert.deepEqual(calls.submitting, [true, false]);

console.log('Checkout form: phone cleanup (spaces/dashes/+886/full-width), all missing fields listed at once, no order sent while invalid, checkout_form_error tracked.');
