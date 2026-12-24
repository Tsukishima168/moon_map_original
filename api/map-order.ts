import type { VercelRequest, VercelResponse } from './_utils/vercel-types.js'
import { verifyTrustedRequest } from './_utils/verifyTrustedRequest.js'
import { createAdminClient } from './_utils/supabase-admin.js'
import { getAvailabilityState } from '../lib/menu-availability.js'
import { INACTIVE_MENU_ITEM_IDS, resolveMenuItemId } from '../lib/menu-catalog.js'
import { buildDiscordOrderContent, sendDiscordOrderMessage } from './_utils/discord-order-notify.js'
import { orderClaimCookie } from './_utils/order-claim.js'
import { recordOrderPlaced } from './_utils/order-placed-event.js'
import {
  checkPickupDateClosure,
  checkPickupLeadTime,
  extractPickupDay,
  getEffectiveMaxAdvanceDays,
  getEffectiveMinAdvanceDays,
  getTaipeiDateKey,
} from '../lib/pickup-closure.js'
import { storedPickupSlot } from '../lib/pickup-time.js'

export { checkPickupDateClosure, checkPickupLeadTime, extractPickupDay }

export interface OrderPayload {
  order_number: string
  customer_name: string
  customer_phone: string
  customer_email: string | null
  total_amount: number
  pickup_date: string
  order_note: string | null
  user_id: string | null
  payment_status: string
  source: string
  ga_client_id: string | null
  referrer?: string | null
  utm_source?: string | null
  utm_medium?: string | null
  utm_campaign?: string | null
  utm_content?: string | null
  utm_term?: string | null
  // R4: 第一接觸歸因（來自前端 kw_attr cookie，見 lib/attribution.ts）。
  // 值不可信任，下面一律重新驗證/正規化，壞掉或缺值時當作沒有，不擋建單。
  mbti_type?: string | null
  from_mbti_test?: boolean | null
}

export interface OrderItemPayload {
  item_name: string
  item_spec: string
  unit_price: number
  quantity: number
  subtotal: number
}

/**
 * 伺服器端依 menu_items／menu_variants 重算後的品項。形狀與 OrderItemPayload 相同，
 * 但 item_name／item_spec 取資料庫正本、unit_price／subtotal 是資料庫價格算出來的。
 */
export type PricedOrderItem = OrderItemPayload

export interface ServerOrderPricing {
  items: PricedOrderItem[]
  total: number
}

export interface PriceMismatch {
  index: number
  item_name: string
  client_unit_price: unknown
  unit_price: number
}

export type OrderPricingResult =
  | { ok: true; pricing: ServerOrderPricing; mismatches: PriceMismatch[] }
  | { ok: false; status: 400 | 500; error: string }

type WeekdayRule = { available_weekdays: string[] | null }

interface MenuItemRow {
  id: string
  name: string | null
  category_id: string | null
  is_available: boolean | null
  available_from?: string | null
  available_until?: string | null
  menu_item_availability?: WeekdayRule | WeekdayRule[] | null
}

interface MenuVariantRow {
  id: string
  menu_item_id: string
  spec: string | null
  price: number | string | null
}

interface CanonicalOrderItem {
  id: string
  name: string
  variant_name?: string
  price: number
  quantity: number
}

interface CanonicalOrderPayload {
  order_id: string
  customer_name: string
  phone: string
  email: string | null
  pickup_time: string
  items: CanonicalOrderItem[]
  total_price: number
  original_price: number
  final_price: number
  discount_amount: number
  promo_code: string | null
  payment_date: string | null
  linepay_transaction_id: string | null
  delivery_method: string
  delivery_address: string | null
  delivery_fee: number
  delivery_notes: string | null
  mbti_type: string | null
  from_mbti_test: boolean
  checkout_site: string
  source_from: string
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  user_id: string | null
  status: string
}

const MAP_SOURCE = 'moon_map'
const MAP_CHECKOUT_SITE = 'map'

const MAX_TOTAL_AMOUNT = 100000
const MAX_ITEMS_COUNT = 100
const MAX_ITEM_NAME_LENGTH = 200
const MAX_ITEM_SPEC_LENGTH = 200
const MAX_QUANTITY = 1000
// R4 v1.1：attribution 欄位（utm_*／mbti_type）一律截到 64 字，絕不因為這些欄位拒單
// （BLOCKER fix：先前版本會因 utm 超長或型別錯誤直接 400，這是錯的——歸因資料壞掉
// 只代表「沒有歸因」，不代表訂單本身無效）。
const MAX_ATTRIBUTION_STRING_LENGTH = 64
const MBTI_TYPE_PATTERN = /^[EI][NS][TF][JP](-[AT])?$/

// 菜單頁對 spec 為空的規格顯示「標準」（lib/menu-shared.ts、api/_utils/menu-source.ts），
// 前端送單時也帶「標準」，比對時兩邊用同一個預設值。
const DEFAULT_SPEC_LABEL = '標準'
// 飲品現做、冷熱當場決定：一律門市供應，不開放線上訂購。判斷式與 shop
// lib/orderable.ts 的 STORE_ONLY_CATEGORY 一致（Penso 2026-10-18）。
const STORE_ONLY_CATEGORY = /drink|飲品|飲料/i
// PostgREST 單次回應預設最多 1000 列（max-rows）。菜單表一旦被截斷，品項會「憑空消失」，
// 讀到滿頁就當成讀取失敗（5xx），不要把截斷造成的找不到誤報成顧客的 400。
const POSTGREST_PAGE_LIMIT = 1000
// 資料庫 menu_variants.price 多數是純數字字串（"1990"），但正式資料也有 "$450"、"$1,490"
// （2026-10-18 實查：經典｜提拉米蘇、母親節限定｜北海道十勝戚風千層）。
// 只接受「可選的 $ 或 NT$ 開頭 + 數字（可帶千分位逗號與小數）」；負號、空字串、其他文字
// 一律視為價格設定異常。不做「刪掉所有非數字字元」的寬鬆解析（那會把 "-100" 變成 100）。
const MENU_PRICE_PATTERN = /^(?:NT\$|\$)?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)$/i

