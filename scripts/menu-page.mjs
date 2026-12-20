/**
 * /menu 的 Vercel Prerender Function（ISR）。由 scripts/vercel-build.mjs 打包，不是 /api 端點。
 *
 * 快取滿一小時後，下一次有人開頁就在背景依正式菜單重產；客人不會等這支函式。
 * 讀不到正式菜單就回 503：Vercel 會把非 200 當成更新失敗，保留上一版並稍後重試。
 * （回 200 的空殼會蓋掉好的那一版，文字版就消失一小時。）
 */
import { fetchMenuPayload, fillMenuText, isLiveMenu } from './static-pages.mjs'

/* global __MENU_SHELL__ */ // 建置時由 esbuild define 填入
export default async function handler(_req, res) {
  const payload = await fetchMenuPayload()
  const ok = isLiveMenu(payload)
  if (!ok) console.error('[menu-page] 讀不到正式菜單，沿用上一版')
  res.statusCode = ok ? 200 : 503
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  // 503 也附上外殼：就算真的送到瀏覽器，App 仍可開啟、可下單
  res.end(fillMenuText(__MENU_SHELL__, payload))
}
