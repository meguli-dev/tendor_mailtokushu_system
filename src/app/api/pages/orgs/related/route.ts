import { withDp } from '@/lib/dp/api'
import { relatedOf } from '@/lib/org/service'

/** ?customers=会員ID,… → その会員の会社と、同じ会社の会員・店舗 */
export async function GET(request: Request) {
  const ids = (new URL(request.url).searchParams.get('customers') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  return withDp(() => relatedOf(ids))
}
