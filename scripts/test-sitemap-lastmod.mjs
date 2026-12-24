import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lastmods, pageText, stampSitemap, taipeiToday } from './sitemap-lastmod.mjs';

const page = (text, extra = '') => `<html><head><title>T</title><meta name="description" content="D"></head><body><nav>${extra}</nav><p>${text}</p><script>${extra}</script></body></html>`;
assert.equal(pageText(page('內容', 'a')), pageText(page('內容', 'b')), '選單與程式碼不算內容');
assert.equal(pageText(`<title>T</title><meta name='description' content='單引號'><body>內文</body>`), 'T | 單引號 | 內文', '單引號 description 也要納入');
assert.notEqual(pageText(page('甲')), pageText(page('乙')));
assert.equal(taipeiToday(new Date('2026-12-24T16:30:00Z')), '2026-12-25', '台灣時間 00:30 應為隔日');
assert.equal(taipeiToday(new Date('2026-12-24T15:59:59Z')), '2026-12-24', '台灣時間 23:59 應為當日');

const O = 'https://example.test';
const entry = (path, date) => `<url><loc>${O}${path}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`;
const xml = `<urlset>${entry('/same', '2026-01-01')}${entry('/changed', '2026-01-01')}${entry('/new', '2026-01-01')}${entry('/down', '2026-01-01')}${entry('/db')}</urlset>`;
const live = {
  '/sitemap.xml': { status: 200, text: `<urlset>${entry('/same', '2026-02-02')}${entry('/down', '2025-01-01')}</urlset>` },
  '/same': { status: 200, text: page('舊') }, '/changed': { status: 200, text: page('舊') }, '/new': { status: 404, text: '' }, '/down': { status: 403, text: '' },
};
const built = { '/same': page('舊'), '/changed': page('新'), '/new': page('新'), '/down': page('新') };
const run = (fetchPage) => stampSitemap(xml, { today: '2026-03-03', fetchPage, readBuilt: async (url) => built[new URL(url).pathname] ?? null });

const result = await run(async (url) => live[new URL(url).pathname]);
assert.deepEqual(Object.fromEntries(result.dates), { [`${O}/same`]: '2026-02-02', [`${O}/changed`]: '2026-03-03', [`${O}/new`]: '2026-03-03', [`${O}/down`]: '2026-01-01' });
assert.ok(result.xml.includes(entry('/db')), '沒有日期的網址不動');
assert.equal((await run(async () => null)).xml, xml, '完全讀不到線上時照原檔');
await assert.rejects(stampSitemap(xml, { today: '2026-03-03', fetchPage: async () => null, readBuilt: async () => null }), /沒有這一頁/);

const committed = lastmods(readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8'));
assert.ok(committed.size > 0, 'public/sitemap.xml 要有更新日期');
for (const date of committed.values()) assert.ok(!Number.isNaN(Date.parse(date)));
console.log('sitemap lastmod ok');
