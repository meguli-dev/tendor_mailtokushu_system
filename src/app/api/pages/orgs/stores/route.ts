import { withDp } from '@/lib/dp/api'
import { listStores } from '@/lib/org/service'

/** 店舗一覧（店舗名・都道府県・会社名・会員IDで探す） */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? undefined
  return withDp(() => listStores(q))
}
