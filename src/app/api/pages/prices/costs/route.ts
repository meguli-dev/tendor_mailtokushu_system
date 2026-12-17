import { withDp } from '@/lib/dp/api'
import { listCosts } from '@/lib/dp/cost-prices'

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  return withDp(() => listCosts(sp.get('q') ?? '', Math.max(0, Number(sp.get('page')) || 0)))
}
