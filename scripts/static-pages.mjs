/**
 * 靜態頁產生器（由 scripts/vercel-build.mjs 與 scripts/menu-page.mjs 使用；純函式由 test-static-pages.mjs 測試）。
 *
 * 1. /menu 的 HTML：原始碼就有正確標題、標準網址與文字版菜單，不執行 JavaScript 也讀得到。
 *    菜單文字由 scripts/menu-page.mjs 每小時依正式菜單重新產生，價格與季節品不會停在建置當天。
 * 2. menu.json：讀不到 /api/menu 時的備用菜單。建置時從正式菜單更新，避免價格過期。
 */

export const MENU_API_URL = 'https://map.kiwimu.com/api/menu'
export const MENU_URL = 'https://map.kiwimu.com/menu'
export const MENU_TITLE = '台南安南區甜點菜單｜千層、戚風、巴斯克、提拉米蘇｜月島甜點' // 與 index.tsx 的 /menu 分頁標題一致

// 與 src/config/site.ts 的 address_text／hours_text 一致（由測試把關）
export const STORE_ADDRESS = '台南市安南區本原街一段97巷168號'
export const STORE_HOURS = '週一公休；週二至五 13:00–18:00；週六 11:00–19:00；週日 11:00–18:00'
export const STORE_PHONE = '06-247-5468'
const LINE_URL = 'https://line.me/R/ti/p/@kiwimu'

// 只寫已確認事實，與 /menu 可見 FAQ 文字及 FAQPage JSON-LD 共用同一份來源。
export const MENU_FAQS = [
  {
    question: '月島甜點店在哪裡？',
    answer: `位於${STORE_ADDRESS}（果菜市場後面），電話 ${STORE_PHONE}。`,
  },
  {
    question: '月島甜點營業時間是幾點？',
    answer: `${STORE_HOURS}。`,
  },
  {
    question: '月島甜點有內用嗎？',
    answer: '提供內用與外帶；整顆慶祝蛋糕以預訂自取為主。',
  },
  {
    question: '月島甜點菜單有哪些品項？',
    answer: '主打千層、戚風、巴斯克、提拉米蘇與飲品，品項與價格見菜單頁，當週供應以店內為準。',
  },
  {
    question: '可以預訂整顆蛋糕嗎？',
    answer: '可以，請透過 shop.kiwimu.com 線上預訂或加入 LINE@ @kiwimu 訂購，取貨日以預訂日曆為準，取貨前一天製作。',
  },
]

const MENU_DESCRIPTION = `月島甜點菜單與價格：千層蛋糕、戚風蛋糕、巴斯克乳酪、提拉米蘇的品項、尺寸與售價。${STORE_ADDRESS}，線上預訂取貨日以預訂日曆為準。`

// 搜尋的人用的是品類名稱；資料庫的分類標題是「時間的切片 / Mille Crepe」這種文案
const CATEGORY_NAMES = {
  tiramisu: '提拉米蘇',
  basque: '巴斯克乳酪',
  chiffon: '戚風蛋糕',
  mille_crepe: '千層蛋糕',
  pudding: '單點甜點',
  drinks: '飲品',
}

const MENU_SLOT = '<!--menu-text-->'

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const replaceOnce = (html, pattern, replacement) => {
  const count = [...html.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))].length
  if (count !== 1) throw new Error(`/menu：預期剛好 1 處符合 ${pattern}，實際 ${count} 處`)
  return html.replace(pattern, () => replacement)
}

// 有 JavaScript 的瀏覽器先藏起文字版，等 App 掛載時整個換掉；主程式下載或執行失敗就把文字版放回來。
const HIDE_UNTIL_APP = `<style>.has-js [data-menu-text]{display:none}[data-menu-text]{max-width:760px;margin:0 auto;padding:32px 20px;line-height:1.8}[data-menu-text] h2{margin:32px 0 8px}[data-menu-text] li{margin:0 0 12px}</style>
  <script>(function(){var root=document.documentElement;root.classList.add('has-js');addEventListener('error',function(event){var target=event.target;if((target&&target.tagName==='SCRIPT'&&target.type==='module')||String(event.filename||'').indexOf(location.origin+'/assets/')===0)root.classList.remove('has-js')},true)})()</script>
  `

