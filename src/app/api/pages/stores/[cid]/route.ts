import { idOf, withDp } from '@/lib/dp/api'
import { storeDetail } from '@/lib/dp/views'
import { placeOfLogin } from '@/lib/org/service'

type Ctx = { params: Promise<{ cid: string }> }

/** 店舗から見る: ページグループ・見えているページ・商品ごとの単価 */
export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => {
    const cid = idOf((await params).cid)
    const [detail, place] = await Promise.all([storeDetail(cid), placeOfLogin(cid).catch(() => null)])
    return { ...detail, place }   // place = 本部 → 企業 の置き場所（パンくず用）
  })
}