// Inferred from other Kiwimu sites' usage of the shared `orders.status` column
// (no DB CHECK constraint / enum exists to source this from — see
// shop-kiwimu-com/src/repositories/order.repository.ts and
// order-status-side-effects.service.ts). map only ever sends 'pending' today;
// this whitelist is deliberately generous to avoid blocking future admin flows.
const ALLOWED_PAYMENT_STATUSES = new Set([
  'pending',
  'paid',
  'confirmed',
  'preparing',
  'ready',
  'cancelled',
  'refunded',
])

const STRING_FIELD_MAX_LENGTHS = {
  order_number: 64,
  customer_name: 100,
  customer_phone: 30,
  customer_email: 254,
  pickup_date: 40,
  order_note: 1000,
  user_id: 128,
  payment_status: 30,
  source: 60,
  ga_client_id: 128,
  referrer: 2048,
} as const

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
}

function isOptionalString(value: unknown, maxLength: number): boolean {
  if (value === null || value === undefined) return true
  return typeof value === 'string' && value.length <= maxLength
}

/**
 * R4: 正規化並驗證 mbti_type（格式 /^[EI][NS][TF][JP](-[AT])?$/，長度 ≤ 64）。
 * 前端的 kw_attr cookie 可能壞掉、格式跑掉、或根本沒有這欄位——一律當作沒有（null），
 * 絕不因為這個欄位讓整張訂單建立失敗。
 */
export function normalizeMbtiType(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().toUpperCase()
  if (trimmed.length === 0 || trimmed.length > MAX_ATTRIBUTION_STRING_LENGTH) return null
  return MBTI_TYPE_PATTERN.test(trimmed) ? trimmed : null
}

/**
 * R4 v1.1：其餘 attribution 欄位（utm_source/medium/campaign/content/term）的正規化——
 * 只在型別是字串時保留，trim 後截到 64 字；不是字串（number/object/…）就當作沒有。
 * 這裡「絕不」回傳錯誤，因為 attribution 壞掉只代表沒有歸因，不代表訂單無效。
 */
export function sanitizeAttributionString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, MAX_ATTRIBUTION_STRING_LENGTH)
}

function isFiniteNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

/**
 * Validates the untrusted request body before any DB write or Discord notify.
 * Returns a human-readable error message, or null if the payload is valid.
 */
export function validateOrderRequestPayload(order: unknown, items: unknown): string | null {
  if (!order || typeof order !== 'object') {
    return 'Missing required fields: order, items'
  }
  if (!Array.isArray(items) || items.length === 0) {
    return 'Missing required fields: order, items'
  }

  const o = order as Record<string, unknown>

  if (!isNonEmptyString(o.customer_name, STRING_FIELD_MAX_LENGTHS.customer_name)) {
    return 'Invalid or missing customer_name'
  }
  if (!isNonEmptyString(o.customer_phone, STRING_FIELD_MAX_LENGTHS.customer_phone)) {
    return 'Invalid or missing customer_phone'
  }
  if (!isOptionalString(o.customer_email, STRING_FIELD_MAX_LENGTHS.customer_email)) {
    return 'Invalid customer_email'
  }
  if (!isFiniteNumberInRange(o.total_amount, 0.01, MAX_TOTAL_AMOUNT)) {
    return `Invalid total_amount: must be a finite positive number <= ${MAX_TOTAL_AMOUNT}`
  }
  if (!isNonEmptyString(o.pickup_date, STRING_FIELD_MAX_LENGTHS.pickup_date)) {
    return 'Invalid or missing pickup_date'
  }
  // 取貨日只收 YYYY-MM-DD，或 YYYY-MM-DD 後接 T／一個空白再接 HH:MM[:SS]，且必須是真的日期。
  // 多一個字元（2026-11-13x、帶時區後綴…）都拒：寫入的 pickup_time 會被下游以前 10 個字元當日期，
  // 若放行就能繞過公休日檢查（見 extractPickupDay）。
  if (extractPickupDay(o.pickup_date) === null) {
    return INVALID_PICKUP_DATE_MESSAGE
  }
  if (!isOptionalString(o.order_note, STRING_FIELD_MAX_LENGTHS.order_note)) {
    return 'Invalid order_note'
  }
  if (!isOptionalString(o.user_id, STRING_FIELD_MAX_LENGTHS.user_id)) {
    return 'Invalid user_id'
  }
  if (typeof o.payment_status !== 'string' || !ALLOWED_PAYMENT_STATUSES.has(o.payment_status)) {
    return `Invalid payment_status: must be one of ${Array.from(ALLOWED_PAYMENT_STATUSES).join(', ')}`
  }
  if (!isOptionalString(o.source, STRING_FIELD_MAX_LENGTHS.source)) {
    return 'Invalid source'
  }
  if (!isOptionalString(o.ga_client_id, STRING_FIELD_MAX_LENGTHS.ga_client_id)) {
    return 'Invalid ga_client_id'
  }
  if (!isOptionalString(o.referrer, STRING_FIELD_MAX_LENGTHS.referrer)) {
    return 'Invalid referrer'
  }
  if (o.order_number !== undefined && !isOptionalString(o.order_number, STRING_FIELD_MAX_LENGTHS.order_number)) {
    return 'Invalid order_number'
  }
  // R4 v1.1 BLOCKER fix：utm_*／mbti_type／from_mbti_test 不在這裡驗證、不會讓建單失敗。
  // 這些全是 attribution 欄位，壞掉、超長、型別錯誤都只代表「沒有歸因」，不是訂單無效；
  // 正規化與截斷放在 toCanonicalOrder（sanitizeAttributionString / normalizeMbtiType），
  // from_mbti_test 則永遠由伺服器端依 mbti_type 是否驗證通過重新計算，不讀取這裡的原始值。

  if (items.length > MAX_ITEMS_COUNT) {
    return `Too many items: max ${MAX_ITEMS_COUNT}`
  }

  for (let index = 0; index < items.length; index += 1) {
    const rawItem = items[index]
    if (!rawItem || typeof rawItem !== 'object') {
      return `Invalid item at index ${index}`
    }
    const item = rawItem as Record<string, unknown>

    if (!isNonEmptyString(item.item_name, MAX_ITEM_NAME_LENGTH)) {
      return `Invalid item_name at index ${index}`
    }
    if (!isOptionalString(item.item_spec, MAX_ITEM_SPEC_LENGTH)) {
      return `Invalid item_spec at index ${index}`
    }
    if (!isFiniteNumberInRange(item.unit_price, 0, MAX_TOTAL_AMOUNT)) {
      return `Invalid unit_price at index ${index}`
    }
    if (!isValidQuantity(item.quantity)) {
      return quantityErrorMessage(index)
    }
  }

  return null
}

