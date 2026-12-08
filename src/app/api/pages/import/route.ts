import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { importExisting } from '@/lib/dp/importer'

export const maxDuration = 800

/** Bカートの既存の専用ページを中間DBに取り込む（まだ無いものだけ。Bカートには書き込まない） */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const { product_ids } = await body(request, z.object({ product_ids: z.array(z.number().int().positive()).optional() }))
    return importExisting(ctx, { productIds: product_ids })
  }, { admin: true })
}
