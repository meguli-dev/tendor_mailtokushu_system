import { idOf, withDp } from '@/lib/dp/api'
import { costTimeline } from '@/lib/dp/cost-prices'
import { priceTimeline } from '@/lib/dp/price-history'

/** 1つの商品が、いつ・いくらだったか。set_id（専用商品・通常セット）か cost_id（卸価格） */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  return withDp(async () => (sp.get('cost_id') ? costTimeline(idOf(sp.get('cost_id')!)) : priceTimeline(idOf(sp.get('set_id') ?? ''))))
}