function isValidQuantity(value: unknown): value is number {
  return isFiniteNumberInRange(value, 1, MAX_QUANTITY) && Number.isInteger(value)
}

function quantityErrorMessage(index: number) {
  return `第 ${index + 1} 項商品的數量需為 1 到 ${MAX_QUANTITY} 的整數，請修改後再送出`
}

const normalizeLookupKey = (value: unknown) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''

const normalizeSpecLabel = (value: unknown) => normalizeLookupKey(value) || DEFAULT_SPEC_LABEL

/** 嚴格解析 menu_variants.price；無法解析回傳 NaN（由呼叫端拒單）。 */
export function parseMenuPrice(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN
  if (typeof raw !== 'string') return NaN
  const match = MENU_PRICE_PATTERN.exec(raw.trim())
  if (!match) return NaN
  const value = Number(match[1].replace(/,/g, ''))
  return Number.isFinite(value) ? value : NaN
}

/** 線上可訂購的價格：有限數字且大於 0（與 shop lib/orderable.ts isOrderablePrice 一致）。 */
export function isOrderablePrice(price: number): boolean {
  return Number.isFinite(price) && price > 0
}

export function isStoreOnlyCategory(categoryId: unknown): boolean {
  return typeof categoryId === 'string' && STORE_ONLY_CATEGORY.test(categoryId)
}

const isInactiveCatalogItem = (name: unknown) => {
  const catalogId = resolveMenuItemId(typeof name === 'string' ? name : null)
  return catalogId !== null && INACTIVE_MENU_ITEM_IDS.has(catalogId)
}

/**
 * 依顯示名稱找資料庫品項，分兩層：
 * 1. 精確品名：與 menu_items.name 完全相同（菜單 API 回資料庫正本時，品名就是 menu_items.name）。
 * 2. 別名：用 lib/menu-catalog.ts 把靜態菜單／舊命名（例：「經典提拉米蘇」）對應到同一個
 *    catalog id，取資料庫中名稱解析到同一 id 的品項（例：「經典｜提拉米蘇」）。
 *
 * 別名層是必要的：/api/menu 或前端在資料庫讀取失敗時會改回 public/menu.json，
 * 靜態菜單的品名和資料庫不同，若只比對精確品名，每一張訂單都會被當成「找不到商品」。
 * 別名只用來「找到同一個資料庫品項」，價格、可訂購狀態、飲品與 $0 防線仍全部以資料庫為準。
 * 精確品名層若已有可訂購的列就只用它；沒有時（含：精確品名那幾列已下架、或沒有該規格）
 * 才把別名層的列併進來，一起套用同一組資料庫防線——見 priceOrderItemsFromMenu。
 */
function findExactNamedItems(menuItems: MenuItemRow[], displayName: string): MenuItemRow[] {
  return menuItems.filter((row) => normalizeLookupKey(row.name) === displayName)
}

function findAliasNamedItems(menuItems: MenuItemRow[], displayName: string): MenuItemRow[] {
  const catalogId = resolveMenuItemId(displayName)
  if (!catalogId) return []
  return menuItems.filter((row) => resolveMenuItemId(row.name) === catalogId)
}

/**
 * $0 漏洞修正（2026-10-18）：前端送來的 unit_price／subtotal／total_amount 一律不採信，
 * 依資料庫 menu_items + menu_variants 重算每一項的單價與小計。
 *
 * 品項識別：菜單頁購物車只帶 item_name（= 菜單上顯示的品名）與 item_spec
 * （= menu_variants.spec，空值顯示為「標準」），沒有 uuid，所以用「品名 + 規格」比對；
 * 品名先比對資料庫的 menu_items.name，對不上再走 lib/menu-catalog.ts 別名（見 findMenuItemsByName）。
 *
 * 前端價格與資料庫不符時「用資料庫價格、不拒單」，只回報 mismatches 給呼叫端記 log：
 * 菜單 API 有 CDN 快取（s-maxage=300 + stale-while-revalidate=600），改價後 15 分鐘內
 * 送出的正常訂單會帶舊價，拒單會擋掉正常顧客；寫進 orders 的金額永遠是資料庫算的，
 * 竄改前端價格拿不到好處，菜單頁也會在價格不同時提示顧客以訂單訊息金額為準。
 *
 * 拒單（400）與菜單頁行為相連：菜單頁收到 400 會停在結帳視窗顯示原因，不轉 LINE、
 * 不發 Discord、不送 GA4，所以這裡的拒單確實擋得住 LINE 訊息。只有 5xx／網路失敗，
 * 菜單頁才會照常轉 LINE，並把金額標成「預估、待門市確認」。因此「讀不到菜單、讀取被截斷」
 * 這類不是顧客造成的問題一律回 5xx，不可回 400。
 */
