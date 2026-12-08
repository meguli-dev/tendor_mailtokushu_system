import { idOf, withDp } from '@/lib/dp/api'
import { storeDetail } from '@/lib/dp/views'

type Ctx = { params: Promise<{ cid: string }> }

/** 店舗から見る: 企業・見えているページ・商品ごとの単価 */
export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => storeDetail(idOf((await params).cid)))
}
