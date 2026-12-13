/** 定時処理の認証（worker.ts の scheduled が Authorization: Bearer CRON_SECRET を付けて呼ぶ） */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  return request.headers.get('authorization') === `Bearer ${secret}`
}