export async function priceOrderItemsFromMenu(
  adminClient: Pick<ReturnType<typeof createAdminClient>, 'from'>,
  items: OrderItemPayload[],
  pickupWeekday: number
): Promise<OrderPricingResult> {
  // 數量在 validateOrderRequestPayload 已檢查過；這裡再擋一次，讓本函式單獨呼叫時也安全。
  for (let index = 0; index < items.length; index += 1) {
    if (!isValidQuantity(items[index]?.quantity)) {
      return { ok: false, status: 400, error: quantityErrorMessage(index) }
    }
  }

  const [menuItemsResult, menuVariantsResult] = await Promise.all([
    adminClient.from('menu_items').select('id,name,category_id,is_available,available_from,available_until,menu_item_availability(available_weekdays)'),
    adminClient.from('menu_variants').select('id,menu_item_id,spec,price'),
  ])

  if (menuItemsResult.error || menuVariantsResult.error) {
    console.error(
      '[map-order] 無法讀取菜單價格，拒絕建立訂單:',
      menuItemsResult.error ?? menuVariantsResult.error
    )
    return { ok: false, status: 500, error: '目前無法確認商品價格，請稍後再試或直接聯繫門市' }
  }

  const menuItems = (menuItemsResult.data ?? []) as MenuItemRow[]
  const menuVariants = (menuVariantsResult.data ?? []) as MenuVariantRow[]

  // 讀到滿頁代表很可能被 PostgREST 截斷：此時「找不到商品」不可信，回 5xx 讓菜單頁走
  // 「預估金額、待門市確認」，而不是對正常顧客誤報 400。
  if (menuItems.length >= POSTGREST_PAGE_LIMIT || menuVariants.length >= POSTGREST_PAGE_LIMIT) {
    console.error(
      '[map-order] 菜單資料筆數已達單次查詢上限，可能被截斷，拒絕建立訂單:',
      menuItems.length,
      menuVariants.length
    )
    return { ok: false, status: 500, error: '目前無法確認商品價格，請稍後再試或直接聯繫門市' }
  }

  const nowMs = Date.now()
  const pricedItems: PricedOrderItem[] = []
  const mismatches: PriceMismatch[] = []

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const displayName = normalizeLookupKey(item.item_name)
    const wantedSpec = normalizeSpecLabel(item.item_spec)

    // 可訂購的列：is_available === true（與菜單頁一致，只有 true 會顯示），且不是菜單端已隱藏的
    // 品項（INACTIVE_MENU_ITEM_IDS，例：母親節限定；資料庫那邊可能仍標 available，但前端看不到，
    // 手工組的請求也不能訂）。
    const requestedNameInactive = isInactiveCatalogItem(displayName)
    // 另外要在開賣日～截止日之內（now 整次請求只取一次）。
    const isOrderableRow = (menuItem: MenuItemRow) =>
      menuItem.is_available === true &&
      !requestedNameInactive &&
      !isInactiveCatalogItem(menuItem.name) &&
      getAvailabilityState(menuItem, nowMs) === 'active'
    const collectCandidates = (rows: MenuItemRow[]) =>
      rows.flatMap((menuItem) =>
        menuVariants
          .filter(
            (variant) =>
              variant.menu_item_id === menuItem.id && normalizeSpecLabel(variant.spec) === wantedSpec
          )
          .map((variant) => ({ menuItem, variant }))
      )

    // 先看精確品名；精確品名沒有任何可訂購的列（品項不在、已下架、或沒有這個規格）時，
    // 把別名層的列併進來，對合併後的候選套用同一組防線。
    // 這是為了：資料庫留有與靜態菜單同名、但已下架的舊列時，走靜態備援的訂單不會被舊列擋掉；
    // 合併後若有多筆可訂購的列價格不一致，仍走下面的價格不一致拒單，不會挑便宜的那筆。
    const exactItems = findExactNamedItems(menuItems, displayName)
    let namedItems = exactItems
    let candidates = collectCandidates(namedItems)
    let orderable = candidates.filter(({ menuItem }) => isOrderableRow(menuItem))
    if (orderable.length === 0) {
      const aliasOnlyItems = findAliasNamedItems(menuItems, displayName).filter(
        (row) => !exactItems.includes(row)
      )
      if (aliasOnlyItems.length > 0) {
        namedItems = [...exactItems, ...aliasOnlyItems]
        candidates = collectCandidates(namedItems)
        orderable = candidates.filter(({ menuItem }) => isOrderableRow(menuItem))
      }
    }

    if (namedItems.length === 0) {
      return { ok: false, status: 400, error: `找不到商品「${displayName}」，請重新整理菜單後再試` }
    }
    if (candidates.length === 0) {
      return {
        ok: false,
        status: 400,
        error: `商品「${displayName}」沒有「${wantedSpec}」規格，請重新整理菜單後再試`,
      }
    }

    // 同名同規格可能有多筆資料（正式庫實例：母親節限定｜北海道十勝戚風千層，同價、分類
    // 分別是 chiffon 與 mille_crepe）。規則：
    // 1. 不可訂購的列先丟掉（上面的 orderable）；
    // 2. 一列都不剩 → 拒單；剩下的列若有任一筆是飲品 → 依飲品防線拒單；
    // 3. 剩下的列價格不一致 → 不猜、直接拒單；價格一致（只是分類不同）→ 照常接受。
    if (orderable.length === 0) {
      return { ok: false, status: 400, error: `商品「${displayName}」目前不可訂購，請重新整理菜單` }
    }

    // 飲品一律門市供應（現做、冷熱當場決定），即使有價格也不開放線上預訂。
    if (orderable.some(({ menuItem }) => isStoreOnlyCategory(menuItem.category_id))) {
      return { ok: false, status: 400, error: `「${displayName}」為門市現做飲品，請至門市點購，無法線上預訂` }
    }

    // 特別營業日仍遵守各品項的可訂星期，與商城使用相同資料。
    if (orderable.some(({ menuItem }) => {
      const rules = menuItem.menu_item_availability
      return (Array.isArray(rules) ? rules : [rules]).some(rule =>
        Array.isArray(rule?.available_weekdays) && !rule.available_weekdays.includes(String(pickupWeekday))
      )
    })) {
      return { ok: false, status: 400, error: `「${displayName}」在這個取貨日不供應，請改選日期或移除商品` }
    }

    const [chosen] = orderable
    const candidatePrices = orderable.map(({ variant }) => parseMenuPrice(variant.price))
    const chosenPrice = candidatePrices[0]
    if (candidatePrices.some((price) => Number.isNaN(price))) {
      console.error(
        '[map-order] menu_variants.price 無法解析:',
        orderable.map(({ variant }) => [variant.id, variant.price])
      )
      return { ok: false, status: 400, error: `商品「${displayName}」價格設定異常，請直接聯繫門市` }
    }
    if (candidatePrices.some((price) => price !== chosenPrice)) {
      console.error('[map-order] 同名同規格有多筆價格不一致的菜單資料:', displayName, wantedSpec)
      return { ok: false, status: 400, error: `商品「${displayName}」價格設定異常，請直接聯繫門市` }
    }

    // 0 元＝門市展示／門市限定，不得以 $0 成立訂單。
    if (!isOrderablePrice(chosenPrice)) {
      return { ok: false, status: 400, error: `商品「${displayName}」（${wantedSpec}）為門市限定，無法線上預訂` }
    }

    const quantity = item.quantity
    pricedItems.push({
      item_name: chosen.menuItem.name ?? displayName,
      item_spec: normalizeSpecLabel(chosen.variant.spec),
      unit_price: chosenPrice,
      quantity,
      subtotal: chosenPrice * quantity,
    })

    if (!Object.is(item.unit_price, chosenPrice)) {
      mismatches.push({
        index,
        item_name: displayName,
        client_unit_price: item.unit_price,
        unit_price: chosenPrice,
      })
    }
  }

  const total = pricedItems.reduce((sum, pricedItem) => sum + pricedItem.subtotal, 0)
  if (total > MAX_TOTAL_AMOUNT) {
    return {
      ok: false,
      status: 400,
      error: `訂單金額超過線上預訂上限 $${MAX_TOTAL_AMOUNT.toLocaleString('en-US')}，請直接聯繫門市`,
    }
  }

  return { ok: true, pricing: { items: pricedItems, total }, mismatches }
}

