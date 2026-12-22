/**
 * 訪客下單後「存進護照」的憑證。
 *
 * 地圖訂單編號猜得到，不能只憑編號認領；所以建單成功時由伺服器簽一張憑證，
 * 放在 httpOnly cookie（只有下單的那個瀏覽器有、網頁程式讀不到、不會進網址或 GA）。
 * 簽章金鑰由既有的 service role key 衍生，不需要新增環境變數。
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const ORDER_CLAIM_TTL_S = 48 * 60 * 60

const cookieName = (orderId: string) =>
  `map_claim_${createHash('sha256').update(orderId).digest('hex').slice(0, 24)}`

function sign(orderId: string, expires: number): string | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) return null
  const key = createHmac('sha256', secret).update('map-order-claim.v1').digest()
  return createHmac('sha256', key).update(`${orderId}.${expires}`).digest('hex')
}

export function orderClaimCookie(orderId: string, now = Date.now()): string | null {
  const expires = now + ORDER_CLAIM_TTL_S * 1000
  const signature = sign(orderId, expires)
  if (!signature) return null
  return `${cookieName(orderId)}=${expires}.${signature}; Max-Age=${ORDER_CLAIM_TTL_S}; Path=/api/claim-map-order; HttpOnly; Secure; SameSite=Strict`
}

export function hasOrderClaim(cookieHeader: string | undefined, orderId: string, now = Date.now()): boolean {
  const prefix = `${cookieName(orderId)}=`
  const token = (cookieHeader ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length)
  if (!token || !/^\d{13}\.[a-f0-9]{64}$/.test(token)) return false
  const [rawExpires, provided] = token.split('.')
  const expires = Number(rawExpires)
  if (expires <= now) return false
  const expected = sign(orderId, expires)
  return expected !== null && timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'))
}
