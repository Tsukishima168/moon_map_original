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

export type PickupLeadTimeResult =
  | { valid: true }
  | { valid: false; reason: 'too_soon'; minAdvanceDays: number; date: string }
  | { valid: false; reason: 'too_far'; maxAdvanceDays: number; date: string }

const DEFAULT_MIN_ADVANCE_DAYS = 3
const DEFAULT_MAX_ADVANCE_DAYS = 30
const MS_PER_DAY = 86_400_000

const taipeiDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function dateKeyToUtcDayMs(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/**
 * 解析 business_settings.reservation_rules 的提前天數設定（供前端日曆與伺服器共用）。
 */
export function parseReservationLeadDays(reservationRules: unknown): {
  minAdvanceDays: number | null
  maxAdvanceDays: number | null
} {
  if (!isPlainRecord(reservationRules)) {
    return { minAdvanceDays: null, maxAdvanceDays: null }
  }
  const rawMin = reservationRules.min_advance_days
  const rawMax = reservationRules.max_advance_days
  const minAdvanceDays =
    typeof rawMin === 'number' && Number.isInteger(rawMin) && rawMin >= 0 ? rawMin : null
  const maxAdvanceDays =
    typeof rawMax === 'number' && Number.isInteger(rawMax) && rawMax > 0 ? rawMax : null
  return { minAdvanceDays, maxAdvanceDays }
}

/**
 * 純函式：檢查取貨日是否符合後台設定的提前預訂天數（以台灣時區 Asia/Taipei 日曆日為準）。
 * 若未設定 reservation_rules 則維持 fail-open 放行。
 */
export function checkPickupLeadTime(
  pickupDate: unknown,
  reservationRules: unknown,
  now: Date = new Date()
): PickupLeadTimeResult {
  const pickupDay = extractPickupDay(pickupDate)
  if (!pickupDay) return { valid: true }

  const { minAdvanceDays, maxAdvanceDays } = parseReservationLeadDays(reservationRules)
  if (minAdvanceDays === null && maxAdvanceDays === null) {
    return { valid: true }
  }

  const todayTaipeiKey = taipeiDateFormatter.format(now)
  const dayDiff = Math.round((dateKeyToUtcDayMs(pickupDay.date) - dateKeyToUtcDayMs(todayTaipeiKey)) / MS_PER_DAY)

  if (minAdvanceDays !== null && dayDiff < minAdvanceDays) {
    return { valid: false, reason: 'too_soon', minAdvanceDays, date: pickupDay.date }
  }
  if (maxAdvanceDays !== null && dayDiff > maxAdvanceDays) {
    return { valid: false, reason: 'too_far', maxAdvanceDays, date: pickupDay.date }
  }

  return { valid: true }
}

/**
 * 計算台灣時區（Asia/Taipei）往後 offsetDays 天的 YYYY-MM-DD。
 */
export function getTaipeiDateKey(offsetDays = 0, now: Date = new Date()): string {
  const todayKey = taipeiDateFormatter.format(now)
  if (offsetDays === 0) return todayKey
  return new Date(dateKeyToUtcDayMs(todayKey) + offsetDays * MS_PER_DAY).toISOString().slice(0, 10)
}

/**
 * 前端日曆用：取得最小提前預訂天數（設定還沒載入時回退 3 天）。
 */
export function getEffectiveMinAdvanceDays(reservationRules: unknown): number {
  const { minAdvanceDays } = parseReservationLeadDays(reservationRules)
  return minAdvanceDays ?? DEFAULT_MIN_ADVANCE_DAYS
}

/**
 * 前端日曆用：取得最晚可預訂天數（設定還沒載入時回退 30 天，且不小於最小提前天數）。
 */
export function getEffectiveMaxAdvanceDays(reservationRules: unknown): number {
  const minDays = getEffectiveMinAdvanceDays(reservationRules)
  const { maxAdvanceDays } = parseReservationLeadDays(reservationRules)
  return Math.max(minDays, maxAdvanceDays ?? DEFAULT_MAX_ADVANCE_DAYS)
}

/**
 * 前端日曆用：設定還沒載入或缺 closed_days 時仍要擋週一；伺服器端則維持 fail-open。
 * 若有提供 fullDates（滿單日期集合），該日也不可選。
 */
export function isPickupDateSelectable(
  dateKey: string,
  dailyCapacity: unknown,
  businessHours: unknown,
  fullDates?: ReadonlySet<string>
): boolean {
  if (fullDates?.has(dateKey)) return false
  const hours = isPlainRecord(businessHours) ? businessHours : {}
  const closedDays = Array.isArray(hours.closed_days) ? hours.closed_days : DEFAULT_CLOSED_DAYS
  return !checkPickupDateClosure(dateKey, dailyCapacity, { ...hours, closed_days: closedDays }).closed
}
