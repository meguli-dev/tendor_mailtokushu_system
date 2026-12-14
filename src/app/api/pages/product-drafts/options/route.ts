import { withDp } from '@/lib/dp/api'
import { findDuplicates, productOptions } from '@/lib/dp/products'

/** 登録画面で選ぶもの（メーカー・カテゴリ）。?refresh=1 でカテゴリをBカートから読み直す。?name= で同じ名前の通常商品を探す */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  return withDp(async () => (sp.has('name')
    ? { duplicates: await findDuplicates(sp.get('name') ?? '', (sp.get('codes') ?? '').split(',').filter(Boolean)) }
    : productOptions({ refresh: sp.get('refresh') === '1' })))
}
