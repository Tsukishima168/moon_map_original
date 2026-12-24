import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MENU_TITLE,
  MENU_URL,
  STORE_ADDRESS,
  STORE_HOURS,
  STORE_PHONE,
  buildFallbackMenu,
  fillMenuText,
  renderMenuShell,
  renderMenuText,
} from './static-pages.mjs'

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const committed = JSON.parse(readFileSync(new URL('../public/menu.json', import.meta.url), 'utf8'))

// /menu 外殼：標題與標準網址都換成 /menu，首頁專屬內容拿掉
const shell = renderMenuShell(indexHtml)
assert.ok(shell.includes(`<title>${MENU_TITLE}</title>`))
assert.ok(shell.includes(`<link rel="canonical" href="${MENU_URL}"`))
assert.ok(shell.includes(`<meta property="og:url" content="${MENU_URL}"`))
assert.ok(!shell.includes('門市在哪裡？') && shell.includes('<noscript><link'))
assert.ok(indexHtml.includes(STORE_HOURS) && indexHtml.includes(STORE_ADDRESS))
assert.ok(indexHtml.includes('href="/menu"'))
assert.throws(() => renderMenuShell(indexHtml.replace(/<link rel="canonical"[^>]*>/, '')))

// 與前端同一套標題、地址、營業時間
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
assert.ok(read('../index.tsx').includes(`document.title = '${MENU_TITLE}'`))
assert.ok(read('../src/config/site.ts').includes(`address_text: "${STORE_ADDRESS}"`))
assert.ok(read('../src/config/site.ts').includes(`phone_text: "${STORE_PHONE}"`))
assert.ok(read('../src/config/site.ts').includes(`hours_text: "${STORE_HOURS}"`))
// 靜態快照不承諾固定天數，頁首和日曆使用同一份營業設定。
const menuApp = read('../index.tsx')
assert.ok(shell.includes('取貨日以預訂日曆為準') && !shell.includes('最快三天後'))
assert.ok(menuApp.includes('getEffectiveMinAdvanceDays(pickupSettings.reservationRules)'))
assert.ok(menuApp.includes('taipeiKeyToLocalDate(leadDays)'))
assert.ok(menuApp.includes('taipeiKeyToLocalDate(maxLeadDays)'))
assert.ok(menuApp.includes('<MenuPageHeader pickupHint={pickupHint}'))
assert.ok(read('../src/components/MenuPageHeader.tsx').includes('{pickupHint}'))
// Build Output API v3 必須把安全標頭、舊別名 noindex 與 sin1 明確寫出
const vercelBuildScript = read('./vercel-build.mjs')
assert.ok(vercelBuildScript.includes('X-Content-Type-Options') && vercelBuildScript.includes('Strict-Transport-Security'))
assert.ok(vercelBuildScript.includes("value: 'moon-map-original.vercel.app'") && vercelBuildScript.includes("X-Robots-Tag"))
assert.ok(vercelBuildScript.includes("regions: ['sin1']"))

// 文字版菜單：每個品項與價格都在，季節品有標示，飲品不寫價格，文字有跳脫
const livePayload = { success: true, fallback: false, data: structuredClone(committed) }
livePayload.data[0].items.unshift({ name: '<b>測試&品', description: '<i>說明</i>', prices: [{ spec: '六吋', price: '$1,234' }], seasonal: true })
livePayload.data.at(-1).items[0].prices = [{ spec: '一般', price: '$98765' }]
const menuPage = fillMenuText(shell, livePayload)
for (const category of committed) {
  for (const item of category.items) {
    const prices = category.hidePrice ? '' : item.prices.map(({ spec, price }) => `${spec} ${price}`).join('、')
    const expected = `<strong>${item.name}</strong>${prices ? `<br>${prices}` : ''}`
    assert.ok(menuPage.includes(expected), expected)
  }
}
assert.ok(menuPage.includes('<strong>&lt;b&gt;測試&amp;品</strong>（季節限定）<br>六吋 $1,234<br>&lt;i&gt;說明&lt;/i&gt;'))
assert.ok(!menuPage.includes('$98765'))
assert.equal(menuPage.match(/<h1/g).length, 1)
const json = menuPage.match(/id="menu-schema">([^<]*)<\/script>/)[1]
const menuSchema = JSON.parse(json)
assert.equal(menuSchema['@id'], MENU_URL)
assert.equal(menuSchema.hasMenuSection[0].hasMenuItem[0].name, '<b>測試&品')
assert.equal(menuSchema.hasMenuSection.flatMap(section => section.hasMenuItem).length,
  livePayload.data.flatMap(category => category.items).length)
const auxJson = menuPage.match(/id="menu-faq-schema">([^<]*)<\/script>/)[1]
const auxSchema = JSON.parse(auxJson)
assert.equal(auxSchema['@graph'][0]['@type'], 'BreadcrumbList')
assert.equal(auxSchema['@graph'][1]['@type'], 'FAQPage')
assert.equal(auxSchema['@graph'][1].mainEntity.length, 5)
assert.ok(menuPage.includes('月島甜點店在哪裡？'))

// 不是正式菜單就不寫文字版，但頁面外殼照常
for (const bad of [null, { success: false }, { ...livePayload, fallback: true }, { ...livePayload, data: [] }, { ...livePayload, data: [null] }]) {
  assert.equal(renderMenuText(bad), null)
  assert.equal(buildFallbackMenu(bad, committed), null)
  assert.ok(!fillMenuText(shell, bad).includes('menu-schema'))
  assert.ok(fillMenuText(shell, bad).includes('<div id="root"></div>'))
}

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
