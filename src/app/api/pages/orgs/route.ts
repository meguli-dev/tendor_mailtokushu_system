import { withDp } from '@/lib/dp/api'
import { listOrgs, type OrgType } from '@/lib/org/service'

/** 企業一覧（企業名・店舗名・会員IDで探す。type で 本部／複数店舗／1店舗 に絞る） */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const t = sp.get('type')
  return withDp(() => listOrgs(sp.get('q') ?? undefined, t === 'hq' || t === 'multi' || t === 'single' ? (t as OrgType) : undefined, sp.get('flat') === '1', sp.get('rep') ?? undefined))
}
