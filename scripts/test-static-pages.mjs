import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MENU_TITLE, MENU_URL, buildFallbackMenu, renderMenuHtml } from './static-pages.mjs'

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const committed = JSON.parse(readFileSync(new URL('../public/menu.json', import.meta.url), 'utf8'))

// menu.html：標題與標準網址都換成 /menu，其餘不動
const menuHtml = renderMenuHtml(indexHtml)
assert.ok(menuHtml.includes(`<title>${MENU_TITLE}</title>`))
assert.ok(menuHtml.includes(`<link rel="canonical" href="${MENU_URL}"`))
assert.ok(menuHtml.includes(`<meta property="og:url" content="${MENU_URL}"`))
assert.throws(() => renderMenuHtml(indexHtml.replace(/<link rel="canonical"[^>]*>/, '')))

// 備用菜單：排除季節品、帶入新價格、異常回應一律回 null
const payload = { success: true, fallback: false, data: structuredClone(committed) }
payload.data[0].items[0].prices[0].price = '$999'
payload.data[0].items.unshift({ ...payload.data[0].items[0], name: '季節測試品', seasonal: true })
const menu = buildFallbackMenu(payload, committed)
assert.equal(menu[0].items[0].name, committed[0].items[0].name)
assert.equal(menu[0].items[0].prices[0].price, '$999')
assert.equal(menu.at(-1).hidePrice, committed.at(-1).hidePrice)
assert.equal(buildFallbackMenu({ ...payload, fallback: true }, committed), null)
assert.equal(buildFallbackMenu({ ...payload, data: payload.data.slice(1) }, committed), null)
assert.equal(buildFallbackMenu({ success: true, fallback: false, data: committed.map((c) => ({ ...c, items: [] })) }, committed), null)
assert.equal(buildFallbackMenu(null, committed), null)

// robots.txt：公開菜單可讀、其他 API 不可讀、追蹤參數不擋、敏感參數要擋
const robots = readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8')
assert.ok(!/^Disallow: \/\*\?\*$/m.test(robots))
assert.ok(/^Allow: \/api\/menu\$$/m.test(robots) && /^Disallow: \/api\/$/m.test(robots))
assert.ok(/^Disallow: \/\*\?\*token=$/m.test(robots))

console.log('static pages: ok')
