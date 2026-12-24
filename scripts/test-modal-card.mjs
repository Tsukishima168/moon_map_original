// 彈出視窗都要走共用的 ModalCard（焦點移入、Tab 留在視窗內、Esc 關閉、關閉後還原焦點）。
// 直接用 <div className="modal-card"> 會讓鍵盤與讀屏的客人掉到視窗後面（2026-12-24 訂購視窗）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('../components/ModalCard.tsx', import.meta.url), 'utf8');

const overlays = page.match(/className="modal-overlay[^"]*"/g) ?? [];
const cards = page.match(/<ModalCard\b[^>]*?\blabel=/g) ?? [];
assert.ok(overlays.length > 0, '找不到彈出視窗');
assert.equal(cards.length, overlays.length, '每個 modal-overlay 裡都要是有 label 的 ModalCard');
assert.ok(!/<div\s+className="modal-card/.test(page), '不要直接用 div 做視窗卡片');
// 用 ok 而不是 match：失敗時不要把整個 index.tsx 印出來
assert.ok(/<ModalCard [^>]*label="訂購確認" onClose=\{closeCheckoutForm\} returnFocusSelector="\[data-checkout-trigger\]"/.test(page), '訂購視窗關閉後要把焦點還給「查看清單」');
assert.ok(/label="甜點目錄"[^\n]*companionSelector="\.map-cart-bar"/.test(page), '甜點目錄開著時，購物列要能用 Tab 走到');
assert.ok(/<button data-checkout-trigger /.test(page), '底部訂購列的按鈕要有 data-checkout-trigger');
for (const part of ['role="dialog"', 'aria-modal=', 'aria-label={label}', 'getModalGroupTabTarget', 'isModalDismissKey']) {
  assert.ok(card.includes(part), `ModalCard 缺少 ${part}`);
}
console.log(`modal card: ${overlays.length} 個彈出視窗都用共用元件`);
