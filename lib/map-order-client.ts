// 菜單頁送單後「下一步怎麼走」與訊息組裝（純函式，scripts/test-map-order-client.mjs 會直接測）。
//
// 2026-10-18 $0 漏洞修正：/api/map-order 改由伺服器依資料庫價格重算金額，
// 菜單頁這邊的規則：
// - 400（伺服器明確拒絕：找不到品項、0 元、飲品、數量不合…）→ 停在結帳視窗顯示原因，
//   不轉 LINE、不發 Discord、不送 GA4。
// - 5xx／網路失敗／其他非 2xx → 維持韌性照常轉 LINE，但金額標成「預估、待門市確認」，
//   Discord 也標示未確認；GA4 purchase 照舊不送（沒有寫進 DB 的訂單不算轉換）。
// - 2xx → LINE、Discord、GA4 一律用伺服器回傳的 total_price 與逐項價格。

import { pickupSlotsForWeekday } from './pickup-time';

export interface CheckoutCartLine {
  name: string;
  spec: string;
  price: string;
  count: number;
}

export interface OrderLine {
  name: string;
  spec: string;
  unitPrice: number;
  quantity: number;
}

export type MapOrderOutcome =
  | { kind: 'confirmed'; orderNumber: string; total: number; lines: OrderLine[]; priceUpdated: boolean; repeated: boolean }
  | { kind: 'rejected'; message: string }
  | { kind: 'unconfirmed'; orderNumber: string };

export type ForwardableOutcome = Exclude<MapOrderOutcome, { kind: 'rejected' }>;

// 400 的結帳視窗訊息一律以這句收尾：顧客停在視窗裡時，永遠看得到「問題持續就聯繫門市」的出路。
// 只是文字提示，不會自動開 LINE、也不發 Discord／GA4。
export const LINE_CONTACT_HINT = '若問題持續，請直接以 LINE 聯繫門市。';
export const ORDER_REJECTED_FALLBACK_MESSAGE = `這筆訂單目前無法線上送出，請重新整理菜單後再試。${LINE_CONTACT_HINT}`;
export const PRICE_UPDATED_NOTICE = '價格已依最新菜單更新，請以訂單訊息中的金額為準。';

export const REPEATED_ORDER_NOTICE = '這張訂單剛才已經收到，沿用原本的訂單編號，不會重複成立。想多訂一份，請調整數量後再送出。';

const DEFAULT_SPEC_LABEL = '標準';
const MAX_ERROR_MESSAGE_LENGTH = 200;
// 伺服器的拒單訊息是寫給顧客看的中文；舊的英文技術訊息（Invalid ...）不直接丟給顧客。
const CUSTOMER_READABLE = /[㐀-鿿]/;

/**
 * 購物車單價："$1,990" → 1990、"NT$ 150" → 150、"$1,490.5" → 1490.5。
 * 解析不出來（空字串、"時價"、多個小數點）一律回 0，不讓 NaN 流進總額、GA4 或送單內容
 * （伺服器對 unit_price 只接受有限數字，NaN 會變成 null 被 400 拒單）。
 * 正式金額仍以伺服器依資料庫重算為準，這裡只影響前端顯示與送單時的參考值。
 */
