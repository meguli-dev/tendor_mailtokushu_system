import { withDp } from '@/lib/dp/api'
import { listCostChanges } from '@/lib/dp/cost-prices'
import { listPriceChanges, pageCreations } from '@/lib/dp/price-history'

/** 価格の履歴。tab = sell 販売価格 / cost 卸価格 / pages 専用ページの作成 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const q = sp.get('q') ?? '', page = Math.max(0, Number(sp.get('page')) || 0), kind = sp.get('kind')
  return withDp(async () => {
    if (sp.get('tab') === 'cost') return listCostChanges(q, page)
    if (sp.get('tab') === 'pages') return pageCreations({ q, page })
    return listPriceChanges({ q, page, kind: kind === 'page' || kind === 'regular' ? kind : undefined })
  })
}
