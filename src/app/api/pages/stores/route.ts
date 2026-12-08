import { withDp } from '@/lib/dp/api'
import { listStores } from '@/lib/dp/views'

/** 店舗一覧（店舗名・会員ID・都道府県・企業名で探す） */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? undefined
  return withDp(() => listStores(q))
}
