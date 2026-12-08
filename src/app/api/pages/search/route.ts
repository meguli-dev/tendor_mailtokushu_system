import { withDp } from '@/lib/dp/api'
import { searchCatalog, searchCustomers } from '@/lib/dp/service'

/** GET ?type=customers|products&q=...&hidden=1&dedicated=1 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const q = sp.get('q') ?? ''
  return withDp(async () => sp.get('type') === 'products'
    ? searchCatalog(q, { includeHidden: sp.get('hidden') === '1', includeDedicated: sp.get('dedicated') === '1' })
    : searchCustomers(q))
}