/** 由首頁 HTML 產生 /menu 的外殼（菜單文字留空位）。找不到要換的標籤就丟錯，讓 build 失敗而不是上線錯的頁。 */
export function renderMenuShell(indexHtml) {
  const replacements = [
    // 放在 <title> 前：錯誤監聽要比主程式的 script 標籤早就位
    [/<title>[^<]*<\/title>/, `${HIDE_UNTIL_APP}<title>${MENU_TITLE}</title>`],
    [/<meta name="title" content="[^"]*"/, `<meta name="title" content="${MENU_TITLE}"`],
    [/<meta name="description" content="[^"]*"/, `<meta name="description" content="${MENU_DESCRIPTION}"`],
    [/<link rel="canonical" href="[^"]*"/, `<link rel="canonical" href="${MENU_URL}"`],
    [/<meta property="og:url" content="[^"]*"/, `<meta property="og:url" content="${MENU_URL}"`],
    [/<meta property="og:title" content="[^"]*"/, `<meta property="og:title" content="${MENU_TITLE}"`],
    [/<meta property="og:description" content="[^"]*"/, `<meta property="og:description" content="${MENU_DESCRIPTION}"`],
    [/<meta property="twitter:url" content="[^"]*"/, `<meta property="twitter:url" content="${MENU_URL}"`],
    [/<meta name="twitter:title" content="[^"]*"/, `<meta name="twitter:title" content="${MENU_TITLE}"`],
    [/<meta name="twitter:description" content="[^"]*"/, `<meta name="twitter:description" content="${MENU_DESCRIPTION}"`],
    // 只替換首頁導覽，保留 head 內字型的 noscript 備援。
    [/<div id="root">\s*<main\b[^>]*>[\s\S]*?<\/main>\s*<\/div>/, `<div id="root">${MENU_SLOT}</div>`],
  ]
  return replacements.reduce((html, [pattern, value]) => replaceOnce(html, pattern, value), indexHtml)
}

/** 是不是可信的正式菜單：非備援，且每個分類、品項、價格的形狀都對。 */
export function isLiveMenu(payload) {
  return (
    payload?.success === true &&
    payload.fallback === false &&
    Array.isArray(payload.data) &&
    payload.data.some((category) => category?.items?.length > 0) &&
    payload.data.every(
      (category) =>
        category?.id &&
        Array.isArray(category.items) &&
        category.items.every((item) => item?.name && (item.prices == null || (Array.isArray(item.prices) && item.prices.every(Boolean))))
    )
  )
}

/** /api/menu 的回應轉成文字版菜單；不是正式菜單就回 null，寧可不寫也不寫舊價格。 */
export function renderMenuText(payload) {
  if (!isLiveMenu(payload)) return null
  const categories = payload.data.filter((category) => category.items.length > 0)

  const sections = categories.map((category) => {
    const isDrinks = category.hidePrice === true || category.id === 'drinks'
    const items = category.items.map((item) => {
      // 飲品前台不顯示價格，這裡也不寫
      const prices = isDrinks ? [] : (item.prices ?? [])
      const lines = [
        `<strong>${escapeHtml(item.name)}</strong>${item.seasonal === true ? '（季節限定）' : ''}`,
        prices.map(({ spec, price }) => `${escapeHtml(spec ?? '標準')} ${escapeHtml(price)}`).join('、'),
        escapeHtml(item.description),
      ]
      return `<li>${lines.filter(Boolean).join('<br>')}</li>`
    })
    const name = CATEGORY_NAMES[category.id] ?? category.title
    return `<section><h2>${escapeHtml(name)}</h2>${isDrinks ? '<p>飲品僅供店內飲用，不開放預訂。</p>' : ''}<ul>${items.join('')}</ul></section>`
  })

  const faqItems = MENU_FAQS.map(
    ({ question, answer }) => `<dt><strong>${escapeHtml(question)}</strong></dt><dd>${escapeHtml(answer)}</dd>`
  ).join('')

  return `<main data-menu-text>
<h1>月島甜點菜單與價格</h1>
<p>MOON MOON DESSERT 月島甜點咖啡店位於台南市安南區，主打千層蛋糕、戚風蛋糕、巴斯克乳酪與提拉米蘇，提供整顆慶祝蛋糕預訂自取。</p>
<ul>
<li>地址：${STORE_ADDRESS}（果菜市場後面）</li>
<li>電話：${STORE_PHONE}</li>
<li>營業時間：${STORE_HOURS}</li>
<li>預訂：線上預訂取貨日以預訂日曆為準，公休日與滿單日除外。</li>
<li><a href="https://shop.kiwimu.com/">線上預訂</a> · <a href="https://shop.kiwimu.com/shipping">取貨與配送</a></li>
<li>詢問：<a href="${LINE_URL}">LINE 官方帳號 @kiwimu</a></li>
</ul>
${sections.join('\n')}
<section aria-label="常見問題"><h2>月島甜點常見問題</h2><dl>${faqItems}</dl></section>
<p><a href="/">回首頁</a></p>
</main>`
}

