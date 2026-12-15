/**
 * 建單成功後寫一筆 user_events.order_placed（伺服器端、service role）。
 *
 * - p_user_id 一律 null：建單請求裡的 user_id 由前端自報、沒有驗證登入，不能拿來替別人寫足跡。
 *   要對回訂單或會員，用 metadata.order_id 去查 orders。
 * - metadata 不放姓名、電話、Email、地址、備註。欄位與 shop 的 order_placed 相同。
 * - 逾時 3 秒、永不 throw：記錄失敗不影響已成立的訂單。
 * 底線開頭的檔案不會被 vercel-build 當成 API entry。
 */
import type { createAdminClient } from './supabase-admin.js'

const EVENT_TIMEOUT_MS = 3000

export interface OrderPlacedEventInput {
  orderId: string
  totalPrice: number
  itemCount: number
  mbtiType: string | null
}

export async function recordOrderPlaced(
  adminClient: ReturnType<typeof createAdminClient>,
  input: OrderPlacedEventInput
): Promise<boolean> {
  try {
    const { error } = await adminClient
      .rpc('insert_user_event_for_user', {
        p_user_id: null,
        p_event_type: 'order_placed',
        p_site: 'map',
        p_metadata: {
          order_id: input.orderId,
          total_price: input.totalPrice,
          item_count: input.itemCount,
          mbti_type: input.mbtiType,
          from_mbti_test: Boolean(input.mbtiType),
        },
      })
      .abortSignal(AbortSignal.timeout(EVENT_TIMEOUT_MS))
    if (error) throw error
    return true
  } catch (err) {
    console.error('[map-order] order_placed 未記錄（訂單已建立）:', {
      order_id: input.orderId,
      reason: err instanceof Error ? err.message : (err as { message?: string } | null)?.message ?? 'unknown',
    })
    return false
  }
}
