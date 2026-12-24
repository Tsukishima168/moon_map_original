/**
 * Vercel Build Output API build script
 *
 * 架構說明：
 * - 前端：Vite build → .vercel/output/static/
 * - API functions：esbuild bundle → .vercel/output/functions/api/<name>.func/
 *
 * 好處：
 * - 每個 API function 是 self-contained bundle，不依賴 module resolution
 * - 新增 api/*.ts 或 api/_utils/*.ts 完全不需要動這個檔案
 * - 本地與 production 行為一致
 */

import { build } from 'esbuild'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  cpSync,
} from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { buildFallbackMenu, fetchMenuPayload, fillMenuText, renderMenuShell } from './static-pages.mjs'

// ── 1. Vite 前端 build ──────────────────────────────────────────────────────
console.log('▶ Building frontend (vite)...')
execSync('npx vite build', { stdio: 'inherit' })

// ── 2. 準備輸出目錄 ──────────────────────────────────────────────────────────
const OUT = '.vercel/output'
rmSync(OUT, { recursive: true, force: true })
mkdirSync(`${OUT}/static`, { recursive: true })
mkdirSync(`${OUT}/functions`, { recursive: true })

// ── 3. 複製靜態檔案 ──────────────────────────────────────────────────────────
cpSync('dist', `${OUT}/static`, { recursive: true })
console.log('✓ Static assets copied')
// 首頁填上真正的更新日期；/menu 內容來自資料庫，不寫日期。
execSync(`node scripts/sitemap-lastmod.mjs ${OUT}/static`, { stdio: 'inherit' })

const menuPayload = await fetchMenuPayload()

// 備用菜單：抓得到正式菜單就更新，抓不到就沿用 repo 內的 public/menu.json，不讓 build 失敗
const committedMenu = JSON.parse(readFileSync('public/menu.json', 'utf8'))
const liveMenu = buildFallbackMenu(menuPayload, committedMenu)
if (liveMenu) {
  writeFileSync(`${OUT}/static/menu.json`, JSON.stringify(liveMenu, null, 4))
  console.log('✓ menu.json refreshed from live menu')
} else {
  console.warn('⚠ 讀不到正式菜單，menu.json 沿用 repo 內的版本')
}

// /menu：Prerender Function（ISR）。每小時依正式菜單重產，第一次產好之前先送建置時的版本（fallback）。
const menuShell = renderMenuShell(readFileSync(`${OUT}/static/index.html`, 'utf8'))
await build({
  entryPoints: ['scripts/menu-page.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  define: { __MENU_SHELL__: JSON.stringify(menuShell) },
  outfile: `${OUT}/functions/menu.func/index.cjs`,
})
writeFileSync(
  `${OUT}/functions/menu.func/.vc-config.json`,
  JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.cjs', launcherType: 'Nodejs', shouldAddHelpers: true, regions: ['sin1'] })
)
// allowQuery 空陣列：?from=、?mbti= 等參數共用同一份快取（參數由瀏覽器端的 App 讀網址處理）
writeFileSync(
  `${OUT}/functions/menu.prerender-config.json`,
  JSON.stringify({ expiration: 3600, fallback: 'menu.prerender-fallback.html', allowQuery: [] })
)
writeFileSync(`${OUT}/functions/menu.prerender-fallback.html`, fillMenuText(menuShell, menuPayload))
console.log('✓ /menu prerender function generated')

// ── 4. 掃描 API entry points（遞迴，排除 _ 前綴檔案與目錄）──────────────────
function scanApiEntries(dir, prefix = '') {
  const entries = []
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('_')) continue
    const fullPath = join(dir, item.name)
    const routePrefix = prefix ? `${prefix}/${item.name}` : item.name
    if (item.isDirectory()) {
      entries.push(...scanApiEntries(fullPath, routePrefix))
    } else if (item.isFile() && item.name.endsWith('.ts')) {
      entries.push({
        file: fullPath,               // e.g. api/rewards/claim.ts
        route: routePrefix.replace(/\.ts$/, ''), // e.g. rewards/claim
      })
    }
  }
  return entries
}

