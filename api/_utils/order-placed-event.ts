/**
 * 建單成功後寫一筆 user_events.order_placed（伺服器端、service role）。
 *
 * - 會員身分只採伺服器確認的 Passport 使用者，訪客留空。
 * - metadata 不放姓名、電話、Email、地址、備註。欄位與 shop 的 order_placed 相同。
 * - 逾時 3 秒、永不 throw：記錄失敗不影響已成立的訂單。
 * 底線開頭的檔案不會被 vercel-build 當成 API entry。
 */
import type { createAdminClient } from './supabase-admin.js'

const EVENT_TIMEOUT_MS = 3000

export interface OrderPlacedEventInput {
  verifiedUserId?: string | null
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
        p_user_id: input.verifiedUserId ?? null,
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
