import { idOf, withDp } from '@/lib/dp/api'
import { placeOfGroup } from '@/lib/org/service'

/** ページグループの置き場所（本部 → 企業）。パンくず用 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDp(async () => ({ place: await placeOfGroup(idOf((await params).id)).catch(() => null) }))
}
