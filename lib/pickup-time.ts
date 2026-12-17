// 取貨整點時段：菜單頁下拉選單與建單 API 共用，兩邊看到的時段一定相同。純函式。
// 2026-12-04 Penso 定：整點、依星期；2026-12-13 改：可選到打烊整點。
// 週二至五 13:00–18:00；週六 11:00–19:00；週日 11:00–18:00。哪天公休由 lib/pickup-closure.ts 判斷。

const pad = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;
const firstHour = (weekday: number): number => (weekday === 0 || weekday === 6 ? 11 : 13);
const lastHour = (weekday: number): number => (weekday === 6 ? 19 : 18);

/** weekday：0=週日…6=週六 */
export function pickupSlotsForWeekday(weekday: number): string[] {
  const slots: string[] = [];
  for (let hour = firstHour(weekday); hour <= lastHour(weekday); hour += 1) slots.push(pad(hour));
  return slots;
}

/**
 * 寫進 orders.pickup_time 的時間。格式跟商城相同（13:00-14:00）；打烊整點沒有下一個時段，只寫開始時間。
 * 不能只寫「13:00」：舊版菜單頁沒選時間時，系統一律預填 13:00，後台靠這個差別分辨「客人選的」和「系統補的」。
 * 不在營業時段內回傳 null。
 */
export function storedPickupSlot(weekday: number, time: string): string | null {
  const slots = pickupSlotsForWeekday(weekday);
  const index = slots.indexOf(time);
  if (index < 0) return null;
  return index === slots.length - 1 ? time : `${time}-${slots[index + 1]}`;
}
