// GA4 事件名 → Meta 標準事件。只送金額與幣別，不送姓名、電話、訂單編號或 MBTI。
const META_EVENTS: Record<string, string> = {
  add_to_cart: 'AddToCart',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
};

export function trackMetaEvent(eventName: string, payload: Record<string, any> = {}): void {
  const metaEvent = META_EVENTS[eventName];
  const fbq = typeof window === 'undefined' ? undefined : (window as any).fbq;
  if (!metaEvent || typeof fbq !== 'function') return;
  try {
    fbq('track', metaEvent, { currency: 'TWD', value: Number(payload.value) || 0 });
  } catch {
    // 廣告追蹤失敗不影響下單。
  }
}
