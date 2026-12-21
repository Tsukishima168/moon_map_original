import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const tsx = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8');
const gaScript = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)]
  .map(match => match[1]).find(script => script.includes('__isProdKiwimuHost'))
  .replace('import.meta.env.VITE_GA4_ID', "'G-TEST'")
  .replace(/import \{ resolveEntryFrom \} from [^;]+;/, '');
const attributionCode = transformSync(readFileSync(new URL('../lib/attribution.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' }).code;
const runGA = (window) => {
  window.addEventListener ||= () => {};
  window.location.href ||= `https://${window.location.hostname}${window.location.pathname}${window.location.search}`;
  const context = { window, dataLayer: window.dataLayer, URLSearchParams, URL, module: { exports: {} },
    document: { cookie: '', createElement: () => ({}), head: { appendChild() {} } } };
  vm.runInNewContext(attributionCode, context);
  vm.runInNewContext(gaScript, context);
};

for (const path of ['/menu', '/menu/', '/MENU']) {
  const window = { location: { hostname: 'map.kiwimu.com', pathname: path, search: '' },
    __MOON_MAP_INITIAL_SEARCH__: '?from=mbti_universe_nav&utm_source=campaign', dataLayer: [] };
  runGA(window);
  const calls = window.dataLayer.map(call => [...call]);
  assert.equal(calls.filter(call => call[0] === 'event' && call[1] === 'menu_view').length, 1);
  assert.equal(calls.find(call => call[0] === 'config')[2].entry_from, 'mbti_universe_nav');
  assert.equal(calls.find(call => call[1] === 'menu_view')[2].utm_source, 'campaign');
  // 網址上的 utm 已被清掉，GA4 的 page_location 要帶回原始 utm_source（不帶 from）
  const pageLocation = new URL(calls.find(call => call[0] === 'config')[2].page_location);
  assert.equal(pageLocation.searchParams.get('utm_source'), 'campaign');
  assert.equal(pageLocation.searchParams.has('from'), false);
  assert.equal(pageLocation.pathname, path);
}

// 沒有 utm 時 page_location 就是目前網址
{
  const window = { location: { hostname: 'map.kiwimu.com', pathname: '/', search: '' }, __MOON_MAP_INITIAL_SEARCH__: '', dataLayer: [] };
  runGA(window);
  const config = window.dataLayer.map(call => [...call]).find(call => call[0] === 'config');
  assert.equal(config[2].page_location, 'https://map.kiwimu.com/');
}

for (const hostname of ['localhost', 'deployment-test.vercel.app']) {
  const window = { location: { hostname, pathname: '/menu', search: '' }, dataLayer: [] };
  runGA(window);
  assert.equal(window.dataLayer.length, 0);
}

const getUTMBody = tsx.match(/const getUTMParams = (\(\) => \{[\s\S]*?\n  \});/)[1];
const getUTMCode = transformSync(`(${getUTMBody})()`, { loader: 'ts' }).code;
let search = '?utm_source=campaign&utm_medium=social&utm_campaign=launch';
const store = new Map();
const context = { window: {}, document: { referrer: '' }, URLSearchParams,
  getInitialUrlSearch: () => search,
  sessionStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } };
const first = vm.runInNewContext(getUTMCode, context);
search = ''; // Reload after URL cleanup: use the existing session attribution.
const afterReload = vm.runInNewContext(getUTMCode, context);
assert.equal(first.utm_campaign, 'launch');
assert.equal(afterReload.utm_source, 'campaign');
assert.equal(afterReload.utm_medium, 'social');
store.set('moonmoon_utm_session', '{invalid-json');
assert.equal(vm.runInNewContext(getUTMCode, context).utm_source, null);
context.sessionStorage.getItem = () => { throw new Error('Storage unavailable'); };
assert.equal(vm.runInNewContext(getUTMCode, context).utm_source, null);
console.log('Map attribution: menu paths, production guard, initial source, reload and unavailable storage passed.');

for (const [source, medium, expected] of [['menu_board', 'qr', 1], ['menu_board', 'social', 0], ['ig', 'qr', 0]]) {
  const window = { location: { hostname: 'map.kiwimu.com', pathname: '/menu', search: '' },
    __MOON_MAP_INITIAL_SEARCH__: `?utm_source=${source}&utm_medium=${medium}`, dataLayer: [] }
  runGA(window)
  assert.equal(window.dataLayer.filter(call => call[1] === 'entrance_scan').length, expected)
}
