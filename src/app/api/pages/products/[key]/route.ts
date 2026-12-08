import { withDp } from '@/lib/dp/api'
import { productDetail } from '@/lib/dp/views'

type Ctx = { params: Promise<{ key: string }> }

const decode = (v: string) => { try { return decodeURIComponent(v) } catch { return v } }

/** 商品から見る: 載っているページと、ページごとの単価 */
export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => productDetail(decode((await params).key)))
}
