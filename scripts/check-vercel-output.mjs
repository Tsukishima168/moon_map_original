// 檢查 .vercel/output 的 /menu 設定與函式（CI 在 vercel-build 之後執行；不連外部網路）。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'

const OUT = new URL('../.vercel/output/', import.meta.url)
const json = (path) => JSON.parse(readFileSync(new URL(path, OUT), 'utf8'))

// 路由：/menu 導到函式；其餘找不到的網址回 404 頁
const { routes } = json('config.json')
const afterFilesystem = routes.slice(routes.findIndex((route) => route.handle === 'filesystem') + 1)
const routeFor = (path) => afterFilesystem.find((route) => new RegExp(route.src).test(path))
for (const path of ['/menu', '/menu/', '/Menu']) assert.equal(routeFor(path).dest, '/menu')
for (const path of ['/no-such-page', '/menu/x', '/assets/missing.js']) assert.deepEqual([routeFor(path).status, routeFor(path).dest], [404, '/404.html'])
assert.ok(existsSync(new URL('static/404.html', OUT)) && existsSync(new URL('static/index.html', OUT)))

// Prerender 設定：檔名對得上、參數共用快取、會過期
const prerender = json('functions/menu.prerender-config.json')
assert.ok(existsSync(new URL(`functions/${prerender.fallback}`, OUT)))
assert.deepEqual(prerender.allowQuery, [])
assert.ok(prerender.expiration > 0 && prerender.expiration <= 3600)
const { handler: entry } = json('functions/menu.func/.vc-config.json')

// 函式：正式菜單 → 200 有文字版；任何失敗 → 非 200（Vercel 才會保留上一版），但仍附上可開啟 App 的外殼
const { default: handler } = createRequire(import.meta.url)(new URL(`functions/menu.func/${entry}`, OUT).pathname)
const run = async (fetchStub) => {
  globalThis.fetch = fetchStub
  const res = { headers: {}, setHeader(key, value) { this.headers[key.toLowerCase()] = value }, end(body) { this.body = body } }
  await handler({}, res)
  return res
}
const reply = (body, ok = true) => async () => ({ ok, json: async () => body })
const menu = { success: true, fallback: false, data: [{ id: 'basque', items: [{ name: '測試巴斯克', prices: [{ spec: '六吋', price: '$1' }] }] }] }

const good = await run(reply(menu))
assert.equal(good.statusCode, 200)
assert.match(good.headers['content-type'], /text\/html/)
assert.ok(good.body.includes('<strong>測試巴斯克</strong><br>六吋 $1') && good.body.includes('type="module"'))

console.error = () => {}
for (const bad of [
  reply(null, false),
  reply({ ...menu, fallback: true }),
  reply({ ...menu, data: [null] }),
  async () => { throw new Error('offline') },
  async () => ({ ok: true, json: async () => JSON.parse('<html>') }),
]) {
  const res = await run(bad)
  assert.notEqual(res.statusCode, 200)
  assert.ok(res.body.includes('<div id="root"></div>') && res.body.includes('type="module"'))
}

console.log('vercel output: ok')
