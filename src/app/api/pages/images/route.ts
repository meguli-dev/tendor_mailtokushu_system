import { idOf, withDp } from '@/lib/dp/api'
import { imageCandidatesFor } from '@/lib/dp/image-candidates'

/** 商品画像の候補。GET ?line_id=（専用ページの行） または ?set_id=（追加する元のセット） */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const num = (k: string) => (sp.get(k) ? idOf(sp.get(k)!) : null)
  return withDp(async () => imageCandidatesFor({ line_id: num('line_id'), set_id: num('set_id') }))
}
