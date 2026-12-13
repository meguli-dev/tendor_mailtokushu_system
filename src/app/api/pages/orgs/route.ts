import { withDp } from '@/lib/dp/api'
import { listOrgs } from '@/lib/org/service'

/** 会社一覧（会社名・店舗名・会員IDで探す） */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? undefined
  return withDp(() => listOrgs(q))
}
