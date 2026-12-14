import { z } from 'zod'
import { body, idOf, withDp } from '@/lib/dp/api'
import { priceTable, setGroupPrice } from '@/lib/dp/price-table'

type Ctx = { params: Promise<{ id: string }> }

const setSchema = z.object({
  key: z.string().min(1).max(300),
  price_list_id: z.number().int().positive(),
  unit_price: z.number().nonnegative().nullable(),
})

/** 価格グループ（商品 × 価格グループの単価） */
export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => priceTable(idOf((await params).id)))
}

/** 商品1つ × 価格グループ1つの単価を入れる。その商品を載せている全ページに効く */
export async function POST(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => {
    const b = await body(request, setSchema)
    return setGroupPrice(idOf((await params).id), b.key, b.price_list_id, b.unit_price, ctx)
  })
}