const apiEntries = scanApiEntries('api')
console.log(`\n▶ Bundling ${apiEntries.length} API functions...`)

// ── 5. Bundle 每個 function ──────────────────────────────────────────────────
await Promise.all(
  apiEntries.map(async ({ file, route }) => {
    const funcDir = `${OUT}/functions/api/${route}.func`
    mkdirSync(funcDir, { recursive: true })

    await build({
      entryPoints: [file],
      bundle: true,           // inline 所有 relative imports（_utils, lib）＋所有 npm 套件
      // packages: 'external' 移除：Build Output API 的 .func 目錄沒有 node_modules，
      // 必須把 npm 套件（@supabase/supabase-js 等）一起打進 bundle
      platform: 'node',
      target: 'node24',
      format: 'cjs',          // CommonJS format
      outfile: join(funcDir, 'index.cjs'), // .cjs 明確告訴 Node 用 CJS，不受 package.json "type":"module" 影響
    })

    writeFileSync(
      join(funcDir, '.vc-config.json'),
      JSON.stringify({
        runtime: 'nodejs24.x',
        handler: 'index.cjs',  // 對應上面的 .cjs 檔名
        launcherType: 'Nodejs',
        shouldAddHelpers: true,
        regions: ['sin1'],
      })
    )

    console.log(`  ✓ /api/${route}`)
  })
)

// ── 6. 輸出 Vercel routing config ───────────────────────────────────────────
// Vite（rolldown）的 hash 檔名：<name>-<8 碼 base64url>.<ext>，例如 index-C8u_ucvv.js。
// immutable 只能給「內容變了檔名就會變」的檔；public/assets 底下的檔（season-04/*、logo-chinese.*
// 等）檔名不帶 hash，換圖不改檔名，不能套 immutable，否則客人最久一年看不到新圖。
// ⚠ 所以 public/assets 的檔名尾段不要剛好變成 8 碼（-AbCdEfGh.png 這種）：會被這條規則誤判成 hash 檔。
//   （目前 logo-chinese.*、*-desktop.* 的尾段是 7 碼，差一碼。）
const HASHED_ASSET_SRC = '^/assets/[^/]+-[A-Za-z0-9_-]{8}\\.[A-Za-z0-9]+$'

writeFileSync(
  `${OUT}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        // Build Output API v3 不會自動合併 vercel.json 的 headers／redirects，須在此顯式輸出。
        {
          src: '/(.*)',
          headers: {
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
            'X-Frame-Options': 'SAMEORIGIN',
            'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
            'Permissions-Policy': 'camera=(), microphone=(), payment=()',
          },
          continue: true,
        },
        {
          src: '/(.*)',
          has: [{ type: 'host', value: 'moon-map-original.vercel.app' }],
          headers: { 'X-Robots-Tag': 'noindex' },
          continue: true,
        },
        {
          src: '^/favicon\\.ico$',
          status: 308,
          headers: { Location: 'https://res.cloudinary.com/dvizdsv4m/image/upload/v1768744157/Enter-04_mfdlsz.webp' },
        },
        // hash 靜態檔：immutable cache。
        // 放在 handle:'filesystem' 之前——該 phase 之後的規則只在 filesystem 沒命中時才檢查，
        // 放後面就看不到已存在的檔案了。
        {
          src: HASHED_ASSET_SRC,
          headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
          continue: true,
        },
        // API functions
        ...apiEntries.map(({ route }) => ({
          src: `/api/${route}`,
          dest: `/api/${route}`,
        })),
        // 前端只有 / 與 /menu 兩頁：/ 由 filesystem 送 index.html，其餘不存在的網址（含缺檔的 /assets/*）回 404 頁。
        { handle: 'filesystem' },
        // /menu 有自己的 HTML（上面的 Prerender Function），大小寫都可以（和前端判斷一致）
        { src: '^/[Mm][Ee][Nn][Uu]/?$', dest: '/menu' },
        { src: '^/.*$', status: 404, dest: '/404.html' },
      ],
    },
    null,
    2
  )
)

console.log('\n✓ Build complete → .vercel/output/')