export function fillMenuText(shell, payload) {
  const body = renderMenuText(payload)
  if (!body) return shell.replace(MENU_SLOT, '')
  // 與可見菜單採用同一次回應。價格含尺寸、組合與說明，保留原文，避免誤報單價。
  const menu = {
    '@context': 'https://schema.org',
    '@type': 'Menu',
    '@id': MENU_URL,
    url: MENU_URL,
    name: '月島甜點菜單與價格',
    inLanguage: 'zh-TW',
    provider: { '@id': 'https://map.kiwimu.com/#moonmoon' },
    hasMenuSection: payload.data.filter(category => category.items.length).map(category => ({
      '@type': 'MenuSection',
      name: CATEGORY_NAMES[category.id] ?? category.title,
      hasMenuItem: category.items.map(item => ({
        '@type': 'MenuItem',
        name: item.name,
        description: item.description || undefined,
      })),
    })),
  }
  const menuAuxSchema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${MENU_URL}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '月島甜點首頁', item: 'https://map.kiwimu.com/' },
          { '@type': 'ListItem', position: 2, name: '甜點菜單與價格', item: MENU_URL },
        ],
      },
      {
        '@type': 'FAQPage',
        '@id': `${MENU_URL}#faq`,
        mainEntity: MENU_FAQS.map(({ question, answer }) => ({
          '@type': 'Question',
          name: question,
          acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
      },
    ],
  }
  const json = JSON.stringify(menu).replace(/</g, '\\u003c')
  const auxJson = JSON.stringify(menuAuxSchema).replace(/</g, '\\u003c')
  return shell.replace(
    '</head>',
    () => `<script type="application/ld+json" id="menu-schema">${json}</script>\n<script type="application/ld+json" id="menu-faq-schema">${auxJson}</script>\n</head>`
  )
    .replace(MENU_SLOT, () => body)
}

export async function fetchMenuPayload(url = MENU_API_URL) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

/**
 * 把 /api/menu 的回應轉成備用菜單；內容不可信就回 null（呼叫端保留 repo 內的 menu.json）。
 * 季節品不寫進備用檔：下架日期由資料庫控制，備用檔過了季也不會自己更新。
 */
export function buildFallbackMenu(payload, committedMenu) {
  if (!isLiveMenu(payload)) return null

  const menu = payload.data.map((category) => ({
    id: category.id,
    title: category.title,
    subtitle: category.subtitle ?? '',
    ...(category.hidePrice ? { hidePrice: true } : {}),
    items: (category.items ?? [])
      .filter((item) => item.seasonal !== true)
      // hidePrice 分類（飲品）前台不顯示價格，備用檔也不寫
      .map(({ name, description, image, prices }) => ({
        name,
        description,
        image,
        prices: category.hidePrice ? [] : prices,
      })),
  }))

  // 分類要和 repo 內的備用檔一致，且每類都有品項、每個品項都有名稱與價格（hidePrice 除外），否則視為異常回應。
  const sameCategories =
    menu.length === committedMenu.length && committedMenu.every((category, i) => menu[i].id === category.id)
  const complete = menu.every(
    (category) =>
      category.items.length > 0 &&
      category.items.every((item) => item.name && (category.hidePrice || (Array.isArray(item.prices) && item.prices.length > 0)))
  )
  return sameCategories && complete ? menu : null
}