export function parseCartUnitPrice(price: string | number): number {
  if (typeof price === 'number') return Number.isFinite(price) && price >= 0 ? price : 0;
  const value = Number(String(price).replace(/[^\d.]/g, ''));
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

export function cartToOrderLines(cart: CheckoutCartLine[]): OrderLine[] {
  return cart.map((item) => ({
    name: item.name,
    spec: item.spec,
    unitPrice: parseCartUnitPrice(item.price),
    quantity: item.count,
  }));
}

export function sumOrderLines(lines: OrderLine[]): number {
  return lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** 讀伺服器回傳的 order.items（{ name, variant_name, price, quantity }）；格式不對回傳 null。 */
function readServerLines(items: unknown): OrderLine[] | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const lines: OrderLine[] = [];
  for (const raw of items) {
    const item = asRecord(raw);
    if (!item || typeof item.name !== 'string' || !item.name) return null;
    if (!isPositiveFinite(item.price)) return null;
    if (typeof item.quantity !== 'number' || !Number.isInteger(item.quantity) || item.quantity < 1) return null;
    lines.push({
      name: item.name,
      spec: typeof item.variant_name === 'string' && item.variant_name ? item.variant_name : DEFAULT_SPEC_LABEL,
      unitPrice: item.price,
      quantity: item.quantity,
    });
  }
  return lines;
}

/**
 * 依 /api/map-order 的回應決定下一步。status 為 null 代表網路失敗（fetch 丟錯）。
 */
export function resolveMapOrderOutcome(input: {
  status: number | null;
  body: unknown;
  proposedOrderId: string;
  cart: CheckoutCartLine[];
}): MapOrderOutcome {
  const { status, body, proposedOrderId, cart } = input;
  const record = asRecord(body);

  if (status === 400) {
    const error = typeof record?.error === 'string' ? record.error.trim() : '';
    const readable = error && error.length <= MAX_ERROR_MESSAGE_LENGTH && CUSTOMER_READABLE.test(error);
    // 伺服器訊息（中文、不帶句號）後面固定補上聯繫門市的提示；通用說明本身已包含這句。
    const message = readable ? `${error.replace(/[。.!！\s]+$/, '')}。${LINE_CONTACT_HINT}` : ORDER_REJECTED_FALLBACK_MESSAGE;
    return { kind: 'rejected', message };
  }

  // 401／404／429／5xx／網路失敗：不是顧客訂單內容的問題，維持照常轉 LINE 的韌性做法。
  if (status === null || status < 200 || status >= 300) {
    return { kind: 'unconfirmed', orderNumber: proposedOrderId };
  }

  const order = asRecord(record?.order);
  const orderNumber =
    typeof order?.order_number === 'string' && order.order_number ? order.order_number : proposedOrderId;
  const lines = readServerLines(order?.items);
  const total = order?.total_price;

  // 2xx 但回應裡沒有可信的伺服器金額（API 契約跑掉）：不拿前端金額冒充已確認。
  if (!lines || !isPositiveFinite(total) || sumOrderLines(lines) !== total) {
    return { kind: 'unconfirmed', orderNumber };
  }

  const clientLines = cartToOrderLines(cart);
  const priceUpdated =
    total !== sumOrderLines(clientLines) ||
    lines.length !== clientLines.length ||
    lines.some((line, index) => line.unitPrice !== clientLines[index]?.unitPrice);

  return { kind: 'confirmed', orderNumber, total, lines, priceUpdated, repeated: record?.duplicate === true };
}

/**
 * 建單要不要自動再送一次：只有網路失敗與 5xx。再送時沿用同一個訂單編號，
 * 伺服器認得同一張訂單，不會重複建立；4xx（含 429）重送也不會過，直接照原本流程處理。
 */
export function shouldRetryMapOrder(status: number | null): boolean {
  return status === null || status >= 500;
}

export interface OrderContact {
  customerName: string;
  customerPhone: string;
  pickupDate: string;
  /** HH:MM 整點；舊呼叫端沒帶時只顯示日期 */
  pickupTime?: string;
  orderNote: string;
}

/** 該日可選的取貨整點（規則見 lib/pickup-time.ts，與建單 API 共用）。 */
export function getPickupTimeSlots(date: Date): string[] {
  return pickupSlotsForWeekday(date.getDay());
}

export function buildLineOrderMessage(
  outcome: ForwardableOutcome,
  contact: OrderContact,
  cart: CheckoutCartLine[]
): string {
  const { customerName, customerPhone, pickupDate, pickupTime, orderNote } = contact;
  const confirmed = outcome.kind === 'confirmed';

  let msg = `【月島甜點訂單確認】\n`;
  msg += `訂單編號：${outcome.orderNumber}\n`;
  if (outcome.kind === 'confirmed' && outcome.repeated) msg += `（重複送出，與先前是同一張訂單）\n`;
  msg += `訂購人：${customerName} (${customerPhone})\n`;
  msg += `手機號碼：${customerPhone}\n`;
  if (confirmed) {
    msg += `總金額：$${outcome.total}\n`;
    if (outcome.priceUpdated) msg += `（金額已依最新菜單更新）\n`;
  } else {
    msg += `預估金額：$${sumOrderLines(cartToOrderLines(cart))}（系統暫時無法確認，待門市確認）\n`;
  }
  msg += `取貨日期：${pickupDate}\n`;
  if (pickupTime) msg += `取貨時間：${pickupTime}\n`;
  if (orderNote) msg += `備註：${orderNote}\n`;
  msg += `\n訂購內容：\n`;
  if (confirmed) {
    outcome.lines.forEach((line) => {
      msg += `● ${line.name} | ${line.spec} x ${line.quantity}（單價 $${line.unitPrice}）\n`;
    });
  } else {
    cart.forEach((item) => {
      msg += `● ${item.name} | ${item.spec} x ${item.count}\n`;
    });
  }
  msg += `\n\n付款方式：\n`;
  msg += `LINE Bank (824) 連線商業銀行\n`;
  msg += `帳號：111007479473\n`;
  msg += `備註欄請填寫：${customerName}\n`;
  msg += `（方便我們快速對單，謝謝！）\n`;
  if (!confirmed) msg += `※ 金額待門市確認，請等門市回覆金額後再轉帳。\n`;
  msg += `\n付款完成後請回傳「後五碼」\n`;
  msg += `   （轉帳通知中的後五碼數字）`;
  return msg;
}

/** 打開月島 LINE 對話並帶入訊息；LINE 規定要客人自己按傳送。 */
export const buildLineOrderUrl = (message: string): string =>
  `https://line.me/R/oaMessage/%40kiwimu/?${encodeURIComponent(message)}`;

export function buildDiscordOrderPayload(
  outcome: ForwardableOutcome,
  contact: OrderContact,
  cart: CheckoutCartLine[]
) {
  const confirmed = outcome.kind === 'confirmed';
  return {
    orderId: outcome.orderNumber,
    totalAmount: confirmed ? outcome.total : sumOrderLines(cartToOrderLines(cart)),
    amountConfirmed: confirmed,
    pickupDate: contact.pickupTime ? `${contact.pickupDate} ${contact.pickupTime}` : contact.pickupDate,
    customerName: contact.customerName,
    customerPhone: contact.customerPhone,
    orderNote: contact.orderNote,
    items: confirmed
      ? outcome.lines.map((line) => ({ name: line.name, spec: line.spec, count: line.quantity, price: line.unitPrice }))
      : cart.map((item) => ({ name: item.name, spec: item.spec, count: item.count })),
    source: 'moon_map_menu',
  };
}

export function buildGaPurchasePayload(outcome: Extract<MapOrderOutcome, { kind: 'confirmed' }>) {
  return {
    transaction_id: outcome.orderNumber,
    value: outcome.total,
    currency: 'TWD',
    items: outcome.lines.map((line) => ({
      item_name: line.name,
      item_variant: line.spec,
      price: line.unitPrice,
      quantity: line.quantity,
    })),
  };
}

// ── 訂購表單檢查 ─────────────────────────────────────────────
// 手機號碼常見寫法都收：0912 345 678、0912-345-678、+886 912 345 678、全形數字。
// 回傳整理後的 10 碼；整理不出來就回傳去掉符號後的數字（讓檢查判定為錯）。
export function normalizeTwMobile(raw: string): string {
  const halfWidth = String(raw || '').replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  const digits = halfWidth.replace(/\D/g, '');
  if (digits.startsWith('8860') && digits.length === 13) return digits.slice(3);
  if (digits.startsWith('886') && digits.length === 12) return `0${digits.slice(3)}`;
  if (digits.startsWith('9') && digits.length === 9) return `0${digits}`;
  return digits;
}

export type CheckoutField = 'name' | 'phone' | 'date' | 'time';
export type CheckoutFieldErrors = Partial<Record<CheckoutField, string>>;
export const CHECKOUT_FIELD_ORDER: CheckoutField[] = ['name', 'phone', 'date', 'time'];
export const CHECKOUT_FIELD_LABELS: Record<CheckoutField, string> = {
  name: '姓名',
  phone: '手機號碼',
  date: '取貨日期',
  time: '取貨時間',
};

export function validateCheckoutForm(input: {
  customerName: string;
  customerPhone: string;
  pickupDate: Date | null;
  pickupTime: string;
}): { ok: boolean; errors: CheckoutFieldErrors; phone: string; name: string } {
  const errors: CheckoutFieldErrors = {};
  const name = String(input.customerName || '').trim();
  const phone = normalizeTwMobile(input.customerPhone);
  if (name.length < 2) errors.name = name ? '姓名至少需要 2 個字' : '請填寫姓名';
  if (!phone) errors.phone = '請填寫手機號碼';
  else if (!/^09\d{8}$/.test(phone)) errors.phone = '手機號碼要是 09 開頭的 10 碼，例如 0912 345 678';
  if (!input.pickupDate) errors.date = '請選擇取貨日期';
  if (!input.pickupTime) errors.time = input.pickupDate ? '請選擇取貨時間' : '選好日期後，再選取貨時間';
  return { ok: Object.keys(errors).length === 0, errors, phone, name };
}

export function listCheckoutErrorFields(errors: CheckoutFieldErrors): CheckoutField[] {
  return CHECKOUT_FIELD_ORDER.filter((field) => Boolean(errors[field]));
}
