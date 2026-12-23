import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createClient } from '@supabase/supabase-js';
import { transform } from 'esbuild';

const app = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8');
const start = app.indexOf('    const client = supabase;', app.indexOf('// --- AUTH ---'));
const source = app.slice(start, app.indexOf('  }, []);', start));
const { code } = await transform('(() => {\n' + source + '\n})()', { loader: 'ts' });
let listener, popup, run, account = 'a', profile;
const events = [];
const profiles = [];
let latest = { data: [{ mbti_type: 'infp', result_type: 'INFP', suffix: 'A' }] };
const query = {
  select() { return this; }, eq() { return this; },
  single() { return new Promise(resolve => profiles.push(resolve)); },
};
const stop = vm.runInNewContext(code, {
  setProfile(value) { profile = value; }, setUser() {},
  trackUserEvent(name) { events.push(name); }, PASSPORT_AUTH_COMPLETE_EVENT: 'complete',
  window: {
    location: { pathname: '/menu' },
    setTimeout(fn) { run = fn; return 1; }, clearTimeout() { run = undefined; },
    addEventListener(_, fn) { popup = fn; }, removeEventListener() {},
  },
  supabase: {
    auth: {
      async getSession() { return { data: { session: account ? { user: { id: account } } : null } }; },
      onAuthStateChange(fn) { listener = fn; return { data: { subscription: { unsubscribe() {} } } }; },
    }, from() { return query; }, async rpc(name) { return name === 'get_my_latest_mbti_result' ? latest : {}; },
  },
});
const flush = async () => { run?.(); await new Promise(resolve => setImmediate(resolve)); };
await flush();
listener('SIGNED_IN'); popup(); await flush();
assert.deepEqual(events, ['site_visited', 'session_restored']);
listener('SIGNED_OUT');
account = 'b';
listener('SIGNED_IN'); popup(); await flush();
assert.deepEqual(events, ['site_visited', 'session_restored', 'site_visited', 'login_success']);
profiles[1]({ data: { nickname: 'new', mbti_type: null } }); profiles[0]({ data: { nickname: 'old', mbti_type: null } });
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual({ ...profile }, { nickname: 'new', mbti_type: 'INFP-A' }, 'Personality comes from the latest quiz run');
listener('SIGNED_OUT'); assert.equal(profile, null);
// 沒做過測驗、或讀取失敗：會員資料照常顯示，不帶人格
for (const [i, value] of [{ data: [] }, { data: null, error: { message: 'offline' } }].entries()) {
  latest = value; account = `none${i}`;
  listener('SIGNED_IN'); await flush();
  profiles.at(-1)({ data: { nickname: account, mbti_type: null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual({ ...profile }, { nickname: account, mbti_type: null });
  listener('SIGNED_OUT');
}
// 人格查詢還沒回來：姓名先顯示，人格回來再補；期間登出就不補
for (const leave of [false, true]) {
  let answer; latest = new Promise(resolve => { answer = resolve; }); account = `slow${leave}`;
  listener('SIGNED_IN'); await flush();
  profiles.at(-1)({ data: { nickname: account, mbti_type: null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual({ ...profile }, { nickname: account, mbti_type: null });
  if (leave) listener('SIGNED_OUT');
  answer({ data: [{ mbti_type: 'ESTJ', suffix: 'T' }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(profile?.mbti_type, leave ? undefined : 'ESTJ-T');
  listener('SIGNED_OUT');
}
stop();

// The same effect with the real supabase-js client. A saved session must count as a restore
// whenever the page subscribes, because SIGNED_IN can arrive before or after that.
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const session = id => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id, aud: 'authenticated', email: 'guest@example.invalid' };
  return JSON.stringify({ access_token: b64({ alg: 'HS256' }) + '.' + b64({ sub: id, exp }) + '.c2ln',
    refresh_token: 'r', expires_at: exp, expires_in: 3600, token_type: 'bearer', user });
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function real(delay, saved) {
  const memory = saved ? { auth: session('11111111-1111-4111-8111-111111111111') } : {};
  const client = createClient('https://auth.example.invalid', 'key', {
    global: { fetch: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }) },
    auth: { storageKey: 'auth', persistSession: true, autoRefreshToken: false, flowType: 'pkce', storage: {
      getItem: async key => memory[key] ?? null,
      setItem: async (key, value) => { memory[key] = value; },
      removeItem: async key => { delete memory[key]; },
    } },
  });
  if (delay !== null) await wait(delay);
  const seen = [];
  let complete;
  const unmount = vm.runInNewContext(code, {
    supabase: client, setUser() {}, setProfile() {}, console, Promise,
    trackUserEvent(name) { seen.push(name); }, PASSPORT_AUTH_COMPLETE_EVENT: 'complete',
    window: { location: { pathname: '/menu' }, setTimeout, clearTimeout,
      addEventListener(_, fn) { complete = fn; }, removeEventListener() {} },
  });
  await wait(50);
  if (!saved) {
    assert.deepEqual(seen, [], 'A guest has no login events');
    memory.auth = session('22222222-2222-4222-8222-222222222222'); // Passport writes the shared session.
    complete();
    await wait(50);
  }
  unmount();
  return seen;
}
for (const delay of [null, 0, 5]) {
  assert.deepEqual(await real(delay, true), ['site_visited', 'session_restored'], 'Saved session, subscribe delay ' + delay);
}
assert.deepEqual(await real(null, false), ['site_visited', 'login_success'], 'Login through the Passport popup');
console.log('PASS Map auth restore, duplicate callbacks, stale profiles, logout, real client ordering');
process.exit(0);
