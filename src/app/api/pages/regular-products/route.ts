import { withDp } from '@/lib/dp/api'
import { listRegularProducts } from '@/lib/dp/regular-products'

/** 通常商品の一覧（検索つき） */
export async function GET(request: Request) {
  const u = new URL(request.url)
  return withDp(() => listRegularProducts(u.searchParams.get('q') ?? '', Number(u.searchParams.get('page') ?? 0) || 0))
}