const buildOrderNumber = () => {
  const now = new Date()
  const datePart = `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const timePart = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
  const randPart = Math.floor(Math.random() * 10000).toString().padStart(4, '0')

  return `ORD${datePart}${timePart}${randPart}`
}

const isUniqueViolation = (error: { code?: string; message?: string } | null) => {
  if (!error) return false
  return error.code === '23505' || /duplicate key|unique/i.test(error.message || '')
}

const normalizePickupTime = (pickupDate: string) => {
  const value = String(pickupDate || '').trim()
  if (!value) return new Date().toISOString()
  const slot = readPickupSlot(value)
  if (slot) return slot.stored ?? value // stored 為 null 的請求已在 handler 擋下
  // 純日期＝還開著舊版菜單頁的客人：沿用預填 13:00，後台會標「時間待確認」。
  return `${value} 13:00`
}

/** 取出帶時間的取貨時段；純日期回傳 null。stored 為 null 代表不在營業時段。 */
const readPickupSlot = (pickupDate: string): { stored: string | null } | null => {
  const day = extractPickupDay(pickupDate)
  const time = /[T ](\d{2}:\d{2})(?::00)?$/.exec(pickupDate)?.[1]
  if (!day || pickupDate === day.date) return null
  const slot = time ? storedPickupSlot(day.weekday, time) : null
  return { stored: slot && `${day.date} ${slot}` }
}

const normalizeOrderSource = (source: string | null | undefined) => {
  const value = String(source || '').trim()
  return value && value !== 'website' ? value : MAP_SOURCE
}

const toItemId = (item: OrderItemPayload, index: number) => {
  const base = `${item.item_name}-${item.item_spec || 'default'}`
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, '-')
    .replace(/^-+|-+$/g, '')

  return base || `map-item-${index + 1}`
}

const normalizeOrderItems = (items: OrderItemPayload[]): CanonicalOrderItem[] => {
  return items.map((item, index) => ({
    id: toItemId(item, index),
    name: item.item_name,
    variant_name: item.item_spec || undefined,
    price: Number(item.unit_price) || 0,
    quantity: Number(item.quantity) || 1,
  }))
}

export const toCanonicalOrder = (
  order: OrderPayload,
  pricing: ServerOrderPricing,
  orderId: string
): CanonicalOrderPayload => {
  // 金額只來自伺服器端重算（priceOrderItemsFromMenu），不讀 order.total_amount／item.unit_price。
  const totalAmount = pricing.total
  // R4: from_mbti_test 不直接信任前端傳來的布林值，一律由伺服器端根據
  // mbti_type 是否驗證通過重新計算（Boolean(mbti)），避免不一致。
  const normalizedMbtiType = normalizeMbtiType(order.mbti_type)

  return {
    order_id: orderId,
    customer_name: order.customer_name,
    phone: order.customer_phone,
    email: order.customer_email || null,
    pickup_time: normalizePickupTime(order.pickup_date),
    items: normalizeOrderItems(pricing.items),
    total_price: totalAmount,
    original_price: totalAmount,
    final_price: totalAmount,
    discount_amount: 0,
    promo_code: null,
    payment_date: null,
    linepay_transaction_id: null,
    delivery_method: 'pickup',
    delivery_address: null,
    delivery_fee: 0,
    delivery_notes: order.order_note || null,
    mbti_type: normalizedMbtiType,
    from_mbti_test: Boolean(normalizedMbtiType),
    checkout_site: MAP_CHECKOUT_SITE,
    source_from: normalizeOrderSource(order.source),
    utm_source: sanitizeAttributionString(order.utm_source),
    utm_medium: sanitizeAttributionString(order.utm_medium),
    utm_campaign: sanitizeAttributionString(order.utm_campaign),
    utm_content: sanitizeAttributionString(order.utm_content),
    utm_term: sanitizeAttributionString(order.utm_term),
    user_id: order.user_id || null,
    // 建單一律待付款：付款狀態只能由門市後台改，不能由前端（或偽造請求）指定
    status: 'pending',
  }
}

// ---------------------------------------------------------------------------
// 重複送單（2026-12-17）
//
// 11～12 月有三組完全相同的訂單，都是客人隔 12～84 分鐘又送一次（多半是 LINE 沒打開）。
// 試算表只成立一張，資料庫卻多一張，還會占掉當日名額。兩種情況都沿用原訂單：
// - 同一個訂單編號再送一次（菜單頁在網路失敗／5xx 後自動重試）。
// - 編號不同，但 2 小時內姓名、電話、取貨時段、品項、備註全部相同且仍待付款。
// ---------------------------------------------------------------------------
const REPEAT_ORDER_WINDOW_MS = 2 * 60 * 60 * 1000

type AdminClient = ReturnType<typeof createAdminClient>
interface StoredOrder {
  order_id: string
  items: unknown
  total_price: number | string
  [key: string]: unknown
}

const itemsKey = (items: unknown): string =>
  JSON.stringify(
    Array.isArray(items)
      ? items.map((item) => [item?.name, item?.variant_name ?? null, Number(item?.price), Number(item?.quantity)])
      : null
  )

const isSameOrder = (stored: StoredOrder, order: CanonicalOrderPayload): boolean =>
  stored.checkout_site === order.checkout_site &&
  stored.status === 'pending' &&
  stored.customer_name === order.customer_name &&
  stored.phone === order.phone &&
  stored.pickup_time === order.pickup_time &&
  (stored.user_id ?? null) === order.user_id &&
  (stored.delivery_notes ?? null) === order.delivery_notes &&
  Number(stored.total_price) === order.total_price &&
  itemsKey(stored.items) === itemsKey(order.items)

/** 找 2 小時內內容完全相同的待付款訂單。查詢失敗就當作沒有，不擋正常下單。 */
const findRepeatOrder = async (adminClient: AdminClient, order: CanonicalOrderPayload): Promise<StoredOrder | null> => {
  try {
    const { data, error } = await adminClient
      .from('orders')
      .select('*')
      .eq('checkout_site', order.checkout_site)
      .eq('status', 'pending')
      .eq('phone', order.phone)
      .eq('pickup_time', order.pickup_time)
      .gte('created_at', new Date(Date.now() - REPEAT_ORDER_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(10)
    if (error) throw error
    return ((data ?? []) as StoredOrder[]).find((stored) => isSameOrder(stored, order)) ?? null
  } catch (error) {
    console.error('[map-order] 查詢重複訂單失敗，照常建單:', error)
    return null
  }
}

/** 訂單編號已存在時，確認是不是同一張（自動重試）。 */
const findReplayedOrder = async (adminClient: AdminClient, order: CanonicalOrderPayload): Promise<StoredOrder | null> => {
  const { data, error } = await adminClient.from('orders').select('*').eq('order_id', order.order_id).maybeSingle()
  if (error) console.error('[map-order] 查詢既有訂單失敗:', error)
  return data && isSameOrder(data as StoredOrder, order) ? (data as StoredOrder) : null
}

const insertOrderWithRetry = async (
  adminClient: ReturnType<typeof createAdminClient>,
  order: OrderPayload,
  pricing: ServerOrderPricing
) => {
  const maxAttempts = 4
  let nextOrderNumber = order.order_number || buildOrderNumber()
  let lastError: { code?: string; message?: string } | null = null

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const canonicalOrder = toCanonicalOrder(order, pricing, nextOrderNumber)
    const { data, error } = await adminClient
      // 與商城共用同一天、同取貨方式的交易鎖及特殊日期上限。
      .rpc('insert_order_with_capacity_check', { order_payload: canonicalOrder })
      .maybeSingle<StoredOrder>()

    if (!error && data) {
      return { data, error: null, replayed: false }
    }

    lastError = error ?? { message: 'Missing order response' }
    if (error?.code === 'P0001') {
      // 另一請求可能剛好用掉最後名額。只沿用內容相同的原單。
      const existing = await findRepeatOrder(adminClient, canonicalOrder)
      if (existing) return { data: existing, error: null, replayed: true }
      break
    }

    if (!isUniqueViolation(error)) {
      break
    }

    const replayed = await findReplayedOrder(adminClient, canonicalOrder)
    if (replayed) return { data: replayed, error: null, replayed: true }

    nextOrderNumber = buildOrderNumber()
  }

  return { data: null, error: lastError ?? { message: 'Missing order response' }, replayed: false }
}

// ---------------------------------------------------------------------------
// 公休日／店休日檢查（2026-11-01）
//
// 前端日曆（index.tsx filterDate）只是方便顧客，繞過網頁直接送單就擋不住，所以伺服器端也要把關。
// 兩邊共用 lib/pickup-closure.ts 的規則；特別開店日（special_openings）可放行原本公休的星期。
// 設定讀不到時 fail-open（放行並 console.error）：前端日曆已經擋過，不能因為讀設定失敗
// 擋掉所有正常訂單。拒單回 400，菜單頁（lib/map-order-client.ts）會把中文 error 顯示給顧客。
// ---------------------------------------------------------------------------

export const CLOSED_PICKUP_DATE_MESSAGE = '這一天店休，請選其他取貨日'
/** 建單失敗給客人看的說明；真正原因只留在伺服器紀錄。菜單頁遇 5xx 仍照原流程重送一次並改由 LINE 確認。 */
export const ORDER_SAVE_FAILED_MESSAGE = '訂單暫時無法送出，請稍後再試'
export const INVALID_PICKUP_TIME_MESSAGE = '這個時間不在營業時段，請重新選擇取貨時間'
export const INVALID_PICKUP_DATE_MESSAGE = '取貨日期格式不正確，請重新選擇日期'

const BUSINESS_SETTINGS_TABLE = 'business_settings'
const DAILY_CAPACITY_KEY = 'daily_capacity'
const BUSINESS_HOURS_KEY = 'business_hours'
const RESERVATION_RULES_KEY = 'reservation_rules'

export interface PickupClosureSettings {
  /** business_settings.daily_capacity 的 setting_value（{ default_limit, special_dates }） */
  dailyCapacity: unknown
  /** business_settings.business_hours 的 setting_value（{ closed_days, special_closures, special_openings, ... }） */
  businessHours: unknown
  /** business_settings.reservation_rules 的 setting_value（{ min_advance_days, max_advance_days, ... }） */
  reservationRules: unknown
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 一次查 business_settings 的 daily_capacity、business_hours 與 reservation_rules。
 * 查詢失敗（含丟例外）回傳 null，呼叫端 fail-open；查得到但缺其中一列／欄位，該份設定視為空值。
 */
export async function loadPickupClosureSettings(
  adminClient: Pick<ReturnType<typeof createAdminClient>, 'from'>
): Promise<PickupClosureSettings | null> {
  try {
    const { data, error } = await adminClient
      .from(BUSINESS_SETTINGS_TABLE)
      .select('setting_key,setting_value')
      .in('setting_key', [DAILY_CAPACITY_KEY, BUSINESS_HOURS_KEY, RESERVATION_RULES_KEY])

    if (error) {
      console.error('[map-order] 讀取公休日設定失敗，略過公休日檢查:', error)
      return null
    }

    const rows: unknown[] = Array.isArray(data) ? data : []
    const valueOf = (key: string): unknown => {
      for (const row of rows) {
        if (isPlainRecord(row) && row.setting_key === key) return row.setting_value
      }
      return null
    }

    return {
      dailyCapacity: valueOf(DAILY_CAPACITY_KEY),
      businessHours: valueOf(BUSINESS_HOURS_KEY),
      reservationRules: valueOf(RESERVATION_RULES_KEY),
    }
  } catch (err) {
    console.error('[map-order] 讀取公休日設定發生例外，略過公休日檢查:', err)
    return null
  }
}

const MAX_AVAILABILITY_RANGE_DAYS = 90

/**
 * 查詢未來可預訂區間內「不可選（滿單／公休）」的自取日期清單，只回傳 YYYY-MM-DD 陣列，
 * 絕不回傳當日訂單數或接單上限。RPC 異常時 fail-open 回空陣列，不影響客人開啟日曆。
 */
export async function loadUnavailablePickupDates(
  adminClient: Pick<ReturnType<typeof createAdminClient>, 'from' | 'rpc'>,
  now: Date = new Date()
): Promise<string[]> {
  try {
    const settings = await loadPickupClosureSettings(adminClient)
    const minDays = getEffectiveMinAdvanceDays(settings?.reservationRules)
    const maxDays = Math.min(getEffectiveMaxAdvanceDays(settings?.reservationRules), minDays + MAX_AVAILABILITY_RANGE_DAYS)
    const startDate = getTaipeiDateKey(minDays, now)
    const endDate = getTaipeiDateKey(maxDays, now)
    const { data, error } = await adminClient.rpc('get_available_dates', {
      start_date: startDate,
      end_date: endDate,
      delivery_method_param: 'pickup',
    })
    if (error || !Array.isArray(data)) {
      if (error) console.warn('[map-order] 查詢滿單日期失敗，日曆暫時只依公休規則顯示:', error.message || error)
      return []
    }
    const unavailable: string[] = []
    for (const row of data) {
      if (!isPlainRecord(row) || row.available !== false || typeof row.date !== 'string') continue
      const parsed = extractPickupDay(row.date)
      if (parsed) unavailable.push(parsed.date)
    }
    return unavailable
  } catch (err) {
    console.warn('[map-order] 查詢滿單日期例外，日曆暫時只依公休規則顯示:', err instanceof Error ? err.message : 'unknown')
    return []
  }
}

/**
 * GET /api/map-order  → 回傳未來可預訂區間內的滿單／不可選日期（{ full_dates: string[] }，不含訂單數）
 * POST /api/map-order → 建立訂單（canonical orders）
 * Body: { order: OrderPayload, items: OrderItemPayload[] }
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'GET') {
    try {
      const adminClient = createAdminClient()
      const fullDates = await loadUnavailablePickupDates(adminClient)
      res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60')
      return res.status(200).json({ full_dates: fullDates })
    } catch (err) {
      console.warn('[map-order] GET availability 失敗:', err instanceof Error ? err.message : 'unknown')
      return res.status(200).json({ full_dates: [] })
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  if (!verifyTrustedRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  const { order, items } = req.body || {}

  const validationError = validateOrderRequestPayload(order, items)
  if (validationError) {
    return res.status(400).json({ error: validationError })
  }

  try {
    const adminClient = createAdminClient()
    // Legacy clients without a session continue as guests. Never trust a body ID.
    let verifiedId: string | null = null
    const authorization = req.headers.authorization
    if (authorization !== undefined) {
      const token = typeof authorization === 'string' && /^Bearer [^ ]+$/.test(authorization)
        ? authorization.slice(7) : ''
      if (token) {
        try {
          const { data, error } = await adminClient.auth.getUser(token)
          if (!error && data.user) verifiedId = data.user.id
        } catch { /* Keep the cart intact if Passport is unavailable. */ }
      }
      if (!verifiedId || (order.user_id && order.user_id !== verifiedId)) {
        // A 400 keeps the cart open instead of sending an unconfirmed LINE order.
        return res.status(400).json({ error: '會員狀態已變更，請重新登入後再送出訂單' })
      }
    }
    const orderPayload: OrderPayload = { ...order, user_id: verifiedId }

    // 公休日不收單：驗證通過後、計價與寫入之前。讀不到設定就放行（見上方說明）。
    const closureSettings = await loadPickupClosureSettings(adminClient)
    if (closureSettings) {
      const closure = checkPickupDateClosure(
        orderPayload.pickup_date,
        closureSettings.dailyCapacity,
        closureSettings.businessHours
      )
      if (closure.closed) {
        console.warn('[map-order] 取貨日為公休日，拒絕建立訂單:', {
          order_number: orderPayload.order_number ?? null,
          pickup_date: closure.date,
          reason: closure.reason,
        })
        return res.status(400).json({ error: CLOSED_PICKUP_DATE_MESSAGE })
      }
      const leadTime = checkPickupLeadTime(orderPayload.pickup_date, closureSettings.reservationRules)
      if (!leadTime.valid) {
        const message =
          leadTime.reason === 'too_soon'
            ? `取貨日期需至少提前 ${leadTime.minAdvanceDays} 天預訂，請重新選擇取貨日期`
            : `取貨日期最多僅開放提前 ${leadTime.maxAdvanceDays} 天預訂，請重新選擇取貨日期`
        console.warn('[map-order] 取貨日不符提前預訂天數規則，拒絕建立訂單:', {
          order_number: orderPayload.order_number ?? null,
          pickup_date: leadTime.date,
          reason: leadTime.reason,
        })
        return res.status(400).json({ error: message })
      }
    }

    if (readPickupSlot(orderPayload.pickup_date)?.stored === null) {
      return res.status(400).json({ error: INVALID_PICKUP_TIME_MESSAGE })
    }

    const pickupDay = extractPickupDay(orderPayload.pickup_date)
    if (!pickupDay) return res.status(400).json({ error: INVALID_PICKUP_DATE_MESSAGE })
    const pricingResult = await priceOrderItemsFromMenu(adminClient, items as OrderItemPayload[], pickupDay.weekday)
    if (!pricingResult.ok) {
      return res.status(pricingResult.status).json({ error: pricingResult.error })
    }

    const { pricing, mismatches } = pricingResult
    if (mismatches.length > 0 || !Object.is(orderPayload.total_amount, pricing.total)) {
      // 只記金額與訂單編號，不記顧客個資；寫入的一律是資料庫價格。
      console.warn('[map-order] 前端價格與資料庫不符，已改用資料庫價格:', {
        order_number: orderPayload.order_number ?? null,
        client_total: orderPayload.total_amount,
        server_total: pricing.total,
        mismatches,
      })
    }

    // 沿用既有訂單時不再發 Discord、不再記下單足跡；只回傳菜單頁需要的欄位，不把整列資料庫內容送出去。
    const respondWithExisting = (existing: StoredOrder, duplicate: boolean) => {
      console.warn('[map-order] 重複送單，沿用既有訂單:', { order_id: existing.order_id, duplicate })
      return res.status(200).json({
        success: true,
        duplicate,
        order: {
          order_id: existing.order_id,
          order_number: existing.order_id,
          items: existing.items,
          total_price: Number(existing.total_price),
        },
      })
    }

    const repeated = await findRepeatOrder(
      adminClient,
      toCanonicalOrder(orderPayload, pricing, orderPayload.order_number || '')
    )
    if (repeated) return respondWithExisting(repeated, repeated.order_id !== orderPayload.order_number)

    const { data: createdOrder, error: orderError, replayed } = await insertOrderWithRetry(
      adminClient,
      orderPayload,
      pricing
    )

    if (orderError?.code === 'P0001') {
      return res.status(400).json({ error: '這一天的預訂已額滿，請選其他取貨日' })
    }
    if (orderError) {
      // 只記代碼、訂單編號與去掉輸入值的訊息：資料庫的 details 會帶出整列訂單（含姓名電話）。
      console.error('[map-order] orders insert error:', {
        order_number: orderPayload.order_number ?? null,
        code: orderError.code ?? null,
        message: orderError.message?.replace(/: ".*$/s, '') ?? null,
      })
      return res.status(500).json({ error: ORDER_SAVE_FAILED_MESSAGE })
    }

    if (replayed) return respondWithExisting(createdOrder, false)

    // 下單足跡與 Discord 通知同時進行，回應只等較慢的一個（足跡最多約 3 秒）；兩者都不會 throw。
    const orderPlaced = recordOrderPlaced(adminClient, {
      verifiedUserId: verifiedId,
      orderId: createdOrder.order_id,
      totalPrice: pricing.total,
      itemCount: pricing.items.length,
      mbtiType: normalizeMbtiType(orderPayload.mbti_type),
    })

    // 建單成功才通知 Discord（伺服器端、寫入之後）。要 await：serverless 回應後未完成的
    // 請求可能被砍掉。sendDiscordOrderMessage 不會 throw、最多約 4 秒逾時，失敗不擋訂單。
    const discord = await sendDiscordOrderMessage(
      buildDiscordOrderContent({
        orderId: createdOrder.order_id,
        totalAmount: pricing.total,
        amountConfirmed: true,
        pickupDate: orderPayload.pickup_date,
        customerName: orderPayload.customer_name,
        customerPhone: orderPayload.customer_phone,
        orderNote: orderPayload.order_note,
        items: pricing.items.map((item) => ({
          name: item.item_name,
          spec: item.item_spec,
          count: item.quantity,
          price: item.unit_price,
        })),
        source: 'moon_map_menu',
      })
    )
    if (discord.status !== 'sent') {
      console.error('[map-order] Discord 通知未送出（訂單已建立）:', {
        order_id: createdOrder.order_id,
        discord: discord.status,
      })
    }
    // 回應前一定要等它結束：serverless 回應後未完成的請求可能被砍掉。
    await orderPlaced

    // 訪客訂單：給這個瀏覽器一張憑證，之後登入可存進護照。沿用舊訂單（respondWithExisting）時不發。
    const claimCookie = verifiedId ? null : orderClaimCookie(createdOrder.order_id)
    if (claimCookie) res.setHeader('Set-Cookie', claimCookie)

    return res.status(200).json({
      success: true,
      order: {
        ...createdOrder,
        order_number: createdOrder.order_id,
      },
    })
  } catch (err) {
    console.error('[map-order] Unexpected error:', err)
    return res.status(500).json({ error: 'Internal server error' })
  }
}
