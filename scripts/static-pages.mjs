/**
 * 建置時產生的靜態檔（由 scripts/vercel-build.mjs 呼叫；純函式部分由 test-static-pages.mjs 測試）。
 *
 * 1. menu.html：/menu 專用的 HTML。原始碼就帶對標題與標準網址，不必等 JavaScript 改寫。
 * 2. menu.json：讀不到 /api/menu 時的備用菜單。建置時從正式菜單更新，避免價格過期。
 */

export const MENU_URL = 'https://map.kiwimu.com/menu'
export const MENU_TITLE = '月島甜點 | 甜點目錄' // 與 index.tsx 的 /menu 分頁標題一致

const replaceOnce = (html, pattern, replacement) => {
  const count = [...html.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))].length
  if (count !== 1) throw new Error(`menu.html：預期剛好 1 處符合 ${pattern}，實際 ${count} 處`)
  return html.replace(pattern, () => replacement)
}

/** 由首頁 HTML 產生 /menu 的 HTML。找不到要換的標籤就丟錯，讓 build 失敗而不是上線錯的頁。 */
export function renderMenuHtml(indexHtml) {
  const replacements = [
    [/<title>[^<]*<\/title>/, `<title>${MENU_TITLE}</title>`],
    [/<meta name="title" content="[^"]*"/, `<meta name="title" content="${MENU_TITLE}"`],
    [/<link rel="canonical" href="[^"]*"/, `<link rel="canonical" href="${MENU_URL}"`],
    [/<meta property="og:url" content="[^"]*"/, `<meta property="og:url" content="${MENU_URL}"`],
    [/<meta property="og:title" content="[^"]*"/, `<meta property="og:title" content="${MENU_TITLE}"`],
    [/<meta property="twitter:url" content="[^"]*"/, `<meta property="twitter:url" content="${MENU_URL}"`],
    [/<meta name="twitter:title" content="[^"]*"/, `<meta name="twitter:title" content="${MENU_TITLE}"`],
  ]
  return replacements.reduce((html, [pattern, value]) => replaceOnce(html, pattern, value), indexHtml)
}

/**
 * 把 /api/menu 的回應轉成備用菜單；內容不可信就回 null（呼叫端保留 repo 內的 menu.json）。
 * 季節品不寫進備用檔：下架日期由資料庫控制，備用檔過了季也不會自己更新。
 */
export function buildFallbackMenu(payload, committedMenu) {
  if (!payload || payload.success !== true || payload.fallback !== false || !Array.isArray(payload.data)) return null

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

export async function fetchFallbackMenu(committedMenu, url = 'https://map.kiwimu.com/api/menu') {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    if (!response.ok) return null
    return buildFallbackMenu(await response.json(), committedMenu)
  } catch {
    return null
  }
}
