// 訪客下單後，登入把訂單存進護照（伺服器憑證在 httpOnly cookie，見 api/_utils/order-claim.ts）。
// 登入視窗被瀏覽器擋下時會改成整頁跳轉，所以先記下「客人按過存入」；15 分鐘內登入回來才自動存，
// 避免同一台手機之後換人登入時，把前一位客人的訂單存走。
const PENDING_KEY = 'moonmoon_pending_order_claim';
const PENDING_TTL_MS = 15 * 60 * 1000;

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function rememberOrderClaim(orderId: string, store: KeyStore = localStorage, now = Date.now()) {
  try { store.setItem(PENDING_KEY, JSON.stringify({ orderId, at: now })); } catch { /* 沒有儲存空間時仍可用彈出視窗完成 */ }
}

export function forgetOrderClaim(store: KeyStore = localStorage) {
  try { store.removeItem(PENDING_KEY); } catch { /* 同上 */ }
}

/** 取出並清掉待存入的訂單；過期或格式不對回傳 null。 */
export function takeOrderClaim(store: KeyStore = localStorage, now = Date.now()): string | null {
  try {
    const pending = JSON.parse(store.getItem(PENDING_KEY) ?? 'null');
    store.removeItem(PENDING_KEY);
    if (typeof pending?.orderId !== 'string' || !(now - pending.at < PENDING_TTL_MS)) return null;
    return pending.orderId;
  } catch {
    return null;
  }
}

/** 回傳 null 代表成功，否則是給客人看的原因。 */
export async function claimOrder(orderId: string, accessToken: string): Promise<string | null> {
  try {
    const response = await fetch('/api/claim-map-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ order_id: orderId }),
    });
    if (response.ok) return null;
    const body = await response.json().catch(() => null);
    return typeof body?.error === 'string' && /[㐀-鿿]/.test(body.error) ? body.error : '暫時無法存入，請稍後再試';
  } catch {
    return '網路不穩，請再試一次';
  }
}
