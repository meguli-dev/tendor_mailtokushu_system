import { withDp } from '@/lib/dp/api'
import { DpError } from '@/lib/dp/errors'
import { getRegularProduct } from '@/lib/dp/regular-products'

/** 通常商品1つの中身 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDp(async () => {
    const id = Number((await params).id)
    if (!Number.isInteger(id) || id <= 0) throw new DpError('通常商品が見つかりません', 404)
    return getRegularProduct(id)
  })
}
