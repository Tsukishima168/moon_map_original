import type { VercelRequest, VercelResponse } from './_utils/vercel-types.js'
import { verifyTrustedRequest } from './_utils/verifyTrustedRequest.js'
import { createAdminClient } from './_utils/supabase-admin.js'
import { hasOrderClaim } from './_utils/order-claim.js'

/**
 * POST /api/claim-map-order  Body: { order_id }
 * 把訪客剛下的訂單存進登入中的護照。需要登入憑證＋下單瀏覽器的簽章 cookie；
 * 只會補上空白的 user_id，已屬於別人的訂單絕不改。
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!verifyTrustedRequest(req)) return res.status(401).json({ error: 'Unauthorized' })

  const orderId = req.body?.order_id
  if (typeof orderId !== 'string' || !orderId || orderId.length > 64) {
    return res.status(400).json({ error: '訂單編號不正確' })
  }
  const authorization = req.headers.authorization
  const token = typeof authorization === 'string' && /^Bearer [^ ]+$/.test(authorization) ? authorization.slice(7) : ''
  if (!token) return res.status(401).json({ error: '請先登入' })
  if (!hasOrderClaim(req.headers.cookie, orderId)) {
    return res.status(403).json({ error: '這筆訂單無法從這裡存入，請用下單時的瀏覽器操作' })
  }

  try {
    const adminClient = createAdminClient()
    const { data: auth, error: authError } = await adminClient.auth.getUser(token)
    if (authError || !auth.user) return res.status(401).json({ error: '登入已過期，請重新登入' })
    const userId = auth.user.id

    const { data: claimed, error } = await adminClient
      .from('orders')
      .update({ user_id: userId })
      .eq('order_id', orderId)
      .eq('checkout_site', 'map')
      .is('user_id', null)
      .select('order_id')
    if (error) throw error
    if (claimed?.length === 1) return res.status(200).json({ success: true })

    // 沒有更新到：可能是重按（已經是自己的），或已屬於其他帳號。
    const { data: existing, error: readError } = await adminClient
      .from('orders').select('user_id').eq('order_id', orderId).eq('checkout_site', 'map').maybeSingle()
    if (readError) throw readError
    if (existing?.user_id === userId) return res.status(200).json({ success: true })
    return res.status(409).json({ error: '這筆訂單已存在其他帳號' })
  } catch (error) {
    console.error('[claim-map-order] 存入護照失敗:', error instanceof Error ? error.message : 'unknown')
    return res.status(500).json({ error: '暫時無法存入，請稍後再試' })
  }
}
