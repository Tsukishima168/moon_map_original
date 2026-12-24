/**
 * 建置後替 sitemap.xml 填上每頁真正的更新日期。
 *
 * 做法：把剛建好的頁面文字和線上那一頁比對。
 *   文字一樣 → 沿用線上 sitemap 的日期；不一樣或線上還沒有 → 今天。
 *   讀不到線上（斷線、被擋）→ 用 public/sitemap.xml 寫的日期，不讓建置失敗。
 * public/sitemap.xml 裡沒有 <lastmod> 的網址不處理：那些頁的內容來自資料庫，建置時不知道哪天改的。
 *
 * 用法：node scripts/sitemap-lastmod.mjs [輸出資料夾，預設 dist]。只在 Vercel 建置時跑；本機要試加 --force。
 * 這支在主站、地圖、護照、扭蛋四個 repo 內容相同，改的時候要一起改。
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const taipeiToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);

/** 只留讀者看得到的內容：標題、說明、內文。選單和頁尾每頁共用，不算這一頁的更新。 */
export function pageText(html) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const descMatch = html.match(/<meta\s[^>]*name=["']description["'][^>]*>/i)?.[0].match(/content=(?:"([^"]*)"|'([^']*)')/i);
  const description = descMatch?.[1] ?? descMatch?.[2] ?? '';
  const body = html.slice(Math.max(html.search(/<body[\s>]/i), 0))
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return [title, description, body].join(' | ').replace(/\s+/g, ' ').trim();
}

export const lastmods = (xml) => new Map([...xml.matchAll(/<url>[\s\S]*?<\/url>/g)].flatMap(([block]) => {
  const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1].trim();
  const date = block.match(/<lastmod>(\d{4}-\d{2}-\d{2})/)?.[1];
  return loc && date ? [[loc, date]] : [];
}));

/** fetchPage(url) 回傳 { status, text }，讀不到回 null；readBuilt(url) 回傳 HTML 或 null。 */
export async function stampSitemap(xml, { fetchPage, readBuilt, today }) {
  const committed = lastmods(xml);
  const origin = new URL([...committed.keys()][0]).origin;
  const liveSitemap = await fetchPage(`${origin}/sitemap.xml`);
  const live = liveSitemap?.status === 200 ? lastmods(liveSitemap.text) : new Map();
  const dates = new Map(await Promise.all([...committed].map(async ([url, date]) => {
    const known = [date, live.get(url) ?? ''].sort().at(-1);
    const [built, page] = await Promise.all([readBuilt(url), fetchPage(url)]);
    if (built === null) throw new Error(`sitemap 有 ${url}，但建置結果沒有這一頁`);
    if (page?.status === 404 || page?.status === 410) return [url, today];
    if (page?.status !== 200) return [url, known];
    return [url, pageText(page.text) === pageText(built) ? known : today];
  })));
  return {
    dates,
    xml: xml.replace(/<url>[\s\S]*?<\/url>/g, (block) => {
      const date = dates.get(block.match(/<loc>([^<]+)<\/loc>/)?.[1].trim());
      return date ? block.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${date}</lastmod>`) : block;
    }),
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (!process.env.VERCEL && !args.includes('--force')) return console.log('sitemap：不在 Vercel，沿用 public/sitemap.xml 的日期');
  const outDir = args.find((arg) => !arg.startsWith('--')) ?? 'dist';
  const file = path.join(outDir, 'sitemap.xml');
  // 失敗重試一次：這裡讀不到就會沿用舊日期，之後補不回來。
  const fetchPage = async (url) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'kiwimu-sitemap-build' } });
        const page = { status: response.status, text: await response.text() };
        if (page.status < 500 && page.status !== 429) return page;
      } catch { /* 再試一次 */ }
    }
    return null;
  };
  const readBuilt = async (url) => {
    const name = decodeURIComponent(new URL(url).pathname).replace(/^\/|\/$/g, '');
    for (const candidate of name.endsWith('.html') ? [name] : [path.join(name, 'index.html'), `${name}.html`]) {
      try { return await readFile(path.join(outDir, candidate), 'utf8'); } catch { /* 試下一個檔名 */ }
    }
    return null;
  };
  const before = await readFile(file, 'utf8');
  const today = taipeiToday();
  const { xml, dates } = await stampSitemap(before, { fetchPage, readBuilt, today });
  await writeFile(file, xml);
  console.log(`sitemap：${dates.size} 頁，今天更新 ${[...dates].filter(([, date]) => date === today).length} 頁`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
