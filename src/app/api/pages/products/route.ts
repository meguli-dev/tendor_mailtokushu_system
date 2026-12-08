import { withDp } from '@/lib/dp/api'
import { listProducts } from '@/lib/dp/views'

/** 商品一覧（専用ページに載っている商品。商品名・型番・仕入先コードで探す） */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? undefined
  return withDp(() => listProducts(q))
}
