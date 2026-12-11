/**
 * /menu 的 Vercel Prerender Function（ISR）。由 scripts/vercel-build.mjs 打包，不是 /api 端點。
 *
 * 每小時依正式菜單重產一次 HTML，結果由 CDN 快取；客人開頁不會等這支函式。
 * 讀不到正式菜單時仍回 200 的外殼（App 照常運作），只是這一輪沒有文字版。
 */
import { fetchMenuPayload, fillMenuText } from './static-pages.mjs'

/* global __MENU_SHELL__ */ // 建置時由 esbuild define 填入
export default async function handler(_req, res) {
  const payload = await fetchMenuPayload()
  if (payload?.fallback !== false) console.error('[menu-page] 讀不到正式菜單，這一輪不寫文字版')
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(fillMenuText(__MENU_SHELL__, payload))
}
