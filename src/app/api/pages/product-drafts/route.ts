import { body, withDp } from '@/lib/dp/api'
import { createDraft, listDrafts } from '@/lib/dp/products'
import { productDraftSchema } from '@/lib/dp/schemas'

/** 登録中の通常商品（下書き・登録済み）の一覧 */
export async function GET() {
  return withDp(() => listDrafts())
}

export async function POST(request: Request) {
  return withDp(async (ctx) => createDraft(await body(request, productDraftSchema), ctx))
}
