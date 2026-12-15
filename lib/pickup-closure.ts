// 取貨日能不能選：前端日曆（index.tsx）與建單 API（api/map-order.ts）共用。純函式，不依賴 node 或瀏覽器。
// 順序：special_dates=0（暫停預訂）／special_closures（加休）＞ special_openings（特別開店）＞ closed_days（每週公休）。
// shop-kiwimu-com 有對應的實作（src/lib/business-days.ts），兩邊的判斷順序必須一致。

// 前端實際送的是本地日期 YYYY-MM-DD（index.tsx pickupDateStr）。只接受兩種完整格式，後面不能再有任何
// 東西（含時區後綴、前後空白）：YYYY-MM-DD，或 YYYY-MM-DD 後接 T／一個空白，再接 HH:MM（可加 :SS）。
const PICKUP_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)?$/

const DEFAULT_CLOSED_DAYS = [1]

export interface PickupDay {
  /** YYYY-MM-DD，取貨日當天（直接取字串，不經時區換算） */
  date: string
  /** 0=週日…6=週六；由年月日以 UTC 計算，不受伺服器時區影響 */
  weekday: number
}

export type PickupClosureReason = 'special_date' | 'special_closure' | 'closed_weekday'

export type PickupClosureResult =
  | { closed: false }
  | { closed: true; reason: PickupClosureReason; date: string }

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 從 pickup_date 取出 YYYY-MM-DD 與星期；同時是取貨日格式的唯一判準（validateOrderRequestPayload
 * 也用它）。格式不符、或不是真的日期（例：2026-02-31）回傳 null。通過驗證的請求不會再遇到 null，
 * checkPickupDateClosure 對 null 仍維持放行，只是單獨呼叫時的保險。
 */
export function extractPickupDay(pickupDate: unknown): PickupDay | null {
  if (typeof pickupDate !== 'string') return null
  const match = PICKUP_DAY_PATTERN.exec(pickupDate)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  // 用 UTC 建構再讀回：星期不受伺服器時區影響，也順便擋掉不存在的日期。
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) {
    return null
  }

  return { date: `${match[1]}-${match[2]}-${match[3]}`, weekday: utc.getUTCDay() }
}

/**
 * 純函式：這個取貨日是否公休。設定任何欄位缺少、型別不對一律當作空值（不擋）。
 */
export function checkPickupDateClosure(
  pickupDate: unknown,
  dailyCapacity: unknown,
  businessHours: unknown
): PickupClosureResult {
  const pickupDay = extractPickupDay(pickupDate)
  if (!pickupDay) return { closed: false }
  const { date, weekday } = pickupDay

  const specialDates = isPlainRecord(dailyCapacity) ? dailyCapacity.special_dates : undefined
  if (isPlainRecord(specialDates) && specialDates[date] === 0) {
    return { closed: true, reason: 'special_date', date }
  }

  const hours = isPlainRecord(businessHours) ? businessHours : null
  const listsDate = (value: unknown): boolean =>
    Array.isArray(value) && value.some((entry) => typeof entry === 'string' && entry.trim() === date)

  if (listsDate(hours?.special_closures)) return { closed: true, reason: 'special_closure', date }
  if (listsDate(hours?.special_openings)) return { closed: false }

  const closedDays = hours?.closed_days
  if (Array.isArray(closedDays) && closedDays.some((day) => day === weekday)) {
    return { closed: true, reason: 'closed_weekday', date }
  }

  return { closed: false }
}

/**
 * 前端日曆用：設定還沒載入或缺 closed_days 時仍要擋週一；伺服器端則維持 fail-open。
 */
export function isPickupDateSelectable(dateKey: string, dailyCapacity: unknown, businessHours: unknown): boolean {
  const hours = isPlainRecord(businessHours) ? businessHours : {}
  const closedDays = Array.isArray(hours.closed_days) ? hours.closed_days : DEFAULT_CLOSED_DAYS
  return !checkPickupDateClosure(dateKey, dailyCapacity, { ...hours, closed_days: closedDays }).closed
}
