import { withDp } from '@/lib/dp/api'
import { customersByIds, searchCatalog, searchCustomers } from '@/lib/dp/service'
import { sameOrgCustomerIds } from '@/lib/org/service'

/** GET ?type=customers|products&q=...&hidden=1&dedicated=1 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const q = sp.get('q') ?? ''
  // same_as=会員ID,… を付けると、その会員と同じ会社の会員だけを返す
  const sameAs = (sp.get('same_as') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  return withDp(async () => sp.get('type') === 'products'
    ? searchCatalog(q, { includeHidden: sp.get('hidden') === '1', includeDedicated: sp.get('dedicated') === '1' })
    : sameAs.length ? customersByIds(await sameOrgCustomerIds(sameAs))
    : searchCustomers(q))
}
