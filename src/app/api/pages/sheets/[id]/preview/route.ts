import { idOf, withDp } from '@/lib/dp/api'
import { buildPlan } from '@/lib/dp/apply'

type Ctx = { params: Promise<{ id: string }> }

/** Bカートとの差分（書き込まない） */
export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => buildPlan(idOf((await params).id)))
}
