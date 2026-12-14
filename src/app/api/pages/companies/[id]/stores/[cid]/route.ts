import { idOf, withDp } from '@/lib/dp/api'
import { storeView } from '@/lib/dp/service'

type Ctx = { params: Promise<{ id: string; cid: string }> }

/** 店舗で見る: その店舗に見えている専用ページと単価 */
export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => { const p = await params; return storeView(idOf(p.id), idOf(p.cid)) })
}
