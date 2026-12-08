import { body, idOf, withDp } from '@/lib/dp/api'
import { applyPlan } from '@/lib/dp/apply'
import { applySchema } from '@/lib/dp/schemas'

type Ctx = { params: Promise<{ id: string }> }
export const maxDuration = 300

/** Bカートに反映（確認番号が一致したときだけ） */
export async function POST(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => applyPlan(idOf((await params).id), (await body(request, applySchema)).token, ctx), { admin: true })
}
